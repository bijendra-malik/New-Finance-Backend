const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const EmailOtp = require("./emailOtp.model");
const sendEmail = require("../../utils/sendEmail");
const { emailOtpTemplate } = require("../../utils/emailTemplates");

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const QUOTA_WINDOW_MS = 60 * 60 * 1000;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
const DOC_RETENTION_MS = 24 * 60 * 60 * 1000;
const TOKEN_TTL_SECONDS = 15 * 60;
const TOKEN_ISSUER = "indexia-finance";
const TOKEN_AUDIENCE = "email-verification";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const httpError = (statusCode, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const cooldownError = (seconds) => {
  const error = httpError(429, `Please wait ${seconds}s before requesting another OTP`);
  error.retryAfter = { seconds };
  return error;
};

const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

const secret = () => {
  if (!process.env.JWT_SECRET) {
    throw httpError(503, "Email verification is temporarily unavailable");
  }
  return process.env.JWT_SECRET;
};

const makeOtp = () => {
  if (process.env.NODE_ENV === "test") {
    return process.env.STATIC_OTP || "123456";
  }
  if (process.env.NODE_ENV === "development" && process.env.STATIC_OTP) {
    return process.env.STATIC_OTP;
  }
  return crypto.randomInt(100000, 1000000).toString();
};

const hashOtp = (email, otp) =>
  crypto.createHmac("sha256", secret()).update(`${email}:${otp}`).digest("hex");

const matchesHash = (storedHash, submittedHash) => {
  const stored = Buffer.from(storedHash, "hex");
  const submitted = Buffer.from(submittedHash, "hex");
  return stored.length === submitted.length && crypto.timingSafeEqual(stored, submitted);
};

/* Ek hi email par ek time par ek hi send — double-click se duplicate mail na jaye. */
const sendsInFlight = new Set();

const requestOtp = async ({ email: emailInput } = {}) => {
  const email = normalizeEmail(emailInput);
  if (!EMAIL_PATTERN.test(email)) throw httpError(400, "Enter a valid email address");

  if (sendsInFlight.has(email)) {
    throw cooldownError(RESEND_COOLDOWN_MS / 1000);
  }
  sendsInFlight.add(email);

  try {
    const now = new Date();
    const existing = await EmailOtp.findOne({ email });

    if (existing?.requestedAt) {
      const elapsedMs = now.getTime() - new Date(existing.requestedAt).getTime();
      if (elapsedMs < RESEND_COOLDOWN_MS) {
        throw cooldownError(Math.ceil((RESEND_COOLDOWN_MS - elapsedMs) / 1000));
      }
    }

    const cutoff = now.getTime() - QUOTA_WINDOW_MS;
    const recentSends = (existing?.sends || [])
      .map((sentAt) => new Date(sentAt).getTime())
      .filter((sentAt) => sentAt > cutoff);
    if (recentSends.length >= MAX_SENDS_PER_HOUR) {
      const retryAt = new Date(Math.min(...recentSends) + QUOTA_WINDOW_MS);
      const error = httpError(
        429,
        "Too many OTP requests for this email. Please try again later.",
      );
      error.retryAfter = {
        seconds: Math.max(1, Math.ceil((retryAt.getTime() - now.getTime()) / 1000)),
        availableAt: retryAt.toISOString(),
      };
      throw error;
    }

    const otp = makeOtp();
    const otpHash = hashOtp(email, otp);

    /* Mail pehle bhejo — fail ho to OTP save nahi hota, user turant retry kar sakta hai. */
    const { sent } = await sendEmail({
      to: email,
      subject: "Your Indexia Finance verification code",
      html: emailOtpTemplate({ otp, minutes: OTP_TTL_MS / 60000 }),
      text: `Your Indexia Finance verification code is ${otp}. It expires in ${OTP_TTL_MS / 60000} minutes.`,
    });
    if (!sent) throw httpError(503, "Unable to send OTP. Please try again later.");

    const saveOtp = () =>
      EmailOtp.findOneAndUpdate(
        { email },
        {
          $set: {
            otpHash,
            attempts: 0,
            requestedAt: now,
            expiresAt: new Date(now.getTime() + OTP_TTL_MS),
            consumedAt: null,
            expireAt: new Date(now.getTime() + DOC_RETENTION_MS),
          },
          $push: { sends: { $each: [now], $slice: -MAX_SENDS_PER_HOUR } },
        },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
      );

    try {
      await saveOtp();
    } catch (error) {
      if (error.code !== 11000) throw error;
      await saveOtp();
    }

    return {
      expiresInSeconds: OTP_TTL_MS / 1000,
      resendAfterSeconds: RESEND_COOLDOWN_MS / 1000,
    };
  } finally {
    sendsInFlight.delete(email);
  }
};

const verifyOtp = async ({ email: emailInput, otp: otpInput } = {}) => {
  const email = normalizeEmail(emailInput);
  const otp = String(otpInput || "").trim();
  if (!EMAIL_PATTERN.test(email)) throw httpError(400, "Enter a valid email address");
  if (!/^\d{6}$/.test(otp)) throw httpError(400, "Enter a valid 6-digit OTP");

  const now = new Date();
  const challenge = await EmailOtp.findOne({
    email,
    consumedAt: null,
    expiresAt: { $gt: now },
    attempts: { $lt: MAX_ATTEMPTS },
  });
  if (!challenge) throw httpError(400, "Invalid or expired OTP");

  /* Attempt atomically badhao — 5 galat attempts ke baad OTP mar jata hai. */
  const attempt = await EmailOtp.findOneAndUpdate(
    {
      _id: challenge._id,
      consumedAt: null,
      expiresAt: { $gt: now },
      attempts: { $lt: MAX_ATTEMPTS },
    },
    { $inc: { attempts: 1 } },
    { new: true },
  );
  if (!attempt) throw httpError(400, "Invalid or expired OTP");

  const valid =
    Boolean(attempt.otpHash) &&
    matchesHash(attempt.otpHash, hashOtp(email, otp));
  if (!valid) throw httpError(400, "Invalid or expired OTP");

  /* Single-use: sirf ek verify request consume kar sakti hai. */
  const consumed = await EmailOtp.findOneAndUpdate(
    { _id: attempt._id, consumedAt: null, expiresAt: { $gt: now } },
    { $set: { consumedAt: now } },
    { new: true },
  );
  if (!consumed) throw httpError(400, "Invalid or expired OTP");

  const verificationToken = jwt.sign(
    { purpose: "email-verification", email },
    secret(),
    {
      expiresIn: TOKEN_TTL_SECONDS,
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    },
  );

  return {
    verificationToken,
    tokenType: "Bearer",
    expiresInSeconds: TOKEN_TTL_SECONDS,
  };
};

module.exports = { requestOtp, verifyOtp };

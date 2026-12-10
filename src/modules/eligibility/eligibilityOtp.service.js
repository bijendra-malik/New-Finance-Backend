const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const EligibilityOtp = require("./eligibilityOtp.model");
const sendOTP = require("../../utils/sendOTP");

const OTP_TTL_MS = 5 * 60 * 1000;
const REQUEST_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const TOKEN_TTL_SECONDS = 15 * 60;
const TOKEN_ISSUER = "indexia-finance";
const TOKEN_AUDIENCE = "eligibility-calculator";
const LOCAL_OTP_ENVIRONMENTS = ["development", "test"];

const httpError = (statusCode, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const normalizeIdentity = ({ mobile, email } = {}) => ({
  mobile: String(mobile || "").replace(/\D/g, ""),
  email: String(email || "").trim().toLowerCase(),
});

const secret = () => {
  if (!process.env.JWT_SECRET) {
    throw httpError(503, "Eligibility verification is temporarily unavailable");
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

const isLocalOtpEnvironment = () =>
  LOCAL_OTP_ENVIRONMENTS.includes(process.env.NODE_ENV);

const hashOtp = (mobile, email, otp) =>
  crypto
    .createHmac("sha256", secret())
    .update(`${mobile}:${email}:${otp}`)
    .digest("hex");

const matchesHash = (storedHash, submittedHash) => {
  const stored = Buffer.from(storedHash, "hex");
  const submitted = Buffer.from(submittedHash, "hex");
  return stored.length === submitted.length && crypto.timingSafeEqual(stored, submitted);
};

const deliverOtp = async (mobile, otp) => {
  if (!isLocalOtpEnvironment()) {
    throw httpError(503, "Eligibility OTP delivery is not configured");
  }
  const sent = await sendOTP(mobile, otp);
  if (!sent) throw httpError(503, "Unable to send OTP. Please try again later.");
};

const requestOtp = async (identityInput = {}) => {
  const { mobile, email } = normalizeIdentity(identityInput);
  if (!/^[1-9]\d{9}$/.test(mobile)) throw httpError(400, "Enter a valid 10-digit mobile number");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw httpError(400, "Enter a valid email address");
  if (!isLocalOtpEnvironment()) {
    throw httpError(503, "Eligibility OTP delivery is not configured");
  }

  const now = new Date();
  const previous = await EligibilityOtp.findOne({ mobile }).lean();
  if (previous && now.getTime() - new Date(previous.requestedAt).getTime() < REQUEST_COOLDOWN_MS) {
    throw httpError(429, "Please wait before requesting another OTP");
  }

  const otp = makeOtp();
  const challenge = await EligibilityOtp.findOneAndUpdate(
    { mobile },
    {
      $set: {
        email,
        otpHash: hashOtp(mobile, email, otp),
        attempts: 0,
        requestedAt: now,
        expiresAt: new Date(now.getTime() + OTP_TTL_MS),
        consumedAt: null,
      },
    },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  );

  try {
    await deliverOtp(mobile, otp);
  } catch (error) {
    await EligibilityOtp.deleteOne({ _id: challenge._id });
    throw error;
  }

  return {
    mobile,
    expiresInSeconds: OTP_TTL_MS / 1000,
    nextStep: "verify-otp",
  };
};

const verifyOtp = async ({ mobile: mobileInput, email: emailInput, otp: otpInput } = {}) => {
  const { mobile, email } = normalizeIdentity({ mobile: mobileInput, email: emailInput });
  const otp = String(otpInput || "").trim();
  if (!/^[1-9]\d{9}$/.test(mobile)) throw httpError(400, "Enter a valid 10-digit mobile number");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw httpError(400, "Enter a valid email address");
  if (!/^\d{6}$/.test(otp)) throw httpError(400, "Enter a valid 6-digit OTP");

  const now = new Date();
  const challenge = await EligibilityOtp.findOne({
    mobile,
    consumedAt: null,
    expiresAt: { $gt: now },
    attempts: { $lt: MAX_ATTEMPTS },
  });
  if (!challenge) throw httpError(400, "Invalid or expired OTP");

  const attempt = await EligibilityOtp.findOneAndUpdate(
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
    attempt.email === email &&
    matchesHash(attempt.otpHash, hashOtp(mobile, email, otp));
  if (!valid) throw httpError(400, "Invalid or expired OTP");

  const consumed = await EligibilityOtp.findOneAndUpdate(
    { _id: attempt._id, consumedAt: null, expiresAt: { $gt: now } },
    { $set: { consumedAt: now } },
    { new: true },
  );
  if (!consumed) throw httpError(400, "Invalid or expired OTP");

  const verificationToken = jwt.sign(
    { purpose: "eligibility-verification", mobile, email },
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
    mobile,
  };
};

module.exports = { requestOtp, verifyOtp };

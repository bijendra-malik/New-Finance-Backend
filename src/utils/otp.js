/*
==========================================
OTP helpers — sabhi OTP flows ka common hissa.
Flow-specific rules (model, quota, cooldown, delivery) apne module me rehte hain.

Do tarah ke OTP flows hain:
1. Simple flows (entry, customer status, franchise status, admin reset):
   `freshOtp()` + `maskMobile()`.
2. Hashed flows (eligibility OTP, website email OTP):
   `makeOtp()`, `otpSecret()`, `hashOtp()`, `matchesHash()` aur `httpError()`.

`hashOtp(secret, parts, otp)` me `parts` wahi values hain jinse OTP bandha
jata hai, jaise `[email]` ya `[mobile, email, productKey]`.
==========================================
*/
const crypto = require("node:crypto");

const httpError = (statusCode, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

/*
Simple flows ka OTP — `.env` me `STATIC_OTP` ho to wahi, par sirf production ke
bahar (testing ke liye). Production me `STATIC_OTP` ignore hota hai aur hamesha
random 6-digit OTP banta hai. Hashed flows ke liye `makeOtp()` use karo.
*/
const freshOtp = () => {
  if (process.env.NODE_ENV !== "production" && process.env.STATIC_OTP) {
    return process.env.STATIC_OTP;
  }
  return crypto.randomInt(100000, 1000000).toString();
};

/* Simple OTP flows ka validity time. */
const OTP_TTL_MS = 10 * 60 * 1000;

const otpExpiresAt = (now = Date.now()) => new Date(now + OTP_TTL_MS);

/*
Purane (bina expiresAt wale) documents production me expired maane jaate hain —
warna STATIC_OTP ke purane 123456 docs hamesha chalte rehte.
*/
const isOtpExpired = (otpData, now = Date.now()) => {
  if (!otpData) return true;
  if (!otpData.expiresAt) return process.env.NODE_ENV === "production";
  const expiry = new Date(otpData.expiresAt).getTime();
  return Number.isNaN(expiry) || expiry <= now;
};

/** "9876543210" -> "98******10" (response me dikhane ke liye). */
const maskMobile = (mobile) => {
  const value = String(mobile ?? "").trim();
  if (value.length < 4) return value;
  return `${value.slice(0, 2)}${"*".repeat(value.length - 4)}${value.slice(-2)}`;
};

/* 6-digit OTP; test/development me `.env` ka `STATIC_OTP` respect karta hai. */
const makeOtp = () => {
  if (process.env.NODE_ENV === "test") {
    return process.env.STATIC_OTP || "123456";
  }
  if (process.env.NODE_ENV === "development" && process.env.STATIC_OTP) {
    return process.env.STATIC_OTP;
  }
  return crypto.randomInt(100000, 1000000).toString();
};

/* JWT_SECRET hi OTP hash ki key hai; missing ho to flow ka apna 503 message. */
const otpSecret = (unavailableMessage) => {
  if (!process.env.JWT_SECRET) {
    throw httpError(503, unavailableMessage);
  }
  return process.env.JWT_SECRET;
};

/* HMAC-SHA256 hex hash: `${parts.join(":")}:${otp}`. */
const hashOtp = (secret, parts, otp) =>
  crypto
    .createHmac("sha256", secret)
    .update(`${parts.join(":")}:${otp}`)
    .digest("hex");

/* Timing-safe compare, dono hex hashes ke liye. */
const matchesHash = (storedHash, submittedHash) => {
  const stored = Buffer.from(storedHash, "hex");
  const submitted = Buffer.from(submittedHash, "hex");
  return stored.length === submitted.length && crypto.timingSafeEqual(stored, submitted);
};

module.exports = {
  freshOtp,
  OTP_TTL_MS,
  otpExpiresAt,
  isOtpExpired,
  maskMobile,
  httpError,
  makeOtp,
  otpSecret,
  hashOtp,
  matchesHash,
};

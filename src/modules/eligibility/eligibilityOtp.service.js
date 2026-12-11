const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const EligibilityOtp = require("./eligibilityOtp.model");
const EligibilityOtpQuota = require("./eligibilityOtpQuota.model");
const { resolveProduct } = require("./eligibility.input");
const sendOTP = require("../../utils/sendOTP");

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_QUOTA_WINDOW_MS = 10 * 24 * 60 * 60 * 1000;
const MAX_PRODUCTS_PER_WINDOW = 3;
const MAX_REQUESTS_PER_PRODUCT = 3;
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

const hashOtp = (mobile, email, productKey, otp) =>
  crypto
    .createHmac("sha256", secret())
    .update(`${mobile}:${email}:${productKey}:${otp}`)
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

const activeRequestsExpression = (cutoff) => ({
  $filter: {
    input: { $ifNull: ["$requests", []] },
    as: "request",
    cond: { $gt: ["$$request.requestedAt", cutoff] },
  },
});

const requestAllowedExpression = (productKey, cutoff) => ({
  $let: {
    vars: { activeRequests: activeRequestsExpression(cutoff) },
    in: {
      $let: {
        vars: {
          activeProducts: {
            $setUnion: [
              {
                $map: {
                  input: "$$activeRequests",
                  as: "request",
                  in: "$$request.productKey",
                },
              },
              [],
            ],
          },
          productRequestCount: {
            $size: {
              $filter: {
                input: "$$activeRequests",
                as: "request",
                cond: { $eq: ["$$request.productKey", productKey] },
              },
            },
          },
        },
        in: {
          $and: [
            { $lt: ["$$productRequestCount", MAX_REQUESTS_PER_PRODUCT] },
            {
              $or: [
                { $in: [productKey, "$$activeProducts"] },
                { $lt: [{ $size: "$$activeProducts" }, MAX_PRODUCTS_PER_WINDOW] },
              ],
            },
          ],
        },
      },
    },
  },
});

const retryAtForLimit = (requests, productKey, now) => {
  const cutoff = now.getTime() - OTP_QUOTA_WINDOW_MS;
  const active = requests.filter(
    (request) => new Date(request.requestedAt).getTime() > cutoff,
  );
  const sameProduct = active.filter((request) => request.productKey === productKey);

  if (sameProduct.length >= MAX_REQUESTS_PER_PRODUCT) {
    return new Date(
      Math.min(...sameProduct.map((request) => new Date(request.requestedAt).getTime())) +
        OTP_QUOTA_WINDOW_MS,
    );
  }

  const latestByProduct = new Map();
  for (const request of active) {
    const requestedAt = new Date(request.requestedAt).getTime();
    latestByProduct.set(
      request.productKey,
      Math.max(latestByProduct.get(request.productKey) || 0, requestedAt),
    );
  }

  if (latestByProduct.size === 0) {
    throw httpError(503, "Could not determine when another OTP can be requested.");
  }

  return new Date(Math.min(...latestByProduct.values()) + OTP_QUOTA_WINDOW_MS);
};

const otpQuotaError = (requests, product, now) => {
  const sameProductCount = requests.filter(
    (request) => request.productKey === product.key,
  ).length;
  const retryAt = retryAtForLimit(requests, product.key, now);
  const retryAfterSeconds = Math.max(0, Math.ceil((retryAt.getTime() - now.getTime()) / 1000));
  const error = httpError(
    429,
    sameProductCount >= MAX_REQUESTS_PER_PRODUCT
      ? `You have requested an OTP for ${product.label} three times in the last 10 days.`
      : "You have requested OTPs for three different loan products in the last 10 days.",
  );
  error.code = "ELIGIBILITY_OTP_LIMIT";
  error.retryAfter = {
    seconds: retryAfterSeconds,
    availableAt: retryAt.toISOString(),
  };
  return error;
};

const reserveOtpRequest = async (mobile, productKey, now) => {
  const requestId = crypto.randomUUID();
  const cutoff = new Date(now.getTime() - OTP_QUOTA_WINDOW_MS);
  const activeRequests = activeRequestsExpression(cutoff);
  const allowed = requestAllowedExpression(productKey, cutoff);
  const pipeline = [
    {
      $set: {
        requests: {
          $let: {
            vars: { activeRequests },
            in: {
              $cond: [
                allowed,
                {
                  $concatArrays: [
                    "$$activeRequests",
                    {
                      $literal: [
                        { requestId, productKey, requestedAt: now },
                      ],
                    },
                  ],
                },
                "$$activeRequests",
              ],
            },
          },
        },
        expiresAt: {
          $cond: [allowed, new Date(now.getTime() + OTP_QUOTA_WINDOW_MS), "$expiresAt"],
        },
        lastRequestId: { $cond: [allowed, requestId, null] },
      },
    },
  ];
  const options = {
    new: true,
    updatePipeline: true,
    timestamps: false,
  };
  let quota;

  try {
    quota = await EligibilityOtpQuota.findOneAndUpdate(
      { mobile },
      pipeline,
      { ...options, upsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    quota = await EligibilityOtpQuota.findOneAndUpdate(
      { mobile },
      pipeline,
      options,
    );
  }

  if (!quota) {
    throw httpError(503, "Could not check the OTP request limit. Please try again.");
  }
  if (quota.lastRequestId !== requestId) {
    throw otpQuotaError(quota.requests || [], resolveProduct(productKey), now);
  }

  return requestId;
};

const releaseOtpRequest = async (mobile, requestId) => {
  const result = await EligibilityOtpQuota.updateOne(
    { mobile },
    { $pull: { requests: { requestId } } },
    { timestamps: false },
  );
  if (result.modifiedCount !== 1) {
    throw new Error("The OTP request reservation could not be released.");
  }
};

const requestOtp = async (identityInput = {}) => {
  const { mobile, email } = normalizeIdentity(identityInput);
  const product = resolveProduct(identityInput.product);
  if (!/^[1-9]\d{9}$/.test(mobile)) throw httpError(400, "Enter a valid 10-digit mobile number");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw httpError(400, "Enter a valid email address");
  if (!product) throw httpError(400, "Select a valid loan product");
  if (!isLocalOtpEnvironment()) {
    throw httpError(503, "Eligibility OTP delivery is not configured");
  }

  const now = new Date();
  const requestId = await reserveOtpRequest(mobile, product.key, now);
  const otp = makeOtp();
  try {
    await EligibilityOtp.findOneAndUpdate(
      { mobile },
      {
        $set: {
          productKey: product.key,
          email,
          otpHash: hashOtp(mobile, email, product.key, otp),
          attempts: 0,
          requestedAt: now,
          expiresAt: new Date(now.getTime() + OTP_TTL_MS),
          consumedAt: null,
        },
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    try {
      await releaseOtpRequest(mobile, requestId);
    } catch (releaseError) {
      const combinedError = new Error(
        "OTP challenge could not be saved and its quota reservation could not be released.",
      );
      combinedError.cause = error;
      combinedError.releaseError = releaseError;
      throw combinedError;
    }
    throw error;
  }

  await deliverOtp(mobile, otp);

  return {
    mobile,
    product: product.key,
    expiresInSeconds: OTP_TTL_MS / 1000,
    nextStep: "verify-otp",
  };
};

const verifyOtp = async ({
  mobile: mobileInput,
  email: emailInput,
  otp: otpInput,
  product: productInput,
} = {}) => {
  const { mobile, email } = normalizeIdentity({ mobile: mobileInput, email: emailInput });
  const otp = String(otpInput || "").trim();
  const product = resolveProduct(productInput);
  if (!/^[1-9]\d{9}$/.test(mobile)) throw httpError(400, "Enter a valid 10-digit mobile number");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw httpError(400, "Enter a valid email address");
  if (!/^\d{6}$/.test(otp)) throw httpError(400, "Enter a valid 6-digit OTP");
  if (!product) throw httpError(400, "Select a valid loan product");

  const now = new Date();
  const challenge = await EligibilityOtp.findOne({
    mobile,
    productKey: product.key,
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
    matchesHash(attempt.otpHash, hashOtp(mobile, email, product.key, otp));
  if (!valid) throw httpError(400, "Invalid or expired OTP");

  const consumed = await EligibilityOtp.findOneAndUpdate(
    { _id: attempt._id, consumedAt: null, expiresAt: { $gt: now } },
    { $set: { consumedAt: now } },
    { new: true },
  );
  if (!consumed) throw httpError(400, "Invalid or expired OTP");

  const verificationToken = jwt.sign(
    { purpose: "eligibility-verification", mobile, email, productKey: product.key },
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
    product: product.key,
  };
};

module.exports = { requestOtp, verifyOtp };

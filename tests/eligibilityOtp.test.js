jest.mock("../src/modules/eligibility/eligibilityOtp.model", () => ({
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
  deleteOne: jest.fn(),
}));
jest.mock("../src/modules/eligibility/eligibilityOtpQuota.model", () => ({
  findOneAndUpdate: jest.fn(),
  updateOne: jest.fn(),
}));
jest.mock("../src/utils/sendOTP", () => ({
  sendOTP: jest.fn(async (_mobile, otp) => ({ providerSessionId: "", localOtp: String(otp) })),
  verifyOTP: jest.fn(),
  assertOtpDeliveryConfigured: jest.fn(),
}));

const jwt = require("jsonwebtoken");
const EligibilityOtp = require("../src/modules/eligibility/eligibilityOtp.model");
const EligibilityOtpQuota = require("../src/modules/eligibility/eligibilityOtpQuota.model");
const { sendOTP, verifyOTP, assertOtpDeliveryConfigured } = require("../src/utils/sendOTP");
const { requestOtp, verifyOtp } = require("../src/modules/eligibility/eligibilityOtp.service");
const requireEligibilityVerification = require("../src/modules/eligibility/eligibilityVerification.middleware");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const identity = {
  mobile: "9876543210",
  email: "applicant@example.com",
  product: "personal",
};

describe("eligibility OTP verification", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sendOTP.mockReset().mockImplementation(async (_mobile, otp) => ({
      providerSessionId: "",
      localOtp: String(otp),
    }));
    verifyOTP.mockReset();
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "eligibility-otp-test-secret";
    process.env.STATIC_OTP = "123456";
    assertOtpDeliveryConfigured.mockImplementation(() => undefined);
    EligibilityOtpQuota.findOneAndUpdate.mockImplementation((filter, pipeline) => {
      const requestId = pipeline[0].$set.lastRequestId.$cond[1];
      const request = pipeline[0].$set.requests.$let.in.$cond[1].$concatArrays[1].$literal[0];
      return Promise.resolve({
        lastRequestId: requestId,
        requests: [request],
      });
    });
    EligibilityOtpQuota.updateOne.mockResolvedValue({ modifiedCount: 1 });
  });

  it("stores an OTP hash and returns the full mobile number", async () => {
    EligibilityOtp.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue(null),
    });
    EligibilityOtp.findOneAndUpdate.mockResolvedValue({ _id: "challenge-1" });

    const result = await requestOtp(identity);

    expect(result).toMatchObject({
      mobile: identity.mobile,
      expiresInSeconds: 300,
      nextStep: "verify-otp",
    });
    expect(EligibilityOtp.findOneAndUpdate).toHaveBeenCalledWith(
      { mobile: identity.mobile },
      {
        $set: expect.objectContaining({
          productKey: "personal",
          email: identity.email,
          attempts: 0,
          otpHash: expect.not.stringContaining("123456"),
        }),
      },
      expect.objectContaining({ upsert: true, new: true }),
    );
    expect(EligibilityOtpQuota.findOneAndUpdate).toHaveBeenCalledWith(
      { mobile: identity.mobile },
      expect.any(Array),
      expect.objectContaining({ upsert: true, updatePipeline: true }),
    );
    expect(sendOTP).toHaveBeenCalledWith(identity.mobile, "123456");
  });

  it("uses the existing STATIC_OTP setting in development", async () => {
    process.env.NODE_ENV = "development";
    EligibilityOtp.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue(null),
    });
    EligibilityOtp.findOneAndUpdate.mockResolvedValue({ _id: "challenge-1" });

    await requestOtp(identity);

    expect(sendOTP).toHaveBeenCalledWith(identity.mobile, "123456");
  });

  it("allows up to three OTP sends for the same product", async () => {
    EligibilityOtp.findOneAndUpdate.mockResolvedValue({ _id: "challenge-1" });

    await requestOtp(identity);
    await requestOtp(identity);
    await requestOtp(identity);

    expect(EligibilityOtpQuota.findOneAndUpdate).toHaveBeenCalledTimes(3);
    expect(sendOTP).toHaveBeenCalledTimes(3);
  });

  it("blocks a fourth OTP send for the same product and returns its retry time", async () => {
    const now = Date.now();
    const previousRequests = [9, 8, 7].map((daysAgo, index) => ({
      requestId: `request-${index}`,
      productKey: "personal",
      requestedAt: new Date(now - daysAgo * 24 * 60 * 60 * 1000),
    }));
    EligibilityOtpQuota.findOneAndUpdate.mockResolvedValue({
      lastRequestId: null,
      requests: previousRequests,
    });

    await expect(requestOtp(identity)).rejects.toMatchObject({
      statusCode: 429,
      code: "ELIGIBILITY_OTP_LIMIT",
      retryAfter: {
        availableAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
      },
    });
    expect(sendOTP).not.toHaveBeenCalled();
  });

  it("blocks a fourth distinct product until the oldest product slot expires", async () => {
    const now = Date.now();
    const previousRequests = [
      { requestId: "personal", productKey: "personal", requestedAt: new Date(now - 9 * 86400000) },
      { requestId: "home", productKey: "home", requestedAt: new Date(now - 8 * 86400000) },
      { requestId: "vehicle", productKey: "vehicleLoan", requestedAt: new Date(now - 7 * 86400000) },
    ];
    EligibilityOtpQuota.findOneAndUpdate.mockResolvedValue({
      lastRequestId: null,
      requests: previousRequests,
    });

    await expect(requestOtp({ ...identity, product: "goldLoan" })).rejects.toMatchObject({
      statusCode: 429,
      code: "ELIGIBILITY_OTP_LIMIT",
      retryAfter: {
        availableAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
      },
    });
    expect(sendOTP).not.toHaveBeenCalled();
  });

  it("consumes a valid OTP once and issues a short-lived token", async () => {
    EligibilityOtp.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue(null),
    });
    EligibilityOtp.findOneAndUpdate.mockResolvedValueOnce({ _id: "challenge-1" });
    await requestOtp(identity);

    const saved = EligibilityOtp.findOneAndUpdate.mock.calls[0][1].$set;
    const challenge = {
      _id: "challenge-1",
      mobile: identity.mobile,
      productKey: "personal",
      email: identity.email,
      otpHash: saved.otpHash,
      attempts: 0,
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
    };
    EligibilityOtp.findOne.mockResolvedValue(challenge);
    EligibilityOtp.findOneAndUpdate
      .mockResolvedValueOnce({ ...challenge, attempts: 1 })
      .mockResolvedValueOnce({ ...challenge, consumedAt: new Date() });

    const result = await verifyOtp({ ...identity, otp: "123456" });
    const claims = jwt.verify(result.verificationToken, process.env.JWT_SECRET, {
      issuer: "indexia-finance",
      audience: "eligibility-calculator",
    });

    expect(claims).toMatchObject({
      purpose: "eligibility-verification",
      mobile: identity.mobile,
      email: identity.email,
      productKey: "personal",
    });
    expect(result).toMatchObject({
      mobile: identity.mobile,
      expiresInSeconds: 900,
    });
    expect(EligibilityOtp.findOneAndUpdate).toHaveBeenCalledTimes(3);
  });

  it("rejects OTP requests outside development and test without SMS delivery", async () => {
    process.env.NODE_ENV = "production";
    assertOtpDeliveryConfigured.mockImplementation(() => {
      throw Object.assign(new Error("SMS OTP delivery is not configured."), { statusCode: 503 });
    });

    await expect(requestOtp(identity)).rejects.toMatchObject({
      statusCode: 503,
      message: "SMS OTP delivery is not configured.",
    });
    expect(EligibilityOtp.findOneAndUpdate).not.toHaveBeenCalled();
    expect(EligibilityOtpQuota.findOneAndUpdate).not.toHaveBeenCalled();
    expect(sendOTP).not.toHaveBeenCalled();
  });

  it("uses the provider session instead of storing an OTP hash", async () => {
    sendOTP.mockResolvedValue({ providerSessionId: "provider-session", localOtp: "" });
    verifyOTP.mockResolvedValue(true);
    EligibilityOtp.findOneAndUpdate.mockResolvedValue({ _id: "challenge-1" });

    await requestOtp(identity);
    const saved = EligibilityOtp.findOneAndUpdate.mock.calls[0][1].$set;
    expect(saved).toMatchObject({
      otpHash: "",
      providerSessionId: "provider-session",
    });

    const challenge = {
      _id: "challenge-1",
      mobile: identity.mobile,
      productKey: "personal",
      email: identity.email,
      providerSessionId: "provider-session",
      attempts: 0,
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
    };
    EligibilityOtp.findOne.mockResolvedValue(challenge);
    EligibilityOtp.findOneAndUpdate
      .mockResolvedValueOnce({ ...challenge, attempts: 1 })
      .mockResolvedValueOnce({ ...challenge, consumedAt: new Date() });

    await verifyOtp({ ...identity, otp: "123456" });
    expect(verifyOTP).toHaveBeenCalledWith({
      providerSessionId: "provider-session",
      submittedOtp: "123456",
    });
  });

  it("counts an incorrect OTP attempt", async () => {
    const challenge = {
      _id: "challenge-1",
      mobile: identity.mobile,
      email: identity.email,
      otpHash: "0".repeat(64),
      attempts: 0,
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
    };
    EligibilityOtp.findOne.mockResolvedValue(challenge);
    EligibilityOtp.findOneAndUpdate.mockResolvedValue({ ...challenge, attempts: 1 });

    await expect(verifyOtp({ ...identity, otp: "123456" })).rejects.toMatchObject({
      statusCode: 400,
      message: "Invalid or expired OTP",
    });
    expect(EligibilityOtp.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it("requires a verification token on protected API requests", () => {
    const json = jest.fn();
    const next = jest.fn();
    const req = { get: jest.fn().mockReturnValue("") };
    const res = { status: jest.fn(() => ({ json })) };

    requireEligibilityVerification()(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "ELIGIBILITY_VERIFICATION_REQUIRED" }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("accepts a token with eligibility purpose and expected audience", () => {
    const token = jwt.sign(
      {
        purpose: "eligibility-verification",
        mobile: identity.mobile,
        email: identity.email,
        productKey: "personal",
      },
      process.env.JWT_SECRET,
      {
        expiresIn: "5m",
        issuer: "indexia-finance",
        audience: "eligibility-calculator",
      },
    );
    const next = jest.fn();
    const req = {
      body: { product: "personal" },
      get: jest.fn().mockReturnValue(`Bearer ${token}`),
    };

    requireEligibilityVerification()(req, {}, next);

    expect(req.eligibilityIdentity).toEqual({
      mobile: identity.mobile,
      email: identity.email,
      productKey: "personal",
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("does not allow a verified product token to check another product", () => {
    const token = jwt.sign(
      {
        purpose: "eligibility-verification",
        mobile: identity.mobile,
        email: identity.email,
        productKey: "personal",
      },
      process.env.JWT_SECRET,
      {
        expiresIn: "5m",
        issuer: "indexia-finance",
        audience: "eligibility-calculator",
      },
    );
    const json = jest.fn();
    const next = jest.fn();
    const req = {
      body: { product: "home" },
      get: jest.fn().mockReturnValue(`Bearer ${token}`),
    };

    requireEligibilityVerification()(req, { status: jest.fn(() => ({ json })) }, next);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "ELIGIBILITY_PRODUCT_MISMATCH" }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects eligibility submission when contacts differ from verified identity", async () => {
    await expect(
      eligibilityService.createEligibilityCheck(
        {
          fullName: "Applicant Name",
          mobile: identity.mobile,
          email: identity.email,
          dob: "1992-06-15",
          authorized: true,
          creditScore: 755,
          monthlyIncome: 85000,
          existingEmi: 10000,
        },
        "personal",
        {
          mobile: identity.mobile,
          email: "different@example.com",
          productKey: "personal",
        },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});

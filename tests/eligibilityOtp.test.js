jest.mock("../src/modules/eligibility/eligibilityOtp.model", () => ({
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
  deleteOne: jest.fn(),
}));
jest.mock("../src/utils/sendOTP", () => jest.fn());

const jwt = require("jsonwebtoken");
const EligibilityOtp = require("../src/modules/eligibility/eligibilityOtp.model");
const sendOTP = require("../src/utils/sendOTP");
const { requestOtp, verifyOtp } = require("../src/modules/eligibility/eligibilityOtp.service");
const requireEligibilityVerification = require("../src/modules/eligibility/eligibilityVerification.middleware");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const identity = {
  mobile: "9876543210",
  email: "applicant@example.com",
};

describe("eligibility OTP verification", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "eligibility-otp-test-secret";
    process.env.STATIC_OTP = "123456";
    sendOTP.mockResolvedValue(true);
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
          email: identity.email,
          attempts: 0,
          otpHash: expect.not.stringContaining("123456"),
        }),
      },
      expect.objectContaining({ upsert: true, new: true }),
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

  it("allows another OTP request for the same mobile and email", async () => {
    EligibilityOtp.findOneAndUpdate.mockResolvedValue({ _id: "challenge-1" });

    await requestOtp(identity);
    await requestOtp(identity);

    expect(EligibilityOtp.findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(sendOTP).toHaveBeenCalledTimes(2);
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
    });
    expect(result).toMatchObject({
      mobile: identity.mobile,
      expiresInSeconds: 900,
    });
    expect(EligibilityOtp.findOneAndUpdate).toHaveBeenCalledTimes(3);
  });

  it("rejects OTP requests outside development and test without SMS delivery", async () => {
    process.env.NODE_ENV = "production";

    await expect(requestOtp(identity)).rejects.toMatchObject({
      statusCode: 503,
      message: "Eligibility OTP delivery is not configured",
    });
    expect(EligibilityOtp.findOneAndUpdate).not.toHaveBeenCalled();
    expect(sendOTP).not.toHaveBeenCalled();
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

    requireEligibilityVerification(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "ELIGIBILITY_VERIFICATION_REQUIRED" }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("accepts a token with eligibility purpose and expected audience", () => {
    const token = jwt.sign(
      { purpose: "eligibility-verification", ...identity },
      process.env.JWT_SECRET,
      {
        expiresIn: "5m",
        issuer: "indexia-finance",
        audience: "eligibility-calculator",
      },
    );
    const next = jest.fn();
    const req = { get: jest.fn().mockReturnValue(`Bearer ${token}`) };

    requireEligibilityVerification(req, {}, next);

    expect(req.eligibilityIdentity).toEqual(identity);
    expect(next).toHaveBeenCalledTimes(1);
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
        { ...identity, email: "different@example.com" },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});

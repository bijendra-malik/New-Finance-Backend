jest.mock("../src/modules/emailOtp/emailOtp.model", () => ({
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));
jest.mock("../src/utils/sendEmail", () => jest.fn());

const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const EmailOtp = require("../src/modules/emailOtp/emailOtp.model");
const sendEmail = require("../src/utils/sendEmail");
const { requestOtp, verifyOtp } = require("../src/modules/emailOtp/emailOtp.service");

const EMAIL = "applicant@example.com";
const OTP = "123456";

const hashFor = (otp) =>
  crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(`${EMAIL}:${otp}`)
    .digest("hex");

describe("email OTP service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "email-otp-test-secret";
    process.env.STATIC_OTP = OTP;
    sendEmail.mockResolvedValue({ sent: true });
    EmailOtp.findOne.mockResolvedValue(null);
    EmailOtp.findOneAndUpdate.mockResolvedValue({});
  });

  describe("requestOtp", () => {
    it("mails the OTP and stores only its hash", async () => {
      const result = await requestOtp({ email: " Applicant@Example.com " });

      expect(result).toEqual({ expiresInSeconds: 300, resendAfterSeconds: 60 });
      expect(sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: EMAIL,
          html: expect.stringContaining(OTP),
          text: expect.stringContaining(OTP),
        }),
      );

      const [filter, update] = EmailOtp.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({ email: EMAIL });
      expect(update.$set.otpHash).toBe(hashFor(OTP));
      expect(update.$set.otpHash).not.toContain(OTP);
      expect(update.$set.attempts).toBe(0);
      expect(update.$set.consumedAt).toBeNull();
      expect(update.$set.expiresAt.getTime()).toBeGreaterThan(Date.now() + 4 * 60 * 1000);
      expect(update.$push.sends.$each).toHaveLength(1);
    });

    it("rejects an invalid email", async () => {
      await expect(requestOtp({ email: "not-an-email" })).rejects.toMatchObject({
        statusCode: 400,
        message: "Enter a valid email address",
      });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it("enforces the 60 second resend cooldown", async () => {
      EmailOtp.findOne.mockResolvedValue({
        requestedAt: new Date(Date.now() - 20 * 1000),
        sends: [new Date()],
      });

      await expect(requestOtp({ email: EMAIL })).rejects.toMatchObject({
        statusCode: 429,
        message: expect.stringContaining("Please wait"),
      });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it("allows a resend after the cooldown", async () => {
      EmailOtp.findOne.mockResolvedValue({
        requestedAt: new Date(Date.now() - 61 * 1000),
        sends: [new Date(Date.now() - 61 * 1000)],
      });

      await expect(requestOtp({ email: EMAIL })).resolves.toMatchObject({
        expiresInSeconds: 300,
      });
      expect(sendEmail).toHaveBeenCalledTimes(1);
    });

    it("blocks more than 5 OTP sends per email per hour", async () => {
      const sends = [5, 4, 3, 2, 1].map(
        (minutesAgo) => new Date(Date.now() - minutesAgo * 60 * 1000),
      );
      EmailOtp.findOne.mockResolvedValue({
        requestedAt: new Date(Date.now() - 5 * 60 * 1000),
        sends,
      });

      await expect(requestOtp({ email: EMAIL })).rejects.toMatchObject({
        statusCode: 429,
        message: "Too many OTP requests for this email. Please try again later.",
        retryAfter: { seconds: expect.any(Number) },
      });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it("returns 503 and saves nothing when the mail fails", async () => {
      sendEmail.mockResolvedValue({ sent: false, error: "connect ETIMEDOUT" });

      await expect(requestOtp({ email: EMAIL })).rejects.toMatchObject({
        statusCode: 503,
        message: "Unable to send OTP. Please try again later.",
      });
      expect(EmailOtp.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it("rejects a parallel send for the same email while one is in flight", async () => {
      let finishMail;
      sendEmail.mockImplementation(
        () => new Promise((resolve) => { finishMail = resolve; }),
      );

      const first = requestOtp({ email: EMAIL });
      await expect(requestOtp({ email: EMAIL })).rejects.toMatchObject({
        statusCode: 429,
        message: expect.stringContaining("Please wait"),
      });

      finishMail({ sent: true });
      await expect(first).resolves.toMatchObject({ expiresInSeconds: 300 });
      expect(sendEmail).toHaveBeenCalledTimes(1);
    });
  });

  describe("verifyOtp", () => {
    const mockChallenge = () => {
      EmailOtp.findOne.mockResolvedValue({ _id: "challenge-1" });
      EmailOtp.findOneAndUpdate
        .mockResolvedValueOnce({ _id: "challenge-1", otpHash: hashFor(OTP) })
        .mockResolvedValueOnce({ _id: "challenge-1", consumedAt: new Date() });
    };

    it("verifies the OTP, marks it consumed and returns a 15 minute token", async () => {
      mockChallenge();

      const result = await verifyOtp({ email: "Applicant@Example.com", otp: ` ${OTP} ` });

      expect(result).toMatchObject({
        tokenType: "Bearer",
        expiresInSeconds: 900,
        verificationToken: expect.any(String),
      });
      const claims = jwt.verify(result.verificationToken, process.env.JWT_SECRET, {
        issuer: "indexia-finance",
        audience: "email-verification",
      });
      expect(claims).toMatchObject({ purpose: "email-verification", email: EMAIL });

      expect(EmailOtp.findOneAndUpdate.mock.calls[1][0]).toEqual({
        _id: "challenge-1",
        consumedAt: null,
        expiresAt: { $gt: expect.any(Date) },
      });
      expect(EmailOtp.findOneAndUpdate.mock.calls[1][1]).toEqual({
        $set: { consumedAt: expect.any(Date) },
      });
    });

    it("rejects a wrong OTP without consuming it", async () => {
      EmailOtp.findOne.mockResolvedValue({ _id: "challenge-1" });
      EmailOtp.findOneAndUpdate.mockResolvedValueOnce({
        _id: "challenge-1",
        otpHash: hashFor("654321"),
      });

      await expect(verifyOtp({ email: EMAIL, otp: OTP })).rejects.toMatchObject({
        statusCode: 400,
        message: "Invalid or expired OTP",
      });
      expect(EmailOtp.findOneAndUpdate).toHaveBeenCalledTimes(1);
    });

    it("rejects when no active OTP exists (expired, used or attempts exceeded)", async () => {
      await expect(verifyOtp({ email: EMAIL, otp: OTP })).rejects.toMatchObject({
        statusCode: 400,
        message: "Invalid or expired OTP",
      });
    });

    it("rejects when the OTP was consumed by another request", async () => {
      EmailOtp.findOne.mockResolvedValue({ _id: "challenge-1" });
      EmailOtp.findOneAndUpdate
        .mockResolvedValueOnce({ _id: "challenge-1", otpHash: hashFor(OTP) })
        .mockResolvedValueOnce(null);

      await expect(verifyOtp({ email: EMAIL, otp: OTP })).rejects.toMatchObject({
        statusCode: 400,
        message: "Invalid or expired OTP",
      });
    });

    it("rejects an otp that is not 6 digits", async () => {
      await expect(verifyOtp({ email: EMAIL, otp: "12ab" })).rejects.toMatchObject({
        statusCode: 400,
        message: "Enter a valid 6-digit OTP",
      });
      expect(EmailOtp.findOne).not.toHaveBeenCalled();
    });
  });
});

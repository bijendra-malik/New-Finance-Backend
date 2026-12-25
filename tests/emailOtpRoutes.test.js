jest.mock("../src/modules/emailOtp/emailOtp.service", () => ({
  requestOtp: jest.fn(),
  verifyOtp: jest.fn(),
}));

const http = require("node:http");
const express = require("express");
const router = require("../src/modules/emailOtp/emailOtp.routes");
const errorMiddleware = require("../src/middleware/error.middleware");
const otpService = require("../src/modules/emailOtp/emailOtp.service");

let server;

const postJson = (path, body) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path,
        method: "POST",
        headers: { "Content-Type": "application/json" },
      },
      (response) => {
        let responseBody = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          responseBody += chunk;
        });
        response.on("end", () => {
          resolve({ status: response.statusCode, body: JSON.parse(responseBody) });
        });
      },
    );
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });

beforeAll((done) => {
  const app = express();
  app.use(express.json());
  app.use("/api/otp", router);
  app.use(errorMiddleware);
  server = app.listen(0, done);
});

afterAll((done) => {
  server.close(done);
});

beforeEach(() => {
  jest.clearAllMocks();
  otpService.requestOtp.mockResolvedValue({
    expiresInSeconds: 300,
    resendAfterSeconds: 60,
  });
  otpService.verifyOtp.mockResolvedValue({
    verificationToken: "test-token",
    tokenType: "Bearer",
    expiresInSeconds: 900,
  });
});

describe("email OTP routes", () => {
  it("sends an OTP", async () => {
    const response = await postJson("/api/otp/email/send", {
      email: "applicant@example.com",
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: "OTP sent to your email",
      expiresInSeconds: 300,
      resendAfterSeconds: 60,
    });
    expect(otpService.requestOtp).toHaveBeenCalledWith({
      email: "applicant@example.com",
    });
  });

  it("verifies an OTP", async () => {
    const response = await postJson("/api/otp/email/verify", {
      email: "applicant@example.com",
      otp: "123456",
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: "Email verified",
      verified: true,
      verificationToken: "test-token",
      tokenType: "Bearer",
      expiresInSeconds: 900,
    });
    expect(otpService.verifyOtp).toHaveBeenCalledWith({
      email: "applicant@example.com",
      otp: "123456",
    });
  });

  it("rejects an invalid email with 400", async () => {
    const response = await postJson("/api/otp/email/send", { email: "bad" });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Enter a valid email address");
    expect(otpService.requestOtp).not.toHaveBeenCalled();
  });

  it("rejects an otp that is not 6 digits with 400", async () => {
    const response = await postJson("/api/otp/email/verify", {
      email: "applicant@example.com",
      otp: "12345",
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Enter a valid 6-digit OTP");
    expect(otpService.verifyOtp).not.toHaveBeenCalled();
  });

  it("passes a 503 mail failure through", async () => {
    const error = new Error("Unable to send OTP. Please try again later.");
    error.statusCode = 503;
    otpService.requestOtp.mockRejectedValue(error);

    const response = await postJson("/api/otp/email/send", {
      email: "applicant@example.com",
    });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      success: false,
      message: "Unable to send OTP. Please try again later.",
    });
  });
});

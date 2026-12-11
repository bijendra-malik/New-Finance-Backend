jest.mock("../src/modules/eligibility/eligibilityOtp.service", () => ({
  requestOtp: jest.fn().mockResolvedValue({
    mobile: "9876543210",
    product: "personal",
    expiresInSeconds: 300,
    nextStep: "verify-otp",
  }),
  verifyOtp: jest.fn().mockResolvedValue({
    mobile: "9876543210",
    product: "personal",
    verificationToken: "test-token",
  }),
}));

const http = require("node:http");
const express = require("express");
const router = require("../src/modules/eligibility/eligibility.routes");
const otpService = require("../src/modules/eligibility/eligibilityOtp.service");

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
          resolve({
            status: response.statusCode,
            body: JSON.parse(responseBody),
          });
        });
      },
    );
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });

beforeAll((done) => {
  const app = express();
  app.use(express.json());
  app.use("/api/eligibility", router);
  server = app.listen(0, done);
});

afterAll((done) => {
  server.close(done);
});

beforeEach(() => {
  jest.clearAllMocks();
  otpService.requestOtp.mockResolvedValue({
    mobile: "9876543210",
    product: "personal",
    expiresInSeconds: 300,
    nextStep: "verify-otp",
  });
  otpService.verifyOtp.mockResolvedValue({
    mobile: "9876543210",
    product: "personal",
    verificationToken: "test-token",
  });
});

describe("product-scoped eligibility OTP routes", () => {
  it("takes the OTP request product from the URL", async () => {
    const response = await postJson(
      "/api/eligibility/verification/personal-loan/request-otp",
      { mobile: "9876543210", email: "applicant@example.com" },
    );

    expect(response.status).toBe(200);
    expect(otpService.requestOtp).toHaveBeenCalledWith({
      mobile: "9876543210",
      email: "applicant@example.com",
      product: "personal-loan",
    });
  });

  it("takes the OTP verification product from the URL", async () => {
    const response = await postJson(
      "/api/eligibility/verification/personal-loan/verify-otp",
      {
        mobile: "9876543210",
        email: "applicant@example.com",
        otp: "123456",
      },
    );

    expect(response.status).toBe(200);
    expect(otpService.verifyOtp).toHaveBeenCalledWith({
      mobile: "9876543210",
      email: "applicant@example.com",
      otp: "123456",
      product: "personal-loan",
    });
  });
});

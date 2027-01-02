const {
  sendOTP,
  verifyOTP,
  assertOtpDeliveryConfigured,
} = require("../src/utils/sendOTP");

const API_KEY = "test-api-key";
const TEMPLATE_NAME = "IndexiaOTP";

describe("2Factor SMS OTP delivery", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalApiKey = process.env.TWO_FACTOR_API_KEY;
  const originalTemplateName = process.env.TWO_FACTOR_OTP_TEMPLATE_NAME;

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    delete process.env.TWO_FACTOR_API_KEY;
    delete process.env.TWO_FACTOR_OTP_TEMPLATE_NAME;
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalApiKey === undefined) delete process.env.TWO_FACTOR_API_KEY;
    else process.env.TWO_FACTOR_API_KEY = originalApiKey;
    if (originalTemplateName === undefined) delete process.env.TWO_FACTOR_OTP_TEMPLATE_NAME;
    else process.env.TWO_FACTOR_OTP_TEMPLATE_NAME = originalTemplateName;
  });

  const configureProvider = () => {
    process.env.TWO_FACTOR_API_KEY = API_KEY;
    process.env.TWO_FACTOR_OTP_TEMPLATE_NAME = TEMPLATE_NAME;
  };

  const response = (payload, ok = true) => ({
    ok,
    json: jest.fn().mockResolvedValue(payload),
  });

  it("requests an AUTOGEN OTP and returns its provider session", async () => {
    configureProvider();
    jest.spyOn(global, "fetch").mockResolvedValue(
      response({ Status: "Success", Details: "provider-session" }),
    );

    await expect(sendOTP("9876543210", "123456")).resolves.toEqual({
      providerSessionId: "provider-session",
      localOtp: "",
    });
    expect(global.fetch).toHaveBeenCalledWith(
      `https://2factor.in/API/V1/${API_KEY}/SMS/919876543210/AUTOGEN/${TEMPLATE_NAME}`,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("verifies the provider session and returns false for a mismatched OTP", async () => {
    configureProvider();
    jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(response({ Status: "Success", Details: "OTP Matched" }))
      .mockResolvedValueOnce(response({ Status: "Error", Details: "OTP Mismatch" }));

    await expect(
      verifyOTP({ providerSessionId: "provider-session", submittedOtp: "123456" }),
    ).resolves.toBe(true);
    await expect(
      verifyOTP({ providerSessionId: "provider-session", submittedOtp: "000000" }),
    ).resolves.toBe(false);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("rejects a provider outage without exposing the API key", async () => {
    configureProvider();
    jest.spyOn(global, "fetch").mockRejectedValue(new Error(`failed for ${API_KEY}`));

    const error = await sendOTP("9876543210", "123456").catch((failure) => failure);
    expect(error).toMatchObject({
      statusCode: 502,
      message: "SMS OTP provider is unavailable. Please try again later.",
    });
    expect(error.message).not.toContain(API_KEY);
  });

  it("requires complete provider configuration in production", () => {
    process.env.NODE_ENV = "production";

    let error;
    try {
      assertOtpDeliveryConfigured();
    } catch (failure) {
      error = failure;
    }
    expect(error).toMatchObject({
      statusCode: 503,
      message: "SMS OTP delivery is not configured.",
    });
  });

  it("never accepts a local OTP without a provider session in production", async () => {
    process.env.NODE_ENV = "production";
    configureProvider();
    const fetchSpy = jest.spyOn(global, "fetch");

    await expect(
      verifyOTP({ providerSessionId: "", localOtp: "123456", submittedOtp: "123456" }),
    ).resolves.toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps local OTP delivery available outside production when unconfigured", async () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});

    await expect(sendOTP("9876543210", "123456")).resolves.toEqual({
      providerSessionId: "",
      localOtp: "123456",
    });
    expect(log).toHaveBeenCalledTimes(1);
  });
});

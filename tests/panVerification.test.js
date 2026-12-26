const originalFetch = global.fetch;
const originalEnv = {
  JWT_SECRET: process.env.JWT_SECRET,
  TOTAL_EKYC_BASE_URL: process.env.TOTAL_EKYC_BASE_URL,
  TOTAL_EKYC_TOKEN: process.env.TOTAL_EKYC_TOKEN,
};

const panService = require("../src/modules/kyc/panVerification.service");

const validProviderResponse = (overrides = {}) => ({
  status: "success",
  data: {
    status: "valid",
    pan_number: "ABCDE1234F",
    full_name: "SAMPLE   PERSON",
    date_of_birth: "1995-05-15",
    ...overrides,
  },
});

const response = (json, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: jest.fn().mockResolvedValue(json),
});

describe("PAN verification", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "pan-test-secret";
    process.env.TOTAL_EKYC_BASE_URL = "https://test.totalekyc.example";
    process.env.TOTAL_EKYC_TOKEN = "server-only-token";
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("verifies valid provider data, compares the normalized name, and issues a bound proof", async () => {
    global.fetch.mockResolvedValue(response(validProviderResponse({ address: "private provider data" })));

    const result = await panService.verifyPan({
      name: "Sample Person",
      panNumber: "abcde1234f",
      dob: "1995-05-15",
    });

    expect(result).toMatchObject({ verified: true });
    expect(result.verificationToken).toEqual(expect.any(String));
    expect(global.fetch).toHaveBeenCalledWith(
      "https://test.totalekyc.example/api/kyc/pan/comprehensive",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer server-only-token" }),
        body: JSON.stringify({ id_number: "ABCDE1234F", remark: "customer-pan-verification" }),
      })
    );
    expect(result).not.toHaveProperty("data");

    expect(() =>
      panService.assertVerificationProof({
        token: result.verificationToken,
        name: "SAMPLE Person",
        panNumber: "ABCDE1234F",
        dob: "1995-05-15",
      })
    ).not.toThrow();
  });

  it("does not issue proof for invalid PAN or a name mismatch", async () => {
    global.fetch.mockResolvedValue(response({
      status: "success",
      data: { status: "invalid" },
    }));

    const invalidPan = await panService.verifyPan({
      name: "Sample Person",
      panNumber: "ABCDE1234F",
      dob: "1995-05-15",
    });
    expect(invalidPan).toMatchObject({ verified: false, code: "INVALID_PAN" });
    expect(invalidPan).not.toHaveProperty("verificationToken");

    global.fetch.mockResolvedValue(response(validProviderResponse()));
    const nameMismatch = await panService.verifyPan({
      name: "Other Person",
      panNumber: "ABCDE1234F",
      dob: "1995-05-15",
    });
    expect(nameMismatch).toMatchObject({ verified: false, code: "NAME_MISMATCH" });
    expect(nameMismatch).not.toHaveProperty("verificationToken");
  });

  it("rejects a proof bound to a different PAN and treats provider failures as service errors", async () => {
    global.fetch.mockResolvedValue(response(validProviderResponse()));
    const result = await panService.verifyPan({
      name: "Sample Person",
      panNumber: "ABCDE1234F",
      dob: "1995-05-15",
    });

    expect(() =>
      panService.assertVerificationProof({
        token: result.verificationToken,
        name: "Sample Person",
        panNumber: "ABCDE1234G",
        dob: "1995-05-15",
      })
    ).toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(() =>
      panService.assertVerificationProof({
        token: result.verificationToken,
        name: "Other Person",
        panNumber: "ABCDE1234F",
        dob: "1995-05-15",
      })
    ).toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(() =>
      panService.assertVerificationProof({
        token: result.verificationToken,
        name: "Sample Person",
        panNumber: "ABCDE1234F",
        dob: "1996-05-15",
      })
    ).toThrow(expect.objectContaining({ statusCode: 400 }));

    global.fetch.mockResolvedValue(response({ status: "error" }, 401));
    await expect(
      panService.verifyPan({ name: "Sample Person", panNumber: "ABCDE1234F", dob: "1995-05-15" })
    ).rejects.toMatchObject({ statusCode: 502, code: "PAN_PROVIDER_AUTH_FAILED" });

    global.fetch.mockRejectedValue(new Error("network unavailable"));
    await expect(
      panService.verifyPan({ name: "Sample Person", panNumber: "ABCDE1234F", dob: "1995-05-15" })
    ).rejects.toMatchObject({ statusCode: 502, code: "PAN_PROVIDER_UNREACHABLE" });
  });

  it("rejects a proof after its five-minute expiry", async () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, "now").mockReturnValue(now);
    global.fetch.mockResolvedValue(response(validProviderResponse()));
    const result = await panService.verifyPan({
      name: "Sample Person",
      panNumber: "ABCDE1234F",
      dob: "1995-05-15",
    });
    clock.mockReturnValue(now + 6 * 60 * 1000);

    expect(() =>
      panService.assertVerificationProof({
        token: result.verificationToken,
        name: "Sample Person",
        panNumber: "ABCDE1234F",
        dob: "1995-05-15",
      })
    ).toThrow(expect.objectContaining({ statusCode: 400, code: "PAN_VERIFICATION_REQUIRED" }));
  });

  it("rejects a date of birth mismatch and accepts provider DD/MM/YYYY dates", async () => {
    const providerData = validProviderResponse();
    delete providerData.data.date_of_birth;
    providerData.data.dob = "15/05/1995";
    global.fetch.mockResolvedValue(response(providerData));

    const result = await panService.verifyPan({
      name: "Sample Person",
      panNumber: "ABCDE1234F",
      dob: "1995-05-15",
    });
    expect(result.verified).toBe(true);

    global.fetch.mockResolvedValue(response(validProviderResponse({ date_of_birth: "1996-05-15" })));
    const mismatch = await panService.verifyPan({
      name: "Sample Person",
      panNumber: "ABCDE1234F",
      dob: "1995-05-15",
    });
    expect(mismatch).toMatchObject({ verified: false, code: "DOB_MISMATCH" });
  });
});

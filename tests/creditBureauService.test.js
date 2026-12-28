const originalFetch = global.fetch;
const originalEnv = {
  TOTAL_EKYC_BASE_URL: process.env.TOTAL_EKYC_BASE_URL,
  TOTAL_EKYC_TOKEN: process.env.TOTAL_EKYC_TOKEN,
};

const bureauService = require("../src/modules/creditScore/creditBureau.service");

describe("CRIF V2 Combine request", () => {
  beforeEach(() => {
    process.env.TOTAL_EKYC_BASE_URL = "https://test.totalekyc.example/";
    process.env.TOTAL_EKYC_TOKEN = "shared-total-ekyc-token";
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      json: jest.fn().mockResolvedValue({ status: "success", data: {} }),
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("uses the PAN provider base URL and token with the CRIF Combine path and request fields", async () => {
    await expect(
      bureauService.fetchCrif({
        name: "Sample Person",
        mobile: "9876543210",
        remark: "CS123",
      })
    ).rejects.toMatchObject({ code: "REPORT_BAD_RESPONSE" });

    expect(global.fetch).toHaveBeenCalledWith(
      "https://test.totalekyc.example/api/credit-report/individual/crif/v2/combine",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer shared-total-ekyc-token",
        }),
        body: JSON.stringify({
          name: "Sample Person",
          mobile: "9876543210",
          remark: "CS123",
        }),
      })
    );
  });
});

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
          consent: true,
          remark: "CS123",
        }),
      })
    );
  });

  it("does not label every CRIF 400/422 response as a name/mobile mismatch", async () => {
    const providerResponse = {
      status: "error",
      message: "Invalid mobile format",
    };
    global.fetch.mockResolvedValue({
      status: 422,
      json: jest.fn().mockResolvedValue(providerResponse),
    });

    await expect(
      bureauService.fetchCrif({
        name: "Sample Person",
        mobile: "9876543210",
        remark: "CS123",
      })
    ).rejects.toMatchObject({
      code: "REPORT_REQUEST_REJECTED",
      providerDiagnostic: {
        provider: "CRIF",
        httpStatus: 422,
        response: providerResponse,
      },
    });
  });

  it("labels a CRIF response as mismatch only when its message explicitly says so", async () => {
    global.fetch.mockResolvedValue({
      status: 422,
      json: jest.fn().mockResolvedValue({
        status: "error",
        message: "Name and mobile number did not match",
      }),
    });

    await expect(
      bureauService.fetchCrif({
        name: "Sample Person",
        mobile: "9876543210",
        remark: "CS123",
      })
    ).rejects.toMatchObject({ code: "DETAILS_MISMATCH" });
  });

  it("reports a CRIF no-data response as NO_CREDIT_RECORD", async () => {
    global.fetch.mockResolvedValue({
      status: 422,
      json: jest.fn().mockResolvedValue({
        status: "error",
        transaction_id: "TXN-PROD-TEST",
        error_message: "No data found in CRIF,Please re-verify details",
      }),
    });

    await expect(
      bureauService.fetchCrif({
        name: "Sample Person",
        mobile: "9876543210",
        remark: "CS123",
      })
    ).rejects.toMatchObject({ code: "NO_CREDIT_RECORD", noHit: true });
  });

  it("sends the order consent flag to CRIF", async () => {
    global.fetch.mockResolvedValue({
      status: 200,
      json: jest.fn().mockResolvedValue({ status: "success", data: { credit_report: { HEADER: { STATUS: "SUCCESS" } } } }),
    });

    await bureauService.fetchCreditReport({
      bureau: "crif",
      firstName: "Sample",
      lastName: "Person",
      mobile: "9876543210",
      consent: true,
      orderId: "CS123",
    });

    expect(global.fetch).toHaveBeenCalledWith(
      "https://test.totalekyc.example/api/credit-report/individual/crif/v2/combine",
      expect.objectContaining({
        body: JSON.stringify({
          name: "Sample Person",
          mobile: "9876543210",
          consent: true,
          remark: "CS123",
        }),
      })
    );
  });

  it("parses a successful Combine score even when historical trends contain no-hit labels", async () => {
    const responseJson = {
      status: "success",
      transaction_id: "TXN-PROD-REDACTED",
      data: {
        credit_report: {
          HEADER: {
            STATUS: "SUCCESS",
            "REPORT-ID": "REPORT-REDACTED",
          },
          TRENDS: {
            DESCRIPTION: "No Hit|No Hit",
          },
          SCORES: {
            SCORE: {
              "SCORE-TYPE": "REDACTED",
              "SCORE-VALUE": "744",
            },
          },
        },
        credit_report_link: "https://provider.example/report.pdf?signature=REDACTED",
      },
    };
    global.fetch.mockResolvedValue({
      status: 200,
      json: jest.fn().mockResolvedValue(responseJson),
    });

    await expect(
      bureauService.fetchCrif({
        name: "Redacted Customer",
        mobile: "0000000000",
        remark: "CS123",
      })
    ).resolves.toMatchObject({
      hit: true,
      score: 744,
      provider: "CRIF High Mark",
      referenceId: "REPORT-REDACTED",
      transactionId: "TXN-PROD-REDACTED",
      reportUrl: "https://provider.example/report.pdf?signature=REDACTED",
      reportData: responseJson,
    });
  });
});

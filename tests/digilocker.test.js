const express = require("express");
const http = require("node:http");
const {
  digilockerInitializeLimiter,
  digilockerStatusLimiter,
} = require("../src/middleware/rateLimit.middleware");
const originalFetch = global.fetch;
const originalEnv = {
  TOTAL_EKYC_BASE_URL: process.env.TOTAL_EKYC_BASE_URL,
  TOTAL_EKYC_TOKEN: process.env.TOTAL_EKYC_TOKEN,
  DIGILOCKER_REDIRECT_URL: process.env.DIGILOCKER_REDIRECT_URL,
  FRONTEND_URL: process.env.FRONTEND_URL,
};

const router = require("../src/modules/kyc/digilocker.routes");
const errorMiddleware = require("../src/middleware/error.middleware");

let server;

const post = (body) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path: "/api/kyc/digilocker/initialize",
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
            headers: response.headers,
            body: responseBody ? JSON.parse(responseBody) : undefined,
          });
        });
      }
    );
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });

const getStatus = (query) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path: `/api/kyc/digilocker/status?${new URLSearchParams(query)}`,
        method: "GET",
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
            headers: response.headers,
            body: responseBody ? JSON.parse(responseBody) : undefined,
          });
        });
      }
    );
    request.on("error", reject);
    request.end();
  });

const providerResponse = (overrides = {}) => ({
  ok: true,
  status: 200,
  json: jest.fn().mockResolvedValue({
    status: "success",
    transaction_id: "TXN-DIGILOCKER-123",
    data: {
      url: "https://digilocker-sdk.notbot.in/?token=session-secret",
      token: "session-secret",
      client_id: "digilocker_client-123",
      expiry_seconds: 1200,
    },
    ...overrides,
  }),
});

const successfulStatusResponse = () => ({
  ok: true,
  status: 200,
  json: jest.fn().mockResolvedValue({
    status: "success",
    transaction_id: "TXN-STATUS-123",
    data: {
      status: "client_initiated",
      completed: false,
      failed: false,
      error_count: 0,
      aadhaar_linked: false,
    },
  }),
});

beforeAll((done) => {
  const app = express();
  app.use(express.json());
  app.use("/api/kyc/digilocker", router);
  app.use(errorMiddleware);
  server = app.listen(0, done);
});

beforeEach(() => {
  digilockerInitializeLimiter.resetKey("::ffff:127.0.0.1");
  digilockerStatusLimiter.resetKey("::ffff:127.0.0.1");
  process.env.TOTAL_EKYC_BASE_URL = "https://test.totalekyc.example";
  process.env.TOTAL_EKYC_TOKEN = "server-only-token";
  process.env.DIGILOCKER_REDIRECT_URL = "https://app.example/kyc/digilocker/return";
  process.env.FRONTEND_URL = "https://app.example";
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

afterAll((done) => {
  server.close(done);
});

describe("DigiLocker initialization API", () => {
  it("creates a provider session using backend credentials and returns only the launch URL", async () => {
    global.fetch.mockResolvedValue(providerResponse());

    const response = await post({
      signup_flow: true,
      expiry_minutes: 20,
      remark: "customer-flow-123",
    });

    expect(response.status).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      success: true,
      transactionId: "TXN-DIGILOCKER-123",
      clientId: "digilocker_client-123",
      url: "https://digilocker-sdk.notbot.in/?token=session-secret",
      expiresIn: 1200,
    });
    expect(response.body).not.toHaveProperty("token");
    expect(global.fetch).toHaveBeenCalledWith(
      "https://test.totalekyc.example/api/kyc/digilocker/initialize",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer server-only-token",
        }),
        body: JSON.stringify({
          signup_flow: true,
          redirect_url: "https://app.example/kyc/digilocker/return",
          expiry_minutes: 20,
          remark: "customer-flow-123",
        }),
      })
    );
  });

  it("defaults the expiry and rejects invalid input before calling the provider", async () => {
    const missingFlow = await post({ expiry_minutes: 20 });
    expect(missingFlow.status).toBe(400);

    const invalidExpiry = await post({ signup_flow: false, expiry_minutes: 60 });
    expect(invalidExpiry.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("uses the documented default expiry and rejects malformed provider responses", async () => {
    global.fetch.mockResolvedValue(providerResponse());
    const valid = await post({ signup_flow: false });

    expect(valid.status).toBe(201);
    expect(global.fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: JSON.stringify({
          signup_flow: false,
          redirect_url: "https://app.example/kyc/digilocker/return",
          expiry_minutes: 20,
        }),
      })
    );

    global.fetch.mockResolvedValue(
      providerResponse({
        data: {
          url: "http://unsafe.example/session",
          expiry_seconds: 1200,
        },
      })
    );
    const malformed = await post({ signup_flow: false });
    expect(malformed.status).toBe(502);
    expect(malformed.body.code).toBe("DIGILOCKER_PROVIDER_BAD_RESPONSE");
  });

  it("falls back to the configured frontend URL when a redirect URL is not set", async () => {
    delete process.env.DIGILOCKER_REDIRECT_URL;
    global.fetch.mockResolvedValue(providerResponse());

    const response = await post({ signup_flow: false });

    expect(response.status).toBe(201);
    expect(global.fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: JSON.stringify({
          signup_flow: false,
          redirect_url: "https://app.example",
          expiry_minutes: 20,
        }),
      })
    );
  });

  it("fails closed if neither a redirect URL nor frontend URL is configured", async () => {
    delete process.env.DIGILOCKER_REDIRECT_URL;
    delete process.env.FRONTEND_URL;

    const response = await post({ signup_flow: false });

    expect(response.status).toBe(503);
    expect(response.body.code).toBe("DIGILOCKER_NOT_CONFIGURED");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("checks status by client ID and returns only documented status fields", async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-STATUS-123",
        data: {
          status: "completed",
          completed: true,
          failed: false,
          error_count: 0,
          aadhaar_linked: true,
          error_description: "private provider detail",
        },
      }),
    });

    const response = await getStatus({
      client_id: "digilocker_client-123",
      remark: "customer-flow-123",
    });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      success: true,
      transactionId: "TXN-STATUS-123",
      status: "completed",
      completed: true,
      failed: false,
      aadhaarLinked: true,
      errorCount: 0,
    });
    expect(JSON.stringify(response.body)).not.toContain("private provider detail");
    expect(global.fetch).toHaveBeenCalledWith(
      "https://test.totalekyc.example/api/kyc/digilocker/status?client_id=digilocker_client-123&remark=customer-flow-123",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          Authorization: "Bearer server-only-token",
        }),
      })
    );
  });

  it("rejects malformed client IDs and malformed provider status data", async () => {
    const invalidId = await getStatus({ client_id: "x&remark=bad" });
    expect(invalidId.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();

    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-STATUS-123",
        data: {
          status: "completed",
          completed: true,
          failed: false,
          error_count: 0,
        },
      }),
    });
    const malformed = await getStatus({ client_id: "digilocker_client-123" });
    expect(malformed.status).toBe(502);
    expect(malformed.body.code).toBe("DIGILOCKER_PROVIDER_BAD_RESPONSE");
  });

  it("limits paid status checks to five requests per IP in ten minutes", async () => {
    global.fetch.mockImplementation(async () => successfulStatusResponse());
    const responses = [];

    for (let attempt = 0; attempt < 6; attempt += 1) {
      responses.push(await getStatus({ client_id: "digilocker_client-123" }));
    }

    expect(responses.slice(0, 5).map((response) => response.status)).toEqual(
      Array(5).fill(200)
    );
    expect(responses[5].status).toBe(429);
    expect(global.fetch).toHaveBeenCalledTimes(5);
  });
});

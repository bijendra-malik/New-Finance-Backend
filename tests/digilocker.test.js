const express = require("express");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const {
  digilockerInitializeLimiter,
  digilockerStatusLimiter,
  digilockerXmlLimiter,
  digilockerAddressMatchLimiter,
} = require("../src/middleware/rateLimit.middleware");
const originalFetch = global.fetch;
const originalEnv = {
  TOTAL_EKYC_BASE_URL: process.env.TOTAL_EKYC_BASE_URL,
  TOTAL_EKYC_TOKEN: process.env.TOTAL_EKYC_TOKEN,
  DIGILOCKER_REDIRECT_URL: process.env.DIGILOCKER_REDIRECT_URL,
  FRONTEND_URL: process.env.FRONTEND_URL,
  JWT_SECRET: process.env.JWT_SECRET,
};

const router = require("../src/modules/kyc/digilocker.routes");
const errorMiddleware = require("../src/middleware/error.middleware");
const digilockerService = require("../src/modules/kyc/digilocker.service");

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

const getStatus = (query, token) =>
  getRequest("/api/kyc/digilocker/status", query, token);

const getXml = (query, token) =>
  getRequest("/api/kyc/digilocker/aadhar-xml", query, token);

const getRequest = (path, query, token) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path: `${path}?${new URLSearchParams(query)}`,
        method: "GET",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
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

const postAddressMatch = (body, token) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path: "/api/kyc/digilocker/address-match",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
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

const successfulXmlResponse = () => ({
  ok: true,
  status: 200,
  json: jest.fn().mockResolvedValue({
    status: "success",
    transaction_id: "TXN-XML-123",
    data: {
      client_id: "digilocker_client-123",
      aadhaar_xml_data: {
        full_address: "12 Example Road, Pune, Maharashtra 411001, India",
        masked_aadhaar: "XXXXXXXXXXXX1627",
        zip: "411001",
        address: { vtc: "Pune", state: "Maharashtra", country: "India" },
      },
    },
  }),
});

const makeSessionProof = (clientId) =>
  jwt.sign(
    { purpose: "digilocker-session", clientId },
    process.env.JWT_SECRET,
    { expiresIn: "10m", algorithm: "HS256" }
  );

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
  digilockerXmlLimiter.resetKey("::ffff:127.0.0.1");
  digilockerAddressMatchLimiter.resetKey("::ffff:127.0.0.1");
  process.env.TOTAL_EKYC_BASE_URL = "https://test.totalekyc.example";
  process.env.TOTAL_EKYC_TOKEN = "server-only-token";
  process.env.DIGILOCKER_REDIRECT_URL = "https://app.example/kyc/digilocker/return";
  process.env.FRONTEND_URL = "https://app.example";
  process.env.JWT_SECRET = "digilocker-test-secret";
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
  it("creates a provider session and returns a client-bound session proof", async () => {
    global.fetch.mockResolvedValue(providerResponse());

    const response = await post({
      signup_flow: true,
      expiry_minutes: 20,
      remark: "customer-flow-123",
    });

    expect(response.status).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toMatchObject({
      success: true,
      transactionId: "TXN-DIGILOCKER-123",
      clientId: "digilocker_client-123",
      url: "https://digilocker-sdk.notbot.in/?token=session-secret",
      expiresIn: 1200,
    });
    expect(response.body).not.toHaveProperty("token");
    expect(response.body.sessionProof).toEqual(expect.any(String));
    expect(
      jwt.verify(response.body.sessionProof, process.env.JWT_SECRET, {
        algorithms: ["HS256"],
      })
    ).toMatchObject({
      purpose: "digilocker-session",
      clientId: "digilocker_client-123",
    });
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
    const sessionProof = makeSessionProof("digilocker_client-123");
    global.fetch
      .mockResolvedValueOnce({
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
      })
      .mockResolvedValueOnce(successfulXmlResponse());

    const response = await getStatus({
      client_id: "digilocker_client-123",
      remark: "customer-flow-123",
    }, sessionProof);

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toMatchObject({
      success: true,
      transactionId: "TXN-STATUS-123",
      status: "completed",
      completed: true,
      failed: false,
      aadhaarLinked: true,
      errorCount: 0,
      xmlAccessToken: expect.any(String),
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

  it("issues a short-lived XML proof only after a signed session reports Aadhaar linked", async () => {
    const sessionProof = makeSessionProof("digilocker_client-123");
    global.fetch
      .mockResolvedValueOnce({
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
          },
        }),
      })
      .mockResolvedValueOnce(successfulXmlResponse());

    const ready = await getStatus({ client_id: "digilocker_client-123" }, sessionProof);

    expect(ready.status).toBe(200);
    expect(ready.body.xmlAccessToken).toEqual(expect.any(String));
    expect(
      jwt.verify(ready.body.xmlAccessToken, process.env.JWT_SECRET, {
        algorithms: ["HS256"],
      })
    ).toMatchObject({
      purpose: "digilocker-aadhaar-xml",
      clientId: "digilocker_client-123",
    });

    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        timestamp: "2025-09-10T08:45:24.554Z",
        transaction_id: "TXN-XML-123",
        status: "success",
        data: {
          client_id: "digilocker_client-123",
          digilocker_metadata: { name: "Sample Person", dob: "1990-11-20" },
          aadhaar_xml_data: {
            full_name: "Sample Person",
            masked_aadhaar: "XXXXXXXX1627",
            profile_image: "base64-image-data",
            full_address: "Example address",
          },
          xml_url: "https://provider.example/signed-aadhaar-xml",
        },
        auid: "provider-reference",
      }),
    });

    const xml = await getXml(
      { client_id: "digilocker_client-123" },
      ready.body.xmlAccessToken
    );

    expect(xml.status).toBe(200);
    expect(xml.headers["cache-control"]).toBe("no-store");
    expect(xml.headers.pragma).toBe("no-cache");
    expect(xml.body).toMatchObject({
      success: true,
      data: {
        aadhaar_xml_data: {
          profile_image: "base64-image-data",
          masked_aadhaar: "XXXXXXXX1627",
          full_address: "Example address",
        },
        xml_url: "https://provider.example/signed-aadhaar-xml",
      },
      auid: "provider-reference",
    });
  });

  it("returns the Aadhaar address in status when the flow is completed", async () => {
    const sessionProof = makeSessionProof("digilocker_client-123");
    global.fetch
      .mockResolvedValueOnce({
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
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({
          status: "success",
          transaction_id: "TXN-XML-123",
          data: {
            client_id: "digilocker_client-123",
            aadhaar_xml_data: {
              full_address: "12 Example Road, Pune, Maharashtra 411001, India",
              masked_aadhaar: "XXXXXXXXXXXX1627",
              zip: "411001",
              address: {
                vtc: "Pune",
                state: "Maharashtra",
                country: "India",
              },
            },
          },
        }),
      });

    const response = await getStatus({ client_id: "digilocker_client-123" }, sessionProof);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      completed: true,
      aadhaarLinked: true,
      xmlAccessToken: expect.any(String),
      address: {
        fullAddress: "12 Example Road, Pune, Maharashtra 411001, India",
        city: "Pune",
        state: "Maharashtra",
        pincode: "411001",
        country: "India",
      },
    });
    expect(response.body).not.toHaveProperty("aadhaarAddress");
  });

  it("fails with 502 when the status XML fetch fails", async () => {
    const sessionProof = makeSessionProof("digilocker_client-123");
    global.fetch
      .mockResolvedValueOnce({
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
          },
        }),
      })
      .mockResolvedValueOnce({ ok: false, status: 500, json: jest.fn() });

    const response = await getStatus({ client_id: "digilocker_client-123" }, sessionProof);

    expect(response.status).toBe(502);
    expect(response.body.code).toBe("DIGILOCKER_XML_REQUEST_FAILED");
    expect(response.body).not.toHaveProperty("xmlAccessToken");
    expect(response.body).not.toHaveProperty("address");
  });

  it("does not issue an XML proof for an incomplete DigiLocker flow", async () => {
    const sessionProof = makeSessionProof("digilocker_client-123");
    global.fetch.mockResolvedValue(successfulStatusResponse());

    const response = await getStatus({ client_id: "digilocker_client-123" }, sessionProof);

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty("xmlAccessToken");
  });

  it("does not issue an XML proof when status text conflicts with completion flags", async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-STATUS-123",
        data: {
          status: "client_initiated",
          completed: true,
          failed: false,
          error_count: 0,
          aadhaar_linked: true,
        },
      }),
    });

    const response = await getStatus(
      { client_id: "digilocker_client-123" },
      makeSessionProof("digilocker_client-123")
    );

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty("xmlAccessToken");
  });

  it("requires a matching short-lived XML proof before calling the provider", async () => {
    const mismatchedProof = jwt.sign(
      { purpose: "digilocker-aadhaar-xml", clientId: "digilocker_other-client" },
      process.env.JWT_SECRET,
      { expiresIn: "5m", algorithm: "HS256" }
    );

    const missing = await getXml({ client_id: "digilocker_client-123" });
    expect(missing.status).toBe(401);

    const mismatch = await getXml(
      { client_id: "digilocker_client-123" },
      mismatchedProof
    );
    expect(mismatch.status).toBe(403);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("returns canonical Aadhaar address and a bound proof when fields mismatch", async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-XML-123",
        data: {
          client_id: "digilocker_client-123",
          aadhaar_xml_data: {
            full_address: "12 Example Road, Pune, Maharashtra 411001, India",
            masked_aadhaar: "XXXXXXXXXXXX1627",
            zip: "411001",
            address: {
              vtc: "Pune",
              state: "Maharashtra",
              country: "India",
            },
            profile_image: "must-not-be-returned",
          },
        },
      }),
    });

    const response = await postAddressMatch(
      {
        client_id: "digilocker_client-123",
        aadhaarNumber: "123456781627",
        address: {
          fullAddress: "1 Other Road",
          city: "Mumbai",
          state: "Maharashtra",
          pincode: "400001",
          country: "India",
        },
      },
      jwt.sign(
        { purpose: "digilocker-aadhaar-xml", clientId: "digilocker_client-123" },
        process.env.JWT_SECRET,
        { expiresIn: "5m", algorithm: "HS256" }
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toMatchObject({
      success: true,
      aadhaarNumberMatch: true,
      addressMatch: false,
      mismatches: ["fullAddress", "city", "pincode"],
      address: {
        fullAddress: "12 Example Road, Pune, Maharashtra 411001, India",
        city: "Pune",
        state: "Maharashtra",
        pincode: "411001",
        country: "India",
      },
      addressProof: expect.any(String),
      proofExpiresIn: 600,
    });
    expect(response.body).not.toHaveProperty("data");
    expect(JSON.stringify(response.body)).not.toContain("must-not-be-returned");

    const proofPayload = jwt.verify(response.body.addressProof, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
    expect(proofPayload).toMatchObject({
      purpose: "digilocker-aadhaar-address",
      clientId: "digilocker_client-123",
      addressHash: expect.any(String),
      aadhaarLast4: "1627",
    });
    expect(proofPayload.addressHash).not.toContain("Pune");
    const canonicalAddress = response.body.address;
    expect(() =>
      digilockerService.verifyAddressProof({
        clientId: "digilocker_client-123",
        address: canonicalAddress,
        aadhaarNumber: "123456781627",
        proof: response.body.addressProof,
      })
    ).not.toThrow();
    expect(() =>
      digilockerService.verifyAddressProof({
        clientId: "digilocker_client-123",
        address: { ...canonicalAddress, city: "Mumbai" },
        aadhaarNumber: "123456781627",
        proof: response.body.addressProof,
      })
    ).toThrow(expect.objectContaining({ code: "DIGILOCKER_ADDRESS_PROOF_MISMATCH" }));
    expect(() =>
      digilockerService.verifyAddressProof({
        clientId: "digilocker_client-123",
        address: canonicalAddress,
        aadhaarNumber: "999999991234",
        proof: response.body.addressProof,
      })
    ).toThrow(expect.objectContaining({ code: "DIGILOCKER_ADDRESS_PROOF_MISMATCH" }));
    expect(global.fetch).toHaveBeenCalledWith(
      "https://test.totalekyc.example/api/kyc/digilocker/aadhar-xml?client_id=digilocker_client-123",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer server-only-token",
        }),
      })
    );
  });

  it("matches case and punctuation differences without exposing XML data", async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-XML-123",
        data: {
          client_id: "digilocker_client-123",
          aadhaar_xml_data: {
            full_address: "12, Example Road. Pune",
            masked_aadhaar: "XXXXXXXXXXXX1627",
            zip: "411001",
            address: {
              vtc: "Pune",
              state: "Maharashtra",
              country: "India",
            },
          },
        },
      }),
    });

    const response = await postAddressMatch(
      {
        client_id: "digilocker_client-123",
        aadhaarNumber: "123456781627",
        address: {
          fullAddress: "12 example road pune",
          city: "PUNE",
          state: "maharashtra",
          pincode: "411001",
          country: "INDIA",
        },
      },
      jwt.sign(
        { purpose: "digilocker-aadhaar-xml", clientId: "digilocker_client-123" },
        process.env.JWT_SECRET,
        { expiresIn: "5m", algorithm: "HS256" }
      )
    );

    expect(response.status).toBe(200);
    expect(response.body.aadhaarNumberMatch).toBe(true);
    expect(response.body.addressMatch).toBe(true);
    expect(response.body.mismatches).toEqual([]);
    expect(response.body).not.toHaveProperty("data");
  });

  it("auto-fills the address from Aadhaar when the client sends no address", async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-XML-123",
        data: {
          client_id: "digilocker_client-123",
          aadhaar_xml_data: {
            full_address: "12 Example Road, Pune, Maharashtra 411001, India",
            masked_aadhaar: "XXXXXXXXXXXX1627",
            zip: "411001",
            address: {
              vtc: "Pune",
              state: "Maharashtra",
              country: "India",
            },
          },
        },
      }),
    });

    const response = await postAddressMatch(
      {
        client_id: "digilocker_client-123",
        aadhaarNumber: "123456781627",
      },
      jwt.sign(
        { purpose: "digilocker-aadhaar-xml", clientId: "digilocker_client-123" },
        process.env.JWT_SECRET,
        { expiresIn: "5m", algorithm: "HS256" }
      )
    );

    expect(response.status).toBe(200);
    const expectedAddress = {
      fullAddress: "12 Example Road, Pune, Maharashtra 411001, India",
      city: "Pune",
      state: "Maharashtra",
      pincode: "411001",
      country: "India",
    };
    expect(response.body).toMatchObject({
      success: true,
      aadhaarNumberMatch: true,
      addressMatch: true,
      autoFilled: true,
      mismatches: [],
      address: expectedAddress,
      addressProof: expect.any(String),
      proofExpiresIn: 600,
    });
    expect(() =>
      digilockerService.verifyAddressProof({
        clientId: "digilocker_client-123",
        address: response.body.address,
        aadhaarNumber: "123456781627",
        proof: response.body.addressProof,
      })
    ).not.toThrow();
  });

  it("does not return address data or a proof when the Aadhaar suffix does not match", async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-XML-123",
        data: {
          client_id: "digilocker_client-123",
          aadhaar_xml_data: {
            full_address: "12 Example Road, Pune, Maharashtra 411001, India",
            masked_aadhaar: "XXXXXXXXXXXX1627",
            zip: "411001",
            address: {
              vtc: "Pune",
              state: "Maharashtra",
              country: "India",
            },
          },
        },
      }),
    });

    const response = await postAddressMatch(
      {
        client_id: "digilocker_client-123",
        aadhaarNumber: "123456781234",
        address: {
          fullAddress: "12 Example Road, Pune, Maharashtra 411001, India",
          city: "Pune",
          state: "Maharashtra",
          pincode: "411001",
          country: "India",
        },
      },
      jwt.sign(
        { purpose: "digilocker-aadhaar-xml", clientId: "digilocker_client-123" },
        process.env.JWT_SECRET,
        { expiresIn: "5m", algorithm: "HS256" }
      )
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      aadhaarNumberMatch: false,
      addressMatch: false,
      mismatches: ["aadhaarNumber"],
    });
    expect(response.body).not.toHaveProperty("address");
    expect(response.body).not.toHaveProperty("addressProof");
    expect(JSON.stringify(response.body)).not.toContain("123456781234");
  });

  it("requires XML proof and valid address fields before provider access", async () => {
    const body = {
      client_id: "digilocker_client-123",
      aadhaarNumber: "123456781627",
      address: {
        fullAddress: "12 Example Road",
        city: "Pune",
        state: "Maharashtra",
        pincode: "411001",
        country: "India",
      },
    };

    const missingProof = await postAddressMatch(body);
    expect(missingProof.status).toBe(401);
    expect(missingProof.body.code).toBe("DIGILOCKER_XML_PROOF_REQUIRED");

    const invalidAddress = await postAddressMatch(
      { ...body, address: { ...body.address, pincode: "41100" } },
      "a-valid-shaped-proof-is-not-needed-here"
    );
    expect(invalidAddress.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();

    const invalidAadhaar = await postAddressMatch(
      { ...body, aadhaarNumber: "1234" },
      "a-valid-shaped-proof-is-not-needed-here"
    );
    expect(invalidAadhaar.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("fails explicitly if the provider omits the masked Aadhaar reference", async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-XML-123",
        data: {
          client_id: "digilocker_client-123",
          aadhaar_xml_data: {
            full_address: "Example address",
          },
        },
      }),
    });

    const response = await postAddressMatch(
      {
        client_id: "digilocker_client-123",
        aadhaarNumber: "123456781627",
        address: {
          fullAddress: "Example address",
          city: "Pune",
          state: "Maharashtra",
          pincode: "411001",
          country: "India",
        },
      },
      jwt.sign(
        { purpose: "digilocker-aadhaar-xml", clientId: "digilocker_client-123" },
        process.env.JWT_SECRET,
        { expiresIn: "5m", algorithm: "HS256" }
      )
    );

    expect(response.status).toBe(502);
    expect(response.body.code).toBe("DIGILOCKER_AADHAAR_REFERENCE_MISSING");
  });

  it("rejects incomplete provider address data instead of issuing an address proof", async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-XML-123",
        data: {
          client_id: "digilocker_client-123",
          aadhaar_xml_data: {
            full_address: "Example address",
            masked_aadhaar: "XXXXXXXXXXXX1627",
          },
        },
      }),
    });

    const response = await postAddressMatch(
      {
        client_id: "digilocker_client-123",
        aadhaarNumber: "123456781627",
        address: {
          fullAddress: "Example address",
          city: "Pune",
          state: "Maharashtra",
          pincode: "411001",
          country: "India",
        },
      },
      jwt.sign(
        { purpose: "digilocker-aadhaar-xml", clientId: "digilocker_client-123" },
        process.env.JWT_SECRET,
        { expiresIn: "5m", algorithm: "HS256" }
      )
    );

    expect(response.status).toBe(502);
    expect(response.body.code).toBe("DIGILOCKER_ADDRESS_DATA_INCOMPLETE");
    expect(response.body).not.toHaveProperty("addressProof");
  });

  it("requires a session proof to check DigiLocker status", async () => {
    const response = await getStatus({ client_id: "digilocker_client-123" });

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("DIGILOCKER_SESSION_PROOF_REQUIRED");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("reports missing JWT configuration instead of treating it as an invalid proof", async () => {
    const sessionProof = makeSessionProof("digilocker_client-123");
    delete process.env.JWT_SECRET;

    const response = await getStatus(
      { client_id: "digilocker_client-123" },
      sessionProof
    );

    expect(response.status).toBe(503);
    expect(response.body.code).toBe("DIGILOCKER_NOT_CONFIGURED");
    expect(global.fetch).not.toHaveBeenCalled();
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
    const malformed = await getStatus(
      { client_id: "digilocker_client-123" },
      makeSessionProof("digilocker_client-123")
    );
    expect(malformed.status).toBe(502);
    expect(malformed.body.code).toBe("DIGILOCKER_PROVIDER_BAD_RESPONSE");
  });

  it("limits paid status checks to five requests per IP in ten minutes", async () => {
    global.fetch.mockImplementation(async () => successfulStatusResponse());
    const sessionProof = makeSessionProof("digilocker_client-123");
    const responses = [];

    for (let attempt = 0; attempt < 6; attempt += 1) {
      responses.push(
        await getStatus({ client_id: "digilocker_client-123" }, sessionProof)
      );
    }

    expect(responses.slice(0, 5).map((response) => response.status)).toEqual(
      Array(5).fill(200)
    );
    expect(responses[5].status).toBe(429);
    expect(global.fetch).toHaveBeenCalledTimes(5);
  });

  it("limits Aadhaar address checks to three requests per IP in ten minutes", async () => {
    global.fetch.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        status: "success",
        transaction_id: "TXN-XML-123",
        data: {
          client_id: "digilocker_client-123",
          aadhaar_xml_data: {
            full_address: "12 Example Road, Pune, Maharashtra 411001, India",
            masked_aadhaar: "XXXXXXXXXXXX1627",
            zip: "411001",
            address: {
              vtc: "Pune",
              state: "Maharashtra",
              country: "India",
            },
          },
        },
      }),
    }));
    const proof = jwt.sign(
      { purpose: "digilocker-aadhaar-xml", clientId: "digilocker_client-123" },
      process.env.JWT_SECRET,
      { expiresIn: "5m", algorithm: "HS256" }
    );
    const body = {
      client_id: "digilocker_client-123",
      aadhaarNumber: "123456781627",
      address: {
        fullAddress: "12 Example Road, Pune, Maharashtra 411001, India",
        city: "Pune",
        state: "Maharashtra",
        pincode: "411001",
        country: "India",
      },
    };
    const responses = [];

    for (let attempt = 0; attempt < 4; attempt += 1) {
      responses.push(await postAddressMatch(body, proof));
    }

    expect(responses.slice(0, 3).map((response) => response.status)).toEqual([
      200,
      200,
      200,
    ]);
    expect(responses[3].status).toBe(429);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });
});

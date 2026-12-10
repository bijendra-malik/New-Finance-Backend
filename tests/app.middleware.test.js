const http = require("node:http");
const app = require("../src/app");
const User = require("../src/modules/auth/user.model");

let server;

const request = (path, { headers = {}, method = "GET" } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path,
        method,
        headers,
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => {
          resolve({
            status: response.statusCode,
            body: body ? JSON.parse(body) : undefined,
            headers: response.headers,
          });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });

beforeAll((done) => {
  app.get("/__test/query", (req, res) => res.json(req.query));
  server = app.listen(0, done);
});

afterAll((done) => {
  server.close(done);
});

describe("app security middleware", () => {
  it("sanitizes query operators without throwing on Express 5", async () => {
    const response = await request("/__test/query?%24gt=operator&safe=value");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ safe: "value" });
  });

  it("allows the local admin origin for credentialed preflight requests", async () => {
    const response = await request("/api/admin/auth/login", {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5174",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe(
      "http://localhost:5174"
    );
    expect(response.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("does not grant CORS access to an unconfigured origin", async () => {
    const response = await request("/__test/query", {
      headers: { Origin: "https://untrusted.invalid" },
    });

    expect(response.status).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it.each([
    "/api/eligibility/check",
    "/api/eligibility/calculator/personal-loan",
  ])("requires eligibility verification for %s", async (path) => {
    const response = await request(path, { method: "POST" });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({
      success: false,
      code: "ELIGIBILITY_VERIFICATION_REQUIRED",
    });
  });

  it("keeps a single customerId index", () => {
    const customerIdIndexes = User.schema
      .indexes()
      .filter(([fields]) => fields.customerId);

    expect(customerIdIndexes).toHaveLength(1);
    expect(customerIdIndexes[0][1]).toMatchObject({
      unique: true,
      sparse: true,
    });
  });
});

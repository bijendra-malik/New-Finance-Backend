const express = require("express");
const http = require("node:http");
const { creditScoreOrderLimiter } = require("../src/middleware/rateLimit.middleware");

let server;

const post = () =>
  new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path: "/",
        method: "POST",
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      }
    );
    request.on("error", reject);
    request.end();
  });

beforeAll((done) => {
  const app = express();
  app.post("/", creditScoreOrderLimiter, (req, res) => res.sendStatus(201));
  server = app.listen(0, done);
});

afterAll((done) => {
  server.close(done);
});

it("allows 30 credit-score order attempts per IP in the window, then returns 429", async () => {
  const statuses = [];
  for (let attempt = 0; attempt < 31; attempt += 1) {
    statuses.push(await post());
  }

  expect(statuses.slice(0, 30)).toEqual(Array(30).fill(201));
  expect(statuses[30]).toBe(429);
});

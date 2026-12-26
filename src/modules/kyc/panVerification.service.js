const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const PAN_PATH = "/api/kyc/pan/comprehensive";
const REQUEST_TIMEOUT_MS = 15000;
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

const createError = (message, statusCode, code) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
};

const normalizeName = (name) =>
  String(name || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

const normalizePan = (panNumber) => String(panNumber || "").trim().toUpperCase();

const normalizeDob = (value) => {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    return value.toISOString().slice(0, 10);
  }

  const input = String(value || "").trim();
  let year;
  let month;
  let day;
  let match = input.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/i);

  if (match) {
    [, year, month, day] = match;
  } else {
    match = input.match(/^(\d{2})[./-](\d{2})[./-](\d{4})$/);
    if (!match) return "";
    [, day, month, year] = match;
  }

  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    return "";
  }

  return `${year}-${month}-${day}`;
};

const verificationDigest = (name, panNumber, dob) =>
  crypto
    .createHash("sha256")
    .update(JSON.stringify({
      name: normalizeName(name),
      panNumber: normalizePan(panNumber),
      dob: normalizeDob(dob),
    }))
    .digest("hex");

const jwtSecret = () => {
  const secret = String(process.env.JWT_SECRET || "").trim();
  if (!secret) {
    throw createError("PAN verification is not configured", 503, "PAN_VERIFICATION_NOT_CONFIGURED");
  }
  return secret;
};

const issueVerificationToken = (name, panNumber, dob) =>
  jwt.sign(
    {
      purpose: "pan-verification",
      digest: verificationDigest(name, panNumber, dob),
    },
    jwtSecret(),
    { expiresIn: "5m" }
  );

const assertVerificationProof = ({ token, name, panNumber, dob }) => {
  const secret = jwtSecret();
  let payload;
  try {
    payload = jwt.verify(String(token || ""), secret, { algorithms: ["HS256"] });
  } catch {
    throw createError(
      "PAN verification is missing, expired, or invalid. Please check the PAN again.",
      400,
      "PAN_VERIFICATION_REQUIRED"
    );
  }

  const expected = verificationDigest(name, panNumber, dob);
  const actual = payload && typeof payload.digest === "string" ? payload.digest : "";
  const matches =
    actual.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));

  if (payload?.purpose !== "pan-verification" || !matches) {
    throw createError(
      "PAN verification does not match the entered name and PAN. Please check it again.",
      400,
      "PAN_VERIFICATION_MISMATCH"
    );
  }
}

const providerBaseUrl = () =>
  String(process.env.TOTAL_EKYC_BASE_URL || "https://live.totalekyc.com")
    .trim()
    .replace(/\/+$/, "");

const verifyPan = async ({ name, panNumber, dob }) => {
  const pan = normalizePan(panNumber);
  if (!PAN_REGEX.test(pan)) {
    throw createError("Enter a valid PAN number (e.g. ABCDE1234F)", 400, "INVALID_PAN_FORMAT");
  }
  if (!normalizeName(name)) {
    throw createError("Enter your full name as printed on the PAN card", 400, "INVALID_NAME");
  }
  const enteredDob = normalizeDob(dob);
  if (!enteredDob) {
    throw createError("Enter a valid date of birth (YYYY-MM-DD)", 400, "INVALID_DOB");
  }

  const token = String(process.env.TOTAL_EKYC_TOKEN || "").trim();
  if (!token) {
    throw createError("PAN verification provider is not configured", 503, "PAN_PROVIDER_NOT_CONFIGURED");
  }
  jwtSecret();

  let response;
  try {
    response = await fetch(`${providerBaseUrl()}${PAN_PATH}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ id_number: pan, remark: "customer-pan-verification" }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw createError("PAN verification provider is unavailable. Please try again.", 502, "PAN_PROVIDER_UNREACHABLE");
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw createError("PAN verification provider returned an invalid response", 502, "PAN_PROVIDER_BAD_RESPONSE");
  }

  const providerStatus = String(result?.status || "").trim().toLowerCase();
  const data = result?.data;
  const panStatus = String(data?.status || "").trim().toLowerCase();
  const isInvalidPan =
    panStatus === "invalid" &&
    providerStatus === "success" &&
    (response.ok || response.status === 400 || response.status === 422);

  if (isInvalidPan) {
    return {
      verified: false,
      code: "INVALID_PAN",
      message: "This PAN number could not be verified.",
    };
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw createError("PAN verification provider authentication failed", 502, "PAN_PROVIDER_AUTH_FAILED");
    }
    throw createError(
      `PAN verification provider request failed (status ${response.status})`,
      502,
      "PAN_PROVIDER_REQUEST_FAILED"
    );
  }

  if (providerStatus !== "success" || panStatus !== "valid" || !data || typeof data !== "object") {
    throw createError("PAN verification provider returned an unsupported response", 502, "PAN_PROVIDER_BAD_RESPONSE");
  }

  const providerDob = normalizeDob(data.date_of_birth || data.dob);
  if (
    normalizePan(data.pan_number) !== pan ||
    typeof data.full_name !== "string" ||
    !data.full_name.trim() ||
    !providerDob
  ) {
    throw createError("PAN verification provider returned incomplete identity details", 502, "PAN_PROVIDER_BAD_RESPONSE");
  }

  if (normalizeName(name) !== normalizeName(data.full_name)) {
    return {
      verified: false,
      code: "NAME_MISMATCH",
      message: "The entered name does not match the name registered with this PAN.",
    };
  }

  if (enteredDob !== providerDob) {
    return {
      verified: false,
      code: "DOB_MISMATCH",
      message: "The entered date of birth does not match the date registered with this PAN.",
    };
  }

  return {
    verified: true,
    message: "PAN, name, and date of birth matched successfully.",
    verificationToken: issueVerificationToken(name, pan, enteredDob),
  };
};

module.exports = {
  assertVerificationProof,
  normalizeName,
  normalizeDob,
  verifyPan,
};

const jwt = require("jsonwebtoken");
const { createHash } = require("node:crypto");

const DIGILOCKER_PATH = "/api/kyc/digilocker/initialize";
const DIGILOCKER_STATUS_PATH = "/api/kyc/digilocker/status";
const DIGILOCKER_AADHAAR_XML_PATH = "/api/kyc/digilocker/aadhar-xml";
const REQUEST_TIMEOUT_MS = 15000;
const DEFAULT_EXPIRY_MINUTES = 20;
const MIN_EXPIRY_MINUTES = 15;
const MAX_EXPIRY_MINUTES = 30;
const SESSION_PROOF_PURPOSE = "digilocker-session";
const XML_PROOF_PURPOSE = "digilocker-aadhaar-xml";
const ADDRESS_PROOF_PURPOSE = "digilocker-aadhaar-address";
const ADDRESS_FIELDS = ["fullAddress", "city", "state", "pincode", "country"];

const createError = (message, statusCode, code) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
};

const configuredUrl = (value, label, code) => {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    throw createError(`${label} is not configured correctly`, 503, code);
  }

  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw createError(`${label} is not configured correctly`, 503, code);
  }

  return url.toString().replace(/\/+$/, "");
};

const getProviderBaseUrl = () =>
  configuredUrl(
    process.env.TOTAL_EKYC_BASE_URL || "https://live.totalekyc.com",
    "DigiLocker provider URL",
    "DIGILOCKER_NOT_CONFIGURED"
  );

const getRedirectUrl = () =>
  configuredUrl(
    process.env.DIGILOCKER_REDIRECT_URL || process.env.FRONTEND_URL,
    "DigiLocker redirect URL",
    "DIGILOCKER_NOT_CONFIGURED"
  );

const getSigningSecret = () => {
  const secret = String(process.env.JWT_SECRET || "").trim();
  if (!secret) {
    throw createError(
      "DigiLocker session proof is not configured",
      503,
      "DIGILOCKER_NOT_CONFIGURED"
    );
  }
  return secret;
};

const issueSessionProof = (clientId, expiresIn) =>
  jwt.sign(
    { purpose: SESSION_PROOF_PURPOSE, clientId },
    getSigningSecret(),
    { expiresIn: Math.min(expiresIn, 3600), algorithm: "HS256" }
  );

const issueXmlProof = (clientId) =>
  jwt.sign(
    { purpose: XML_PROOF_PURPOSE, clientId },
    getSigningSecret(),
    { expiresIn: "5m", algorithm: "HS256" }
  );

const normalizeAddress = (address) =>
  Object.fromEntries(
    ADDRESS_FIELDS.map((field) => [
      field,
      String(address[field] || "")
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ""),
    ])
  );

const aadhaarLastFour = (aadhaarNumber) =>
  String(aadhaarNumber || "").replace(/\D/g, "").slice(-4);

const addressDigest = (address) =>
  createHash("sha256").update(JSON.stringify(normalizeAddress(address))).digest("hex");

const extractAadhaarAddress = (result) => {
  const aadhaar = result?.data?.aadhaar_xml_data;
  const providerAddress =
    aadhaar?.address && typeof aadhaar.address === "object" ? aadhaar.address : {};
  const country = String(providerAddress.country || aadhaar.country || "India").trim();
  const pincode = String(
    aadhaar.zip ||
      providerAddress.zip ||
      providerAddress.pincode ||
      providerAddress.pin_code ||
      ""
  ).trim();
  const city = String(
    providerAddress.vtc ||
      providerAddress.city ||
      providerAddress.dist ||
      providerAddress.district ||
      ""
  ).trim();
  const state = String(providerAddress.state || aadhaar.state || "").trim();
  const fullAddress = String(
    aadhaar.full_address ||
      providerAddress.full_address ||
      providerAddress.fullAddress ||
      [
        providerAddress.house,
        providerAddress.street,
        providerAddress.landmark,
        providerAddress.loc,
        providerAddress.vtc,
        providerAddress.subdist,
        providerAddress.dist,
        providerAddress.state,
        pincode,
        country,
      ]
        .filter(Boolean)
        .join(", ")
  ).trim();

  if (!fullAddress || !city || !state || !/^\d{6}$/.test(pincode) || !country) {
    throw createError(
      "DigiLocker provider returned incomplete Aadhaar address data",
      502,
      "DIGILOCKER_ADDRESS_DATA_INCOMPLETE"
    );
  }

  return { fullAddress, city, state, pincode, country };
};

const issueAddressProof = (clientId, address, aadhaarNumber) =>
  jwt.sign(
    {
      purpose: ADDRESS_PROOF_PURPOSE,
      clientId,
      addressHash: addressDigest(address),
      aadhaarLast4: aadhaarLastFour(aadhaarNumber),
    },
    getSigningSecret(),
    { expiresIn: "10m", algorithm: "HS256" }
  );

const verifyAddressProof = ({ clientId, address, aadhaarNumber, proof }) => {
  let payload;
  const secret = getSigningSecret();
  try {
    payload = jwt.verify(String(proof || ""), secret, {
      algorithms: ["HS256"],
    });
  } catch {
    throw createError(
      "Aadhaar address proof is missing, expired, or invalid",
      401,
      "DIGILOCKER_ADDRESS_PROOF_REQUIRED"
    );
  }

  if (
    payload?.purpose !== ADDRESS_PROOF_PURPOSE ||
    payload?.clientId !== clientId ||
    payload?.addressHash !== addressDigest(address) ||
    !/^\d{4}$/.test(String(payload?.aadhaarLast4 || "")) ||
    (aadhaarNumber && payload.aadhaarLast4 !== aadhaarLastFour(aadhaarNumber))
  ) {
    throw createError(
      "Aadhaar address proof does not match this client or address",
      403,
      "DIGILOCKER_ADDRESS_PROOF_MISMATCH"
    );
  }

  return payload.aadhaarLast4;
};

const verifyProof = (clientId, proof, purpose, errorCode) => {
  const secret = getSigningSecret();
  let payload;
  try {
    payload = jwt.verify(String(proof || ""), secret, {
      algorithms: ["HS256"],
    });
  } catch {
    throw createError(
      "DigiLocker access proof is missing, expired, or invalid",
      401,
      errorCode
    );
  }

  if (payload?.purpose !== purpose || payload?.clientId !== clientId) {
    throw createError(
      "DigiLocker access proof does not match this client_id",
      403,
      `${errorCode.replace("_REQUIRED", "")}_MISMATCH`
    );
  }
};

const initializeDigilocker = async ({
  signupFlow,
  expiryMinutes = DEFAULT_EXPIRY_MINUTES,
  remark,
}) => {
  if (typeof signupFlow !== "boolean") {
    throw createError("signup_flow must be true or false", 400, "INVALID_SIGNUP_FLOW");
  }

  const parsedExpiry = Number(expiryMinutes);
  if (
    !Number.isInteger(parsedExpiry) ||
    parsedExpiry < MIN_EXPIRY_MINUTES ||
    parsedExpiry > MAX_EXPIRY_MINUTES
  ) {
    throw createError(
      `expiry_minutes must be between ${MIN_EXPIRY_MINUTES} and ${MAX_EXPIRY_MINUTES}`,
      400,
      "INVALID_EXPIRY_MINUTES"
    );
  }

  const providerToken = String(process.env.TOTAL_EKYC_TOKEN || "").trim();
  if (!providerToken) {
    throw createError("DigiLocker provider is not configured", 503, "DIGILOCKER_NOT_CONFIGURED");
  }

  getSigningSecret();
  const providerUrl = getProviderBaseUrl();
  const redirectUrl = getRedirectUrl();
  const requestBody = {
    signup_flow: signupFlow,
    redirect_url: redirectUrl,
    expiry_minutes: parsedExpiry,
  };
  if (typeof remark === "string" && remark.trim()) {
    requestBody.remark = remark.trim();
  }

  let response;
  try {
    response = await fetch(`${providerUrl}${DIGILOCKER_PATH}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${providerToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw createError(
      "DigiLocker provider is unavailable. Please try again.",
      502,
      "DIGILOCKER_PROVIDER_UNREACHABLE"
    );
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw createError(
      "DigiLocker provider returned an invalid response",
      502,
      "DIGILOCKER_PROVIDER_BAD_RESPONSE"
    );
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw createError(
        "DigiLocker provider authentication failed",
        502,
        "DIGILOCKER_PROVIDER_AUTH_FAILED"
      );
    }
    throw createError(
      `DigiLocker provider request failed (status ${response.status})`,
      502,
      "DIGILOCKER_PROVIDER_REQUEST_FAILED"
    );
  }

  const transactionId = String(result?.transaction_id || "").trim();
  const clientId = String(result?.data?.client_id || "").trim();
  const launchUrlValue = String(result?.data?.url || "").trim();
  const expirySeconds = Number(result?.data?.expiry_seconds);
  let launchUrl;
  try {
    launchUrl = new URL(launchUrlValue);
  } catch {
    launchUrl = null;
  }

  if (
    String(result?.status || "").toLowerCase() !== "success" ||
    !transactionId ||
    !clientId ||
    !launchUrl ||
    launchUrl.protocol !== "https:" ||
    !Number.isInteger(expirySeconds) ||
    expirySeconds <= 0
  ) {
    throw createError(
      "DigiLocker provider returned an unsupported response",
      502,
      "DIGILOCKER_PROVIDER_BAD_RESPONSE"
    );
  }

  return {
    transactionId,
    clientId,
    sessionProof: issueSessionProof(clientId, expirySeconds),
    url: launchUrl.toString(),
    expiresIn: expirySeconds,
  };
};

const checkDigilockerStatus = async ({ clientId, remark, sessionProof }) => {
  const id = String(clientId || "").trim();
  if (!/^[A-Za-z0-9_-]{6,120}$/.test(id)) {
    throw createError("Enter a valid DigiLocker client_id", 400, "INVALID_DIGILOCKER_CLIENT_ID");
  }
  verifyProof(id, sessionProof, SESSION_PROOF_PURPOSE, "DIGILOCKER_SESSION_PROOF_REQUIRED");

  const providerToken = String(process.env.TOTAL_EKYC_TOKEN || "").trim();
  if (!providerToken) {
    throw createError("DigiLocker provider is not configured", 503, "DIGILOCKER_NOT_CONFIGURED");
  }

  const providerUrl = getProviderBaseUrl();
  const query = new URLSearchParams({ client_id: id });
  if (typeof remark === "string" && remark.trim()) {
    query.set("remark", remark.trim());
  }

  let response;
  try {
    response = await fetch(`${providerUrl}${DIGILOCKER_STATUS_PATH}?${query.toString()}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${providerToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw createError(
      "DigiLocker provider is unavailable. Please try again.",
      502,
      "DIGILOCKER_PROVIDER_UNREACHABLE"
    );
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw createError(
      "DigiLocker provider returned an invalid response",
      502,
      "DIGILOCKER_PROVIDER_BAD_RESPONSE"
    );
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw createError(
        "DigiLocker provider authentication failed",
        502,
        "DIGILOCKER_PROVIDER_AUTH_FAILED"
      );
    }
    throw createError(
      `DigiLocker provider request failed (status ${response.status})`,
      502,
      "DIGILOCKER_PROVIDER_REQUEST_FAILED"
    );
  }

  const data = result?.data;
  const flowStatus = String(data?.status || "").trim().toLowerCase();
  const errorCount = Number(data?.error_count);
  if (
    String(result?.status || "").toLowerCase() !== "success" ||
    !String(result?.transaction_id || "").trim() ||
    !["client_initiated", "completed", "oauth_failed"].includes(flowStatus) ||
    typeof data?.completed !== "boolean" ||
    typeof data?.failed !== "boolean" ||
    typeof data?.aadhaar_linked !== "boolean" ||
    !Number.isInteger(errorCount) ||
    errorCount < 0
  ) {
    throw createError(
      "DigiLocker provider returned an unsupported status response",
      502,
      "DIGILOCKER_PROVIDER_BAD_RESPONSE"
    );
  }

  const status = {
    transactionId: String(result.transaction_id).trim(),
    status: flowStatus,
    completed: data.completed,
    failed: data.failed,
    aadhaarLinked: data.aadhaar_linked,
    errorCount,
  };

  if (
    sessionProof &&
    status.status === "completed" &&
    status.completed &&
    !status.failed &&
    status.aadhaarLinked
  ) {
    const xmlAccessToken = issueXmlProof(id);
    status.xmlAccessToken = xmlAccessToken;

    /* Address auto-fill: XML se mapped address status response me hi de do. */
    try {
      const xmlResult = await fetchAadhaarXml({
        clientId: id,
        sessionProof: xmlAccessToken,
        remark,
      });
      status.address = extractAadhaarAddress(xmlResult);
    } catch {
      /* XML fetch fail ho to status aur xmlAccessToken phir bhi milte hain. */
    }
  }

  return status;
};

const fetchAadhaarXml = async ({ clientId, sessionProof, remark }) => {
  const id = String(clientId || "").trim();
  if (!/^[A-Za-z0-9_-]{6,120}$/.test(id)) {
    throw createError("Enter a valid DigiLocker client_id", 400, "INVALID_DIGILOCKER_CLIENT_ID");
  }
  verifyProof(id, sessionProof, XML_PROOF_PURPOSE, "DIGILOCKER_XML_PROOF_REQUIRED");

  const providerToken = String(process.env.TOTAL_EKYC_TOKEN || "").trim();
  if (!providerToken) {
    throw createError("DigiLocker provider is not configured", 503, "DIGILOCKER_NOT_CONFIGURED");
  }

  const providerUrl = getProviderBaseUrl();
  const query = new URLSearchParams({ client_id: id });
  if (typeof remark === "string" && remark.trim()) {
    query.set("remark", remark.trim());
  }

  let response;
  try {
    response = await fetch(`${providerUrl}${DIGILOCKER_AADHAAR_XML_PATH}?${query.toString()}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${providerToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw createError(
      "DigiLocker provider is unavailable. Please try again.",
      502,
      "DIGILOCKER_PROVIDER_UNREACHABLE"
    );
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw createError(
      "DigiLocker provider returned an invalid Aadhaar XML response",
      502,
      "DIGILOCKER_PROVIDER_BAD_RESPONSE"
    );
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw createError(
        "DigiLocker provider authentication failed",
        502,
        "DIGILOCKER_PROVIDER_AUTH_FAILED"
      );
    }
    throw createError(
      `DigiLocker Aadhaar XML request failed (status ${response.status})`,
      502,
      "DIGILOCKER_XML_REQUEST_FAILED"
    );
  }

  if (
    String(result?.status || "").toLowerCase() !== "success" ||
    !String(result?.transaction_id || "").trim() ||
    result?.data?.client_id !== id ||
    !result?.data?.aadhaar_xml_data ||
    typeof result.data.aadhaar_xml_data !== "object"
  ) {
    throw createError(
      "DigiLocker provider returned an unsupported Aadhaar XML response",
      502,
      "DIGILOCKER_PROVIDER_BAD_RESPONSE"
    );
  }

  return result;
};

const matchAadhaarAddress = async ({
  clientId,
  aadhaarNumber,
  xmlAccessToken,
  remark,
  address,
}) => {
  const result = await fetchAadhaarXml({
    clientId,
    sessionProof: xmlAccessToken,
    remark,
  });
  const maskedAadhaar = String(
    result?.data?.aadhaar_xml_data?.masked_aadhaar || ""
  ).replace(/\D/g, "");
  if (maskedAadhaar.length < 4) {
    throw createError(
      "DigiLocker provider did not return a masked Aadhaar reference",
      502,
      "DIGILOCKER_AADHAAR_REFERENCE_MISSING"
    );
  }
  const aadhaarNumberMatch =
    /^\d{12}$/.test(String(aadhaarNumber || "")) &&
    aadhaarLastFour(aadhaarNumber) === maskedAadhaar.slice(-4);

  if (!aadhaarNumberMatch) {
    return {
      aadhaarNumberMatch: false,
      addressMatch: false,
      mismatches: ["aadhaarNumber"],
    };
  }

  const aadhaarAddress = extractAadhaarAddress(result);
  /* Client address optional hai — na ho to Aadhaar se hi auto-fill hota hai. */
  const autoFilled = !address || typeof address !== "object" || Array.isArray(address);
  const submittedAddress = normalizeAddress(autoFilled ? aadhaarAddress : address);
  const canonicalAddress = normalizeAddress(aadhaarAddress);
  const mismatches = ADDRESS_FIELDS.filter(
    (field) => submittedAddress[field] !== canonicalAddress[field]
  );

  return {
    aadhaarNumberMatch: true,
    addressMatch: mismatches.length === 0,
    autoFilled,
    mismatches,
    address: aadhaarAddress,
    addressProof: issueAddressProof(clientId, aadhaarAddress, aadhaarNumber),
    proofExpiresIn: 600,
  };
};

module.exports = {
  initializeDigilocker,
  checkDigilockerStatus,
  fetchAadhaarXml,
  matchAadhaarAddress,
  verifyAddressProof,
};

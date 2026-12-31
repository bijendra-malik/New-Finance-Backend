const DIGILOCKER_PATH = "/api/kyc/digilocker/initialize";
const DIGILOCKER_STATUS_PATH = "/api/kyc/digilocker/status";
const REQUEST_TIMEOUT_MS = 15000;
const DEFAULT_EXPIRY_MINUTES = 20;
const MIN_EXPIRY_MINUTES = 15;
const MAX_EXPIRY_MINUTES = 30;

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
    !Number.isFinite(expirySeconds) ||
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
    url: launchUrl.toString(),
    expiresIn: expirySeconds,
  };
};

const checkDigilockerStatus = async ({ clientId, remark }) => {
  const id = String(clientId || "").trim();
  if (!/^[A-Za-z0-9_-]{6,120}$/.test(id)) {
    throw createError("Enter a valid DigiLocker client_id", 400, "INVALID_DIGILOCKER_CLIENT_ID");
  }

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

  return {
    transactionId: String(result.transaction_id).trim(),
    status: flowStatus,
    completed: data.completed,
    failed: data.failed,
    aadhaarLinked: data.aadhaar_linked,
    errorCount,
  };
};

module.exports = { initializeDigilocker, checkDigilockerStatus };

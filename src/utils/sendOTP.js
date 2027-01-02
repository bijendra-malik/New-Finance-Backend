const API_BASE_URL = "https://2factor.in/API/V1";
const REQUEST_TIMEOUT_MS = 10_000;

const serviceUnavailable = (message) => {
  const error = new Error(message);
  error.statusCode = 503;
  return error;
};

const providerFailure = () => {
  const error = new Error("SMS OTP provider is unavailable. Please try again later.");
  error.statusCode = 502;
  return error;
};

const getProviderConfig = () => {
  const apiKey = String(process.env.TWO_FACTOR_API_KEY || "").trim();
  const templateName = String(process.env.TWO_FACTOR_OTP_TEMPLATE_NAME || "").trim();

  if (apiKey && templateName) return { apiKey, templateName };
  if (apiKey || templateName || process.env.NODE_ENV === "production") {
    throw serviceUnavailable("SMS OTP delivery is not configured.");
  }

  return null;
};

const assertOtpDeliveryConfigured = () => {
  getProviderConfig();
};

const requestProvider = async (url) => {
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    throw providerFailure();
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw providerFailure();
  }

  if (!response.ok || !payload || typeof payload !== "object") {
    throw providerFailure();
  }
  return payload;
};

/* 2Factor wants the country code: Indian 10-digit mobile -> 91XXXXXXXXXX. */
const withCountryCode = (phone) => (/^[6-9]\d{9}$/.test(phone) ? `91${phone}` : phone);

const sendOTP = async (mobile, otp) => {
  const provider = getProviderConfig();
  const phone = String(mobile ?? "").trim();

  if (!/^\d{10,15}$/.test(phone)) {
    const error = new Error("A valid phone number is required for SMS OTP delivery.");
    error.statusCode = 400;
    throw error;
  }

  if (!provider) {
    const maskedMobile = `${"*".repeat(Math.max(0, phone.length - 4))}${phone.slice(-4)}`;
    console.log(`Development OTP for ${maskedMobile}: ${otp}`);
    return { providerSessionId: "", localOtp: String(otp) };
  }

  const url = [
    API_BASE_URL,
    encodeURIComponent(provider.apiKey),
    "SMS",
    encodeURIComponent(withCountryCode(phone)),
    "AUTOGEN",
    encodeURIComponent(provider.templateName),
  ].join("/");

  const payload = await requestProvider(url);
  const providerSessionId =
    payload.Status === "Success" ? String(payload.Details || "").trim() : "";

  if (!providerSessionId) throw providerFailure();

  return { providerSessionId, localOtp: "" };
};

const verifyOTP = async ({ providerSessionId, localOtp, submittedOtp } = {}) => {
  const enteredOtp = String(submittedOtp ?? "").trim();
  const sessionId = String(providerSessionId ?? "").trim();

  if (!/^\d{4,8}$/.test(enteredOtp)) return false;
  if (!sessionId) {
    /* Production me bina provider session wala OTP kabhi valid nahi hota. */
    if (process.env.NODE_ENV === "production") return false;
    return Boolean(localOtp) && String(localOtp) === enteredOtp;
  }

  const provider = getProviderConfig();
  if (!provider) throw serviceUnavailable("SMS OTP delivery is not configured.");

  const url = [
    API_BASE_URL,
    encodeURIComponent(provider.apiKey),
    "SMS",
    "VERIFY",
    encodeURIComponent(sessionId),
    encodeURIComponent(enteredOtp),
  ].join("/");
  const payload = await requestProvider(url);

  if (payload.Status === "Success" && String(payload.Details).trim() === "OTP Matched") {
    return true;
  }

  if (/otp\s+(mismatch|invalid|expired|not matched)/i.test(String(payload.Details || ""))) {
    return false;
  }

  throw providerFailure();
};

module.exports = { sendOTP, verifyOTP, assertOtpDeliveryConfigured };

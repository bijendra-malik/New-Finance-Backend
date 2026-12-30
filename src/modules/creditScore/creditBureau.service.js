/*
==========================================
Total eKYC (FinB) credit report client

Do bureau:
  CIBIL → POST /api/credit-report/individual/cibil/v2/combine
          { firstName, middleName, lastName, mobileNumber, remark }
  CRIF  → POST /api/credit-report/individual/crif/v2/combine
          { name, mobile, consent, remark }

Header: Authorization: Bearer <TOTAL_EKYC_TOKEN> — token sirf backend env me.

Score nikaalne ke baad hi order "ready" hota hai. No-hit / API fail par
CreditReportError throw hoti hai (ya { hit: false }) taaki callback order ko
"failed" mark kar sake.
==========================================
*/

const REQUEST_TIMEOUT_MS = Number(process.env.CREDIT_SCORE_REPORT_TIMEOUT_MS) || 15000;

const CIBIL_PATH = "/api/credit-report/individual/cibil/v2/combine";
const CRIF_PATH = "/api/credit-report/individual/crif/v2/combine";

const NO_HIT_PATTERN = /no[\s_-]?hit|no data found|no record|does not have any credit history/i;

class CreditReportError extends Error {
  constructor(
    message,
    {
      code = "REPORT_FETCH_FAILED",
      statusCode = 502,
      noHit = false,
      providerDiagnostic = null,
    } = {}
  ) {
    super(message);
    this.name = "CreditReportError";
    this.code = code;
    this.statusCode = statusCode;
    this.noHit = noHit;
    this.providerDiagnostic = providerDiagnostic;
  }
}

const baseUrl = () =>
  String(process.env.TOTAL_EKYC_BASE_URL || "https://live.totalekyc.com")
    .trim()
    .replace(/\/+$/, "");

const token = () => String(process.env.TOTAL_EKYC_TOKEN || "").trim();

const readScore = (value) => {
  if (value == null) return null;
  const number = Number(String(value).trim());
  return Number.isFinite(number) && number > 0 ? Math.round(number) : null;
};

const findDeepValue = (node, keys, depth = 0) => {
  if (node == null || typeof node !== "object" || depth > 12) return null;

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findDeepValue(item, keys, depth + 1);
      if (found != null && found !== "") return found;
    }
    return null;
  }

  for (const key of Object.keys(node)) {
    if (keys.includes(key) && node[key] != null && node[key] !== "") return node[key];
  }
  for (const key of Object.keys(node)) {
    const found = findDeepValue(node[key], keys, depth + 1);
    if (found != null && found !== "") return found;
  }
  return null;
};

const scoreBand = (score) => {
  const value = readScore(score);
  if (value == null) return null;
  if (value >= 750) return { key: "excellent", label: "Excellent" };
  if (value >= 700) return { key: "good", label: "Good" };
  if (value >= 650) return { key: "fair", label: "Fair" };
  return { key: "caution", label: "Caution" };
};

const totalEkycRequest = async (path, body) => {
  const bearer = token();
  if (!bearer) {
    throw new CreditReportError("Credit bureau token is not configured", {
      code: "REPORT_NOT_CONFIGURED",
      statusCode: 503,
    });
  }

  let response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bearer}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new CreditReportError(`Credit bureau request failed: ${error.message}`, {
      code: "REPORT_UNREACHABLE",
    });
  }

  const json = await response.json().catch(() => null);
  return { status: response.status, json };
};

const providerResponseText = (json) =>
  [
    json?.message,
    json?.error,
    json?.error_description,
    json?.detail,
    json?.error_message,
    json?.data?.message,
    json?.data?.error,
    json?.data?.error_description,
    json?.data?.error_message,
  ]
    .filter((value) => typeof value === "string")
    .join(" ");

const providerDiagnostic = (provider, status, json) => {
  const serialized = JSON.stringify(json ?? null);
  return {
    provider,
    httpStatus: status,
    response:
      serialized.length <= 10000
        ? json ?? null
        : { truncated: true, responseText: serialized.slice(0, 10000) },
  };
};

const httpFailure = (status, json, provider, isNoHit = false) => {
  const providerText = providerResponseText(json);
  const diagnostic = providerDiagnostic(provider, status, json);

  if (isNoHit || NO_HIT_PATTERN.test(providerText)) {
    return new CreditReportError("No credit record found for this mobile number.", {
      code: "NO_CREDIT_RECORD",
      noHit: true,
      statusCode: 422,
      providerDiagnostic: diagnostic,
    });
  }

  if (
    (status === 400 || status === 422) &&
    /(?:\bname\b|\bmobile\b|\bphone\b).{0,50}\b(?:mismatch|not match|incorrect)\b|\b(?:mismatch|not match|incorrect)\b.{0,50}(?:\bname\b|\bmobile\b|\bphone\b)/i.test(
      providerText
    )
  ) {
    return new CreditReportError(
      "The name and mobile number did not match the credit bureau record.",
      { code: "DETAILS_MISMATCH", statusCode: 400, providerDiagnostic: diagnostic }
    );
  }

  if (status === 400 || status === 422) {
    return new CreditReportError(
      `${provider} rejected the report request. Check the submitted details and try again.`,
      { code: "REPORT_REQUEST_REJECTED", statusCode: 400, providerDiagnostic: diagnostic }
    );
  }

  if (status === 401 || status === 403) {
    return new CreditReportError(`${provider} authentication failed on the credit bureau`, {
      code: "REPORT_AUTH_FAILED",
      providerDiagnostic: diagnostic,
    });
  }

  return new CreditReportError(`${provider} report request failed (status ${status})`, {
    code: "REPORT_FETCH_FAILED",
    providerDiagnostic: diagnostic,
  });
};

/*
CIBIL v2 combine — score:
data.cibilData.GetCustomerAssetsResponse.GetCustomerAssetsSuccess.Asset
    .TrueLinkCreditReport.Borrower.CreditScore.riskScore
(CreditScore object ya array dono ho sakta hai, isliye fallback search bhi hai.)
*/
const fetchCibil = async ({ firstName, lastName, mobileNumber, remark }) => {
  const { status, json } = await totalEkycRequest(CIBIL_PATH, {
    firstName,
    middleName: "",
    lastName,
    mobileNumber,
    remark,
  });

  const ok = status >= 200 && status < 300;
  /* CIBIL ka 422 sirf no-hit ke liye hota hai (Express NO HIT / 1001001-NOHIT). */
  if (!ok) throw httpFailure(status, json, "CIBIL", status === 422);

  const data = json?.data ?? {};
  const responseNode = data?.cibilData?.GetCustomerAssetsResponse;
  const asset = responseNode?.GetCustomerAssetsSuccess?.Asset;
  const borrower = asset?.TrueLinkCreditReport?.Borrower;

  const scoreNode = Array.isArray(borrower?.CreditScore)
    ? borrower.CreditScore.find((node) => readScore(node?.riskScore) != null)
    : borrower?.CreditScore;

  const score =
    readScore(scoreNode?.riskScore) ??
    readScore(findDeepValue(asset ?? data, ["riskScore", "risk_score"]));

  return {
    hit: true,
    score,
    provider: "CIBIL",
    referenceId: String(responseNode?.ResponseKey || asset?.AssetId || json?.transaction_id || ""),
    transactionId: String(json?.transaction_id || ""),
    reportUrl: String(
      data?.credit_report_link || data?.pdf_link || data?.htmlUrl || findDeepValue(data, ["credit_report_link", "pdf_link"]) || ""
    ),
    reportData: json,
  };
};

/*
CRIF V2 Combine — score: data.credit_report.SCORES.SCORE["SCORE-VALUE"].
*/
const fetchCrif = async ({ name, mobile, remark, consent = true }) => {
  const { status, json } = await totalEkycRequest(CRIF_PATH, {
    name,
    mobile,
    consent,
    remark,
  });

  const ok = status >= 200 && status < 300;
  if (!ok) throw httpFailure(status, json, "CRIF");

  const data = json?.data ?? {};
  const report = data?.credit_report;
  if (!report || typeof report !== "object") {
    throw new CreditReportError("CRIF returned an unsupported response format.", {
      code: "REPORT_BAD_RESPONSE",
      providerDiagnostic: providerDiagnostic("CRIF", status, json),
    });
  }
  const headerStatus = String(report?.HEADER?.STATUS || "").toUpperCase();
  const providerMessage = [
    json?.message,
    json?.error,
    data?.message,
    report?.HEADER?.MESSAGE,
  ]
    .filter((value) => typeof value === "string")
    .join(" ");
  const isNoHit =
    NO_HIT_PATTERN.test(headerStatus) || NO_HIT_PATTERN.test(providerMessage);

  if (
    isNoHit
  ) {
    throw new CreditReportError("No credit record found for this mobile number.", {
      code: "NO_CREDIT_RECORD",
      noHit: true,
      statusCode: 422,
      providerDiagnostic: providerDiagnostic("CRIF", status, json),
    });
  }

  if (headerStatus && headerStatus !== "SUCCESS") {
    throw new CreditReportError("CRIF returned an unsuccessful report status.", {
      code: "REPORT_FETCH_FAILED",
      providerDiagnostic: providerDiagnostic("CRIF", status, json),
    });
  }

  const scoreNode = Array.isArray(report?.SCORES?.SCORE)
    ? report.SCORES.SCORE.find((node) => readScore(node?.["SCORE-VALUE"]) != null)
    : report?.SCORES?.SCORE;

  const score =
    readScore(scoreNode?.["SCORE-VALUE"]) ??
    readScore(data?.credit_score) ??
    readScore(findDeepValue(report, ["SCORE-VALUE", "credit_score", "riskScore"]));

  return {
    hit: true,
    score,
    provider: "CRIF High Mark",
    referenceId: String(report?.HEADER?.["REPORT-ID"] || json?.transaction_id || ""),
    transactionId: String(json?.transaction_id || ""),
    reportUrl: String(data?.pdf_link || data?.credit_report_link || ""),
    reportData: json,
  };
};

/* Order ke bureau ke hisaab se sahi API call. */
const fetchCreditReport = async (order) => {
  if (order.bureau === "crif") {
    return fetchCrif({
      name: `${order.firstName} ${order.lastName}`.trim(),
      mobile: order.mobile,
      consent: order.consent === true,
      remark: order.orderId,
    });
  }

  return fetchCibil({
    firstName: order.firstName,
    lastName: order.lastName,
    mobileNumber: order.mobile,
    remark: order.orderId,
  });
};

module.exports = {
  CreditReportError,
  fetchCreditReport,
  fetchCibil,
  fetchCrif,
  scoreBand,
  readScore,
};

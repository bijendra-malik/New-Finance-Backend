const crypto = require("crypto");

const { CreditScoreOrder, CREDIT_SCORE_STATUSES } = require("./creditScore.model");
const payu = require("./payu.service");
const bureau = require("./creditBureau.service");
const { downloadReportPdf } = require("./creditReportPdf.service");
const logger = require("../../utils/logger");
const { isValidEmail } = require("../../utils/validators");

/*
==========================================
Credit score service (website "Know Your Score")

  1) listProducts()        — CIBIL / CRIF + price (env se, default 99 / 49)
  2) createOrder()         — consent record + PayU form params
  3) handlePayuCallback()  — hash verify → payment OK tabhi report call
  4) getStatus()           — frontend polling (report JSON / failed message)

Paisa aur report ka rule: report API sirf verified payment ke baad chalti hai,
aur ek order par sirf ek baar (atomic claim).
==========================================
*/

const BUREAUS = [
  {
    key: "cibil",
    label: "CIBIL",
    provider: "CIBIL",
    priceEnv: "CREDIT_SCORE_PRICE_CIBIL",
    defaultPrice: 99,
    productInfo: "Credit Score Report - CIBIL",
  },
  {
    key: "crif",
    label: "CRIF",
    provider: "CRIF High Mark",
    priceEnv: "CREDIT_SCORE_PRICE_CRIF",
    defaultPrice: 49,
    productInfo: "Credit Score Report - CRIF",
  },
];

const CONSENT_TEXT =
  "I confirm this is my own credit check and I authorise Indexia Finance and its credit bureau partner to fetch my credit report.";

const ORDER_ID_PATTERN = /^CS[0-9A-F]{16}$/;
const MOBILE_PATTERN = /^[6-9]\d{9}$/;
const NAME_PATTERN = /^[A-Za-z][A-Za-z .'-]{1,59}$/;

const badRequest = (message) => {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
};

const notFound = (message = "Order not found") => {
  const error = new Error(message);
  error.statusCode = 404;
  return error;
};

const conflict = (message) => {
  const error = new Error(message);
  error.statusCode = 409;
  return error;
};

const text = (value) => {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
};

const bureauConfig = (key) => BUREAUS.find((item) => item.key === key) || null;

const priceFor = (config) => {
  const configured = Number(process.env[config.priceEnv]);
  return Number.isFinite(configured) && configured > 0 ? configured : config.defaultPrice;
};

const websiteBase = () =>
  String(process.env.FRONTEND_URL || "")
    .split(",")[0]
    .trim()
    .replace(/\/+$/, "");

/* Apni PDF report ka public URL (bureau ke external link ki jagah). */
const reportPdfUrl = (orderId) => {
  const base = String(
    process.env.BACKEND_URL ||
      process.env.RENDER_EXTERNAL_URL ||
      `http://localhost:${process.env.PORT || 5000}`
  )
    .trim()
    .replace(/\/+$/, "");
  return `${base}/api/credit-score/report/${encodeURIComponent(orderId)}/pdf`;
};

/* Frontend ka result page — PayU ke baad user yahan wapas aata hai. */
const resultUrl = (orderId) => {
  const base = websiteBase();
  if (!base) return null;
  const query = orderId ? `?orderId=${encodeURIComponent(orderId)}` : "";
  return `${base}/know-your-score/verify${query}`;
};

const listProducts = () =>
  BUREAUS.map((config) => ({
    bureau: config.key,
    label: config.label,
    price: priceFor(config),
  }));

const validateOrderInput = (body = {}) => {
  const firstName = text(body.firstName);
  const lastName = text(body.lastName);
  const mobile = text(body.mobile ?? body.mobileNumber).replace(/\D/g, "");
  const bureauKey = text(body.bureau).toLowerCase() || "cibil";
  const consent = body.consent === true;
  const email = text(body.email).toLowerCase();

  const errors = [];
  if (!NAME_PATTERN.test(firstName)) errors.push("Enter a valid first name");
  if (!NAME_PATTERN.test(lastName)) errors.push("Enter a valid last name");
  if (!MOBILE_PATTERN.test(mobile)) errors.push("Enter a valid 10-digit mobile number");
  if (!bureauConfig(bureauKey)) errors.push("Select a valid credit bureau (cibil or crif)");
  if (!consent) errors.push("Consent is required to fetch your credit report");
  if (!isValidEmail(email)) errors.push("Enter a valid email address");

  if (errors.length) throw badRequest(errors.join(", "));

  return {
    firstName,
    lastName,
    mobile,
    bureau: bureauKey,
    consent: true,
    email,
  };
};

/*
Order banao + PayU ke form params lauta do.
Order pehle DB me save hota hai (pending_payment) — PayU fail hua to bhi
record rehta hai, aur user wapas aaye to purana order pending hi dikhata hai.
*/
const createOrder = async (body, meta = {}) => {
  const input = validateOrderInput(body);
  const config = bureauConfig(input.bureau);
  const amount = priceFor(config);
  const orderId = `CS${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
  const firstname = input.firstName;

  const { action, params } = payu.initiateParams({
    orderId,
    amount,
    productinfo: config.productInfo,
    firstname,
    email: input.email,
    phone: input.mobile,
    bureau: input.bureau,
  });

  await CreditScoreOrder.create({
    orderId,
    txnid: orderId,
    bureau: input.bureau,
    firstName: input.firstName,
    lastName: input.lastName,
    mobile: input.mobile,
    email: input.email,
    amount,
    consent: true,
    consentText: CONSENT_TEXT,
    consentAt: new Date(),
    consentIp: meta.ip ? String(meta.ip).slice(0, 45) : "",
    status: "pending_payment",
  });

  return {
    orderId,
    amount,
    payuAction: action,
    payuParams: params,
  };
};

const failOrder = async (order, { reason, message, extra = {} }) => {
  await CreditScoreOrder.findOneAndUpdate(
    { _id: order._id, status: { $in: ["pending_payment", "processing"] } },
    {
      $set: {
        status: "failed",
        failureReason: reason,
        failureMessage: message,
        ...extra,
      },
    }
  );
};

/* Payment verified → report call → order ready/failed. */
const fetchAndSaveReport = async (order) => {
  try {
    const report = await bureau.fetchCreditReport(order);

    if (!report.hit) {
      await failOrder(order, {
        reason: "NO_CREDIT_RECORD",
        message: "No credit record found for this mobile number.",
      });
      return;
    }

    const band = bureau.scoreBand(report.score);
    /* Bureau PDF link 1 hour me expire hota hai — turant download karke save karo. */
    const reportPdf = await downloadReportPdf(report.reportData);
    if (!reportPdf) logger.warn(`Credit report PDF not downloaded for order ${order.orderId}`);

    await CreditScoreOrder.findOneAndUpdate(
      { _id: order._id, status: "processing" },
      {
        $set: {
          status: "ready",
          score: report.score,
          band: band || { key: "", label: "" },
          provider: report.provider || "",
          referenceId: report.referenceId || "",
          reportTransactionId: report.transactionId || "",
          reportUrl: report.reportUrl || "",
          reportData: report.reportData || null,
          reportPdf: reportPdf || null,
          checkedAt: new Date(),
          failureReason: "",
          failureMessage: "",
        },
      }
    );
  } catch (error) {
    const isKnown = error instanceof bureau.CreditReportError;
    const reason = isKnown ? error.code : "REPORT_FETCH_FAILED";

    if (!isKnown) logger.error(`Credit report fetch failed for ${order.orderId}: ${error.message}`, error);
    else logger.warn(`Credit report failed for ${order.orderId}: ${reason} — ${error.message}`);

    const message =
      reason === "NO_CREDIT_RECORD"
        ? "No credit record found for this mobile number."
        : reason === "DETAILS_MISMATCH"
          ? "The name and mobile number did not match the credit bureau record."
          : "We could not fetch your credit report right now. If money was deducted, contact support with your order ID.";

    await failOrder(order, {
      reason,
      message,
      extra: error.providerDiagnostic ? { providerDiagnostic: error.providerDiagnostic } : {},
    });
  }
};

/*
PayU callback (surl/furl). Return `{ orderId, redirectUrl, processed }`.

- Hash galat → order ko chhote hi, koi status change nahi (fake callback se
  order fail nahi ho sakta).
- status !== "success" → failed, report call nahi.
- success → atomic claim (pending_payment → processing), phir report call.
  Duplicate callback par claim fail hota hai, isliye dobara report nahi mangti.
*/
const handlePayuCallback = async (body = {}) => {
  const txnid = text(body.txnid);
  if (!txnid) throw badRequest("Missing txnid");

  const order = await CreditScoreOrder.findOne({ txnid });
  if (!order) throw notFound("Order not found");

  const redirectUrl = resultUrl(order.orderId);
  const verified = payu.verifyResponseHash(body);

  if (!verified) {
    logger.warn(`PayU callback hash mismatch for order ${order.orderId}`);
    return { orderId: order.orderId, redirectUrl, processed: false };
  }

  const payuStatus = text(body.status);
  const paymentExtra = {
    payuStatus,
    payuPaymentId: text(body.mihpayid ?? body.mch_transaction_id ?? body.payuMoneyId ?? body.txnid),
    payuMode: text(body.mode),
    payuHashVerified: true,
  };

  if (payuStatus !== "success") {
    await failOrder(order, {
      reason: "PAYMENT_FAILED",
      message: "Payment was not completed.",
      extra: paymentExtra,
    });
    return { orderId: order.orderId, redirectUrl, processed: false };
  }

  const claimed = await CreditScoreOrder.findOneAndUpdate(
    { _id: order._id, status: "pending_payment", reportClaimedAt: null },
    {
      $set: {
        status: "processing",
        reportClaimedAt: new Date(),
        paidAt: new Date(),
        ...paymentExtra,
      },
    },
    { new: true }
  );

  if (!claimed) {
    /* Duplicate callback — report pehle hi li ja chuki hai. */
    return { orderId: order.orderId, redirectUrl, processed: true };
  }

  /* Report fetch blocking nahi karta — frontend status poll karta hai.
     Claim ke baad background me chalao, callback turant redirect de. */
  setImmediate(() => {
    fetchAndSaveReport(claimed).catch((error) =>
      logger.error(`Background report fetch crashed for ${claimed.orderId}: ${error.message}`, error)
    );
  });

  return { orderId: order.orderId, redirectUrl, processed: true };
};

/*
Retry eligibility — ek hi jagah. `isRetryEligible` read-only check ke liye,
`retryClaimFilter` atomic update ke filter ke liye (wahi conditions DB query me).
*/
const RETRY_FIELDS = {
  status: "failed",
  payuStatus: "success",
  payuHashVerified: true,
  consent: true,
  failureReason: "REPORT_NOT_CONFIGURED",
};

const isRetryEligible = (order) =>
  Boolean(order) &&
  Object.entries(RETRY_FIELDS).every(([key, value]) => order[key] === value) &&
  Boolean(order.paidAt) &&
  !order.reportRetryAt;

const retryClaimFilter = (order) => ({
  _id: order._id,
  ...RETRY_FIELDS,
  paidAt: { $ne: null },
  reportRetryAt: null,
});

/*
One-time admin recovery for a verified, paid order whose report call never
started because provider credentials were missing. Never retry provider errors
or an order that has already had this recovery attempt.
*/
const retryPaidOrderReport = async (orderId, adminId) => {
  const id = text(orderId).toUpperCase();
  if (!ORDER_ID_PATTERN.test(id)) throw notFound("Order not found");

  const order = await CreditScoreOrder.findOne({ orderId: id });
  if (!order) throw notFound("Order not found");

  if (!isRetryEligible(order)) {
    throw conflict(
      "Only a verified paid order failed because report credentials were missing can be retried once."
    );
  }

  const retryAt = new Date();
  const claimed = await CreditScoreOrder.findOneAndUpdate(
    retryClaimFilter(order),
    {
      $set: {
        status: "processing",
        reportRetryAt: retryAt,
        reportRetryRequestedBy: text(adminId),
        failureReason: "",
        failureMessage: "",
      },
    },
    { new: true }
  );

  if (!claimed) {
    throw conflict("This order changed and is no longer eligible for retry.");
  }

  logger.info(`Admin ${text(adminId)} retried credit report for paid order ${id}`);
  setImmediate(() => {
    fetchAndSaveReport(claimed).catch((error) =>
      logger.error(`Background report retry crashed for ${id}: ${error.message}`, error)
    );
  });

  return { orderId: id, status: "processing" };
};

/*
Admin order list — paginated orders with a search and status filter. Summary
fields only; the full record (consent, payment proof, failure message) comes
from getAdminOrderDetails.
*/
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ADMIN_ORDERS_DEFAULT_LIMIT = 20;
const ADMIN_ORDERS_MAX_LIMIT = 100;

const listAdminOrders = async (query = {}) => {
  const search = text(query.search);
  const status = text(query.status).toLowerCase();
  const filter = {};

  if (CREDIT_SCORE_STATUSES.includes(status)) {
    filter.status = status;
  }

  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    filter.$or = [
      { orderId: rx },
      { mobile: rx },
      { firstName: rx },
      { lastName: rx },
      { email: rx },
    ];
  }

  const requestedPage = Number.parseInt(query.page, 10);
  const requestedLimit = Number.parseInt(query.limit, 10);
  const page = Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const limit =
    Number.isFinite(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, ADMIN_ORDERS_MAX_LIMIT)
      : ADMIN_ORDERS_DEFAULT_LIMIT;

  const [orders, total] = await Promise.all([
    CreditScoreOrder.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CreditScoreOrder.countDocuments(filter),
  ]);

  return {
    success: true,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
    orders: orders.map((order) => ({
      orderId: order.orderId,
      status: order.status,
      bureau: order.bureau,
      bureauLabel: bureauConfig(order.bureau)?.label || "",
      firstName: order.firstName || "",
      lastName: order.lastName || "",
      mobile: order.mobile || "",
      email: order.email || "",
      amount: order.amount ?? 0,
      payuStatus: order.payuStatus || "",
      payuHashVerified: Boolean(order.payuHashVerified),
      paidAt: order.paidAt || null,
      score: order.score ?? null,
      checkedAt: order.checkedAt || null,
      failureReason: order.failureReason || "",
      reportRetryAt: order.reportRetryAt || null,
      canRetry: isRetryEligible(order),
      createdAt: order.createdAt || null,
    })),
  };
};

/*
Admin order details — full record, including customer PII, provider diagnostics,
and payment proof. Only exposed on the super-admin route.
*/
const getAdminOrderDetails = async (orderId) => {
  const id = text(orderId).toUpperCase();
  if (!ORDER_ID_PATTERN.test(id)) throw notFound("Order not found");

  const order = await CreditScoreOrder.findOne({ orderId: id }).lean();
  if (!order) throw notFound("Order not found");

  return {
    success: true,
    orderId: order.orderId,
    status: order.status,
    bureau: order.bureau,
    bureauLabel: bureauConfig(order.bureau)?.label || "",
    firstName: order.firstName || "",
    lastName: order.lastName || "",
    mobile: order.mobile || "",
    email: order.email || "",
    amount: order.amount ?? 0,
    consent: Boolean(order.consent),
    consentAt: order.consentAt || null,
    consentIp: order.consentIp || "",
    payuStatus: order.payuStatus || "",
    payuPaymentId: order.payuPaymentId || "",
    payuMode: order.payuMode || "",
    payuHashVerified: Boolean(order.payuHashVerified),
    paidAt: order.paidAt || null,
    reportRetryAt: order.reportRetryAt || null,
    reportRetryRequestedBy: order.reportRetryRequestedBy || "",
    checkedAt: order.checkedAt || null,
    provider: order.provider || "",
    score: order.score ?? null,
    band: order.band?.label ? { key: order.band.key || "", label: order.band.label } : null,
    referenceId: order.referenceId || "",
    reportUrl: reportPdfUrl(order.orderId),
    reportData: order.reportData ?? null,
    providerDiagnostic: order.providerDiagnostic ?? null,
    failureReason: order.failureReason || "",
    failureMessage: order.failureMessage || "",
    canRetry: isRetryEligible(order),
    createdAt: order.createdAt || null,
    updatedAt: order.updatedAt || null,
  };
};

/*
Permanent admin delete — order record DB se hata deta hai. Processing order
delete nahi hota, kyunki report call chal rahi hoti hai. Koi soft delete nahi.
*/
const deleteAdminOrder = async (orderId) => {
  const id = text(orderId).toUpperCase();
  if (!ORDER_ID_PATTERN.test(id)) throw notFound("Order not found");

  const order = await CreditScoreOrder.findOne({ orderId: id });
  if (!order) throw notFound("Order not found");
  if (order.status === "processing") {
    throw conflict("This order is processing. Try again after the report call finishes.");
  }

  await CreditScoreOrder.deleteOne({ _id: order._id });
  logger.info(`Admin deleted credit score order ${id}`);

  return { orderId: id, deleted: true };
};

/* Frontend polling response — complete bureau JSON sirf verified paid ready order par. */
const getStatus = async (orderId) => {
  const id = text(orderId);
  if (!ORDER_ID_PATTERN.test(id)) throw notFound("Order not found");

  const order = await CreditScoreOrder.findOne({ orderId: id }).lean();
  if (!order) throw notFound("Order not found");

  const base = {
    success: true,
    orderId: order.orderId,
    status: order.status,
    bureau: order.bureau,
    amount: order.amount,
    paymentStatus:
      order.payuStatus === "success" && order.payuHashVerified === true
        ? "success"
        : order.failureReason === "PAYMENT_FAILED"
          ? "failed"
          : order.status === "pending_payment"
            ? "pending"
            : "unknown",
  };

  if (order.status === "ready") {
    return {
      ...base,
      score: order.score ?? null,
      band: order.band?.label ? { key: order.band.key || "", label: order.band.label } : null,
      provider: order.provider || bureauConfig(order.bureau)?.provider || "",
      checkedAt: order.checkedAt || null,
      reportUrl: reportPdfUrl(order.orderId),
      reportData:
        order.payuStatus === "success" &&
        order.payuHashVerified === true &&
        order.consent === true
          ? order.reportData ?? null
          : null,
    };
  }

  if (order.status === "failed") {
    return {
      ...base,
      failureCode: order.failureReason || null,
      message:
        base.paymentStatus === "success"
          ? "Your payment was successful, but we could not prepare the credit report. Please do not pay again. Contact support with your order ID."
          : order.failureMessage || "The check could not be completed.",
    };
  }

  return base;
};

/* PDF endpoint ke liye order — sirf verified, paid, ready order ka report. */
const getReportOrder = async (orderId) => {
  const id = text(orderId).toUpperCase();
  if (!ORDER_ID_PATTERN.test(id)) throw notFound("Order not found");

  /* .lean() nahi — warna Buffer field BSON Binary ban jaata hai. */
  const order = await CreditScoreOrder.findOne({ orderId: id }).select("+reportPdf");
  if (
    !order ||
    order.status !== "ready" ||
    order.payuStatus !== "success" ||
    order.payuHashVerified !== true ||
    order.consent !== true
  ) {
    throw notFound("Order not found");
  }
  return order;
};

module.exports = {
  BUREAUS,
  CONSENT_TEXT,
  resultUrl,
  reportPdfUrl,
  getReportOrder,
  listProducts,
  createOrder,
  handlePayuCallback,
  retryPaidOrderReport,
  listAdminOrders,
  getAdminOrderDetails,
  deleteAdminOrder,
  getStatus,
};

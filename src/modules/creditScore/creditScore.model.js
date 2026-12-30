const mongoose = require("mongoose");

/*
==========================================
Credit score orders (website "Know Your Score")

Flow: form → POST /api/credit-score/order → PayU checkout → callback
(server-to-server) → report tabhi fetch hoti hai jab payment verify ho.
Har order ek hi credit report call karta hai, isliye `reportClaimedAt`
atomic claim ke liye hai (duplicate callback par dobara report nahi mangti).

Ready status API returns the saved bureau report by order ID after verified
payment and consent; treat the order ID as a credential.
==========================================
*/

const CREDIT_SCORE_BUREAUS = ["cibil", "crif"];
const CREDIT_SCORE_STATUSES = ["pending_payment", "processing", "ready", "failed"];

const creditScoreOrderSchema = new mongoose.Schema(
  {
    /* PayU txnid bhi yahi hai — status route isi se order dhoondhta hai. */
    orderId: { type: String, required: true, unique: true, index: true },
    txnid: { type: String, required: true, unique: true },

    bureau: {
      type: String,
      enum: { values: CREDIT_SCORE_BUREAUS, message: "Unknown credit bureau" },
      required: true,
    },

    firstName: { type: String, required: true, trim: true, maxlength: 60 },
    lastName: { type: String, required: true, trim: true, maxlength: 60 },
    mobile: { type: String, required: true, trim: true, maxlength: 15 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 160 },

    amount: { type: Number, required: true, min: 0 },

    /* Consent proof — regulatory requirement, report se pehle record hota hai. */
    consent: { type: Boolean, required: true },
    consentText: { type: String, default: "" },
    consentAt: { type: Date, default: null },
    consentIp: { type: String, default: "", maxlength: 45 },

    status: {
      type: String,
      enum: { values: CREDIT_SCORE_STATUSES, message: "Unknown order status" },
      default: "pending_payment",
      index: true,
    },

    /* PayU callback ki details. */
    payuStatus: { type: String, default: "" },
    payuPaymentId: { type: String, default: "" },
    payuMode: { type: String, default: "" },
    payuHashVerified: { type: Boolean, default: false },
    paidAt: { type: Date, default: null },

    /* Atomic claim — ek order par sirf ek report call. */
    reportClaimedAt: { type: Date, default: null },
    reportRetryAt: { type: Date, default: null },
    reportRetryRequestedBy: { type: String, default: "" },

    /* Report result. */
    checkedAt: { type: Date, default: null },
    provider: { type: String, default: "" },
    score: { type: Number, default: null },
    band: {
      key: { type: String, default: "" },
      label: { type: String, default: "" },
    },
    referenceId: { type: String, default: "" },
    reportTransactionId: { type: String, default: "" },
    reportUrl: { type: String, default: "" },
    /* Full CIBIL / CRIF response; status API par sirf verified ready orders me. */
    reportData: { type: mongoose.Schema.Types.Mixed, default: null },
    /* Bureau PDF report bytes (link 1 hour me expire hota hai, isliye save karte hain). */
    reportPdf: { type: Buffer, default: null, select: false },
    /* Provider failure body — only exposed through super-admin order details. */
    providerDiagnostic: { type: mongoose.Schema.Types.Mixed, default: null },

    failureReason: { type: String, default: "" },
    failureMessage: { type: String, default: "" },
  },
  { timestamps: true }
);

creditScoreOrderSchema.index({ createdAt: -1 });
creditScoreOrderSchema.index({ mobile: 1, createdAt: -1 });

const CreditScoreOrder = mongoose.model("CreditScoreOrder", creditScoreOrderSchema);

module.exports = {
  CreditScoreOrder,
  CREDIT_SCORE_BUREAUS,
  CREDIT_SCORE_STATUSES,
};

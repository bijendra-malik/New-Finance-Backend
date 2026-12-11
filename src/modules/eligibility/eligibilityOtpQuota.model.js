const mongoose = require("mongoose");

const requestSchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true },
    productKey: { type: String, required: true },
    requestedAt: { type: Date, required: true },
  },
  { _id: false }
);

const eligibilityOtpQuotaSchema = new mongoose.Schema({
  mobile: { type: String, required: true, trim: true, unique: true },
  requests: { type: [requestSchema], default: [] },
  expiresAt: { type: Date, required: true },
  lastRequestId: { type: String, default: null },
});

eligibilityOtpQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("EligibilityOtpQuota", eligibilityOtpQuotaSchema);

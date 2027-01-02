const mongoose = require("mongoose");

const eligibilityOtpSchema = new mongoose.Schema({
  mobile: { type: String, required: true, trim: true, unique: true },
  productKey: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  otpHash: { type: String, default: "" },
  providerSessionId: { type: String, trim: true, default: "" },
  attempts: { type: Number, default: 0, min: 0 },
  requestedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  consumedAt: { type: Date, default: null },
});

eligibilityOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("EligibilityOtp", eligibilityOtpSchema);

const mongoose = require("mongoose");

const emailOtpSchema = new mongoose.Schema({
  email: { type: String, required: true, trim: true, lowercase: true, unique: true },
  otpHash: { type: String, default: null },
  attempts: { type: Number, default: 0, min: 0 },
  requestedAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
  consumedAt: { type: Date, default: null },
  /* Last hour ke send timestamps — per-email hourly quota ke liye. */
  sends: { type: [Date], default: [] },
  expireAt: { type: Date, default: null },
});

emailOtpSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("EmailOtp", emailOtpSchema);

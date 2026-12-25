const router = require("express").Router();
const { body } = require("express-validator");

const controller = require("./emailOtp.controller");
const handleValidationErrors = require("../../middleware/validation.middleware");
const {
  emailOtpSendLimiter,
  emailOtpVerifyLimiter,
} = require("../../middleware/rateLimit.middleware");

/*
==========================================
Public email OTP API — mounted at /api/otp

  POST /email/send     email bhejo, 6-digit OTP mail jati hai
  POST /email/verify   email + otp, 15 min ka verificationToken milta hai

Koi auth nahi — website se directly call hota hai, isliye IP rate limited hai.
==========================================
*/

router.post(
  "/email/send",
  emailOtpSendLimiter,
  body("email").trim().isEmail().withMessage("Enter a valid email address"),
  handleValidationErrors,
  controller.sendOtp,
);

router.post(
  "/email/verify",
  emailOtpVerifyLimiter,
  body("email").trim().isEmail().withMessage("Enter a valid email address"),
  body("otp").trim().matches(/^\d{6}$/).withMessage("Enter a valid 6-digit OTP"),
  handleValidationErrors,
  controller.verifyOtp,
);

module.exports = router;

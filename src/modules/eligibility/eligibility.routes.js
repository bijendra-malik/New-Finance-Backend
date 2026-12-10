const router = require("express").Router();

const controller = require("./eligibility.controller");
const { PRODUCTS } = require("./engine/core");
const { productSlug } = require("./eligibility.input");
const { body } = require("express-validator");
const handleValidationErrors = require("../../middleware/validation.middleware");
const eligibilityVerification = require("./eligibilityVerification.middleware");
const {
  eligibilityLimiter,
  eligibilityOtpRequestLimiter,
  eligibilityOtpVerifyLimiter,
} = require("../../middleware/rateLimit.middleware");
const { MOBILE_PATTERN } = require("../loans/shared/helpers");

/*
==========================================
Public eligibility API — mounted at /api/eligibility

  GET  /rate-card          13 products: ROI, max tenure, min loan, formula
  POST /check              flat form body + `product`
  POST /calculator/:slug   product-scoped; body me `product` ki zaroorat nahi

Scoped URL website ke page URL jaise hi hai:
/calculator/personal-loan, /calculator/home-loan, /calculator/od-cc-limit...
Slug `productSlug(product.key)` se banta hai, isliye product list badalne par
route khud badal jaata hai. Body dono routes par same flat form body hai aur
scoped route par path ka product hi final hota hai.
==========================================
*/

router.get("/rate-card", controller.rateCard);
router.post(
  "/verification/request-otp",
  eligibilityOtpRequestLimiter,
  [
    body("mobile").trim().matches(MOBILE_PATTERN).withMessage("Enter a valid 10-digit mobile number"),
    body("email").trim().isEmail().withMessage("Enter a valid email address"),
    handleValidationErrors,
  ],
  controller.requestVerificationOtp,
);
router.post(
  "/verification/verify-otp",
  eligibilityOtpVerifyLimiter,
  [
    body("mobile").trim().matches(MOBILE_PATTERN).withMessage("Enter a valid 10-digit mobile number"),
    body("email").trim().isEmail().withMessage("Enter a valid email address"),
    body("otp").trim().matches(/^\d{6}$/).withMessage("Enter a valid 6-digit OTP"),
    handleValidationErrors,
  ],
  controller.verifyVerificationOtp,
);
router.post("/check", eligibilityLimiter, eligibilityVerification, controller.check);

/* Ek hi handler, har product ka apna URL — PRODUCTS hi single source hai. */
for (const product of PRODUCTS) {
  router.post(
    `/calculator/${productSlug(product.key)}`,
    eligibilityLimiter,
    eligibilityVerification,
    controller.checkProduct(product.key),
  );
}

module.exports = router;

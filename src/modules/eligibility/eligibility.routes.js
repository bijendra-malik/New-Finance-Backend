const router = require("express").Router();

const controller = require("./eligibility.controller");
const { PRODUCTS } = require("./engine/core");
const { productSlug, resolveProduct } = require("./eligibility.input");
const { body, param } = require("express-validator");
const handleValidationErrors = require("../../middleware/validation.middleware");
const requireEligibilityVerification = require("./eligibilityVerification.middleware");
const {
  eligibilityLimiter,
  eligibilityOtpVerifyLimiter,
} = require("../../middleware/rateLimit.middleware");
const { MOBILE_PATTERN } = require("../loans/shared/helpers");

/*
==========================================
Public eligibility API — mounted at /api/eligibility

  GET  /rate-card          13 products: ROI, max tenure, min loan, formula
  POST /verification/:product/request-otp  mobile + email; product is in URL
  POST /verification/:product/verify-otp   mobile + email + OTP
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
  "/verification/:product/request-otp",
  [
    param("product")
      .trim()
      .notEmpty()
      .withMessage("Select a loan product")
      .bail()
      .custom((value) => Boolean(resolveProduct(value)))
      .withMessage("Select a valid loan product"),
    body("mobile").trim().matches(MOBILE_PATTERN).withMessage("Enter a valid 10-digit mobile number"),
    body("email").trim().isEmail().withMessage("Enter a valid email address"),
    handleValidationErrors,
  ],
  controller.requestVerificationOtp,
);
router.post(
  "/verification/:product/verify-otp",
  eligibilityOtpVerifyLimiter,
  [
    param("product")
      .trim()
      .notEmpty()
      .withMessage("Select a loan product")
      .bail()
      .custom((value) => Boolean(resolveProduct(value)))
      .withMessage("Select a valid loan product"),
    body("mobile").trim().matches(MOBILE_PATTERN).withMessage("Enter a valid 10-digit mobile number"),
    body("email").trim().isEmail().withMessage("Enter a valid email address"),
    body("otp").trim().matches(/^\d{6}$/).withMessage("Enter a valid 6-digit OTP"),
    handleValidationErrors,
  ],
  controller.verifyVerificationOtp,
);
router.post(
  "/check",
  eligibilityLimiter,
  requireEligibilityVerification(),
  controller.check,
);

/* Ek hi handler, har product ka apna URL — PRODUCTS hi single source hai. */
for (const product of PRODUCTS) {
  router.post(
    `/calculator/${productSlug(product.key)}`,
    eligibilityLimiter,
    requireEligibilityVerification(product.key),
    controller.checkProduct(product.key),
  );
}

module.exports = router;

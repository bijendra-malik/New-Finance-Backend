const router = require("express").Router();
const { body } = require("express-validator");
const handleValidationErrors = require("../../middleware/validation.middleware");
const { panVerificationLimiter } = require("../../middleware/rateLimit.middleware");
const controller = require("./panVerification.controller");

router.post(
  "/verify",
  panVerificationLimiter,
  [
    body("name")
      .trim()
      .isLength({ min: 2, max: 100 })
      .withMessage("Enter your full name as printed on the PAN card"),
    body("panNumber")
      .trim()
      .toUpperCase()
      .matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/)
      .withMessage("Enter a valid PAN number (e.g. ABCDE1234F)"),
    body("dob")
      .trim()
      .isISO8601()
      .withMessage("Enter a valid date of birth (YYYY-MM-DD)"),
    body("consent")
      .custom((value) => value === true)
      .withMessage("Consent is required to verify your PAN"),
    handleValidationErrors,
  ],
  controller.verify
);

module.exports = router;

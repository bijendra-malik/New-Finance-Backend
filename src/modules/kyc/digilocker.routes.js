const router = require("express").Router();
const { body, query } = require("express-validator");

const handleValidationErrors = require("../../middleware/validation.middleware");
const {
  digilockerInitializeLimiter,
  digilockerStatusLimiter,
  digilockerXmlLimiter,
} = require("../../middleware/rateLimit.middleware");
const controller = require("./digilocker.controller");

router.post(
  "/initialize",
  digilockerInitializeLimiter,
  [
    body("signup_flow")
      .exists()
      .withMessage("signup_flow is required")
      .bail()
      .isBoolean({ strict: true })
      .withMessage("signup_flow must be true or false"),
    body("expiry_minutes")
      .optional()
      .isInt({ min: 15, max: 30 })
      .withMessage("expiry_minutes must be between 15 and 30")
      .toInt(),
    body("remark")
      .optional()
      .isString()
      .withMessage("remark must be a string")
      .bail()
      .trim()
      .isLength({ max: 100 })
      .withMessage("remark must be 100 characters or fewer"),
    handleValidationErrors,
  ],
  controller.initialize
);

router.get(
  "/status",
  digilockerStatusLimiter,
  [
    query("client_id")
      .trim()
      .matches(/^[A-Za-z0-9_-]{6,120}$/)
      .withMessage("Enter a valid DigiLocker client_id"),
    query("remark")
      .optional()
      .isString()
      .withMessage("remark must be a string")
      .bail()
      .trim()
      .isLength({ max: 100 })
      .withMessage("remark must be 100 characters or fewer"),
    handleValidationErrors,
  ],
  controller.status
);

router.get(
  "/aadhar-xml",
  digilockerXmlLimiter,
  [
    query("client_id")
      .trim()
      .matches(/^[A-Za-z0-9_-]{6,120}$/)
      .withMessage("Enter a valid DigiLocker client_id"),
    query("remark")
      .optional()
      .isString()
      .withMessage("remark must be a string")
      .bail()
      .trim()
      .isLength({ max: 100 })
      .withMessage("remark must be 100 characters or fewer"),
    handleValidationErrors,
  ],
  controller.aadhaarXml
);

module.exports = router;

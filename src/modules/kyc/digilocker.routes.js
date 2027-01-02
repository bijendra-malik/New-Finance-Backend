const router = require("express").Router();
const { body, query } = require("express-validator");

const handleValidationErrors = require("../../middleware/validation.middleware");
const {
  digilockerInitializeLimiter,
  digilockerStatusLimiter,
  digilockerXmlLimiter,
  digilockerAddressMatchLimiter,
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

router.post(
  "/address-match",
  digilockerAddressMatchLimiter,
  [
    body("client_id")
      .trim()
      .matches(/^[A-Za-z0-9_-]{6,120}$/)
      .withMessage("Enter a valid DigiLocker client_id"),
    body("aadhaarNumber")
      .trim()
      .matches(/^\d{12}$/)
      .withMessage("Enter a valid 12-digit Aadhaar number"),
    body("remark")
      .optional()
      .isString()
      .withMessage("remark must be a string")
      .bail()
      .trim()
      .isLength({ max: 100 })
      .withMessage("remark must be 100 characters or fewer"),
    body("address")
      .optional()
      .isObject()
      .withMessage("address must be an object"),
    body("address.fullAddress")
      .if(body("address").exists())
      .isString()
      .withMessage("fullAddress is required")
      .bail()
      .trim()
      .isLength({ min: 3, max: 500 })
      .withMessage("fullAddress must be between 3 and 500 characters"),
    body("address.city")
      .if(body("address").exists())
      .isString()
      .withMessage("city is required")
      .bail()
      .trim()
      .isLength({ min: 2, max: 100 })
      .withMessage("city must be between 2 and 100 characters"),
    body("address.state")
      .if(body("address").exists())
      .isString()
      .withMessage("state is required")
      .bail()
      .trim()
      .isLength({ min: 2, max: 100 })
      .withMessage("state must be between 2 and 100 characters"),
    body("address.pincode")
      .if(body("address").exists())
      .isString()
      .withMessage("pincode is required")
      .bail()
      .trim()
      .matches(/^\d{6}$/)
      .withMessage("pincode must be a 6-digit Indian PIN code"),
    body("address.country")
      .if(body("address").exists())
      .isString()
      .withMessage("country is required")
      .bail()
      .trim()
      .isLength({ min: 2, max: 80 })
      .withMessage("country must be between 2 and 80 characters"),
    handleValidationErrors,
  ],
  controller.addressMatch
);

module.exports = router;

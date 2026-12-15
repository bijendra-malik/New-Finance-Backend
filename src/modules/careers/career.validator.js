const { body } = require("express-validator");
const handleValidationErrors = require("../../middleware/validation.middleware");
const { isValidEmail } = require("../../utils/validators");
const {
  EMPLOYMENT_TYPES,
  GENDER_PREFERENCES,
  CAREER_JOB_STATUSES,
} = require("./careerJob.model");
const {
  APPLICATION_STATUSES,
  APPLICATION_GENDERS,
} = require("./careerApplication.model");

/*
==========================================
Careers validators (express-validator).

The services check the same rules again; these rules fail fast with a 400
before any service code runs.
==========================================
*/

const isStringOrStringArray = (value) =>
  typeof value === "string" ||
  (Array.isArray(value) && value.every((item) => typeof item === "string"));

const textField = (field, label, { required = false, min = 1, max = 255 } = {}) => {
  const chain = required
    ? body(field).exists({ checkFalsy: true }).withMessage(`${label} is required`).bail()
    : body(field).optional();

  return chain
    .isString()
    .withMessage(`${label} must be text`)
    .bail()
    .trim()
    .isLength({ min, max })
    .withMessage(`${label} must be ${min}-${max} characters`);
};

const enumField = (field, label, values, { required = false } = {}) => {
  const chain = required
    ? body(field).exists({ checkFalsy: true }).withMessage(`${label} is required`).bail()
    : body(field).optional({ values: "falsy" });

  return chain
    .isString()
    .withMessage(`${label} must be text`)
    .bail()
    .trim()
    .custom((value) => values.some((item) => item.toLowerCase() === String(value).toLowerCase()))
    .withMessage(`${label} must be one of: ${values.join(", ")}`);
};

/* ------------------------------- Admin jobs ------------------------------- */

const jobFieldRules = ({ required }) => [
  textField("title", "Job title", { required, min: 2, max: 150 }),

  body("slug")
    .optional({ values: "falsy" })
    .isString()
    .withMessage("Slug must be text")
    .bail()
    .trim()
    .matches(/^[a-zA-Z0-9][a-zA-Z0-9 -]{0,119}$/)
    .withMessage("Slug may contain letters, numbers, spaces and hyphens only"),

  textField("department", "Department", { required, max: 120 }),
  textField("location", "Location", { required, max: 150 }),
  enumField("employmentType", "Employment type", EMPLOYMENT_TYPES),
  textField("experience", "Experience", { min: 0, max: 120 }),
  enumField("genderPreference", "Gender preference", GENDER_PREFERENCES),
  textField("description", "Job description", { required, max: 20000 }),

  body("requirements")
    .optional()
    .custom(isStringOrStringArray)
    .withMessage("Requirements must be an array of strings"),

  body("skills")
    .optional()
    .custom(isStringOrStringArray)
    .withMessage("Skills must be an array of strings"),

  body("openings")
    .optional({ values: "falsy" })
    .isInt({ min: 0, max: 10000 })
    .withMessage("Openings must be a whole number between 0 and 10000"),

  body("applicationDeadline")
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage("Application deadline must be a valid date"),

  body("sortOrder").optional().isInt().withMessage("Sort order must be a whole number"),
];

const createJobValidator = [
  ...jobFieldRules({ required: true }),
  enumField("status", "Status", CAREER_JOB_STATUSES),
  handleValidationErrors,
];

const updateJobValidator = [
  /* Status has its own endpoint — mass-assignment guard. */
  body("status")
    .not()
    .exists()
    .withMessage("Use PATCH /api/admin/careers/jobs/:id/status to change status"),
  ...jobFieldRules({ required: false }),
  handleValidationErrors,
];

const updateJobStatusValidator = [
  enumField("status", "Status", CAREER_JOB_STATUSES, { required: true }),
  handleValidationErrors,
];

/* --------------------------- Candidate application -------------------------- */

const createApplicationValidator = [
  textField("fullName", "Full name", { required: true, min: 2, max: 120 }),

  textField("email", "Email", { required: true, max: 160 })
    .custom((value) => isValidEmail(String(value)))
    .withMessage("A valid email address is required"),

  textField("phone", "Phone number", { required: true, max: 20 })
    .custom((value) => {
      const digits = String(value).replace(/\D/g, "");
      return digits.length >= 10 && digits.length <= 15;
    })
    .withMessage("A valid phone number is required"),

  enumField("gender", "Gender", APPLICATION_GENDERS),
  textField("experience", "Experience", { min: 0, max: 120 }),
  textField("about", "About", { min: 0, max: 3000 }),

  body("jobId")
    .optional({ values: "falsy" })
    .isString()
    .withMessage("Invalid jobId")
    .bail()
    .trim()
    .isMongoId()
    .withMessage("Invalid jobId"),

  handleValidationErrors,
];

/* ----------------------------- Admin applications --------------------------- */

const updateApplicationStatusValidator = [
  enumField("status", "Status", APPLICATION_STATUSES, { required: true }),
  handleValidationErrors,
];

const addApplicationNoteValidator = [
  textField("note", "Note", { required: true, max: 1000 }),
  handleValidationErrors,
];

module.exports = {
  createJobValidator,
  updateJobValidator,
  updateJobStatusValidator,
  createApplicationValidator,
  updateApplicationStatusValidator,
  addApplicationNoteValidator,
};

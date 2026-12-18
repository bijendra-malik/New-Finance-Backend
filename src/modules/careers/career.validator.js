const { body } = require("express-validator");
const handleValidationErrors = require("../../middleware/validation.middleware");
const { isValidEmail } = require("../../utils/validators");
const {
  EMPLOYMENT_TYPES,
  WORK_MODES,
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

const isBlank = (value) => value === undefined || value === null || value === "";
const isWholeAmount = (value) => value === null || value === "" || (Number.isInteger(Number(value)) && Number(value) >= 0);

const salaryField = (field, label) =>
  body(field)
    .optional({ nullable: true })
    .custom(isWholeAmount)
    .withMessage(`${label} must be a whole number, 0 or more`);

const jobFieldRules = ({ required }) => [
  textField("title", "Job title", { required, min: 2, max: 150 }),

  textField("department", "Department", { required, max: 120 }),
  textField("location", "Location", { required, max: 150 }),
  enumField("employmentType", "Employment type", EMPLOYMENT_TYPES),
  enumField("workMode", "Work mode", WORK_MODES),
  textField("workingDays", "Working days", { min: 0, max: 60 }),
  textField("workTiming", "Work timing", { min: 0, max: 60 }),
  textField("experience", "Experience", { min: 0, max: 120 }),
  textField("educationQualification", "Education qualification", { min: 0, max: 150 }),

  salaryField("salaryMin", "Minimum salary"),
  salaryField("salaryMax", "Maximum salary"),

  body("salaryMax")
    .custom((value, { req }) => {
      const min = req.body?.salaryMin;
      if (!isWholeAmount(value) || !isWholeAmount(min) || isBlank(value) || isBlank(min)) return true;
      return Number(value) >= Number(min);
    })
    .withMessage("Maximum salary must be at least the minimum salary"),

  body("salaryNegotiable")
    .optional()
    .isBoolean()
    .withMessage("Salary negotiable must be true or false"),
  enumField("genderPreference", "Gender preference", GENDER_PREFERENCES, {
    required,
  }),
  textField("description", "Job description", { required, max: 20000 }),

  body("requirements")
    .optional()
    .custom(isStringOrStringArray)
    .withMessage("Requirements must be an array of strings"),

  body("skills")
    .optional()
    .custom(isStringOrStringArray)
    .withMessage("Skills must be an array of strings"),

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
  body("interviewDate").custom((value, { req }) => {
    if (req.body?.status !== "interview") return true;
    if (!value || !String(value).trim()) {
      throw new Error("Interview date is required for interview status");
    }
    return true;
  }),
  body("interviewTime").custom((value, { req }) => {
    if (req.body?.status !== "interview") return true;
    if (!value || !String(value).trim()) {
      throw new Error("Interview time is required for interview status");
    }
    return true;
  }),
  body("interviewDate")
    .optional({ values: "falsy" })
    .isString()
    .withMessage("Interview date must be YYYY-MM-DD")
    .bail()
    .trim()
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage("Interview date must be YYYY-MM-DD"),
  body("interviewTime")
    .optional({ values: "falsy" })
    .isString()
    .withMessage("Interview time must be HH:MM")
    .bail()
    .trim()
    .matches(/^([01]\d|2[0-3]):[0-5]\d$/)
    .withMessage("Interview time must be HH:MM"),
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

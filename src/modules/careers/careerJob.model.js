const mongoose = require("mongoose");

/*
==========================================
CareerJob — job openings posted on the website careers page.

Status lifecycle:
draft -> published -> closed -> archived
Sirf `published` jobs public API me aate hain. Admin job ko permanently
delete bhi kar sakta hai; applications apna `jobTitleSnapshot` rakh leti hain
taaki purani applications samajh me aati rahein.

`genderPreference` required hai (Any / Male / Female / Other). Iska use candidate ko
automatically reject karne ke liye NAHI hota — posting ki information ke liye hai.
Display labels: Any -> "Both", Male -> "Male", Female -> "Female", Other -> "Other".
==========================================
*/

const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];
const WORK_MODES = ["Work from Office", "Work from Home", "Hybrid"];
const DEFAULT_WORK_MODE = "Work from Office";
const DEFAULT_WORKING_DAYS = "6 Days";
const DEFAULT_WORK_TIMING = "09:30 AM to 06:30 PM";
const GENDER_PREFERENCES = ["Any", "Male", "Female", "Other"];
const GENDER_PREFERENCE_LABELS = {
  Any: "Both",
  Male: "Male",
  Female: "Female",
  Other: "Other",
};
const CAREER_JOB_STATUSES = ["draft", "published", "closed", "archived"];

const careerJobSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "Job title is required"],
      trim: true,
      maxlength: [150, "Job title is too long (max 150 characters)"],
    },

    slug: {
      type: String,
      required: [true, "Slug is required"],
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: [120, "Slug is too long (max 120 characters)"],
    },

    department: {
      type: String,
      required: [true, "Department is required"],
      trim: true,
      maxlength: [120, "Department is too long (max 120 characters)"],
    },

    location: {
      type: String,
      required: [true, "Location is required"],
      trim: true,
      maxlength: [150, "Location is too long (max 150 characters)"],
    },

    employmentType: {
      type: String,
      enum: {
        values: EMPLOYMENT_TYPES,
        message: `Employment type must be one of: ${EMPLOYMENT_TYPES.join(", ")}`,
      },
      default: "Full-time",
    },

    experience: {
      type: String,
      trim: true,
      default: "",
      maxlength: [120, "Experience is too long (max 120 characters)"],
    },

    workMode: {
      type: String,
      trim: true,
      enum: {
        values: WORK_MODES,
        message: `Work mode must be one of: ${WORK_MODES.join(", ")}`,
      },
      default: DEFAULT_WORK_MODE,
    },

    workingDays: {
      type: String,
      trim: true,
      default: DEFAULT_WORKING_DAYS,
      maxlength: [60, "Working days is too long (max 60 characters)"],
    },

    workTiming: {
      type: String,
      trim: true,
      default: DEFAULT_WORK_TIMING,
      maxlength: [60, "Work timing is too long (max 60 characters)"],
    },

    salaryMin: {
      type: Number,
      default: null,
      min: [0, "Minimum salary cannot be negative"],
      validate: {
        validator: (value) => value === undefined || value === null || Number.isInteger(value),
        message: "Minimum salary must be a whole number",
      },
    },

    salaryMax: {
      type: Number,
      default: null,
      min: [0, "Maximum salary cannot be negative"],
      validate: {
        validator: (value) => value === undefined || value === null || Number.isInteger(value),
        message: "Maximum salary must be a whole number",
      },
    },

    salaryNegotiable: {
      type: Boolean,
      default: false,
    },

    educationQualification: {
      type: String,
      trim: true,
      default: "",
      maxlength: [150, "Education qualification is too long (max 150 characters)"],
    },

    genderPreference: {
      type: String,
      required: [true, "Gender preference is required"],
      enum: {
        values: GENDER_PREFERENCES,
        message: `Gender preference must be one of: ${GENDER_PREFERENCES.join(", ")}`,
      },
    },

    description: {
      type: String,
      required: [true, "Job description is required"],
      trim: true,
      maxlength: [20000, "Job description is too long (max 20000 characters)"],
    },

    requirements: {
      type: [String],
      default: [],
    },

    skills: {
      type: [String],
      default: [],
    },

    status: {
      type: String,
      enum: {
        values: CAREER_JOB_STATUSES,
        message: `Status must be one of: ${CAREER_JOB_STATUSES.join(", ")}`,
      },
      default: "draft",
    },

    sortOrder: {
      type: Number,
      default: 0,
      validate: {
        validator: (value) => value === undefined || value === null || Number.isInteger(value),
        message: "Sort order must be a whole number",
      },
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
  },
  { timestamps: true }
);

/* Unique slug index is created by `unique: true` on the slug field. */
careerJobSchema.index({ status: 1, publishedAt: -1 });
careerJobSchema.index({ status: 1, sortOrder: 1, createdAt: -1 });
careerJobSchema.index({ department: 1 });
careerJobSchema.index({ employmentType: 1 });
careerJobSchema.index({ location: 1 });

const CareerJob = mongoose.model("CareerJob", careerJobSchema);

module.exports = {
  CareerJob,
  EMPLOYMENT_TYPES,
  WORK_MODES,
  DEFAULT_WORK_MODE,
  DEFAULT_WORKING_DAYS,
  DEFAULT_WORK_TIMING,
  GENDER_PREFERENCES,
  GENDER_PREFERENCE_LABELS,
  CAREER_JOB_STATUSES,
};

const mongoose = require("mongoose");

/*
==========================================
CareerJob — job openings posted on the website careers page.

Status lifecycle:
  draft -> published -> closed -> archived
Sirf `published` jobs public API me aate hain. Jobs ko permanently delete
nahi karte — `archived` status se hide karte hain taaki purani applications
(jo jobId ya jobTitleSnapshot rakhti hain) samajh me aati rahein.

`genderPreference` default "Any" hai. Iska use candidate ko automatically
reject karne ke liye NAHI hota — posting ki information ke liye hai.
==========================================
*/

const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];
const GENDER_PREFERENCES = ["Any", "Male", "Female"];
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

    genderPreference: {
      type: String,
      enum: {
        values: GENDER_PREFERENCES,
        message: `Gender preference must be one of: ${GENDER_PREFERENCES.join(", ")}`,
      },
      default: "Any",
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

    openings: {
      type: Number,
      default: 1,
      min: [0, "Openings cannot be negative"],
      validate: {
        validator: (value) => value === undefined || value === null || Number.isInteger(value),
        message: "Openings must be a whole number",
      },
    },

    applicationDeadline: {
      type: Date,
      default: null,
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
  GENDER_PREFERENCES,
  CAREER_JOB_STATUSES,
};

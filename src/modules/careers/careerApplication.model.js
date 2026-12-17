const mongoose = require("mongoose");

/*
==========================================
CareerApplication — candidate ki job application.

Resume private storage me rehta hai. DB me sirf storage key + file metadata
rakhte hain — koi public URL nahi. Download sirf admin API se hota hai
(adminAuth + careers.manage permission).

`jobTitleSnapshot` isliye rakhte hain ki job ka title baad me badle ya job
archive ho jaye, tab bhi purani application samajh me aati rahe.

`statusHistory` har admin status change ka audit trail rakhti hai.
`internalNotes` sirf admin APIs me dikhti hain, public response me kabhi nahi.
==========================================
*/

const APPLICATION_STATUSES = [
  "new",
  "reviewing",
  "shortlisted",
  "interview",
  "rejected",
  "hired",
];

const APPLICATION_GENDERS = ["Male", "Female", "Prefer not to say"];

const resumeSchema = new mongoose.Schema(
  {
    storageKey: {
      type: String,
      required: [true, "Resume storage key is required"],
      trim: true,
    },
    originalName: {
      type: String,
      default: "",
      trim: true,
      maxlength: 255,
    },
    extension: {
      type: String,
      enum: ["pdf", "doc", "docx"],
      required: true,
    },
    mimeType: {
      type: String,
      default: "application/octet-stream",
      trim: true,
    },
    size: {
      type: Number,
      default: 0,
      min: 0,
    },
    uploadedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const internalNoteSchema = new mongoose.Schema(
  {
    note: {
      type: String,
      required: [true, "Note is required"],
      trim: true,
      maxlength: [1000, "Note is too long (max 1000 characters)"],
    },
    addedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
    addedByName: {
      type: String,
      default: "",
      trim: true,
    },
    addedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const statusHistorySchema = new mongoose.Schema(
  {
    /* Unique id — is history entry ki email ka result isi se match hota hai. */
    historyId: {
      type: String,
      default: "",
      trim: true,
      maxlength: 64,
    },
    oldStatus: {
      type: String,
      enum: APPLICATION_STATUSES,
      required: true,
    },
    newStatus: {
      type: String,
      enum: APPLICATION_STATUSES,
      required: true,
    },
    changedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
    changedByName: {
      type: String,
      default: "",
      trim: true,
    },
    changedAt: {
      type: Date,
      default: Date.now,
    },
    /* Interview schedule — sirf tab jab status "interview" me change ho (optional). */
    interviewDate: {
      type: String,
      default: "",
      trim: true,
      maxlength: 10,
    },
    interviewTime: {
      type: String,
      default: "",
      trim: true,
      maxlength: 5,
    },
  },
  { _id: false }
);

/* Last candidate email attempt — admin card par sent/failed/sending dikhane ke liye. */
const lastEmailSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["application_received", "status_update"],
      default: "status_update",
    },
    status: {
      type: String,
      enum: ["sending", "sent", "failed"],
      default: "sending",
    },
    to: {
      type: String,
      default: "",
      trim: true,
      maxlength: 160,
    },
    at: {
      type: Date,
      default: Date.now,
    },
    /* Status history entry ka historyId, ya "application_received" apply mail ke liye. */
    ref: {
      type: String,
      default: "",
      trim: true,
      maxlength: 64,
    },
    /* Failure reason — sirf failed hone par bharta hai. */
    error: {
      type: String,
      default: "",
      trim: true,
      maxlength: 300,
    },
  },
  { _id: false }
);

const careerApplicationSchema = new mongoose.Schema(
  {
    /*
    Optional: open application (no specific job) me null rehta hai.
    Agar diya ho to job exist + accepting applications hona chahiye.
    */
    jobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CareerJob",
      default: null,
    },

    jobTitleSnapshot: {
      type: String,
      default: "Open Application",
      trim: true,
      maxlength: 150,
    },

    fullName: {
      type: String,
      required: [true, "Full name is required"],
      trim: true,
      maxlength: [120, "Full name is too long (max 120 characters)"],
    },

    email: {
      type: String,
      required: [true, "Email is required"],
      trim: true,
      lowercase: true,
      maxlength: [160, "Email is too long (max 160 characters)"],
    },

    phone: {
      type: String,
      required: [true, "Phone number is required"],
      trim: true,
      maxlength: [20, "Phone number is too long"],
    },

    gender: {
      type: String,
      enum: {
        values: APPLICATION_GENDERS,
        message: `Gender must be one of: ${APPLICATION_GENDERS.join(", ")}`,
      },
      default: null,
    },

    experience: {
      type: String,
      trim: true,
      default: "",
      maxlength: [120, "Experience is too long (max 120 characters)"],
    },

    about: {
      type: String,
      trim: true,
      default: "",
      maxlength: [3000, "About is too long (max 3000 characters)"],
    },

    resume: {
      type: resumeSchema,
      required: true,
    },

    status: {
      type: String,
      enum: {
        values: APPLICATION_STATUSES,
        message: `Status must be one of: ${APPLICATION_STATUSES.join(", ")}`,
      },
      default: "new",
    },

    internalNotes: {
      type: [internalNoteSchema],
      default: [],
    },

    statusHistory: {
      type: [statusHistorySchema],
      default: [],
    },

    lastEmail: {
      type: lastEmailSchema,
      default: null,
    },

    /* Spam tracking — public endpoint hone ki wajah se IP record karte hain. */
    ip: {
      type: String,
      default: "",
      maxlength: 45,
    },
  },
  { timestamps: true }
);

careerApplicationSchema.index({ status: 1, createdAt: -1 });
careerApplicationSchema.index({ jobId: 1, createdAt: -1 });
careerApplicationSchema.index({ email: 1, jobId: 1 });
careerApplicationSchema.index({ createdAt: -1 });
careerApplicationSchema.index({ phone: 1 });

const CareerApplication = mongoose.model("CareerApplication", careerApplicationSchema);

module.exports = {
  CareerApplication,
  APPLICATION_STATUSES,
  APPLICATION_GENDERS,
};

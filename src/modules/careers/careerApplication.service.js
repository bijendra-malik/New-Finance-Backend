const crypto = require("crypto");
const fs = require("fs");
const { CareerJob } = require("./careerJob.model");
const {
  CareerApplication,
  APPLICATION_STATUSES,
  APPLICATION_GENDERS,
} = require("./careerApplication.model");
const {
  saveResumeFile,
  removeResumeFile,
  resolveResumePath,
  validateResumeFile,
} = require("./careerResumeStorage");
const {
  httpError,
  badRequest,
  text,
  escapeRegex,
  isValidObjectId,
  toPlain,
  buildPagination,
  paginationMeta,
} = require("./careerHelpers");
const { isValidEmail } = require("../../utils/validators");
const sendEmail = require("../../utils/sendEmail");
const logger = require("../../utils/logger");

/*
==========================================
CareerApplication service.

Public submit:
  - jobId is optional; if given, the job must exist and be published.
  - job title comes from the database, never from the client.
  - resume is saved in private storage; DB stores only key + metadata.
  - if DB save fails, the saved file is removed.
  - email failure never invalidates a saved application.

Admin:
  - list / detail / status update (validated transitions + history)
  - internal notes (never exposed publicly)
  - secure resume download (route has adminAuth + careers.manage)
==========================================
*/

const STATUS_TRANSITIONS = {
  new: ["reviewing", "shortlisted", "rejected"],
  reviewing: ["shortlisted", "interview", "rejected"],
  shortlisted: ["interview", "hired", "rejected"],
  interview: ["shortlisted", "hired", "rejected"],
  rejected: ["reviewing"],
  hired: [],
};

const notFound = (message = "Application not found") => httpError(404, message);
const conflict = (message) => httpError(409, message);

const adminLabel = (admin) =>
  admin?.name || admin?.loginId || admin?.email || "Admin";

/* Optional interview schedule: date YYYY-MM-DD and time HH:MM. */
const normalizeInterview = (options = {}) => {
  const interviewDate = text(options.interviewDate);
  const interviewTime = text(options.interviewTime);

  if (interviewDate) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(interviewDate);
    const date = match ? new Date(`${interviewDate}T00:00:00.000Z`) : null;
    if (
      !match ||
      Number.isNaN(date?.getTime()) ||
      date.toISOString().slice(0, 10) !== interviewDate
    ) {
      throw badRequest("Interview date must be YYYY-MM-DD");
    }
  }
  if (interviewTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(interviewTime)) {
    throw badRequest("Interview time must be HH:MM");
  }

  return { interviewDate, interviewTime };
};

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const formatInterviewDate = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(value));
  if (!match) return "";
  const month = MONTH_NAMES[Number(match[2]) - 1];
  if (!month) return "";
  return `${Number(match[3])} ${month} ${match[1]}`;
};

const formatInterviewTime = (value) => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text(value));
  if (!match) return "";
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? "PM" : "AM"}`;
};

/*
Saves the last candidate email result, but only if `ref` still matches the
current lastEmail. A slow old mail can then never overwrite a newer status
update's result.
*/
const saveLastEmail = async (applicationId, ref, result) => {
  if (!applicationId) return;
  try {
    await CareerApplication.updateOne(
      { _id: applicationId, "lastEmail.ref": ref },
      {
        $set: {
          "lastEmail.status": result.status,
          "lastEmail.to": result.to,
          "lastEmail.at": result.at,
          "lastEmail.error": text(result.error).slice(0, 300),
        },
      }
    );
  } catch (error) {
    logger.warn(`Could not save email status: ${error.message}`);
  }
};

/* Card/popup only shows email state that belongs to the latest status entry. */
const lastEmailMatchesLatest = (app) => {
  const last = app.lastEmail;
  if (!last?.status) return false;

  const history = app.statusHistory || [];
  if (last.type === "application_received") {
    return history.length === 0;
  }

  const latest = history[history.length - 1];
  return Boolean(latest) && latest.historyId === last.ref;
};

/** Validates and whitelists public form fields (mass-assignment guard). */
const normalizeApplicationInput = (body = {}) => {
  const errors = [];

  /* Honeypot: bots that fill the hidden `website` field are rejected. */
  if (text(body.website)) {
    throw badRequest("Your application could not be submitted.");
  }

  const fullName = text(body.fullName ?? body.name);
  if (fullName.length < 2) errors.push("Full name is required");
  else if (fullName.length > 120) errors.push("Full name is too long (max 120 characters)");

  const email = text(body.email).toLowerCase();
  if (!isValidEmail(email)) errors.push("A valid email address is required");
  else if (email.length > 160) errors.push("Email is too long (max 160 characters)");

  const phone = text(body.phone ?? body.mobile ?? body.mobileNumber);
  const phoneDigits = phone.replace(/\D/g, "");
  if (phoneDigits.length < 10 || phoneDigits.length > 15) {
    errors.push("A valid phone number is required");
  } else if (phone.length > 20) {
    errors.push("Phone number is too long");
  }

  let gender = null;
  const rawGender = text(body.gender);
  if (rawGender) {
    gender = APPLICATION_GENDERS.find((item) => item.toLowerCase() === rawGender.toLowerCase());
    if (!gender) {
      errors.push(`Gender must be one of: ${APPLICATION_GENDERS.join(", ")}`);
    }
  }

  const experience = text(body.experience);
  if (experience.length > 120) errors.push("Experience is too long (max 120 characters)");

  const about = text(body.about);
  if (about.length > 3000) errors.push("About is too long (max 3000 characters)");

  if (errors.length) throw badRequest(errors.join(", "));

  return { fullName, email, phone, gender, experience, about };
};

/** Resolves jobId; without jobId it is an open application. */
const resolveJob = async (rawJobId) => {
  const jobId = text(rawJobId);
  if (!jobId) {
    return { jobId: null, jobTitleSnapshot: "Open Application" };
  }

  if (!isValidObjectId(jobId)) throw badRequest("Invalid jobId");

  const job = await CareerJob.findById(jobId).lean();
  if (!job) throw notFound("Job not found");

  if (job.status !== "published") {
    throw badRequest("This job is not accepting applications");
  }

  return { jobId: job._id, jobTitleSnapshot: job.title || "Open Application" };
};

/** Public response — minimal fields only, no internal data. */
const toPublicApplicationView = (doc) => {
  const app = toPlain(doc);
  return {
    id: String(app._id ?? app.id ?? ""),
    jobTitle: app.jobTitleSnapshot || "Open Application",
    receivedAt: app.createdAt ?? null,
  };
};

const resumeView = (app, applicationId) => {
  if (!app.resume || !app.resume.storageKey) return null;
  return {
    originalName: app.resume.originalName || "",
    extension: app.resume.extension || "",
    mimeType: app.resume.mimeType || "application/octet-stream",
    size: app.resume.size || 0,
    uploadedAt: app.resume.uploadedAt || null,
    downloadPath: `/api/admin/careers/applications/${applicationId}/resume`,
  };
};

/** Loads job details for a set of application jobIds, keyed by id. */
const loadJobInfo = async (jobIds = []) => {
  const ids = [...new Set(jobIds.filter((id) => isValidObjectId(id)).map(String))];
  if (!ids.length) return new Map();

  const jobs = await CareerJob.find({ _id: { $in: ids } })
    .select("department location employmentType")
    .lean();
  return new Map(jobs.map((job) => [String(job._id), job]));
};

const jobInfoFor = (jobInfoMap, jobId) =>
  jobId ? jobInfoMap.get(String(jobId)) ?? null : null;

/** Admin response. detail=false skips notes/history to keep the list light. */
const toAdminApplicationView = (doc, { detail = true, jobInfo = null } = {}) => {
  const app = toPlain(doc);
  const id = String(app._id ?? app.id ?? "");

  const view = {
    id,
    jobId: app.jobId ? String(app.jobId) : null,
    jobTitleSnapshot: app.jobTitleSnapshot || "Open Application",
    jobEmploymentType: jobInfo?.employmentType ?? "",
    jobDepartment: jobInfo?.department ?? "",
    jobLocation: jobInfo?.location ?? "",
    fullName: app.fullName ?? "",
    email: app.email ?? "",
    phone: app.phone ?? "",
    gender: app.gender ?? null,
    experience: app.experience ?? "",
    about: app.about ?? "",
    resume: resumeView(app, id),
    status: app.status ?? "new",
    createdAt: app.createdAt ?? null,
    updatedAt: app.updatedAt ?? null,
    lastEmail: lastEmailMatchesLatest(app)
      ? {
          type: app.lastEmail.type ?? "",
          status: app.lastEmail.status,
          to: app.lastEmail.to ?? "",
          at: app.lastEmail.at ?? null,
          error: app.lastEmail.error ?? "",
        }
      : null,
  };

  if (detail) {
    view.internalNotes = (app.internalNotes || []).map((note) => ({
      note: note.note ?? "",
      addedBy: note.addedBy ? String(note.addedBy) : null,
      addedByName: note.addedByName ?? "",
      addedAt: note.addedAt ?? null,
    }));

    view.statusHistory = (app.statusHistory || []).map((entry) => ({
      oldStatus: entry.oldStatus,
      newStatus: entry.newStatus,
      changedBy: entry.changedBy ? String(entry.changedBy) : null,
      changedByName: entry.changedByName ?? "",
      changedAt: entry.changedAt ?? null,
      interviewDate: entry.interviewDate ?? "",
      interviewTime: entry.interviewTime ?? "",
    }));
  }

  return view;
};

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[char]));

/* Shared HTML shell for all career emails. */
const careerEmailHtml = ({ heading, contentHtml }) => `
  <div style="font-family:Arial,Helvetica,sans-serif;background:#f8fafc;padding:24px;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="padding:18px 24px;background:linear-gradient(135deg,#066a9c,#26ae90);color:#ffffff;">
        <p style="margin:0;font-size:12px;letter-spacing:1px;text-transform:uppercase;opacity:.85;">Indexia Finance Careers</p>
        <h2 style="margin:6px 0 0;font-size:20px;">${escapeHtml(heading)}</h2>
      </div>
      <div style="padding:24px;color:#334155;font-size:14px;line-height:1.6;">
        ${contentHtml}
      </div>
    </div>
    <p style="max-width:560px;margin:12px auto 0;text-align:center;color:#94a3b8;font-size:12px;">This is an automatic email from Indexia Finance Careers.</p>
  </div>
`;

const applicationIdHtml = (referenceId) =>
  referenceId
    ? `<p style="margin:0 0 16px;padding:12px 16px;background:#f1f5f9;border-radius:8px;font-size:13px;color:#0f172a;">Application ID: <strong>${escapeHtml(referenceId)}</strong></p>`
    : "";

const buildApplicationReceivedEmail = (application) => {
  const name = application.fullName || "Candidate";
  const jobTitle = application.jobTitleSnapshot || "Open Application";
  const referenceId = String(application._id ?? application.id ?? "");

  const lines = [
    `Hi ${name},`,
    "",
    `Thank you for applying. We received your application for "${jobTitle}".`,
    "Our HR team will review it. We will email you when the status changes.",
  ];
  if (referenceId) lines.push("", `Application ID: ${referenceId}`);
  lines.push("", "Regards,", "Indexia Finance Careers Team");

  const html = careerEmailHtml({
    heading: "Application received",
    contentHtml: `
      <p style="margin:0 0 12px;">Hi ${escapeHtml(name)},</p>
      <p style="margin:0 0 12px;">Thank you for applying. We received your application for <strong>${escapeHtml(jobTitle)}</strong>.</p>
      <p style="margin:0 0 16px;">Our HR team will review it. We will email you when the status changes.</p>
      ${applicationIdHtml(referenceId)}
      <p style="margin:0;">Regards,<br/>Indexia Finance Careers Team</p>
    `,
  });

  return {
    subject: `Application received — ${jobTitle} — Indexia Finance`,
    text: lines.join("\n"),
    html,
  };
};

const notifyApplicant = (application) => {
  const mail = buildApplicationReceivedEmail(application);
  const applicationId = application._id ?? application.id;
  const to = application.email;
  const emailRef = application.lastEmail?.ref || "application_received";

  /* Email failure never invalidates the saved application. */
  Promise.resolve()
    .then(async () => {
      const result = await sendEmail({
        to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      });
      const sent = result?.sent === true;
      if (!sent) {
        logger.warn(`Career application confirmation email not sent for application ${application._id}`);
      }
      await saveLastEmail(applicationId, emailRef, {
        status: sent ? "sent" : "failed",
        to,
        at: new Date(),
        error: sent ? "" : text(result?.error) || "Email was not sent",
      });
    })
    .catch(async (error) => {
      logger.warn(`Career application email failed: ${error.message}`);
      await saveLastEmail(applicationId, emailRef, {
        status: "failed",
        to,
        at: new Date(),
        error: error?.message || "Email send failed",
      });
    });
};

/* Status change email text for the candidate. */
const STATUS_EMAILS = {
  reviewing: {
    label: "Reviewing",
    subject: "Application under review — Indexia Finance",
    line: "Our HR team is reviewing your application.",
    nextStep: "We will contact you if your profile moves to the next step.",
  },
  shortlisted: {
    label: "Shortlisted",
    subject: "Great news — you are shortlisted — Indexia Finance",
    line: "Congratulations! Your profile is shortlisted.",
    nextStep: "Our team will contact you soon for the next step.",
  },
  interview: {
    label: "Interview",
    subject: "Interview invitation — Indexia Finance",
    line: "You are selected for an interview.",
    nextStep: "Please be available at the scheduled date and time.",
  },
  rejected: {
    label: "Rejected",
    subject: "Update on your application — Indexia Finance",
    line: "Thank you for your interest. We will not move forward with your application for now.",
    nextStep: "We will keep your profile for future openings.",
  },
  hired: {
    label: "Hired",
    subject: "Congratulations — you are selected — Indexia Finance",
    line: "Congratulations! You are selected for this role.",
    nextStep: "Our team will contact you soon with the joining details.",
  },
};

const buildStatusEmail = (application, mail, interview = {}) => {
  const name = application.fullName || "Candidate";
  const jobTitle = application.jobTitleSnapshot || "Open Application";
  const referenceId = String(application._id ?? application.id ?? "");
  const statusLabel = mail.label;
  const interviewDateLabel = formatInterviewDate(interview.interviewDate);
  const interviewTimeLabel = formatInterviewTime(interview.interviewTime);

  const lines = [
    `Hi ${name},`,
    "",
    `Your application for "${jobTitle}" is now: ${statusLabel}.`,
    mail.line,
    mail.nextStep,
  ];
  if (interviewDateLabel) lines.push(`Interview date: ${interviewDateLabel}`);
  if (interviewTimeLabel) lines.push(`Interview time: ${interviewTimeLabel}`);
  if (referenceId) lines.push("", `Application ID: ${referenceId}`);
  lines.push("", "Regards,", "Indexia Finance Careers Team");

  const interviewHtml =
    interviewDateLabel || interviewTimeLabel
      ? `<div style="margin:0 0 16px;padding:12px 16px;background:#fff7ed;border-radius:8px;font-size:13px;color:#0f172a;">${
          interviewDateLabel
            ? `<p style="margin:0 0 4px;">Interview date: <strong>${escapeHtml(interviewDateLabel)}</strong></p>`
            : ""
        }${
          interviewTimeLabel
            ? `<p style="margin:0;">Interview time: <strong>${escapeHtml(interviewTimeLabel)}</strong></p>`
            : ""
        }</div>`
      : "";

  const html = careerEmailHtml({
    heading: "Application update",
    contentHtml: `
      <p style="margin:0 0 12px;">Hi ${escapeHtml(name)},</p>
      <p style="margin:0 0 12px;">Your application for <strong>${escapeHtml(jobTitle)}</strong> is now:</p>
      <p style="margin:0 0 16px;">
        <span style="display:inline-block;padding:4px 12px;border-radius:999px;background:#e0f2fe;color:#075985;font-weight:700;">${escapeHtml(statusLabel)}</span>
      </p>
      <p style="margin:0 0 8px;">${escapeHtml(mail.line)}</p>
      <p style="margin:0 0 16px;">${escapeHtml(mail.nextStep)}</p>
      ${interviewHtml}
      ${applicationIdHtml(referenceId)}
      <p style="margin:0;">Regards,<br/>Indexia Finance Careers Team</p>
    `,
  });

  return { text: lines.join("\n"), html };
};

const notifyStatusChange = (application, interview = {}) => {
  const mail = STATUS_EMAILS[application.status];
  if (!mail || !application.email) return;

  const content = buildStatusEmail(application, mail, interview);
  const applicationId = application._id ?? application.id;
  const to = application.email;
  const emailRef = application.lastEmail?.ref || "";

  /* Email failure never invalidates the status update. */
  Promise.resolve()
    .then(async () => {
      const result = await sendEmail({
        to,
        subject: mail.subject,
        text: content.text,
        html: content.html,
      });
      const sent = result?.sent === true;
      if (!sent) {
        logger.warn(`Career status email not sent for application ${application._id}`);
      }
      await saveLastEmail(applicationId, emailRef, {
        status: sent ? "sent" : "failed",
        to,
        at: new Date(),
        error: sent ? "" : text(result?.error) || "Email was not sent",
      });
    })
    .catch(async (error) => {
      logger.warn(`Career status email failed: ${error.message}`);
      await saveLastEmail(applicationId, emailRef, {
        status: "failed",
        to,
        at: new Date(),
        error: error?.message || "Email send failed",
      });
    });
};

const createApplication = async (body = {}, file = null, meta = {}) => {
  /* Validate the resume first so bad files fail before any DB lookup. */
  validateResumeFile(file);

  const payload = normalizeApplicationInput(body);
  const jobInfo = await resolveJob(body.jobId);

  /* Duplicate policy: one active application per email + job.
     A rejected application lets the candidate apply again. */
  const duplicate = await CareerApplication.exists({
    email: payload.email,
    jobId: jobInfo.jobId,
    status: { $ne: "rejected" },
  });
  if (duplicate) {
    throw conflict("You have already applied for this job");
  }

  const storedResume = await saveResumeFile(file);

  let created;
  try {
    created = await CareerApplication.create({
      ...payload,
      jobId: jobInfo.jobId,
      jobTitleSnapshot: jobInfo.jobTitleSnapshot,
      resume: storedResume,
      status: "new",
      internalNotes: [],
      statusHistory: [],
      lastEmail: {
        type: "application_received",
        status: "sending",
        to: payload.email,
        at: new Date(),
        ref: "application_received",
        error: "",
      },
      ...(meta?.ip ? { ip: String(meta.ip).slice(0, 45) } : {}),
    });
  } catch (error) {
    await removeResumeFile(storedResume.storageKey);
    throw error;
  }

  notifyApplicant(created);
  return toPublicApplicationView(created);
};

const parseDateBound = (value, endOfDay = false) => {
  const raw = text(value);
  if (!raw) return null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const date = new Date(dateOnly ? `${raw}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z` : raw);
  if (Number.isNaN(date.getTime())) throw badRequest(`Invalid date: ${raw}`);
  return date;
};

const listApplications = async (query = {}) => {
  const filter = {};

  const search = text(query.search);
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ fullName: rx }, { email: rx }, { phone: rx }];
  }

  const rawJobId = text(query.jobId);
  if (rawJobId && rawJobId.toLowerCase() !== "all") {
    if (rawJobId.toLowerCase() === "open") {
      filter.jobId = null;
    } else {
      if (!isValidObjectId(rawJobId)) throw badRequest("Invalid jobId");
      filter.jobId = rawJobId;
    }
  }

  const status = text(query.status).toLowerCase();
  if (status && status !== "all") {
    if (!APPLICATION_STATUSES.includes(status)) {
      throw badRequest(`Status must be one of: ${APPLICATION_STATUSES.join(", ")}`);
    }
    filter.status = status;
  }

  const rawGender = text(query.gender);
  if (rawGender && rawGender.toLowerCase() !== "all") {
    const gender = APPLICATION_GENDERS.find(
      (item) => item.toLowerCase() === rawGender.toLowerCase()
    );
    if (!gender) {
      throw badRequest(`Gender must be one of: ${APPLICATION_GENDERS.join(", ")}`);
    }
    filter.gender = gender;
  }

  const fromDate = parseDateBound(query.fromDate, false);
  const toDate = parseDateBound(query.toDate, true);
  if (fromDate && toDate && fromDate > toDate) {
    throw badRequest("fromDate must be before or equal to toDate");
  }
  if (fromDate || toDate) {
    filter.createdAt = {};
    if (fromDate) filter.createdAt.$gte = fromDate;
    if (toDate) filter.createdAt.$lte = toDate;
  }

  const order = text(query.order).toLowerCase() === "asc" ? 1 : -1;
  const { page, limit } = buildPagination(query, 20);

  const [docs, total] = await Promise.all([
    CareerApplication.find(filter)
      .sort({ createdAt: order })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CareerApplication.countDocuments(filter),
  ]);

  const jobInfoMap = await loadJobInfo(docs.map((doc) => doc.jobId));

  return {
    data: docs.map((doc) =>
      toAdminApplicationView(doc, {
        detail: false,
        jobInfo: jobInfoFor(jobInfoMap, doc.jobId),
      })
    ),
    pagination: paginationMeta(total, page, limit),
  };
};

const getApplicationsSummary = async () => {
  const [rows, jobRows] = await Promise.all([
    CareerApplication.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    CareerApplication.aggregate([
      {
        $group: {
          _id: "$jobId",
          title: { $first: "$jobTitleSnapshot" },
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1, title: 1 } },
      { $limit: 6 },
    ]),
  ]);

  const byStatus = Object.fromEntries(APPLICATION_STATUSES.map((status) => [status, 0]));
  let total = 0;

  for (const row of rows) {
    const count = Number(row.count) || 0;
    total += count;
    if (APPLICATION_STATUSES.includes(row._id)) byStatus[row._id] = count;
  }

  const byJob = jobRows.map((row) => ({
    jobId: row._id ? String(row._id) : "open",
    title: text(row.title) || "Open Application",
    count: Number(row.count) || 0,
  }));

  return { total, byStatus, byJob };
};

const getApplication = async (id) => {
  if (!isValidObjectId(id)) throw badRequest("Invalid application id");

  const application = await CareerApplication.findById(id).lean();
  if (!application) throw notFound();

  const jobInfoMap = await loadJobInfo([application.jobId]);
  return toAdminApplicationView(application, {
    detail: true,
    jobInfo: jobInfoFor(jobInfoMap, application.jobId),
  });
};

const updateApplicationStatus = async (id, status, admin = null, interview = {}) => {
  if (!isValidObjectId(id)) throw badRequest("Invalid application id");

  const nextStatus = text(status).toLowerCase();
  if (!APPLICATION_STATUSES.includes(nextStatus)) {
    throw badRequest(`Status must be one of: ${APPLICATION_STATUSES.join(", ")}`);
  }

  const { interviewDate, interviewTime } = normalizeInterview(interview);

  const application = await CareerApplication.findById(id);
  if (!application) throw notFound();

  if (application.status === nextStatus) {
    throw badRequest(`Application is already in status "${nextStatus}"`);
  }

  const allowed = STATUS_TRANSITIONS[application.status] || [];
  if (!allowed.includes(nextStatus)) {
    throw badRequest(
      `Cannot change status from "${application.status}" to "${nextStatus}". Allowed: ${
        allowed.length ? allowed.join(", ") : "none"
      }`
    );
  }

  if (nextStatus === "interview" && (!interviewDate || !interviewTime)) {
    throw badRequest("Interview date and time are required for interview status");
  }

  const oldStatus = application.status;
  const historyId = crypto.randomUUID();
  application.status = nextStatus;
  application.statusHistory.push({
    historyId,
    oldStatus,
    newStatus: nextStatus,
    changedBy: admin?.id || null,
    changedByName: adminLabel(admin),
    changedAt: new Date(),
    ...(nextStatus === "interview" ? { interviewDate, interviewTime } : {}),
  });
  if (application.email) {
    application.lastEmail = {
      type: "status_update",
      status: "sending",
      to: application.email,
      at: new Date(),
      ref: historyId,
      error: "",
    };
  }

  await application.save();
  notifyStatusChange(application, nextStatus === "interview" ? { interviewDate, interviewTime } : {});
  return toAdminApplicationView(application, { detail: true });
};

const addApplicationNote = async (id, body = {}, admin = null) => {
  if (!isValidObjectId(id)) throw badRequest("Invalid application id");

  const note = text(body.note ?? body.internalNote);
  if (!note) throw badRequest("Note is required");
  if (note.length > 1000) throw badRequest("Note is too long (max 1000 characters)");

  const application = await CareerApplication.findById(id);
  if (!application) throw notFound();

  application.internalNotes.push({
    note,
    addedBy: admin?.id || null,
    addedByName: adminLabel(admin),
    addedAt: new Date(),
  });

  await application.save();
  return toAdminApplicationView(application, { detail: true });
};

const getApplicationResume = async (id) => {
  if (!isValidObjectId(id)) throw badRequest("Invalid application id");

  const application = await CareerApplication.findById(id).lean();
  if (!application) throw notFound();

  const resume = application.resume;
  const filePath = resume?.storageKey ? resolveResumePath(resume.storageKey) : null;
  if (!filePath) throw notFound("Resume not found");

  let stats;
  try {
    stats = await fs.promises.stat(filePath);
  } catch (error) {
    throw notFound("Resume file not found");
  }

  return {
    filePath,
    /* Server-generated filename avoids header injection. */
    fileName: `resume-${String(application._id)}.${resume.extension || "pdf"}`,
    mimeType: resume.mimeType || "application/octet-stream",
    size: stats.size,
  };
};

const deleteApplication = async (id) => {
  if (!isValidObjectId(id)) throw badRequest("Invalid application id");

  const application = await CareerApplication.findById(id);
  if (!application) throw notFound();

  const storageKey = application.resume?.storageKey;
  await CareerApplication.deleteOne({ _id: application._id });
  if (storageKey) await removeResumeFile(storageKey);

  return { id: String(application._id) };
};

module.exports = {
  createApplication,
  listApplications,
  getApplicationsSummary,
  getApplication,
  updateApplicationStatus,
  addApplicationNote,
  getApplicationResume,
  deleteApplication,
  toPublicApplicationView,
};

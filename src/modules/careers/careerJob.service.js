const {
  CareerJob,
  EMPLOYMENT_TYPES,
  WORK_MODES,
  DEFAULT_WORK_MODE,
  DEFAULT_WORKING_DAYS,
  DEFAULT_WORK_TIMING,
  GENDER_PREFERENCES,
  GENDER_PREFERENCE_LABELS,
  CAREER_JOB_STATUSES,
} = require("./careerJob.model");
const {
  badRequest,
  httpError,
  text,
  escapeRegex,
  isValidObjectId,
  toPlain,
  caseInsensitiveExact,
  buildPagination,
  paginationMeta,
} = require("./careerHelpers");

/*
==========================================
CareerJob service.

Public APIs only show `published` jobs.
Admin APIs show draft/closed/archived jobs too.
Admins can delete a job permanently; existing applications keep their job
title snapshot so they stay readable.
==========================================
*/

const notFound = () => httpError(404, "Job not found");

const slugify = (value) => {
  const slug = String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
  return slug || "job";
};

const toList = (value) => {
  const raw = typeof value === "string" ? value.split(/[\r\n,]+/) : value;
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  return raw
    .map((item) => text(item))
    .filter((item) => {
      if (!item || seen.has(item.toLowerCase())) return false;
      seen.add(item.toLowerCase());
      return true;
    })
    .slice(0, 100);
};

/** Whitelists allowed job fields (mass-assignment guard). */
const normalizeJobInput = (body = {}, { partial = false } = {}) => {
  const errors = [];
  const out = {};

  const readText = (key, label, { required = false, max = 255 } = {}) => {
    if (body[key] === undefined) {
      if (!partial && required) errors.push(`${label} is required`);
      return;
    }
    const value = text(body[key]);
    if (required && !value) errors.push(`${label} is required`);
    else if (value.length > max) errors.push(`${label} is too long (max ${max} characters)`);
    else out[key] = value;
  };

  const readEnum = (key, values, label, { required = false } = {}) => {
    if (body[key] === undefined || body[key] === null || body[key] === "") {
      if (required) errors.push(`${label} is required`);
      return;
    }
    const raw = text(body[key]);
    const match = values.find((value) => value.toLowerCase() === raw.toLowerCase());
    if (!match) errors.push(`${label} must be one of: ${values.join(", ")}`);
    else out[key] = match;
  };

  const readListField = (key, label) => {
    if (body[key] === undefined) return;
    if (body[key] === null) {
      out[key] = [];
      return;
    }
    if (typeof body[key] !== "string" && !Array.isArray(body[key])) {
      errors.push(`${label} must be an array of strings`);
      return;
    }
    out[key] = toList(body[key]);
  };

  const readInteger = (key, label, { min = -Infinity, max = Infinity } = {}) => {
    if (body[key] === undefined) return;
    const value = Number(body[key]);
    if (body[key] === null || body[key] === "" || !Number.isInteger(value) || value < min || value > max) {
      errors.push(`${label} must be a whole number${Number.isFinite(min) && Number.isFinite(max) ? ` between ${min} and ${max}` : ""}`);
    } else {
      out[key] = value;
    }
  };

  readText("title", "Job title", { required: true, max: 150 });
  readText("department", "Department", { required: true, max: 120 });
  readText("location", "Location", { required: true, max: 150 });
  readEnum("employmentType", EMPLOYMENT_TYPES, "Employment type");
  readEnum("workMode", WORK_MODES, "Work mode");
  readText("workingDays", "Working days", { max: 60 });
  readText("workTiming", "Work timing", { max: 60 });
  readText("experience", "Experience", { max: 120 });
  readText("educationQualification", "Education qualification", { max: 150 });

  const readSalary = (key, label) => {
    if (body[key] === undefined) return;
    if (body[key] === null || body[key] === "") {
      out[key] = null;
      return;
    }
    const value = Number(body[key]);
    if (!Number.isInteger(value) || value < 0) {
      errors.push(`${label} must be a whole number, 0 or more`);
    } else {
      out[key] = value;
    }
  };

  readSalary("salaryMin", "Minimum salary");
  readSalary("salaryMax", "Maximum salary");

  if (body.salaryNegotiable !== undefined) {
    if (typeof body.salaryNegotiable !== "boolean") {
      errors.push("Salary negotiable must be true or false");
    } else {
      out.salaryNegotiable = body.salaryNegotiable;
    }
  }

  /* Negotiable jobs keep no fixed range. */
  if (out.salaryNegotiable === true) {
    out.salaryMin = null;
    out.salaryMax = null;
  } else if (
    typeof out.salaryMin === "number" &&
    typeof out.salaryMax === "number" &&
    out.salaryMax < out.salaryMin
  ) {
    errors.push("Maximum salary must be at least the minimum salary");
  }

  readEnum("genderPreference", GENDER_PREFERENCES, "Gender preference", {
    required: !partial,
  });
  readText("description", "Job description", { required: true, max: 20000 });
  readListField("requirements", "Requirements");
  readListField("skills", "Skills");
  readEnum("status", CAREER_JOB_STATUSES, "Status");
  readInteger("sortOrder", "Sort order");

  if (errors.length) throw badRequest(errors.join(", "));

  return out;
};

const isAcceptingApplications = (job) => Boolean(job && job.status === "published");

const NEGOTIABLE_SALARY_TEXT = "Depends on experience & qualification";

/** Readable salary text, e.g. "₹20,000 – ₹30,000 / month". Empty when no salary info. */
const salaryLabelOf = (job) => {
  if (job.salaryNegotiable) return NEGOTIABLE_SALARY_TEXT;
  const min = typeof job.salaryMin === "number" ? job.salaryMin : null;
  const max = typeof job.salaryMax === "number" ? job.salaryMax : null;
  const rupees = (value) => `₹${value.toLocaleString("en-IN")}`;
  if (min !== null && max !== null) return `${rupees(min)} – ${rupees(max)} / month`;
  if (min !== null) return `From ${rupees(min)} / month`;
  if (max !== null) return `Up to ${rupees(max)} / month`;
  return "";
};

/** Full public apply page URL, e.g. https://<website>/careers/apply?role=...&dept=... */
const applyUrlOf = (job) => {
  const configuredWebsiteUrl = process.env.FRONTEND_URL?.trim();
  if (!job.title || !configuredWebsiteUrl) return "";
  const base = configuredWebsiteUrl.replace(/\/+$/, "");
  const role = encodeURIComponent(job.title);
  const dept = encodeURIComponent(job.department ?? "");
  return `${base}/careers/apply?role=${role}&dept=${dept}`;
};

const jobBaseView = (job) => ({
  id: String(job._id ?? job.id ?? ""),
  title: job.title ?? "",
  slug: job.slug ?? "",
  applyUrl: applyUrlOf(job),
  department: job.department ?? "",
  location: job.location ?? "",
  employmentType: job.employmentType ?? "Full-time",
  workMode: job.workMode || DEFAULT_WORK_MODE,
  workingDays: job.workingDays || DEFAULT_WORKING_DAYS,
  workTiming: job.workTiming || DEFAULT_WORK_TIMING,
  experience: job.experience ?? "",
  salaryMin: typeof job.salaryMin === "number" ? job.salaryMin : null,
  salaryMax: typeof job.salaryMax === "number" ? job.salaryMax : null,
  salaryNegotiable: Boolean(job.salaryNegotiable),
  salaryLabel: salaryLabelOf(job),
  educationQualification: job.educationQualification ?? "",
  genderPreferenceLabel:
    GENDER_PREFERENCE_LABELS[job.genderPreference] ?? job.genderPreference ?? "",
  description: job.description ?? "",
  requirements: Array.isArray(job.requirements) ? job.requirements : [],
  skills: Array.isArray(job.skills) ? job.skills : [],
  publishedAt: job.publishedAt ?? null,
  createdAt: job.createdAt ?? null,
  updatedAt: job.updatedAt ?? null,
});

/** Public job view — internal fields (createdBy, updatedBy, etc.) are never shown. */
const toPublicJobView = (doc) => {
  const job = toPlain(doc);
  return { ...jobBaseView(job), isAcceptingApplications: isAcceptingApplications(job) };
};

/** Admin job view — management fields included. */
const toAdminJobView = (doc) => {
  const job = toPlain(doc);
  return {
    ...jobBaseView(job),
    status: job.status ?? "draft",
    sortOrder: typeof job.sortOrder === "number" ? job.sortOrder : 0,
    createdBy: job.createdBy ? String(job.createdBy) : null,
    updatedBy: job.updatedBy ? String(job.updatedBy) : null,
  };
};

/** Unique slug with `-2`, `-3`, ... suffix when needed. */
const generateUniqueSlug = async (baseValue, excludeId = null) => {
  const root = slugify(baseValue);

  for (let counter = 1; counter <= 500; counter += 1) {
    const candidate = counter === 1 ? root : `${root}-${counter}`;
    const query = { slug: candidate };
    if (excludeId) query._id = { $ne: excludeId };

    if (!(await CareerJob.exists(query))) return candidate;
  }

  throw httpError(409, "Could not generate a unique slug");
};

const buildJobFilter = (query = {}) => {
  const filter = {};

  const search = text(query.search);
  if (search) filter.title = new RegExp(escapeRegex(search), "i");

  const department = text(query.department);
  if (department && department.toLowerCase() !== "all") {
    filter.department = caseInsensitiveExact(department);
  }

  const location = text(query.location);
  if (location && location.toLowerCase() !== "all") {
    filter.location = caseInsensitiveExact(location);
  }

  const employmentType = text(query.employmentType);
  if (employmentType && employmentType.toLowerCase() !== "all") {
    const match = EMPLOYMENT_TYPES.find(
      (type) => type.toLowerCase() === employmentType.toLowerCase()
    );
    filter.employmentType = match || employmentType;
  }

  return filter;
};

const createJob = async (body = {}, admin = null) => {
  const payload = normalizeJobInput(body);

  payload.status = payload.status || "draft";
  payload.publishedAt = payload.status === "published" ? new Date() : null;
  payload.createdBy = admin?.id || null;
  payload.updatedBy = admin?.id || null;

  const slugBase = payload.title;

  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const slug = await generateUniqueSlug(slugBase);
    try {
      const created = await CareerJob.create({ ...payload, slug });
      return toAdminJobView(created);
    } catch (error) {
      /* Race: two admins picked the same slug at the same time. */
      if (error?.code !== 11000) throw error;
      lastError = error;
    }
  }

  throw lastError;
};

const listPublicJobs = async (query = {}) => {
  const filter = { ...buildJobFilter(query), status: "published" };
  const { page, limit } = buildPagination(query, 10);

  const [docs, total] = await Promise.all([
    CareerJob.find(filter)
      .sort({ sortOrder: 1, publishedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CareerJob.countDocuments(filter),
  ]);

  return {
    data: docs.map(toPublicJobView),
    pagination: paginationMeta(total, page, limit),
  };
};

const getPublicJobBySlug = async (slug) => {
  const clean = text(slug);
  if (!clean) throw notFound();

  const job = await CareerJob.findOne({ slug: clean, status: "published" }).lean();
  if (!job) throw notFound();

  return toPublicJobView(job);
};

const listAdminJobs = async (query = {}) => {
  const filter = buildJobFilter(query);

  const status = text(query.status).toLowerCase();
  if (status && status !== "all") {
    if (!CAREER_JOB_STATUSES.includes(status)) {
      throw badRequest(`Status must be one of: ${CAREER_JOB_STATUSES.join(", ")}`);
    }
    filter.status = status;
  }

  const sortBy = text(query.sortBy) === "createdAt" ? "createdAt" : "sortOrder";
  const rawOrder = text(query.order).toLowerCase();
  const ascending = rawOrder ? rawOrder === "asc" : sortBy === "sortOrder";
  const sort = { [sortBy]: ascending ? 1 : -1 };
  if (sortBy === "sortOrder") sort.createdAt = -1;

  const { page, limit } = buildPagination(query, 20);

  const [docs, total] = await Promise.all([
    CareerJob.find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CareerJob.countDocuments(filter),
  ]);

  return {
    data: docs.map(toAdminJobView),
    pagination: paginationMeta(total, page, limit),
  };
};

const getAdminJob = async (id) => {
  if (!isValidObjectId(id)) throw badRequest("Invalid job id");

  const job = await CareerJob.findById(id).lean();
  if (!job) throw notFound();

  return toAdminJobView(job);
};

const updateJob = async (id, body = {}, admin = null) => {
  if (!isValidObjectId(id)) throw badRequest("Invalid job id");

  const job = await CareerJob.findById(id);
  if (!job) throw notFound();

  const payload = normalizeJobInput(body, { partial: true });

  /* Status only changes through PATCH /jobs/:id/status. */
  delete payload.status;

  Object.assign(job, payload);
  job.updatedBy = admin?.id || job.updatedBy;

  await job.save();
  return toAdminJobView(job);
};

const updateJobStatus = async (id, status, admin = null) => {
  if (!isValidObjectId(id)) throw badRequest("Invalid job id");

  const nextStatus = text(status).toLowerCase();
  if (!CAREER_JOB_STATUSES.includes(nextStatus)) {
    throw badRequest(`Status must be one of: ${CAREER_JOB_STATUSES.join(", ")}`);
  }

  const job = await CareerJob.findById(id);
  if (!job) throw notFound();

  if (job.status === nextStatus) {
    return toAdminJobView(job);
  }

  if (nextStatus === "published") job.publishedAt = new Date();
  if (nextStatus === "draft") job.publishedAt = null;

  job.status = nextStatus;
  job.updatedBy = admin?.id || job.updatedBy;

  await job.save();
  return toAdminJobView(job);
};

const deleteJob = async (id) => {
  if (!isValidObjectId(id)) throw badRequest("Invalid job id");

  const job = await CareerJob.findByIdAndDelete(id);
  if (!job) throw notFound();

  return { id: String(job._id) };
};

module.exports = {
  createJob,
  listPublicJobs,
  getPublicJobBySlug,
  listAdminJobs,
  getAdminJob,
  updateJob,
  updateJobStatus,
  deleteJob,
  toPublicJobView,
};

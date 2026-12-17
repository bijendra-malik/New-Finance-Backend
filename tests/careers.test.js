const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const jwt = require("jsonwebtoken");

jest.mock("../src/utils/sendEmail", () => jest.fn().mockResolvedValue(true));

const app = require("../src/app");
const sendEmail = require("../src/utils/sendEmail");
const Admin = require("../src/modules/admin/admin.model");
const {
  CareerJob,
  EMPLOYMENT_TYPES,
  GENDER_PREFERENCES,
  CAREER_JOB_STATUSES,
} = require("../src/modules/careers/careerJob.model");
const {
  CareerApplication,
  APPLICATION_STATUSES,
} = require("../src/modules/careers/careerApplication.model");
const jobService = require("../src/modules/careers/careerJob.service");
const applicationService = require("../src/modules/careers/careerApplication.service");
const {
  validateResumeFile,
  resolveResumePath,
  getStorageDir,
} = require("../src/modules/careers/careerResumeStorage");
const { requirePermission } = require("../src/modules/admin/adminLoanAccess");
const { createJobValidator, updateJobValidator, createApplicationValidator, updateApplicationStatusValidator, addApplicationNoteValidator } = require("../src/modules/careers/career.validator");

process.env.JWT_SECRET = process.env.JWT_SECRET || "careers-test-secret";
const TEST_SECRET = process.env.JWT_SECRET;

let tempDir;
let server;

const ADMIN_ID = "64f000000000000000000099";
const JOB_ID = "64f000000000000000000001";
const APPLICATION_ID = "64f000000000000000000010";

const jobDoc = (overrides = {}) => ({
  _id: JOB_ID,
  title: "Loan Officer",
  slug: "loan-officer",
  department: "Operations",
  location: "Mumbai",
  employmentType: "Full-time",
  experience: "1-3 years",
  genderPreference: "Any",
  description: "Handle loan applications and customer follow-ups.",
  requirements: ["Graduate"],
  skills: ["Excel"],
  status: "published",
  sortOrder: 0,
  publishedAt: new Date("2026-12-01T10:00:00.000Z"),
  createdBy: ADMIN_ID,
  updatedBy: ADMIN_ID,
  createdAt: new Date("2026-12-01T09:00:00.000Z"),
  updatedAt: new Date("2026-12-01T10:00:00.000Z"),
  ...overrides,
});

const applicationDoc = (overrides = {}) => ({
  _id: APPLICATION_ID,
  jobId: JOB_ID,
  jobTitleSnapshot: "Loan Officer",
  fullName: "Rahul Sharma",
  email: "rahul@example.com",
  phone: "9876543210",
  gender: "Male",
  experience: "2 years",
  about: "Interested in the role.",
  resume: {
    storageKey: "11111111-1111-4111-8111-111111111111.pdf",
    originalName: "resume.pdf",
    extension: "pdf",
    mimeType: "application/pdf",
    size: 1024,
    uploadedAt: new Date("2026-12-15T10:30:00.000Z"),
  },
  status: "new",
  internalNotes: [],
  statusHistory: [],
  createdAt: new Date("2026-12-15T10:30:00.000Z"),
  updatedAt: new Date("2026-12-15T10:30:00.000Z"),
  ...overrides,
});

const pdfFile = (overrides = {}) => ({
  originalname: "resume.pdf",
  mimetype: "application/pdf",
  size: 32,
  buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF", "latin1"),
  ...overrides,
});

const queryStub = (rows) => ({
  sort: jest.fn().mockReturnThis(),
  skip: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  lean: jest.fn().mockResolvedValue(rows),
});

const runChain = (chain, body) => {
  const req = { body };
  return new Promise((resolve) => {
    const res = {
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ passed: false, statusCode: this.statusCode, body: payload });
        return this;
      },
    };
    let idx = 0;
    const next = async () => {
      if (idx >= chain.length) {
        resolve({ passed: true });
        return;
      }
      await chain[idx++](req, res, next);
    };
    next();
  });
};

const request = (urlPath, { method = "GET", headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path: urlPath,
        method,
        headers,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => {
          chunks.push(chunk);
        });
        response.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          const contentType = String(response.headers["content-type"] || "");
          let body;
          if (contentType.includes("application/json")) {
            body = raw ? JSON.parse(raw) : undefined;
          } else {
            body = raw;
          }
          resolve({
            status: response.statusCode,
            body,
            headers: response.headers,
          });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });

beforeAll((done) => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "careers-test-"));
  process.env.CAREERS_RESUME_DIR = tempDir;
  server = app.listen(0, done);
});

afterAll((done) => {
  delete process.env.CAREERS_RESUME_DIR;
  fs.rmSync(tempDir, { recursive: true, force: true });
  server.close(done);
});

beforeEach(() => {
  sendEmail.mockClear();
  sendEmail.mockResolvedValue({ sent: true });
  jest.spyOn(CareerApplication, "updateOne").mockResolvedValue({ acknowledged: true });
});

afterEach(() => {
  jest.restoreAllMocks();
});

/* ------------------------------ CareerJob service ----------------------------- */

describe("CareerJob service", () => {
  it("admin can create a job; defaults to draft and keeps the chosen gender preference", async () => {
    jest.spyOn(CareerJob, "exists").mockResolvedValue(null);
    const createSpy = jest.spyOn(CareerJob, "create").mockImplementation(async (payload) => ({
      ...payload,
      _id: JOB_ID,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const job = await jobService.createJob(
      {
        title: "Loan Officer",
        department: "Operations",
        location: "Mumbai",
        genderPreference: "Female",
        description: "Handle loan applications.",
        slug: "different-slug",
        openings: 10,
        applicationDeadline: "2026-12-01",
        status: "archived",
        createdBy: "attacker",
      },
      { id: ADMIN_ID, name: "Super Admin" }
    );

    expect(createSpy).toHaveBeenCalledTimes(1);
    const saved = createSpy.mock.calls[0][0];
    expect(saved.slug).toBe("loan-officer");
    expect(saved).not.toHaveProperty("openings");
    expect(saved).not.toHaveProperty("applicationDeadline");
    expect(saved.genderPreference).toBe("Female");
    expect(saved.createdBy).toBe(ADMIN_ID);
    expect(saved.publishedAt).toBeNull();
    expect(job.status).toBe("archived");
    expect(job.id).toBe(JOB_ID);
  });

  it("defaults status to draft and sets publishedAt when created as published", async () => {
    jest.spyOn(CareerJob, "exists").mockResolvedValue(null);
    const createSpy = jest.spyOn(CareerJob, "create").mockImplementation(async (payload) => ({
      ...payload,
      _id: JOB_ID,
    }));

    await jobService.createJob(
      {
        title: "Clerk",
        department: "Admin",
        location: "Pune",
        genderPreference: "Any",
        description: "Office work",
      },
      { id: ADMIN_ID }
    );
    expect(createSpy.mock.calls[0][0].status).toBe("draft");

    await jobService.createJob(
      {
        title: "Clerk",
        department: "Admin",
        location: "Pune",
        genderPreference: "Male",
        description: "Office work",
        status: "published",
      },
      { id: ADMIN_ID }
    );
    const published = createSpy.mock.calls[1][0];
    expect(published.status).toBe("published");
    expect(published.publishedAt instanceof Date).toBe(true);
  });

  it("handles duplicate slugs by generating a unique suffix", async () => {
    jest
      .spyOn(CareerJob, "exists")
      .mockResolvedValueOnce({ _id: "other" })
      .mockResolvedValueOnce({ _id: "other-2" })
      .mockResolvedValueOnce(null);
    const createSpy = jest.spyOn(CareerJob, "create").mockImplementation(async (payload) => ({
      ...payload,
      _id: JOB_ID,
    }));

    await jobService.createJob(
      {
        title: "Loan Officer",
        department: "Ops",
        location: "Mumbai",
        genderPreference: "Any",
        description: "Work",
      },
      { id: ADMIN_ID }
    );

    expect(createSpy.mock.calls[0][0].slug).toBe("loan-officer-3");
  });

  it("retries when the database rejects a duplicate slug due to a race", async () => {
    jest.spyOn(CareerJob, "exists").mockResolvedValue(null);
    const duplicateError = Object.assign(new Error("duplicate"), { code: 11000 });
    const createSpy = jest
      .spyOn(CareerJob, "create")
      .mockRejectedValueOnce(duplicateError)
      .mockImplementationOnce(async (payload) => ({ ...payload, _id: JOB_ID, slug: `${payload.slug}-x` }));

    jest
      .spyOn(CareerJob, "exists")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ _id: "taken" });

    const job = await jobService.createJob(
      {
        title: "Cashier",
        department: "Finance",
        location: "Delhi",
        genderPreference: "Female",
        description: "Cash handling",
      },
      { id: ADMIN_ID }
    );

    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(job.id).toBe(JOB_ID);
  });

  it("rejects missing required fields without touching the database", async () => {
    const existsSpy = jest.spyOn(CareerJob, "exists").mockResolvedValue(null);

    await expect(jobService.createJob({ title: "Loan Officer" })).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(existsSpy).not.toHaveBeenCalled();
  });

  it("rejects a job without gender preference", async () => {
    await expect(
      jobService.createJob({
        title: "Loan Officer",
        department: "Operations",
        location: "Mumbai",
        description: "Handle loan applications.",
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("publishing sets publishedAt; draft clears it; archived keeps history", async () => {
    const doc = { ...jobDoc({ status: "draft", publishedAt: null }), save: jest.fn().mockResolvedValue(true) };
    jest.spyOn(CareerJob, "findById").mockResolvedValue(doc);

    const published = await jobService.updateJobStatus(JOB_ID, "published", { id: ADMIN_ID });
    expect(doc.status).toBe("published");
    expect(doc.publishedAt instanceof Date).toBe(true);
    expect(published.publishedAt instanceof Date).toBe(true);

    const archived = await jobService.updateJobStatus(JOB_ID, "archived", { id: ADMIN_ID });
    expect(doc.status).toBe("archived");
    expect(archived.publishedAt instanceof Date).toBe(true);

    const backToDraft = await jobService.updateJobStatus(JOB_ID, "draft", { id: ADMIN_ID });
    expect(backToDraft.publishedAt).toBeNull();
  });

  it("updateJob ignores status and other server-owned fields (mass assignment guard)", async () => {
    const doc = { ...jobDoc(), save: jest.fn().mockResolvedValue(true) };
    jest.spyOn(CareerJob, "findById").mockResolvedValue(doc);

    await jobService.updateJob(
      JOB_ID,
      {
        title: "Senior Loan Officer",
        status: "archived",
        createdBy: "attacker",
        publishedAt: "2000-01-01",
      },
      { id: ADMIN_ID }
    );

    expect(doc.title).toBe("Senior Loan Officer");
    expect(doc.status).toBe("published");
    expect(doc.createdBy).toBe(ADMIN_ID);
    expect(doc.updatedBy).toBe(ADMIN_ID);
    expect(doc.slug).toBe("loan-officer");
  });

  it("deletes a job permanently and returns its id", async () => {
    const deleteSpy = jest.spyOn(CareerJob, "findByIdAndDelete").mockResolvedValue(jobDoc());

    const result = await jobService.deleteJob(JOB_ID);

    expect(deleteSpy).toHaveBeenCalledWith(JOB_ID);
    expect(result).toEqual({ id: JOB_ID });
  });

  it("rejects deleting unknown or invalid job ids", async () => {
    await expect(jobService.deleteJob("not-an-id")).rejects.toMatchObject({ statusCode: 400 });

    jest.spyOn(CareerJob, "findByIdAndDelete").mockResolvedValue(null);
    await expect(jobService.deleteJob(JOB_ID)).rejects.toMatchObject({ statusCode: 404 });
  });
});

/* ------------------------------- Public job APIs ------------------------------ */

describe("public job service", () => {
  it("lists only published jobs, even if a status query is passed", async () => {
    const rows = [jobDoc()];
    const findSpy = jest.spyOn(CareerJob, "find").mockReturnValue(queryStub(rows));
    jest.spyOn(CareerJob, "countDocuments").mockResolvedValue(1);

    const result = await jobService.listPublicJobs({ status: "draft", page: "1", limit: "10" });

    expect(findSpy.mock.calls[0][0].status).toBe("published");
    expect(result.pagination).toEqual({ total: 1, page: 1, limit: 10, totalPages: 1 });
    expect(result.data).toHaveLength(1);
  });

  it("applies search, department, employment type and location filters", async () => {
    const findSpy = jest.spyOn(CareerJob, "find").mockReturnValue(queryStub([]));
    jest.spyOn(CareerJob, "countDocuments").mockResolvedValue(0);

    await jobService.listPublicJobs({
      search: "loan (officer)",
      department: "Operations",
      employmentType: "full-time",
      location: "Mumbai",
    });

    const filter = findSpy.mock.calls[0][0];
    expect(filter.status).toBe("published");
    expect(filter.title).toBeInstanceOf(RegExp);
    expect(filter.title.test("Loan (officer)")).toBe(true);
    expect(filter.department.test("operations")).toBe(true);
    expect(filter.location.test("MUMBAI")).toBe(true);
    expect(filter.employmentType).toBe("Full-time");
  });

  it("does not expose internal fields in public job view", () => {
    const view = jobService.toPublicJobView(
      jobDoc({
        openings: 2,
        applicationDeadline: new Date(Date.now() - 60_000),
      })
    );
    expect(view).not.toHaveProperty("createdBy");
    expect(view).not.toHaveProperty("updatedBy");
    expect(view).not.toHaveProperty("status");
    expect(view).not.toHaveProperty("sortOrder");
    expect(view).not.toHaveProperty("openings");
    expect(view).not.toHaveProperty("applicationDeadline");
    expect(view.isAcceptingApplications).toBe(true);
  });

  it("uses configured website URL for apply links and omits the link without configuration", () => {
    const previousWebsiteUrl = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = "https://careers.example.com/";

    try {
      expect(jobService.toPublicJobView(jobDoc()).applyUrl).toBe(
        "https://careers.example.com/careers/apply?role=Loan%20Officer&dept=Operations"
      );

      delete process.env.FRONTEND_URL;
      expect(jobService.toPublicJobView(jobDoc()).applyUrl).toBe("");
    } finally {
      if (previousWebsiteUrl === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previousWebsiteUrl;
    }
  });

  it("returns only published job details by slug; draft/closed/archived return 404", async () => {
    const findOneChain = (value) => ({ lean: jest.fn().mockResolvedValue(value) });
    const findOneSpy = jest.spyOn(CareerJob, "findOne").mockReturnValue(findOneChain(jobDoc()));
    const job = await jobService.getPublicJobBySlug("loan-officer");
    expect(findOneSpy.mock.calls[0][0]).toEqual({ slug: "loan-officer", status: "published" });
    expect(job.slug).toBe("loan-officer");

    jest.spyOn(CareerJob, "findOne").mockReturnValue(findOneChain(null));
    await expect(jobService.getPublicJobBySlug("draft-job")).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("admin job list supports filters, sorting and pagination", async () => {
    const findSpy = jest.spyOn(CareerJob, "find").mockReturnValue(queryStub([]));
    jest.spyOn(CareerJob, "countDocuments").mockResolvedValue(25);

    const result = await jobService.listAdminJobs({
      status: "archived",
      department: "Operations",
      employmentType: "Contract",
      location: "Pune",
      search: "officer",
      sortBy: "createdAt",
      order: "asc",
      page: "2",
      limit: "10",
    });

    const filter = findSpy.mock.calls[0][0];
    expect(filter.status).toBe("archived");
    expect(filter.employmentType).toBe("Contract");
    expect(result.pagination).toEqual({ total: 25, page: 2, limit: 10, totalPages: 3 });
    expect(findSpy.mock.results[0].value.sort).toHaveBeenCalledWith({ createdAt: 1 });
    expect(findSpy.mock.results[0].value.skip).toHaveBeenCalledWith(10);
  });
});

/* --------------------------- Candidate applications --------------------------- */

describe("CareerApplication service", () => {
  it("submits a valid application using the job title from the database, not the client", async () => {
    jest.spyOn(CareerJob, "findById").mockReturnValue({
      lean: jest.fn().mockResolvedValue(jobDoc({ applicationDeadline: new Date(Date.now() - 60_000) })),
    });
    jest.spyOn(CareerApplication, "exists").mockResolvedValue(null);
    const createSpy = jest
      .spyOn(CareerApplication, "create")
      .mockImplementation(async (payload) => ({ ...payload, _id: APPLICATION_ID }));

    const result = await applicationService.createApplication(
      {
        jobId: JOB_ID,
        jobTitle: "CEO (spoofed)",
        fullName: "Rahul Sharma",
        email: "RAHUL@example.com",
        phone: "9876543210",
        gender: "male",
        experience: "2 years",
        about: "Interested",
        status: "hired",
      },
      pdfFile(),
      { ip: "127.0.0.1" }
    );

    expect(createSpy).toHaveBeenCalledTimes(1);
    const saved = createSpy.mock.calls[0][0];
    expect(saved.jobTitleSnapshot).toBe("Loan Officer");
    expect(saved.email).toBe("rahul@example.com");
    expect(saved.status).toBe("new");
    expect(saved.internalNotes).toEqual([]);
    expect(saved.statusHistory).toEqual([]);
    expect(saved.resume.storageKey).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect(saved.resume.storageKey).not.toContain("resume.pdf");
    expect(saved.resume.originalName).toBe("resume.pdf");

    // File really saved inside the private storage directory.
    expect(fs.existsSync(path.join(getStorageDir(), saved.resume.storageKey))).toBe(true);

    expect(result).toEqual({
      id: APPLICATION_ID,
      jobTitle: "Loan Officer",
      receivedAt: null,
    });
    expect(result).not.toHaveProperty("internalNotes");
    expect(sendEmail).toHaveBeenCalled();
  });

  it("sends an HTML application confirmation with the job title and application ID", async () => {
    jest.spyOn(CareerJob, "findById").mockReturnValue({ lean: jest.fn().mockResolvedValue(jobDoc()) });
    jest.spyOn(CareerApplication, "exists").mockResolvedValue(null);
    jest.spyOn(CareerApplication, "create").mockImplementation(async (payload) => ({
      ...payload,
      _id: APPLICATION_ID,
    }));

    await applicationService.createApplication(
      {
        jobId: JOB_ID,
        fullName: "Rahul Sharma",
        email: "rahul@example.com",
        phone: "9876543210",
        gender: "male",
        experience: "2 years",
      },
      pdfFile()
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("rahul@example.com");
    expect(mail.subject).toBe("Application received — Loan Officer — Indexia Finance");
    expect(mail.text).toContain("Hi Rahul Sharma,");
    expect(mail.text).toContain('We received your application for "Loan Officer".');
    expect(mail.text).toContain("Our HR team will review it. We will email you when the status changes.");
    expect(mail.text).toContain(`Application ID: ${APPLICATION_ID}`);
    expect(mail.html).toContain("Hi Rahul Sharma,");
    expect(mail.html).toContain("<strong>Loan Officer</strong>");
    expect(mail.html).toContain("Our HR team will review it. We will email you when the status changes.");
    expect(mail.html).toContain(`Application ID: <strong>${APPLICATION_ID}</strong>`);
    expect(mail.html).toContain("Indexia Finance Careers");
    expect(mail.html).toContain("linear-gradient(135deg,#066a9c,#26ae90)");
    expect(mail.html).toContain("background:#ffffff");
    expect(mail.html).toContain("This is an automatic email from Indexia Finance Careers.");
    // Simple confirmation only: no candidate/job details table.
    expect(mail.html).not.toContain("9876543210");
    expect(mail.html).not.toContain("2 years");
    expect(mail.html).not.toContain("resume.pdf");
    expect(mail.text).not.toContain("9876543210");
  });

  it("sends the confirmation email for an open application without a job", async () => {
    jest.spyOn(CareerApplication, "exists").mockResolvedValue(null);
    jest.spyOn(CareerApplication, "create").mockImplementation(async (payload) => ({
      ...payload,
      _id: APPLICATION_ID,
    }));

    await applicationService.createApplication(
      { fullName: "Open Candidate", email: "open@example.com", phone: "9876543211" },
      pdfFile()
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("open@example.com");
    expect(mail.subject).toBe("Application received — Open Application — Indexia Finance");
    expect(mail.text).toContain("Hi Open Candidate,");
    expect(mail.text).toContain('We received your application for "Open Application".');
    expect(mail.text).toContain(`Application ID: ${APPLICATION_ID}`);
    expect(mail.html).toContain("<strong>Open Application</strong>");
    expect(mail.html).toContain(`Application ID: <strong>${APPLICATION_ID}</strong>`);
    expect(mail.html).toContain("This is an automatic email from Indexia Finance Careers.");
  });

  it("keeps the saved application valid when the email notification fails", async () => {
    jest.spyOn(CareerJob, "findById").mockReturnValue({ lean: jest.fn().mockResolvedValue(jobDoc()) });
    jest.spyOn(CareerApplication, "exists").mockResolvedValue(null);
    jest.spyOn(CareerApplication, "create").mockImplementation(async (payload) => ({
      ...payload,
      _id: APPLICATION_ID,
    }));
    sendEmail.mockImplementation(() => Promise.reject(new Error("SMTP down")));

    await expect(
      applicationService.createApplication(
        {
          jobId: JOB_ID,
          fullName: "Rahul Sharma",
          email: "rahul@example.com",
          phone: "9876543210",
        },
        pdfFile()
      )
    ).resolves.toMatchObject({ id: APPLICATION_ID });
  });

  it("allows open applications without jobId", async () => {
    jest.spyOn(CareerApplication, "exists").mockResolvedValue(null);
    const createSpy = jest.spyOn(CareerApplication, "create").mockImplementation(async (payload) => ({
      ...payload,
      _id: APPLICATION_ID,
    }));

    await applicationService.createApplication(
      { fullName: "Open Candidate", email: "open@example.com", phone: "9876543211" },
      pdfFile()
    );

    const saved = createSpy.mock.calls[0][0];
    expect(saved.jobId).toBeNull();
    expect(saved.jobTitleSnapshot).toBe("Open Application");
  });

  it("blocks duplicate active applications for the same email and job", async () => {
    jest.spyOn(CareerJob, "findById").mockReturnValue({ lean: jest.fn().mockResolvedValue(jobDoc()) });
    jest.spyOn(CareerApplication, "exists").mockResolvedValue({ _id: "existing" });
    const createSpy = jest.spyOn(CareerApplication, "create");

    await expect(
      applicationService.createApplication(
        {
          jobId: JOB_ID,
          fullName: "Rahul Sharma",
          email: "rahul@example.com",
          phone: "9876543210",
        },
        pdfFile()
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("rejects malformed, missing and non-accepting jobId values", async () => {
    await expect(
      applicationService.createApplication(
        { jobId: "not-an-id", fullName: "A B", email: "a@b.com", phone: "9876543210" },
        pdfFile()
      )
    ).rejects.toMatchObject({ statusCode: 400, message: "Invalid jobId" });

    jest.spyOn(CareerJob, "findById").mockReturnValue({ lean: jest.fn().mockResolvedValue(null) });
    await expect(
      applicationService.createApplication(
        { jobId: JOB_ID, fullName: "A B", email: "a@b.com", phone: "9876543210" },
        pdfFile()
      )
    ).rejects.toMatchObject({ statusCode: 404 });

    jest
      .spyOn(CareerJob, "findById")
      .mockReturnValue({ lean: jest.fn().mockResolvedValue(jobDoc({ status: "closed" })) });
    await expect(
      applicationService.createApplication(
        { jobId: JOB_ID, fullName: "A B", email: "a@b.com", phone: "9876543210" },
        pdfFile()
      )
    ).rejects.toMatchObject({ statusCode: 400 });

  });

  it("rejects missing required candidate fields", async () => {
    await expect(
      applicationService.createApplication({ fullName: "", email: "bad", phone: "12" }, pdfFile())
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("deletes the uploaded resume file when database persistence fails", async () => {
    jest.spyOn(CareerJob, "findById").mockReturnValue({ lean: jest.fn().mockResolvedValue(jobDoc()) });
    jest.spyOn(CareerApplication, "exists").mockResolvedValue(null);
    const createSpy = jest
      .spyOn(CareerApplication, "create")
      .mockImplementation(async (payload) => {
        /* Persisted key ko yaad rakhte hain taaki cleanup verify ho sake. */
        testLastStorageKey = payload.resume.storageKey;
        throw new Error("DB write failed");
      });

    let testLastStorageKey = null;
    await expect(
      applicationService.createApplication(
        {
          jobId: JOB_ID,
          fullName: "Rahul Sharma",
          email: "rahul@example.com",
          phone: "9876543210",
        },
        pdfFile()
      )
    ).rejects.toThrow("DB write failed");

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(path.join(getStorageDir(), testLastStorageKey))).toBe(false);
  });

  it("rejects a resume whose bytes do not match its extension", async () => {
    jest.spyOn(CareerJob, "findById").mockReturnValue({ lean: jest.fn().mockResolvedValue(jobDoc()) });
    jest.spyOn(CareerApplication, "exists").mockResolvedValue(null);
    const createSpy = jest.spyOn(CareerApplication, "create");

    await expect(
      applicationService.createApplication(
        {
          jobId: JOB_ID,
          fullName: "Rahul Sharma",
          email: "rahul@example.com",
          phone: "9876543210",
        },
        pdfFile({ buffer: Buffer.from("MZ fake executable") })
      )
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(createSpy).not.toHaveBeenCalled();
  });
});

/* ------------------------------ Resume validation ----------------------------- */

describe("resume file validation", () => {
  it("accepts a real PDF, DOC and DOCX signature", () => {
    expect(validateResumeFile(pdfFile())).toMatchObject({ extension: "pdf", mimeType: "application/pdf" });

    const docBuffer = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from("rest")]);
    expect(validateResumeFile({ originalname: "resume.doc", buffer: docBuffer, size: docBuffer.length })).toMatchObject({
      extension: "doc",
    });

    const docxBuffer = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("some zip entry word/document.xml more"),
    ]);
    expect(validateResumeFile({ originalname: "resume.docx", buffer: docxBuffer, size: docxBuffer.length })).toMatchObject({
      extension: "docx",
    });
  });

  it("rejects unsupported extensions, fake bytes, mismatched extensions and files over 3 MB", () => {
    expect(() => validateResumeFile({ ...pdfFile(), originalname: "resume.exe" })).toThrow(/PDF, DOC or DOCX/);
    expect(() => validateResumeFile({ ...pdfFile(), buffer: Buffer.from("not a pdf") })).toThrow(/not a valid/);
    expect(() =>
      validateResumeFile({ ...pdfFile(), originalname: "resume.doc" })
    ).toThrow(/does not match/);
    expect(() =>
      validateResumeFile({
        ...pdfFile(),
        size: 3 * 1024 * 1024 + 1,
        buffer: Buffer.concat([pdfFile().buffer, Buffer.alloc(3 * 1024 * 1024)]),
      })
    ).toThrow(/3 MB/);

    // ZIP that is not a DOCX (missing word/document.xml)
    const plainZip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("other/file.txt")]);
    expect(() =>
      validateResumeFile({ originalname: "resume.docx", buffer: plainZip, size: plainZip.length })
    ).toThrow(/not a valid/);
  });

  it("blocks path traversal and invalid storage keys", () => {
    expect(resolveResumePath("../../etc/passwd")).toBeNull();
    expect(resolveResumePath("not-a-valid-key.pdf")).toBeNull();
    expect(resolveResumePath("11111111-1111-4111-8111-111111111111.pdf")).toBe(
      path.join(getStorageDir(), "11111111-1111-4111-8111-111111111111.pdf")
    );
  });
});

/* ------------------------------- Admin status/notes --------------------------- */

describe("admin application management", () => {
  it("status update appends history with old/new status, admin id and timestamp", async () => {
    const doc = { ...applicationDoc(), statusHistory: [], save: jest.fn().mockResolvedValue(true) };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);

    const updated = await applicationService.updateApplicationStatus(APPLICATION_ID, "reviewing", {
      id: ADMIN_ID,
      name: "Super Admin",
    });

    expect(doc.status).toBe("reviewing");
    expect(doc.statusHistory).toHaveLength(1);
    expect(doc.statusHistory[0]).toMatchObject({
      oldStatus: "new",
      newStatus: "reviewing",
      changedBy: ADMIN_ID,
      changedByName: "Super Admin",
    });
    expect(doc.statusHistory[0].changedAt instanceof Date).toBe(true);
    expect(updated.status).toBe("reviewing");
    expect(updated.statusHistory[0].oldStatus).toBe("new");
  });

  it("sends a readable HTML status email to the candidate after a status update", async () => {
    sendEmail.mockClear();
    const doc = { ...applicationDoc(), statusHistory: [], save: jest.fn().mockResolvedValue(true) };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);

    await applicationService.updateApplicationStatus(APPLICATION_ID, "shortlisted", {
      id: ADMIN_ID,
      name: "Super Admin",
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("rahul@example.com");
    expect(mail.subject).toBe("Great news — you are shortlisted — Indexia Finance");
    expect(mail.text).toContain("Hi Rahul Sharma,");
    expect(mail.text).toContain('Your application for "Loan Officer" is now: Shortlisted.');
    expect(mail.text).toContain("Congratulations! Your profile is shortlisted.");
    expect(mail.text).toContain("Our team will contact you soon for the next step.");
    expect(mail.text).toContain(`Application ID: ${APPLICATION_ID}`);
    expect(mail.html).toContain("Shortlisted</span>");
    expect(mail.html).toContain("Congratulations! Your profile is shortlisted.");
    expect(mail.html).toContain("Our team will contact you soon for the next step.");
    expect(mail.html).toContain(`Application ID: <strong>${APPLICATION_ID}</strong>`);
    expect(mail.html).toContain("Indexia Finance Careers");
    expect(mail.html).toContain("linear-gradient(135deg,#066a9c,#26ae90)");
    expect(mail.html).toContain("background:#ffffff");
    expect(mail.html).toContain("This is an automatic email from Indexia Finance Careers.");
    expect(mail.text).not.toContain("now: shortlisted");
  });

  it("includes optional interview date and time in the interview email and history", async () => {
    sendEmail.mockClear();
    const doc = {
      ...applicationDoc({ status: "reviewing" }),
      statusHistory: [],
      save: jest.fn().mockResolvedValue(true),
    };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);

    const updated = await applicationService.updateApplicationStatus(
      APPLICATION_ID,
      "interview",
      { id: ADMIN_ID, name: "Super Admin" },
      { interviewDate: "2026-12-20", interviewTime: "14:30" }
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(doc.statusHistory[0]).toMatchObject({
      newStatus: "interview",
      interviewDate: "2026-12-20",
      interviewTime: "14:30",
    });
    expect(updated.statusHistory[0]).toMatchObject({
      interviewDate: "2026-12-20",
      interviewTime: "14:30",
    });

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.subject).toBe("Interview invitation — Indexia Finance");
    expect(mail.text).toContain("Interview date: 20 Dec 2026");
    expect(mail.text).toContain("Interview time: 2:30 PM");
    expect(mail.html).toContain("Interview date: <strong>20 Dec 2026</strong>");
    expect(mail.html).toContain("Interview time: <strong>2:30 PM</strong>");
  });

  it("requires both interview date and time for interview status", async () => {
    sendEmail.mockClear();
    const doc = {
      ...applicationDoc({ status: "reviewing" }),
      statusHistory: [],
      save: jest.fn().mockResolvedValue(true),
    };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);

    await expect(
      applicationService.updateApplicationStatus(APPLICATION_ID, "interview", {
        id: ADMIN_ID,
        name: "Super Admin",
      })
    ).rejects.toThrow(/Interview date and time are required/);
    await expect(
      applicationService.updateApplicationStatus(APPLICATION_ID, "interview", { id: ADMIN_ID }, {
        interviewDate: "2026-12-20",
      })
    ).rejects.toThrow(/Interview date and time are required/);
    await expect(
      applicationService.updateApplicationStatus(APPLICATION_ID, "interview", { id: ADMIN_ID }, {
        interviewTime: "14:30",
      })
    ).rejects.toThrow(/Interview date and time are required/);

    expect(doc.save).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("rejects invalid interview date or time values", async () => {
    const doc = {
      ...applicationDoc({ status: "reviewing" }),
      statusHistory: [],
      save: jest.fn().mockResolvedValue(true),
    };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);

    await expect(
      applicationService.updateApplicationStatus(APPLICATION_ID, "interview", { id: ADMIN_ID }, {
        interviewDate: "20-12-2026",
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      applicationService.updateApplicationStatus(APPLICATION_ID, "interview", { id: ADMIN_ID }, {
        interviewDate: "2026-02-31",
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      applicationService.updateApplicationStatus(APPLICATION_ID, "interview", { id: ADMIN_ID }, {
        interviewTime: "25:00",
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(doc.save).not.toHaveBeenCalled();
  });

  it("marks the application last email as sending, then sent after the mail succeeds", async () => {
    sendEmail.mockClear();
    const doc = {
      ...applicationDoc({ status: "new" }),
      statusHistory: [],
      save: jest.fn().mockResolvedValue(true),
    };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);
    const updateSpy = jest.spyOn(CareerApplication, "updateOne").mockResolvedValue({ acknowledged: true });

    const updated = await applicationService.updateApplicationStatus(APPLICATION_ID, "shortlisted", {
      id: ADMIN_ID,
      name: "Super Admin",
    });

    const historyId = doc.statusHistory[0].historyId;
    expect(historyId).toBeTruthy();
    expect(doc.lastEmail).toMatchObject({
      type: "status_update",
      status: "sending",
      to: "rahul@example.com",
      ref: historyId,
    });
    expect(updated.lastEmail).toMatchObject({ status: "sending", type: "status_update" });

    await new Promise((resolve) => setImmediate(resolve));

    expect(updateSpy).toHaveBeenCalledWith(
      { _id: APPLICATION_ID, "lastEmail.ref": historyId },
      {
        $set: {
          "lastEmail.status": "sent",
          "lastEmail.to": "rahul@example.com",
          "lastEmail.at": expect.any(Date),
          "lastEmail.error": "",
        },
      }
    );
  });

  it("tags each status email with its own history entry so an old result cannot win", async () => {
    const doc = {
      ...applicationDoc({ status: "reviewing" }),
      statusHistory: [
        {
          historyId: "old-entry",
          oldStatus: "new",
          newStatus: "reviewing",
          changedByName: "Super Admin",
          changedAt: new Date("2026-12-16T10:00:00.000Z"),
        },
      ],
      lastEmail: {
        type: "status_update",
        status: "sent",
        to: "rahul@example.com",
        at: new Date("2026-12-16T10:00:01.000Z"),
        ref: "old-entry",
      },
      save: jest.fn().mockResolvedValue(true),
    };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);

    const updated = await applicationService.updateApplicationStatus(APPLICATION_ID, "shortlisted", {
      id: ADMIN_ID,
      name: "Super Admin",
    });

    const newHistoryId = doc.statusHistory[1].historyId;
    expect(newHistoryId).toBeTruthy();
    expect(newHistoryId).not.toBe("old-entry");
    expect(doc.lastEmail).toMatchObject({ status: "sending", ref: newHistoryId });
    expect(updated.lastEmail).toMatchObject({ status: "sending" });
  });

  it("saves the mail failure reason from sendEmail in lastEmail.error", async () => {
    sendEmail.mockResolvedValue({ sent: false, error: "Invalid login: 535 Authentication failed" });
    const doc = {
      ...applicationDoc({ status: "new" }),
      statusHistory: [],
      save: jest.fn().mockResolvedValue(true),
    };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);
    const updateSpy = jest.spyOn(CareerApplication, "updateOne").mockResolvedValue({ acknowledged: true });

    await applicationService.updateApplicationStatus(APPLICATION_ID, "shortlisted", {
      id: ADMIN_ID,
      name: "Super Admin",
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(updateSpy).toHaveBeenCalledWith(
      { _id: APPLICATION_ID, "lastEmail.ref": doc.statusHistory[0].historyId },
      {
        $set: expect.objectContaining({
          "lastEmail.status": "failed",
          "lastEmail.error": "Invalid login: 535 Authentication failed",
        }),
      }
    );
  });

  it("exposes the failure reason in the admin application view", async () => {
    const doc = applicationDoc({
      status: "shortlisted",
      statusHistory: [
        {
          historyId: "latest-entry",
          oldStatus: "new",
          newStatus: "shortlisted",
          changedByName: "Super Admin",
          changedAt: new Date("2026-12-16T10:00:00.000Z"),
        },
      ],
      lastEmail: {
        type: "status_update",
        status: "failed",
        to: "rahul@example.com",
        at: new Date("2026-12-16T10:00:01.000Z"),
        ref: "latest-entry",
        error: "SMTP is not configured",
      },
    });
    jest
      .spyOn(CareerApplication, "findById")
      .mockReturnValue({ lean: jest.fn().mockResolvedValue(doc) });
    jest
      .spyOn(CareerJob, "find")
      .mockReturnValue({ select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) });

    const view = await applicationService.getApplication(APPLICATION_ID);
    expect(view.lastEmail).toMatchObject({ status: "failed", error: "SMTP is not configured" });
  });

  it("hides a stale lastEmail that does not match the latest status entry", async () => {
    const doc = applicationDoc({
      status: "reviewing",
      statusHistory: [
        {
          historyId: "latest-entry",
          oldStatus: "new",
          newStatus: "reviewing",
          changedByName: "Super Admin",
          changedAt: new Date("2026-12-16T10:00:00.000Z"),
        },
      ],
      lastEmail: {
        type: "status_update",
        status: "failed",
        to: "rahul@example.com",
        at: new Date("2026-12-16T10:00:01.000Z"),
        ref: "stale-entry",
      },
    });
    jest
      .spyOn(CareerApplication, "findById")
      .mockReturnValue({ lean: jest.fn().mockResolvedValue(doc) });
    jest
      .spyOn(CareerJob, "find")
      .mockReturnValue({ select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) });

    const view = await applicationService.getApplication(APPLICATION_ID);
    expect(view.lastEmail).toBeNull();
  });

  it("marks the last email as failed when the status mail fails", async () => {
    sendEmail.mockResolvedValue({ sent: false, error: "Email was not sent" });
    const doc = {
      ...applicationDoc({ status: "new" }),
      statusHistory: [],
      save: jest.fn().mockResolvedValue(true),
    };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);
    const updateSpy = jest.spyOn(CareerApplication, "updateOne").mockResolvedValue({ acknowledged: true });

    await applicationService.updateApplicationStatus(APPLICATION_ID, "rejected", {
      id: ADMIN_ID,
      name: "Super Admin",
    });
    await new Promise((resolve) => setImmediate(resolve));

    const historyId = doc.statusHistory[0].historyId;
    expect(updateSpy).toHaveBeenCalledWith(
      { _id: APPLICATION_ID, "lastEmail.ref": historyId },
      {
        $set: {
          "lastEmail.status": "failed",
          "lastEmail.to": "rahul@example.com",
          "lastEmail.at": expect.any(Date),
          "lastEmail.error": "Email was not sent",
        },
      }
    );
  });

  it("marks the last email as failed when the apply confirmation mail rejects", async () => {
    jest.spyOn(CareerJob, "findById").mockReturnValue({ lean: jest.fn().mockResolvedValue(jobDoc()) });
    jest.spyOn(CareerApplication, "exists").mockResolvedValue(null);
    jest
      .spyOn(CareerApplication, "create")
      .mockImplementation(async (payload) => ({ ...payload, _id: APPLICATION_ID }));
    sendEmail.mockImplementation(() => Promise.reject(new Error("SMTP down")));
    const updateSpy = jest.spyOn(CareerApplication, "updateOne").mockResolvedValue({ acknowledged: true });

    await applicationService.createApplication(
      {
        jobId: JOB_ID,
        fullName: "Rahul Sharma",
        email: "rahul@example.com",
        phone: "9876543210",
      },
      pdfFile()
    );
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(updateSpy).toHaveBeenCalledWith(
      { _id: APPLICATION_ID, "lastEmail.ref": "application_received" },
      {
        $set: {
          "lastEmail.status": "failed",
          "lastEmail.to": "rahul@example.com",
          "lastEmail.at": expect.any(Date),
          "lastEmail.error": "SMTP down",
        },
      }
    );
  });

  it("returns application counts per status for the dashboard summary", async () => {
    jest.spyOn(CareerApplication, "aggregate").mockResolvedValue([
      { _id: "new", count: 2 },
      { _id: "shortlisted", count: 1 },
      { _id: "unknown", count: 4 },
    ]);

    const summary = await applicationService.getApplicationsSummary();
    expect(summary.total).toBe(7);
    expect(summary.byStatus.new).toBe(2);
    expect(summary.byStatus.shortlisted).toBe(1);
    expect(summary.byStatus.hired).toBe(0);
  });

  it("rejects invalid status transitions and same-status updates", async () => {
    const doc = { ...applicationDoc(), statusHistory: [], save: jest.fn().mockResolvedValue(true) };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);

    await expect(
      applicationService.updateApplicationStatus(APPLICATION_ID, "hired", { id: ADMIN_ID })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      applicationService.updateApplicationStatus(APPLICATION_ID, "new", { id: ADMIN_ID })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(doc.save).not.toHaveBeenCalled();
  });

  it("internal notes are admin-only and never appear in public views", async () => {
    const doc = { ...applicationDoc(), internalNotes: [], save: jest.fn().mockResolvedValue(true) };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);

    const updated = await applicationService.addApplicationNote(
      APPLICATION_ID,
      { note: "Good communication skills" },
      { id: ADMIN_ID, name: "Super Admin" }
    );

    expect(doc.internalNotes[0]).toMatchObject({
      note: "Good communication skills",
      addedBy: ADMIN_ID,
      addedByName: "Super Admin",
    });
    expect(updated.internalNotes[0].note).toBe("Good communication skills");

    const publicView = applicationService.toPublicApplicationView(doc);
    expect(publicView).not.toHaveProperty("internalNotes");
    expect(publicView).not.toHaveProperty("statusHistory");
    expect(publicView).not.toHaveProperty("email");
    expect(publicView).not.toHaveProperty("resume");
  });

  it("restricts resume access to admins with careers.manage permission", () => {
    const runGuard = (admin) => {
      const req = { admin };
      const res = {
        statusCode: null,
        body: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
      };
      const next = jest.fn();
      requirePermission("careers.manage")(req, res, next);
      return { res, next };
    };

    const regular = runGuard({ id: ADMIN_ID, role: "Admin", permissions: [] });
    expect(regular.next).not.toHaveBeenCalled();
    expect(regular.res.statusCode).toBe(403);
    expect(regular.res.body.permission).toBe("careers.manage");

    const subWithout = runGuard({ id: ADMIN_ID, role: "SubAdmin", permissions: ["contacts.manage"] });
    expect(subWithout.next).not.toHaveBeenCalled();
    expect(subWithout.res.statusCode).toBe(403);

    const subWith = runGuard({ id: ADMIN_ID, role: "SubAdmin", permissions: ["careers.manage"] });
    expect(subWith.next).toHaveBeenCalled();

    const superAdmin = runGuard({ id: ADMIN_ID, role: "SuperAdmin", permissions: [] });
    expect(superAdmin.next).toHaveBeenCalled();
  });

  it("deletes an application and its resume file", async () => {
    const key = "44444444-4444-4444-8444-444444444444.pdf";
    fs.writeFileSync(path.join(getStorageDir(), key), pdfFile().buffer);
    const doc = { ...applicationDoc(), resume: { ...applicationDoc().resume, storageKey: key } };
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(doc);
    const deleteSpy = jest.spyOn(CareerApplication, "deleteOne").mockResolvedValue({ deletedCount: 1 });

    const result = await applicationService.deleteApplication(APPLICATION_ID);

    expect(deleteSpy).toHaveBeenCalledWith({ _id: APPLICATION_ID });
    expect(result).toEqual({ id: APPLICATION_ID });
    expect(fs.existsSync(path.join(getStorageDir(), key))).toBe(false);
  });

  it("rejects deleting unknown or invalid applications", async () => {
    await expect(applicationService.deleteApplication("not-an-id")).rejects.toMatchObject({
      statusCode: 400,
    });
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(null);
    await expect(applicationService.deleteApplication(APPLICATION_ID)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("serves an authorized resume file from private storage", async () => {
    const key = "22222222-2222-4222-8222-222222222222.pdf";
    fs.writeFileSync(path.join(getStorageDir(), key), pdfFile().buffer);
    jest
      .spyOn(CareerApplication, "findById")
      .mockReturnValue({ lean: jest.fn().mockResolvedValue(applicationDoc({ resume: { ...applicationDoc().resume, storageKey: key } })) });

    const file = await applicationService.getApplicationResume(APPLICATION_ID);
    expect(file.filePath).toBe(path.join(getStorageDir(), key));
    expect(file.fileName).toBe(`resume-${APPLICATION_ID}.pdf`);
    expect(file.mimeType).toBe("application/pdf");
  });
});

/* --------------------------------- Validators --------------------------------- */

describe("careers validators", () => {
  it("rejects missing required fields on job create", async () => {
    const result = await runChain(createJobValidator, { title: "Loan Officer" });
    expect(result.passed).toBe(false);
    expect(result.statusCode).toBe(400);
  });

  it("rejects changing status through the job details PATCH validator", async () => {
    const result = await runChain(updateJobValidator, { status: "published" });
    expect(result.passed).toBe(false);
    expect(result.statusCode).toBe(400);
  });

  it("rejects missing candidate fields and invalid jobId on application create", async () => {
    const missing = await runChain(createApplicationValidator, { fullName: "Rahul" });
    expect(missing.passed).toBe(false);

    const badJobId = await runChain(createApplicationValidator, {
      fullName: "Rahul Sharma",
      email: "rahul@example.com",
      phone: "9876543210",
      jobId: "not-an-object-id",
    });
    expect(badJobId.passed).toBe(false);
  });

  it("rejects unknown application status and empty notes", async () => {
    const badStatus = await runChain(updateApplicationStatusValidator, { status: "selected" });
    expect(badStatus.passed).toBe(false);

    const badNote = await runChain(addApplicationNoteValidator, { note: "   " });
    expect(badNote.passed).toBe(false);
  });

  it("requires interview date/time for interview status and rejects bad formats", async () => {
    const ok = await runChain(updateApplicationStatusValidator, {
      status: "interview",
      interviewDate: "2026-12-20",
      interviewTime: "14:30",
    });
    expect(ok.passed).toBe(true);

    const noInterview = await runChain(updateApplicationStatusValidator, { status: "shortlisted" });
    expect(noInterview.passed).toBe(true);

    const missingBoth = await runChain(updateApplicationStatusValidator, { status: "interview" });
    expect(missingBoth.passed).toBe(false);
    expect(missingBoth.body.errors.map((item) => item.msg)).toEqual(
      expect.arrayContaining([
        "Interview date is required for interview status",
        "Interview time is required for interview status",
      ])
    );

    const missingTime = await runChain(updateApplicationStatusValidator, {
      status: "interview",
      interviewDate: "2026-12-20",
    });
    expect(missingTime.passed).toBe(false);

    const badDate = await runChain(updateApplicationStatusValidator, {
      status: "interview",
      interviewDate: "20-12-2026",
      interviewTime: "14:30",
    });
    expect(badDate.passed).toBe(false);

    const badTime = await runChain(updateApplicationStatusValidator, {
      status: "interview",
      interviewDate: "2026-12-20",
      interviewTime: "25:00",
    });
    expect(badTime.passed).toBe(false);
  });
});

/* --------------------------------- HTTP routes -------------------------------- */

describe("careers HTTP routes", () => {
  const adminWithRole = (role, permissions = []) => {
    jest.spyOn(Admin, "findById").mockReturnValue({
      select: jest.fn().mockResolvedValue({
        _id: ADMIN_ID,
        name: "Test Admin",
        loginId: "testadmin",
        email: "admin@example.com",
        role,
        loanAccess: [],
        moduleAccess: [],
        permissions,
        isActive: true,
      }),
    });
    return jwt.sign({ id: ADMIN_ID, type: "admin" }, TEST_SECRET);
  };

  it("public job listing requires no auth and returns published jobs", async () => {
    jest.spyOn(CareerJob, "find").mockReturnValue(queryStub([jobDoc()]));
    jest.spyOn(CareerJob, "countDocuments").mockResolvedValue(1);

    const response = await request("/api/careers/jobs");
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).not.toHaveProperty("createdBy");
  });

  it("unauthorized users cannot create or edit jobs", async () => {
    const noToken = await request("/api/admin/careers/jobs", { method: "POST" });
    expect(noToken.status).toBe(401);

    const token = adminWithRole("Admin", []);
    const regularAdmin = await request("/api/admin/careers/jobs", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(regularAdmin.status).toBe(403);
    expect(regularAdmin.body.success).toBe(false);

    const patch = await request(`/api/admin/careers/jobs/${JOB_ID}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(patch.status).toBe(403);
  });

  it("admin summary route returns status counts for users with careers.manage", async () => {
    const token = adminWithRole("SubAdmin", ["careers.manage"]);
    jest.spyOn(CareerApplication, "aggregate").mockResolvedValue([
      { _id: "new", count: 2 },
      { _id: "reviewing", count: 1 },
    ]);

    const response = await request("/api/admin/careers/applications/summary", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    expect(response.body.data.total).toBe(3);
    expect(response.body.data.byStatus.new).toBe(2);
  });

  it("sub admin with careers.manage can create a job", async () => {
    const token = adminWithRole("SubAdmin", ["careers.manage"]);
    jest.spyOn(CareerJob, "exists").mockResolvedValue(null);
    jest.spyOn(CareerJob, "create").mockImplementation(async (payload) => ({
      ...payload,
      _id: JOB_ID,
    }));

    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/careers/jobs`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Loan Officer",
        department: "Operations",
        location: "Mumbai",
        genderPreference: "Female",
        description: "Handle loan applications.",
      }),
    });
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data.slug).toBe("loan-officer");
    expect(body.data.status).toBe("draft");
  });

  it("sub admin with careers.manage can delete a job; unauthorized users cannot", async () => {
    const noToken = await request(`/api/admin/careers/jobs/${JOB_ID}`, { method: "DELETE" });
    expect(noToken.status).toBe(401);

    const token = adminWithRole("SubAdmin", ["careers.manage"]);
    const deleteSpy = jest.spyOn(CareerJob, "findByIdAndDelete").mockResolvedValue(jobDoc());

    const response = await request(`/api/admin/careers/jobs/${JOB_ID}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(deleteSpy).toHaveBeenCalledWith(JOB_ID);
  });

  it("sub admin with careers.manage can delete an application; unauthorized users cannot", async () => {
    const noToken = await request(`/api/admin/careers/applications/${APPLICATION_ID}`, {
      method: "DELETE",
    });
    expect(noToken.status).toBe(401);

    const token = adminWithRole("SuperAdmin", []);
    jest.spyOn(CareerApplication, "findById").mockResolvedValue(applicationDoc());
    const deleteSpy = jest.spyOn(CareerApplication, "deleteOne").mockResolvedValue({ deletedCount: 1 });

    const response = await request(`/api/admin/careers/applications/${APPLICATION_ID}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(deleteSpy).toHaveBeenCalledWith({ _id: APPLICATION_ID });
  });

  it("unauthorized users cannot view applications or resumes", async () => {
    const list = await request("/api/admin/careers/applications");
    expect(list.status).toBe(401);

    const resume = await request(`/api/admin/careers/applications/${APPLICATION_ID}/resume`);
    expect(resume.status).toBe(401);

    const token = adminWithRole("Admin", []);
    const forbiddenResume = await request(
      `/api/admin/careers/applications/${APPLICATION_ID}/resume`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    expect(forbiddenResume.status).toBe(403);

    const forbiddenList = await request("/api/admin/careers/applications", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(forbiddenList.status).toBe(403);
  });

  it("authorized admin downloads a resume through the protected endpoint", async () => {
    const token = adminWithRole("SuperAdmin", []);
    const key = "33333333-3333-4333-8333-333333333333.pdf";
    fs.writeFileSync(path.join(getStorageDir(), key), pdfFile().buffer);
    jest
      .spyOn(CareerApplication, "findById")
      .mockReturnValue({ lean: jest.fn().mockResolvedValue(applicationDoc({ resume: { ...applicationDoc().resume, storageKey: key } })) });

    const response = await request(`/api/admin/careers/applications/${APPLICATION_ID}/resume`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/pdf");
    expect(response.headers["content-disposition"]).toContain(`resume-${APPLICATION_ID}.pdf`);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toContain("%PDF-");
  });

  it("multipart application rejects invalid resume formats, oversized files and missing fields", async () => {
    const url = `http://127.0.0.1:${server.address().port}/api/careers/applications`;

    const badFormat = new FormData();
    badFormat.append("fullName", "Rahul Sharma");
    badFormat.append("email", "rahul@example.com");
    badFormat.append("phone", "9876543210");
    badFormat.append("resume", new Blob(["hello"], { type: "application/octet-stream" }), "resume.exe");
    const badFormatResponse = await fetch(url, { method: "POST", body: badFormat });
    expect(badFormatResponse.status).toBe(400);

    const bigFile = new FormData();
    bigFile.append("fullName", "Rahul Sharma");
    bigFile.append("email", "rahul@example.com");
    bigFile.append("phone", "9876543210");
    bigFile.append(
      "resume",
      new Blob([Buffer.concat([pdfFile().buffer, Buffer.alloc(3 * 1024 * 1024)])], { type: "application/pdf" }),
      "resume.pdf"
    );
    const bigResponse = await fetch(url, { method: "POST", body: bigFile });
    const bigBody = await bigResponse.json();
    expect(bigResponse.status).toBe(400);
    expect(bigBody.message).toMatch(/3 MB/);

    const missingFields = new FormData();
    missingFields.append("fullName", "Rahul Sharma");
    missingFields.append("resume", new Blob([pdfFile().buffer], { type: "application/pdf" }), "resume.pdf");
    const missingResponse = await fetch(url, { method: "POST", body: missingFields });
    expect(missingResponse.status).toBe(400);
  });

  it("candidate can submit a valid application over multipart HTTP", async () => {
    jest.spyOn(CareerJob, "findById").mockReturnValue({ lean: jest.fn().mockResolvedValue(jobDoc()) });
    jest.spyOn(CareerApplication, "exists").mockResolvedValue(null);
    jest
      .spyOn(CareerApplication, "create")
      .mockImplementation(async (payload) => ({ ...payload, _id: APPLICATION_ID }));

    const form = new FormData();
    form.append("jobId", JOB_ID);
    form.append("jobTitle", "Spoofed Title");
    form.append("fullName", "Rahul Sharma");
    form.append("email", "rahul@example.com");
    form.append("phone", "9876543210");
    form.append("gender", "Prefer not to say");
    form.append("experience", "2 years");
    form.append("about", "Interested in this role.");
    form.append("resume", new Blob([pdfFile().buffer], { type: "application/pdf" }), "resume.pdf");

    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/careers/applications`, {
      method: "POST",
      body: form,
    });
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data.id).toBe(APPLICATION_ID);
    expect(body.data.jobTitle).toBe("Loan Officer");
    expect(body.data).not.toHaveProperty("internalNotes");
  });
});

const router = require("express").Router();

const adminAuth = require("../../middleware/adminAuth.middleware");
const { requirePermission } = require("../admin/adminLoanAccess");
const careerJobController = require("./careerJob.controller");
const careerApplicationController = require("./careerApplication.controller");
const {
  createJobValidator,
  updateJobValidator,
  updateJobStatusValidator,
  updateApplicationStatusValidator,
  addApplicationNoteValidator,
} = require("./career.validator");

/*
==========================================
Admin Careers API — mounted at /api/admin/careers

Saare routes adminAuth + `careers.manage` permission ke peeche hain:
  - SuperAdmin: hamesha allowed (existing rule)
  - SubAdmin  : sirf tab jab super admin ne `careers.manage` di ho
  - Admin     : 403 (permission system ke hisaab se)

  POST   /jobs
  GET    /jobs
  GET    /jobs/:id
  PATCH  /jobs/:id
  PATCH  /jobs/:id/status
  DELETE /jobs/:id
  GET    /applications
  GET    /applications/:id
  PATCH  /applications/:id/status
  DELETE /applications/:id
  POST   /applications/:id/notes
  GET    /applications/:id/resume

Jobs can be deleted permanently. Applications are not deleted.
==========================================
*/

router.use(adminAuth, requirePermission("careers.manage"));

/* ------------------------------- Jobs ------------------------------- */
router.post("/jobs", createJobValidator, careerJobController.createJob);
router.get("/jobs", careerJobController.listAdminJobs);
router.get("/jobs/:id", careerJobController.getAdminJob);
router.patch("/jobs/:id", updateJobValidator, careerJobController.updateJob);
router.patch("/jobs/:id/status", updateJobStatusValidator, careerJobController.updateJobStatus);
router.delete("/jobs/:id", careerJobController.deleteJob);

/* ---------------------------- Applications --------------------------- */
router.get("/applications", careerApplicationController.listApplications);
router.get("/applications/summary", careerApplicationController.getApplicationsSummary);
router.get("/applications/:id", careerApplicationController.getApplication);
router.patch(
  "/applications/:id/status",
  updateApplicationStatusValidator,
  careerApplicationController.updateApplicationStatus
);
router.post(
  "/applications/:id/notes",
  addApplicationNoteValidator,
  careerApplicationController.addApplicationNote
);
router.get("/applications/:id/resume", careerApplicationController.downloadResume);
router.delete("/applications/:id", careerApplicationController.deleteApplication);

module.exports = router;

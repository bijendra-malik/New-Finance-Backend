const router = require("express").Router();

const careerJobController = require("./careerJob.controller");
const careerApplicationController = require("./careerApplication.controller");
const { singleResumeUpload } = require("./careerUpload.middleware");
const { createApplicationValidator } = require("./career.validator");
const {
  careerLimiter,
  careerApplicationLimiter,
} = require("../../middleware/rateLimit.middleware");

/*
==========================================
Public Careers API — mounted at /api/careers

  GET  /jobs              published jobs list (search/filter/pagination)
  GET  /jobs/:slug        published job detail (clean public fields)
  POST /applications      candidate application (multipart/form-data, no auth)

Koi admin auth nahi — website se directly call hota hai. Isliye rate limited.
Admin panel /api/admin/careers se manage karta hai.
==========================================
*/

router.get("/jobs", careerLimiter, careerJobController.listPublicJobs);
router.get("/jobs/:slug", careerLimiter, careerJobController.getPublicJobBySlug);

router.post(
  "/applications",
  careerApplicationLimiter,
  singleResumeUpload,
  createApplicationValidator,
  careerApplicationController.createApplication
);

module.exports = router;

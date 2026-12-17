const careerJobService = require("./careerJob.service");

/*
==========================================
CareerJob controllers (thin — logic service me)

Public: GET /api/careers/jobs, GET /api/careers/jobs/:slug
Admin : /api/admin/careers/jobs
==========================================
*/

/* Create job — POST /api/admin/careers/jobs */
exports.createJob = async (req, res, next) => {
  try {
    const job = await careerJobService.createJob(req.body, req.admin);
    res.status(201).json({
      success: true,
      message: "Job created successfully",
      data: job,
    });
  } catch (error) {
    next(error);
  }
};

/* Admin list — GET /api/admin/careers/jobs */
exports.listAdminJobs = async (req, res, next) => {
  try {
    const result = await careerJobService.listAdminJobs(req.query);
    res.json({
      success: true,
      message: "Jobs fetched successfully",
      data: result.data,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
};

/* Admin detail — GET /api/admin/careers/jobs/:id */
exports.getAdminJob = async (req, res, next) => {
  try {
    const job = await careerJobService.getAdminJob(req.params.id);
    res.json({
      success: true,
      message: "Job fetched successfully",
      data: job,
    });
  } catch (error) {
    next(error);
  }
};

/* Update job details — PATCH /api/admin/careers/jobs/:id */
exports.updateJob = async (req, res, next) => {
  try {
    const job = await careerJobService.updateJob(req.params.id, req.body, req.admin);
    res.json({
      success: true,
      message: "Job updated successfully",
      data: job,
    });
  } catch (error) {
    next(error);
  }
};

/* Update job status — PATCH /api/admin/careers/jobs/:id/status */
exports.updateJobStatus = async (req, res, next) => {
  try {
    const job = await careerJobService.updateJobStatus(
      req.params.id,
      req.body?.status,
      req.admin
    );
    res.json({
      success: true,
      message: "Job status updated successfully",
      data: job,
    });
  } catch (error) {
    next(error);
  }
};

/* Delete job — DELETE /api/admin/careers/jobs/:id */
exports.deleteJob = async (req, res, next) => {
  try {
    const result = await careerJobService.deleteJob(req.params.id);
    res.json({
      success: true,
      message: "Job deleted successfully",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

/* Public list — GET /api/careers/jobs (published only) */
exports.listPublicJobs = async (req, res, next) => {
  try {
    const result = await careerJobService.listPublicJobs(req.query);
    res.json({
      success: true,
      message: "Jobs fetched successfully",
      data: result.data,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
};

/* Public detail — GET /api/careers/jobs/:slug (published only) */
exports.getPublicJobBySlug = async (req, res, next) => {
  try {
    const job = await careerJobService.getPublicJobBySlug(req.params.slug);
    res.json({
      success: true,
      message: "Job fetched successfully",
      data: job,
    });
  } catch (error) {
    next(error);
  }
};

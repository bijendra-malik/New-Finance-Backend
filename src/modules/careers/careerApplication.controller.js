const fs = require("fs");
const careerApplicationService = require("./careerApplication.service");

/*
==========================================
CareerApplication controllers (thin — logic service me)

Public: POST /api/careers/applications (multipart/form-data)
Admin : /api/admin/careers/applications
==========================================
*/

/* Public submit — POST /api/careers/applications */
exports.createApplication = async (req, res, next) => {
  try {
    const data = await careerApplicationService.createApplication(
      req.body || {},
      req.file,
      { ip: req.ip }
    );

    res.status(201).json({
      success: true,
      message: "Application submitted successfully",
      data,
    });
  } catch (error) {
    next(error);
  }
};

/* Admin list — GET /api/admin/careers/applications */
exports.listApplications = async (req, res, next) => {
  try {
    const result = await careerApplicationService.listApplications(req.query);
    res.json({
      success: true,
      message: "Applications fetched successfully",
      data: result.data,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
};

/* Admin summary — GET /api/admin/careers/applications/summary */
exports.getApplicationsSummary = async (req, res, next) => {
  try {
    const summary = await careerApplicationService.getApplicationsSummary();
    res.json({
      success: true,
      message: "Application summary fetched successfully",
      data: summary,
    });
  } catch (error) {
    next(error);
  }
};

/* Admin detail — GET /api/admin/careers/applications/:id */
exports.getApplication = async (req, res, next) => {
  try {
    const application = await careerApplicationService.getApplication(req.params.id);
    res.json({
      success: true,
      message: "Application fetched successfully",
      data: application,
    });
  } catch (error) {
    next(error);
  }
};

/* Admin status update — PATCH /api/admin/careers/applications/:id/status */
exports.updateApplicationStatus = async (req, res, next) => {
  try {
    const application = await careerApplicationService.updateApplicationStatus(
      req.params.id,
      req.body?.status,
      req.admin,
      {
        interviewDate: req.body?.interviewDate,
        interviewTime: req.body?.interviewTime,
      }
    );
    res.json({
      success: true,
      message: "Application status updated successfully",
      data: application,
    });
  } catch (error) {
    next(error);
  }
};

/* Admin internal note — POST /api/admin/careers/applications/:id/notes */
exports.addApplicationNote = async (req, res, next) => {
  try {
    const application = await careerApplicationService.addApplicationNote(
      req.params.id,
      req.body,
      req.admin
    );
    res.status(201).json({
      success: true,
      message: "Note added successfully",
      data: application,
    });
  } catch (error) {
    next(error);
  }
};

/* Admin delete application — DELETE /api/admin/careers/applications/:id */
exports.deleteApplication = async (req, res, next) => {
  try {
    const result = await careerApplicationService.deleteApplication(req.params.id);
    res.json({
      success: true,
      message: "Application deleted successfully",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

/* Admin resume download — GET /api/admin/careers/applications/:id/resume */
exports.downloadResume = async (req, res, next) => {
  try {
    const file = await careerApplicationService.getApplicationResume(req.params.id);

    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");

    const stream = fs.createReadStream(file.filePath);
    stream.on("error", (error) => {
      if (!res.headersSent) {
        const notFoundError = new Error(
          error.code === "ENOENT" ? "Resume file not found" : "Could not read resume file"
        );
        notFoundError.statusCode = error.code === "ENOENT" ? 404 : 500;
        next(notFoundError);
      } else {
        res.destroy();
      }
    });

    stream.pipe(res);
  } catch (error) {
    next(error);
  }
};

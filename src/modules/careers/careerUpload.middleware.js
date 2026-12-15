const multer = require("multer");
const { MAX_RESUME_BYTES } = require("./careerResumeStorage");

/*
==========================================
Resume upload middleware (multipart/form-data)

Memory storage keeps the file in memory so the real signature is checked
before anything is written to disk (careerResumeStorage.saveResumeFile).
Field name: `resume` (single file). Max size: 3 MB.
==========================================
*/

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_RESUME_BYTES,
    files: 1,
  },
});

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: "Resume file is too large. Maximum size is 3 MB.",
  LIMIT_FILE_COUNT: "Upload a single resume file in the 'resume' field.",
  LIMIT_UNEXPECTED_FILE: "Upload a single resume file in the 'resume' field.",
};

const singleResumeUpload = (req, res, next) => {
  upload.single("resume")(req, res, (error) => {
    if (!error) return next();

    if (error instanceof multer.MulterError) {
      error.statusCode = 400;
      error.message = MULTER_MESSAGES[error.code] || "Invalid resume upload.";
    }

    return next(error);
  });
};

module.exports = { singleResumeUpload };

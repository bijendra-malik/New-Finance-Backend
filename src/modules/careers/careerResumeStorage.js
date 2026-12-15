const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const logger = require("../../utils/logger");

/*
==========================================
Private resume storage.

No upload/storage provider exists in this project, so resumes are kept on
private local disk. `src/app.js` does not serve the storage folder statically,
so files are not reachable through a public URL.

Configuration:
  CAREERS_RESUME_DIR  optional; default: <project>/storage/careers/resumes

Production:
  - Mount this folder on a persistent disk / volume, or
  - replace the helpers below with a private S3 bucket (encryption on,
    public access blocked).

Security rules:
  - The original filename is never used in the path.
  - Storage key is server generated: <uuid>.<pdf|doc|docx>.
  - File signature (magic bytes) must match the extension.
  - Max size 3 MB.
==========================================
*/

const MAX_RESUME_BYTES = 3 * 1024 * 1024;

const ALLOWED_EXTENSIONS = {
  ".pdf": "pdf",
  ".doc": "doc",
  ".docx": "docx",
};

const MIME_TYPES = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

const PDF_MAGIC = Buffer.from("%PDF-", "latin1");
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const DOCX_MARKER = Buffer.from("word/document.xml", "latin1");

const STORAGE_KEY_REGEX = /^[0-9a-f-]{36}\.(pdf|doc|docx)$/;

const badRequest = (message) => {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
};

const getStorageDir = () =>
  process.env.CAREERS_RESUME_DIR
    ? path.resolve(process.env.CAREERS_RESUME_DIR)
    : path.resolve(process.cwd(), "storage", "careers", "resumes");

/** Detects the type from the actual bytes — client MIME type is not trusted. */
const detectResumeType = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;

  if (buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) return "pdf";
  if (buffer.subarray(0, OLE_MAGIC.length).equals(OLE_MAGIC)) return "doc";

  if (buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) {
    /* DOCX is a zip that contains word/document.xml. */
    return buffer.includes(DOCX_MARKER) ? "docx" : null;
  }

  return null;
};

const sanitizeOriginalName = (value) =>
  path
    .basename(String(value || "").replace(/\\/g, "/"))
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 200);

/** Checks extension, size and real signature. Throws 400 on failure. */
const validateResumeFile = (file) => {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw badRequest("Resume file is required");
  }

  const size = Number(file.size) || file.buffer.length;
  if (size > MAX_RESUME_BYTES) {
    throw badRequest("Resume file is too large. Maximum size is 3 MB.");
  }

  const originalName = sanitizeOriginalName(file.originalname);
  const allowedType = ALLOWED_EXTENSIONS[path.extname(originalName).toLowerCase()];
  if (!allowedType) {
    throw badRequest("Resume must be a PDF, DOC or DOCX file.");
  }

  const detectedType = detectResumeType(file.buffer);
  if (!detectedType) {
    throw badRequest("Resume file is not a valid PDF, DOC or DOCX document.");
  }

  if (detectedType !== allowedType) {
    throw badRequest("Resume file content does not match its extension.");
  }

  return {
    originalName,
    extension: detectedType,
    mimeType: MIME_TYPES[detectedType],
    size,
  };
};

/** Validates and privately saves the file. Returns DB-ready metadata. */
const saveResumeFile = async (file) => {
  const meta = validateResumeFile(file);
  const dir = getStorageDir();
  await fs.promises.mkdir(dir, { recursive: true });

  const storageKey = `${crypto.randomUUID()}.${meta.extension}`;

  try {
    await fs.promises.writeFile(path.join(dir, storageKey), file.buffer, {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    const wrapped = new Error("Could not store resume file");
    wrapped.statusCode = 500;
    throw wrapped;
  }

  return {
    storageKey,
    originalName: meta.originalName,
    extension: meta.extension,
    mimeType: meta.mimeType,
    size: meta.size,
    uploadedAt: new Date(),
  };
};

/** Resolves a storage key to a safe absolute path, or null for an invalid key. */
const resolveResumePath = (storageKey) => {
  const key = String(storageKey || "");
  if (!STORAGE_KEY_REGEX.test(key)) return null;
  return path.join(getStorageDir(), key);
};

/** Removes a saved file after a failed DB save (best effort). */
const removeResumeFile = async (storageKey) => {
  const targetPath = resolveResumePath(storageKey);
  if (!targetPath) return;
  try {
    await fs.promises.unlink(targetPath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      logger.warn(`Resume cleanup failed: ${error.message}`);
    }
  }
};

module.exports = {
  MAX_RESUME_BYTES,
  getStorageDir,
  validateResumeFile,
  saveResumeFile,
  removeResumeFile,
  resolveResumePath,
};

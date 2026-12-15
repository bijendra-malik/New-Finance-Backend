const mongoose = require("mongoose");

/*
==========================================
Shared helpers for the Careers module.
==========================================
*/

const MAX_PAGE_SIZE = 100;

const httpError = (statusCode, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const badRequest = (message) => httpError(400, message);

const text = (value) => {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isValidObjectId = (value) =>
  mongoose.Types.ObjectId.isValid(String(value || ""));

const toPlain = (doc) =>
  typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };

const caseInsensitiveExact = (value) => new RegExp(`^${escapeRegex(value)}$`, "i");

const buildPagination = (query = {}, defaultLimit = 20) => ({
  page: Math.max(1, Number(query.page) || 1),
  limit: Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.limit) || defaultLimit)),
});

const paginationMeta = (total, page, limit) => ({
  total,
  page,
  limit,
  totalPages: Math.max(1, Math.ceil(total / limit)),
});

module.exports = {
  httpError,
  badRequest,
  text,
  escapeRegex,
  isValidObjectId,
  toPlain,
  caseInsensitiveExact,
  buildPagination,
  paginationMeta,
};

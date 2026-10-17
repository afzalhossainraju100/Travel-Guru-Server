const { ObjectId } = require("mongodb");

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const badRequest = (message, details) => new HttpError(400, message, details);
const unauthorized = (message = "Authentication required") =>
  new HttpError(401, message);
const forbidden = (message = "You do not have permission to do this") =>
  new HttpError(403, message);
const notFound = (message = "Resource not found") => new HttpError(404, message);
const conflict = (message) => new HttpError(409, message);

function toObjectId(id, label = "id") {
  if (id instanceof ObjectId) return id;
  if (typeof id !== "string" || !ObjectId.isValid(id)) {
    throw badRequest(`Invalid ${label}`);
  }
  return new ObjectId(id);
}

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const paginate = ({ page = 1, limit = 12 } = {}) => {
  const safeLimit = Math.min(Math.max(Number(limit) || 12, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);
  return { page: safePage, limit: safeLimit, skip: (safePage - 1) * safeLimit };
};

module.exports = {
  HttpError,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  toObjectId,
  escapeRegex,
  paginate,
};

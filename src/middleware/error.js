const env = require("../config/env");
const { HttpError } = require("../utils/http");

function notFoundHandler(req, res) {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.path}` });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // Malformed JSON body
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Malformed JSON body" });
  }
  if (err.type === "entity.too.large") {
    return res.status(413).json({ message: "Request body is too large" });
  }
  if (err.code === 11000) {
    return res.status(409).json({ message: "This record already exists" });
  }

  const status = err.status && err.status < 600 ? err.status : 500;
  if (status === 500) console.error(err); // unexpected errors only

  // HttpErrors carry messages written for users (e.g. 503 "payment not configured");
  // anything else that reaches here is unexpected and may leak internals.
  const expose = err instanceof HttpError || status < 500 || !env.isProduction;

  res.status(status).json({
    message: expose ? err.message : "Something went wrong. Please try again.",
    ...(err.details ? { details: err.details } : {}),
  });
}

module.exports = { notFoundHandler, errorHandler };

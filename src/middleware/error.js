const env = require("../config/env");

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

  res.status(status).json({
    message:
      status >= 500 && env.isProduction
        ? "Something went wrong. Please try again."
        : err.message,
    ...(err.details ? { details: err.details } : {}),
  });
}

module.exports = { notFoundHandler, errorHandler };

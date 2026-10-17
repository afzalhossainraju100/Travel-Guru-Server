const rateLimit = require("express-rate-limit");
const env = require("../config/env");

/**
 * Removes keys that MongoDB would interpret as operators ($gt, $where…)
 * or as nested paths (a.b) from request bodies — blocks NoSQL injection.
 */
function stripMongoOperators(value) {
  if (Array.isArray(value)) return value.map(stripMongoOperators);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !key.startsWith("$") && !key.includes("."))
        .map(([key, nested]) => [key, stripMongoOperators(nested)]),
    );
  }
  return value;
}

function sanitizeBody(req, res, next) {
  if (req.body && typeof req.body === "object") {
    req.body = stripMongoOperators(req.body);
  }
  next();
}

const limiter = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit: env.isTest ? 10_000 : limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message },
  });

const rateLimits = {
  global: limiter(15 * 60 * 1000, 600, "Too many requests. Please slow down."),
  auth: limiter(60 * 1000, 20, "Too many sign-in attempts. Try again shortly."),
  adminRequest: limiter(
    60 * 60 * 1000,
    5,
    "Too many admin requests. Try again in an hour.",
  ),
  ai: limiter(60 * 1000, 15, "The assistant is busy. Try again in a minute."),
  payments: limiter(60 * 1000, 20, "Too many payment attempts."),
};

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function corsOrigin(origin, callback) {
  // Same-origin / server-to-server requests have no Origin header.
  if (!origin) return callback(null, true);
  const allowed =
    env.frontendOrigins.includes(origin.replace(/\/$/, "")) ||
    (!env.isProduction && LOCAL_ORIGIN.test(origin));
  callback(null, allowed);
}

module.exports = { sanitizeBody, rateLimits, corsOrigin, stripMongoOperators };

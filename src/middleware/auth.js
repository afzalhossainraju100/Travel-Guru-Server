const { verifyFirebaseIdToken } = require("../config/firebaseAdmin");
const {
  ensureUserFromToken,
  findUserByUid,
  ROLES,
} = require("../models/user.model");
const { unauthorized, forbidden } = require("../utils/http");

// Swappable so tests can run without contacting Firebase.
let tokenVerifier = verifyFirebaseIdToken;
const setTokenVerifier = (fn) => {
  tokenVerifier = fn;
};

function readBearerToken(req) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  return scheme === "Bearer" && token ? token : null;
}

async function decodeToken(req) {
  const token = readBearerToken(req);
  if (!token) return null;
  try {
    return await tokenVerifier(token);
  } catch {
    throw unauthorized("Your session has expired. Please sign in again.");
  }
}

/** Requires a valid token but does not load the profile (used by /auth/sync). */
async function requireToken(req, res, next) {
  const decoded = await decodeToken(req);
  if (!decoded) throw unauthorized();
  req.auth = decoded;
  next();
}

/** Requires a valid Firebase ID token; attaches req.auth and req.user. */
async function verifyToken(req, res, next) {
  const decoded = await decodeToken(req);
  if (!decoded) throw unauthorized();

  req.auth = decoded;
  req.user =
    (await findUserByUid(decoded.uid)) || (await ensureUserFromToken(decoded));
  next();
}

/** Attaches req.user when a valid token is present, but never rejects. */
async function optionalAuth(req, res, next) {
  try {
    const decoded = await decodeToken(req);
    if (decoded) {
      req.auth = decoded;
      req.user = await findUserByUid(decoded.uid);
    }
  } catch {
    // Invalid tokens on public endpoints are treated as anonymous.
  }
  next();
}

const requireRole =
  (...roles) =>
  (req, res, next) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) throw forbidden();
    next();
  };

const requireAdmin = requireRole(ROLES.ADMIN);

module.exports = {
  requireToken,
  verifyToken,
  optionalAuth,
  requireRole,
  requireAdmin,
  setTokenVerifier,
};

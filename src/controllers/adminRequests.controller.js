const crypto = require("crypto");
const env = require("../config/env");
const { collections } = require("../models/collections");
const { ROLES } = require("../models/user.model");
const {
  HttpError,
  badRequest,
  conflict,
  forbidden,
  notFound,
  toObjectId,
} = require("../utils/http");
const { notify, notifyAdmins } = require("../services/notification.service");

const STATUS = { PENDING: "pending", APPROVED: "approved", REJECTED: "rejected" };

// Hash both sides so the comparison is constant-time regardless of length.
function codeMatches(input) {
  const digest = (value) => crypto.createHash("sha256").update(String(value)).digest();
  return crypto.timingSafeEqual(digest(input), digest(env.adminRequestCode));
}

// POST /api/admin-requests — traveler asks to become an admin
async function createAdminRequest(req, res) {
  if (!env.adminRequestCode) {
    throw new HttpError(503, "Admin requests are disabled on this server.");
  }
  if (req.user.role === ROLES.ADMIN) throw badRequest("You are already an admin.");
  if (!codeMatches(req.body.code)) throw forbidden("The security code is not correct.");

  const { adminRequests } = await collections();
  const pending = await adminRequests.countDocuments(
    { userId: req.user._id, status: STATUS.PENDING },
    { limit: 1 },
  );
  if (pending) throw conflict("You already have a pending request. Please wait for review.");

  const doc = {
    userId: req.user._id,
    email: req.user.email,
    name: req.user.name || "",
    profileImage: req.user.profileImage || "",
    reason: req.body.reason,
    status: STATUS.PENDING,
    createdAt: new Date(),
  };
  const { insertedId } = await adminRequests.insertOne(doc);

  await notifyAdmins({
    title: "New admin access request",
    message: `${doc.name || doc.email} wants admin access: "${doc.reason.slice(0, 120)}"`,
    link: "/dashboard/admin/admin-requests",
    type: "warning",
  });
  res.status(201).json({ request: { ...doc, _id: insertedId } });
}

// GET /api/admin-requests/mine
async function myAdminRequests(req, res) {
  const { adminRequests } = await collections();
  const items = await adminRequests
    .find({ userId: req.user._id })
    .sort({ createdAt: -1 })
    .limit(10)
    .toArray();
  res.json({ items });
}

// GET /api/admin/admin-requests
async function listAdminRequests(req, res) {
  const { adminRequests } = await collections();
  const { status } = req.validatedQuery;
  const items = await adminRequests
    .find(status ? { status } : {})
    .sort({ status: -1, createdAt: -1 })
    .limit(200)
    .toArray();
  res.json({ items });
}

async function review(req, res, decision) {
  const { adminRequests, users } = await collections();
  const request = await adminRequests.findOneAndUpdate(
    { _id: toObjectId(req.params.id), status: STATUS.PENDING },
    {
      $set: {
        status: decision,
        reviewNote: req.body.note || "",
        reviewedAt: new Date(),
        reviewedBy: { userId: req.user._id, name: req.user.name || req.user.email },
      },
    },
    { returnDocument: "after" },
  );
  if (!request) throw notFound("Pending request not found (it may already be reviewed).");

  if (decision === STATUS.APPROVED) {
    await users.updateOne(
      { _id: request.userId },
      { $set: { role: ROLES.ADMIN, updatedAt: new Date() } },
    );
  }

  await notify(request.userId, {
    title:
      decision === STATUS.APPROVED ? "Admin access approved" : "Admin access request declined",
    message:
      decision === STATUS.APPROVED
        ? "You are now an admin. Open the dashboard to start managing JR Tour & Travels."
        : `Your request was declined.${req.body.note ? ` Note: ${req.body.note}` : ""}`,
    link: "/dashboard",
    type: decision === STATUS.APPROVED ? "success" : "error",
  });

  res.json({ request });
}

const approveAdminRequest = (req, res) => review(req, res, STATUS.APPROVED);
const rejectAdminRequest = (req, res) => review(req, res, STATUS.REJECTED);

module.exports = {
  createAdminRequest,
  myAdminRequests,
  listAdminRequests,
  approveAdminRequest,
  rejectAdminRequest,
};

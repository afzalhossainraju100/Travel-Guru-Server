const { collections } = require("../models/collections");
const {
  ROLES,
  PRIVATE_FIELDS,
  toPublicUser,
  ensureUserFromToken,
  isSuperAdminEmail,
} = require("../models/user.model");
const {
  badRequest,
  forbidden,
  notFound,
  toObjectId,
  escapeRegex,
  paginate,
} = require("../utils/http");
const { notify } = require("../services/notification.service");

// POST /api/auth/sync — call after every sign-in / sign-up.
async function syncProfile(req, res) {
  const user = await ensureUserFromToken(req.auth, req.body);
  res.json({ user: toPublicUser(user) });
}

// GET /api/users/me
async function getMe(req, res) {
  res.json({ user: toPublicUser(req.user) });
}

// PATCH /api/users/me
async function updateMe(req, res) {
  const { users } = await collections();
  const updated = await users.findOneAndUpdate(
    { _id: req.user._id },
    { $set: { ...req.body, updatedAt: new Date() } },
    { returnDocument: "after", projection: PRIVATE_FIELDS },
  );
  res.json({ user: toPublicUser(updated) });
}

// GET /api/admin/users
async function listUsers(req, res) {
  const { users } = await collections();
  const { search, role } = req.validatedQuery;
  const { page, limit, skip } = paginate(req.validatedQuery);

  const filter = {};
  if (role === ROLES.ADMIN) filter.role = ROLES.ADMIN;
  if (role === ROLES.USER) filter.role = { $ne: ROLES.ADMIN };
  if (search) {
    const pattern = { $regex: escapeRegex(search), $options: "i" };
    filter.$or = [{ name: pattern }, { email: pattern }, { phoneNumber: pattern }];
  }

  const [items, total] = await Promise.all([
    users
      .find(filter, { projection: PRIVATE_FIELDS })
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .toArray(),
    users.countDocuments(filter),
  ]);

  res.json({
    items: items.map(toPublicUser),
    total,
    page,
    pages: Math.ceil(total / limit) || 1,
  });
}

// PATCH /api/admin/users/:id/role
async function changeRole(req, res) {
  const { users } = await collections();
  const target = await users.findOne(
    { _id: toObjectId(req.params.id) },
    { projection: PRIVATE_FIELDS },
  );
  if (!target) throw notFound("User not found");

  const { role } = req.body;
  if (String(target._id) === String(req.user._id)) {
    throw badRequest("You cannot change your own role.");
  }
  if (role === ROLES.USER && isSuperAdminEmail(target.email)) {
    throw forbidden("Super admins are configured on the server and cannot be demoted.");
  }
  if (role === ROLES.USER && target.role === ROLES.ADMIN) {
    const adminCount = await users.countDocuments({ role: ROLES.ADMIN });
    if (adminCount <= 1) throw badRequest("At least one admin must remain.");
  }

  const updated = await users.findOneAndUpdate(
    { _id: target._id },
    { $set: { role, updatedAt: new Date() } },
    { returnDocument: "after", projection: PRIVATE_FIELDS },
  );

  if (target.role !== role) {
    await notify(target._id, {
      title: role === ROLES.ADMIN ? "You are now an admin" : "Admin access removed",
      message:
        role === ROLES.ADMIN
          ? "You can now manage packages, bookings and users from the dashboard."
          : "Your account was changed to a traveler account.",
      link: "/dashboard",
      type: role === ROLES.ADMIN ? "success" : "warning",
    });
  }

  res.json({ user: toPublicUser(updated) });
}

module.exports = { syncProfile, getMe, updateMe, listUsers, changeRole };

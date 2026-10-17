const env = require("../config/env");
const { collections } = require("./collections");
const { escapeRegex } = require("../utils/http");

const ROLES = Object.freeze({ USER: "user", ADMIN: "admin" });

// Never send these to any client.
const PRIVATE_FIELDS = { password: 0 };

const isSuperAdminEmail = (email) =>
  Boolean(email) && env.superAdminEmails.includes(String(email).toLowerCase());

function toPublicUser(user) {
  if (!user) return null;
  // eslint-disable-next-line no-unused-vars
  const { password, ...rest } = user;
  return {
    ...rest,
    role: rest.role === ROLES.ADMIN ? ROLES.ADMIN : ROLES.USER,
    name: rest.name || "",
    phoneNumber: rest.phoneNumber || "",
    address: rest.address || "",
    profileImage: rest.profileImage || "",
    travelStyle: rest.travelStyle || "",
    preferences: Array.isArray(rest.preferences) ? rest.preferences : [],
    isSuperAdmin: isSuperAdminEmail(rest.email),
  };
}

/**
 * Finds (or creates) the profile for a verified Firebase token.
 * Links legacy profiles (created before uid was stored) by email,
 * and removes any legacy plaintext password field.
 */
async function ensureUserFromToken(decoded, extras = {}) {
  const { users } = await collections();
  const email = String(decoded.email || "").toLowerCase();
  const emailVerified = Boolean(decoded.email_verified);
  const now = new Date();
  // Anyone can sign up with an unverified address, so privileges that are
  // tied to an email (legacy profile, super-admin list) need a verified one.
  const isBootstrapAdmin = emailVerified && isSuperAdminEmail(email);

  let user = await users.findOne({ uid: decoded.uid });

  if (!user && email && emailVerified) {
    user = await users.findOne({
      email: { $regex: `^${escapeRegex(email)}$`, $options: "i" },
      uid: { $exists: false },
    });
  }

  const tokenName = decoded.name || "";
  const tokenPhoto = decoded.picture || "";
  const provider = decoded.firebase?.sign_in_provider || "password";

  if (!user) {
    const doc = {
      uid: decoded.uid,
      email,
      name: extras.name || tokenName || email.split("@")[0] || "Traveler",
      profileImage: extras.profileImage || tokenPhoto || "",
      phoneNumber: "",
      address: "",
      travelStyle: "",
      preferences: [],
      role: isBootstrapAdmin ? ROLES.ADMIN : ROLES.USER,
      provider,
      emailVerified,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };
    const { insertedId } = await users.insertOne(doc);
    return { ...doc, _id: insertedId };
  }

  const set = {
    uid: decoded.uid,
    email: email || user.email,
    provider,
    emailVerified,
    lastLoginAt: now,
    updatedAt: now,
  };
  if (!user.name && (extras.name || tokenName)) set.name = extras.name || tokenName;
  if (!user.profileImage && (extras.profileImage || tokenPhoto)) {
    set.profileImage = extras.profileImage || tokenPhoto;
  }
  if (isBootstrapAdmin && user.role !== ROLES.ADMIN) set.role = ROLES.ADMIN;

  const updated = await users.findOneAndUpdate(
    { _id: user._id },
    { $set: set, $unset: { password: "" } },
    { returnDocument: "after" },
  );
  return updated;
}

/** Light-weight lookup used by the auth middleware on every request. */
async function findUserByUid(uid) {
  const { users } = await collections();
  return users.findOne({ uid }, { projection: PRIVATE_FIELDS });
}

async function listAdminIds() {
  const { users } = await collections();
  const admins = await users
    .find({ role: ROLES.ADMIN }, { projection: { _id: 1 } })
    .toArray();
  return admins.map((admin) => admin._id);
}

module.exports = {
  ROLES,
  PRIVATE_FIELDS,
  toPublicUser,
  ensureUserFromToken,
  findUserByUid,
  listAdminIds,
  isSuperAdminEmail,
};

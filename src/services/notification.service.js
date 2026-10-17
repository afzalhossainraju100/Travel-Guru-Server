const { ObjectId } = require("mongodb");
const { collections } = require("../models/collections");
const { listAdminIds } = require("../models/user.model");

// Legacy bookings store userId as a string.
const asObjectId = (id) =>
  typeof id === "string" && ObjectId.isValid(id) ? new ObjectId(id) : id;

/**
 * Notifications are best-effort: a failure here must never break the
 * request that triggered it.
 */
async function notify(recipientIds, { title, message, link = "", type = "info" }) {
  const ids = (Array.isArray(recipientIds) ? recipientIds : [recipientIds])
    .filter(Boolean)
    .map(asObjectId);
  if (!ids.length) return;

  try {
    const { notifications } = await collections();
    const now = new Date();
    await notifications.insertMany(
      ids.map((recipientId) => ({
        recipientId,
        title,
        message,
        link,
        type,
        read: false,
        createdAt: now,
      })),
    );
  } catch (error) {
    console.warn("Notification failed:", error.message);
  }
}

async function notifyAdmins(payload, { exclude } = {}) {
  try {
    const adminIds = await listAdminIds();
    await notify(
      adminIds.filter((id) => !exclude || String(id) !== String(exclude)),
      payload,
    );
  } catch (error) {
    console.warn("Admin notification failed:", error.message);
  }
}

module.exports = { notify, notifyAdmins };

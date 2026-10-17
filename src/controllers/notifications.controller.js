const { collections } = require("../models/collections");
const { toObjectId } = require("../utils/http");

// GET /api/notifications
async function listNotifications(req, res) {
  const { notifications } = await collections();
  const filter = { recipientId: req.user._id };
  const [items, unread] = await Promise.all([
    notifications.find(filter).sort({ createdAt: -1 }).limit(30).toArray(),
    notifications.countDocuments({ ...filter, read: false }),
  ]);
  res.json({ items, unread });
}

// PATCH /api/notifications/:id/read
async function markRead(req, res) {
  const { notifications } = await collections();
  await notifications.updateOne(
    { _id: toObjectId(req.params.id), recipientId: req.user._id },
    { $set: { read: true } },
  );
  res.json({ ok: true });
}

// POST /api/notifications/read-all
async function markAllRead(req, res) {
  const { notifications } = await collections();
  await notifications.updateMany(
    { recipientId: req.user._id, read: false },
    { $set: { read: true } },
  );
  res.json({ ok: true });
}

module.exports = { listNotifications, markRead, markAllRead };

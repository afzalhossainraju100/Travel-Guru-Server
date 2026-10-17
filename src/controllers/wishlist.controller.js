const { collections } = require("../models/collections");
const { toPackageDTO } = require("../models/package.model");
const { notFound, toObjectId } = require("../utils/http");

// GET /api/wishlist — saved packages, newest first
async function listWishlist(req, res) {
  const { wishlists, packages } = await collections();
  const saved = await wishlists
    .find({ userId: req.user._id })
    .sort({ createdAt: -1 })
    .toArray();

  const found = await packages
    .find({ _id: { $in: saved.map((s) => s.packageId) }, isActive: { $ne: false } })
    .toArray();
  const byId = new Map(found.map((pkg) => [String(pkg._id), pkg]));

  res.json({
    items: saved
      .filter((s) => byId.has(String(s.packageId)))
      .map((s) => ({ ...toPackageDTO(byId.get(String(s.packageId))), savedAt: s.createdAt })),
  });
}

// GET /api/wishlist/ids — light-weight list for heart icons
async function listWishlistIds(req, res) {
  const { wishlists } = await collections();
  const saved = await wishlists
    .find({ userId: req.user._id }, { projection: { packageId: 1 } })
    .toArray();
  res.json({ ids: saved.map((s) => String(s.packageId)) });
}

// PUT /api/wishlist/:id
async function addToWishlist(req, res) {
  const { wishlists, packages } = await collections();
  const packageId = toObjectId(req.params.id, "package id");
  const exists = await packages.countDocuments({ _id: packageId }, { limit: 1 });
  if (!exists) throw notFound("Package not found");

  await wishlists.updateOne(
    { userId: req.user._id, packageId },
    { $setOnInsert: { createdAt: new Date() } },
    { upsert: true },
  );
  res.json({ saved: true });
}

// DELETE /api/wishlist/:id
async function removeFromWishlist(req, res) {
  const { wishlists } = await collections();
  await wishlists.deleteOne({
    userId: req.user._id,
    packageId: toObjectId(req.params.id, "package id"),
  });
  res.json({ saved: false });
}

module.exports = { listWishlist, listWishlistIds, addToWishlist, removeFromWishlist };

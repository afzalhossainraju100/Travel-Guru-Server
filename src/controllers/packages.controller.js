const { collections } = require("../models/collections");
const { ROLES } = require("../models/user.model");
const { toPackageDTO } = require("../models/package.model");
const { STATUS } = require("../models/booking.model");
const {
  notFound,
  forbidden,
  toObjectId,
  escapeRegex,
  paginate,
} = require("../utils/http");

const SORTS = {
  newest: { createdAt: -1, _id: -1 },
  price_asc: { priceBdt: 1 },
  price_desc: { priceBdt: -1 },
  rating: { "rating.average": -1, "rating.count": -1 },
  duration: { "duration.days": 1 },
};

const isAdmin = (req) => req.user?.role === ROLES.ADMIN;

// GET /api/packages (public)
async function listPackages(req, res) {
  const { packages } = await collections();
  const q = req.validatedQuery;
  const { page, limit, skip } = paginate(q);

  const filter = {};
  if (!(isAdmin(req) && q.includeInactive === "true")) {
    filter.isActive = { $ne: false };
  }
  if (q.category) filter.category = q.category;
  if (q.minPrice !== undefined || q.maxPrice !== undefined) {
    filter.priceBdt = {};
    if (q.minPrice !== undefined) filter.priceBdt.$gte = q.minPrice;
    if (q.maxPrice !== undefined) filter.priceBdt.$lte = q.maxPrice;
  }
  if (q.search) {
    const pattern = { $regex: escapeRegex(q.search), $options: "i" };
    filter.$or = [
      { title: pattern },
      { destinationName: pattern },
      { location: pattern },
      { features: pattern },
    ];
  }

  const [items, total] = await Promise.all([
    packages.find(filter).sort(SORTS[q.sort]).skip(skip).limit(limit).toArray(),
    packages.countDocuments(filter),
  ]);

  res.json({
    items: items.map(toPackageDTO),
    total,
    page,
    pages: Math.ceil(total / limit) || 1,
  });
}

// GET /api/packages/:id (public)
async function getPackage(req, res) {
  const { packages } = await collections();
  const pkg = await packages.findOne({ _id: toObjectId(req.params.id) });
  if (!pkg || (pkg.isActive === false && !isAdmin(req))) {
    throw notFound("Package not found");
  }
  res.json({ package: toPackageDTO(pkg) });
}

// POST /api/packages (admin)
async function createPackage(req, res) {
  const { packages } = await collections();
  const now = new Date();
  const doc = {
    ...req.body,
    rating: { average: 0, count: 0 },
    createdBy: req.user._id,
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await packages.insertOne(doc);
  res.status(201).json({ package: toPackageDTO({ ...doc, _id: insertedId }) });
}

// PATCH /api/packages/:id (admin)
async function updatePackage(req, res) {
  const { packages } = await collections();
  const updated = await packages.findOneAndUpdate(
    { _id: toObjectId(req.params.id) },
    // spotImages is a legacy field superseded by spots[].image
    { $set: { ...req.body, updatedAt: new Date() }, $unset: { spotImages: "" } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound("Package not found");
  res.json({ package: toPackageDTO(updated) });
}

// PATCH /api/packages/:id/visibility (admin) — publish / hide without a full update
async function setVisibility(req, res) {
  const { packages } = await collections();
  const updated = await packages.findOneAndUpdate(
    { _id: toObjectId(req.params.id) },
    { $set: { isActive: req.body.isActive, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound("Package not found");
  res.json({ package: toPackageDTO(updated) });
}

// DELETE /api/packages/:id (admin)
// Packages with bookings are archived instead, so booking history stays intact.
async function deletePackage(req, res) {
  const { packages, bookings } = await collections();
  const _id = toObjectId(req.params.id);
  const hasBookings = await bookings.countDocuments(
    { $or: [{ packageId: _id }, { packageId: String(_id) }] },
    { limit: 1 },
  );

  if (hasBookings) {
    const result = await packages.updateOne(
      { _id },
      { $set: { isActive: false, updatedAt: new Date() } },
    );
    if (!result.matchedCount) throw notFound("Package not found");
    return res.json({
      archived: true,
      message: "This package has bookings, so it was archived (hidden) instead of deleted.",
    });
  }

  const result = await packages.deleteOne({ _id });
  if (!result.deletedCount) throw notFound("Package not found");
  res.json({ deleted: true });
}

// ---------- reviews ----------

async function refreshRating(packageId) {
  const { reviews, packages } = await collections();
  const [stats] = await reviews
    .aggregate([
      { $match: { packageId } },
      { $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } },
    ])
    .toArray();
  await packages.updateOne(
    { _id: packageId },
    {
      $set: {
        rating: {
          average: stats ? Math.round(stats.average * 10) / 10 : 0,
          count: stats?.count || 0,
        },
      },
    },
  );
}

// GET /api/packages/:id/reviews (public)
async function listReviews(req, res) {
  const { reviews } = await collections();
  const items = await reviews
    .find({ packageId: toObjectId(req.params.id) })
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
  res.json({ items });
}

// POST /api/packages/:id/reviews — only travelers who took (or paid for) this tour.
async function upsertReview(req, res) {
  const { reviews, bookings, packages } = await collections();
  const packageId = toObjectId(req.params.id);

  const pkg = await packages.findOne({ _id: packageId }, { projection: { _id: 1 } });
  if (!pkg) throw notFound("Package not found");

  const eligible = await bookings.countDocuments(
    {
      $and: [
        { $or: [{ packageId }, { packageId: String(packageId) }] },
        {
          $or: [
            { userId: req.user._id },
            { userId: String(req.user._id) },
            { userUid: req.user.uid },
          ],
        },
        { status: { $in: [STATUS.CONFIRMED, STATUS.COMPLETED] } },
        // legacy bookings were "confirmed" before payment
        { paymentStatus: "paid" },
      ],
    },
    { limit: 1 },
  );
  if (!eligible) {
    throw forbidden("You can review a package after your booking is confirmed.");
  }

  const now = new Date();
  const review = await reviews.findOneAndUpdate(
    { packageId, userId: req.user._id },
    {
      $set: {
        rating: req.body.rating,
        comment: req.body.comment,
        userName: req.user.name || "Traveler",
        userPhoto: req.user.profileImage || "",
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true, returnDocument: "after" },
  );
  await refreshRating(packageId);
  res.status(201).json({ review });
}

// DELETE /api/packages/:id/reviews/:reviewId — author or admin
async function deleteReview(req, res) {
  const { reviews } = await collections();
  const filter = { _id: toObjectId(req.params.reviewId, "review id") };
  if (!isAdmin(req)) filter.userId = req.user._id;

  const review = await reviews.findOneAndDelete(filter);
  if (!review) throw notFound("Review not found");
  await refreshRating(review.packageId);
  res.json({ deleted: true });
}

module.exports = {
  listPackages,
  getPackage,
  createPackage,
  updatePackage,
  setVisibility,
  deletePackage,
  listReviews,
  upsertReview,
  deleteReview,
};

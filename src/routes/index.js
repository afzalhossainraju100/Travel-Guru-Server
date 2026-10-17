const express = require("express");
const validate = require("../middleware/validate");
const {
  requireToken,
  verifyToken,
  optionalAuth,
  requireAdmin,
} = require("../middleware/auth");
const { rateLimits } = require("../middleware/security");
const v = require("../validators");
const { idParams, z, objectId } = require("../validators/common");

const users = require("../controllers/users.controller");
const packages = require("../controllers/packages.controller");
const bookings = require("../controllers/bookings.controller");
const payments = require("../controllers/payments.controller");
const wishlist = require("../controllers/wishlist.controller");
const notifications = require("../controllers/notifications.controller");
const adminRequests = require("../controllers/adminRequests.controller");
const stats = require("../controllers/stats.controller");
const crudController = require("../controllers/crud.factory");
const { chat } = require("../services/ai.service");

const blogs = crudController("blogs", { label: "Blog", sort: { createdAt: -1, _id: -1 } });
const guides = crudController("guides", {
  label: "Guide",
  sort: { isActive: -1, name: 1 },
  listFilter: (req) => (req.query.active === "true" ? { isActive: { $ne: false } } : {}),
});

const router = express.Router();
const id = validate({ params: idParams });
const admin = [verifyToken, requireAdmin];

router.get("/health", (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

// ---------- auth & profile ----------
router.post("/auth/sync", rateLimits.auth, requireToken, validate({ body: v.syncProfile }), users.syncProfile);
router.get("/users/me", verifyToken, users.getMe);
router.patch("/users/me", verifyToken, validate({ body: v.updateMe }), users.updateMe);

// ---------- packages (public read) ----------
router.get("/packages", optionalAuth, validate({ query: v.listPackagesQuery }), packages.listPackages);
router.get("/packages/:id", optionalAuth, id, packages.getPackage);
router.post("/packages", ...admin, validate({ body: v.packageBody }), packages.createPackage);
router.patch("/packages/:id", ...admin, id, validate({ body: v.packageUpdate }), packages.updatePackage);
router.patch(
  "/packages/:id/visibility",
  ...admin,
  id,
  validate({ body: z.object({ isActive: z.boolean() }) }),
  packages.setVisibility,
);
router.delete("/packages/:id", ...admin, id, packages.deletePackage);

router.get("/packages/:id/reviews", id, packages.listReviews);
router.post("/packages/:id/reviews", verifyToken, id, validate({ body: v.reviewBody }), packages.upsertReview);
router.delete(
  "/packages/:id/reviews/:reviewId",
  verifyToken,
  validate({ params: z.object({ id: objectId, reviewId: objectId }) }),
  packages.deleteReview,
);

// ---------- bookings (traveler) ----------
router.post("/bookings", verifyToken, validate({ body: v.createPackageBooking }), bookings.createPackageBooking);
router.post("/bookings/custom", verifyToken, validate({ body: v.createCustomBooking }), bookings.createCustomBooking);
router.get("/bookings/mine", verifyToken, bookings.listMyBookings);
router.get("/bookings/:id", verifyToken, id, bookings.getBooking);
router.post("/bookings/:id/quote/accept", verifyToken, id, bookings.acceptQuote);
router.post("/bookings/:id/quote/decline", verifyToken, id, validate({ body: v.reason }), bookings.declineQuote);
router.post("/bookings/:id/cancel", verifyToken, id, validate({ body: v.reason }), bookings.cancelBooking);

// ---------- payments ----------
router.post("/payments/create-intent", rateLimits.payments, verifyToken, validate({ body: v.createIntent }), payments.createPaymentIntent);
router.post("/payments/confirm", rateLimits.payments, verifyToken, validate({ body: v.confirmPayment }), payments.confirmPayment);
// (webhook is mounted in app.js because it needs the raw body)

// ---------- wishlist ----------
router.get("/wishlist", verifyToken, wishlist.listWishlist);
router.get("/wishlist/ids", verifyToken, wishlist.listWishlistIds);
router.put("/wishlist/:id", verifyToken, id, wishlist.addToWishlist);
router.delete("/wishlist/:id", verifyToken, id, wishlist.removeFromWishlist);

// ---------- notifications ----------
router.get("/notifications", verifyToken, notifications.listNotifications);
router.post("/notifications/read-all", verifyToken, notifications.markAllRead);
router.patch("/notifications/:id/read", verifyToken, id, notifications.markRead);

// ---------- blogs (public read) ----------
router.get("/blogs", blogs.list);
router.get("/blogs/:id", id, blogs.get);
router.post("/blogs", ...admin, validate({ body: v.blogBody }), blogs.create);
router.patch("/blogs/:id", ...admin, id, validate({ body: v.blogBody }), blogs.update);
router.delete("/blogs/:id", ...admin, id, blogs.remove);

// ---------- admin access requests ----------
router.post("/admin-requests", rateLimits.adminRequest, verifyToken, validate({ body: v.adminRequestBody }), adminRequests.createAdminRequest);
router.get("/admin-requests/mine", verifyToken, adminRequests.myAdminRequests);

// ---------- AI assistant ----------
router.post("/ai/chat", rateLimits.ai, optionalAuth, validate({ body: v.chatBody }), async (req, res) => {
  res.json(await chat(req.body.messages, req.user || null));
});

// ---------- admin ----------
const adminRouter = express.Router();
adminRouter.use(...admin);

adminRouter.get("/stats", stats.getAdminStats);

adminRouter.get("/users", validate({ query: v.listUsersQuery }), users.listUsers);
adminRouter.patch("/users/:id/role", id, validate({ body: v.changeRole }), users.changeRole);

adminRouter.get("/bookings", validate({ query: v.listBookingsQuery }), bookings.listAllBookings);
adminRouter.post("/bookings/:id/quote", id, validate({ body: v.sendQuote }), bookings.sendQuote);
adminRouter.post("/bookings/:id/approve", id, validate({ body: v.note }), bookings.approveBooking);
adminRouter.post("/bookings/:id/reject", id, validate({ body: v.reason }), bookings.rejectBooking);
adminRouter.post("/bookings/:id/assign-guide", id, validate({ body: v.assignGuide }), bookings.assignGuide);
adminRouter.post("/bookings/:id/complete", id, validate({ body: v.note }), bookings.completeBooking);
adminRouter.post("/bookings/:id/offline-payment", id, validate({ body: v.offlinePayment }), bookings.recordOfflinePayment);

adminRouter.get("/guides", guides.list);
adminRouter.post("/guides", validate({ body: v.guideBody }), guides.create);
adminRouter.patch("/guides/:id", id, validate({ body: v.guideBody }), guides.update);
adminRouter.delete("/guides/:id", id, guides.remove);

adminRouter.get("/admin-requests", validate({ query: v.adminRequestsQuery }), adminRequests.listAdminRequests);
adminRouter.post("/admin-requests/:id/approve", id, validate({ body: v.note }), adminRequests.approveAdminRequest);
adminRouter.post("/admin-requests/:id/reject", id, validate({ body: v.note }), adminRequests.rejectAdminRequest);

router.use("/admin", adminRouter);

module.exports = router;

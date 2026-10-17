const { collections } = require("../models/collections");
const { ROLES } = require("../models/user.model");
const { STATUS, PAYMENT_STATUS, BOOKING_TYPES, toBookingDTO } = require("../models/booking.model");

const monthKey = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 7) : null;
};

function lastMonths(count) {
  const keys = [];
  const now = new Date();
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(d.toISOString().slice(0, 7));
  }
  return keys;
}

// GET /api/admin/stats — everything the admin overview needs in one call.
// Bookings are aggregated in memory, which is fine for MVP-scale data.
async function getAdminStats(req, res) {
  const { users, packages, bookings, adminRequests, guides } = await collections();

  const [rawBookings, userDocs, packageCount, inactivePackages, pendingAdminRequests, activeGuides] =
    await Promise.all([
      bookings
        .find(
          {},
          {
            projection: {
              status: 1, type: 1, paymentStatus: 1, totalPrice: 1, createdAt: 1, bookingDate: 1,
              paidAt: 1, packageId: 1, "packageSnapshot.title": 1, packageName: 1, guide: 1,
              code: 1, contact: 1, userName: 1, userEmail: 1, custom: 1, travelers: 1,
              numberOfTravelers: 1,
            },
          },
        )
        .toArray(),
      users.find({}, { projection: { role: 1, createdAt: 1 } }).toArray(),
      packages.countDocuments({ isActive: { $ne: false } }),
      packages.countDocuments({ isActive: false }),
      adminRequests.countDocuments({ status: "pending" }),
      guides.countDocuments({ isActive: { $ne: false } }),
    ]);

  const all = rawBookings.map(toBookingDTO);
  const paid = all.filter((b) => b.paymentStatus === PAYMENT_STATUS.PAID);
  const revenue = paid.reduce((sum, b) => sum + b.totalPrice, 0);
  const countBy = (status) => all.filter((b) => b.status === status).length;

  const statusBreakdown = Object.values(STATUS).map((status) => ({
    status,
    count: countBy(status),
  }));

  const months = lastMonths(12);
  const monthly = months.map((month) => ({
    month,
    bookings: all.filter((b) => monthKey(b.createdAt) === month).length,
    revenue: paid
      .filter((b) => monthKey(b.paidAt || b.createdAt) === month)
      .reduce((sum, b) => sum + b.totalPrice, 0),
    newUsers: userDocs.filter((u) => monthKey(u.createdAt) === month).length,
  }));

  const packageStats = new Map();
  all
    .filter((b) => b.type === BOOKING_TYPES.PACKAGE)
    .forEach((b) => {
      const key = String(b.packageId || b.packageSnapshot?.title);
      const entry = packageStats.get(key) || {
        packageId: b.packageId ? String(b.packageId) : null,
        title: b.packageSnapshot?.title || "Unknown package",
        bookings: 0,
        revenue: 0,
        travelers: 0,
      };
      entry.bookings += 1;
      entry.travelers += b.travelers;
      if (b.paymentStatus === PAYMENT_STATUS.PAID) entry.revenue += b.totalPrice;
      packageStats.set(key, entry);
    });
  const topPackages = [...packageStats.values()]
    .sort((a, b) => b.revenue - a.revenue || b.bookings - a.bookings)
    .slice(0, 6);

  const custom = all.filter((b) => b.type === BOOKING_TYPES.CUSTOM);
  const quotedCustom = custom.filter((b) => b.quote || b.status !== STATUS.QUOTE_REQUESTED);
  const acceptedCustom = custom.filter((b) =>
    [STATUS.PENDING_APPROVAL, STATUS.APPROVED, STATUS.CONFIRMED, STATUS.COMPLETED].includes(b.status),
  );

  const recentBookings = [...all]
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .slice(0, 6)
    .map((b) => ({
      _id: b._id,
      code: b.code,
      type: b.type,
      title:
        b.type === BOOKING_TYPES.CUSTOM
          ? `Custom: ${(b.custom?.destinations || []).join(", ")}`
          : b.packageSnapshot?.title,
      traveler: b.contact?.name || b.userEmail || "",
      status: b.status,
      paymentStatus: b.paymentStatus,
      totalPrice: b.totalPrice,
      createdAt: b.createdAt,
    }));

  const decided = all.filter((b) => ![STATUS.QUOTE_REQUESTED, STATUS.QUOTED, STATUS.PENDING_APPROVAL].includes(b.status));
  const approvedEver = decided.filter((b) => b.status !== STATUS.REJECTED && b.status !== STATUS.DECLINED);

  res.json({
    totals: {
      users: userDocs.length,
      admins: userDocs.filter((u) => u.role === ROLES.ADMIN).length,
      packages: packageCount,
      archivedPackages: inactivePackages,
      guides: activeGuides,
      bookings: all.length,
      paidBookings: paid.length,
      revenue,
      averageOrderValue: paid.length ? Math.round(revenue / paid.length) : 0,
      travelersServed: paid.reduce((sum, b) => sum + b.travelers, 0),
    },
    actionQueue: {
      quoteRequests: countBy(STATUS.QUOTE_REQUESTED),
      pendingApprovals: countBy(STATUS.PENDING_APPROVAL),
      awaitingPayment: countBy(STATUS.APPROVED),
      needsGuide: all.filter((b) => b.status === STATUS.CONFIRMED && !b.guide).length,
      adminRequests: pendingAdminRequests,
    },
    rates: {
      paymentRate: approvedEver.length ? paid.length / approvedEver.length : 0,
      approvalRate: decided.length ? approvedEver.length / decided.length : 0,
      quoteAcceptRate: quotedCustom.length ? acceptedCustom.length / quotedCustom.length : 0,
    },
    mix: {
      package: all.length - custom.length,
      custom: custom.length,
    },
    statusBreakdown,
    monthly,
    topPackages,
    recentBookings,
  });
}

module.exports = { getAdminStats };

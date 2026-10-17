const { collections } = require("../models/collections");
const { ROLES } = require("../models/user.model");
const { toPackageDTO } = require("../models/package.model");
const {
  BOOKING_TYPES,
  STATUS,
  PAYMENT_STATUS,
  newBookingCode,
  timelineEntry,
  toBookingDTO,
} = require("../models/booking.model");
const {
  badRequest,
  conflict,
  notFound,
  toObjectId,
  escapeRegex,
  paginate,
} = require("../utils/http");
const {
  bookingLink,
  ownerFilter,
  findAccessibleBooking,
  transition,
  markPaid,
} = require("../services/booking.service");
const { notify, notifyAdmins } = require("../services/notification.service");

const today = () => new Date().toISOString().slice(0, 10);

function assertNotPast(date, label = "Travel date") {
  if (date < today()) throw badRequest(`${label} cannot be in the past.`);
}

const bookingTitle = (b) =>
  b.type === BOOKING_TYPES.CUSTOM
    ? b.custom?.title || `Custom tour: ${(b.custom?.destinations || []).join(", ")}`
    : b.packageSnapshot?.title || "Tour package";

function baseBooking(user, contact) {
  const now = new Date();
  return {
    code: newBookingCode(),
    userId: user._id,
    userUid: user.uid,
    userEmail: user.email,
    contact: { ...contact, email: user.email },
    paymentStatus: PAYMENT_STATUS.UNPAID,
    createdAt: now,
    updatedAt: now,
  };
}

// POST /api/bookings — book a predefined package (needs admin approval)
async function createPackageBooking(req, res) {
  const { packages, bookings } = await collections();
  const { packageId, travelDate, travelers, contact, specialRequests } = req.body;

  const pkg = toPackageDTO(await packages.findOne({ _id: toObjectId(packageId) }));
  if (!pkg || !pkg.isActive) throw notFound("This package is not available.");
  assertNotPast(travelDate);
  if (pkg.maxGroupSize && travelers > pkg.maxGroupSize) {
    throw badRequest(`This package allows at most ${pkg.maxGroupSize} travelers.`);
  }

  // Price is always computed on the server.
  const doc = {
    ...baseBooking(req.user, contact),
    type: BOOKING_TYPES.PACKAGE,
    packageId: pkg._id,
    packageSnapshot: {
      title: pkg.title,
      destinationName: pkg.destinationName,
      location: pkg.location,
      image: pkg.image || "",
      priceBdt: pkg.priceBdt,
      duration: pkg.duration,
      transport: pkg.transport || null,
      hotel: pkg.hotel || null,
      features: pkg.features,
    },
    travelDate,
    travelers,
    specialRequests,
    totalPrice: pkg.priceBdt * travelers,
    status: STATUS.PENDING_APPROVAL,
    timeline: [timelineEntry(STATUS.PENDING_APPROVAL, req.user, "Booking requested")],
  };

  const { insertedId } = await bookings.insertOne(doc);
  const booking = toBookingDTO({ ...doc, _id: insertedId });

  await notifyAdmins({
    title: "New booking request",
    message: `${req.user.name || req.user.email} requested ${pkg.title} for ${travelers} traveler(s).`,
    link: bookingLink(booking),
  });
  res.status(201).json({ booking });
}

// POST /api/bookings/custom — request a quote for a custom tour
async function createCustomBooking(req, res) {
  const { bookings } = await collections();
  const { contact, custom } = req.body;
  assertNotPast(custom.startDate, "Start date");

  const doc = {
    ...baseBooking(req.user, contact),
    type: BOOKING_TYPES.CUSTOM,
    custom,
    travelDate: custom.startDate,
    travelers: custom.travelers,
    totalPrice: 0,
    status: STATUS.QUOTE_REQUESTED,
    timeline: [timelineEntry(STATUS.QUOTE_REQUESTED, req.user, "Custom tour requested")],
  };

  const { insertedId } = await bookings.insertOne(doc);
  const booking = toBookingDTO({ ...doc, _id: insertedId });

  await notifyAdmins({
    title: "New custom tour request",
    message: `${req.user.name || req.user.email} wants a quote for ${custom.destinations.join(", ")}.`,
    link: bookingLink(booking),
  });
  res.status(201).json({ booking });
}

// GET /api/bookings/mine
async function listMyBookings(req, res) {
  const { bookings } = await collections();
  const items = await bookings
    .find(ownerFilter(req.user))
    .sort({ createdAt: -1, _id: -1 })
    .limit(200)
    .toArray();
  res.json({ items: items.map(toBookingDTO) });
}

// GET /api/bookings/:id — owner or admin
async function getBooking(req, res) {
  const booking = await findAccessibleBooking(req.params.id, req.user);
  res.json({ booking: toBookingDTO(booking) });
}

// POST /api/bookings/:id/quote/accept — traveler accepts admin's quote
async function acceptQuote(req, res) {
  const booking = await findAccessibleBooking(req.params.id, req.user);
  if (booking.quote?.validUntil && booking.quote.validUntil < today()) {
    throw conflict("This quote has expired. Please ask us for an updated quote.");
  }

  const updated = await transition(booking, {
    action: "acceptQuote",
    to: STATUS.PENDING_APPROVAL,
    actor: req.user,
    note: "Quote accepted by traveler",
    // transition() rejects bookings without a quote before this is used
    set: { totalPrice: booking.quote?.totalBdt },
  });

  await notifyAdmins({
    title: "Quote accepted",
    message: `${updated.code}: the traveler accepted your quote. Approve to open payment.`,
    link: bookingLink(updated),
    type: "success",
  });
  res.json({ booking: updated });
}

// POST /api/bookings/:id/quote/decline
async function declineQuote(req, res) {
  const booking = await findAccessibleBooking(req.params.id, req.user);
  const updated = await transition(booking, {
    action: "declineQuote",
    to: STATUS.DECLINED,
    actor: req.user,
    note: req.body.reason || "Quote declined by traveler",
  });

  await notifyAdmins({
    title: "Quote declined",
    message: `${updated.code}: the traveler declined the quote.${req.body.reason ? ` Reason: ${req.body.reason}` : ""}`,
    link: bookingLink(updated),
    type: "warning",
  });
  res.json({ booking: updated });
}

// POST /api/bookings/:id/cancel — traveler (before payment) or admin
async function cancelBooking(req, res) {
  const booking = await findAccessibleBooking(req.params.id, req.user);
  const isAdmin = req.user.role === ROLES.ADMIN;

  if (!isAdmin && booking.paymentStatus === PAYMENT_STATUS.PAID) {
    throw conflict("Paid bookings can only be cancelled by our team. Please contact support.");
  }

  const updated = await transition(booking, {
    action: isAdmin ? "adminCancel" : "travelerCancel",
    to: STATUS.CANCELLED,
    actor: req.user,
    note: req.body.reason || "Booking cancelled",
    set: { cancelReason: req.body.reason || "" },
  });

  const payload = {
    title: "Booking cancelled",
    message: `${updated.code} (${bookingTitle(updated)}) was cancelled.${req.body.reason ? ` Reason: ${req.body.reason}` : ""}`,
    link: bookingLink(updated),
    type: "warning",
  };
  if (isAdmin) await notify(booking.userId, payload);
  else await notifyAdmins(payload);
  res.json({ booking: updated });
}

// ---------- admin ----------

// GET /api/admin/bookings
async function listAllBookings(req, res) {
  const { bookings } = await collections();
  const { status, type, search } = req.validatedQuery;
  const { page, limit, skip } = paginate(req.validatedQuery);

  const and = [];
  if (status === STATUS.PENDING_APPROVAL) {
    // include legacy bookings that were saved as "confirmed" before payment
    and.push({
      $or: [
        { status },
        { status: STATUS.CONFIRMED, type: { $exists: false }, paymentStatus: { $ne: "paid" } },
        { status: { $exists: false } },
      ],
    });
  } else if (status === STATUS.CONFIRMED) {
    and.push({
      status,
      $or: [{ type: { $exists: true } }, { paymentStatus: PAYMENT_STATUS.PAID }],
    });
  } else if (status) {
    and.push({ status });
  }
  if (type === BOOKING_TYPES.CUSTOM) and.push({ type });
  if (type === BOOKING_TYPES.PACKAGE) and.push({ type: { $ne: BOOKING_TYPES.CUSTOM } });
  if (search) {
    const pattern = { $regex: escapeRegex(search), $options: "i" };
    and.push({
      $or: [
        { code: pattern },
        { userEmail: pattern },
        { "contact.name": pattern },
        { "contact.phone": pattern },
        { "packageSnapshot.title": pattern },
        { packageName: pattern },
        { "custom.destinations": pattern },
      ],
    });
  }
  const filter = and.length ? { $and: and } : {};

  const [items, total] = await Promise.all([
    bookings.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).toArray(),
    bookings.countDocuments(filter),
  ]);
  res.json({
    items: items.map(toBookingDTO),
    total,
    page,
    pages: Math.ceil(total / limit) || 1,
  });
}

// POST /api/admin/bookings/:id/quote
async function sendQuote(req, res) {
  const booking = await findAccessibleBooking(req.params.id, req.user);
  if (booking.type !== BOOKING_TYPES.CUSTOM) {
    throw badRequest("Quotes are only for custom tour requests.");
  }
  assertNotPast(req.body.validUntil, "Quote validity date");

  const quote = { ...req.body, quotedAt: new Date(), quotedBy: req.user.name || req.user.email };
  const updated = await transition(booking, {
    action: "sendQuote",
    to: STATUS.QUOTED,
    actor: req.user,
    note: `Quote sent: ৳${req.body.totalBdt.toLocaleString("en-US")}`,
    set: { quote, totalPrice: req.body.totalBdt },
  });

  await notify(booking.userId, {
    title: "Your custom tour quote is ready",
    message: `${updated.code}: total ৳${req.body.totalBdt.toLocaleString("en-US")}. Review what's included and accept to continue.`,
    link: bookingLink(updated),
    type: "success",
  });
  res.json({ booking: updated });
}

// POST /api/admin/bookings/:id/approve — opens payment
async function approveBooking(req, res) {
  const booking = await findAccessibleBooking(req.params.id, req.user);
  if (!(Number(booking.totalPrice) > 0)) {
    throw badRequest("This booking has no price yet. Send a quote first.");
  }
  const updated = await transition(booking, {
    action: "approve",
    to: STATUS.APPROVED,
    actor: req.user,
    note: req.body.note || "Approved — payment is open",
    // normalize legacy bookings on first admin action
    set: { type: toBookingDTO(booking).type, paymentStatus: PAYMENT_STATUS.UNPAID },
  });

  await notify(booking.userId, {
    title: "Booking approved — complete your payment",
    message: `${updated.code} (${bookingTitle(updated)}) is approved. Pay now to confirm your seat.`,
    link: bookingLink(updated),
    type: "success",
  });
  res.json({ booking: updated });
}

// POST /api/admin/bookings/:id/reject
async function rejectBooking(req, res) {
  const booking = await findAccessibleBooking(req.params.id, req.user);
  const updated = await transition(booking, {
    action: "reject",
    to: STATUS.REJECTED,
    actor: req.user,
    note: req.body.reason || "Rejected by admin",
    set: { rejectReason: req.body.reason || "" },
  });

  await notify(booking.userId, {
    title: "Booking request declined",
    message: `${updated.code} could not be accepted.${req.body.reason ? ` Reason: ${req.body.reason}` : ""}`,
    link: bookingLink(updated),
    type: "error",
  });
  res.json({ booking: updated });
}

// POST /api/admin/bookings/:id/assign-guide
async function assignGuide(req, res) {
  const { guides } = await collections();
  const booking = await findAccessibleBooking(req.params.id, req.user);
  const guide = await guides.findOne({
    _id: toObjectId(req.body.guideId, "guide id"),
    isActive: { $ne: false },
  });
  if (!guide) throw notFound("Guide not found or inactive");

  const updated = await transition(booking, {
    action: "assignGuide",
    actor: req.user,
    note: req.body.note || `Tour guide assigned: ${guide.name}`,
    set: {
      guide: {
        guideId: guide._id,
        name: guide.name,
        phone: guide.phone,
        email: guide.email || "",
        photo: guide.photo || "",
        languages: guide.languages || [],
        assignedAt: new Date(),
      },
    },
  });

  await notify(booking.userId, {
    title: "Your tour guide is assigned",
    message: `${guide.name} (${guide.phone}) will guide your trip ${updated.code}.`,
    link: bookingLink(updated),
    type: "success",
  });
  res.json({ booking: updated });
}

// POST /api/admin/bookings/:id/complete
async function completeBooking(req, res) {
  const booking = await findAccessibleBooking(req.params.id, req.user);
  const updated = await transition(booking, {
    action: "complete",
    to: STATUS.COMPLETED,
    actor: req.user,
    note: req.body.note || "Trip completed",
  });

  await notify(booking.userId, {
    title: "Hope you enjoyed the trip!",
    message: `${updated.code} is completed. Share a review to help other travelers.`,
    link: updated.packageId ? `/packages/${updated.packageId}#reviews` : bookingLink(updated),
    type: "success",
  });
  res.json({ booking: updated });
}

// POST /api/admin/bookings/:id/offline-payment — cash / bKash / bank transfer
async function recordOfflinePayment(req, res) {
  const booking = await findAccessibleBooking(req.params.id, req.user);
  const updated = await markPaid(
    booking._id,
    {
      method: req.body.method,
      reference: req.body.reference,
      amount: Number(booking.totalPrice),
      currency: "bdt",
      recordedBy: req.user.name || req.user.email,
    },
    req.user,
  );
  res.json({ booking: updated });
}

module.exports = {
  createPackageBooking,
  createCustomBooking,
  listMyBookings,
  getBooking,
  acceptQuote,
  declineQuote,
  cancelBooking,
  listAllBookings,
  sendQuote,
  approveBooking,
  rejectBooking,
  assignGuide,
  completeBooking,
  recordOfflinePayment,
};

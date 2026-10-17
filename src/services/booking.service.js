const { ObjectId } = require("mongodb");
const { collections } = require("../models/collections");
const { ROLES } = require("../models/user.model");
const {
  STATUS,
  PAYMENT_STATUS,
  TRANSITIONS,
  timelineEntry,
  toBookingDTO,
} = require("../models/booking.model");
const { notFound, conflict, toObjectId } = require("../utils/http");
const { notify, notifyAdmins } = require("./notification.service");

const STATUS_LABEL = {
  [STATUS.QUOTE_REQUESTED]: "waiting for a quote",
  [STATUS.QUOTED]: "quoted",
  [STATUS.PENDING_APPROVAL]: "waiting for approval",
  [STATUS.APPROVED]: "approved",
  [STATUS.CONFIRMED]: "confirmed",
  [STATUS.COMPLETED]: "completed",
  [STATUS.DECLINED]: "declined",
  [STATUS.REJECTED]: "rejected",
  [STATUS.CANCELLED]: "cancelled",
};

const bookingLink = (booking) => `/dashboard/bookings/${booking._id}`;

const isOwner = (booking, user) =>
  String(booking.userId) === String(user._id) ||
  (booking.userUid && booking.userUid === user.uid);

const ownerFilter = (user) => ({
  $or: [{ userId: user._id }, { userId: String(user._id) }, { userUid: user.uid }],
});

/** Loads a booking the user may see. Non-owners get 404, not 403. */
async function findAccessibleBooking(id, user) {
  const { bookings } = await collections();
  const booking = await bookings.findOne({ _id: toObjectId(id, "booking id") });
  if (!booking) throw notFound("Booking not found");
  if (user.role !== ROLES.ADMIN && !isOwner(booking, user)) {
    throw notFound("Booking not found");
  }
  return booking;
}

/**
 * Moves a booking through the state machine atomically.
 * The update filter includes the status we read, so two admins clicking at
 * the same time cannot both succeed.
 */
async function transition(booking, { action, to, actor, note = "", set = {} }) {
  const current = toBookingDTO(booking).status;
  if (!TRANSITIONS[action].includes(current)) {
    throw conflict(
      `This booking is ${STATUS_LABEL[current] || current}; that action is not available.`,
    );
  }

  const { bookings } = await collections();
  const nextStatus = to || current;
  const updated = await bookings.findOneAndUpdate(
    { _id: booking._id, status: booking.status ?? null },
    {
      $set: { ...set, status: nextStatus, updatedAt: new Date() },
      $push: { timeline: timelineEntry(nextStatus, actor, note) },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw conflict("This booking was just updated by someone else. Refresh and try again.");
  }
  return toBookingDTO(updated);
}

/**
 * Marks an approved booking as paid. Idempotent: calling it twice for the
 * same payment (verify endpoint + webhook) returns the paid booking.
 */
async function markPaid(bookingId, payment, actor) {
  const { bookings } = await collections();
  const _id = bookingId instanceof ObjectId ? bookingId : toObjectId(String(bookingId));
  const now = new Date();

  const updated = await bookings.findOneAndUpdate(
    { _id, status: STATUS.APPROVED, paymentStatus: { $ne: PAYMENT_STATUS.PAID } },
    {
      $set: {
        status: STATUS.CONFIRMED,
        paymentStatus: PAYMENT_STATUS.PAID,
        payment: { ...payment, paidAt: now },
        paidAt: now,
        updatedAt: now,
      },
      $push: {
        timeline: timelineEntry(
          STATUS.CONFIRMED,
          actor,
          `Payment received via ${payment.method}`,
        ),
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    const existing = await bookings.findOne({ _id });
    if (existing?.paymentStatus === PAYMENT_STATUS.PAID) return toBookingDTO(existing);
    throw conflict("This booking is not open for payment.");
  }

  const dto = toBookingDTO(updated);
  await Promise.all([
    notify(updated.userId, {
      title: "Payment received",
      message: `Your booking ${dto.code} is confirmed. We will assign your tour guide soon.`,
      link: bookingLink(dto),
      type: "success",
    }),
    notifyAdmins({
      title: "Booking paid",
      message: `${dto.code} (${dto.packageSnapshot?.title || dto.custom?.title || "Custom tour"}) was paid. Assign a tour guide.`,
      link: bookingLink(dto),
      type: "success",
    }),
  ]);
  return dto;
}

module.exports = {
  STATUS_LABEL,
  bookingLink,
  isOwner,
  ownerFilter,
  findAccessibleBooking,
  transition,
  markPaid,
};

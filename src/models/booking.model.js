const crypto = require("crypto");

const BOOKING_TYPES = Object.freeze({ PACKAGE: "package", CUSTOM: "custom" });

const STATUS = Object.freeze({
  QUOTE_REQUESTED: "quote_requested", // custom: waiting for admin's quote
  QUOTED: "quoted", // custom: traveler reviews the quote
  PENDING_APPROVAL: "pending_approval", // waiting for admin approval
  APPROVED: "approved", // payment is open
  CONFIRMED: "confirmed", // paid
  COMPLETED: "completed",
  DECLINED: "declined", // traveler declined the quote
  REJECTED: "rejected", // admin rejected
  CANCELLED: "cancelled",
});

const PAYMENT_STATUS = Object.freeze({
  UNPAID: "unpaid",
  PAID: "paid",
  REFUNDED: "refunded",
});

// Which statuses a booking may move *from* for each action.
const TRANSITIONS = Object.freeze({
  sendQuote: [STATUS.QUOTE_REQUESTED, STATUS.QUOTED],
  acceptQuote: [STATUS.QUOTED],
  declineQuote: [STATUS.QUOTED],
  approve: [STATUS.PENDING_APPROVAL],
  reject: [STATUS.QUOTE_REQUESTED, STATUS.QUOTED, STATUS.PENDING_APPROVAL],
  pay: [STATUS.APPROVED],
  assignGuide: [STATUS.APPROVED, STATUS.CONFIRMED],
  complete: [STATUS.CONFIRMED],
  travelerCancel: [
    STATUS.QUOTE_REQUESTED,
    STATUS.QUOTED,
    STATUS.PENDING_APPROVAL,
    STATUS.APPROVED,
  ],
  adminCancel: [
    STATUS.QUOTE_REQUESTED,
    STATUS.QUOTED,
    STATUS.PENDING_APPROVAL,
    STATUS.APPROVED,
    STATUS.CONFIRMED,
  ],
});

const ACTIVE_STATUSES = [
  STATUS.QUOTE_REQUESTED,
  STATUS.QUOTED,
  STATUS.PENDING_APPROVAL,
  STATUS.APPROVED,
  STATUS.CONFIRMED,
];

const newBookingCode = () =>
  `JR-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

const actorOf = (user) => ({
  userId: user._id,
  name: user.name || user.email,
  role: user.role,
});

const timelineEntry = (status, user, note = "") => ({
  status,
  at: new Date(),
  by: user ? actorOf(user) : { name: "System", role: "system" },
  note,
});

// Bookings created before this version used other field names / statuses.
function mapLegacyStatus(booking) {
  if (Object.values(STATUS).includes(booking.status)) {
    // Old bookings were saved as "confirmed" before payment.
    if (
      booking.status === STATUS.CONFIRMED &&
      !booking.type &&
      booking.paymentStatus !== PAYMENT_STATUS.PAID
    ) {
      return STATUS.PENDING_APPROVAL;
    }
    return booking.status;
  }
  return STATUS.PENDING_APPROVAL;
}

function toBookingDTO(booking) {
  if (!booking) return null;
  const snapshot = booking.packageSnapshot || {
    title: booking.packageName || "",
    location: booking.packageLocation || "",
    image: booking.packageImage || "",
    priceBdt: Number(booking.packagePrice || 0),
    transport: booking.packageTransport || null,
  };
  const paymentStatus =
    booking.paymentStatus === PAYMENT_STATUS.PAID
      ? PAYMENT_STATUS.PAID
      : booking.paymentStatus === PAYMENT_STATUS.REFUNDED
        ? PAYMENT_STATUS.REFUNDED
        : PAYMENT_STATUS.UNPAID;

  return {
    ...booking,
    type: booking.type || BOOKING_TYPES.PACKAGE,
    code: booking.code || `TG-${String(booking._id).slice(-8).toUpperCase()}`,
    status: mapLegacyStatus(booking),
    paymentStatus,
    packageSnapshot: snapshot,
    travelers: Number(booking.travelers || booking.numberOfTravelers || 1),
    totalPrice: Number(booking.totalPrice || 0),
    contact: booking.contact || {
      name: booking.userName || "",
      email: booking.userEmail || "",
      phone: booking.userPhoneNumber || "",
      address: booking.address || "",
    },
    timeline: Array.isArray(booking.timeline) ? booking.timeline : [],
    createdAt: booking.createdAt || booking.bookingDate || null,
  };
}

module.exports = {
  BOOKING_TYPES,
  STATUS,
  PAYMENT_STATUS,
  TRANSITIONS,
  ACTIVE_STATUSES,
  newBookingCode,
  timelineEntry,
  actorOf,
  toBookingDTO,
};

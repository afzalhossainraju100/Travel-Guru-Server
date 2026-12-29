const env = require("../config/env");
const { collections } = require("../models/collections");
const { STATUS, PAYMENT_STATUS, toBookingDTO } = require("../models/booking.model");
const { badRequest, conflict, forbidden, toObjectId } = require("../utils/http");
const { getStripe, toMinorUnits } = require("../services/stripe.service");
const { findAccessibleBooking, isOwner, markPaid } = require("../services/booking.service");

const REUSABLE_INTENT_STATES = [
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
];

// POST /api/payments/create-intent
async function createPaymentIntent(req, res) {
  const booking = await findAccessibleBooking(req.body.bookingId, req.user);
  if (!isOwner(booking, req.user)) throw forbidden("Only the traveler can pay for this booking.");

  const dto = toBookingDTO(booking);
  if (dto.paymentStatus === PAYMENT_STATUS.PAID) throw conflict("This booking is already paid.");
  if (dto.status !== STATUS.APPROVED) {
    throw conflict("Payment opens after our team approves your booking.");
  }

  const amount = toMinorUnits(dto.totalPrice);
  if (amount <= 0) throw badRequest("This booking has no payable amount.");

  const stripe = getStripe();
  const { bookings } = await collections();

  // Reuse an open intent so refreshing the checkout page doesn't create duplicates.
  const existingId = booking.payment?.paymentIntentId;
  if (existingId) {
    const existing = await stripe.paymentIntents.retrieve(existingId);
    if (
      REUSABLE_INTENT_STATES.includes(existing.status) &&
      existing.amount === amount &&
      existing.currency === env.stripe.currency
    ) {
      return res.json({ clientSecret: existing.client_secret, amount: dto.totalPrice });
    }
  }

  const intent = await stripe.paymentIntents.create(
    {
      amount,
      currency: env.stripe.currency,
      automatic_payment_methods: { enabled: true },
      description: `JR Tour & Travels booking ${dto.code}`,
      receipt_email: req.user.email || undefined,
      metadata: {
        bookingId: String(booking._id),
        bookingCode: dto.code,
        userId: String(req.user._id),
      },
    },
    // Same key within a minute → Stripe returns the same intent (double-click safe).
    { idempotencyKey: `booking-${booking._id}-${amount}-${Math.floor(Date.now() / 60_000)}` },
  );

  await bookings.updateOne(
    { _id: booking._id },
    {
      $set: {
        "payment.provider": "stripe",
        "payment.paymentIntentId": intent.id,
        updatedAt: new Date(),
      },
    },
  );

  res.json({ clientSecret: intent.client_secret, amount: dto.totalPrice });
}

async function settleIntent(intent, actor) {
  const bookingId = intent.metadata?.bookingId;
  if (!bookingId) throw badRequest("Payment is not linked to a booking.");

  const { bookings } = await collections();
  const booking = await bookings.findOne({ _id: toObjectId(bookingId, "booking id") });
  if (!booking) throw badRequest("Booking not found for this payment.");

  // Never trust the amount from the client — compare with Stripe's record.
  if (intent.amount_received !== toMinorUnits(booking.totalPrice)) {
    throw conflict("Paid amount does not match the booking total. Contact support.");
  }

  return markPaid(
    booking._id,
    {
      method: "card",
      provider: "stripe",
      paymentIntentId: intent.id,
      amount: intent.amount_received / 100,
      currency: intent.currency,
    },
    actor,
  );
}

// POST /api/payments/confirm — verifies the PaymentIntent with Stripe
async function confirmPayment(req, res) {
  const booking = await findAccessibleBooking(req.body.bookingId, req.user);
  if (!isOwner(booking, req.user)) throw forbidden();

  const intent = await getStripe().paymentIntents.retrieve(req.body.paymentIntentId);
  if (intent.metadata?.bookingId !== String(booking._id)) {
    throw badRequest("This payment does not belong to this booking.");
  }
  if (intent.status !== "succeeded") {
    throw conflict(`Payment is ${intent.status.replace(/_/g, " ")}. Please try again.`);
  }

  const updated = await settleIntent(intent, req.user);
  res.json({ booking: updated });
}

// POST /api/payments/webhook — optional, needs STRIPE_WEBHOOK_SECRET
async function stripeWebhook(req, res) {
  if (!env.stripe.webhookSecret) {
    return res.status(503).json({ message: "Webhook not configured" });
  }

  let event;
  try {
    event = getStripe().webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      env.stripe.webhookSecret,
    );
  } catch (error) {
    return res.status(400).json({ message: `Webhook signature error: ${error.message}` });
  }

  if (event.type === "payment_intent.succeeded") {
    try {
      await settleIntent(event.data.object, null);
    } catch (error) {
      // Acknowledge anyway so Stripe stops retrying an unrecoverable event.
      console.error("Stripe webhook settle failed:", error.message);
    }
  }
  res.json({ received: true });
}

module.exports = { createPaymentIntent, confirmPayment, stripeWebhook };

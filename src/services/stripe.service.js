const Stripe = require("stripe");
const env = require("../config/env");
const { HttpError } = require("../utils/http");

let stripe;

function getStripe() {
  if (!env.stripe.secretKey) {
    throw new HttpError(
      503,
      "Online payment is not configured yet. Please contact support to pay offline.",
    );
  }
  if (!stripe) stripe = new Stripe(env.stripe.secretKey);
  return stripe;
}

// BDT is a two-decimal currency in Stripe: ৳1 = 100 poisha.
const toMinorUnits = (amountBdt) => Math.round(Number(amountBdt) * 100);

module.exports = { getStripe, toMinorUnits };

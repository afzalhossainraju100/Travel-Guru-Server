const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const routes = require("./routes");
const { stripeWebhook } = require("./controllers/payments.controller");
const { sanitizeBody, rateLimits, corsOrigin } = require("./middleware/security");
const { notFoundHandler, errorHandler } = require("./middleware/error");

const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1); // Vercel / reverse proxy: real client IP for rate limiting

app.use(helmet());
app.use(
  cors({
    origin: corsOrigin,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 600,
  }),
);

// Stripe needs the raw body to verify the webhook signature.
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), stripeWebhook);

app.use(express.json({ limit: "200kb" }));
app.use(sanitizeBody);
app.use("/api", rateLimits.global);

app.get("/", (req, res) => {
  res.json({ name: "JR Tour & Travels API", status: "ok", docs: "/api/health" });
});

app.use("/api", routes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;

require("dotenv").config();

const list = (value) =>
  String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const isProduction =
  process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);

const env = {
  isProduction,
  isTest: process.env.NODE_ENV === "test",
  port: Number(process.env.PORT) || 3000,

  mongoUri: process.env.MONGODB_URI || "",
  dbName: process.env.DB_NAME || "travelGuru",

  // Comma-separated list. FRONTEND_ORIGIN (singular) is kept for older .env files.
  frontendOrigins: list(
    process.env.FRONTEND_ORIGINS || process.env.FRONTEND_ORIGIN,
  ).map((origin) => origin.replace(/\/$/, "")),

  // Emails that are always admins. Used to bootstrap the very first admin.
  superAdminEmails: list(process.env.SUPER_ADMIN_EMAILS).map((email) =>
    email.toLowerCase(),
  ),

  // Code a traveler must enter to request admin access.
  adminRequestCode: String(process.env.ADMIN_REQUEST_CODE || ""),

  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY || "",
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
    currency: (process.env.STRIPE_CURRENCY || "bdt").toLowerCase(),
  },

  // Any OpenAI-compatible chat completions API. Groq has a free tier.
  ai: {
    apiKey: process.env.AI_API_KEY || "",
    baseUrl: (
      process.env.AI_BASE_URL || "https://api.groq.com/openai/v1"
    ).replace(/\/$/, ""),
    model: process.env.AI_MODEL || "llama-3.3-70b-versatile",
  },

  supportPhone: process.env.SUPPORT_PHONE || "+880 1516503901",
};

module.exports = env;

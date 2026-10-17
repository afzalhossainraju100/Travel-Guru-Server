const { MongoMemoryServer } = require("mongodb-memory-server");

/**
 * Boots the app against an in-memory MongoDB with a fake Firebase verifier.
 * Tokens look like "uid|email|verified" (verified = "1" or "0").
 */
async function bootApp() {
  const mongo = await MongoMemoryServer.create();
  Object.assign(process.env, {
    NODE_ENV: "test",
    MONGODB_URI: mongo.getUri(),
    DB_NAME: "travelGuruTest",
    SUPER_ADMIN_EMAILS: "owner@travelguru.test",
    ADMIN_REQUEST_CODE: "23",
    STRIPE_SECRET_KEY: "",
    AI_API_KEY: "",
  });

  const app = require("../src/app");
  const { setTokenVerifier } = require("../src/middleware/auth");
  const { getDb, closeDb } = require("../src/config/db");

  setTokenVerifier(async (token) => {
    const [uid, email, verified] = token.split("|");
    if (!uid) throw new Error("bad token");
    return {
      uid,
      email,
      email_verified: verified === "1",
      firebase: { sign_in_provider: "password" },
    };
  });

  return {
    app,
    db: await getDb(),
    async stop() {
      await closeDb();
      await mongo.stop();
    },
  };
}

const token = (uid, email, verified = true) => ({
  Authorization: `Bearer ${uid}|${email}|${verified ? "1" : "0"}`,
});

const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

module.exports = { bootApp, token, inDays };

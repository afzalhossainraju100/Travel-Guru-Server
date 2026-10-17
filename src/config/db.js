const { MongoClient, ServerApiVersion } = require("mongodb");
const env = require("./env");

let client;
let dbPromise;

const INDEXES = {
  users: [
    { key: { uid: 1 }, options: { unique: true, sparse: true } },
    { key: { email: 1 } },
    { key: { role: 1 } },
  ],
  bookings: [
    { key: { userId: 1, createdAt: -1 } },
    { key: { status: 1, createdAt: -1 } },
    { key: { code: 1 }, options: { unique: true, sparse: true } },
    { key: { "payment.paymentIntentId": 1 }, options: { sparse: true } },
  ],
  packages: [{ key: { isActive: 1, createdAt: -1 } }],
  wishlists: [{ key: { userId: 1, packageId: 1 }, options: { unique: true } }],
  reviews: [
    { key: { packageId: 1, userId: 1 }, options: { unique: true } },
    { key: { packageId: 1, createdAt: -1 } },
  ],
  notifications: [{ key: { recipientId: 1, createdAt: -1 } }],
  adminRequests: [{ key: { userId: 1, status: 1 } }],
  guides: [{ key: { isActive: 1 } }],
};

async function ensureIndexes(db) {
  await Promise.all(
    Object.entries(INDEXES).flatMap(([collection, indexes]) =>
      indexes.map(({ key, options }) =>
        db
          .collection(collection)
          .createIndex(key, options)
          .catch((error) => {
            // Legacy data (e.g. duplicates) must never stop the API from booting.
            console.warn(
              `Index on ${collection} ${JSON.stringify(key)} skipped: ${error.message}`,
            );
          }),
      ),
    ),
  );
}

/**
 * Returns a connected Db. The connection promise is cached so serverless
 * invocations reuse one client.
 */
function getDb() {
  if (!dbPromise) {
    if (!env.mongoUri) {
      return Promise.reject(
        new Error("MONGODB_URI is missing. Add it to .env / Vercel env vars."),
      );
    }

    client = new MongoClient(env.mongoUri, {
      serverApi: {
        version: ServerApiVersion.v1,
        strict: false,
        deprecationErrors: true,
      },
    });

    dbPromise = client
      .connect()
      .then(async () => {
        const db = client.db(env.dbName);
        await ensureIndexes(db);
        return db;
      })
      .catch((error) => {
        dbPromise = null;
        throw error;
      });
  }

  return dbPromise;
}

async function closeDb() {
  if (client) await client.close();
  client = null;
  dbPromise = null;
}

module.exports = { getDb, closeDb };

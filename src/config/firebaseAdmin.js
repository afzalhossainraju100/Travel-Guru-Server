const admin = require("firebase-admin");

/**
 * Initializes Firebase Admin from (in order of preference):
 *  - FIREBASE_SERVICE_KEY: base64 encoded service-account JSON (see scripts/encode-service-key.js)
 *  - FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY
 *  - FIREBASE_SERVICE_ACCOUNT_JSON: raw JSON string
 */
function getFirebaseAdminApp() {
  if (admin.apps.length > 0) return admin.app();

  const {
    FIREBASE_SERVICE_KEY,
    FIREBASE_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY,
    FIREBASE_SERVICE_ACCOUNT_JSON,
  } = process.env;

  let credential;

  if (FIREBASE_SERVICE_KEY) {
    const json = Buffer.from(FIREBASE_SERVICE_KEY, "base64").toString("utf8");
    credential = admin.credential.cert(JSON.parse(json));
  } else if (FIREBASE_PROJECT_ID && FIREBASE_CLIENT_EMAIL && FIREBASE_PRIVATE_KEY) {
    credential = admin.credential.cert({
      projectId: FIREBASE_PROJECT_ID,
      clientEmail: FIREBASE_CLIENT_EMAIL,
      privateKey: FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
    });
  } else if (FIREBASE_SERVICE_ACCOUNT_JSON) {
    credential = admin.credential.cert(JSON.parse(FIREBASE_SERVICE_ACCOUNT_JSON));
  } else {
    throw new Error(
      "Firebase Admin is not configured. Set FIREBASE_SERVICE_KEY in .env.",
    );
  }

  return admin.initializeApp({ credential });
}

async function verifyFirebaseIdToken(idToken) {
  return getFirebaseAdminApp().auth().verifyIdToken(idToken);
}

module.exports = { getFirebaseAdminApp, verifyFirebaseIdToken };

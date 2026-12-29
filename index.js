const env = require("./src/config/env");
const app = require("./src/app");
const { getFirebaseAdminApp } = require("./src/config/firebaseAdmin");

try {
  getFirebaseAdminApp();
} catch (error) {
  // Keep serving public routes; protected routes will return 401 until fixed.
  console.error("Firebase Admin initialization failed:", error.message);
}

if (require.main === module && !process.env.VERCEL) {
  app.listen(env.port, () => {
    console.log(`JR Tour & Travels API listening on http://localhost:${env.port}`);
  });
}

// Vercel serverless entry point
module.exports = app;

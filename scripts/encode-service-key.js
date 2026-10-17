// Prints a Firebase service-account JSON file as base64 for FIREBASE_SERVICE_KEY.
// Usage: node scripts/encode-service-key.js [path-to-service-account.json]
const fs = require("fs");
const path = require("path");

const keyPath = path.resolve(
  process.argv[2] ||
    path.join(__dirname, "..", "travel-guru-auth-projec-f8d6b-firebase-adminsdk-fb.json"),
);

console.log(Buffer.from(fs.readFileSync(keyPath, "utf8")).toString("base64"));

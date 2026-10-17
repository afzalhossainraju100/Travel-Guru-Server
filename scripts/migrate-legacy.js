/**
 * One-time cleanup of data created by the pre-v2 app.
 *   node scripts/migrate-legacy.js          → dry run (prints what would change)
 *   node scripts/migrate-legacy.js --apply  → applies the changes
 *
 * 1. Removes plaintext `password` fields from users (Firebase owns credentials).
 * 2. Lower-cases user emails.
 * 3. Marks legacy unpaid "confirmed" bookings as "pending_approval" so they
 *    go through the new approval → payment flow.
 */
const { getDb, closeDb } = require("../src/config/db");

const apply = process.argv.includes("--apply");

(async () => {
  const db = await getDb();
  const users = db.collection("users");
  const bookings = db.collection("bookings");

  const withPassword = await users.countDocuments({ password: { $exists: true } });
  const mixedCaseEmails = await users
    .find({ email: { $regex: "[A-Z]" } }, { projection: { email: 1 } })
    .toArray();
  const legacyBookingFilter = {
    type: { $exists: false },
    status: "confirmed",
    paymentStatus: { $ne: "paid" },
  };
  const legacyBookings = await bookings.countDocuments(legacyBookingFilter);

  console.log(`Users with a password field:       ${withPassword}`);
  console.log(`Users with upper-case emails:      ${mixedCaseEmails.length}`);
  console.log(`Legacy unpaid "confirmed" bookings: ${legacyBookings}`);

  if (!apply) {
    console.log("\nDry run only. Re-run with --apply to make these changes.");
    return;
  }

  await users.updateMany({ password: { $exists: true } }, { $unset: { password: "" } });
  for (const user of mixedCaseEmails) {
    await users.updateOne({ _id: user._id }, { $set: { email: user.email.toLowerCase() } });
  }
  await bookings.updateMany(legacyBookingFilter, {
    $set: { status: "pending_approval", type: "package", paymentStatus: "unpaid" },
  });
  console.log("\nMigration applied.");
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);

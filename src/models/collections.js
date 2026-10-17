const { getDb } = require("../config/db");

const NAMES = {
  users: "users",
  packages: "packages",
  bookings: "bookings",
  blogs: "blogs",
  guides: "guides",
  reviews: "reviews",
  wishlists: "wishlists",
  notifications: "notifications",
  adminRequests: "adminRequests",
};

/** Usage: const { users, bookings } = await collections(); */
async function collections() {
  const db = await getDb();
  return Object.fromEntries(
    Object.entries(NAMES).map(([key, name]) => [key, db.collection(name)]),
  );
}

module.exports = { collections, NAMES };

const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { bootApp, token, inDays } = require("./helpers");

let ctx;
let api;

const OWNER = token("owner-uid", "owner@travelguru.test");
const ALICE = token("alice-uid", "alice@example.com");
const BOB = token("bob-uid", "bob@example.com");

const samplePackage = {
  title: "Sajek Valley Escape",
  destinationName: "SAJEK",
  location: "Rangamati, Bangladesh",
  category: "hill",
  priceBdt: 8500,
  duration: { days: 3, nights: 2 },
  features: ["Hotel", "Jeep"],
  maxGroupSize: 10,
};

before(async () => {
  ctx = await bootApp();
  api = request(ctx.app);
});

after(async () => {
  await ctx.stop();
});

describe("authentication & roles", () => {
  test("protected endpoints reject anonymous and invalid tokens", async () => {
    await api.get("/api/users/me").expect(401);
    await api.get("/api/users/me").set({ Authorization: "Bearer |" }).expect(401);
    await api.post("/api/packages").send(samplePackage).expect(401);
  });

  test("sync creates a traveler profile; super admin needs a verified email", async () => {
    const unverified = await api
      .post("/api/auth/sync")
      .set(token("fake-owner", "owner@travelguru.test", false))
      .send({ name: "Impostor" })
      .expect(200);
    assert.equal(unverified.body.user.role, "user");

    const owner = await api.post("/api/auth/sync").set(OWNER).send({ name: "Owner" }).expect(200);
    assert.equal(owner.body.user.role, "admin");

    const alice = await api.post("/api/auth/sync").set(ALICE).send({ name: "Alice" }).expect(200);
    assert.equal(alice.body.user.role, "user");
    assert.equal(alice.body.user.name, "Alice");
    assert.equal(alice.body.user.password, undefined);
  });

  test("legacy profiles link only to verified emails and lose plaintext passwords", async () => {
    await ctx.db.collection("users").insertOne({
      email: "Legacy@Example.com",
      password: "plaintext-secret",
      role: "admin",
      name: "Legacy Admin",
    });

    const attacker = await api
      .post("/api/auth/sync")
      .set(token("attacker-uid", "legacy@example.com", false))
      .expect(200);
    assert.equal(attacker.body.user.role, "user", "unverified email must not inherit admin");

    const real = await api
      .post("/api/auth/sync")
      .set(token("legacy-uid", "legacy@example.com", true))
      .expect(200);
    assert.equal(real.body.user.role, "admin");
    assert.equal(real.body.user.name, "Legacy Admin");

    const stored = await ctx.db.collection("users").findOne({ uid: "legacy-uid" });
    assert.equal(stored.password, undefined);
  });

  test("travelers cannot use admin endpoints", async () => {
    await api.post("/api/packages").set(ALICE).send(samplePackage).expect(403);
    await api.get("/api/admin/stats").set(ALICE).expect(403);
    await api.get("/api/admin/users").set(ALICE).expect(403);
  });

  test("profile update is partial and whitelisted", async () => {
    await api.patch("/api/users/me").set(ALICE).send({ profileImage: "https://img.test/a.png" }).expect(200);
    const res = await api
      .patch("/api/users/me")
      .set(ALICE)
      .send({ phoneNumber: "+8801711000000", role: "admin", $where: "1" })
      .expect(200);
    assert.equal(res.body.user.role, "user");
    assert.equal(res.body.user.phoneNumber, "+8801711000000");
    assert.equal(res.body.user.profileImage, "https://img.test/a.png", "partial update kept image");
  });
});

describe("packages", () => {
  let packageId;

  test("admin creates; anyone can browse and filter", async () => {
    const created = await api.post("/api/packages").set(OWNER).send(samplePackage).expect(201);
    packageId = created.body.package._id;

    const list = await api.get("/api/packages?search=sajek&maxPrice=9000").expect(200);
    assert.equal(list.body.total, 1);
    await api.get("/api/packages?maxPrice=1000").expect(200).then((r) => assert.equal(r.body.total, 0));
    await api.get(`/api/packages/${packageId}`).expect(200);
    await api.get("/api/packages/not-an-id").expect(400);
  });

  test("validation rejects bad input", async () => {
    const res = await api
      .post("/api/packages")
      .set(OWNER)
      .send({ ...samplePackage, priceBdt: -5, image: "javascript:alert(1)" })
      .expect(400);
    assert.ok(res.body.details.length >= 1);
  });

  describe("package booking workflow", () => {
    let bookingId;

    test("traveler requests a booking; price is computed by the server", async () => {
      const res = await api
        .post("/api/bookings")
        .set(ALICE)
        .send({
          packageId,
          travelDate: inDays(10),
          travelers: 2,
          contact: { name: "Alice", phone: "+8801711000000" },
          totalPrice: 1, // must be ignored
          status: "confirmed", // must be ignored
        })
        .expect(201);
      bookingId = res.body.booking._id;
      assert.equal(res.body.booking.totalPrice, 17000);
      assert.equal(res.body.booking.status, "pending_approval");
    });

    test("other travelers cannot see or touch the booking", async () => {
      await api.post("/api/auth/sync").set(BOB).expect(200);
      await api.get(`/api/bookings/${bookingId}`).set(BOB).expect(404);
      await api.post(`/api/bookings/${bookingId}/cancel`).set(BOB).send({}).expect(404);
    });

    test("payment is closed until an admin approves", async () => {
      await api.post("/api/payments/create-intent").set(ALICE).send({ bookingId }).expect(409);
      await api.post(`/api/admin/bookings/${bookingId}/approve`).set(ALICE).send({}).expect(403);
    });

    test("approve is atomic — the second approval conflicts", async () => {
      const approved = await api.post(`/api/admin/bookings/${bookingId}/approve`).set(OWNER).send({}).expect(200);
      assert.equal(approved.body.booking.status, "approved");
      await api.post(`/api/admin/bookings/${bookingId}/approve`).set(OWNER).send({}).expect(409);
    });

    test("card payment reports not-configured when Stripe keys are missing", async () => {
      const res = await api.post("/api/payments/create-intent").set(ALICE).send({ bookingId }).expect(503);
      assert.match(res.body.message, /not configured/);
    });

    test("reviews are blocked before the trip is paid", async () => {
      await api
        .post(`/api/packages/${packageId}/reviews`)
        .set(ALICE)
        .send({ rating: 5, comment: "Great" })
        .expect(403);
    });

    test("offline payment confirms; guide assignment and completion follow", async () => {
      const paid = await api
        .post(`/api/admin/bookings/${bookingId}/offline-payment`)
        .set(OWNER)
        .send({ method: "bkash", reference: "BK123" })
        .expect(200);
      assert.equal(paid.body.booking.status, "confirmed");
      assert.equal(paid.body.booking.paymentStatus, "paid");

      await api.post(`/api/bookings/${bookingId}/cancel`).set(ALICE).send({}).expect(409);

      const guide = await api
        .post("/api/admin/guides")
        .set(OWNER)
        .send({ name: "Rahim", phone: "+8801800000000", languages: ["Bangla", "English"] })
        .expect(201);
      const assigned = await api
        .post(`/api/admin/bookings/${bookingId}/assign-guide`)
        .set(OWNER)
        .send({ guideId: guide.body.item._id })
        .expect(200);
      assert.equal(assigned.body.booking.guide.name, "Rahim");
      assert.equal(assigned.body.booking.status, "confirmed");

      const done = await api.post(`/api/admin/bookings/${bookingId}/complete`).set(OWNER).send({}).expect(200);
      assert.equal(done.body.booking.status, "completed");
      assert.ok(done.body.booking.timeline.length >= 4);
    });

    test("travelers with a paid trip can review; rating is aggregated", async () => {
      await api
        .post(`/api/packages/${packageId}/reviews`)
        .set(ALICE)
        .send({ rating: 4, comment: "Lovely trip" })
        .expect(201);
      const pkg = await api.get(`/api/packages/${packageId}`).expect(200);
      assert.deepEqual(pkg.body.package.rating, { average: 4, count: 1 });
    });

    test("travelers see notifications for each step", async () => {
      const res = await api.get("/api/notifications").set(ALICE).expect(200);
      assert.ok(res.body.items.length >= 4);
      assert.ok(res.body.unread >= 4);
    });

    test("package with bookings is archived instead of deleted", async () => {
      const res = await api.delete(`/api/packages/${packageId}`).set(OWNER).expect(200);
      assert.equal(res.body.archived, true);
      await api.get(`/api/packages/${packageId}`).expect(404);
    });
  });
});

describe("custom tour workflow", () => {
  let bookingId;
  const customRequest = {
    contact: { name: "Bob", phone: "+8801911000000" },
    custom: {
      destinations: ["Bandarban", "Nilgiri"],
      startDate: inDays(20),
      endDate: inDays(24),
      travelers: 4,
      hotelClass: "standard",
      transport: "ac-bus",
      mealPlan: "full-board",
      activities: ["Trekking"],
      budgetBdt: 60000,
    },
  };

  test("traveler requests a quote", async () => {
    const res = await api.post("/api/bookings/custom").set(BOB).send(customRequest).expect(201);
    bookingId = res.body.booking._id;
    assert.equal(res.body.booking.status, "quote_requested");
    assert.equal(res.body.booking.totalPrice, 0);
  });

  test("quote cannot be accepted before it exists", async () => {
    await api.post(`/api/bookings/${bookingId}/quote/accept`).set(BOB).expect(409);
  });

  test("admin sends a quote; traveler accepts; admin approves", async () => {
    const quoted = await api
      .post(`/api/admin/bookings/${bookingId}/quote`)
      .set(OWNER)
      .send({
        totalBdt: 64000,
        inclusions: ["AC bus", "3 nights hotel", "All meals", "Guide"],
        exclusions: ["Personal expenses"],
        validUntil: inDays(7),
      })
      .expect(200);
    assert.equal(quoted.body.booking.status, "quoted");

    const accepted = await api.post(`/api/bookings/${bookingId}/quote/accept`).set(BOB).expect(200);
    assert.equal(accepted.body.booking.status, "pending_approval");
    assert.equal(accepted.body.booking.totalPrice, 64000);

    const approved = await api.post(`/api/admin/bookings/${bookingId}/approve`).set(OWNER).send({}).expect(200);
    assert.equal(approved.body.booking.status, "approved");
  });

  test("traveler can cancel before payment", async () => {
    const res = await api
      .post(`/api/bookings/${bookingId}/cancel`)
      .set(BOB)
      .send({ reason: "Dates changed" })
      .expect(200);
    assert.equal(res.body.booking.status, "cancelled");
  });
});

describe("admin access requests", () => {
  test("wrong code is rejected, right code creates one pending request", async () => {
    await api.post("/api/admin-requests").set(BOB).send({ code: "22", reason: "I run tours" }).expect(403);
    await api.post("/api/admin-requests").set(BOB).send({ code: "23", reason: "I run tours" }).expect(201);
    await api.post("/api/admin-requests").set(BOB).send({ code: "23", reason: "again" }).expect(409);
  });

  test("an admin approves and the role changes", async () => {
    const list = await api.get("/api/admin/admin-requests?status=pending").set(OWNER).expect(200);
    const req = list.body.items.find((r) => r.email === "bob@example.com");
    await api.post(`/api/admin/admin-requests/${req._id}/approve`).set(OWNER).send({}).expect(200);
    await api.post(`/api/admin/admin-requests/${req._id}/approve`).set(OWNER).send({}).expect(404);

    const me = await api.get("/api/users/me").set(BOB).expect(200);
    assert.equal(me.body.user.role, "admin");
  });

  test("super admins cannot be demoted and nobody can change their own role", async () => {
    const users = await api.get("/api/admin/users?search=owner").set(BOB).expect(200);
    const owner = users.body.items.find(
      (u) => u.email === "owner@travelguru.test" && u.role === "admin",
    );
    await api.patch(`/api/admin/users/${owner._id}/role`).set(BOB).send({ role: "user" }).expect(403);
    await api.patch(`/api/admin/users/${owner._id}/role`).set(OWNER).send({ role: "user" }).expect(400);
  });
});

describe("legacy data", () => {
  test("old unpaid 'confirmed' bookings enter the approval flow", async () => {
    const alice = await ctx.db.collection("users").findOne({ uid: "alice-uid" });
    const { insertedId } = await ctx.db.collection("bookings").insertOne({
      userId: String(alice._id), // old app stored ids as strings
      packageName: "Old Cox's Bazar Trip",
      numberOfTravelers: 3,
      totalPrice: 15000,
      status: "confirmed",
      paymentStatus: "pending",
      bookingDate: new Date().toISOString(),
    });

    const mine = await api.get("/api/bookings/mine").set(ALICE).expect(200);
    const legacy = mine.body.items.find((b) => b._id === String(insertedId));
    assert.equal(legacy.status, "pending_approval");
    assert.equal(legacy.travelers, 3);
    assert.equal(legacy.packageSnapshot.title, "Old Cox's Bazar Trip");

    const pending = await api.get("/api/admin/bookings?status=pending_approval").set(OWNER).expect(200);
    assert.ok(pending.body.items.some((b) => b._id === String(insertedId)));

    const approved = await api.post(`/api/admin/bookings/${insertedId}/approve`).set(OWNER).send({}).expect(200);
    assert.equal(approved.body.booking.status, "approved");
    assert.equal(approved.body.booking.paymentStatus, "unpaid");
  });

  test("old package shapes are normalized for the client", async () => {
    const { insertedId } = await ctx.db.collection("packages").insertOne({
      title: "Old Kuakata Trip",
      priceBdt: "6500",
      duration: "2 Days / 1 Night",
      transport: "Non-AC bus",
      hotel: "Kuakata Inn",
      startDate: "2030-01-15T00:00:00.000Z",
      spots: ["Sea beach"],
      spotImages: [{ name: "Sea beach", image: "https://img.test/kb.jpg" }],
    });
    const { body } = await api.get(`/api/packages/${insertedId}`).expect(200);
    assert.deepEqual(body.package.duration, { days: 2, nights: 1 });
    assert.deepEqual(body.package.transport, { type: "Non-AC bus" });
    assert.equal(body.package.hotel.name, "Kuakata Inn");
    assert.equal(body.package.startDate, "2030-01-15");
    assert.equal(body.package.priceBdt, 6500);
    assert.deepEqual(body.package.spots, [{ name: "Sea beach", image: "https://img.test/kb.jpg" }]);
  });

  test("admins can hide and publish a package", async () => {
    const created = await api.post("/api/packages").set(OWNER).send(samplePackage).expect(201);
    const id = created.body.package._id;
    await api.patch(`/api/packages/${id}/visibility`).set(ALICE).send({ isActive: false }).expect(403);
    await api.patch(`/api/packages/${id}/visibility`).set(OWNER).send({ isActive: false }).expect(200);
    await api.get(`/api/packages/${id}`).expect(404);
    await api.get(`/api/packages/${id}`).set(OWNER).expect(200);
    await api.patch(`/api/packages/${id}/visibility`).set(OWNER).send({ isActive: true }).expect(200);
    await api.get(`/api/packages/${id}`).expect(200);
  });

  test("query-string injection cannot reach MongoDB", async () => {
    // Express 5's simple parser never builds nested objects: the key is ignored.
    const bracket = await api.get("/api/packages?search[$gt]=").expect(200);
    assert.equal(bracket.body.items.length, bracket.body.total);
    // Parameter pollution (arrays) is rejected by validation.
    await api.get("/api/packages?search=a&search=b").expect(400);
  });
});

describe("misc", () => {
  test("admin stats summarize the business", async () => {
    const res = await api.get("/api/admin/stats").set(OWNER).expect(200);
    assert.equal(res.body.totals.paidBookings, 1);
    assert.equal(res.body.totals.revenue, 17000);
    assert.equal(res.body.monthly.length, 12);
  });

  test("assistant answers without an AI key (fallback mode)", async () => {
    const res = await api
      .post("/api/ai/chat")
      .send({ messages: [{ role: "user", content: "How do custom tours work?" }] })
      .expect(200);
    assert.equal(res.body.mode, "basic");
    assert.match(res.body.reply, /quote/i);
  });

  test("assistant fallback describes a named place and admits missing ones", async () => {
    const ask = async (content) =>
      (await api.post("/api/ai/chat").send({ messages: [{ role: "user", content }] }).expect(200)).body;
    await api
      .post("/api/packages")
      .set(OWNER)
      .send({ ...samplePackage, title: "Lawachara Walk", destinationName: "LAWACHARA", features: ["Forest guide"] })
      .expect(201);

    const known = await ask("What's included in Lawachara?");
    assert.match(known.reply, /Included: Forest guide/);
    assert.equal(known.packages.length, 1);

    const missing = await ask("Do you go to Sundarban?");
    assert.match(missing.reply, /don't have a ready-made Sundarban package/);

    const cheapest = await ask("cheapest trip please");
    assert.match(cheapest.reply, /Here are some options/);

    // Stored as "Sundarbans", asked for as "Sundarban": must not be denied
    await api
      .post("/api/packages")
      .set(OWNER)
      .send({ ...samplePackage, title: "Mangrove Cruise", destinationName: "SUNDARBANS", category: "forest" })
      .expect(201);
    const plural = await ask("any sundarban tour?");
    assert.match(plural.reply, /Mangrove Cruise/);
    assert.doesNotMatch(plural.reply, /don't have/);

    // "team" and "customer" must not trigger the "tea" and "custom" answers
    const phrase = await ask("Is your customer team friendly?");
    assert.doesNotMatch(phrase.reply, /Plan a custom tour/);
  });

  test("unknown routes return JSON 404", async () => {
    const res = await api.get("/api/nope").expect(404);
    assert.match(res.body.message, /not found/i);
  });
});

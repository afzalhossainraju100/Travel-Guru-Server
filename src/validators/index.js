const {
  z,
  text,
  requiredText,
  httpUrl,
  optionalUrl,
  objectId,
  isoDate,
  list,
  stringList,
  phone,
  pagination,
} = require("./common");
const { PACKAGE_CATEGORIES } = require("../models/package.model");
const { STATUS, BOOKING_TYPES } = require("../models/booking.model");

// ---------- auth & users ----------
const syncProfile = z.object({
  name: text(80).optional(),
  profileImage: httpUrl.optional(),
});

const updateMe = z.object({
  name: requiredText(80, "Name").optional(),
  phoneNumber: phone.optional(),
  address: text(300).optional(),
  profileImage: httpUrl.optional(),
  travelStyle: text(60).optional(),
  preferences: list(15, 40).optional(),
});

const listUsersQuery = z.object({
  ...pagination,
  search: text(100).optional(),
  role: z.enum(["user", "admin"]).optional(),
});

const changeRole = z.object({ role: z.enum(["user", "admin"]) });

// ---------- packages ----------
const spot = z.object({ name: requiredText(80, "Spot name"), image: optionalUrl });
const itineraryDay = z.object({
  day: z.coerce.number().int().min(1).max(60),
  title: requiredText(120, "Itinerary title"),
  details: text(1000).default(""),
});

const packageBody = z
  .object({
    title: requiredText(120, "Title"),
    destinationName: requiredText(80, "Destination name"),
    location: requiredText(120, "Location"),
    category: z.enum(PACKAGE_CATEGORIES).or(z.literal("")).default(""),
    description: text(5000).default(""),
    priceBdt: z.coerce.number().min(0).max(10_000_000),
    duration: z.object({
      days: z.coerce.number().int().min(0).max(60),
      nights: z.coerce.number().int().min(0).max(60),
    }),
    startDate: isoDate.or(z.literal("")).default(""),
    endDate: isoDate.or(z.literal("")).default(""),
    image: optionalUrl,
    features: stringList(),
    transport: z
      .object({ type: text(60), departure: text(120), return: text(120) })
      .partial()
      .default({}),
    hotel: z
      .object({ name: text(120), type: text(60), amenities: stringList(20, 60) })
      .partial()
      .default({}),
    spots: z.array(spot).max(12).default([]),
    itinerary: z.array(itineraryDay).max(30).default([]),
    maxGroupSize: z.coerce.number().int().min(0).max(500).default(0),
    isActive: z.boolean().default(true),
  })
  .refine(
    (p) => !p.startDate || !p.endDate || p.startDate <= p.endDate,
    { message: "End date must be after start date", path: ["endDate"] },
  );

const listPackagesQuery = z.object({
  ...pagination,
  search: text(100).optional(),
  category: z.enum(PACKAGE_CATEGORIES).optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  sort: z
    .enum(["newest", "price_asc", "price_desc", "rating", "duration"])
    .default("newest"),
  includeInactive: z.enum(["true", "false"]).optional(),
});

// ---------- bookings ----------
const contact = z.object({
  name: requiredText(80, "Full name"),
  phone: phone.refine((v) => v !== "", "Phone number is required"),
  address: text(300).default(""),
});

const createPackageBooking = z.object({
  packageId: objectId,
  travelDate: isoDate,
  travelers: z.coerce.number().int().min(1).max(50),
  contact,
  specialRequests: text(1000).default(""),
});

const createCustomBooking = z
  .object({
    contact,
    custom: z.object({
      title: text(120).default(""),
      destinations: z.array(requiredText(80, "Destination")).min(1).max(10),
      startDate: isoDate,
      endDate: isoDate,
      travelers: z.coerce.number().int().min(1).max(100),
      hotelClass: z.enum(["budget", "standard", "premium", "luxury"]),
      transport: z.enum(["bus", "ac-bus", "train", "air", "private-car", "mixed"]),
      mealPlan: z.enum(["none", "breakfast", "half-board", "full-board"]),
      activities: stringList(20, 80),
      needGuide: z.boolean().default(true),
      budgetBdt: z.coerce.number().min(0).max(10_000_000).default(0),
      notes: text(2000).default(""),
    }),
  })
  .refine((b) => b.custom.startDate <= b.custom.endDate, {
    message: "End date must be after start date",
    path: ["custom", "endDate"],
  });

const sendQuote = z.object({
  totalBdt: z.coerce.number().min(100).max(999_999),
  inclusions: stringList(30, 200).refine((l) => l.length > 0, "Add at least one inclusion"),
  exclusions: stringList(30, 200),
  itinerary: text(5000).default(""),
  note: text(1000).default(""),
  validUntil: isoDate,
});

const note = z.object({ note: text(1000).default("") });
const reason = z.object({ reason: text(1000).default("") });
const assignGuide = z.object({ guideId: objectId, note: text(500).default("") });
const offlinePayment = z.object({
  method: z.enum(["cash", "bkash", "nagad", "bank"]),
  reference: requiredText(120, "Payment reference"),
});

const listBookingsQuery = z.object({
  ...pagination,
  status: z.enum(Object.values(STATUS)).optional(),
  type: z.enum(Object.values(BOOKING_TYPES)).optional(),
  search: text(100).optional(),
});

// ---------- payments ----------
const createIntent = z.object({ bookingId: objectId });
const confirmPayment = z.object({
  bookingId: objectId,
  paymentIntentId: z.string().trim().regex(/^pi_[A-Za-z0-9]+$/, "Invalid payment id"),
});

// ---------- blogs ----------
const blogBody = z.object({
  title: requiredText(150, "Title"),
  location: text(120).default(""),
  category: text(40).default("Travel"),
  description: text(5000).default(""),
  thumbnail: optionalUrl,
  videoUrl: optionalUrl.refine((v) => v !== "", "Video URL is required"),
  duration: text(20).default(""),
  author: text(80).default("JR Tour & Travels"),
});

// ---------- guides ----------
const guideBody = z.object({
  name: requiredText(80, "Name"),
  phone: phone.refine((v) => v !== "", "Phone number is required"),
  email: z.email("Enter a valid email").or(z.literal("")).default(""),
  photo: optionalUrl,
  languages: stringList(10, 30),
  regions: stringList(15, 60),
  experienceYears: z.coerce.number().int().min(0).max(60).default(0),
  bio: text(1000).default(""),
  isActive: z.boolean().default(true),
});

// ---------- reviews ----------
const reviewBody = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: requiredText(1500, "Comment"),
});

// ---------- admin requests ----------
const adminRequestBody = z.object({
  code: requiredText(64, "Security code"),
  reason: requiredText(1000, "Reason"),
});
const adminRequestsQuery = z.object({
  status: z.enum(["pending", "approved", "rejected"]).optional(),
});

// ---------- ai ----------
const chatBody = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: requiredText(2000, "Message"),
      }),
    )
    .min(1)
    .max(20),
});

module.exports = {
  syncProfile,
  updateMe,
  listUsersQuery,
  changeRole,
  packageBody,
  packageUpdate: packageBody,
  listPackagesQuery,
  createPackageBooking,
  createCustomBooking,
  sendQuote,
  note,
  reason,
  assignGuide,
  offlinePayment,
  listBookingsQuery,
  createIntent,
  confirmPayment,
  blogBody,
  guideBody,
  reviewBody,
  adminRequestBody,
  adminRequestsQuery,
  chatBody,
};

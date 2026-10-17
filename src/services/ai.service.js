const { ObjectId } = require("mongodb");
const env = require("../config/env");
const { collections } = require("../models/collections");
const { toPackageDTO, PACKAGE_CATEGORIES } = require("../models/package.model");
const { toBookingDTO } = require("../models/booking.model");
const { escapeRegex } = require("../utils/http");
const { ownerFilter } = require("./booking.service");

const MAX_TOOL_ROUNDS = 4;
const bdt = (n) => `৳${Number(n || 0).toLocaleString("en-US")}`;

const SYSTEM_PROMPT = `You are "Guru", the travel assistant for Travel Guru, a tour company for Bangladesh.
Help travelers choose tour packages and understand how booking works.

Rules:
- Use the tools for any package, price, date or booking information. Never invent prices, dates or packages.
- Keep answers short (under 120 words), friendly and practical. Use bullet points for lists.
- Reply in the same language the traveler writes in (Bangla or English).
- Prices are in Bangladeshi Taka (৳) per person unless stated otherwise.
- When you mention a package, include its exact title.
- If the traveler asks about their own bookings and is not signed in, ask them to sign in.

How Travel Guru works (explain when asked):
1. Predefined package: open a package → "Book now" → choose date & travelers → our team approves → payment opens → pay by card (or cash/bKash via support) → a tour guide is assigned.
2. Custom tour: "Plan a custom tour" → describe destinations, dates, group, hotel, transport, budget → our team sends a quote with total cost and what's included → accept the quote → team approves → pay → guide assigned.
3. Bookings can be cancelled from the dashboard before payment. Paid bookings: contact support at ${env.supportPhone}.`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "search_packages",
      description: "Search available tour packages. All filters optional.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Place or keyword, e.g. Sajek, beach, Sylhet" },
          category: { type: "string", enum: PACKAGE_CATEGORIES },
          minPriceBdt: { type: "number" },
          maxPriceBdt: { type: "number" },
          maxDays: { type: "number" },
          sort: { type: "string", enum: ["price_asc", "price_desc", "rating"] },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_package_details",
      description: "Full details of one package: itinerary, hotel, transport, spots, dates.",
      parameters: {
        type: "object",
        properties: { packageId: { type: "string" } },
        required: ["packageId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_my_bookings",
      description: "The signed-in traveler's bookings and custom tour requests with their status.",
      parameters: { type: "object", properties: {} },
    },
  },
];

const summarize = (pkg) => ({
  id: String(pkg._id),
  title: pkg.title,
  location: pkg.location,
  category: pkg.category || undefined,
  priceBdt: pkg.priceBdt,
  duration: `${pkg.duration.days}D/${pkg.duration.nights}N`,
  startDate: pkg.startDate || undefined,
  rating: pkg.rating.count ? `${pkg.rating.average}/5 (${pkg.rating.count})` : undefined,
});

async function searchPackages(args = {}) {
  const { packages } = await collections();
  const filter = { isActive: { $ne: false } };
  if (args.category && PACKAGE_CATEGORIES.includes(args.category)) filter.category = args.category;
  if (args.minPriceBdt || args.maxPriceBdt) {
    filter.priceBdt = {};
    if (args.minPriceBdt) filter.priceBdt.$gte = Number(args.minPriceBdt);
    if (args.maxPriceBdt) filter.priceBdt.$lte = Number(args.maxPriceBdt);
  }
  if (args.query) {
    const words = String(args.query).split(/\s+/).filter((w) => w.length > 2).slice(0, 5);
    if (words.length) {
      const pattern = { $regex: words.map(escapeRegex).join("|"), $options: "i" };
      filter.$or = [
        { title: pattern },
        { destinationName: pattern },
        { location: pattern },
        { description: pattern },
        { features: pattern },
        { category: pattern },
      ];
    }
  }
  const sort =
    args.sort === "price_desc" ? { priceBdt: -1 }
    : args.sort === "rating" ? { "rating.average": -1 }
    : args.sort === "price_asc" ? { priceBdt: 1 }
    : { createdAt: -1 };

  let items = (await packages.find(filter).sort(sort).limit(8).toArray()).map(toPackageDTO);
  if (args.maxDays) items = items.filter((p) => !p.duration.days || p.duration.days <= args.maxDays);
  return items.slice(0, 5);
}

async function getPackageDetails({ packageId }) {
  const { packages } = await collections();
  if (!ObjectId.isValid(String(packageId || ""))) return null;
  const pkg = await packages.findOne({ _id: new ObjectId(String(packageId)), isActive: { $ne: false } });
  return pkg ? toPackageDTO(pkg) : null;
}

async function getMyBookings(user) {
  const { bookings } = await collections();
  const items = await bookings.find(ownerFilter(user)).sort({ createdAt: -1 }).limit(10).toArray();
  return items.map(toBookingDTO).map((b) => ({
    code: b.code,
    title: b.type === "custom" ? `Custom: ${(b.custom?.destinations || []).join(", ")}` : b.packageSnapshot?.title,
    status: b.status,
    paymentStatus: b.paymentStatus,
    total: b.totalPrice ? bdt(b.totalPrice) : "quote pending",
    travelDate: b.travelDate,
    guide: b.guide?.name,
  }));
}

/** Runs one tool call; returns [resultForModel, packagesToShow]. */
async function runTool(name, rawArgs, user) {
  let args = {};
  try {
    args = rawArgs ? JSON.parse(rawArgs) : {};
  } catch {
    return [{ error: "Invalid tool arguments" }, []];
  }

  if (name === "search_packages") {
    const found = await searchPackages(args);
    return [found.length ? found.map(summarize) : { result: "No matching packages" }, found];
  }
  if (name === "get_package_details") {
    const pkg = await getPackageDetails(args);
    if (!pkg) return [{ error: "Package not found" }, []];
    const { _id, title, location, description, priceBdt, duration, startDate, endDate,
      features, transport, hotel, spots, itinerary, rating, maxGroupSize } = pkg;
    return [
      { id: String(_id), title, location, description: description?.slice(0, 600), priceBdt,
        duration, startDate, endDate, features, transport, hotel,
        spots: spots.map((s) => s.name), itinerary, rating, maxGroupSize },
      [pkg],
    ];
  }
  if (name === "get_my_bookings") {
    if (!user) return [{ error: "Traveler is not signed in" }, []];
    return [await getMyBookings(user), []];
  }
  return [{ error: `Unknown tool ${name}` }, []];
}

async function callModel(messages) {
  const response = await fetch(`${env.ai.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.ai.apiKey}`,
    },
    body: JSON.stringify({
      model: env.ai.model,
      messages,
      tools: TOOLS,
      tool_choice: "auto",
      temperature: 0.3,
      max_tokens: 500,
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`AI provider error ${response.status}: ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  return data.choices?.[0]?.message;
}

async function runAgent(history, user) {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT + (user ? `\nThe traveler is signed in as ${user.name || "a traveler"}.` : "\nThe traveler is not signed in.") },
    ...history,
  ];
  const shown = new Map();

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const message = await callModel(messages);
    if (!message) throw new Error("Empty AI response");

    if (!message.tool_calls?.length) {
      return { reply: (message.content || "").trim(), packages: [...shown.values()].slice(0, 3) };
    }

    messages.push({ role: "assistant", content: message.content || "", tool_calls: message.tool_calls });
    for (const call of message.tool_calls) {
      const [result, pkgs] = await runTool(call.function?.name, call.function?.arguments, user);
      pkgs.forEach((p) => shown.set(String(p._id), summarizeCard(p)));
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  throw new Error("AI agent exceeded tool rounds");
}

const summarizeCard = (p) => ({
  _id: String(p._id),
  title: p.title,
  location: p.location,
  priceBdt: p.priceBdt,
  image: p.image,
});

// ---------- rule-based fallback (no API key or provider down) ----------

const includesAny = (text, words) => words.some((w) => text.includes(w));

async function fallbackReply(input, user) {
  const q = input.toLowerCase();

  if (includesAny(q, ["my booking", "my trip", "booking status", "আমার বুকিং"])) {
    if (!user) return { reply: "Please sign in and I'll check your bookings.", packages: [] };
    const mine = await getMyBookings(user);
    if (!mine.length) return { reply: "You have no bookings yet. Browse packages or plan a custom tour!", packages: [] };
    return {
      reply: mine.slice(0, 5).map((b) => `• ${b.code} — ${b.title}: ${b.status.replace(/_/g, " ")} (${b.total})`).join("\n"),
      packages: [],
    };
  }
  if (includesAny(q, ["custom", "customize", "own plan", "quote"])) {
    return {
      reply: "Open “Plan a custom tour”, tell us your destinations, dates, group size, hotel and budget. Our team sends a quote with the total cost and what's included. Accept it, we approve, you pay, and we assign your guide.",
      packages: [],
    };
  }
  if (includesAny(q, ["pay", "payment", "bkash", "card", "refund"])) {
    return {
      reply: `After our team approves your booking, a “Pay now” button appears in your dashboard (card via Stripe). For cash/bKash or refunds call ${env.supportPhone}.`,
      packages: [],
    };
  }

  const args = {};
  if (includesAny(q, ["cheap", "budget", "lowest", "low price"])) args.sort = "price_asc";
  if (includesAny(q, ["premium", "luxury", "expensive"])) args.sort = "price_desc";
  if (includesAny(q, ["beach", "sea", "cox"])) args.query = "beach cox sea";
  else if (includesAny(q, ["hill", "mountain", "sajek", "bandarban"])) args.query = "hill sajek bandarban";
  else if (includesAny(q, ["tea", "sylhet", "sreemangal"])) args.query = "tea sylhet sreemangal";
  else if (includesAny(q, ["forest", "sundarban", "mangrove"])) args.query = "sundarban forest";
  else if (!args.sort) args.query = q;

  let found = await searchPackages(args);
  if (!found.length) found = await searchPackages({ sort: args.sort || "rating" });
  if (!found.length) return { reply: "We don't have packages listed right now. Try a custom tour request!", packages: [] };

  const lines = found.slice(0, 3).map((p) => `• ${p.title} (${p.location}) — ${bdt(p.priceBdt)}, ${p.duration.days}D/${p.duration.nights}N`);
  return {
    reply: `Here are some options:\n${lines.join("\n")}\nAsk me about dates, hotels or what's included.`,
    packages: found.slice(0, 3).map(summarizeCard),
  };
}

async function chat(history, user) {
  const lastUser = [...history].reverse().find((m) => m.role === "user")?.content || "";
  if (env.ai.apiKey) {
    try {
      const result = await runAgent(history.slice(-12), user);
      if (result.reply) return { ...result, mode: "ai" };
    } catch (error) {
      console.warn("AI agent failed, using fallback:", error.message);
    }
  }
  return { ...(await fallbackReply(lastUser, user)), mode: "basic" };
}

module.exports = { chat };

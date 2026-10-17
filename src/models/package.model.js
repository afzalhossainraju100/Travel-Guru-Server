// Older packages store duration/spots in a few different shapes; normalize
// them once on the server so every client sees the same structure.
function normalizeDuration(duration) {
  if (duration && typeof duration === "object") {
    return {
      days: Number(duration.days || 0),
      nights: Number(duration.nights || 0),
    };
  }
  if (typeof duration === "string") {
    const [days = 0, nights = 0] = (duration.match(/\d+/g) || []).map(Number);
    return { days, nights };
  }
  return { days: 0, nights: 0 };
}

function normalizeSpots(pkg) {
  const spots = Array.isArray(pkg.spots) ? pkg.spots : [];
  const images = Array.isArray(pkg.spotImages) ? pkg.spotImages : [];
  const normalized = spots
    .map((spot) =>
      typeof spot === "string"
        ? { name: spot, image: images.find((s) => s.name === spot)?.image || "" }
        : { name: spot?.name || "", image: spot?.image || "" },
    )
    .filter((spot) => spot.name);
  return normalized;
}

// "2025-01-15T00:00:00.000Z" / Date → "2025-01-15" (what <input type="date"> uses)
function normalizeDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

const asObject = (value, key) =>
  typeof value === "string" ? { [key]: value } : value && typeof value === "object" ? value : {};

function toPackageDTO(pkg) {
  if (!pkg) return null;
  // eslint-disable-next-line no-unused-vars
  const { spotImages, image2, destinationImage, ...rest } = pkg;
  return {
    ...rest,
    title: pkg.title || "Untitled package",
    destinationName: pkg.destinationName || pkg.title || "",
    location: pkg.location || "",
    category: pkg.category || "",
    description: pkg.description || "",
    image: pkg.image || destinationImage || image2 || "",
    priceBdt: Number(pkg.priceBdt || 0),
    startDate: normalizeDate(pkg.startDate),
    endDate: normalizeDate(pkg.endDate),
    transport: asObject(pkg.transport, "type"),
    hotel: {
      ...asObject(pkg.hotel, "name"),
      amenities: Array.isArray(pkg.hotel?.amenities) ? pkg.hotel.amenities : [],
    },
    duration: normalizeDuration(pkg.duration),
    features: Array.isArray(pkg.features) ? pkg.features : [],
    spots: normalizeSpots(pkg),
    itinerary: Array.isArray(pkg.itinerary) ? pkg.itinerary : [],
    maxGroupSize: Number(pkg.maxGroupSize || 0) || null,
    isActive: pkg.isActive !== false,
    rating: {
      average: Number(pkg.rating?.average || 0),
      count: Number(pkg.rating?.count || 0),
    },
  };
}

const PACKAGE_CATEGORIES = [
  "beach",
  "hill",
  "forest",
  "tea-garden",
  "river",
  "heritage",
  "city",
  "adventure",
];

module.exports = { toPackageDTO, PACKAGE_CATEGORIES };

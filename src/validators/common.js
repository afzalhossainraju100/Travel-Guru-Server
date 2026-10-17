const { z } = require("zod");

const text = (max = 200) => z.string().trim().max(max);
const requiredText = (max = 200, label = "This field") =>
  z.string().trim().min(1, `${label} is required`).max(max);

const isHttpUrl = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

// Empty string allowed, otherwise must be http(s).
// Note: zod applies .default() even inside .optional(), so partial-update
// schemas must use the variants without defaults (httpUrl, list).
const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => v === "" || isHttpUrl(v), "Must be a valid http(s) URL");
const optionalUrl = httpUrl.default("");

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const idParams = z.object({ id: objectId });

const isoDate = z.iso.date("Use YYYY-MM-DD date format");

const list = (maxItems = 30, maxLen = 120) =>
  z.array(text(maxLen).min(1)).max(maxItems);
const stringList = (maxItems, maxLen) => list(maxItems, maxLen).default([]);

const phone = text(30).refine(
  (v) => v === "" || /^[+\d][\d\s-]{5,}$/.test(v),
  "Enter a valid phone number",
);

const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(12),
};

module.exports = {
  z,
  text,
  requiredText,
  httpUrl,
  optionalUrl,
  objectId,
  idParams,
  isoDate,
  list,
  stringList,
  phone,
  pagination,
};

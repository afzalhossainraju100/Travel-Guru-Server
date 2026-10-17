const { badRequest } = require("../utils/http");

const formatIssues = (issues) =>
  issues.map((issue) => ({
    field: issue.path.join("."),
    message: issue.message,
  }));

/**
 * validate({ body, query, params }) — each a zod schema.
 * Parsed values replace req.body / req.params; query goes to req.validatedQuery
 * because req.query is read-only in Express 5.
 */
const validate =
  ({ body, query, params } = {}) =>
  (req, res, next) => {
    const run = (schema, value) => {
      const result = schema.safeParse(value ?? {});
      if (!result.success) {
        const details = formatIssues(result.error.issues);
        throw badRequest(details[0]?.message || "Invalid request", details);
      }
      return result.data;
    };

    if (params) req.params = run(params, req.params);
    if (query) req.validatedQuery = run(query, req.query);
    if (body) req.body = run(body, req.body);
    next();
  };

module.exports = validate;

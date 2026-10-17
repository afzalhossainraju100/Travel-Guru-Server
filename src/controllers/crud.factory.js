const { collections } = require("../models/collections");
const { notFound, toObjectId } = require("../utils/http");

/**
 * Basic list/get/create/update/delete handlers for simple admin-managed
 * collections (blogs, guides). Bodies are validated by the routes.
 */
function crudController(collectionName, { label, sort = { createdAt: -1 }, listFilter = () => ({}) }) {
  const col = async () => (await collections())[collectionName];

  return {
    async list(req, res) {
      const items = await (await col()).find(listFilter(req)).sort(sort).limit(500).toArray();
      res.json({ items });
    },

    async get(req, res) {
      const item = await (await col()).findOne({ _id: toObjectId(req.params.id) });
      if (!item) throw notFound(`${label} not found`);
      res.json({ item });
    },

    async create(req, res) {
      const now = new Date();
      const doc = { ...req.body, createdBy: req.user._id, createdAt: now, updatedAt: now };
      const { insertedId } = await (await col()).insertOne(doc);
      res.status(201).json({ item: { ...doc, _id: insertedId } });
    },

    async update(req, res) {
      const item = await (await col()).findOneAndUpdate(
        { _id: toObjectId(req.params.id) },
        { $set: { ...req.body, updatedAt: new Date() } },
        { returnDocument: "after" },
      );
      if (!item) throw notFound(`${label} not found`);
      res.json({ item });
    },

    async remove(req, res) {
      const result = await (await col()).deleteOne({ _id: toObjectId(req.params.id) });
      if (!result.deletedCount) throw notFound(`${label} not found`);
      res.json({ deleted: true });
    },
  };
}

module.exports = crudController;

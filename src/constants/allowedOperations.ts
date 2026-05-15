/**
 * Centralized operation metadata keeps security policy explicit.
 * Using `as const` teaches literal inference and enables a narrow union type.
 */
export const ALLOWED_READ_OPERATIONS = [
  "find",
  "findOne",
  "aggregate",
  "countDocuments",
] as const;

export const BLOCKED_WRITE_OPERATIONS = [
  "deleteMany",
  "deleteOne",
  "updateMany",
  "updateOne",
  "replaceOne",
  "insertOne",
  "drop",
  "createIndex",
  "bulkWrite",
  "findOneAndDelete",
  "findOneAndUpdate",
] as const;

export type AllowedReadOperation = (typeof ALLOWED_READ_OPERATIONS)[number];
export type BlockedWriteOperation = (typeof BLOCKED_WRITE_OPERATIONS)[number];

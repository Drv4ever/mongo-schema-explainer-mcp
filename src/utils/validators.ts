import { z } from "zod";

import { ALLOWED_READ_OPERATIONS } from "../constants/allowedOperations.js";
import { isCollectionName } from "./typeHelpers.js";

const bsonLikeValueSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(bsonLikeValueSchema),
    z.record(z.string(), bsonLikeValueSchema),
  ])
);

export const collectionNameSchema = z
  .string()
  .min(1)
  .refine(isCollectionName, "Collection name contains unsupported characters");

export const listCollectionsInputSchema = z.object({
  includeSample: z.boolean().default(false),
});

export const getSchemaInputSchema = z.object({
  collection: collectionNameSchema,
  sampleSize: z.coerce.number().int().min(1).max(50).optional(),
  refresh: z.boolean().default(false),
});

export const runSafeQueryInputSchema = z.object({
  operation: z.enum(ALLOWED_READ_OPERATIONS),
  collection: collectionNameSchema,
  query: z.record(z.string(), bsonLikeValueSchema).default({}),
  projection: z.record(z.string(), z.union([z.literal(0), z.literal(1)])).optional(),
  sort: z.record(z.string(), z.union([z.literal(-1), z.literal(1)])).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  skip: z.coerce.number().int().min(0).max(10_000).optional(),
  pipeline: z.array(z.record(z.string(), bsonLikeValueSchema)).max(20).optional(),
});

export type ListCollectionsInput = z.infer<typeof listCollectionsInputSchema>;
export type GetSchemaInput = z.infer<typeof getSchemaInputSchema>;
export type RunSafeQueryInput = z.infer<typeof runSafeQueryInputSchema>;

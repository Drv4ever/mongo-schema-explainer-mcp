import { getCachedSchema, getCollectionIndexes, getCollectionStatistics, getDatabase, setCachedSchema } from "../db/mongo.js";
import type { AppContext, CollectionSchema } from "../types/schema.js";
import { inferSchemaFromDocuments } from "../utils/schemaInferer.js";
import type { GetSchemaInput } from "../utils/validators.js";

/**
 * Core workflow:
 * 1. Load a bounded sample of real documents.
 * 2. Merge observed types recursively.
 * 3. Return schema + metadata useful for AI agents and humans.
 */
export async function getSchema(
  input: Readonly<GetSchemaInput>,
  context: AppContext
): Promise<CollectionSchema> {
  if (context.schemaCacheEnabled && !input.refresh) {
    const cached = getCachedSchema(input.collection);

    if (cached) {
      return {
        ...cached,
        cache: {
          hit: true,
          ttlMs: context.schemaCacheTtlMs,
        },
      };
    }
  }

  const db = await getDatabase();
  const sampleSize = Math.min(input.sampleSize ?? context.sampleSize, context.maxQueryLimit);
  const collection = db.collection(input.collection);
  const [documents, stats, indexes] = await Promise.all([
    collection.aggregate([{ $sample: { size: sampleSize } }]).toArray(),
    getCollectionStatistics(input.collection),
    getCollectionIndexes(input.collection),
  ]);

  const schema = inferSchemaFromDocuments(
    input.collection,
    documents,
    false,
    context.schemaCacheTtlMs,
    stats,
    indexes
  );

  setCachedSchema(input.collection, schema, context);
  return schema;
}

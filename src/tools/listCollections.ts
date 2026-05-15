import { getDatabase, serializeDocument } from "../db/mongo.js";
import type { ListCollectionsResult } from "../types/schema.js";
import type { ListCollectionsInput } from "../utils/validators.js";

/**
 * This tool is intentionally conservative: one sample document at most, and
 * only when the caller opts in. Agents often need names/counts first.
 */
export async function listCollections(
  input: Readonly<ListCollectionsInput>
): Promise<ListCollectionsResult> {
  const db = await getDatabase();
  const collections = await db.listCollections().toArray();

  const summaries = await Promise.all(
    collections.map(async ({ name }) => {
      const collection = db.collection(name);
      const count = await collection.countDocuments();

      if (!input.includeSample) {
        return {
          name,
          count,
        };
      }

      const sampleDocument = await collection.findOne({});

      return sampleDocument
        ? {
            name,
            count,
            sampleDocument: serializeDocument(sampleDocument),
          }
        : {
            name,
            count,
          };
    })
  );

  return { collections: summaries };
}

import type { Document } from "mongodb";

import { getDatabase, serializeDocument } from "../db/mongo.js";
import type { AppContext, SafeQueryResult } from "../types/schema.js";
import {
  resolveSafeLimit,
  sanitizeAggregatePipeline,
  sanitizeForSafeRead,
} from "../utils/safeOperations.js";
import type { RunSafeQueryInput } from "../utils/validators.js";

function durationMs(startTime: bigint): number {
  return Number(process.hrtime.bigint() - startTime) / 1_000_000;
}

/**
 * Discriminated behavior is keyed by `operation`. Each branch remains small,
 * which makes both runtime behavior and compile-time narrowing easy to follow.
 */
export async function runSafeQuery(
  input: Readonly<RunSafeQueryInput>,
  context: AppContext
): Promise<SafeQueryResult> {
  const db = await getDatabase();
  const collection = db.collection(input.collection);
  const startTime = process.hrtime.bigint();
  const safeLimit = resolveSafeLimit(input.limit, context);

  switch (input.operation) {
    case "find": {
      const cursor = collection
        .find(sanitizeForSafeRead(input.query))
        .limit(safeLimit)
        .skip(input.skip ?? 0);

      if (input.projection) {
        cursor.project(input.projection);
      }

      if (input.sort) {
        cursor.sort(input.sort);
      }

      const documents = await cursor.toArray();

      return {
        meta: {
          operation: input.operation,
          collection: input.collection,
          durationMs: Number(durationMs(startTime).toFixed(2)),
          returnedCount: documents.length,
          truncated: documents.length >= safeLimit,
        },
        documents: documents.map((document) => serializeDocument(document as Document)),
      };
    }

    case "findOne": {
      const options = {
        ...(input.projection ? { projection: input.projection } : {}),
        ...(input.sort ? { sort: input.sort } : {}),
      };
      const document = await collection.findOne(
        sanitizeForSafeRead(input.query),
        options
      );

      return {
        meta: {
          operation: input.operation,
          collection: input.collection,
          durationMs: Number(durationMs(startTime).toFixed(2)),
          returnedCount: document ? 1 : 0,
          truncated: false,
        },
        document: document ? serializeDocument(document as Document) : null,
      };
    }

    case "aggregate": {
      const pipeline = sanitizeAggregatePipeline(
        input.pipeline?.map((stage) => sanitizeForSafeRead(stage)) ?? []
      );
      const documents = await collection.aggregate(pipeline).limit(safeLimit).toArray();

      return {
        meta: {
          operation: input.operation,
          collection: input.collection,
          durationMs: Number(durationMs(startTime).toFixed(2)),
          returnedCount: documents.length,
          truncated: documents.length >= safeLimit,
        },
        documents: documents.map((document) => serializeDocument(document as Document)),
      };
    }

    case "countDocuments": {
      const count = await collection.countDocuments(sanitizeForSafeRead(input.query), {
        limit: safeLimit,
        ...(input.skip !== undefined ? { skip: input.skip } : {}),
      });

      return {
        meta: {
          operation: input.operation,
          collection: input.collection,
          durationMs: Number(durationMs(startTime).toFixed(2)),
          returnedCount: 1,
          truncated: false,
        },
        count,
      };
    }
  }
}

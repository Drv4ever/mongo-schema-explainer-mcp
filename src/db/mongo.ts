import {
  MongoClient,
  ServerApiVersion,
  type Db,
  type Document,
} from "mongodb";

import { env } from "../config/env.js";
import type {
  AppContext,
  CacheEntry,
  CollectionSchema,
  CollectionStatsSummary,
} from "../types/schema.js";
import {
  normalizeNumericRecord,
  redactSensitiveData,
  toJsonSafeValue,
} from "../utils/typeHelpers.js";

let clientPromise: Promise<MongoClient> | undefined;
const schemaCache = new Map<string, CacheEntry<CollectionSchema>>();

async function createClient(): Promise<MongoClient> {
  const client = new MongoClient(env.MONGODB_URI, {
    serverApi: ServerApiVersion.v1,
  });

  await client.connect();
  return client;
}

export async function getMongoClient(): Promise<MongoClient> {
  clientPromise ??= createClient();
  return clientPromise;
}

export async function getDatabase(): Promise<Db> {
  const client = await getMongoClient();
  return client.db(env.DATABASE_NAME);
}

export function getCachedSchema(collection: string): CollectionSchema | null {
  const cacheEntry = schemaCache.get(collection);

  if (!cacheEntry) {
    return null;
  }

  if (Date.now() > cacheEntry.expiresAt) {
    schemaCache.delete(collection);
    return null;
  }

  return cacheEntry.value;
}

export function setCachedSchema(
  collection: string,
  schema: CollectionSchema,
  context: AppContext
): void {
  if (!context.schemaCacheEnabled) {
    return;
  }

  schemaCache.set(collection, {
    value: schema,
    expiresAt: Date.now() + context.schemaCacheTtlMs,
  });
}

export async function getCollectionStatistics(
  collectionName: string
): Promise<CollectionStatsSummary> {
  const db = await getDatabase();
  const documentCount = await db.collection(collectionName).countDocuments();

  try {
    /**
     * `collStats` can be restricted in some hosted environments. We degrade
     * gracefully instead of failing the entire schema request.
     */
    const stats = await db.command({ collStats: collectionName });

    return {
      documentCount,
      ...(typeof stats.avgObjSize === "number"
        ? { avgObjSizeBytes: stats.avgObjSize }
        : {}),
      ...(typeof stats.storageSize === "number"
        ? { storageSizeBytes: stats.storageSize }
        : {}),
      ...(typeof stats.totalIndexSize === "number"
        ? { totalIndexSizeBytes: stats.totalIndexSize }
        : {}),
    };
  } catch {
    return { documentCount };
  }
}

export async function getCollectionIndexes(collectionName: string) {
  const db = await getDatabase();
  const indexes = await db.collection(collectionName).indexes();

  return indexes.map((index) => ({
    name: index.name ?? "unnamed_index",
    key: normalizeNumericRecord(index.key as Record<string, unknown>),
    unique: Boolean(index.unique),
    sparse: Boolean(index.sparse),
  }));
}

export function serializeDocument<TDocument extends Document>(
  document: TDocument
): Record<string, unknown> {
  return redactSensitiveData(
    toJsonSafeValue(document)
  ) as Record<string, unknown>;
}

export async function closeMongoConnection(): Promise<void> {
  if (!clientPromise) {
    return;
  }

  const client = await clientPromise;
  await client.close();
  clientPromise = undefined;
}

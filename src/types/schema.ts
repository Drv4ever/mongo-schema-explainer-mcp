import type { Document, ObjectId } from "mongodb";

import type { AllowedReadOperation } from "../constants/allowedOperations.js";

/**
 * Brand pattern: the runtime value is still a string, but TypeScript can
 * distinguish validated collection names from arbitrary user input.
 */
export type Brand<TValue, TName extends string> = TValue & {
  readonly __brand: TName;
};

export type CollectionName = Brand<string, "CollectionName">;

/**
 * Deep readonly is useful for server responses and cache entries because callers
 * should not mutate data they did not create.
 */
export type ReadonlyDeep<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends Date | ObjectId
    ? T
    : T extends readonly (infer TItem)[]
      ? ReadonlyArray<ReadonlyDeep<TItem>>
      : T extends object
        ? { readonly [TKey in keyof T]: ReadonlyDeep<T[TKey]> }
        : T;

export type PrimitiveFieldType =
  | "string"
  | "number"
  | "boolean"
  | "null"
  | "date"
  | "objectId"
  | "unknown";

export type ArrayFieldType = `array<${string}>`;
export type FieldTypeLabel = PrimitiveFieldType | "object" | ArrayFieldType | string;

export interface SchemaField {
  readonly name: string;
  readonly type: FieldTypeLabel;
  readonly nullable: boolean;
  readonly confidence: number;
  readonly observedIn: number;
  readonly children?: ReadonlyArray<SchemaField>;
}

export interface CollectionSchema {
  readonly collection: string;
  readonly sampleSize: number;
  readonly generatedAt: string;
  readonly cache: {
    readonly hit: boolean;
    readonly ttlMs: number;
  };
  readonly fields: ReadonlyArray<SchemaField>;
  readonly indexes: ReadonlyArray<CollectionIndexSummary>;
  readonly stats: CollectionStatsSummary;
  readonly exports: {
    readonly typescript: string;
    readonly mongoose: string;
  };
}

export interface CollectionStatsSummary {
  readonly documentCount: number;
  readonly avgObjSizeBytes?: number;
  readonly storageSizeBytes?: number;
  readonly totalIndexSizeBytes?: number;
}

export interface CollectionIndexSummary {
  readonly name: string;
  readonly key: Readonly<Record<string, 1 | -1 | "text" | "hashed" | "2dsphere">>;
  readonly unique: boolean;
  readonly sparse: boolean;
}

export interface CollectionSummary {
  readonly name: string;
  readonly count: number;
  readonly sampleDocument?: Readonly<Record<string, unknown>>;
}

export interface ListCollectionsResult {
  readonly collections: ReadonlyArray<CollectionSummary>;
}

export interface SafeQueryExecutionMeta {
  readonly operation: AllowedReadOperation;
  readonly collection: string;
  readonly durationMs: number;
  readonly returnedCount: number;
  readonly truncated: boolean;
}

export interface SafeQueryResult<TDocument extends Document = Document> {
  readonly meta: SafeQueryExecutionMeta;
  readonly documents?: ReadonlyArray<TDocument>;
  readonly document?: TDocument | null;
  readonly count?: number;
}

export interface Logger {
  readonly debug: (message: string, context?: Readonly<Record<string, unknown>>) => void;
  readonly info: (message: string, context?: Readonly<Record<string, unknown>>) => void;
  readonly warn: (message: string, context?: Readonly<Record<string, unknown>>) => void;
  readonly error: (
    message: string,
    context?: Readonly<Record<string, unknown>>,
    error?: unknown
  ) => void;
}

export interface CacheEntry<TValue> {
  readonly value: TValue;
  readonly expiresAt: number;
}

export interface AppContext {
  readonly sampleSize: number;
  readonly maxQueryLimit: number;
  readonly schemaCacheEnabled: boolean;
  readonly schemaCacheTtlMs: number;
  readonly logger: Logger;
}

/**
 * Internal tree nodes are richer than the public schema field type because they
 * keep merge bookkeeping information.
 */
export interface SchemaNode {
  readonly name: string;
  typeNames: Set<string>;
  observedIn: number;
  nullable: boolean;
  children: Map<string, SchemaNode>;
  arrayItemNode?: SchemaNode;
}

/**
 * Conditional type example: useful when a helper wants the element type of an
 * array or the type itself otherwise.
 */
export type ArrayElement<TValue> = TValue extends readonly (infer TItem)[]
  ? TItem
  : TValue;

import { ObjectId } from "mongodb";

import type { CollectionName } from "../types/schema.js";

const REDACTED_PLACEHOLDER = "[REDACTED]";
const SENSITIVE_FIELD_NAMES = new Set([
  "password",
  "passwordHash",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "apiKey",
  "privateKey",
  "authorization",
  "cookie",
  "session",
  "sessionId",
]);

/**
 * A compact collection of reusable runtime predicates.
 * These functions are intentionally tiny because type guards work best when
 * each guard answers one narrow question.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === "[object Object]";
}

export function isObjectId(value: unknown): value is ObjectId {
  return value instanceof ObjectId;
}

export function isDate(value: unknown): value is Date {
  return value instanceof Date;
}

export function isCollectionName(value: string): value is CollectionName {
  /**
   * Mongo collection names have nuanced rules, but this allowlist blocks the
   * most dangerous path-like and operator-like inputs while remaining practical.
   */
  return /^[a-zA-Z0-9._-]+$/.test(value) && !value.startsWith("system.");
}

export function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

function isSensitiveFieldName(fieldName: string): boolean {
  return SENSITIVE_FIELD_NAMES.has(fieldName) || fieldName.toLowerCase().includes("password");
}

export function toJsonSafeValue(value: unknown): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }

  if (isObjectId(value)) {
    return value.toHexString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => toJsonSafeValue(item));
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [
        key,
        toJsonSafeValue(nestedValue),
      ])
    );
  }

  return value;
}

export function redactSensitiveData(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item));
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [
        key,
        isSensitiveFieldName(key)
          ? REDACTED_PLACEHOLDER
          : redactSensitiveData(nestedValue),
      ])
    );
  }

  return value;
}

export function normalizeNumericRecord(
  value: Record<string, unknown>
): Record<string, 1 | -1 | "text" | "hashed" | "2dsphere"> {
  const normalized: Record<string, 1 | -1 | "text" | "hashed" | "2dsphere"> = {};

  for (const [key, rawValue] of Object.entries(value)) {
    if (
      rawValue === 1 ||
      rawValue === -1 ||
      rawValue === "text" ||
      rawValue === "hashed" ||
      rawValue === "2dsphere"
    ) {
      normalized[key] = rawValue;
    }
  }

  return normalized;
}

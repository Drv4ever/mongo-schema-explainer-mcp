import type { Document } from "mongodb";

import {
  ALLOWED_READ_OPERATIONS,
  BLOCKED_WRITE_OPERATIONS,
  type AllowedReadOperation,
} from "../constants/allowedOperations.js";
import type { AppContext } from "../types/schema.js";
import { isPlainObject } from "./typeHelpers.js";

const BLOCKED_OPERATOR_NAMES = new Set(["$where", "$function", "$accumulator"]);
const BLOCKED_LITERAL_VALUES = ["function", "=>", "eval(", "new Function("];
const ALLOWED_AGGREGATION_STAGES = new Set([
  "$match",
  "$project",
  "$sort",
  "$limit",
  "$skip",
  "$count",
  "$group",
  "$unwind",
  "$facet",
  "$lookup",
  "$addFields",
]);

export function isAllowedReadOperation(
  value: string
): value is AllowedReadOperation {
  return (ALLOWED_READ_OPERATIONS as readonly string[]).includes(value);
}

export function assertReadOnlyOperation(value: string): asserts value is AllowedReadOperation {
  if (isAllowedReadOperation(value)) {
    return;
  }

  if ((BLOCKED_WRITE_OPERATIONS as readonly string[]).includes(value)) {
    throw new Error(`Operation "${value}" is blocked because it can mutate data.`);
  }

  throw new Error(`Operation "${value}" is not part of the read-only allowlist.`);
}

/**
 * Recursively inspect arbitrary user input. The goal is not to "parse BSON";
 * the goal is to reject risky constructs before MongoDB ever sees them.
 */
export function sanitizeForSafeRead<TValue>(
  value: TValue,
  path = "root"
): TValue {
  if (typeof value === "string") {
    for (const blockedSnippet of BLOCKED_LITERAL_VALUES) {
      if (value.includes(blockedSnippet)) {
        throw new Error(`Unsafe JavaScript-like string detected at ${path}.`);
      }
    }

    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item, index) =>
      sanitizeForSafeRead(item, `${path}[${index}]`)
    ) as TValue;
  }

  if (isPlainObject(value)) {
    const entries = Object.entries(value).map(([key, nestedValue]) => {
      if (BLOCKED_OPERATOR_NAMES.has(key)) {
        throw new Error(`Operator "${key}" is not allowed in safe queries.`);
      }

      return [key, sanitizeForSafeRead(nestedValue, `${path}.${key}`)];
    });

    return Object.fromEntries(entries) as TValue;
  }

  return value;
}

export function sanitizeAggregatePipeline(
  pipeline: ReadonlyArray<Document>
): Document[] {
  return pipeline.map((stage, index) => {
    const stageEntries = Object.entries(stage);

    if (stageEntries.length !== 1) {
      throw new Error(`Aggregation stage at index ${index} must contain exactly one operator.`);
    }

    const firstEntry = stageEntries[0];

    if (!firstEntry) {
      throw new Error(`Aggregation stage at index ${index} is empty.`);
    }

    const [operatorName, operatorValue] = firstEntry;

    if (!ALLOWED_AGGREGATION_STAGES.has(operatorName)) {
      throw new Error(`Aggregation stage "${operatorName}" is not allowed.`);
    }

    return {
      [operatorName]: sanitizeForSafeRead(operatorValue, `pipeline[${index}]`),
    };
  });
}

export function resolveSafeLimit(
  requestedLimit: number | undefined,
  context: AppContext
): number {
  return Math.min(requestedLimit ?? context.maxQueryLimit, context.maxQueryLimit);
}

import { ObjectId, type Document } from "mongodb";

import type {
  ArrayElement,
  CollectionSchema,
  CollectionStatsSummary,
  SchemaField,
  SchemaNode,
} from "../types/schema.js";
import { isDate, isObjectId, isPlainObject } from "./typeHelpers.js";

type InferableValue =
  | string
  | number
  | boolean
  | null
  | Date
  | ObjectId
  | readonly unknown[]
  | Record<string, unknown>
  | undefined;

/**
 * Purpose:
 * Infer a human-readable field type from a runtime MongoDB value.
 *
 * TS concepts:
 * - literal unions for the return value
 * - narrow type guards for safe branching
 * - recursive handling delegated to sibling helpers for composability
 */
export function inferFieldType(value: InferableValue): string {
  if (value === null) {
    return "null";
  }

  if (value === undefined) {
    return "unknown";
  }

  if (isDate(value)) {
    return "date";
  }

  if (isObjectId(value)) {
    return "objectId";
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "array<unknown>";
    }

    const itemTypes = new Set(value.map((item) => inferFieldType(item as InferableValue)));
    return `array<${sortAndJoinTypes(itemTypes)}>`;
  }

  if (isPlainObject(value)) {
    return "object";
  }

  switch (typeof value) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "unknown";
  }
}

function createSchemaNode(name: string): SchemaNode {
  return {
    name,
    typeNames: new Set<string>(),
    observedIn: 0,
    nullable: false,
    children: new Map<string, SchemaNode>(),
  };
}

function ensureArrayItemNode(node: SchemaNode): SchemaNode {
  if (!node.arrayItemNode) {
    node.arrayItemNode = createSchemaNode(`${node.name}[]`);
  }

  return node.arrayItemNode;
}

function recordObservation(
  node: SchemaNode,
  value: InferableValue,
  documentCounterIncrement: number
): void {
  node.observedIn += documentCounterIncrement;

  if (value === null) {
    node.nullable = true;
    node.typeNames.add("null");
    return;
  }

  const inferredType = inferFieldType(value);
  node.typeNames.add(inferredType);

  if (Array.isArray(value)) {
    const itemNode = ensureArrayItemNode(node);

    for (const item of value) {
      recordObservation(itemNode, item as InferableValue, 0);
    }

    return;
  }

  if (isObjectId(value) || isDate(value)) {
    return;
  }

  if (isPlainObject(value)) {
    for (const [childName, childValue] of Object.entries(value)) {
      const childNode = node.children.get(childName) ?? createSchemaNode(childName);
      node.children.set(childName, childNode);
      recordObservation(childNode, childValue as InferableValue, 1);
    }
  }
}

function markMissingFieldsAsNullable(
  rootNodes: Map<string, SchemaNode>,
  document: Document
): void {
  for (const [fieldName, node] of rootNodes.entries()) {
    if (!(fieldName in document)) {
      node.nullable = true;
    }
  }
}

function sortAndJoinTypes(typeNames: Iterable<string>): string {
  return [...new Set(typeNames)].sort((left, right) => left.localeCompare(right)).join(" | ");
}

function getArrayItemType(node: SchemaNode): string {
  if (!node.arrayItemNode) {
    return "unknown";
  }

  const itemTypes = [...node.arrayItemNode.typeNames].flatMap((typeName) => {
    if (typeName.startsWith("array<")) {
      return [typeName];
    }

    if (typeName === "object") {
      return ["object"];
    }

    if (typeName === "null") {
      return ["null"];
    }

    return [typeName];
  });

  return sortAndJoinTypes(itemTypes);
}

function buildSchemaField(node: SchemaNode, sampleSize: number): SchemaField {
  const sortedTypes = [...node.typeNames].sort((left, right) => left.localeCompare(right));
  const hasArrayType = sortedTypes.includes("array<unknown>") || sortedTypes.some((typeName) => typeName.startsWith("array<"));

  let fieldType = sortAndJoinTypes(
    sortedTypes.map((typeName) => {
      if (typeName.startsWith("array<")) {
        return `array<${getArrayItemType(node)}>`;
      }

      return typeName;
    })
  );

  if (node.children.size > 0 && fieldType === "") {
    fieldType = "object";
  }

  if (hasArrayType && node.arrayItemNode && node.arrayItemNode.children.size > 0) {
    fieldType = `array<${getArrayItemType(node)}>`;
  }

  const children = node.children.size
    ? [...node.children.values()]
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((childNode) => buildSchemaField(childNode, sampleSize))
    : node.arrayItemNode?.children.size
      ? [
          {
            name: "[]",
            type: "object",
            nullable: false,
            confidence: Number((node.observedIn / Math.max(sampleSize, 1)).toFixed(2)),
            observedIn: node.observedIn,
            children: [...node.arrayItemNode.children.values()]
              .sort((left, right) => left.name.localeCompare(right.name))
              .map((childNode) => buildSchemaField(childNode, sampleSize)),
          } satisfies SchemaField,
        ]
      : undefined;

  const baseField = {
    name: node.name,
    type: fieldType || "unknown",
    nullable: node.nullable,
    confidence: Number((node.observedIn / Math.max(sampleSize, 1)).toFixed(2)),
    observedIn: node.observedIn,
  };

  return children ? { ...baseField, children } : baseField;
}

function toTypeScriptType(field: SchemaField): string {
  if (field.children?.length && field.type === "object") {
    return `{ ${field.children
      .map((child) => `${JSON.stringify(child.name)}${child.nullable ? "?" : ""}: ${toTypeScriptType(child)};`)
      .join(" ")} }`;
  }

  if (field.type.startsWith("array<")) {
    const inner = field.type.slice("array<".length, -1);
    return `${normalizeTypeName(inner)}[]`;
  }

  return normalizeTypeName(field.type);
}

function normalizeTypeName(typeName: string): string {
  return typeName
    .replace(/\bobjectId\b/g, "string")
    .replace(/\bdate\b/g, "Date")
    .replace(/\bunknown\b/g, "unknown");
}

function fieldToMongoose(field: SchemaField, indentLevel: number): string {
  const indent = "  ".repeat(indentLevel);

  if (field.type.startsWith("array<")) {
    if (field.children?.length && field.children[0]?.name === "[]") {
      const nested = field.children[0].children ?? [];
      return `${indent}${field.name}: [{\n${nested
        .map((child) => fieldToMongoose(child, indentLevel + 1))
        .join(",\n")}\n${indent}}]`;
    }

    return `${indent}${field.name}: [${mongoosePrimitive(field.type.slice(6, -1))}]`;
  }

  if (field.type === "object" && field.children?.length) {
    return `${indent}${field.name}: {\n${field.children
      .map((child) => fieldToMongoose(child, indentLevel + 1))
      .join(",\n")}\n${indent}}`;
  }

  return `${indent}${field.name}: ${mongoosePrimitive(field.type)}`;
}

function mongoosePrimitive(typeName: string): string {
  if (typeName.includes("|")) {
    return "Schema.Types.Mixed";
  }

  switch (typeName) {
    case "string":
      return "String";
    case "number":
      return "Number";
    case "boolean":
      return "Boolean";
    case "date":
      return "Date";
    case "objectId":
      return "Schema.Types.ObjectId";
    case "null":
    case "unknown":
      return "Schema.Types.Mixed";
    default:
      return "Schema.Types.Mixed";
  }
}

export function exportSchemaAsTypeScript(
  collectionName: string,
  fields: ReadonlyArray<SchemaField>
): string {
  const interfaceName = `${toPascalCase(collectionName)}Document`;

  return `export interface ${interfaceName} {\n${fields
    .map(
      (field) =>
        `  ${JSON.stringify(field.name)}${field.nullable ? "?" : ""}: ${toTypeScriptType(field)};`
    )
    .join("\n")}\n}`;
}

export function exportSchemaAsMongoose(
  collectionName: string,
  fields: ReadonlyArray<SchemaField>
): string {
  const modelName = toPascalCase(collectionName);

  return `import { Schema, model } from "mongoose";\n\nconst ${modelName}Schema = new Schema({\n${fields
    .map((field) => fieldToMongoose(field, 1))
    .join(",\n")}\n});\n\nexport const ${modelName}Model = model("${modelName}", ${modelName}Schema);`;
}

function toPascalCase(value: string): string {
  return value
    .split(/[^a-zA-Z0-9]/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join("");
}

/**
 * Generic return type example:
 * callers can keep their own document subtype when they already know it.
 */
export function inferSchemaFromDocuments<TDocument extends Document>(
  collectionName: string,
  documents: readonly TDocument[],
  cacheHit: boolean,
  ttlMs: number,
  stats: CollectionStatsSummary,
  indexes: CollectionSchema["indexes"]
): CollectionSchema {
  const rootNodes = new Map<string, SchemaNode>();

  for (const document of documents) {
    markMissingFieldsAsNullable(rootNodes, document);

    for (const [fieldName, fieldValue] of Object.entries(document)) {
      const node = rootNodes.get(fieldName) ?? createSchemaNode(fieldName);
      rootNodes.set(fieldName, node);
      recordObservation(node, fieldValue as ArrayElement<TDocument[keyof TDocument]> as InferableValue, 1);
    }
  }

  const fields = [...rootNodes.values()]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((node) => buildSchemaField(node, documents.length));

  return {
    collection: collectionName,
    sampleSize: documents.length,
    generatedAt: new Date().toISOString(),
    cache: {
      hit: cacheHit,
      ttlMs,
    },
    fields,
    indexes,
    stats,
    exports: {
      typescript: exportSchemaAsTypeScript(collectionName, fields),
      mongoose: exportSchemaAsMongoose(collectionName, fields),
    },
  };
}

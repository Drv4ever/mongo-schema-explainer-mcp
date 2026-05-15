#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { env } from "./config/env.js";
import { closeMongoConnection, getMongoClient } from "./db/mongo.js";
import { getSchema } from "./tools/getSchema.js";
import { listCollections } from "./tools/listCollections.js";
import { runSafeQuery } from "./tools/runSafeQuery.js";
import type { AppContext, Logger } from "./types/schema.js";
import { assertReadOnlyOperation } from "./utils/safeOperations.js";
import {
  getSchemaInputSchema,
  listCollectionsInputSchema,
  runSafeQueryInputSchema,
} from "./utils/validators.js";

type LogLevel = "debug" | "info" | "warn" | "error";

const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function createLogger(level: LogLevel): Logger {
  const minimumLevel = LOG_LEVEL_ORDER[level];

  const write =
    (currentLevel: LogLevel) =>
    (message: string, context?: Readonly<Record<string, unknown>>, error?: unknown) => {
      if (LOG_LEVEL_ORDER[currentLevel] < minimumLevel) {
        return;
      }

      const payload = {
        level: currentLevel,
        message,
        time: new Date().toISOString(),
        ...(context ? { context } : {}),
        ...(error instanceof Error
          ? {
              error: {
                name: error.name,
                message: error.message,
                stack: error.stack,
              },
            }
          : error
            ? { error }
            : {}),
      };

      /**
       * stdio MCP servers must reserve stdout for protocol messages.
       * Human-readable logs therefore go to stderr.
       */
      console.error(JSON.stringify(payload));
    };

  return {
    debug: write("debug"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
  };
}

const logger = createLogger(env.LOG_LEVEL);

const appContext: AppContext = {
  sampleSize: env.SCHEMA_SAMPLE_SIZE,
  maxQueryLimit: env.SAFE_QUERY_MAX_LIMIT,
  schemaCacheEnabled: env.ENABLE_SCHEMA_CACHE,
  schemaCacheTtlMs: env.SCHEMA_CACHE_TTL_MS,
  logger,
};

function createTextAndJsonResult<TData extends object>(data: TData) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
    structuredContent: data as Record<string, unknown>,
  };
}

function createServer(context: AppContext): McpServer {
  const server = new McpServer({
    name: "mongo-schema-explainer-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "list_collections",
    {
      title: "List Collections",
      description:
        "List MongoDB collections with document counts and an optional sample document.",
      inputSchema: {
        includeSample: z.boolean().default(false),
      },
      outputSchema: {
        collections: z.array(
          z.object({
            name: z.string(),
            count: z.number(),
            sampleDocument: z.record(z.string(), z.unknown()).optional(),
          })
        ),
      },
    },
    async (args) => {
      const parsedInput = listCollectionsInputSchema.parse(args);
      context.logger.info("Executing list_collections", parsedInput);
      const result = await listCollections(parsedInput);
      return createTextAndJsonResult(result);
    }
  );

  server.registerTool(
    "get_schema",
    {
      title: "Get Schema",
      description:
        "Infer a collection schema from real sample documents, including nested objects, arrays, indexes, and exports.",
      inputSchema: {
        collection: z.string().min(1),
        sampleSize: z.number().int().min(1).max(50).optional(),
        refresh: z.boolean().default(false),
      },
      outputSchema: {
        collection: z.string(),
        sampleSize: z.number(),
        generatedAt: z.string(),
        cache: z.object({
          hit: z.boolean(),
          ttlMs: z.number(),
        }),
        fields: z.array(z.record(z.string(), z.unknown())),
        indexes: z.array(z.record(z.string(), z.unknown())),
        stats: z.record(z.string(), z.unknown()),
        exports: z.object({
          typescript: z.string(),
          mongoose: z.string(),
        }),
      },
    },
    async (args) => {
      const parsedInput = getSchemaInputSchema.parse(args);
      context.logger.info("Executing get_schema", parsedInput);
      const result = await getSchema(parsedInput, context);
      return createTextAndJsonResult(result);
    }
  );

  server.registerTool(
    "run_safe_query",
    {
      title: "Run Safe Query",
      description:
        "Run a read-only MongoDB query with strict allowlisting, query sanitization, and bounded result sizes.",
      inputSchema: {
        operation: z.enum(["find", "findOne", "aggregate", "countDocuments"]),
        collection: z.string().min(1),
        query: z.record(z.string(), z.unknown()).default({}),
        projection: z.record(z.string(), z.union([z.literal(0), z.literal(1)])).optional(),
        sort: z.record(z.string(), z.union([z.literal(-1), z.literal(1)])).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        skip: z.number().int().min(0).max(10_000).optional(),
        pipeline: z.array(z.record(z.string(), z.unknown())).max(20).optional(),
      },
      outputSchema: {
        meta: z.object({
          operation: z.string(),
          collection: z.string(),
          durationMs: z.number(),
          returnedCount: z.number(),
          truncated: z.boolean(),
        }),
        documents: z.array(z.record(z.string(), z.unknown())).optional(),
        document: z.record(z.string(), z.unknown()).nullable().optional(),
        count: z.number().optional(),
      },
    },
    async (args) => {
      const parsedInput = runSafeQueryInputSchema.parse(args);
      assertReadOnlyOperation(parsedInput.operation);
      context.logger.info("Executing run_safe_query", {
        operation: parsedInput.operation,
        collection: parsedInput.collection,
      });
      const result = await runSafeQuery(parsedInput, context);
      return createTextAndJsonResult(result);
    }
  );

  return server;
}

async function main(): Promise<void> {
  await getMongoClient();
  logger.info("MongoDB connection established", {
    database: env.DATABASE_NAME,
  });

  const server = createServer(appContext);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async (signal: NodeJS.Signals) => {
    logger.info("Shutting down MCP server", { signal });
    await server.close();
    await closeMongoConnection();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  logger.info("mongo-schema-explainer-mcp is running on stdio");
}

main().catch(async (error) => {
  logger.error("Fatal server startup error", undefined, error);
  await closeMongoConnection();
  process.exit(1);
});

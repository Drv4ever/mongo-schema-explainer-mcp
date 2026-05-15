import { config as loadDotenv } from "dotenv";
import { z } from "zod";

loadDotenv();

/**
 * We validate eagerly during process boot so every later module can rely on
 * strongly typed configuration rather than dealing with `string | undefined`.
 */
const envSchema = z.object({
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  DATABASE_NAME: z.string().min(1, "DATABASE_NAME is required"),
  PORT: z.coerce.number().int().positive().default(3001),
  SCHEMA_SAMPLE_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  SAFE_QUERY_MAX_LIMIT: z.coerce.number().int().min(1).max(50).default(50),
  ENABLE_SCHEMA_CACHE: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  SCHEMA_CACHE_TTL_MS: z.coerce.number().int().min(1_000).default(300_000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type Env = z.infer<typeof envSchema>;

export const env: Readonly<Env> = envSchema.parse(process.env);

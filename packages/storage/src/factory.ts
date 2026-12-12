import { z } from "zod";
import { LocalFsStorageAdapter } from "./local-fs.js";
import { type S3ClientLike, S3StorageAdapter, type S3StorageAdapterConfig } from "./s3.js";
import type {
  LocalStorageConfig,
  S3StorageConfig,
  StorageAdapter,
  StorageConfig,
} from "./types.js";

const DEFAULT_LOCAL_DIR = "./data/blobs";
const DEFAULT_S3_REGION = "us-east-1";

function emptyToUndefined(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

const booleanEnvSchema = z
  .enum(["true", "false", "1", "0"])
  .transform((val) => val === "true" || val === "1");

const localEnvSchema = z.object({
  STORAGE_DRIVER: z.literal("local").default("local"),
  STORAGE_LOCAL_DIR: z.string().min(1).default(DEFAULT_LOCAL_DIR),
});

const s3EnvSchema = z.object({
  STORAGE_DRIVER: z.literal("s3"),
  STORAGE_S3_BUCKET: z.string().min(1, "STORAGE_S3_BUCKET is required when STORAGE_DRIVER=s3"),
  STORAGE_S3_REGION: z.string().min(1).default(DEFAULT_S3_REGION),
  STORAGE_S3_ENDPOINT: z.string().min(1).optional(),
  STORAGE_S3_FORCE_PATH_STYLE: booleanEnvSchema.optional(),
  STORAGE_S3_PREFIX: z.string().min(1).optional(),
  STORAGE_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  STORAGE_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
});

export const storageConfigSchema: z.ZodType<StorageConfig> = z.discriminatedUnion("driver", [
  z.object({
    driver: z.literal("local"),
    rootDir: z.string().min(1),
  }),
  z.object({
    driver: z.literal("s3"),
    bucket: z.string().min(1),
    region: z.string().min(1),
    endpoint: z.string().min(1).optional(),
    forcePathStyle: z.boolean().optional(),
    prefix: z.string().min(1).optional(),
    accessKeyId: z.string().min(1).optional(),
    secretAccessKey: z.string().min(1).optional(),
  }),
]) as z.ZodType<StorageConfig>;

export function parseStorageConfig(
  env: Record<string, string | undefined> = process.env,
): StorageConfig {
  const driverRaw = emptyToUndefined(env.STORAGE_DRIVER) ?? "local";

  if (driverRaw === "local") {
    const parsed = localEnvSchema.parse({
      STORAGE_DRIVER: driverRaw,
      STORAGE_LOCAL_DIR: emptyToUndefined(env.STORAGE_LOCAL_DIR),
    });

    const config: LocalStorageConfig = {
      driver: "local",
      rootDir: parsed.STORAGE_LOCAL_DIR,
    };
    return config;
  }

  if (driverRaw === "s3") {
    const parsed = s3EnvSchema.parse({
      STORAGE_DRIVER: driverRaw,
      STORAGE_S3_BUCKET: emptyToUndefined(env.STORAGE_S3_BUCKET),
      STORAGE_S3_REGION: emptyToUndefined(env.STORAGE_S3_REGION),
      STORAGE_S3_ENDPOINT: emptyToUndefined(env.STORAGE_S3_ENDPOINT),
      STORAGE_S3_FORCE_PATH_STYLE: emptyToUndefined(env.STORAGE_S3_FORCE_PATH_STYLE),
      STORAGE_S3_PREFIX: emptyToUndefined(env.STORAGE_S3_PREFIX),
      STORAGE_S3_ACCESS_KEY_ID: emptyToUndefined(env.STORAGE_S3_ACCESS_KEY_ID),
      STORAGE_S3_SECRET_ACCESS_KEY: emptyToUndefined(env.STORAGE_S3_SECRET_ACCESS_KEY),
    });

    const s3Config: {
      driver: "s3";
      bucket: string;
      region: string;
      endpoint?: string;
      forcePathStyle?: boolean;
      prefix?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
    } = {
      driver: "s3",
      bucket: parsed.STORAGE_S3_BUCKET,
      region: parsed.STORAGE_S3_REGION,
    };

    if (parsed.STORAGE_S3_ENDPOINT !== undefined) {
      s3Config.endpoint = parsed.STORAGE_S3_ENDPOINT;
    }
    if (parsed.STORAGE_S3_FORCE_PATH_STYLE !== undefined) {
      s3Config.forcePathStyle = parsed.STORAGE_S3_FORCE_PATH_STYLE;
    }
    if (parsed.STORAGE_S3_PREFIX !== undefined) {
      s3Config.prefix = parsed.STORAGE_S3_PREFIX;
    }
    if (parsed.STORAGE_S3_ACCESS_KEY_ID !== undefined) {
      s3Config.accessKeyId = parsed.STORAGE_S3_ACCESS_KEY_ID;
    }
    if (parsed.STORAGE_S3_SECRET_ACCESS_KEY !== undefined) {
      s3Config.secretAccessKey = parsed.STORAGE_S3_SECRET_ACCESS_KEY;
    }

    return s3Config satisfies S3StorageConfig;
  }

  throw new z.ZodError([
    {
      code: z.ZodIssueCode.invalid_enum_value,
      options: ["local", "s3"],
      received: driverRaw,
      path: ["STORAGE_DRIVER"],
      message: `Invalid STORAGE_DRIVER "${driverRaw}". Expected "local" or "s3".`,
    },
  ]);
}

export function createStorageAdapterFromConfig(
  config: StorageConfig,
  s3Client?: S3ClientLike,
): StorageAdapter {
  const validated = storageConfigSchema.parse(config);
  if (validated.driver === "local") {
    return new LocalFsStorageAdapter(validated.rootDir);
  }

  const s3AdapterConfig: {
    bucket: string;
    region: string;
    endpoint?: string;
    forcePathStyle?: boolean;
    prefix?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
  } = {
    bucket: validated.bucket,
    region: validated.region,
  };

  if (validated.endpoint !== undefined) {
    s3AdapterConfig.endpoint = validated.endpoint;
  }
  if (validated.forcePathStyle !== undefined) {
    s3AdapterConfig.forcePathStyle = validated.forcePathStyle;
  }
  if (validated.prefix !== undefined) {
    s3AdapterConfig.prefix = validated.prefix;
  }
  if (validated.accessKeyId !== undefined) {
    s3AdapterConfig.accessKeyId = validated.accessKeyId;
  }
  if (validated.secretAccessKey !== undefined) {
    s3AdapterConfig.secretAccessKey = validated.secretAccessKey;
  }

  return new S3StorageAdapter(s3AdapterConfig satisfies S3StorageAdapterConfig, s3Client);
}

export function createStorageAdapter(
  env?: Record<string, string | undefined>,
  s3Client?: S3ClientLike,
): StorageAdapter {
  const config = parseStorageConfig(env);
  return createStorageAdapterFromConfig(config, s3Client);
}

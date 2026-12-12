import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import pg from "pg";
import { type DbSchema, schema } from "./schema/index.js";

export type DbDriver = "pglite" | "postgres";

export type ArtiDb = PgDatabase<PgQueryResultHKT, DbSchema>;

export interface DbConfig {
  readonly databaseUrl?: string | undefined;
}

export interface DbClient {
  readonly db: ArtiDb;
  readonly driver: DbDriver;
  readonly close: () => Promise<void>;
}

function createPgliteClient(dataDir?: string): DbClient {
  const pglite = dataDir === undefined ? new PGlite() : new PGlite(dataDir);
  const db = drizzlePglite(pglite, { schema }) as unknown as ArtiDb;
  return {
    db,
    driver: "pglite",
    close: async () => {
      await pglite.close();
    },
  };
}

export function createDbClient(config?: DbConfig): DbClient {
  const rawUrl = (config?.databaseUrl ?? process.env.DATABASE_URL)?.trim();

  if (rawUrl === undefined || rawUrl.length === 0) {
    const defaultDir = path.resolve(process.env.DATA_DIR ?? "./data", "pgdata");
    fs.mkdirSync(defaultDir, { recursive: true });
    return createPgliteClient(defaultDir);
  }

  if (rawUrl === "memory://" || rawUrl === "pglite://memory" || rawUrl === "pglite://:memory:") {
    return createPgliteClient();
  }

  if (rawUrl.startsWith("pglite://")) {
    const targetPath = rawUrl.slice("pglite://".length);
    if (targetPath.length === 0) {
      throw new Error('Invalid pglite URL: expected a path after "pglite://".');
    }
    const resolvedDir = path.resolve(targetPath);
    fs.mkdirSync(resolvedDir, { recursive: true });
    return createPgliteClient(resolvedDir);
  }

  if (rawUrl.startsWith("postgres://") || rawUrl.startsWith("postgresql://")) {
    const pool = new pg.Pool({ connectionString: rawUrl });
    const db = drizzleNodePg(pool, { schema }) as unknown as ArtiDb;
    return {
      db,
      driver: "postgres",
      close: async () => {
        await pool.end();
      },
    };
  }

  throw new Error(
    `Unsupported databaseUrl "${rawUrl}". Expected memory://, pglite://<path>, postgres://, or postgresql://.`,
  );
}

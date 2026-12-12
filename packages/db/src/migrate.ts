import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate as migrateNodePg } from "drizzle-orm/node-postgres/migrator";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import type { DbClient } from "./client.js";
import type { DbSchema } from "./schema/index.js";

const DEFAULT_MIGRATIONS_FOLDER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../drizzle",
);

export async function migrateDb(
  client: DbClient,
  migrationsFolder: string = DEFAULT_MIGRATIONS_FOLDER,
): Promise<void> {
  if (client.driver === "pglite") {
    await migratePglite(client.db as unknown as PgliteDatabase<DbSchema>, {
      migrationsFolder,
    });
    return;
  }

  await migrateNodePg(client.db as unknown as NodePgDatabase<DbSchema>, {
    migrationsFolder,
  });
}

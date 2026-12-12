import type { ArtiDb } from "./client.js";
import { users } from "./schema/auth.js";
import { workspaces } from "./schema/workspaces.js";

export const LOCAL_OWNER_ID = "local_owner" as const;
export const LOCAL_WORKSPACE_ID = "wks_local" as const;
export const LOCAL_WORKSPACE_SLUG = "local" as const;
export const LOCAL_WORKSPACE_NAME = "Local Workspace" as const;

export async function seedLocalWorkspace(db: ArtiDb): Promise<void> {
  await db
    .insert(users)
    .values({
      id: LOCAL_OWNER_ID,
      email: "local@arti.local",
      name: "Local Owner",
      passwordHash: "!local-mode-disabled",
    })
    .onConflictDoNothing();

  await db
    .insert(workspaces)
    .values({
      id: LOCAL_WORKSPACE_ID,
      slug: LOCAL_WORKSPACE_SLUG,
      name: LOCAL_WORKSPACE_NAME,
      ownerId: LOCAL_OWNER_ID,
    })
    .onConflictDoNothing();
}

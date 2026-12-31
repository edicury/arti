import {
  type ArtiDb,
  type ArtifactFileRow,
  artifactFiles,
  blobs,
  type NewArtifactFileRow,
} from "@arti/db";

type Transaction = Parameters<Parameters<ArtiDb["transaction"]>[0]>[0];

/** PostgreSQL allows 65,535 parameters per statement; these rows use at most five each. */
const ROWS_PER_INSERT = 5000;

function* batches<T>(rows: readonly T[]): Generator<T[]> {
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    yield rows.slice(i, i + ROWS_PER_INSERT);
  }
}

export async function insertBlobRows(
  tx: Transaction,
  rows: ReadonlyArray<typeof blobs.$inferInsert>,
): Promise<void> {
  for (const batch of batches(rows)) {
    await tx.insert(blobs).values(batch).onConflictDoNothing();
  }
}

export async function insertArtifactFileRows(
  tx: Transaction,
  rows: readonly NewArtifactFileRow[],
): Promise<ArtifactFileRow[]> {
  const inserted: ArtifactFileRow[] = [];
  for (const batch of batches(rows)) {
    for (const row of await tx.insert(artifactFiles).values(batch).returning()) {
      inserted.push(row);
    }
  }
  return inserted;
}

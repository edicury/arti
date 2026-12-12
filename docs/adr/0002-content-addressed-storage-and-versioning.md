# ADR-0002: Content-Addressed Storage and Immutable Versioning

- **Status:** Accepted
- **Date:** 2026-12-11
- **Phase:** 00

## Context

AI agents iterate on multi-file artifacts frequently, often modifying a single file while leaving stylesheets, datasets, or helper components untouched, and users fork or roll back artifacts across versions. Storing mutable files in place breaks share-link reproducibility, prevents safe caching in `apps/preview`, and duplicates unchanged bytes across versions and forks.

## Decision

1. **Content-Addressed SHA-256 Blobs:** Every file payload, inspection screenshot, and `og:image` thumbnail is stored once in `packages/storage` keyed by its lowercase hex SHA-256 digest (`blobs/<sha256[0..1]>/<sha256[2..3]>/<sha256>`). Blobs are write-once and immutable.
2. **Immutable Artifact Versions:** Every mutation to an artifact's files creates a monotonically increasing `ArtifactVersion` (`version: 1, 2, 3...`) referencing an ordered manifest of `ArtifactFile` records (`{ path, sha256, sizeBytes, mimeType }`). Rollbacks create a new version pointing to the prior version's manifest rather than mutating history.
3. **StorageAdapter Abstraction:** `packages/storage` exposes a narrow async interface (`putBlob`, `getBlob`, `hasBlob`, `deleteBlob`) with two parity-tested backends:
   - **Local FS (default):** Atomic temp-file + rename writes under `DATA_DIR/blobs`, enabling zero-dependency self-hosting.
   - **S3 / Cloudflare R2:** AWS SDK v3 adapter supporting custom endpoints (including MinIO in `docker-compose.yml` for local integration tests) and immutable `Cache-Control` headers.
4. **VFS Normalization & Quotas:** File paths are POSIX-normalized relative paths with no leading `/`, `..` traversal, or null bytes. Limits are enforced before blob writes: max 64 files/version, 5 MiB/file, and 20 MiB total/version (configurable via env).
5. **Garbage Collection:** Soft-deleted artifacts enter a configurable retention window; a background sweep deletes only blobs with zero remaining references in `ArtifactFile`, `InspectionRun`, or `ArtifactThumbnail`.

## Consequences

- **Positive:** Unchanged files across versions and forks cost zero additional storage; structural diffs reduce to SHA-256 comparisons; `apps/preview` and CDNs can cache versioned assets and compiled bundles (`(manifestHash, compilerVersion, runtimeManifestVersion)`) aggressively.
- **Negative:** Requires reference-counted/mark-and-sweep GC to reclaim space from deleted artifacts; Local FS writes must handle concurrent deduplicated writes idempotently.

## Invariants

1. Once persisted, a blob's bytes for a given SHA-256 digest are never mutated; `putBlob` verifies digest integrity and is idempotent on duplicate content.
2. `ArtifactVersion` manifests are strictly append-only and immutable after creation.
3. Both Local FS and S3/R2 adapters must pass the identical `StorageAdapter` contract test suite.
4. No unnormalized path (`..`, leading `/`, `\0`) or payload exceeding size/file quotas may reach `StorageAdapter.putBlob`.

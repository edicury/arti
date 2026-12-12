# ADR-0001: Monorepo Structure and Package Boundaries

- **Status:** Accepted
- **Date:** 2026-12-11
- **Phase:** 00

## Context

`arti` comprises five deployable runtimes (`apps/api`, `apps/preview`, `apps/web`, `apps/mcp`, `apps/inspector`) and six shared libraries/CLIs (`packages/shared`, `packages/db`, `packages/storage`, `packages/compiler`, `packages/mcp-stdio`, `packages/cli`). Without explicit workspace orchestration and import-boundary enforcement, cross-layer coupling (e.g., UI code importing Drizzle schemas, or `packages/compiler` importing database drivers) erodes security isolation, slows builds, and breaks independent deployment of the preview origin and headless inspector.

## Decision

1. **Workspace & Build Tooling:** Standardize on `pnpm` workspaces + `Turborepo` with Node 22+, ESM (`"type": "module"`) across every package and app, `Biome` for linting/formatting, and `Vitest` for unit/integration testing.
2. **Strict TypeScript Baseline:** All workspaces extend `tsconfig.base.json` with `strict: true`, `noUncheckedIndexedAccess: true`, and `exactOptionalPropertyTypes: true`. Implicit or explicit `any` is forbidden.
3. **Acyclic Package Dependency DAG:** Enforce a strict one-way dependency graph:
   - `@arti/shared` — leaf package (zero runtime dependencies outside `zod`); owns canonical Zod schemas, MIME registry, error codes, and runtime manifest.
   - `@arti/storage` → `@arti/shared`
   - `@arti/db` → `@arti/shared`
   - `@arti/compiler` → `@arti/shared`, `@arti/storage`
   - `@arti/api` → `@arti/shared`, `@arti/db`, `@arti/storage`
   - `@arti/preview` → `@arti/shared`, `@arti/compiler`
   - `@arti/web`, `@arti/mcp`, `@arti/mcp-stdio`, `@arti/cli`, `@arti/inspector` → `@arti/shared`
4. **Automated Boundary Enforcement:** Maintain `scripts/check-boundaries.ts` (invoked via `pnpm check:boundaries` and GitHub Actions CI) to statically reject forbidden cross-workspace imports, relative escapes across package roots, and cyclic dependencies.

## Consequences

- **Positive:** Shared contracts stay in sync across REST, MCP, CLI, Preview, and Studio; Turborepo caches builds and tests cleanly; `apps/preview` and `apps/inspector` remain physically decoupled from database credentials and `packages/db`.
- **Negative:** Moving a helper between layers requires updating `package.json` dependencies and passing boundary checks; strict TS flags increase upfront type-authoring effort.

## Invariants

1. `packages/shared` has zero runtime I/O and zero runtime dependencies outside `zod`.
2. `packages/*` never import from `apps/*`; `apps/*` never import directly from another `apps/*` directory (inter-app communication uses HTTP, SSE, or signed URLs).
3. `packages/compiler`, `apps/preview`, and `apps/inspector` never depend on `packages/db`.
4. Root `pnpm check:boundaries`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` must pass cleanly in CI on every commit.

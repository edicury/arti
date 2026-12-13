---
name: spec-agent-handover
description: >-
  Package any Arti PRD, RFC, or Tech Spec artifact (by artifact ID, public
  share URL, or local directory) into a clean, workbench-free agent handover
  bundle (extracted directory + .zip archive + SPEC_COMBINED.md +
  AGENT_SPEC_HANDOVER.md) with build-readiness checks and linked companion
  artifacts. Use when handing an approved spec to a coding agent or
  engineering team for implementation.
license: MIT
compatibility: >-
  Requires bash (3.2+) and python3; uses zip with python3 zipfile fallback.
  Pulls via @arti/cli (arti pull), curl against ARTI_API_URL, or a local
  directory.
metadata:
  package: "@arti/skills"
  spec-version: "1"
---

# Spec Agent Handover — Clean Bundle & Zip Packager

Turn any Arti PRD, RFC, or Tech Spec artifact into a clean, implementation-ready **agent handover package** — an extracted `bundle/` directory and portable `<slug>-<version>-spec-handover.zip` archive — with all interactive workbench chrome (`App.tsx`, `spec/index.ts`, `workbench/*`) stripped out.

## What Gets Packaged

| Included | Purpose |
| --- | --- |
| `AGENT_SPEC_HANDOVER.md` | Auto-generated engineering brief with spec header, build-readiness summary, optional phases & completion tracker, linked companion artifacts, file inventory, and coding-agent instructions. |
| `SPEC_COMBINED.md` | Single stitched Markdown document combining all `spec/*.md` sections in `spec-meta.json.docs` order, plus the Decision Log, Open Questions, and optional Phases & Completion table. |
| `spec-meta.json` | Machine-readable metadata, ordered section manifest, ADRs (`decisions`), `openQuestions`, `comments`, optional `phases`, and linked companion artifacts. |
| `spec/*.md` (and `sections/*.md`) | Pure Markdown spec sections preserved verbatim for surgical reading or quoting. |

**Explicitly stripped:** `App.tsx`, `spec/index.ts`, `workbench/*`, `arti.json`, and any path listed in `workbenchOnly`.

---

## 3-Step Workflow

### Step 1 — Resolve Input

Accept any of these sources from the user:
- Arti artifact ID (e.g. `art_01HXYZ...`)
- Arti public share URL (e.g. `https://arti.example.com/s/my-spec`)
- Local extracted artifact directory (e.g. `/tmp/arti-spec-raw`)

If the user has an artifact ID and Arti MCP tools are available but `ARTI_API_URL` / `arti` CLI are not configured, first fetch all files via `get_artifact({ artifactId, includeContent: true })` into a local directory (e.g. `/tmp/arti-spec-raw`), then pass that directory to Step 2.

### Step 2 — Run the Spec Handover Packager

```bash
bash scripts/package-spec-handover.sh "<artifact-id-or-share-url-or-local-dir>" \
  --out /tmp/arti-spec-handover \
  --slug "<optional-short-slug>"
```

The script:
1. Pulls files via `arti pull`, `curl` against `$ARTI_API_URL` (`/v1/artifacts/:id` or `/v1/public/shares/:slug`), or copies from a local directory.
2. Strips workbench-only files (`App.tsx`, `spec/index.ts`, `workbench/*`, `arti.json`) and copies `spec-meta.json` and all `spec/*.md` / `sections/*.md` into `<out>/bundle/`.
3. Generates `<out>/bundle/SPEC_COMBINED.md` stitching all Markdown sections in `spec-meta.json.docs` order, followed by the Decision Log, Open Questions, and (when `phases` exist) a `## Phases & Completion` table.
4. Generates `<out>/bundle/AGENT_SPEC_HANDOVER.md` with spec metadata, a **Build Readiness Summary** (acceptance criteria `- [x]` vs `- [ ]`, open/blocking questions, unresolved `@agent` comments, and phase completion counts), an optional **Phases & Completion Tracker** (with status, ticket, PR links, and agent update instructions for `spec-meta.json.phases[]`), linked companion artifacts, file inventory, and implementation instructions.
5. Zips the bundle into `<out>/<slug>-<version>-spec-handover.zip` (omitting `-<version>` if unversioned) and prints a JSON summary (`ok`, `bundleDir`, `zipPath`, `version`, `fileCount`, `files`, `strippedFiles`, `readiness`) to `stdout`.

### Step 3 — Report Handover & Build Readiness

Reply concisely with:
1. **Extracted bundle directory** (`bundleDir`) and **portable `.zip` archive** (`zipPath`).
2. **Build-readiness status** from `readiness`:
   - Acceptance criteria progress (`criteriaDone` / `criteriaTotal`, highlighting unchecked count)
   - Phase completion progress (`phasesDone` / `phasesTotal`, when `phasesTotal > 0`)
   - Open & blocking questions (`openQuestions`, `blockingQuestions`)
   - Unresolved `@agent` comments (`openComments`)
   - Call out any blockers clearly if `blockingQuestions > 0` or `openComments > 0`.
3. **Linked companion artifacts** (diagrams, mockups, folders, PRs) from `spec-meta.json` so the downstream coding agent has full context.
4. **Quick-start handoff prompt:** Point the user to `<bundleDir>/AGENT_SPEC_HANDOVER.md` (and `<bundleDir>/SPEC_COMBINED.md`) to feed directly into any coding agent.

---

## Reference

- [scripts/package-spec-handover.sh](scripts/package-spec-handover.sh) — macOS bash 3.2+ spec handover packager (`pull` → `strip workbench` → `SPEC_COMBINED.md` + `AGENT_SPEC_HANDOVER.md` → `zip`).

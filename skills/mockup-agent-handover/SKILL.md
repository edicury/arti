---
name: mockup-agent-handover
description: >-
  Package any Arti mockup or design-system artifact (by artifact ID, public
  share URL, or local directory) into a clean, showcase-free agent handover
  bundle (extracted directory + .zip archive) containing tokens, theme CSS,
  Tailwind theme, primitives, screens, fixtures, and a ready-to-paste
  AGENT_HANDOVER.md implementation prompt. Use when handing an approved mockup
  to a coding agent or engineering team.
license: MIT
compatibility: >-
  Requires bash (3.2+) and python3 (or node); uses zip with python3 zipfile
  fallback. Pulls via extract-artifact.sh, @arti/cli, curl, or local directory.
metadata:
  package: "@arti/skills"
  spec-version: "1"
---

# Mockup Agent Handover — Clean Bundle & Zip Packager

Turn any approved Arti design-system or screen mockup into a production-ready **agent handover package** — both an extracted `bundle/` directory and a portable `<slug>-handover.zip` archive — with all disposable showcase chrome (`App.tsx`, `workbench/*`) stripped out.

## What Gets Packaged

| Included | Purpose |
| --- | --- |
| `AGENT_HANDOVER.md` | Auto-generated implementation brief with stack integration checklist (Tailwind v4 / v3 / shadcn / CSS vars) and full file inventory. |
| `design-spec.json` | Machine-readable manifest of screens, scenarios, tokens, and file layers. |
| `tokens.json` | W3C DTCG design tokens (`$value`, `$type`) for light & dark themes. |
| `theme.css` | Pure `--ds-*` CSS custom properties and reduced-motion-safe keyframes. |
| `tailwind.theme.css` | Standalone Tailwind v4 `@theme` drop-in mapping tokens to utilities. |
| `components/*` | Domain-styled reusable UI primitives. |
| `screens/*` | Interactive, responsive screen components (`uiState`, scenarios). |
| `data/fixtures.ts` | Typed mock data reference (to be swapped for real API/hooks on integration). |

**Explicitly stripped:** `App.tsx`, `workbench/*`, `arti.json`, and every path listed under `workbenchOnly` in `design-spec.json`.

---

## 3-Step Workflow

### Step 1 — Resolve Input

Accept any of these sources from the user:
- Arti artifact ID (e.g. `art_01HXYZ...`)
- Arti public share URL (e.g. `https://arti.example.com/s/my-mockup`)
- Local extracted artifact directory (e.g. `/tmp/arti-design-extract`)

If the user has an artifact ID and Arti MCP tools are available but `ARTI_API_URL` / `arti` CLI are not configured, first fetch all files via `get_artifact({ id, includeContent: true })` into a local directory (e.g. `/tmp/arti-raw`), then pass that directory to Step 2.

### Step 2 — Run the Handover Packager

```bash
bash scripts/package-handover.sh "<artifact-id-or-share-url-or-local-dir>" \
  --out /tmp/arti-handover \
  --slug "<optional-short-slug>"
```

The script:
1. Pulls files via `extract-artifact.sh` / `arti pull` / `curl` (or reads directly from a local directory).
2. Copies only extractable files and fixtures into `<out>/bundle/`, excluding `App.tsx`, `workbench/*`, and `workbenchOnly` paths from `design-spec.json`.
3. Generates `<out>/bundle/AGENT_HANDOVER.md` with stack mapping instructions, a complete file inventory, and—when `design-spec.json` includes `version` or `releaseNotes`—a `## Version & Release Notes` section.
4. Creates `<out>/<slug>-handover.zip` (or `<out>/<slug>-v<version>-handover.zip` when `design-spec.json` includes `version`) using `zip -r` (falling back to `python3 -m zipfile`).
5. Prints a JSON summary (`bundleDir`, `zipPath`, optional `version`, `fileCount`, `files`, `strippedFiles`) to `stdout`.

### Step 3 — Deliver the Handover

Reply concisely with:
1. **Extracted bundle directory** (`bundleDir`) — ready to point a coding agent at immediately.
2. **Portable `.zip` archive** (`zipPath`) — ready to attach to a ticket, Slack thread, or PR.
3. **Quick-start handoff prompt:** Tell the user they can hand `<bundleDir>/AGENT_HANDOVER.md` directly to any coding agent (Claude Code, Cursor, Antigravity, Codex) to implement the screens into their target repo.

---

## Reference

- [scripts/package-handover.sh](scripts/package-handover.sh) — macOS bash 3.2+ handover packager (`extract` → `strip workbench` → `generate AGENT_HANDOVER.md` → `zip`).

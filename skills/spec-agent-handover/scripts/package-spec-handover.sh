#!/usr/bin/env bash
# Package an Arti PRD/RFC/Tech Spec artifact (by artifact ID, share URL, or
# local directory) into a clean, workbench-free agent handover bundle directory
# AND .zip archive with auto-generated SPEC_COMBINED.md and AGENT_SPEC_HANDOVER.md.
# Compatible with macOS bash 3.2+.

set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage: package-spec-handover.sh <artifact-id|share-url|local-dir> [--out <dir>] [--slug <name>] [--version <n|latest>]

Examples:
  bash scripts/package-spec-handover.sh art_01HXYZ... --out /tmp/arti-spec-handover --slug webhook-dlq
  bash scripts/package-spec-handover.sh https://arti.example.com/s/my-spec --out /tmp/arti-spec-handover
  bash scripts/package-spec-handover.sh /tmp/arti-spec-raw --out /tmp/arti-spec-handover
EOF
  exit 1
}

INPUT=""
OUT_DIR="/tmp/arti-spec-handover"
SLUG=""
VERSION_REF="latest"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --out|-o)
      [ "$#" -ge 2 ] || usage
      OUT_DIR="$2"
      shift 2
      ;;
    --slug|-s)
      [ "$#" -ge 2 ] || usage
      SLUG="$2"
      shift 2
      ;;
    --version|-v)
      [ "$#" -ge 2 ] || usage
      VERSION_REF="$2"
      shift 2
      ;;
    -h|--help)
      usage
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage
      ;;
    *)
      if [ -z "$INPUT" ]; then
        INPUT="$1"
      else
        echo "Unexpected argument: $1" >&2
        usage
      fi
      shift
      ;;
  esac
done

[ -n "$INPUT" ] || usage

# Require python3 (used for API file extraction, readiness analysis, Markdown generation, and zipfile fallback).
if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required by package-spec-handover.sh." >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
RAW_DIR="${OUT_DIR}/raw"
BUNDLE_DIR="${OUT_DIR}/bundle"
SOURCE_MODE=""
SRC_DIR=""

if [ -d "$INPUT" ]; then
  SOURCE_MODE="local-dir"
  SRC_DIR="$(cd "$INPUT" && pwd)"
else
  rm -rf "$RAW_DIR"
  mkdir -p "$RAW_DIR"

  # Classify input: public share URL/slug vs. artifact ID.
  MODE="artifact"
  TARGET_ID="$INPUT"
  API_URL="${ARTI_API_URL:-}"

  case "$INPUT" in
    http://*|https://*)
      if [ -z "$API_URL" ]; then
        API_URL="$(printf '%s' "$INPUT" | sed -E 's#^(https?://[^/]+).*$#\1#')"
      fi
      case "$INPUT" in
        */v1/public/shares/*)
          MODE="share"
          TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/v1/public/shares/([^/?#]+).*$#\1#')"
          ;;
        */s/*)
          MODE="share"
          TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/s/([^/?#]+).*$#\1#')"
          ;;
        */share/*)
          MODE="share"
          TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/share/([^/?#]+).*$#\1#')"
          ;;
        */artifacts/*)
          MODE="artifact"
          TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/artifacts/([^/?#]+).*$#\1#')"
          ;;
        */a/*)
          MODE="artifact"
          TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/a/([^/?#]+).*$#\1#')"
          ;;
        *)
          MODE="share"
          TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/([^/?#]+)/?$#\1#')"
          ;;
      esac
      ;;
    share:*)
      MODE="share"
      TARGET_ID="${INPUT#share:}"
      ;;
  esac

  API_URL="${API_URL%/}"

  if [ "$MODE" = "artifact" ] && command -v arti >/dev/null 2>&1; then
    SOURCE_MODE="arti-cli"
    if [ "$VERSION_REF" != "latest" ]; then
      arti pull "$TARGET_ID" "$RAW_DIR" --version "$VERSION_REF" >/dev/null
    else
      arti pull "$TARGET_ID" "$RAW_DIR" >/dev/null
    fi
  else
    if [ -z "$API_URL" ]; then
      echo "Error: ARTI_API_URL must be set when pulling without the arti CLI or a full URL." >&2
      exit 1
    fi
    command -v curl >/dev/null 2>&1 || { echo "Error: curl is required." >&2; exit 1; }

    TMP_META="$(mktemp)"
    trap 'rm -f "$TMP_META"' EXIT

    CURL_AUTH_ARGS=""
    if [ -n "${ARTI_API_KEY:-}" ]; then
      CURL_AUTH_ARGS="Authorization: Bearer ${ARTI_API_KEY}"
    fi

    if [ "$MODE" = "share" ]; then
      SOURCE_MODE="curl-public-share"
      META_URL="${API_URL}/v1/public/shares/${TARGET_ID}"
      curl -fsSL "$META_URL" -o "$TMP_META"
    else
      SOURCE_MODE="curl-api"
      META_URL="${API_URL}/v1/artifacts/${TARGET_ID}?includeFiles=true"
      if [ -n "$CURL_AUTH_ARGS" ]; then
        curl -fsSL -H "$CURL_AUTH_ARGS" "$META_URL" -o "$TMP_META"
      else
        curl -fsSL "$META_URL" -o "$TMP_META"
      fi
    fi

    python3 - "$TMP_META" "$RAW_DIR" "$MODE" "$API_URL" "$TARGET_ID" "$VERSION_REF" <<'PYEOF'
import json, os, sys, urllib.parse, urllib.request

meta_path, out_dir, mode, api_url, target_id, version_ref = sys.argv[1:7]
with open(meta_path, "r", encoding="utf-8") as fh:
    data = json.load(fh)

files = data.get("files") or []
version_num = version_ref
if version_num == "latest":
    v = data.get("latestVersion") or data.get("version") or {}
    if isinstance(v, dict):
        version_num = str(v.get("versionNumber", "latest"))
    else:
        version_num = "latest"

api_key = os.environ.get("ARTI_API_KEY", "")

for entry in files:
    if not isinstance(entry, dict):
        continue
    rel_path = entry.get("path")
    if not rel_path or not isinstance(rel_path, str):
        continue
    norm_rel = os.path.normpath(rel_path).lstrip("/")
    if norm_rel.startswith(".."):
        raise SystemExit(f"Refusing unsafe path: {rel_path}")
    dest = os.path.join(out_dir, norm_rel)
    os.makedirs(os.path.dirname(dest), exist_ok=True)

    if isinstance(entry.get("content"), str):
        with open(dest, "w", encoding="utf-8") as out:
            out.write(entry["content"])
        continue

    encoded_path = "/".join(urllib.parse.quote(seg, safe="") for seg in norm_rel.split("/"))
    if mode == "share":
        url = f"{api_url}/v1/public/shares/{urllib.parse.quote(target_id, safe='')}/files/{encoded_path}"
        req = urllib.request.Request(url)
    else:
        url = f"{api_url}/v1/artifacts/{urllib.parse.quote(target_id, safe='')}/versions/{urllib.parse.quote(version_num, safe='')}/files/{encoded_path}"
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        req = urllib.request.Request(url, headers=headers)

    with urllib.request.urlopen(req) as resp, open(dest, "wb") as out:
        out.write(resp.read())
PYEOF
  fi

  SRC_DIR="$RAW_DIR"
fi

# Derive a clean filesystem slug if not explicitly provided.
if [ -z "$SLUG" ]; then
  SLUG="$(python3 - "$INPUT" "$SRC_DIR" <<'PYEOF'
import json, os, re, sys

raw_input, src_dir = sys.argv[1:3]
candidate = ""
meta_path = os.path.join(src_dir, "spec-meta.json")
if os.path.isfile(meta_path):
    try:
        with open(meta_path, "r", encoding="utf-8") as fh:
            meta = json.load(fh)
        candidate = str(meta.get("slug") or meta.get("title") or meta.get("name") or "").strip()
    except Exception:
        candidate = ""

if not candidate:
    cleaned = raw_input.rstrip("/").split("?")[0].split("#")[0]
    candidate = os.path.basename(cleaned) or "spec"

slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", candidate.lower()).strip("-._")
print(slug or "spec")
PYEOF
)"
fi

rm -rf "$BUNDLE_DIR"
mkdir -p "$BUNDLE_DIR"

# Copy spec files, strip workbench chrome, and generate SPEC_COMBINED.md + AGENT_SPEC_HANDOVER.md.
MANIFEST_JSON="$(python3 - "$SRC_DIR" "$BUNDLE_DIR" "$SLUG" <<'PYEOF'
import json, os, re, shutil, sys

src_dir, bundle_dir, slug = sys.argv[1:4]
meta_path = os.path.join(src_dir, "spec-meta.json")

meta = {}
if os.path.isfile(meta_path):
    with open(meta_path, "r", encoding="utf-8") as fh:
        meta = json.load(fh)

workbench_only = set()
for p in (meta.get("workbenchOnly") or []):
    if isinstance(p, str):
        workbench_only.add(os.path.normpath(p).lstrip("/").replace(os.sep, "/"))

def is_stripped(rel_path):
    if rel_path in ("App.tsx", "spec/index.ts", "arti.json"):
        return True
    if rel_path.startswith("workbench/"):
        return True
    if rel_path in workbench_only:
        return True
    return False

copied_files = []
stripped_files = []

for root, dirs, filenames in os.walk(src_dir):
    dirs[:] = [d for d in sorted(dirs) if d not in (".git", "node_modules", "__pycache__")]
    for name in sorted(filenames):
        if name == ".DS_Store":
            continue
        full = os.path.join(root, name)
        rel = os.path.relpath(full, src_dir).replace(os.sep, "/")
        if is_stripped(rel):
            stripped_files.append(rel)
            continue
        dest = os.path.join(bundle_dir, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copy2(full, dest)
        copied_files.append(rel)

copied_files.sort()
stripped_files.sort()

# Extract metadata fields with graceful fallbacks.
title = str(meta.get("title") or meta.get("name") or slug)
subtitle = str(meta.get("subtitle") or meta.get("summary") or "").strip()
kind = str(meta.get("kind") or "tech-spec").strip()
status = str(meta.get("status") or "draft").strip()
target_release = str(meta.get("targetRelease") or meta.get("target_release") or "").strip()

owner_val = meta.get("owner")
owners_list = meta.get("owners")
if isinstance(owner_val, str) and owner_val.strip():
    owner_display = owner_val.strip()
elif isinstance(owners_list, list) and owners_list:
    owner_display = ", ".join(str(o).strip() for o in owners_list if str(o).strip())
else:
    owner_display = "Unassigned"

raw_version = meta.get("version")
version = str(raw_version).strip() if isinstance(raw_version, (str, int, float)) and str(raw_version).strip() else ""
version_tag = ""
if version:
    sanitized = re.sub(r"[^a-zA-Z0-9._-]+", "-", version).strip("-._")
    if sanitized:
        if len(sanitized) > 1 and sanitized[0] in ("v", "V") and sanitized[1].isalnum():
            version_tag = "v" + sanitized[1:]
        else:
            version_tag = "v" + sanitized

# Resolve ordered markdown docs from spec-meta.json.docs + any extra spec/*.md or sections/*.md.
md_candidates = [f for f in copied_files if (f.startswith("spec/") or f.startswith("sections/")) and f.endswith(".md")]
raw_docs = meta.get("docs") if isinstance(meta.get("docs"), list) else []

ordered_docs = []
seen_paths = set()

def sort_key(pair):
    idx, item = pair
    order = item.get("order") if isinstance(item, dict) else None
    return (order if isinstance(order, (int, float)) else 10**9, idx)

for _, d in sorted(enumerate(raw_docs), key=sort_key):
    if not isinstance(d, dict):
        continue
    rel_p = str(d.get("path") or "").strip()
    if not rel_p:
        continue
    norm_p = os.path.normpath(rel_p).lstrip("/").replace(os.sep, "/")
    full_p = os.path.join(bundle_dir, norm_p)
    if os.path.isfile(full_p) and norm_p not in seen_paths:
        ordered_docs.append({
            "id": str(d.get("id") or os.path.splitext(os.path.basename(norm_p))[0]),
            "path": norm_p,
            "title": str(d.get("title") or os.path.splitext(os.path.basename(norm_p))[0]),
            "summary": str(d.get("summary") or "").strip(),
        })
        seen_paths.add(norm_p)

for extra_p in sorted(md_candidates):
    if extra_p not in seen_paths:
        ordered_docs.append({
            "id": os.path.splitext(os.path.basename(extra_p))[0],
            "path": extra_p,
            "title": os.path.splitext(os.path.basename(extra_p))[0],
            "summary": "",
        })
        seen_paths.add(extra_p)

# Parse acceptance criteria checkboxes (- [x] vs - [ ]) from all spec/sections markdown files.
criteria_done = 0
criteria_unchecked = 0
done_re = re.compile(r"^\s*[-*]\s+\[[xX]\]\s+")
todo_re = re.compile(r"^\s*[-*]\s+\[\s\]\s+")

doc_contents = {}
for doc in ordered_docs:
    full_p = os.path.join(bundle_dir, doc["path"])
    with open(full_p, "r", encoding="utf-8") as fh:
        content = fh.read()
    doc_contents[doc["path"]] = content
    for line in content.splitlines():
        if done_re.match(line):
            criteria_done += 1
        elif todo_re.match(line):
            criteria_unchecked += 1

criteria_total = criteria_done + criteria_unchecked

# Analyze decisions, open questions, comments, and optional phases.
decisions = [d for d in (meta.get("decisions") or []) if isinstance(d, dict)]
open_questions_all = [q for q in (meta.get("openQuestions") or []) if isinstance(q, dict)]
comments_all = [c for c in (meta.get("comments") or []) if isinstance(c, dict)]
phases = [p for p in (meta.get("phases") or []) if isinstance(p, dict)]

def is_phase_done(p):
    return str(p.get("status") or "").strip().lower() in ("done", "completed", "shipped")

phases_total = len(phases)
phases_done = sum(1 for p in phases if is_phase_done(p))

def md_cell(val):
    return str(val or "").replace("\r", " ").replace("\n", " ").replace("|", "\\|").strip()

def format_phase_ticket(p):
    ticket = md_cell(p.get("ticket") or "")
    ticket_url = str(p.get("ticketUrl") or p.get("ticket_url") or "").strip()
    if ticket and ticket_url:
        return f"[{ticket}]({ticket_url})"
    if ticket:
        return f"`{ticket}`"
    if ticket_url:
        return f"[Ticket]({ticket_url})"
    return "—"

def format_phase_links(p):
    parts = []
    pr_url = str(p.get("prUrl") or p.get("pr_url") or "").strip()
    if pr_url:
        parts.append(f"[PR]({pr_url})")
    raw_links = p.get("links")
    if isinstance(raw_links, list):
        for item in raw_links:
            if isinstance(item, dict):
                lbl = md_cell(item.get("label") or item.get("title") or item.get("kind") or "Link")
                url = str(item.get("url") or item.get("href") or "").strip()
                if url:
                    parts.append(f"[{lbl}]({url})")
                elif lbl:
                    parts.append(lbl)
            elif isinstance(item, str) and item.strip():
                parts.append(f"[Link]({item.strip()})")
    return ", ".join(parts) if parts else "—"

def is_question_open(q):
    if q.get("resolved") is True:
        return False
    q_status = str(q.get("status") or "").strip().lower()
    if q_status in ("resolved", "closed", "answered"):
        return False
    return True

def is_question_blocking(q):
    if not is_question_open(q):
        return False
    if q.get("blocking") is True:
        return True
    prio = str(q.get("priority") or q.get("severity") or "").strip().lower()
    if prio in ("blocking", "blocker", "p0", "critical"):
        return True
    q_text = str(q.get("question") or "").lower()
    if "[blocking]" in q_text or "blocker:" in q_text:
        return True
    return False

open_questions_unresolved = [q for q in open_questions_all if is_question_open(q)]
blocking_questions = [q for q in open_questions_unresolved if is_question_blocking(q)]

def is_comment_open(c):
    if c.get("resolved") is True:
        return False
    c_status = str(c.get("status") or "open").strip().lower()
    return c_status != "resolved"

open_comments = [c for c in comments_all if is_comment_open(c)]

# Collect linked companion artifacts from both linkedArtifacts and links.
linked_artifacts = []
seen_links = set()
for key in ("linkedArtifacts", "links"):
    items = meta.get(key)
    if not isinstance(items, list):
        continue
    for item in items:
        if isinstance(item, dict):
            label = str(item.get("label") or item.get("title") or item.get("name") or item.get("artifactId") or "Companion Artifact").strip()
            url = str(item.get("url") or item.get("href") or item.get("artifactId") or "").strip()
            lkind = str(item.get("kind") or item.get("type") or "artifact").strip()
            sig = (label, url)
            if sig not in seen_links:
                seen_links.add(sig)
                linked_artifacts.append({"label": label, "url": url, "kind": lkind})
        elif isinstance(item, str) and item.strip():
            sig = (item.strip(), item.strip())
            if sig not in seen_links:
                seen_links.add(sig)
                linked_artifacts.append({"label": item.strip(), "url": item.strip(), "kind": "artifact"})

# 1. Generate SPEC_COMBINED.md
combined_lines = [
    f"# {title}",
    "",
]
if subtitle:
    combined_lines.extend([f"> {subtitle}", ""])

meta_bits = [f"**Kind:** `{kind}`", f"**Status:** `{status}`", f"**Owner:** {owner_display}"]
if version:
    meta_bits.append(f"**Version:** `{version}`")
if target_release:
    meta_bits.append(f"**Target Release:** `{target_release}`")
combined_lines.extend([" | ".join(meta_bits), "", "---", ""])

for idx, doc in enumerate(ordered_docs):
    if idx > 0:
        combined_lines.extend(["", "---", ""])
    body = doc_contents.get(doc["path"], "").strip()
    if not body.startswith("#"):
        combined_lines.extend([f"## {doc['title']}", ""])
    combined_lines.append(body)
    combined_lines.append("")

combined_lines.extend(["---", "", "## Decision Log", ""])
if decisions:
    for d in decisions:
        did = str(d.get("id") or "ADR").strip()
        dtitle = str(d.get("title") or "Untitled Decision").strip()
        dstatus = str(d.get("status") or "proposed").strip()
        locked_badge = " (LOCKED)" if d.get("locked") else ""
        combined_lines.append(f"### {did}: {dtitle} — `{dstatus}`{locked_badge}")
        combined_lines.append("")
        rationale = str(d.get("rationale") or "").strip()
        if rationale:
            combined_lines.append(f"- **Rationale:** {rationale}")
        alts = d.get("alternatives")
        if isinstance(alts, list) and alts:
            combined_lines.append("- **Alternatives Rejected:** " + "; ".join(str(a).strip() for a in alts if str(a).strip()))
        decided_at = str(d.get("decidedAt") or "").strip()
        if decided_at:
            combined_lines.append(f"- **Decided At:** {decided_at}")
        combined_lines.append("")
else:
    combined_lines.extend(["_No architecture decisions recorded._", ""])

combined_lines.extend(["---", "", "## Open Questions", ""])
if open_questions_all:
    for q in open_questions_all:
        qid = str(q.get("id") or "OQ").strip()
        qtext = str(q.get("question") or "").strip()
        qowner = str(q.get("owner") or "Unassigned").strip()
        qopen = is_question_open(q)
        qblock = is_question_blocking(q)
        badge = "RESOLVED" if not qopen else ("BLOCKING" if qblock else "OPEN")
        combined_lines.append(f"- **[{badge}] {qid}** ({qowner}): {qtext}")
        rec = str(q.get("recommendation") or "").strip()
        if rec:
            combined_lines.append(f"  - *Recommendation:* {rec}")
        res = str(q.get("resolution") or "").strip()
        if res:
            combined_lines.append(f"  - *Resolution:* {res}")
    combined_lines.append("")
else:
    combined_lines.extend(["_No open questions._", ""])

if phases:
    combined_lines.extend([
        "---",
        "",
        "## Phases & Completion",
        "",
        "| Phase | Title | Status | Owner | Ticket | PR & Links | Completed |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ])
    for idx, p in enumerate(phases, start=1):
        pid = md_cell(p.get("id") or f"P{idx}")
        ptitle = md_cell(p.get("title") or "Untitled Phase")
        pstatus = md_cell(p.get("status") or "todo")
        powner = md_cell(p.get("owner") or "—")
        pticket = format_phase_ticket(p)
        plinks = format_phase_links(p)
        pcompleted = md_cell(p.get("completedAt") or "—")
        combined_lines.append(
            f"| `{pid}` | {ptitle} | `{pstatus}` | {powner} | {pticket} | {plinks} | {pcompleted} |"
        )
    combined_lines.append("")

combined_path = os.path.join(bundle_dir, "SPEC_COMBINED.md")
with open(combined_path, "w", encoding="utf-8") as fh:
    fh.write("\n".join(combined_lines).rstrip() + "\n")

# 2. Generate AGENT_SPEC_HANDOVER.md
readiness_status = "Ready for Implementation"
if len(blocking_questions) > 0 or len(open_comments) > 0:
    readiness_status = "Needs Attention Before Build"

handover_lines = [
    f"# Agent Spec Handover — {title}",
    "",
]
if subtitle:
    handover_lines.extend([subtitle, ""])

handover_lines.extend([
    "> **Workbench chrome stripped:** `App.tsx`, `spec/index.ts`, and `workbench/*` have been removed. Use `SPEC_COMBINED.md` for a single-file read or individual `spec/*.md` files for section-scoped work.",
    "",
    "## Spec Header",
    "",
    "| Field | Value |",
    "| --- | --- |",
    f"| **Title** | {title} |",
    f"| **Kind** | `{kind}` |",
    f"| **Status** | `{status}` |",
    f"| **Version** | `{version or 'unversioned'}` |",
    f"| **Owner** | {owner_display} |",
    f"| **Target Release** | `{target_release or '—'}` |",
    "",
    "## Build Readiness Summary",
    "",
    f"**Overall Verdict:** {readiness_status}",
    "",
    "| Check | Count | Notes |",
    "| --- | --- | --- |",
    f"| **Acceptance Criteria** | {criteria_done} / {criteria_total} done ({criteria_unchecked} unchecked) | Parsed from `- [x]` / `- [ ]` checkboxes in spec Markdown files. |",
    f"| **Open Questions** | {len(open_questions_unresolved)} open ({len(blocking_questions)} blocking) | From `spec-meta.json` (`openQuestions`). |",
    f"| **Unresolved `@agent` Comments** | {len(open_comments)} open | From `spec-meta.json` (`comments` where `status !== \"resolved\"`). |",
])

if phases_total > 0:
    handover_lines.append(
        f"| **Phases** | {phases_done} / {phases_total} done | From `spec-meta.json` (`phases`). |"
    )

handover_lines.append("")

if blocking_questions:
    handover_lines.append("### Blocking Open Questions")
    handover_lines.append("")
    for q in blocking_questions:
        qid = str(q.get("id") or "OQ").strip()
        qtext = str(q.get("question") or "").strip()
        qowner = str(q.get("owner") or "Unassigned").strip()
        handover_lines.append(f"- **{qid}** ({qowner}): {qtext}")
    handover_lines.append("")

if open_comments:
    handover_lines.append("### Unresolved Comments")
    handover_lines.append("")
    for c in open_comments:
        cid = str(c.get("id") or "cmt").strip()
        cdoc = str(c.get("docId") or "spec").strip()
        ctext = str(c.get("text") or "").strip()
        cstatus = str(c.get("status") or "open").strip()
        handover_lines.append(f"- **{cid}** (`{cdoc}`, `{cstatus}`): {ctext}")
    handover_lines.append("")

if phases:
    handover_lines.extend([
        "## Phases & Completion Tracker",
        "",
        f"**Progress:** {phases_done} / {phases_total} phases done.",
        "",
        "| Phase | Title | Status | Owner | Ticket | PR & Links | Completed |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ])
    for idx, p in enumerate(phases, start=1):
        pid = md_cell(p.get("id") or f"P{idx}")
        ptitle = md_cell(p.get("title") or "Untitled Phase")
        pstatus = md_cell(p.get("status") or "todo")
        powner = md_cell(p.get("owner") or "—")
        pticket = format_phase_ticket(p)
        plinks = format_phase_links(p)
        pcompleted = md_cell(p.get("completedAt") or "—")
        handover_lines.append(
            f"| `{pid}` | {ptitle} | `{pstatus}` | {powner} | {pticket} | {plinks} | {pcompleted} |"
        )
    handover_lines.extend([
        "",
        "> **Implementing Agent Update Rule:** As you implement each phase, update its entry in `spec-meta.json.phases[]` via `update_artifact` — advance `status` (`in-progress` → `in-review` → `done`), attach `prUrl`, `ticket`, and any `links` (e.g. an `arti:reviews` PR walkthrough URL), and set `completedAt` (ISO-8601) when done.",
        "",
    ])

handover_lines.extend([
    "## Linked Companion Artifacts",
    "",
])
if linked_artifacts:
    for la in linked_artifacts:
        label = la["label"]
        url = la["url"]
        lkind = la["kind"]
        if url:
            handover_lines.append(f"- **[{label}]({url})** (`{lkind}`)")
        else:
            handover_lines.append(f"- **{label}** (`{lkind}`)")
else:
    handover_lines.append("- *(none linked in `spec-meta.json`)*")
handover_lines.append("")

all_bundle_files = sorted(["AGENT_SPEC_HANDOVER.md", "SPEC_COMBINED.md"] + copied_files)

handover_lines.extend([
    "## File Inventory",
    "",
])
for f in all_bundle_files:
    handover_lines.append(f"- `{f}`")
handover_lines.append("")

handover_lines.extend([
    "## Coding-Agent Implementation Instructions",
    "",
    "1. **Read the full spec first:** Start with `SPEC_COMBINED.md` (or read `spec/*.md` in `spec-meta.json.docs` order) before writing any code.",
    "2. **Respect locked ADRs:** Treat every `locked: true` or `accepted` entry in the Decision Log (`spec-meta.json.decisions`) as a hard architectural constraint.",
    "3. **Resolve blockers before guessing:** If `Blocking Open Questions` or `Unresolved Comments` above are non-empty, confirm answers with the spec owner before implementing affected behavior.",
    "4. **Verify every acceptance criterion:** Map each `- [ ]` checkbox in the spec to automated tests (unit, integration, or E2E) and verify all pass.",
    "5. **Cross-reference companion artifacts:** Inspect any linked architecture diagrams, UI mockups, or Arti folders listed above so contracts, states, and visual details stay aligned.",
    "6. **Stay within scope:** Honor the spec's explicit Non-Goals and run the target repository's typecheck, lint, and test suites before opening a PR.",
    "",
])

handover_path = os.path.join(bundle_dir, "AGENT_SPEC_HANDOVER.md")
with open(handover_path, "w", encoding="utf-8") as fh:
    fh.write("\n".join(handover_lines))

print(json.dumps({
    "files": all_bundle_files,
    "strippedFiles": stripped_files,
    "version": version,
    "versionTag": version_tag,
    "readiness": {
        "criteriaDone": criteria_done,
        "criteriaTotal": criteria_total,
        "openQuestions": len(open_questions_unresolved),
        "blockingQuestions": len(blocking_questions),
        "openComments": len(open_comments),
        "phasesDone": phases_done,
        "phasesTotal": phases_total,
    },
    "linkedArtifacts": linked_artifacts,
}))
PYEOF
)"

VERSION_TAG="$(python3 - "$MANIFEST_JSON" <<'PYEOF'
import json, sys
print(json.loads(sys.argv[1]).get("versionTag") or "")
PYEOF
)"

if [ -n "$VERSION_TAG" ]; then
  ZIP_PATH="${OUT_DIR}/${SLUG}-${VERSION_TAG}-spec-handover.zip"
else
  ZIP_PATH="${OUT_DIR}/${SLUG}-spec-handover.zip"
fi
rm -f "$ZIP_PATH"

if command -v zip >/dev/null 2>&1; then
  (cd "$BUNDLE_DIR" && zip -qr "$ZIP_PATH" .)
else
  python3 - "$BUNDLE_DIR" "$ZIP_PATH" <<'PYEOF'
import os, sys, zipfile

bundle_dir, zip_path = sys.argv[1:3]
with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for root, _, filenames in os.walk(bundle_dir):
        for name in sorted(filenames):
            full = os.path.join(root, name)
            rel = os.path.relpath(full, bundle_dir).replace(os.sep, "/")
            zf.write(full, arcname=rel)
PYEOF
fi

python3 - "$BUNDLE_DIR" "$ZIP_PATH" "$SLUG" "$SOURCE_MODE" "$MANIFEST_JSON" <<'PYEOF'
import json, os, sys

bundle_dir, zip_path, slug, source_mode, manifest_raw = sys.argv[1:6]
manifest = json.loads(manifest_raw)
files = manifest["files"]
stripped = manifest["strippedFiles"]
version = manifest.get("version") or None

summary = {
    "ok": True,
    "slug": slug,
    "sourceMode": source_mode,
    "bundleDir": os.path.abspath(bundle_dir),
    "zipPath": os.path.abspath(zip_path),
    "version": version,
    "fileCount": len(files),
    "files": files,
    "strippedFiles": stripped,
    "readiness": manifest["readiness"],
    "linkedArtifacts": manifest["linkedArtifacts"],
}
print(json.dumps(summary, indent=2))
PYEOF

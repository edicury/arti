#!/usr/bin/env bash
# Fetch PR metadata and a filtered, size-capped unified diff for pr-review-artifact.
#
# Usage:
#   fetch-pr.sh [pr-ref] [--out <dir>]
#
# Accepted pr-ref formats:
#   https://github.com/owner/repo/pull/123   (with or without trailing /files, etc.)
#   owner/repo#123
#   #123
#   123
#   (omitted) -> current branch's PR (or local git diff against merge-base)
#
# Fallback chain:
#   1. gh CLI (`gh pr view` + `gh pr diff --patch`)
#   2. GitHub REST API via `curl` (uses GITHUB_TOKEN / GH_TOKEN if set)
#   3. Local `git diff <merge-base>...HEAD`
#
# Outputs written to <out-dir> (default: /tmp/arti-pr-review):
#   meta.json           Normalized PR/branch metadata
#   filtered.patch      Diff with lockfiles/dist/min/map/snap removed & capped
#   filtered-files.txt  Excluded files (tab-separated: path\treason)
#
# Prints a concise JSON summary to stdout; diagnostics go to stderr.

set -euo pipefail

OUT_DIR="/tmp/arti-pr-review"
PR_REF=""
MAX_FILE_LINES=300
MAX_TOTAL_LINES=2500

usage() {
  cat >&2 <<'EOF'
Usage: fetch-pr.sh [pr-ref] [--out <dir>]

Options:
  pr-ref       GitHub PR URL, owner/repo#123, #123, 123, or omit for current branch
  --out <dir>  Output directory (default: /tmp/arti-pr-review)
  -h, --help   Show this help message
EOF
  exit 2
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --out)
      [ "$#" -ge 2 ] || { echo "Error: --out requires a directory argument" >&2; exit 2; }
      OUT_DIR="$2"
      shift 2
      ;;
    --out=*)
      OUT_DIR="${1#*=}"
      shift
      ;;
    -h|--help)
      usage
      ;;
    -*)
      echo "Error: unknown option: $1" >&2
      usage
      ;;
    *)
      if [ -z "$PR_REF" ]; then
        PR_REF="$1"
      else
        echo "Error: unexpected extra argument: $1" >&2
        usage
      fi
      shift
      ;;
  esac
done

mkdir -p "$OUT_DIR"
RAW_PATCH="$OUT_DIR/.raw.patch"
META_JSON="$OUT_DIR/meta.json"
FILTERED_PATCH="$OUT_DIR/filtered.patch"
FILTERED_FILES="$OUT_DIR/filtered-files.txt"
STATS_ENV="$OUT_DIR/.filter-stats.env"

: > "$RAW_PATCH"
: > "$FILTERED_PATCH"
: > "$FILTERED_FILES"

json_escape() {
  awk '
    BEGIN { ORS = "" }
    {
      if (NR > 1) printf "\\n"
      gsub(/\\/, "\\\\")
      gsub(/"/, "\\\"")
      gsub(/\t/, "\\t")
      gsub(/\r/, "\\r")
      printf "%s", $0
    }
  '
}

# Parse PR_REF into OWNER, REPO, PR_NUM when present
OWNER=""
REPO=""
PR_NUM=""

parse_pr_ref() {
  local ref="$1"
  if [ -z "$ref" ]; then
    return 0
  fi

  if [[ "$ref" =~ ^https?://github\.com/([^/]+)/([^/]+)/pull/([0-9]+) ]]; then
    OWNER="${BASH_REMATCH[1]}"
    REPO="${BASH_REMATCH[2]}"
    PR_NUM="${BASH_REMATCH[3]}"
  elif [[ "$ref" =~ ^([^/#]+)/([^/#]+)#([0-9]+)$ ]]; then
    OWNER="${BASH_REMATCH[1]}"
    REPO="${BASH_REMATCH[2]}"
    PR_NUM="${BASH_REMATCH[3]}"
  elif [[ "$ref" =~ ^#?([0-9]+)$ ]]; then
    PR_NUM="${BASH_REMATCH[1]}"
  else
    echo "Error: unrecognized PR ref format: $ref" >&2
    exit 2
  fi
}

infer_owner_repo_from_git() {
  if [ -n "$OWNER" ] && [ -n "$REPO" ]; then
    return 0
  fi
  if ! command -v git >/dev/null 2>&1; then
    return 1
  fi
  local remote_url
  remote_url="$(git remote get-url origin 2>/dev/null || true)"
  if [ -z "$remote_url" ]; then
    return 1
  fi
  if [[ "$remote_url" =~ github\.com[:/]([^/]+)/([^/.]+)(\.git)?$ ]]; then
    OWNER="${BASH_REMATCH[1]}"
    REPO="${BASH_REMATCH[2]}"
    return 0
  fi
  return 1
}

fetch_via_gh() {
  command -v gh >/dev/null 2>&1 || return 1

  local -a gh_args=()
  if [ -n "$OWNER" ] && [ -n "$REPO" ]; then
    gh_args+=(-R "${OWNER}/${REPO}")
  fi
  if [ -n "$PR_NUM" ]; then
    gh_args+=("$PR_NUM")
  fi

  local fields="number,title,body,url,state,isDraft,author,baseRefName,headRefName,headRefOid,additions,deletions,changedFiles,files,commits,labels,reviewDecision"
  echo "Fetching PR via gh CLI..." >&2

  if ! gh pr view ${gh_args[@]+"${gh_args[@]}"} --json "$fields" > "$META_JSON" 2>/dev/null; then
    return 1
  fi
  if ! gh pr diff ${gh_args[@]+"${gh_args[@]}"} > "$RAW_PATCH" 2>/dev/null; then
    return 1
  fi
  return 0
}

fetch_via_github_api() {
  command -v curl >/dev/null 2>&1 || return 1
  infer_owner_repo_from_git || true
  if [ -z "$OWNER" ] || [ -z "$REPO" ] || [ -z "$PR_NUM" ]; then
    return 1
  fi

  echo "Fetching PR ${OWNER}/${REPO}#${PR_NUM} via GitHub REST API..." >&2
  local token="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
  local -a auth_hdr=()
  if [ -n "$token" ]; then
    auth_hdr=(-H "Authorization: Bearer ${token}")
  fi

  local pr_json="$OUT_DIR/.api-pr.json"
  local files_json="$OUT_DIR/.api-files.json"

  if ! curl -fsSL \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    ${auth_hdr[@]+"${auth_hdr[@]}"} \
    "https://api.github.com/repos/${OWNER}/${REPO}/pulls/${PR_NUM}" \
    -o "$pr_json" 2>/dev/null; then
    return 1
  fi

  curl -fsSL \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    ${auth_hdr[@]+"${auth_hdr[@]}"} \
    "https://api.github.com/repos/${OWNER}/${REPO}/pulls/${PR_NUM}/files?per_page=100" \
    -o "$files_json" 2>/dev/null || printf '[]\n' > "$files_json"

  if ! curl -fsSL \
    -H "Accept: application/vnd.github.v3.diff" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    ${auth_hdr[@]+"${auth_hdr[@]}"} \
    "https://api.github.com/repos/${OWNER}/${REPO}/pulls/${PR_NUM}" \
    -o "$RAW_PATCH" 2>/dev/null; then
    return 1
  fi

  if command -v python3 >/dev/null 2>&1; then
    python3 - "$pr_json" "$files_json" "$META_JSON" <<'PY'
import json, sys
pr = json.load(open(sys.argv[1]))
files = json.load(open(sys.argv[2]))
meta = {
    "number": pr.get("number"),
    "title": pr.get("title", ""),
    "body": pr.get("body") or "",
    "url": pr.get("html_url", ""),
    "state": (pr.get("state") or "").upper(),
    "isDraft": bool(pr.get("draft", False)),
    "author": {"login": (pr.get("user") or {}).get("login", "")},
    "baseRefName": (pr.get("base") or {}).get("ref", ""),
    "headRefName": (pr.get("head") or {}).get("ref", ""),
    "headRefOid": (pr.get("head") or {}).get("sha", ""),
    "additions": pr.get("additions", 0),
    "deletions": pr.get("deletions", 0),
    "changedFiles": pr.get("changed_files", len(files)),
    "labels": [{"name": l.get("name", "")} for l in pr.get("labels", [])],
    "files": [
        {
            "path": f.get("filename", ""),
            "additions": f.get("additions", 0),
            "deletions": f.get("deletions", 0),
        }
        for f in files
    ],
}
with open(sys.argv[3], "w") as out:
    json.dump(meta, out, indent=2)
PY
  else
    cp "$pr_json" "$META_JSON"
  fi
  rm -f "$pr_json" "$files_json"
  return 0
}

fetch_via_git_local() {
  command -v git >/dev/null 2>&1 || return 1
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 1

  echo "Falling back to local git diff..." >&2
  local base_ref=""
  local candidate
  for candidate in origin/main origin/master main master; do
    if git rev-parse --verify "$candidate" >/dev/null 2>&1; then
      base_ref="$candidate"
      break
    fi
  done

  local merge_base=""
  if [ -n "$base_ref" ]; then
    merge_base="$(git merge-base "$base_ref" HEAD 2>/dev/null || true)"
  fi
  if [ -z "$merge_base" ]; then
    merge_base="$(git rev-parse HEAD~1 2>/dev/null || git hash-object -t tree /dev/null)"
    base_ref="HEAD~1"
  fi

  local head_branch head_sha title author_name
  head_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo HEAD)"
  head_sha="$(git rev-parse HEAD 2>/dev/null || echo "")"
  title="$(git log -1 --pretty=%s 2>/dev/null || echo "Local branch diff")"
  author_name="$(git log -1 --pretty=%an 2>/dev/null || echo "local")"

  git diff "${merge_base}...HEAD" > "$RAW_PATCH"

  local additions=0 deletions=0 changed_files=0
  local files_json_items=""
  while IFS=$'\t' read -r add del path; do
    [ -n "${path:-}" ] || continue
    changed_files=$((changed_files + 1))
    local add_num=0 del_num=0
    [[ "$add" =~ ^[0-9]+$ ]] && add_num="$add"
    [[ "$del" =~ ^[0-9]+$ ]] && del_num="$del"
    additions=$((additions + add_num))
    deletions=$((deletions + del_num))
    local esc_path
    esc_path="$(printf '%s' "$path" | json_escape)"
    if [ -n "$files_json_items" ]; then
      files_json_items="${files_json_items},"
    fi
    files_json_items="${files_json_items}{\"path\":\"${esc_path}\",\"additions\":${add_num},\"deletions\":${del_num}}"
  done < <(git diff --numstat "${merge_base}...HEAD")

  infer_owner_repo_from_git || true
  local esc_title esc_author esc_base esc_head esc_sha
  esc_title="$(printf '%s' "$title" | json_escape)"
  esc_author="$(printf '%s' "$author_name" | json_escape)"
  esc_base="$(printf '%s' "$base_ref" | json_escape)"
  esc_head="$(printf '%s' "$head_branch" | json_escape)"
  esc_sha="$(printf '%s' "$head_sha" | json_escape)"

  cat > "$META_JSON" <<EOF
{
  "number": null,
  "title": "${esc_title}",
  "body": "",
  "url": "",
  "state": "LOCAL",
  "isDraft": false,
  "author": { "login": "${esc_author}" },
  "baseRefName": "${esc_base}",
  "headRefName": "${esc_head}",
  "headRefOid": "${esc_sha}",
  "additions": ${additions},
  "deletions": ${deletions},
  "changedFiles": ${changed_files},
  "labels": [],
  "files": [${files_json_items}]
}
EOF
  return 0
}

filter_patch() {
  awk \
    -v max_file="$MAX_FILE_LINES" \
    -v max_total="$MAX_TOTAL_LINES" \
    -v filtered_out="$FILTERED_FILES" \
    -v stats_file="$STATS_ENV" \
  '
    function filter_reason(path,    base) {
      base = path
      sub(/^.*\//, "", base)
      if (base == "pnpm-lock.yaml" || base == "package-lock.json" || base == "yarn.lock" || base == "Cargo.lock" || base == "go.sum") {
        return "lockfile"
      }
      if (path ~ /(^|\/)dist\//) {
        return "build-output"
      }
      if (base ~ /\.min\.[^.]+$/) {
        return "minified"
      }
      if (base ~ /\.map$/) {
        return "source-map"
      }
      if (base ~ /\.snap$/) {
        return "snapshot"
      }
      return ""
    }

    function flush_truncated_file() {
      if (in_file && !skip_file && file_omitted > 0 && !total_capped) {
        printf "# ... truncated %s after %d lines (%d lines omitted)\n", current_path, max_file, file_omitted
        total_lines++
        truncated_files++
      }
    }

    BEGIN {
      in_file = 0
      skip_file = 0
      file_lines = 0
      file_omitted = 0
      total_lines = 0
      filtered_count = 0
      truncated_files = 0
      total_capped = 0
      current_path = ""
    }

    /^diff --git / {
      flush_truncated_file()
      in_file = 1
      file_lines = 0
      file_omitted = 0

      # Extract b/<path> from "diff --git a/... b/..."
      line = $0
      sub(/^diff --git /, "", line)
      if (match(line, / b\/.+$/)) {
        current_path = substr(line, RSTART + 3)
      } else {
        current_path = $NF
        sub(/^b\//, "", current_path)
      }
      gsub(/^"|"$/, "", current_path)

      reason = filter_reason(current_path)
      if (reason != "") {
        skip_file = 1
        filtered_count++
        printf "%s\t%s\n", current_path, reason >> filtered_out
        next
      } else {
        skip_file = 0
      }
    }

    {
      if (skip_file) next
      if (total_capped) next

      file_lines++
      if (file_lines > max_file) {
        file_omitted++
        next
      }
      if (total_lines >= max_total) {
        total_capped = 1
        printf "# ... total diff truncated at %d lines\n", max_total
        next
      }
      print $0
      total_lines++
    }

    END {
      flush_truncated_file()
      printf "PATCH_LINES=%d\n", total_lines > stats_file
      printf "FILTERED_OUT_COUNT=%d\n", filtered_count >> stats_file
      printf "TRUNCATED_FILES_COUNT=%d\n", truncated_files >> stats_file
      printf "TOTAL_TRUNCATED=%s\n", (total_capped ? "true" : "false") >> stats_file
    }
  ' "$RAW_PATCH" > "$FILTERED_PATCH"
}

parse_pr_ref "$PR_REF"

SOURCE=""
if fetch_via_gh; then
  SOURCE="gh"
elif fetch_via_github_api; then
  SOURCE="github_api"
elif fetch_via_git_local; then
  SOURCE="git_local"
else
  echo "Error: failed to fetch PR via gh CLI, GitHub REST API, and local git diff." >&2
  exit 1
fi

filter_patch
rm -f "$RAW_PATCH"

# shellcheck disable=SC1090
source "$STATS_ENV"
rm -f "$STATS_ENV"

PATCH_BYTES="$(wc -c < "$FILTERED_PATCH" | tr -d ' ')"

# Extract summary fields from meta.json cleanly (python3 preferred, awk fallback)
SUMMARY_PR_NUM="null"
SUMMARY_URL=""
SUMMARY_HEAD_SHA=""
SUMMARY_TITLE=""
SUMMARY_CHANGED_FILES="0"

if command -v python3 >/dev/null 2>&1; then
  SUMMARY_ENV="$OUT_DIR/.summary.env"
  python3 - "$META_JSON" > "$SUMMARY_ENV" <<'PY'
import json, shlex, sys
try:
    m = json.load(open(sys.argv[1]))
except Exception:
    m = {}
num = m.get("number")
print("SUMMARY_PR_NUM=" + (str(num) if isinstance(num, int) and not isinstance(num, bool) else "null"))
print("SUMMARY_URL=" + shlex.quote(str(m.get("url") or "")))
print("SUMMARY_HEAD_SHA=" + shlex.quote(str(m.get("headRefOid") or "")))
print("SUMMARY_TITLE=" + shlex.quote(str(m.get("title") or "")))
cf = m.get("changedFiles")
print("SUMMARY_CHANGED_FILES=" + (str(cf) if isinstance(cf, int) and not isinstance(cf, bool) else "0"))
PY
  # shellcheck disable=SC1090
  source "$SUMMARY_ENV"
  rm -f "$SUMMARY_ENV"
fi

REPO_SLUG=""
if [ -n "$OWNER" ] && [ -n "$REPO" ]; then
  REPO_SLUG="${OWNER}/${REPO}"
elif [[ "$SUMMARY_URL" =~ ^https?://github\.com/([^/]+/[^/]+)/pull/ ]]; then
  REPO_SLUG="${BASH_REMATCH[1]}"
fi

ESC_REPO="$(printf '%s' "$REPO_SLUG" | json_escape)"
ESC_URL="$(printf '%s' "$SUMMARY_URL" | json_escape)"
ESC_SHA="$(printf '%s' "$SUMMARY_HEAD_SHA" | json_escape)"
ESC_TITLE="$(printf '%s' "$SUMMARY_TITLE" | json_escape)"
ESC_OUT="$(printf '%s' "$OUT_DIR" | json_escape)"
ESC_META="$(printf '%s' "$META_JSON" | json_escape)"
ESC_PATCH="$(printf '%s' "$FILTERED_PATCH" | json_escape)"
ESC_FILT="$(printf '%s' "$FILTERED_FILES" | json_escape)"

cat <<EOF
{
  "source": "${SOURCE}",
  "repo": "${ESC_REPO}",
  "prNumber": ${SUMMARY_PR_NUM},
  "title": "${ESC_TITLE}",
  "url": "${ESC_URL}",
  "headSha": "${ESC_SHA}",
  "changedFiles": ${SUMMARY_CHANGED_FILES},
  "outDir": "${ESC_OUT}",
  "metaPath": "${ESC_META}",
  "patchPath": "${ESC_PATCH}",
  "filteredFilesPath": "${ESC_FILT}",
  "stats": {
    "patchLines": ${PATCH_LINES},
    "patchBytes": ${PATCH_BYTES},
    "filteredOutCount": ${FILTERED_OUT_COUNT},
    "truncatedFilesCount": ${TRUNCATED_FILES_COUNT},
    "totalTruncated": ${TOTAL_TRUNCATED}
  }
}
EOF

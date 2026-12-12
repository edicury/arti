#!/usr/bin/env bash
# Zero-dependency curl fallback for Arti REST API v1.
# Usage:
#   arti-cli.sh create   <title> <mimeType> <file|->
#   arti-cli.sh validate <mimeType> <file|->
#   arti-cli.sh publish  <artifactId> [public|unlisted] [slug]
#   arti-cli.sh get      <artifactId>
#
# Environment:
#   ARTI_API_URL  Base URL of Arti API (default: http://localhost:4000)
#   ARTI_API_KEY  Optional Bearer API key

set -euo pipefail

ARTI_API_URL="${ARTI_API_URL:-http://localhost:4000}"
ARTI_API_URL="${ARTI_API_URL%/}"

usage() {
  cat >&2 <<'EOF'
Usage:
  arti-cli.sh create   <title> <mimeType> <file|->
  arti-cli.sh validate <mimeType> <file|->
  arti-cli.sh publish  <artifactId> [public|unlisted] [slug]
  arti-cli.sh get      <artifactId>

Environment:
  ARTI_API_URL  Arti API base URL (default: http://localhost:4000)
  ARTI_API_KEY  Optional Bearer token
EOF
  exit 2
}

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

read_source() {
  local src="$1"
  if [ "$src" = "-" ]; then
    cat
  elif [ -f "$src" ]; then
    cat "$src"
  else
    printf 'Error: file not found: %s\n' "$src" >&2
    exit 2
  fi
}

api_request() {
  local method="$1"
  local path="$2"
  local body="${3:-}"
  local -a args=(
    -sS
    -w '\n%{http_code}'
    -X "$method"
    -H "Accept: application/json"
  )

  if [ -n "${ARTI_API_KEY:-}" ]; then
    args+=(-H "Authorization: Bearer ${ARTI_API_KEY}")
  fi
  if [ -n "$body" ]; then
    args+=(-H "Content-Type: application/json" --data-raw "$body")
  fi

  local response http_code response_body
  response="$(curl "${args[@]}" "${ARTI_API_URL}${path}")" || exit 1
  http_code="${response##*$'\n'}"
  response_body="${response%$'\n'*}"

  printf '%s\n' "$response_body"

  if [ "$http_code" -ge 200 ] && [ "$http_code" -lt 300 ]; then
    return 0
  elif [ "$http_code" -eq 401 ] || [ "$http_code" -eq 403 ]; then
    exit 3
  elif [ "$http_code" -eq 400 ] || [ "$http_code" -eq 422 ]; then
    exit 2
  else
    exit 1
  fi
}

[ "$#" -ge 1 ] || usage
cmd="$1"
shift

case "$cmd" in
  create)
    [ "$#" -eq 3 ] || usage
    title_esc="$(printf '%s' "$1" | json_escape)"
    mime_esc="$(printf '%s' "$2" | json_escape)"
    content_esc="$(read_source "$3" | json_escape)"
    payload="{\"title\":\"${title_esc}\",\"mimeType\":\"${mime_esc}\",\"content\":\"${content_esc}\"}"
    api_request POST "/v1/artifacts" "$payload"
    ;;
  validate)
    [ "$#" -eq 2 ] || usage
    mime_esc="$(printf '%s' "$1" | json_escape)"
    content_esc="$(read_source "$2" | json_escape)"
    payload="{\"mimeType\":\"${mime_esc}\",\"content\":\"${content_esc}\"}"
    api_request POST "/v1/artifacts/validate" "$payload"
    ;;
  publish)
    [ "$#" -ge 1 ] && [ "$#" -le 3 ] || usage
    artifact_id="$1"
    visibility="${2:-public}"
    slug="${3:-}"
    vis_esc="$(printf '%s' "$visibility" | json_escape)"
    if [ -n "$slug" ]; then
      slug_esc="$(printf '%s' "$slug" | json_escape)"
      payload="{\"visibility\":\"${vis_esc}\",\"slug\":\"${slug_esc}\"}"
    else
      payload="{\"visibility\":\"${vis_esc}\"}"
    fi
    api_request POST "/v1/artifacts/${artifact_id}/publish" "$payload"
    ;;
  get)
    [ "$#" -eq 1 ] || usage
    api_request GET "/v1/artifacts/$1?includeFiles=true"
    ;;
  -h|--help|help)
    usage
    ;;
  *)
    printf 'Unknown command: %s\n' "$cmd" >&2
    usage
    ;;
esac

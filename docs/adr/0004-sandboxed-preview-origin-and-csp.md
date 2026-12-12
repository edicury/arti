# ADR-0004: Sandboxed Preview Origin, Capability Tokens, and CSP

- **Status:** Accepted
- **Date:** 2026-12-11
- **Phase:** 00

## Context

`arti` executes untrusted, LLM-generated HTML, JavaScript, SVG, and React code directly in users' browsers. Executing artifact code on the `apps/web` (Studio) or `apps/api` origin would allow malicious scripts to read session cookies, JWTs, or `localStorage`, and issue authenticated `/v1/*` mutations. Browser Same-Origin Policy, iframe sandboxing, and Content Security Policy must form a hard, defense-in-depth boundary.

## Decision

1. **Dedicated Preview Origin (`apps/preview`):** Untrusted artifacts are served exclusively from an isolated origin separate from `apps/web` and `apps/api`:
   - Local dev / simple self-host: `http://localhost:4001` (distinct origin by port).
   - Self-host with wildcard DNS: `https://<artifact-id>.arti.local` or `https://<artifact-id>.preview.example.com`.
   - Hosted cloud: `https://<artifact-id>.arti-usercontent.com`.
2. **Iframe Sandbox & Security Headers:**
   - Every preview `<iframe>` in `apps/web` and `ui://arti/viewer` sets `sandbox="allow-scripts allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox"`.
   - `allow-same-origin` is omitted by default (unique opaque origin) and is **never** combined with `allow-scripts` on any iframe sharing the Studio origin.
   - `apps/preview` emits `Cross-Origin-Resource-Policy: cross-origin`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`, and `frame-ancestors` restricted to `STUDIO_ORIGIN` and `PREVIEW_FRAME_ANCESTORS`.
3. **Signed Preview Capability Tokens:** Private artifact previews are authorized via short-lived (TTL `<= 5 min`), single-artifact, version-scoped HMAC/JWT preview tokens minted by `apps/api` and consumed only by `apps/preview` to fetch immutable blobs. User cookies and API keys never cross into `apps/preview`.
4. **Type-Aware CSP Matrix:**
   - `application/vnd.arti.react`, `text/mdx`, `text/html`: `script-src 'self' 'unsafe-inline' https://esm.sh` (or configured mirror), `connect-src 'none'` (opt-in allowlist), `object-src 'none'`, `base-uri 'none'`.
   - `image/svg+xml` (static): `script-src 'none'`, `connect-src 'none'`, DOMPurify-sanitized.
   - Data/doc/diagram renderers (`mermaid`, `markdown`, `code`, `csv`, `json`, `vega-lite`, `slides`): `script-src 'self'`, `connect-src 'none'`.
5. **Versioned `postMessage` Bridge (`arti.bridge.v1`):** Host ↔ preview communication uses a typed envelope (`arti:ready`, `arti:resize`, `arti:console`, `arti:runtime-error`, `arti:compile-error`, `arti:theme-sync`, `arti:hot-update`) with strict `event.origin` verification on both sides and bounded console serialization (16 KiB/entry, max 200 entries).

## Consequences

- **Positive:** Compromising an artifact cannot compromise Studio sessions or API credentials; `connect-src 'none'` blocks covert data exfiltration by default; preview tokens limit blast radius to one immutable version for at most 5 minutes.
- **Negative:** Requires running a second HTTP listener (`:4001`) in local dev and configuring wildcard DNS/TLS for per-artifact subdomain isolation in production.

## Invariants

1. Untrusted artifact code never executes on the `apps/web` or `apps/api` origin.
2. `allow-scripts` and `allow-same-origin` are never combined on an iframe sharing the Studio origin.
3. Preview tokens are scoped to `(artifactId, version)`, expire in `<= 5 minutes`, and never grant mutation privileges.
4. Both host and preview reject `postMessage` frames whose `event.origin` is not in the configured allowlist or whose `protocol !== "arti.bridge.v1"`.

const SCOPE_DESCRIPTIONS: Readonly<Record<string, { label: string; description: string }>> = {
  "artifacts:read": {
    label: "Read artifacts",
    description: "View artifact source files, versions, previews, and diagnostics.",
  },
  "artifacts:write": {
    label: "Create & edit artifacts",
    description: "Create new artifacts, commit immutable versions, and stream live edits.",
  },
  "artifacts:delete": {
    label: "Delete artifacts",
    description: "Soft-delete artifacts in your workspace.",
  },
  "shares:write": {
    label: "Publish & share",
    description: "Change visibility, mint share links, and publish embeddable versions.",
  },
  "keys:manage": {
    label: "Manage API keys",
    description: "Create, list, and revoke personal Bearer API keys.",
  },
};

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function extractHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return rawUrl;
  }
}

export interface ConsentPageInput {
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly scope: string;
  readonly state: string | undefined;
  readonly resource: string | undefined;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
  readonly authMode: "local" | "multi-user";
}

export function renderOAuthConsentHtml(input: ConsentPageInput): string {
  const scopes = input.scope.split(/\s+/).filter((s) => s.length > 0);
  const clientHost = extractHost(input.clientId);
  const redirectHost = extractHost(input.redirectUri);

  const scopeItems = scopes
    .map((scopeKey) => {
      const meta = SCOPE_DESCRIPTIONS[scopeKey] ?? {
        label: scopeKey,
        description: "Access granted by this OAuth scope.",
      };
      return `<li class="scope-row">
        <div class="scope-dot" aria-hidden="true"></div>
        <div class="scope-body">
          <div class="scope-head">
            <span class="scope-label">${escapeHtml(meta.label)}</span>
            <code class="scope-tag">${escapeHtml(scopeKey)}</code>
          </div>
          <p class="scope-desc">${escapeHtml(meta.description)}</p>
        </div>
      </li>`;
    })
    .join("");

  const hiddenInputs = [
    ["response_type", "code"],
    ["client_id", input.clientId],
    ["redirect_uri", input.redirectUri],
    ["scope", input.scope],
    ["code_challenge", input.codeChallenge],
    ["code_challenge_method", input.codeChallengeMethod],
    ...(input.state !== undefined ? [["state", input.state]] : []),
    ...(input.resource !== undefined ? [["resource", input.resource]] : []),
  ]
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name ?? "")}" value="${escapeHtml(value ?? "")}" />`,
    )
    .join("\n          ");

  const workspaceBadge =
    input.authMode === "local" ? "Local Workspace · Zero-login mode" : "Personal Workspace";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <title>Authorize ${escapeHtml(input.clientName)} — arti</title>
    <style>
      :root {
        --bg-canvas: #000000;
        --bg-surface: #111111;
        --bg-raised: #1a1a1a;
        --border-subtle: #262626;
        --border-strong: #404040;
        --text-primary: #f5f5f5;
        --text-body: #d4d4d4;
        --text-secondary: #a3a3a3;
        --text-tertiary: #8c8c8c;
        --action-primary-bg: #ffffff;
        --action-primary-fg: #000000;
        --action-primary-hover: #d4d4d4;
        --radius-sheet: 8px;
        --radius-control: 4px;
      }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        min-height: 100%;
        background: var(--bg-canvas);
        color: var(--text-primary);
        font-family: "Host Grotesk", "Inter", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      body {
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
      }
      .card {
        width: 100%;
        max-width: 460px;
        background: var(--bg-surface);
        border: 1px solid var(--border-subtle);
        border-radius: var(--radius-sheet);
        overflow: hidden;
      }
      .header {
        padding: 24px 24px 20px;
        border-bottom: 1px solid var(--border-subtle);
      }
      .brand-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 18px;
      }
      .brand {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 15px;
        font-weight: 500;
        letter-spacing: -0.02em;
        color: var(--text-primary);
      }
      .brand-mark {
        width: 22px;
        height: 22px;
        border-radius: 4px;
        background: var(--action-primary-bg);
        color: var(--action-primary-fg);
        display: grid;
        place-items: center;
        font-size: 12px;
        font-weight: 600;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        height: 22px;
        padding: 0 8px;
        border-radius: 3px;
        border: 1px solid var(--border-strong);
        font-size: 11px;
        font-weight: 500;
        letter-spacing: 0.02em;
        color: var(--text-secondary);
      }
      .eyebrow {
        font-size: 11px;
        font-weight: 500;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--text-tertiary);
        margin: 0 0 6px;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 24px;
        font-weight: 300;
        line-height: 1.2;
        letter-spacing: -0.025em;
        color: var(--text-primary);
      }
      .subtitle {
        margin: 0;
        font-size: 13px;
        line-height: 1.5;
        color: var(--text-secondary);
      }
      .section {
        padding: 18px 24px;
        border-bottom: 1px solid var(--border-subtle);
      }
      .section-title {
        font-size: 11px;
        font-weight: 500;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--text-tertiary);
        margin: 0 0 12px;
      }
      .scope-list {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .scope-row {
        display: flex;
        align-items: flex-start;
        gap: 10px;
      }
      .scope-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: var(--text-primary);
        margin-top: 7px;
        flex-shrink: 0;
      }
      .scope-body {
        flex: 1;
        min-width: 0;
      }
      .scope-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 2px;
      }
      .scope-label {
        font-size: 13px;
        font-weight: 500;
        color: var(--text-primary);
      }
      .scope-tag {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px;
        color: var(--text-secondary);
        background: var(--bg-raised);
        border: 1px solid var(--border-subtle);
        border-radius: 3px;
        padding: 1px 6px;
      }
      .scope-desc {
        margin: 0;
        font-size: 12px;
        line-height: 1.45;
        color: var(--text-tertiary);
      }
      .meta-grid {
        display: grid;
        gap: 8px;
      }
      .meta-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        font-size: 12px;
      }
      .meta-key {
        color: var(--text-tertiary);
        flex-shrink: 0;
      }
      .meta-val {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        color: var(--text-body);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .actions {
        padding: 20px 24px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .btn-row {
        display: grid;
        grid-template-columns: 1fr 1.4fr;
        gap: 10px;
      }
      button {
        height: 40px;
        border-radius: var(--radius-control);
        font-family: inherit;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 160ms cubic-bezier(0.2, 0, 0, 1), border-color 160ms cubic-bezier(0.2, 0, 0, 1);
      }
      .btn-primary {
        background: var(--action-primary-bg);
        color: var(--action-primary-fg);
        border: 1px solid var(--action-primary-bg);
      }
      .btn-primary:hover {
        background: var(--action-primary-hover);
        border-color: var(--action-primary-hover);
      }
      .btn-secondary {
        background: transparent;
        color: var(--text-primary);
        border: 1px solid var(--border-strong);
      }
      .btn-secondary:hover {
        background: var(--bg-raised);
        border-color: var(--text-secondary);
      }
      button:focus-visible {
        outline: 2px solid var(--text-primary);
        outline-offset: 2px;
      }
      .footnote {
        margin: 4px 0 0;
        font-size: 11px;
        line-height: 1.45;
        color: var(--text-tertiary);
        text-align: center;
      }
    </style>
  </head>
  <body>
    <main class="card">
      <header class="header">
        <div class="brand-row">
          <div class="brand">
            <span class="brand-mark" aria-hidden="true">a</span>
            <span>arti</span>
          </div>
          <span class="pill">${escapeHtml(workspaceBadge)}</span>
        </div>
        <p class="eyebrow">OAuth 2.1 · PKCE S256</p>
        <h1>Authorize ${escapeHtml(input.clientName)}</h1>
        <p class="subtitle">
          <strong>${escapeHtml(input.clientName)}</strong> (${escapeHtml(clientHost)}) is requesting access to your Arti workspace.
        </p>
      </header>

      <section class="section">
        <h2 class="section-title">Requested permissions</h2>
        <ul class="scope-list">${scopeItems}</ul>
      </section>

      <section class="section">
        <div class="meta-grid">
          <div class="meta-row">
            <span class="meta-key">Redirect callback</span>
            <code class="meta-val" title="${escapeHtml(input.redirectUri)}">${escapeHtml(redirectHost)}</code>
          </div>
          <div class="meta-row">
            <span class="meta-key">Security</span>
            <code class="meta-val">PKCE S256 · Single-use code</code>
          </div>
        </div>
      </section>

      <div class="actions">
        <form method="POST" action="/oauth/authorize" class="btn-row">
          ${hiddenInputs}
          <button type="submit" name="approved" value="false" class="btn-secondary">Deny</button>
          <button type="submit" name="approved" value="true" class="btn-primary">Approve &amp; Connect</button>
        </form>
        <p class="footnote">
          Approving redirects back to <code>${escapeHtml(redirectHost)}</code> automatically with a single-use authorization code.
        </p>
      </div>
    </main>
  </body>
</html>`;
}

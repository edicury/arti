import { artifactPreviewOrigin } from "@arti/shared";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { PreviewConfig } from "./config.js";
import { generateNonce } from "./csp.js";
import type { PreviewFetcher } from "./fetcher.js";
import { escapeHtml } from "./renderers/sanitize.js";

const MAX_FORM_BYTES = 4096;

/** The prefix stops artifact origins from overriding it; it needs https, so not in local use. */
function accessCookieName(secure: boolean): string {
  return secure ? "__Host-arti_site" : "arti_site";
}

function setPageHeaders(c: Context, csp: readonly string[], cacheControl: string): void {
  c.header("Content-Security-Policy", csp.join("; "));
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header("Cache-Control", cacheControl);
}

interface FramePage {
  readonly title: string;
  /** Artifact page on its own origin. */
  readonly frameUrl: string;
  readonly isPublic: boolean;
}

/** Holds no artifact code, only a frame around it. */
function renderFramePage(c: Context, config: PreviewConfig, page: FramePage): Response {
  const nonce = generateNonce();
  const embeds = page.isPublic && config.allowPublicEmbeds ? "*" : config.webOrigin;
  setPageHeaders(
    c,
    [
      "default-src 'none'",
      `frame-src ${new URL(page.frameUrl).origin}`,
      `script-src 'nonce-${nonce}'`,
      "style-src 'unsafe-inline'",
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors ${embeds}`,
    ],
    page.isPublic ? "public, max-age=60" : "private, no-store",
  );
  const title = escapeHtml(page.title);
  const search = page.frameUrl.includes("?")
    ? 'location.search.replace("?", "&")'
    : "location.search";
  return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>html, body { margin: 0; height: 100%; } iframe { display: block; width: 100%; height: 100%; border: 0; }</style>
</head>
<body>
  <iframe id="artifact" title="${title}" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals"></iframe>
  <script nonce="${nonce}">document.getElementById("artifact").src = ${JSON.stringify(page.frameUrl)} + ${search} + location.hash;</script>
</body>
</html>`);
}

/** Shown for every private site. It names nothing about the artifact behind it. */
function renderLockedPage(
  c: Context,
  opts: { readonly hasPassword: boolean; readonly error?: string; readonly status?: 401 | 429 },
): Response {
  setPageHeaders(
    c,
    [
      "default-src 'none'",
      "style-src 'unsafe-inline'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ],
    "private, no-store",
  );
  const body = opts.hasPassword
    ? `<p>Enter the password to open it.</p>
    <form method="post">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" maxlength="128" required autofocus${opts.error === undefined ? "" : ' aria-invalid="true" aria-describedby="error"'}>
      ${opts.error === undefined ? "" : `<p id="error" role="alert">${escapeHtml(opts.error)}</p>`}
      <button type="submit">Open</button>
    </form>`
    : "<p>Only its owner can open it.</p>";
  return c.html(
    `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Private page</title>
  <style>
    :root { color-scheme: light dark; --bg: #fafafa; --card: #fff; --fg: #18181b; --muted: #52525b; --line: #d4d4d8; --error: #b91c1c; }
    @media (prefers-color-scheme: dark) { :root { --bg: #09090b; --card: #18181b; --fg: #fafafa; --muted: #a1a1aa; --line: #3f3f46; --error: #fca5a5; } }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 16px; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
    main { width: 100%; max-width: 360px; padding: 28px; border: 1px solid var(--line); border-radius: 12px; background: var(--card); }
    h1 { margin: 0 0 4px; font-size: 20px; }
    p { margin: 0; color: var(--muted); }
    form { margin-top: 20px; }
    label { display: block; margin-bottom: 6px; font-size: 14px; font-weight: 500; }
    input, button { width: 100%; height: 44px; border-radius: 8px; font: inherit; }
    input { padding: 0 12px; border: 1px solid var(--line); background: var(--bg); color: var(--fg); }
    button { margin-top: 12px; border: 0; background: var(--fg); color: var(--bg); font-weight: 600; cursor: pointer; }
    input:focus-visible, button:focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
    #error { margin-top: 8px; font-size: 14px; color: var(--error); }
  </style>
</head>
<body>
  <main>
    <h1>This page is private</h1>
    ${body}
  </main>
</body>
</html>`,
    opts.status ?? 401,
  );
}

async function readPassword(c: Context): Promise<string> {
  const length = Number(c.req.header("content-length"));
  if (!Number.isInteger(length) || length > MAX_FORM_BYTES) {
    return "";
  }
  const { password } = await c.req.parseBody();
  return typeof password === "string" ? password : "";
}

/** Answers GET and POST / on a site address, or returns null when nothing has that address. */
export async function serveSite(
  c: Context,
  config: PreviewConfig,
  fetcher: PreviewFetcher,
  label: string,
): Promise<Response | null> {
  const secure = config.sitesOrigin?.startsWith("https:") === true;
  const cookieName = accessCookieName(secure);
  const site = await fetcher.fetchSite(label, getCookie(c, cookieName));
  if (site === null) {
    return null;
  }

  if (site.access === "locked" && c.req.method === "POST") {
    const unlocked = await fetcher.unlockSite(
      label,
      await readPassword(c),
      c.req.header("x-forwarded-for"),
    );
    if (typeof unlocked === "string") {
      return unlocked === "rate-limited"
        ? renderLockedPage(c, {
            hasPassword: site.hasPassword,
            error: "Too many attempts. Try again in a few minutes.",
            status: 429,
          })
        : renderLockedPage(c, { hasPassword: site.hasPassword, error: "Incorrect password." });
    }
    setCookie(c, cookieName, unlocked.accessToken, {
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
      secure,
      maxAge: unlocked.maxAgeSeconds,
    });
  }

  if (c.req.method === "POST") {
    // Back to the same address as a GET; the browser keeps the hash.
    c.header("Cache-Control", "no-store");
    return c.redirect(`/${new URL(c.req.url).search}`, 303);
  }
  if (site.access === "locked") {
    return renderLockedPage(c, { hasPassword: site.hasPassword });
  }
  if (site.access === "granted") {
    return renderFramePage(c, config, {
      title: site.title,
      frameUrl: site.previewUrl,
      isPublic: false,
    });
  }
  const origin = artifactPreviewOrigin(config.previewOrigin, site.artifactId);
  return origin === null
    ? null
    : renderFramePage(c, config, {
        title: site.title,
        frameUrl: `${origin}/s/${encodeURIComponent(site.slug)}`,
        isPublic: true,
      });
}

import { SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createPreviewApp } from "./app.js";
import { parsePreviewConfig } from "./config.js";
import type { PreviewArtifactPayload, PreviewFetcher } from "./fetcher.js";

const SECRET = "isolation-test-secret-at-least-32-bytes";
const A = "art_01mb4qd9hrxk83eg1m5ysaennt";
const B = "art_01mb4f61hf8f3n7jvfd6600nbj";
const BASE = "http://preview.test";
const HOST_A = `http://${A.slice(4)}.preview.test`;
const HOST_B = `http://${B.slice(4)}.preview.test`;
const SLUGS: Readonly<Record<string, string>> = { storefront: A, other: B };

const payload = (artifactId: string): PreviewArtifactPayload => ({
  artifactId,
  versionNumber: 1,
  title: "Store <1>",
  mimeType: "text/html",
  entrypoint: "index.html",
  content: "<p>artifact code</p>",
});

const asset = { bytes: new Uint8Array([1]), mimeType: "text/html", sha256: "aa" };
const fetcher: PreviewFetcher = {
  fetchByToken: async ({ artifactId }) => payload(artifactId),
  fetchAssetByToken: async () => asset,
  fetchByShareSlug: async (slug) => (SLUGS[slug] === undefined ? null : payload(SLUGS[slug])),
  fetchShareArtifactId: async (slug) => SLUGS[slug] ?? null,
  fetchSite: async (label) =>
    label === "my-store-acme" ? { artifactId: A, slug: "storefront", title: "Store <1>" } : null,
  fetchAssetByShareSlug: async () => asset,
};

const appWith = (env: Record<string, string> = {}) =>
  createPreviewApp({
    config: parsePreviewConfig({
      PREVIEW_ORIGIN: BASE,
      PREVIEW_ISOLATION: "true",
      SITES_ORIGIN: "http://test",
      WEB_ORIGIN: "http://studio.test",
      JWT_SECRET: SECRET,
      ...env,
    }),
    fetcher,
  });

describe("per-artifact origins", () => {
  const app = appWith();
  let token: string;
  beforeAll(async () => {
    token = await new SignJWT({
      purpose: "preview",
      artifactId: A,
      versionNumber: 1,
      workspaceId: "ws",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(SECRET));
  });

  it("redirects artifact pages away from the shared origin", async () => {
    for (const [path, target] of [
      [`/p/${A}/1?token=t&theme=dark`, HOST_A],
      ["/s/storefront?theme=dark", HOST_A],
      ["/s/other", HOST_B],
      ["/embed/storefront", HOST_A],
    ]) {
      const res = await app.request(`${BASE}${path}`);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location")).toBe(`${target}${path}`);
    }
    expect((await app.request(`${BASE}/s/missing`)).status).toBe(404);
    expect((await app.request(`${BASE}/healthz`)).status).toBe(200);
  });

  it("forces everything it does serve from the shared origin into an opaque origin", async () => {
    for (const path of [
      `/p/${A}/1?token=${token}&opaque=1`,
      `/p/${A}/1/assets/x.html?token=${token}`,
      "/s/storefront?opaque=1",
      "/s/other/assets/x.html",
    ]) {
      const res = await app.request(`${BASE}${path}`);
      expect(res.status, path).toBe(200);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp, path).toMatch(/(?:^|; )sandbox allow-scripts /);
      expect(csp, path).not.toContain("allow-same-origin");
    }
  });

  it("serves nothing on subdomains that belong to nobody", async () => {
    for (const host of ["foo.preview.test", "a.b.preview.test", "nohyphen.test", "x-.test"]) {
      for (const path of ["/", "/s/storefront", `/p/${A}/1?token=${token}`]) {
        expect((await app.request(`http://${host}${path}`)).status, host + path).toBe(404);
      }
    }
  });

  it("serves an artifact on its own origin and nothing from any other artifact", async () => {
    for (const path of [`/p/${A}/1?token=${token}`, "/s/storefront", "/embed/storefront"]) {
      const res = await app.request(`${HOST_A}${path}`);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("origin-agent-cluster")).toBe("?1");
    }
    for (const path of [
      `/p/${B}/1?token=${token}`,
      `/p/${B}/1/assets/x.html?token=${token}`,
      `/p/${B}`,
      "/s/other",
      "/s/other/assets/x.html",
      "/embed/other",
      "/s/missing",
      "/s/%E0%A4%A/assets/x.html",
    ]) {
      expect((await app.request(`${HOST_A}${path}`)).status, path).toBe(404);
    }
  });

  it("frames the artifact's own origin at a site address, without running its code there", async () => {
    const res = await app.request("http://my-store-acme.test/?screen=cart");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Store &lt;1&gt;</title>");
    expect(html).toContain(`"${HOST_A}/s/storefront" + location.search + location.hash`);
    expect(html).not.toContain("artifact code");
    expect(res.headers.get("content-security-policy")).toContain(`frame-src ${HOST_A};`);
    for (const url of [
      "http://missing-acme.test/",
      "http://my-store-acme.test/s/storefront",
      `http://my-store-acme.test/p/${A}/1?token=${token}`,
    ]) {
      expect((await app.request(url)).status, url).toBe(404);
    }
  });

  it("lets site addresses frame their artifact when public embeds are off", async () => {
    const res = await appWith({ ALLOW_PUBLIC_EMBEDS: "false" }).request(`${HOST_A}/s/storefront`);
    expect(res.headers.get("content-security-policy")).toContain(
      "frame-ancestors http://studio.test http://*.test;",
    );
  });

  it("leaves internal hosts alone, and does nothing when disabled", async () => {
    expect((await app.request(`http://preview:4001/p/${A}/1?token=${token}`)).status).toBe(200);
    const off = appWith({ PREVIEW_ISOLATION: "false" });
    const res = await off.request(`${BASE}/s/storefront`);
    expect(res.status).toBe(200);
    expect(res.headers.get("origin-agent-cluster")).toBeNull();
  });
});

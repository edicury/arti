import { describe, expect, it } from "vitest";
import { createArtifactId } from "./ids.js";
import {
  artifactPreviewOrigin,
  parsePreviewHost,
  parseSiteLabel,
  siteUrl,
  toOpaquePreviewUrl,
  workspaceAliasSchema,
} from "./preview-host.js";

const BASE = "https://preview.example.com";
const ID = "art_01mb4qd9hrxk83eg1m5ysaennt";
const ORIGINS = { previewOrigin: BASE, sitesOrigin: "https://example.com" };
const HOST = "01mb4qd9hrxk83eg1m5ysaennt.preview.example.com";

describe("preview hosts", () => {
  it("round-trips artifact IDs", () => {
    expect(artifactPreviewOrigin(BASE, ID)).toBe(`https://${HOST}`);
    expect(parsePreviewHost(ORIGINS, HOST)).toEqual({ kind: "artifact", artifactId: ID });
    expect(parsePreviewHost(ORIGINS, HOST.toUpperCase())).toEqual({
      kind: "artifact",
      artifactId: ID,
    });
    expect(artifactPreviewOrigin(BASE, createArtifactId())).not.toBeNull();
  });

  it("refuses IDs that host names cannot represent", () => {
    for (const id of [ID.toUpperCase(), "art_01MB4QD9HRXK83EG1M5YSAENNT", "art_x", "x", ""]) {
      expect(artifactPreviewOrigin(BASE, id)).toBeNull();
    }
  });

  it("reads site labels from the last hyphen", () => {
    expect(parseSiteLabel("my-store-acme")).toEqual({ name: "my-store", alias: "acme" });
    expect(siteUrl("https://example.com", "my-store", "acme")).toBe(
      "https://my-store-acme.example.com",
    );
    for (const label of ["mcp", "preview", "-acme", "store-", "a--", "A-acme", "s-a", "a_b-acme"]) {
      expect(parseSiteLabel(label), label).toBeNull();
    }
    expect(workspaceAliasSchema.safeParse("a-b").success).toBe(false);
    expect(workspaceAliasSchema.safeParse("wks_01mb2banmf32ph40n2v9s0w1nq").success).toBe(false);
  });

  it("never treats an unrecognized subdomain as a host it may serve from", () => {
    const kind = (host: string) => parsePreviewHost(ORIGINS, host).kind;
    expect(kind("preview.example.com")).toBe("base");
    expect(kind("my-store-acme.example.com")).toBe("site");
    for (const host of ["foo.preview.example.com", "a.b.preview.example.com", "mcp.example.com"]) {
      expect(kind(host), host).toBe("unknown");
    }
    for (const host of ["preview:4001", "example.com", "evilexample.com", ""]) {
      expect(kind(host), host).toBe("other");
    }
    expect(parsePreviewHost({ previewOrigin: BASE }, "my-store-acme.example.com").kind).toBe(
      "other",
    );
  });

  it("moves only isolated URLs back to the shared origin", () => {
    expect(toOpaquePreviewUrl(`https://${HOST}/p/${ID}/1?token=t`, BASE)).toBe(
      `${BASE}/p/${ID}/1?token=t&opaque=1`,
    );
    for (const url of [`${BASE}/p/${ID}/1?token=t`, "https://evil.example/p/x/1"]) {
      expect(toOpaquePreviewUrl(url, BASE)).toBe(url);
    }
  });
});

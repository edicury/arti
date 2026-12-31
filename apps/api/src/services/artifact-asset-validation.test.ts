import { describe, expect, it } from "vitest";
import { defaultAssetChangeSummary } from "./artifact-asset-service.js";
import {
  normalizeAssetPathsOrThrow,
  sniffArtifactAssetMimeType,
  validateArtifactAssetBytes,
} from "./artifact-asset-validation.js";

const ascii = (text: string): number[] => Array.from(new TextEncoder().encode(text));

function ftyp(major: string, compatible: string[] = [], declaredSize?: number): Uint8Array {
  const size = declaredSize ?? 16 + compatible.length * 4;
  return new Uint8Array([
    (size >>> 24) & 0xff,
    (size >>> 16) & 0xff,
    (size >>> 8) & 0xff,
    size & 0xff,
    ...ascii("ftyp"),
    ...ascii(major),
    0,
    0,
    0,
    0,
    ...compatible.flatMap(ascii),
  ]);
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

describe("sniffArtifactAssetMimeType", () => {
  it.each([
    ["png", PNG, "image/png"],
    ["jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"],
    ["gif87a", new Uint8Array(ascii("GIF87a")), "image/gif"],
    ["gif89a", new Uint8Array(ascii("GIF89a")), "image/gif"],
    ["webp", new Uint8Array([...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEBP")]), "image/webp"],
    ["avif major brand", ftyp("avif"), "image/avif"],
    ["avis major brand", ftyp("avis"), "image/avif"],
    ["avif compatible brand", ftyp("mif1", ["miaf", "avif"]), "image/avif"],
  ])("detects %s", (_name, bytes, expected) => {
    expect(sniffArtifactAssetMimeType(bytes)).toBe(expected);
  });

  it.each([
    ["empty input", new Uint8Array(0)],
    ["truncated png signature", PNG.subarray(0, 7)],
    ["wav in a RIFF container", new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WAVE")])],
    ["pdf", new Uint8Array(ascii("%PDF-1.7"))],
    ["mp4", ftyp("isom", ["mp42"])],
    ["heic", ftyp("heic", ["mif1"])],
    ["ftyp box cut short", ftyp("avif").subarray(0, 12)],
    ["ftyp box larger than the file", ftyp("avif", [], 4096)],
    ["ftyp box size near 2^32", ftyp("avif", [], 0xfffffff0)],
    ["ftyp box size 0", ftyp("avif", [], 0)],
    ["ftyp box size 1", ftyp("avif", [], 1)],
    ["ftyp box size not a multiple of 4", ftyp("avif", ["miaf"], 18)],
    ["avif brand only after the ftyp box", ftyp("isom", ["mp42", "avif"], 20)],
    ["svg", new Uint8Array(ascii("<svg xmlns='http://www.w3.org/2000/svg'/>"))],
    ["html", new Uint8Array(ascii("<html><script>alert(1)</script></html>"))],
  ])("rejects %s", (_name, bytes) => {
    expect(sniffArtifactAssetMimeType(bytes)).toBeNull();
  });

  it("reads the box size relative to a view with an offset", () => {
    const box = ftyp("avif");
    const padded = new Uint8Array(box.byteLength + 5);
    padded.set(box, 5);
    expect(sniffArtifactAssetMimeType(padded.subarray(5))).toBe("image/avif");
  });
});

describe("validateArtifactAssetBytes", () => {
  it("accepts matching types whatever the case of the extension", () => {
    expect(validateArtifactAssetBytes("a/HERO.PNG", PNG)).toBe("image/png");
  });

  it("rejects empty files with 400 and mismatches with 415", () => {
    expect(() => validateArtifactAssetBytes("a.png", new Uint8Array(0))).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
    expect(() => validateArtifactAssetBytes("a.avif", PNG)).toThrowError(
      expect.objectContaining({ status: 415 }),
    );
  });
});

describe("normalizeAssetPathsOrThrow", () => {
  it("normalizes paths", () => {
    expect(normalizeAssetPathsOrThrow(["assets//a.png"])).toEqual(["assets/a.png"]);
  });

  it.each([
    [["../a.png"]],
    [["/a.png"]],
    [["a.svg"]],
    [["a.png", "A.png"]],
    [["x/a.png", "x//a.png"]],
  ])("rejects %j", (paths) => {
    expect(() => normalizeAssetPathsOrThrow(paths)).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
  });
});

describe("defaultAssetChangeSummary", () => {
  it("names a few files and never exceeds the summary limit", () => {
    expect(defaultAssetChangeSummary(["assets/hero.avif"])).toBe("Uploaded assets/hero.avif");
    expect(defaultAssetChangeSummary(["a.png", "b.png", "c.png", "d.png", "e.png"])).toBe(
      "Uploaded a.png, b.png, c.png and 2 more",
    );
    const long = Array.from({ length: 5 }, (_, i) => `${i}${"x".repeat(240)}.png`);
    const summary = defaultAssetChangeSummary(long);
    expect(summary).toHaveLength(500);
    expect(summary.endsWith("… and 2 more")).toBe(true);
  });
});

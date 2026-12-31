import { describe, expect, it } from "vitest";
import { isRegisteredRedirectUri } from "./oauth-service.js";

describe("isRegisteredRedirectUri", () => {
  const claudeCode = ["http://localhost/callback", "http://127.0.0.1/callback"];

  it.each(["http://localhost:54321/callback", "http://127.0.0.1:3118/callback"])(
    "accepts any port on a registered loopback URI: %s",
    (uri) => {
      expect(isRegisteredRedirectUri(claudeCode, uri)).toBe(true);
    },
  );

  it.each([
    "http://localhost:54321/other",
    "http://localhost:54321/callback?x=1",
    "http://localhost:54321/callback#x",
    "https://localhost:54321/callback",
    "http://[::1]:54321/callback",
    "http://localhost.evil.com:54321/callback",
    "http://localhost:1@evil.com/callback",
    "http://user@localhost:54321/callback",
    "not a url",
    "",
  ])("rejects %s", (uri) => {
    expect(isRegisteredRedirectUri(claudeCode, uri)).toBe(false);
  });

  it("still requires an exact port for non-loopback URIs", () => {
    const registered = ["https://app.example.com/cb"];
    expect(isRegisteredRedirectUri(registered, "https://app.example.com/cb")).toBe(true);
    expect(isRegisteredRedirectUri(registered, "https://app.example.com:8443/cb")).toBe(false);
  });
});

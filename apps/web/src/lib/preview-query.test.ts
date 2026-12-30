import { describe, expect, it } from "vitest";
import { appendForwardedPreviewParams, isLivePreviewSearch } from "./preview-query";

describe("isLivePreviewSearch", () => {
  it("detects ?preview=live and truthy values", () => {
    expect(isLivePreviewSearch("?preview=live")).toBe(true);
    expect(isLivePreviewSearch("?scenario=foo&preview=live")).toBe(true);
    expect(isLivePreviewSearch("?preview=1")).toBe(true);
    expect(isLivePreviewSearch("?preview=false")).toBe(false);
    expect(isLivePreviewSearch("?scenario=foo")).toBe(false);
    expect(isLivePreviewSearch("")).toBe(false);
  });
});

describe("appendForwardedPreviewParams", () => {
  it("forwards supported mockup/live preview query params", () => {
    const target = new URLSearchParams("theme=dark");
    appendForwardedPreviewParams(
      target,
      "?preview=live&scenario=checkout-error&screen=checkout&uiState=error&viewport=full&motion=reduced&mockupTheme=light",
    );

    expect(target.get("theme")).toBe("dark");
    expect(target.get("preview")).toBe("live");
    expect(target.get("scenario")).toBe("checkout-error");
    expect(target.get("screen")).toBe("checkout");
    expect(target.get("uiState")).toBe("error");
    expect(target.get("viewport")).toBe("full");
    expect(target.get("motion")).toBe("reduced");
    expect(target.get("mockupTheme")).toBe("light");
  });

  it("ignores unsupported or sensitive params like token", () => {
    const target = new URLSearchParams("token=real-token");
    appendForwardedPreviewParams(target, "?token=spoofed&foo=bar&preview=live");

    expect(target.get("token")).toBe("real-token");
    expect(target.get("foo")).toBeNull();
    expect(target.get("preview")).toBe("live");
  });

  it("does not override params already present on target", () => {
    const target = new URLSearchParams("scenario=existing");
    appendForwardedPreviewParams(target, "?scenario=override&preview=live");

    expect(target.get("scenario")).toBe("existing");
    expect(target.get("preview")).toBe("live");
  });
});

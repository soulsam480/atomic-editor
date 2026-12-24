import { describe, expect, it } from "vitest";
import { safeExternalUrl } from "../url-safety";

describe("safeExternalUrl", () => {
  it("allows http, https, mailto and tel", () => {
    expect(safeExternalUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeExternalUrl("http://example.com")).toBe("http://example.com/");
    expect(safeExternalUrl("mailto:hi@example.com")).toBe("mailto:hi@example.com");
    expect(safeExternalUrl("tel:+123")).toBe("tel:+123");
  });

  it("rejects dangerous or empty schemes", () => {
    for (const value of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      " javascript:alert(1) ",
      "vbscript:msgbox(1)",
      "data:text/html,<script>alert(1)</script>",
      "data:image/svg+xml,<svg/>",
      "file:///etc/passwd",
      "blob:https://example.com/x",
      "mailto:",
      "",
      "   ",
      null,
    ]) {
      expect(safeExternalUrl(value)).toBeNull();
    }
  });

  it("resolves relative urls against an http base", () => {
    const resolved = safeExternalUrl("/notes/abc#top");
    expect(resolved).not.toBeNull();
    const url = new URL(resolved!);
    expect(url.pathname).toBe("/notes/abc");
    expect(url.hash).toBe("#top");
  });
});

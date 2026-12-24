const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);
// Only allow well-known external protocols; rejects javascript:, vbscript:,
// data:, file: and any other scheme before handing a URL to window.open.
export function safeExternalUrl(raw) {
    if (!raw)
        return null;
    const trimmed = raw.trim();
    if (!trimmed)
        return null;
    let base = "https://example.invalid/";
    try {
        const href = typeof window !== "undefined" && window.location && typeof window.location.href === "string"
            ? window.location.href
            : "";
        if (href.startsWith("http://") || href.startsWith("https://"))
            base = href;
    }
    catch {
        // Ignore environments with unusual location objects.
    }
    try {
        const url = new URL(trimmed, base);
        if (!SAFE_PROTOCOLS.has(url.protocol))
            return null;
        if ((url.protocol === "mailto:" || url.protocol === "tel:") && !url.pathname)
            return null;
        return url.href;
    }
    catch {
        return null;
    }
}
//# sourceMappingURL=url-safety.js.map
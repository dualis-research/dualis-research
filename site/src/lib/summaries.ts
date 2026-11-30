/**
 * Thierry's own line under a report on the Research page (Thierry 2026-11-27: « Let me override that summary »), keyed
 * by the report's Substack slug (the last part of its URL, e.g. "why-we-like-miraial"). A report listed here shows his
 * words; any other shows its subtitle when it is 140 characters or less, else the short summary Claude wrote once
 * (gold.content_library.short_summary). Changed through Claude Code, as a pull request, like every word on the site.
 */
export const SUMMARIES: Record<string, string> = {};

/** The Substack slug of a post URL. */
export const slugOf = (url: string): string => new URL(url).pathname.replace(/\/+$/, "").split("/").pop() ?? "";

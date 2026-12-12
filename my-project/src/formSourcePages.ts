import type { DocTab } from "./components/DocumentTabsSidebar";
import { isSafeHttpUrl, normalizeUrl } from "./pasteSource";

export const FORM_SOURCES_REQUEST = "jocument-form-sources:request";
export const FORM_SOURCES_RESPONSE = "jocument-form-sources:response";

/** First line written into a form section: "Form pulled from: {name}". */
export const FORM_PULLED_FROM_PREFIX = "Form pulled from:";

/** Name that fills the blank. Prefer the form title over the raw URL. */
export function formSourceDisplay(
  label: string | undefined,
  url: string,
): string {
  const name = (label || "").trim();
  if (
    name &&
    !/^form · /i.test(name) &&
    !/^tab \d+$/i.test(name) &&
    !/^(page|google form)$/i.test(name)
  ) {
    return name;
  }
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}

export type FormSourcePage = {
  tabId: string;
  label: string;
  url: string;
};

/** http(s) page URL, never this app's own document route. */
export function tabSourceUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const url = normalizeUrl(raw);
  if (!isSafeHttpUrl(url)) return undefined;
  try {
    const u = new URL(url);
    if (/\/document\/[0-9a-f-]{8,}/i.test(u.pathname)) return undefined;
    u.hash = "";
    return u.toString();
  } catch {
    return undefined;
  }
}

export function docTabFromWorkspace(raw: unknown): DocTab | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.label !== "string") return null;
  const sourceUrl = tabSourceUrl(r.sourceUrl);
  return sourceUrl
    ? { id: r.id, label: r.label, sourceUrl }
    : { id: r.id, label: r.label };
}

/** Keep a source URL already stored on a tab, and fill any that are still missing. */
export function mergeTabSourceUrls(primary: DocTab[], extra: DocTab[]): DocTab[] {
  const extraById = new Map<string, string>();
  for (const tab of extra) {
    const url = tabSourceUrl(tab.sourceUrl);
    if (url) extraById.set(tab.id, url);
  }
  return primary.map((tab) => {
    const sourceUrl = tabSourceUrl(tab.sourceUrl) || extraById.get(tab.id);
    if (!sourceUrl || tab.sourceUrl === sourceUrl) return tab;
    return { ...tab, sourceUrl };
  });
}

function parseFormSourcePages(raw: unknown): FormSourcePage[] {
  if (!Array.isArray(raw)) return [];
  const pages: FormSourcePage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const url = tabSourceUrl(row.url);
    if (typeof row.tabId !== "string" || !row.tabId || !url) continue;
    pages.push({
      tabId: row.tabId,
      label: typeof row.label === "string" && row.label ? row.label : "Form",
      url,
    });
  }
  return pages;
}

/** Ask the browser extension which forms belong to this document. */
export function requestFormSourcePages(
  documentId: string,
): Promise<FormSourcePage[]> {
  if (typeof window === "undefined") return Promise.resolve([]);
  return new Promise((resolve) => {
    const id = `fs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const finish = (pages: FormSourcePage[]) => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMsg);
      resolve(pages);
    };
    const timer = window.setTimeout(() => finish([]), 1200);
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as Record<string, unknown> | null;
      if (!data || data.type !== FORM_SOURCES_RESPONSE || data.id !== id) return;
      finish(parseFormSourcePages(data.pages));
    };
    window.addEventListener("message", onMsg);
    window.postMessage(
      { type: FORM_SOURCES_REQUEST, id, documentId },
      window.location.origin,
    );
  });
}

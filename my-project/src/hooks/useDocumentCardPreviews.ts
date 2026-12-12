import { useEffect, useMemo, useState } from "react";
import {
  documentCardPreviewCacheKey,
  documentCardPreviewFromSources,
  type DocumentCardPreviewModel,
} from "../lib/documentCardPreview";
import { supabase } from "../lib/supabaseClient";
import type { Json } from "../types/database";

type PreviewDoc = {
  id: string;
  updated_at: string;
};

type PreviewRow = {
  id: string;
  updated_at: string;
  doc_plaintext: string | null;
  doc_body_json: Json | null;
  workspace_json: Json | null;
};

const memoryCache = new Map<string, DocumentCardPreviewModel>();

function readCachedPreview(
  id: string,
  updatedAt: string,
): DocumentCardPreviewModel | undefined {
  const key = documentCardPreviewCacheKey(id, updatedAt);
  const cached = memoryCache.get(key);
  if (cached) return cached;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as DocumentCardPreviewModel;
    if (!parsed || !Array.isArray(parsed.blocks)) return undefined;
    memoryCache.set(key, parsed);
    return parsed;
  } catch {
    return undefined;
  }
}

function writeCachedPreview(
  id: string,
  updatedAt: string,
  model: DocumentCardPreviewModel,
): void {
  const key = documentCardPreviewCacheKey(id, updatedAt);
  memoryCache.set(key, model);
  try {
    const serialized = JSON.stringify(model);
    if (serialized.length < 180_000) {
      sessionStorage.setItem(key, serialized);
    }
  } catch {
    /* quota or private mode */
  }
}

export function useDocumentCardPreviews(docs: PreviewDoc[]): {
  previews: Record<string, DocumentCardPreviewModel>;
  loadingIds: Set<string>;
} {
  const [fetched, setFetched] = useState<
    Record<string, DocumentCardPreviewModel>
  >({});
  const [failedKeys, setFailedKeys] = useState<Set<string>>(new Set());

  const signature = useMemo(
    () => docs.map((doc) => `${doc.id}:${doc.updated_at}`).join("|"),
    [docs],
  );

  const cached = useMemo(() => {
    const next: Record<string, DocumentCardPreviewModel> = {};
    for (const doc of docs) {
      const hit = readCachedPreview(doc.id, doc.updated_at);
      if (hit) next[doc.id] = hit;
    }
    return next;
    // signature captures id + updated_at for the current list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const previews = useMemo(() => {
    const next = { ...cached };
    for (const doc of docs) {
      const key = documentCardPreviewCacheKey(doc.id, doc.updated_at);
      const hit = fetched[key];
      if (hit) next[doc.id] = hit;
    }
    return next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, cached, fetched]);

  const loadingIds = useMemo(() => {
    const ids = new Set<string>();
    for (const doc of docs) {
      const key = documentCardPreviewCacheKey(doc.id, doc.updated_at);
      if (!previews[doc.id] && !failedKeys.has(key)) ids.add(doc.id);
    }
    return ids;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, previews, failedKeys]);

  useEffect(() => {
    let cancelled = false;
    const missing = docs.filter((doc) => {
      const key = documentCardPreviewCacheKey(doc.id, doc.updated_at);
      return !readCachedPreview(doc.id, doc.updated_at) && !fetched[key];
    });
    if (missing.length === 0) return;

    void (async () => {
      const chunkSize = 8;
      for (let i = 0; i < missing.length; i += chunkSize) {
        if (cancelled) return;
        const chunk = missing.slice(i, i + chunkSize);
        const { data, error } = await supabase
          .from("documents")
          .select("id,updated_at,doc_plaintext,doc_body_json,workspace_json")
          .in(
            "id",
            chunk.map((doc) => doc.id),
          );

        if (cancelled) return;
        if (error || !data) {
          setFailedKeys((prev) => {
            const copy = new Set(prev);
            for (const doc of chunk) {
              copy.add(documentCardPreviewCacheKey(doc.id, doc.updated_at));
            }
            return copy;
          });
          continue;
        }

        const byId = new Map(
          (data as PreviewRow[]).map((row) => [row.id, row] as const),
        );
        const loaded: Record<string, DocumentCardPreviewModel> = {};
        for (const doc of chunk) {
          const row = byId.get(doc.id);
          const model = documentCardPreviewFromSources({
            bodyJson: row?.doc_body_json ?? null,
            plaintext: row?.doc_plaintext ?? null,
            workspaceJson: row?.workspace_json ?? null,
          });
          const key = documentCardPreviewCacheKey(doc.id, doc.updated_at);
          writeCachedPreview(doc.id, doc.updated_at, model);
          loaded[key] = model;
        }

        setFetched((prev) => ({ ...prev, ...loaded }));
      }
    })();

    return () => {
      cancelled = true;
    };
    // signature captures id + updated_at for the current list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  return { previews, loadingIds };
}

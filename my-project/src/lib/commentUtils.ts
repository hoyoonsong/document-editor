import type { Comment } from "@eigenpal/docx-js-editor";

function commentTimestamp(c: Comment): number {
  const t = c.date ? Date.parse(c.date) : NaN;
  return Number.isFinite(t) ? t : 0;
}

function commentText(c: Comment): string {
  const parts: string[] = [];
  for (const p of c.content ?? []) {
    if (p.type !== "paragraph") continue;
    for (const run of p.content ?? []) {
      if (run.type === "run") {
        for (const t of run.content ?? []) {
          if (t.type === "text" && "text" in t) parts.push(t.text);
        }
      }
    }
  }
  return parts.join("");
}

/** Stable identity for collab merge — same id with different fingerprints = two threads. */
export function commentFingerprint(c: Comment): string {
  return `${(c.author ?? "").trim().toLowerCase()}|${commentText(c)}|${c.parentId ?? ""}`;
}

/** Prefer the newer / richer copy when the same `id` appears twice (merge artifacts). */
function pickPreferredComment(a: Comment, b: Comment): Comment {
  if (a.done && !b.done) return a;
  if (b.done && !a.done) return b;
  const ta = commentTimestamp(a);
  const tb = commentTimestamp(b);
  const base = tb > ta ? b : ta > tb ? a : null;
  const pick =
    base ??
    (JSON.stringify(b.content ?? "").length >= JSON.stringify(a.content ?? "").length
      ? b
      : a);
  return {
    ...pick,
    done: a.done || b.done,
  };
}

/**
 * When two peers both assign id=1 locally, dedupe must not collapse them into one thread.
 * Renumber extras; prefer keeping threads that already exist on this client (`preferFingerprints`).
 */
export function reconcileCollidingCommentIds(
  comments: Comment[],
  preferFingerprints?: Set<string>,
): Comment[] {
  const prefer = preferFingerprints ?? new Set<string>();
  let maxId = comments.reduce((m, c) => Math.max(m, c.id), 0);

  const reconcileLayer = (layer: Comment[]): Comment[] => {
    const byId = new Map<number, Comment[]>();
    for (const c of layer) {
      const list = byId.get(c.id) ?? [];
      list.push(c);
      byId.set(c.id, list);
    }

    const out: Comment[] = [];
    for (const group of byId.values()) {
      const byFp = new Map<string, Comment>();
      for (const c of group) {
        const fp = commentFingerprint(c);
        const prev = byFp.get(fp);
        byFp.set(fp, prev ? pickPreferredComment(prev, c) : c);
      }
      const distinct = [...byFp.values()];
      if (distinct.length === 1) {
        out.push(distinct[0]!);
        continue;
      }
      const preferred = distinct.filter((c) => prefer.has(commentFingerprint(c)));
      const keeper =
        (preferred.length === 1 ? preferred[0] : null) ??
        distinct.reduce((a, b) =>
          commentTimestamp(a) <= commentTimestamp(b) ? a : b,
        );
      out.push(keeper);
      for (const c of distinct) {
        if (c === keeper) continue;
        out.push({ ...c, id: ++maxId });
      }
    }
    return out;
  };

  const tops = reconcileLayer(comments.filter((c) => c.parentId == null));
  const replies = reconcileLayer(comments.filter((c) => c.parentId != null));
  return [...tops, ...replies];
}

/** Union-merge comment lists for collab sync (never drops threads only on one peer). */
export function mergeCommentsForSync(
  local: Comment[],
  remote: Comment[],
): Comment[] {
  const prefer = new Set(local.map(commentFingerprint));
  return dedupeCommentsById(
    reconcileCollidingCommentIds([...local, ...remote], prefer),
  );
}

/**
 * Merge per-tab comment maps without replacing whole tabs (spread would drop the
 * other collaborator's threads when only one peer's workspace is in `incoming`).
 */
export function mergeTabCommentsRecord(
  existing: Record<string, Comment[]>,
  incoming: Record<string, Comment[]>,
): Record<string, Comment[]> {
  const out: Record<string, Comment[]> = { ...existing };
  for (const [tabId, remoteList] of Object.entries(incoming)) {
    const localList = existing[tabId] ?? [];
    out[tabId] = mergeCommentsForSync(localList, remoteList);
  }
  return out;
}

/** Drop duplicate comment ids (same thread repeated); run collision reconcile first. */
export function dedupeCommentsById(comments: Comment[]): Comment[] {
  const reconciled = reconcileCollidingCommentIds(comments);
  const topLevel = new Map<number, Comment>();
  const replies = new Map<number, Comment>();
  for (const c of reconciled) {
    if (c.parentId != null) {
      const prev = replies.get(c.id);
      replies.set(c.id, prev ? pickPreferredComment(prev, c) : c);
    } else {
      const prev = topLevel.get(c.id);
      topLevel.set(c.id, prev ? pickPreferredComment(prev, c) : c);
    }
  }
  return [...topLevel.values(), ...replies.values()];
}

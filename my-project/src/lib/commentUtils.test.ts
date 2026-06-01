import { describe, expect, it } from "vitest";
import type { Comment } from "@eigenpal/docx-js-editor";
import { mergeCommentsForSync, mergeTabCommentsRecord } from "./commentUtils";

function makeComment(
  id: number,
  author: string,
  text: string,
  parentId?: number,
): Comment {
  return {
    id,
    author,
    date: new Date(2026, 0, id).toISOString(),
    content: [
      {
        type: "paragraph",
        formatting: {},
        content: [
          {
            type: "run",
            formatting: {},
            content: [{ type: "text", text }],
          },
        ],
      },
    ],
    ...(parentId != null ? { parentId } : {}),
  };
}

describe("mergeCommentsForSync", () => {
  it("keeps both threads when peers reuse the same numeric id", () => {
    const local = [makeComment(1, "Alice", "Comment here")];
    const remote = [makeComment(1, "Bob", "Hi from Bob")];
    const merged = mergeCommentsForSync(local, remote);
    const top = merged.filter((c) => c.parentId == null);
    expect(top).toHaveLength(2);
    expect(top.map((c) => commentText(c))).toEqual(
      expect.arrayContaining(["Comment here", "Hi from Bob"]),
    );
    expect(new Set(top.map((c) => c.id)).size).toBe(2);
  });

  it("mergeTabCommentsRecord keeps local tab threads when remote payload is partial", () => {
    const tabId = "tab-1";
    const existing = {
      [tabId]: [makeComment(1, "Alice", "Alice thread")],
    };
    const incoming = {
      [tabId]: [makeComment(2, "Bob", "Bob new comment")],
    };
    const merged = mergeTabCommentsRecord(existing, incoming);
    const top = merged[tabId]!.filter((c) => c.parentId == null);
    expect(top).toHaveLength(2);
    expect(top.map((c) => commentText(c))).toEqual(
      expect.arrayContaining(["Alice thread", "Bob new comment"]),
    );
  });
});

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

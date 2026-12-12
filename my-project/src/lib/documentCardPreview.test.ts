import { describe, expect, it } from "vitest";
import {
  bodyJsonForCardPreview,
  documentCardPreviewFromSources,
} from "./documentCardPreview";

describe("documentCardPreviewFromSources", () => {
  it("keeps formatted paragraph text for the thumbnail", () => {
    const preview = documentCardPreviewFromSources({
      bodyJson: {
        content: [
          {
            type: "paragraph",
            formatting: { alignment: "center", styleId: "Heading1" },
            content: [
              {
                type: "run",
                formatting: { bold: true, fontSize: 36, color: "1a73e8" },
                content: [{ type: "text", text: "Design 60 Syllabus" }],
              },
            ],
          },
          {
            type: "paragraph",
            content: [
              {
                type: "run",
                formatting: { italic: true },
                content: [{ type: "text", text: "Week 1 overview" }],
              },
            ],
          },
        ],
      },
    });

    expect(preview.empty).toBe(false);
    expect(preview.blocks[0]).toMatchObject({
      type: "paragraph",
      headingLevel: 1,
      alignment: "center",
    });
    const first = preview.blocks[0];
    expect(first?.type).toBe("paragraph");
    if (first?.type === "paragraph") {
      expect(first.runs[0]?.text).toBe("Design 60 Syllabus");
      expect(first.runs[0]?.bold).toBe(true);
      expect(first.runs[0]?.color).toBe("#1a73e8");
    }
  });

  it("expands compact v3 styles before reading runs", () => {
    const preview = documentCardPreviewFromSources({
      bodyJson: {
        _syncV: 3,
        _styles: {
          s0: { bold: true, italic: true },
        },
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "run",
                styleId: "s0",
                content: [{ type: "text", text: "Styled line" }],
              },
            ],
          },
        ],
      },
    });
    const first = preview.blocks[0];
    expect(first?.type).toBe("paragraph");
    if (first?.type === "paragraph") {
      expect(first.runs[0]?.bold).toBe(true);
      expect(first.runs[0]?.italic).toBe(true);
    }
  });

  it("renders list markers and table cells", () => {
    const preview = documentCardPreviewFromSources({
      bodyJson: {
        content: [
          {
            type: "paragraph",
            formatting: { numPr: { numId: 1, ilvl: 0 } },
            listRendering: { marker: "•", level: 0, isBullet: true, numId: 1 },
            content: [
              {
                type: "run",
                content: [{ type: "text", text: "First item" }],
              },
            ],
          },
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableCell",
                    content: [
                      {
                        type: "paragraph",
                        content: [
                          {
                            type: "run",
                            content: [{ type: "text", text: "Name" }],
                          },
                        ],
                      },
                    ],
                  },
                  {
                    type: "tableCell",
                    content: [
                      {
                        type: "paragraph",
                        content: [
                          {
                            type: "run",
                            content: [{ type: "text", text: "Score" }],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });

    expect(preview.blocks[0]).toMatchObject({
      type: "paragraph",
      listMarker: "•",
    });
    expect(preview.blocks[1]?.type).toBe("table");
    if (preview.blocks[1]?.type === "table") {
      expect(preview.blocks[1].rows[0]?.[0]?.[0]?.text).toBe("Name");
      expect(preview.blocks[1].rows[0]?.[1]?.[0]?.text).toBe("Score");
    }
  });

  it("includes safe image sources and skips deletions", () => {
    const preview = documentCardPreviewFromSources({
      bodyJson: {
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "deletion",
                content: [
                  {
                    type: "run",
                    content: [{ type: "text", text: "removed" }],
                  },
                ],
              },
              {
                type: "run",
                content: [
                  { type: "text", text: "Visible" },
                  {
                    type: "drawing",
                    image: {
                      src: "data:image/png;base64,abc",
                      alt: "Logo",
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    });

    const paragraph = preview.blocks.find((block) => block.type === "paragraph");
    expect(paragraph?.type).toBe("paragraph");
    if (paragraph?.type === "paragraph") {
      expect(paragraph.runs.map((run) => run.text).join("")).toBe("Visible");
    }
    expect(preview.blocks.some((block) => block.type === "image")).toBe(true);
  });

  it("falls back to plaintext when body JSON is empty", () => {
    const preview = documentCardPreviewFromSources({
      bodyJson: { content: [] },
      plaintext: "Hello World\nSecond line",
    });
    expect(preview.empty).toBe(false);
    expect(preview.blocks).toHaveLength(2);
    const first = preview.blocks[0];
    expect(first?.type).toBe("paragraph");
    if (first?.type === "paragraph") {
      expect(first.runs[0]?.text).toBe("Hello World");
    }
  });

  it("marks blank documents as empty", () => {
    const preview = documentCardPreviewFromSources({
      bodyJson: {
        content: [{ type: "paragraph", content: [] }],
      },
      plaintext: "   ",
    });
    expect(preview.empty).toBe(true);
  });
});

describe("bodyJsonForCardPreview", () => {
  it("uses the first workspace tab for multi-tab documents", () => {
    const first = { content: [{ type: "paragraph" }] };
    const picked = bodyJsonForCardPreview(
      { content: [{ type: "paragraph", content: [] }] },
      {
        v: 1,
        tabs: [{ id: "tab-a" }, { id: "tab-b" }],
        activeId: "tab-b",
        tabBodies: {
          "tab-a": first,
          "tab-b": { content: [] },
        },
      },
    );
    expect(picked).toEqual(first);
  });
});

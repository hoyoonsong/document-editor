import { describe, expect, it } from "vitest";
import {
  headingParaIdForBlock,
  questionSections,
  expandSectionBands,
  sectionBandAtPoint,
  sectionTextRange,
  type OutlineBlock,
} from "./docxOutline";

const blocks: OutlineBlock[] = [
  { pos: 0, nodeSize: 20, paraId: "SRC", styleId: null },
  { pos: 20, nodeSize: 18, paraId: "NAME", styleId: "Heading2" },
  { pos: 38, nodeSize: 14, paraId: "ANS", styleId: null },
  { pos: 52, nodeSize: 16, paraId: "YEAR", styleId: "Heading2" },
  { pos: 68, nodeSize: 10, paraId: "YANS", styleId: null },
];

describe("sectionTextRange", () => {
  it("selects a heading and the answer under it, stopping at the next heading", () => {
    expect(sectionTextRange(blocks, "NAME")).toEqual({ from: 21, to: 51 });
    expect(sectionTextRange(blocks, "YEAR")).toEqual({ from: 53, to: 77 });
  });

  it("returns null when the paragraph is not in the section", () => {
    expect(sectionTextRange(blocks, "missing")).toBeNull();
  });
});

describe("questionSections", () => {
  it("groups each heading with the answer under it", () => {
    expect(questionSections(blocks)).toEqual([
      { paraId: "NAME", fromPos: 20, toPos: 52 },
      { paraId: "YEAR", fromPos: 52, toPos: 78 },
    ]);
  });

  it("treats an answer paragraph as part of the heading above it", () => {
    expect(headingParaIdForBlock(blocks, "ANS")).toBe("NAME");
    expect(headingParaIdForBlock(blocks, "NAME")).toBe("NAME");
    expect(headingParaIdForBlock(blocks, "SRC")).toBeNull();
  });
});

describe("sectionBandAtPoint", () => {
  const bands = [
    { paraId: "NAME", top: 100, bottom: 160, left: 40, right: 400 },
    { paraId: "YEAR", top: 180, bottom: 230, left: 40, right: 400 },
  ];

  it("hits the margin around a question, not only the glyphs", () => {
    expect(sectionBandAtPoint(bands, 50, 92)?.paraId).toBe("NAME");
    expect(sectionBandAtPoint(bands, 50, 174)?.paraId).toBe("YEAR");
  });

  it("misses when the pointer is well clear of every question", () => {
    expect(sectionBandAtPoint(bands, 50, 40)).toBeNull();
  });

  it("gives the gap between questions to the nearer one", () => {
    const expanded = expandSectionBands(bands, 12);
    expect(sectionBandAtPoint(expanded, 80, 168, 0)?.paraId).toBe("NAME");
    expect(sectionBandAtPoint(expanded, 80, 172, 0)?.paraId).toBe("YEAR");
  });
});
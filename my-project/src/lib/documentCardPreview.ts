import { expandSyncedBodyJson } from "../documentBodySync";
import type { Json } from "../types/database";

export type DocumentCardPreviewRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  highlight?: string;
  fontSizePt?: number;
  fontFamily?: string;
  link?: boolean;
};

export type DocumentCardPreviewParagraph = {
  type: "paragraph";
  runs: DocumentCardPreviewRun[];
  alignment?: "left" | "center" | "right" | "justify";
  listMarker?: string;
  listLevel?: number;
  headingLevel?: number;
};

export type DocumentCardPreviewImage = {
  type: "image";
  src?: string;
  alt?: string;
};

export type DocumentCardPreviewTable = {
  type: "table";
  rows: DocumentCardPreviewRun[][][];
};

export type DocumentCardPreviewBlock =
  | DocumentCardPreviewParagraph
  | DocumentCardPreviewImage
  | DocumentCardPreviewTable;

export type DocumentCardPreviewModel = {
  blocks: DocumentCardPreviewBlock[];
  empty: boolean;
};

const MAX_BLOCKS = 42;
const MAX_CHARS = 2200;
const MAX_TABLE_ROWS = 6;
const MAX_TABLE_COLS = 4;
const MAX_IMAGES = 3;
const MAX_IMAGE_SRC_CHARS = 350_000;
const MAX_RUN_CHARS = 280;

const TRACKED_SKIP = new Set(["deletion", "moveFrom"]);
const TRACKED_KEEP = new Set(["insertion", "moveTo"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readCssColor(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const s = value.trim();
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s}`;
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return s;
  if (/^[a-z]+$/i.test(s)) return s;
  return undefined;
}

function readHighlight(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "none") return undefined;
  const map: Record<string, string> = {
    yellow: "#fff59d",
    green: "#c8e6c9",
    cyan: "#b2ebf2",
    magenta: "#f8bbd0",
    blue: "#bbdefb",
    red: "#ffcdd2",
    darkYellow: "#fdd663",
    lightGray: "#e8eaed",
  };
  return map[value] ?? readCssColor(value);
}

function readRunStyle(
  formatting: Record<string, unknown> | undefined,
): Omit<DocumentCardPreviewRun, "text"> {
  if (!formatting) return {};
  const underline = formatting.underline;
  const fontFamily = asRecord(formatting.fontFamily);
  const fontSize =
    typeof formatting.fontSize === "number"
      ? formatting.fontSize / 2
      : undefined;
  return {
    bold: Boolean(formatting.bold) || undefined,
    italic: Boolean(formatting.italic) || undefined,
    underline:
      underline === true ||
      (typeof underline === "object" &&
        underline !== null &&
        (underline as { style?: unknown }).style !== "none") ||
      undefined,
    strike: Boolean(formatting.strike || formatting.doubleStrike) || undefined,
    fontSizePt: fontSize,
    fontFamily:
      typeof fontFamily?.ascii === "string"
        ? fontFamily.ascii
        : typeof fontFamily?.hAnsi === "string"
          ? fontFamily.hAnsi
          : undefined,
    color: readCssColor(formatting.color),
    highlight: readHighlight(formatting.highlight),
  };
}

function safeImageSrc(
  src: unknown,
  mimeType: unknown,
): string | undefined {
  if (typeof src !== "string" || !src) return undefined;
  if (src.length > MAX_IMAGE_SRC_CHARS) return undefined;
  if (src.startsWith("data:image/")) return src;
  if (/^https?:\/\//i.test(src)) return src;
  if (/^[a-z0-9+/=\s]+$/i.test(src.slice(0, 80)) && src.length > 32) {
    const mime =
      typeof mimeType === "string" && mimeType.startsWith("image/")
        ? mimeType
        : "image/png";
    return `data:${mime};base64,${src.replace(/\s+/g, "")}`;
  }
  return undefined;
}

function collectRunText(items: unknown[]): string {
  let s = "";
  for (const item of items) {
    const it = asRecord(item);
    if (!it) continue;
    if (it.type === "text" && typeof it.text === "string") s += it.text;
    else if (it.type === "tab") s += " ";
    else if (it.type === "break") s += "\n";
    else if (it.type === "symbol" && typeof it.char === "string") s += it.char;
  }
  return s;
}

function headingLevelFromStyle(styleId: unknown): number | undefined {
  if (typeof styleId !== "string") return undefined;
  if (/^title$/i.test(styleId)) return 1;
  const match = styleId.match(/^heading\s*([1-6])$/i);
  if (!match) return undefined;
  return Number(match[1]);
}

function defaultBullet(level: number): string {
  return ["•", "○", "▪"][level % 3] ?? "•";
}

function toAlpha(n: number, upper: boolean): string {
  let s = "";
  let x = Math.max(1, n);
  while (x > 0) {
    x -= 1;
    s = String.fromCharCode((upper ? 65 : 97) + (x % 26)) + s;
    x = Math.floor(x / 26);
  }
  return s;
}

function formatCounter(n: number, fmt: unknown): string {
  switch (fmt) {
    case "upperLetter":
      return toAlpha(n, true);
    case "lowerLetter":
      return toAlpha(n, false);
    case "decimalZero":
      return String(n).padStart(2, "0");
    default:
      return String(n);
  }
}

type WalkState = {
  blocks: DocumentCardPreviewBlock[];
  chars: number;
  images: number;
  counters: Map<number, number[]>;
};

function pushBlock(state: WalkState, block: DocumentCardPreviewBlock): boolean {
  if (state.blocks.length >= MAX_BLOCKS || state.chars >= MAX_CHARS) {
    return false;
  }
  state.blocks.push(block);
  return true;
}

function collectImagesFromRun(
  run: Record<string, unknown>,
  images: DocumentCardPreviewImage[],
): void {
  if (!Array.isArray(run.content) || images.length >= MAX_IMAGES) return;
  for (const item of run.content) {
    const node = asRecord(item);
    if (!node || node.type !== "drawing") continue;
    const image = asRecord(node.image);
    if (!image) continue;
    if (images.length >= MAX_IMAGES) return;
    images.push({
      type: "image",
      src: safeImageSrc(image.src, image.mimeType),
      alt: typeof image.alt === "string" ? image.alt : undefined,
    });
  }
}

function collectRunsFromNodes(
  nodes: unknown[],
  inherited: Omit<DocumentCardPreviewRun, "text">,
  link: boolean,
  state: WalkState,
  runs: DocumentCardPreviewRun[],
  images: DocumentCardPreviewImage[] = [],
): void {
  for (const node of nodes) {
    const n = asRecord(node);
    if (!n) continue;
    const type = String(n.type ?? "");
    if (TRACKED_SKIP.has(type)) continue;
    if (TRACKED_KEEP.has(type) && Array.isArray(n.content)) {
      collectRunsFromNodes(n.content, inherited, link, state, runs, images);
      continue;
    }
    if (type === "run") {
      const style = {
        ...inherited,
        ...readRunStyle(asRecord(n.formatting) ?? undefined),
        ...(link ? { link: true } : {}),
      };
      const text = collectRunText(Array.isArray(n.content) ? n.content : []);
      if (text) {
        const clipped =
          text.length > MAX_RUN_CHARS ? `${text.slice(0, MAX_RUN_CHARS)}…` : text;
        runs.push({ text: clipped, ...style });
        state.chars += clipped.length;
      }
      collectImagesFromRun(n, images);
      continue;
    }
    if (type === "hyperlink" && Array.isArray(n.children)) {
      collectRunsFromNodes(n.children, inherited, true, state, runs, images);
      continue;
    }
    if (type === "drawing") {
      const image = asRecord(n.image);
      if (image && images.length < MAX_IMAGES) {
        images.push({
          type: "image",
          src: safeImageSrc(image.src, image.mimeType),
          alt: typeof image.alt === "string" ? image.alt : undefined,
        });
      }
      continue;
    }
    if (Array.isArray(n.content)) {
      collectRunsFromNodes(n.content, inherited, link, state, runs, images);
    } else if (Array.isArray(n.children)) {
      collectRunsFromNodes(n.children, inherited, link, state, runs, images);
    }
  }
}

function listMarkerForParagraph(
  block: Record<string, unknown>,
  state: WalkState,
): { marker?: string; level?: number } {
  const formatting = asRecord(block.formatting) ?? undefined;
  const lr = asRecord(block.listRendering);
  const numPr = asRecord(formatting?.numPr);
  const numId =
    typeof lr?.numId === "number"
      ? lr.numId
      : typeof numPr?.numId === "number"
        ? numPr.numId
        : undefined;
  const listLevel =
    typeof lr?.level === "number"
      ? lr.level
      : typeof numPr?.ilvl === "number"
        ? numPr.ilvl
        : undefined;
  const hasList = numId != null && numId !== 0 && listLevel != null;
  if (!hasList) return {};

  const isBullet = Boolean(
    lr?.isBullet || lr?.numFmt === "bullet" || lr?.numFmt === "none" || numId === 1,
  );
  let marker =
    lr && typeof lr.marker === "string" && lr.markerHidden !== true
      ? lr.marker
      : undefined;
  if (!marker) {
    if (isBullet) {
      marker = defaultBullet(listLevel);
    } else {
      const key =
        typeof lr?.abstractNumId === "number" ? lr.abstractNumId : numId;
      const nums = state.counters.get(key) ?? new Array(9).fill(0);
      nums[listLevel] += 1;
      for (let i = listLevel + 1; i < nums.length; i++) nums[i] = 0;
      state.counters.set(key, nums);
      marker = `${formatCounter(nums[listLevel] || 1, lr?.numFmt)}.`;
    }
  } else if (!isBullet && marker.includes("%")) {
    const key =
      typeof lr?.abstractNumId === "number" ? lr.abstractNumId : numId;
    const nums = state.counters.get(key) ?? new Array(9).fill(0);
    nums[listLevel] += 1;
    for (let i = listLevel + 1; i < nums.length; i++) nums[i] = 0;
    state.counters.set(key, nums);
    marker = marker.replace(/%(\d+)/g, (_m, raw: string) => {
      const idx = Number(raw) - 1;
      return formatCounter(nums[idx] || 1, lr?.numFmt);
    });
  }
  return { marker, level: listLevel };
}

function cellRuns(cell: Record<string, unknown>, state: WalkState): DocumentCardPreviewRun[] {
  const runs: DocumentCardPreviewRun[] = [];
  const content = Array.isArray(cell.content) ? cell.content : [];
  for (const block of content) {
    const b = asRecord(block);
    if (!b) continue;
    if (b.type === "paragraph" && Array.isArray(b.content)) {
      collectRunsFromNodes(b.content, {}, false, state, runs);
      if (runs.length > 0) runs.push({ text: " " });
    }
  }
  return runs.filter((run) => run.text.trim().length > 0).slice(0, 8);
}

function walkBlocks(blocks: unknown[], state: WalkState): void {
  for (const block of blocks) {
    if (state.blocks.length >= MAX_BLOCKS || state.chars >= MAX_CHARS) return;
    const b = asRecord(block);
    if (!b) continue;

    if (b.type === "paragraph") {
      const runs: DocumentCardPreviewRun[] = [];
      const images: DocumentCardPreviewImage[] = [];
      collectRunsFromNodes(
        Array.isArray(b.content) ? b.content : [],
        {},
        false,
        state,
        runs,
        images,
      );
      const formatting = asRecord(b.formatting) ?? undefined;
      const headingLevel = headingLevelFromStyle(formatting?.styleId);
      const alignment =
        formatting?.alignment === "both"
          ? "justify"
          : formatting?.alignment === "center" ||
              formatting?.alignment === "right" ||
              formatting?.alignment === "left"
            ? formatting.alignment
            : undefined;
      const list = listMarkerForParagraph(b, state);
      const hasText = runs.some((run) => run.text.trim().length > 0);
      if (hasText || list.marker || headingLevel) {
        pushBlock(state, {
          type: "paragraph",
          runs,
          alignment,
          listMarker: list.marker,
          listLevel: list.level,
          headingLevel,
        });
      } else if (runs.length === 0 && images.length === 0 && state.blocks.length > 0) {
        pushBlock(state, { type: "paragraph", runs: [] });
      }
      for (const image of images) {
        if (state.images >= MAX_IMAGES) break;
        if (pushBlock(state, image)) state.images += 1;
      }
      continue;
    }

    if (b.type === "table" && Array.isArray(b.content)) {
      const rows: DocumentCardPreviewRun[][][] = [];
      for (const row of b.content.slice(0, MAX_TABLE_ROWS)) {
        const r = asRecord(row);
        if (!r || !Array.isArray(r.content)) continue;
        const cells: DocumentCardPreviewRun[][] = [];
        for (const cell of r.content.slice(0, MAX_TABLE_COLS)) {
          const c = asRecord(cell);
          cells.push(c ? cellRuns(c, state) : []);
        }
        rows.push(cells);
      }
      if (rows.length > 0) pushBlock(state, { type: "table", rows });
      continue;
    }

    if (Array.isArray(b.content)) {
      walkBlocks(b.content, state);
    }
  }
}

function previewFromPlainText(plain: string): DocumentCardPreviewModel {
  const lines = plain.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const blocks: DocumentCardPreviewBlock[] = [];
  let chars = 0;
  for (const line of lines) {
    if (blocks.length >= MAX_BLOCKS || chars >= MAX_CHARS) break;
    const text = line.length > MAX_RUN_CHARS ? `${line.slice(0, MAX_RUN_CHARS)}…` : line;
    blocks.push({
      type: "paragraph",
      runs: text ? [{ text }] : [],
    });
    chars += text.length;
  }
  const empty = blocks.every(
    (block) =>
      block.type !== "paragraph" ||
      block.runs.every((run) => !run.text.trim()),
  );
  return { blocks: empty ? [] : blocks, empty };
}

function bodyHasPreviewContent(model: DocumentCardPreviewModel): boolean {
  return model.blocks.some((block) => {
    if (block.type === "image" || block.type === "table") return true;
    return block.runs.some((run) => run.text.trim().length > 0);
  });
}

/** Pick the body that should appear on a dashboard card thumbnail. */
export function bodyJsonForCardPreview(
  docBodyJson: Json | null | undefined,
  workspaceJson?: Json | null,
): Json | null {
  const workspace = asRecord(workspaceJson ?? null);
  if (workspace && Array.isArray(workspace.tabs) && workspace.tabs.length > 1) {
    const tabBodies = asRecord(workspace.tabBodies);
    const firstTab = asRecord(workspace.tabs[0]);
    const firstId = typeof firstTab?.id === "string" ? firstTab.id : null;
    const firstBody = firstId && tabBodies ? tabBodies[firstId] : null;
    if (firstBody != null) return firstBody as Json;
  }
  return docBodyJson ?? null;
}

export function documentCardPreviewFromSources(args: {
  bodyJson?: Json | null;
  plaintext?: string | null;
  workspaceJson?: Json | null;
}): DocumentCardPreviewModel {
  const body = bodyJsonForCardPreview(args.bodyJson ?? null, args.workspaceJson);
  if (body != null && typeof body === "object" && !Array.isArray(body)) {
    const expanded = expandSyncedBodyJson(body as Record<string, unknown>);
    if (expanded._truncated !== true && !expanded._error) {
      const content = expanded.content;
      if (Array.isArray(content) && content.length > 0) {
        const state: WalkState = {
          blocks: [],
          chars: 0,
          images: 0,
          counters: new Map(),
        };
        walkBlocks(content, state);
        const model: DocumentCardPreviewModel = {
          blocks: state.blocks,
          empty: false,
        };
        if (bodyHasPreviewContent(model)) {
          model.empty = false;
          return model;
        }
      }
      if (typeof expanded.plainFallback === "string" && expanded.plainFallback.trim()) {
        return previewFromPlainText(expanded.plainFallback);
      }
    }
  }

  if (typeof args.plaintext === "string" && args.plaintext.trim()) {
    return previewFromPlainText(args.plaintext);
  }

  return { blocks: [], empty: true };
}

export function documentCardPreviewCacheKey(
  id: string,
  updatedAt: string,
): string {
  return `doc-card-preview:v1:${id}:${updatedAt}`;
}

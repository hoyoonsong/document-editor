import {
  createEmptyDocument,
  type Document,
  type DocumentBody,
  type BlockContent,
  type Paragraph,
  type SectionProperties,
  type ListLevel,
} from "@eigenpal/docx-js-editor";
import type { Json } from "./types/database";

const MAX_JSON_BYTES = 2_400_000;
const PACKAGE_EXTRAS_KEY = "_packageExtras";
const SYNC_V3 = 3;

/** Doc defaults from createEmptyDocument / docDefaults.rPr */
const DEFAULT_RUN_FORMAT: Record<string, unknown> = {
  fontSize: 22,
  fontFamily: { ascii: "Arial", hAnsi: "Arial" },
};

type NumberFormat =
  | "bullet"
  | "decimal"
  | "decimalZero"
  | "upperLetter"
  | "lowerLetter"
  | "upperRoman"
  | "lowerRoman"
  | "none"
  | string;

type NumberingLike = NonNullable<Document["package"]["numbering"]>;
type NumberingNum = NonNullable<NumberingLike["nums"]>[number];
type NumberingAbstract = NonNullable<NumberingLike["abstractNums"]>[number];
type LevelOverride = NonNullable<NumberingNum["levelOverrides"]>[number];

type SyncedPackageExtras = {
  numbering?: unknown;
  styles?: unknown;
  theme?: unknown;
  fontTable?: unknown;
  footnotes?: unknown;
  endnotes?: unknown;
  properties?: unknown;
  headers?: [string, unknown][];
  footers?: [string, unknown][];
  relationships?: [string, unknown][];
};

export type SyncPayloadMetrics = {
  bytes: number;
  syncVersion: number | null;
  styleCount: number;
  blockCount: number;
};

function jsonClone<T>(value: T): T | undefined {
  if (value == null) return undefined;
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return undefined;
  }
}

/** Stable JSON for hashing and style deduplication keys. */
export function sortKeysDeep(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(obj).sort()) {
    sorted[k] = sortKeysDeep(obj[k]);
  }
  return sorted;
}

export function canonicalJsonString(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value));
}

export async function hashSyncedBodyJson(
  body: Json | null,
): Promise<string | null> {
  if (body == null) return null;
  const str = canonicalJsonString(body);
  const enc = new TextEncoder().encode(str);
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function syncPayloadByteSize(
  body: Record<string, unknown> | null,
): number {
  if (!body) return 0;
  return new TextEncoder().encode(JSON.stringify(body)).length;
}

export function measureSyncPayload(
  body: Record<string, unknown> | null,
): SyncPayloadMetrics {
  if (!body) {
    return { bytes: 0, syncVersion: null, styleCount: 0, blockCount: 0 };
  }
  const syncVersion = typeof body._syncV === "number" ? body._syncV : null;
  const styles = body._styles;
  const styleCount =
    styles && typeof styles === "object" && !Array.isArray(styles)
      ? Object.keys(styles as Record<string, unknown>).length
      : 0;
  const content = body.content;
  return {
    bytes: syncPayloadByteSize(body),
    syncVersion,
    styleCount,
    blockCount: Array.isArray(content) ? content.length : 0,
  };
}

export function compareSyncCompaction(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { beforeBytes: number; afterBytes: number; reductionPct: number } {
  const beforeBytes = syncPayloadByteSize(before);
  const afterBytes = syncPayloadByteSize(after);
  const reductionPct =
    beforeBytes > 0 ? Math.round((1 - afterBytes / beforeBytes) * 100) : 0;
  return { beforeBytes, afterBytes, reductionPct };
}

function mapEntries(map: unknown): [string, unknown][] | undefined {
  if (!(map instanceof Map) || map.size === 0) return undefined;
  return Array.from(map.entries()).map(([k, v]) => [String(k), v]);
}

function readPackageExtras(doc: Document): SyncedPackageExtras | undefined {
  const pkg = doc.package;
  const extras: SyncedPackageExtras = {};
  const copy = <K extends keyof SyncedPackageExtras>(
    key: K,
    value: SyncedPackageExtras[K] | undefined,
  ) => {
    if (value !== undefined)
      extras[key] = jsonClone(value) as SyncedPackageExtras[K];
  };

  copy("numbering", pkg.numbering);
  copy("styles", pkg.styles);
  copy("theme", pkg.theme);
  copy("fontTable", pkg.fontTable);
  copy("footnotes", pkg.footnotes);
  copy("endnotes", pkg.endnotes);
  copy("properties", pkg.properties);
  copy("headers", mapEntries(pkg.headers));
  copy("footers", mapEntries(pkg.footers));
  copy("relationships", mapEntries(pkg.relationships));

  return Object.keys(extras).length > 0 ? extras : undefined;
}

function restorePackageExtras(base: Document, body: Record<string, unknown>) {
  const extras = body[PACKAGE_EXTRAS_KEY];
  if (!extras || typeof extras !== "object" || Array.isArray(extras)) return;
  const e = extras as SyncedPackageExtras;
  if (e.numbering)
    base.package.numbering = e.numbering as Document["package"]["numbering"];
  if (e.styles) base.package.styles = e.styles as Document["package"]["styles"];
  if (e.theme) base.package.theme = e.theme as Document["package"]["theme"];
  if (e.fontTable)
    base.package.fontTable = e.fontTable as Document["package"]["fontTable"];
  if (e.footnotes)
    base.package.footnotes = e.footnotes as Document["package"]["footnotes"];
  if (e.endnotes)
    base.package.endnotes = e.endnotes as Document["package"]["endnotes"];
  if (e.properties)
    base.package.properties = e.properties as Document["package"]["properties"];
  if (Array.isArray(e.headers))
    base.package.headers = new Map(e.headers) as Document["package"]["headers"];
  if (Array.isArray(e.footers))
    base.package.footers = new Map(e.footers) as Document["package"]["footers"];
  if (Array.isArray(e.relationships))
    base.package.relationships = new Map(
      e.relationships,
    ) as Document["package"]["relationships"];
}

function deepEqualJson(a: unknown, b: unknown): boolean {
  return canonicalJsonString(a) === canonicalJsonString(b);
}

function mergeFormatting(
  base: Record<string, unknown>,
  override: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!override) return { ...base };
  const out = { ...base };
  for (const [k, v] of Object.entries(override)) {
    if (
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      typeof out[k] === "object" &&
      out[k]
    ) {
      out[k] = {
        ...(out[k] as Record<string, unknown>),
        ...(v as Record<string, unknown>),
      };
    } else {
      out[k] = v;
    }
  }
  return out;
}

function stripDefaultFormatting(
  fmt: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!fmt) return undefined;
  const stripped: Record<string, unknown> = { ...fmt };

  if (stripped.fontSize === DEFAULT_RUN_FORMAT.fontSize)
    delete stripped.fontSize;
  if (stripped.fontSizeCs === DEFAULT_RUN_FORMAT.fontSize)
    delete stripped.fontSizeCs;
  if (stripped.bold === false) delete stripped.bold;
  if (stripped.italic === false) delete stripped.italic;

  const ff = stripped.fontFamily as Record<string, unknown> | undefined;
  const defFf = DEFAULT_RUN_FORMAT.fontFamily as Record<string, unknown>;
  if (
    ff &&
    ff.ascii === defFf.ascii &&
    ff.hAnsi === defFf.hAnsi &&
    !ff.eastAsia &&
    !ff.cs &&
    !ff.asciiTheme
  ) {
    delete stripped.fontFamily;
  }

  return Object.keys(stripped).length > 0 ? stripped : undefined;
}

function applyDefaultFormatting(
  fmt: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!fmt || Object.keys(fmt).length === 0) return undefined;
  return mergeFormatting(DEFAULT_RUN_FORMAT, fmt);
}

const TRACKED_INLINE_TYPES = new Set([
  "insertion",
  "deletion",
  "moveFrom",
  "moveTo",
]);

function walkInlineNodes(
  nodes: unknown[],
  visit: (n: Record<string, unknown>) => void,
): void {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const n = node as Record<string, unknown>;
    if (n.type === "run") {
      visit(n);
    } else if (n.type === "hyperlink" && Array.isArray(n.children)) {
      walkInlineNodes(n.children, visit);
    } else if (
      TRACKED_INLINE_TYPES.has(String(n.type)) &&
      Array.isArray(n.content)
    ) {
      walkInlineNodes(n.content, visit);
    }
  }
}

function walkBlockContent(
  blocks: unknown[],
  visitInline: (n: Record<string, unknown>) => void,
  visitParagraph?: (p: Record<string, unknown>) => void,
): void {
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const b = block as Record<string, unknown>;
    if (b.type === "paragraph") {
      if (visitParagraph) visitParagraph(b);
      if (Array.isArray(b.content)) walkInlineNodes(b.content, visitInline);
    } else if (b.type === "table" && Array.isArray(b.content)) {
      for (const row of b.content) {
        if (!row || typeof row !== "object") continue;
        const cells = (row as Record<string, unknown>).content;
        if (!Array.isArray(cells)) continue;
        for (const cell of cells) {
          if (!cell || typeof cell !== "object") continue;
          const cellContent = (cell as Record<string, unknown>).content;
          if (Array.isArray(cellContent)) {
            walkBlockContent(cellContent, visitInline, visitParagraph);
          }
        }
      }
    } else if (Array.isArray(b.content)) {
      walkBlockContent(b.content, visitInline, visitParagraph);
    }
  }
}

function newBlockId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

/** Stable top-level block ids for collab / block-level patches (preserved across loads). */
function ensureBlockIds(body: Record<string, unknown>): void {
  const content = body.content;
  if (!Array.isArray(content)) return;
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const b = block as Record<string, unknown>;
    if (typeof b.blockId === "string" && b.blockId) continue;
    if (b.type === "paragraph" && typeof b.paraId === "string" && b.paraId) {
      b.blockId = `blk_${b.paraId}`;
    } else {
      b.blockId = newBlockId();
    }
  }
}

function compactBodyForSyncV3(body: Record<string, unknown>): void {
  const content = body.content;
  if (!Array.isArray(content)) return;

  const styleTable: Record<string, Record<string, unknown>> = {};
  const styleKeyToId = new Map<string, string>();
  let styleCounter = 0;

  const internStyle = (
    fmt: Record<string, unknown> | undefined,
  ): string | undefined => {
    const stripped = stripDefaultFormatting(fmt);
    if (!stripped) return undefined;
    const key = canonicalJsonString(stripped);
    let id = styleKeyToId.get(key);
    if (!id) {
      id = `s${styleCounter++}`;
      styleKeyToId.set(key, id);
      styleTable[id] = stripped;
    }
    return id;
  };

  walkBlockContent(
    content,
    (run) => {
      const fmt = run.formatting as Record<string, unknown> | undefined;
      const styleId = internStyle(fmt);
      if (styleId) {
        run.styleId = styleId;
        delete run.formatting;
      } else {
        delete run.formatting;
        delete run.styleId;
      }
    },
    (para) => {
      if (para.listRendering != null && readNumPr(para)) {
        delete para.listRendering;
      }
    },
  );

  if (Object.keys(styleTable).length > 0) {
    body._styles = styleTable;
  } else {
    delete body._styles;
  }
  body._syncV = SYNC_V3;
}

/** Expand v3 compact snapshot to editor-shaped body (v2 compatible). */
export function expandSyncedBodyJson(
  body: Record<string, unknown>,
): Record<string, unknown> {
  if (body._syncV !== SYNC_V3) return body;

  const expanded = structuredClone(body) as Record<string, unknown>;
  const styles = expanded._styles as
    | Record<string, Record<string, unknown>>
    | undefined;
  delete expanded._styles;
  delete expanded._syncV;

  const content = expanded.content;
  if (Array.isArray(content)) {
    walkBlockContent(content, (run) => {
      const styleId = run.styleId;
      if (typeof styleId === "string" && styles?.[styleId]) {
        run.formatting = applyDefaultFormatting(styles[styleId]);
        delete run.styleId;
      } else {
        delete run.styleId;
      }
    });

    const extras = expanded[PACKAGE_EXTRAS_KEY] as
      | SyncedPackageExtras
      | undefined;
    enrichListRenderingFromNumbering(
      content,
      extras?.numbering as NumberingLike | undefined,
    );
  }

  return expanded;
}

/** US Letter defaults (matches @eigenpal/docx-core getDefaultSectionProperties). */
function defaultFinalSectionProperties(): SectionProperties {
  return {
    pageWidth: 12240,
    pageHeight: 15840,
    orientation: "portrait",
    marginTop: 1440,
    marginBottom: 1440,
    marginLeft: 1440,
    marginRight: 1440,
    headerDistance: 720,
    footerDistance: 720,
    gutter: 0,
    columnCount: 1,
    columnSpace: 720,
    equalWidth: true,
    sectionStart: "nextPage",
    verticalAlign: "top",
  };
}

/**
 * Rebuild `sections[]` from body `content` + `finalSectionProperties`, same rules as
 * OOXML parse (section breaks live on paragraphs with `sectionProperties`).
 */
export function rebuildSectionsFromContent(
  content: BlockContent[],
  finalSectPr: SectionProperties | undefined,
): { properties: SectionProperties; content: BlockContent[] }[] {
  const sections: { properties: SectionProperties; content: BlockContent[] }[] =
    [];
  let currentSectionContent: BlockContent[] = [];

  for (const block of content) {
    currentSectionContent.push(block);

    if (block.type === "paragraph" && (block as Paragraph).sectionProperties) {
      sections.push({
        properties: (block as Paragraph).sectionProperties!,
        content: currentSectionContent,
      });
      currentSectionContent = [];
    }
  }

  if (currentSectionContent.length > 0 || sections.length === 0) {
    sections.push({
      properties: finalSectPr ?? defaultFinalSectionProperties(),
      content: currentSectionContent,
    });
  }

  return sections;
}

function normalizeBodyJson(body: Record<string, unknown>): DocumentBody {
  const merged = structuredClone(body) as unknown as DocumentBody & {
    _syncV?: number;
    _styles?: unknown;
  };
  /** Always derive `sections` from `content` so DB rows match compact editor snapshots. */
  merged.sections = rebuildSectionsFromContent(
    merged.content ?? [],
    merged.finalSectionProperties,
  );
  delete (merged as unknown as Record<string, unknown>)._syncV;
  delete (merged as unknown as Record<string, unknown>)._styles;
  return merged;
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

function toRoman(n: number, upper: boolean): string {
  const table: [number, string][] = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let x = Math.max(1, n);
  let out = "";
  for (const [value, glyph] of table) {
    while (x >= value) {
      out += glyph;
      x -= value;
    }
  }
  return upper ? out : out.toLowerCase();
}

function formatListCounter(n: number, fmt: NumberFormat | undefined): string {
  switch (fmt) {
    case "upperLetter":
      return toAlpha(n, true);
    case "lowerLetter":
      return toAlpha(n, false);
    case "upperRoman":
      return toRoman(n, true);
    case "lowerRoman":
      return toRoman(n, false);
    case "decimalZero":
      return String(n).padStart(2, "0");
    default:
      return String(n);
  }
}

function convertBulletToUnicode(marker: string | undefined): string {
  if (!marker || !marker.trim()) return "•";
  const ch = marker[0];
  const code = ch.charCodeAt(0);
  const map: Record<number, string> = {
    0x00b7: "•",
    0x006f: "○",
    0x00a7: "■",
    0xf0b7: "•",
    0xf06e: "■",
    0xf06f: "○",
    0xf0a7: "▪",
    0xf0fc: "✓",
    0x2022: "•",
    0x25cf: "●",
    0x25cb: "○",
    0x25a0: "■",
    0x25aa: "▪",
  };
  if (map[code]) return map[code];
  if (code >= 0xe000 && code <= 0xf8ff) return "•";
  return marker;
}

function readNumPr(block: Record<string, unknown>) {
  const formatting = block.formatting as Record<string, unknown> | undefined;
  const numPr = formatting?.numPr as Record<string, unknown> | undefined;
  const numId = typeof numPr?.numId === "number" ? numPr.numId : undefined;
  const ilvl = typeof numPr?.ilvl === "number" ? numPr.ilvl : 0;
  if (numId == null || numId === 0) return null;
  return { numId, ilvl };
}

function getNumberingLevel(
  numbering: NumberingLike | undefined,
  numId: number,
  ilvl: number,
) {
  const num = numbering?.nums?.find((n: NumberingNum) => n.numId === numId);
  const abstractNum = numbering?.abstractNums?.find(
    (a: NumberingAbstract) => a.abstractNumId === num?.abstractNumId,
  );
  const override = num?.levelOverrides?.find(
    (o: LevelOverride) => o.ilvl === ilvl,
  );
  return {
    level:
      override?.lvl ??
      abstractNum?.levels?.find((l: ListLevel) => l.ilvl === ilvl),
    abstractNumId: num?.abstractNumId,
    startOverride: override?.startOverride,
  };
}

function enrichListRenderingFromNumbering(
  content: unknown[],
  numbering: NumberingLike | undefined,
): void {
  const counters = new Map<number, number[]>();
  const seenOverrides = new Set<string>();

  const visit = (blocks: unknown[]) => {
    for (const block of blocks) {
      if (!block || typeof block !== "object") continue;
      const b = block as Record<string, unknown>;
      if (b.type === "paragraph") {
        const numPr = readNumPr(b);
        if (!numPr) continue;

        const existing = b.listRendering as Record<string, unknown> | undefined;
        const levelInfo = getNumberingLevel(numbering, numPr.numId, numPr.ilvl);
        const fmt = (existing?.numFmt ?? levelInfo.level?.numFmt) as
          | NumberFormat
          | undefined;
        const isBullet =
          existing?.isBullet === true ||
          fmt === "bullet" ||
          fmt === "none" ||
          numPr.numId === 1;

        let marker = existing?.marker as string | undefined;
        if (isBullet) {
          marker = convertBulletToUnicode(
            marker ?? levelInfo.level?.lvlText ?? "•",
          );
        } else {
          const counterKey = levelInfo.abstractNumId ?? numPr.numId;
          const nums = counters.get(counterKey) ?? new Array(9).fill(0);
          const overrideKey = `${counterKey}:${numPr.numId}:${numPr.ilvl}`;
          if (
            levelInfo.startOverride != null &&
            !seenOverrides.has(overrideKey)
          ) {
            nums[numPr.ilvl] = levelInfo.startOverride - 1;
            seenOverrides.add(overrideKey);
          }
          nums[numPr.ilvl] += 1;
          for (let i = numPr.ilvl + 1; i < nums.length; i++) nums[i] = 0;
          counters.set(counterKey, nums);

          const template =
            marker && marker.includes("%")
              ? marker
              : levelInfo.level?.lvlText &&
                  levelInfo.level.lvlText.includes("%")
                ? levelInfo.level.lvlText
                : "%1.";
          const levelNumFmts = (existing?.levelNumFmts ??
            Array.from({ length: numPr.ilvl + 1 }, (_, i) => {
              const parent = getNumberingLevel(numbering, numPr.numId, i).level;
              return parent?.numFmt ?? (i === numPr.ilvl ? fmt : "decimal");
            })) as NumberFormat[];
          marker = template.replace(/%(\d+)/g, (_m: string, raw: string) => {
            const idx = Number(raw) - 1;
            return formatListCounter(nums[idx] || 1, levelNumFmts[idx]);
          });
        }

        b.listRendering = {
          ...(existing ?? {}),
          marker,
          level: numPr.ilvl,
          numId: numPr.numId,
          isBullet,
          numFmt: fmt ?? (isBullet ? "bullet" : "decimal"),
          abstractNumId: levelInfo.abstractNumId,
          startOverride: levelInfo.startOverride,
        };
      } else if (Array.isArray(b.content)) {
        visit(b.content);
      }
    }
  };

  visit(content);
}

function prepareBodyRecord(
  bodyJson: Json | null,
): Record<string, unknown> | null {
  if (
    bodyJson == null ||
    typeof bodyJson !== "object" ||
    Array.isArray(bodyJson)
  )
    return null;
  return expandSyncedBodyJson(bodyJson as Record<string, unknown>);
}

/** Comments are stored at the body JSON root (`comments`) when syncing to Supabase. */
export function extractCommentsFromBodyRecord(
  o: Record<string, unknown>,
): unknown[] {
  const top = o.comments;
  if (Array.isArray(top)) return top;
  return [];
}

export function extractCommentsFromBodyJson(bodyJson: Json | null): unknown[] {
  if (
    bodyJson == null ||
    typeof bodyJson !== "object" ||
    Array.isArray(bodyJson)
  )
    return [];
  return extractCommentsFromBodyRecord(bodyJson as Record<string, unknown>);
}

/**
 * Prefer per-tab workspace JSON, but fall back to document-level fields when the tab
 * snapshot was saved without them (e.g. body edits that omitted comments or HF extras).
 */
export function mergeCloudTabBodyJson(
  tabBody: Json | null,
  documentBody: Json | null,
): Json | null {
  const primary = tabBody ?? documentBody ?? null;
  if (
    primary == null ||
    typeof primary !== "object" ||
    Array.isArray(primary)
  ) {
    return documentBody;
  }
  const merged = { ...(primary as Record<string, unknown>) };
  const tabComments = extractCommentsFromBodyRecord(merged);
  if (
    tabComments.length === 0 &&
    documentBody &&
    typeof documentBody === "object" &&
    !Array.isArray(documentBody)
  ) {
    const docComments = extractCommentsFromBodyRecord(
      documentBody as Record<string, unknown>,
    );
    if (docComments.length > 0) merged.comments = docComments;
  }
  const tabExtras = merged[PACKAGE_EXTRAS_KEY];
  const tabHasHf =
    tabExtras &&
    typeof tabExtras === "object" &&
    !Array.isArray(tabExtras) &&
    (Array.isArray((tabExtras as SyncedPackageExtras).headers) ||
      Array.isArray((tabExtras as SyncedPackageExtras).footers));
  if (
    !tabHasHf &&
    documentBody &&
    typeof documentBody === "object" &&
    !Array.isArray(documentBody)
  ) {
    const docExtras = (documentBody as Record<string, unknown>)[
      PACKAGE_EXTRAS_KEY
    ];
    if (
      docExtras &&
      typeof docExtras === "object" &&
      !Array.isArray(docExtras)
    ) {
      merged[PACKAGE_EXTRAS_KEY] = docExtras;
    }
  }
  return merged as Json;
}

/**
 * Build a loadable `Document` from synced `doc_body_json` (same shape as
 * `package.document`). Used when there is no `.docx` in Storage yet.
 */
/** True when synced JSON represents a non-empty editor body (not truncated / placeholder). */
export function bodyJsonHasEditorContent(bodyJson: Json | null): boolean {
  if (bodyJson == null || typeof bodyJson !== "object" || Array.isArray(bodyJson))
    return false;
  const o = bodyJson as Record<string, unknown>;
  if (o._truncated === true || o._error) return false;
  const content = o.content;
  return Array.isArray(content) && content.length > 0;
}

/** Prefer the first body that actually has blocks (workspace tab vs document row). */
export function pickSubstantiveBodyJson(
  ...candidates: (Json | null | undefined)[]
): Json | null {
  for (const c of candidates) {
    if (bodyJsonHasEditorContent(c ?? null)) return c ?? null;
  }
  for (const c of candidates) {
    if (c != null && typeof c === "object" && !Array.isArray(c)) return c;
  }
  return null;
}

export function documentFromSyncedBodyJson(
  bodyJson: Json | null,
): Document | null {
  const o = prepareBodyRecord(bodyJson);
  if (!o) return null;
  if (o._truncated === true || o._error) return null;
  const content = o.content;
  if (!Array.isArray(content) || content.length === 0) return null;

  let merged: DocumentBody;
  try {
    merged = normalizeBodyJson(o);
  } catch {
    merged = normalizeBodyJson(
      JSON.parse(JSON.stringify(o)) as Record<string, unknown>,
    );
  }

  const base = createEmptyDocument();
  base.package.document = merged;
  restorePackageExtras(base, o);
  const comments = extractCommentsFromBodyRecord(o);
  if (comments.length > 0) {
    (base.package.document as unknown as Record<string, unknown>).comments =
      comments;
  }
  return base;
}

/** Deep-clone document body for JSONB sync; omit redundant `sections` (rebuilt on load). */
/** Minimal synced body for an empty editor tab (AI report / workspace). */
export function emptySyncedTabBodyJson(): Json {
  const snap = snapshotDocumentBodyJson(createEmptyDocument());
  return (snap ?? { content: [] }) as Json;
}

export function snapshotDocumentBodyJson(
  doc: Document | null,
): Record<string, unknown> | null {
  if (!doc?.package?.document) return null;
  try {
    const raw = JSON.stringify(doc.package.document);
    if (raw.length > MAX_JSON_BYTES) {
      return {
        _truncated: true,
        _approxBytes: raw.length,
        content: [],
      };
    }
    const cloned = JSON.parse(raw) as Record<string, unknown>;
    const extras = readPackageExtras(doc);
    if (extras) cloned[PACKAGE_EXTRAS_KEY] = extras;
    if (cloned._truncated === true) return cloned;

    // Legacy plaintext-only rows — keep shape
    if (
      typeof cloned.plainFallback === "string" &&
      (!Array.isArray(cloned.content) || cloned.content.length === 0)
    ) {
      return cloned;
    }

    const content = cloned.content;
    if (!Array.isArray(content)) return cloned;

    delete cloned.sections;
    ensureBlockIds(cloned);
    compactBodyForSyncV3(cloned);

    const outRaw = JSON.stringify(cloned);
    if (outRaw.length > MAX_JSON_BYTES) {
      return {
        _truncated: true,
        _approxBytes: outRaw.length,
        content: [],
      };
    }
    return JSON.parse(outRaw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

type Block = { type?: string; content?: unknown[]; text?: string };

function walkBlocks(blocks: unknown[], out: string[]): void {
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    const block = b as Block;
    if (block.type === "paragraph" && Array.isArray(block.content)) {
      for (const run of block.content) {
        if (!run || typeof run !== "object") continue;
        const r = run as {
          type?: string;
          content?: unknown[];
          styleId?: string;
        };
        if (r.type === "run" && Array.isArray(r.content)) {
          for (const item of r.content) {
            if (!item || typeof item !== "object") continue;
            const it = item as { type?: string; text?: string };
            if (it.type === "text" && typeof it.text === "string")
              out.push(it.text);
            else if (it.type === "tab") out.push("\t");
            else if (it.type === "break") out.push("\n");
          }
        }
      }
      out.push("\n");
    } else if (block.type === "table") {
      out.push("\n[TABLE]\n");
    } else if (Array.isArray(block.content)) {
      walkBlocks(block.content, out);
    }
  }
}

/** Flatten body JSON (or legacy shape) for search / AI report text preview. */
export function plainTextFromDocBodyJson(json: Json | null): string {
  if (json == null) return "";
  if (typeof json === "string") return json;

  const o = prepareBodyRecord(json);
  if (!o) return "";

  if (typeof o.plainFallback === "string") return o.plainFallback;

  const content = o.content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  walkBlocks(content, parts);
  return parts.join("").replace(/\n+$/, "");
}

/** Round-trip helper for tests: snapshot then expand to expanded v2-shaped JSON. */
export function expandSnapshotForRead(
  snapshot: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!snapshot) return null;
  return expandSyncedBodyJson(snapshot);
}

export { deepEqualJson as syncBodiesEqual };

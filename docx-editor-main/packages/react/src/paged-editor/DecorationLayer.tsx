/**
 * DecorationLayer — generic ProseMirror decoration forwarder for the
 * layout-painter visible pages.
 *
 * Background: the editor renders into TWO surfaces (see CLAUDE.md → "Editor
 * Architecture — Dual Rendering System"). PM's own decoration rendering
 * happens in the off-screen HiddenProseMirror, so any plugin that publishes
 * its UI as `Decoration` objects is silently invisible. This component
 * collects decorations from every plugin and renders them as positioned
 * overlays on top of the visible pages.
 *
 * Supported kinds:
 * - **Widget** (`from === to`): the plugin's `toDOM(view, getPos)` is called
 *   and the returned element is appended at the pixel coords of `from`.
 * - **Inline / node** (`from < to`): one absolute-positioned `<div>` per
 *   line-wrap rect, with the decoration's `class` / `style` applied — gives
 *   yCursorPlugin's selection-range tint, search highlights, etc.
 *
 * The overlay is `pointer-events: none` so it never blocks editing; the
 * layout-painter's spans below remain interactive. Per-decoration opt-in to
 * pointer events is up to the plugin (set `style: 'pointer-events: auto'`).
 *
 * **Opt-out**: a plugin that already renders its decorations through its own
 * React overlay (e.g. via `pluginOverlays` + `RenderedDomContext`) can mark
 * its `Decoration` spec with `noOverlay: true` to prevent double-painting.
 */

import { useEffect, useRef, useState } from 'react';
import type { EditorState } from 'prosemirror-state';
import type { Decoration, EditorView } from 'prosemirror-view';
import { findBodyEmptyRuns, findBodyPmSpans } from '@eigenpal/docx-core/layout-bridge';
import { createRenderedDomContext } from '../plugin-api/RenderedDomContext';
import type { LayoutSelectionGate } from './LayoutSelectionGate';

interface DecorationLayerProps {
  /** Returns the current PM view (or null if not yet mounted). */
  getView: () => EditorView | null;
  /** Returns the visible pages container (or null if not yet mounted). */
  getPagesContainer: () => HTMLElement | null;
  /** Current zoom — affects coordinate translation. */
  zoom: number;
  /** Bumps on every PM transaction; drives recomputation. */
  transactionVersion: number;
  /**
   * Layout/selection gate: blocks decoration sync when layout is mid-update
   * (otherwise `getCoordinatesForPosition` reads against stale geometry and
   * decorations visibly jump). The component subscribes to `onRender` so a
   * sync that's blocked by the gate retriggers when layout completes.
   */
  syncCoordinator: LayoutSelectionGate;
}

const overlayStyle: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  pointerEvents: 'none',
  overflow: 'hidden',
  // One above SelectionOverlay (z-index: 10) so cursor name labels render above
  // the local caret. Decoration-overlay children inherit this z-index.
  zIndex: 11,
};

export function DecorationLayer({
  getView,
  getPagesContainer,
  zoom,
  transactionVersion,
  syncCoordinator,
}: DecorationLayerProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);

  // Bumps when layout completes a render pass. Without this, a doc-changing
  // transaction would bump `transactionVersion`, the rAF would fire while
  // layout is still updating, `isSafeToRender()` returns false, and the
  // decorations would never paint until the next user input.
  const [renderEpoch, setRenderEpoch] = useState(0);
  useEffect(() => {
    return syncCoordinator.onRender(() => setRenderEpoch((e) => e + 1));
  }, [syncCoordinator]);

  // Re-sync decorations when the pages container or its viewport resizes (e.g.
  // agent panel open/close) so autofill ghost text stays aligned with the doc.
  useEffect(() => {
    const pagesContainer = getPagesContainer();
    if (!pagesContainer) return;

    let rafId = 0;
    const bump = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => setRenderEpoch((e) => e + 1));
    };

    const observer = new ResizeObserver(bump);
    observer.observe(pagesContainer);
    const viewport = pagesContainer.parentElement;
    if (viewport) observer.observe(viewport);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactionVersion]);

  useEffect(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const view = getView();
      const pagesContainer = getPagesContainer();
      const overlay = overlayRef.current;
      if (!view || !pagesContainer || !overlay) return;
      if (!syncCoordinator.isSafeToRender()) return;
      syncDecorations(view, pagesContainer, overlay, zoom);
    });
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    // getView/getPagesContainer are stable closures over refs; syncCoordinator
    // is a useMemo([]) singleton from PagedEditor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, transactionVersion, renderEpoch]);

  return (
    <div
      ref={overlayRef}
      className="paged-editor__decoration-overlay"
      style={overlayStyle}
      aria-hidden="true"
    />
  );
}

function syncDecorations(
  view: EditorView,
  pagesContainer: HTMLElement,
  overlay: HTMLElement,
  zoom: number
) {
  // Defer building the RenderedDomContext until we know there are decorations
  // to position — the common no-op case (no plugin emits decorations) costs
  // a single state.plugins iteration and one early return.
  const decorations = collectDecorations(view.state);
  clearAutofillLayoutShifts(pagesContainer);
  if (decorations.length === 0) {
    if (overlay.firstChild) overlay.replaceChildren();
    return;
  }

  const ctx = createRenderedDomContext(pagesContainer, zoom);
  // The overlay div is a SIBLING of the pages container (both inside the
  // viewport), but `getCoordinatesForPosition` / `getRectsForRange` return
  // coords relative to the pages container itself. The pages container is
  // typically centered within the viewport, so we add its offset to every
  // decoration position before rendering.
  const offset = ctx.getContainerOffset();
  const fragment = document.createDocumentFragment();
  const autofillWidgets: CollectedDecoration[] = [];

  for (const { decoration, from, to } of decorations) {
    if (from === to) {
      const dom = getWidgetDOM(decoration, view);
      if (dom && isAutofillGhostDom(dom)) {
        autofillWidgets.push({ decoration, from, to });
      }
    }
  }

  for (const { decoration, from, to } of decorations) {
    if (from === to) {
      const dom = getWidgetDOM(decoration, view);
      if (!dom) continue;
      if (isAutofillGhostDom(dom)) continue;

      const coords = ctx.getCoordinatesForPosition(from);
      if (!coords) continue;
      const wrapper = document.createElement('div');
      wrapper.style.cssText =
        `position:absolute;left:${coords.x + offset.x}px;top:${coords.y + offset.y}px;` +
        `height:${coords.height}px;`;
      wrapper.appendChild(dom);
      fragment.appendChild(wrapper);
      continue;
    }

    // Inline / node decoration: render one rect per line-wrap.
    const attrs = getDecorationAttrs(decoration);
    if (!attrs) continue;
    const isAutofillMask = attrs.class?.includes('docx-autofill-suffix-mask');
    const rects = ctx.getRectsForRange(from, to);
    for (const rect of rects) {
      const el = document.createElement('div');
      // Forward every attr that came from the decoration spec — class, style,
      // data-*, aria-*, title, etc. Plugins wire UX through these.
      for (const [name, value] of Object.entries(attrs)) {
        if (name === 'nodeName') continue; // tag name doesn't apply on an overlay div
        el.setAttribute(name, value);
      }
      const baseStyle =
        `position:absolute;left:${rect.x + offset.x}px;top:${rect.y + offset.y}px;` +
        `width:${rect.width}px;height:${rect.height}px;` +
        (isAutofillMask ? 'z-index:11;' : '');
      el.style.cssText = baseStyle + (attrs.style ?? '');
      fragment.appendChild(el);
    }
  }

  // Paint autofill after masks so ghost text is never clipped by suffix covers.
  for (const { decoration, from } of autofillWidgets) {
    const dom = getWidgetDOM(decoration, view);
    if (!dom) continue;
    const coords = ctx.getCoordinatesForPosition(from);
    if (!coords) continue;
    renderAutofillOverlay(
      fragment,
      view,
      from,
      coords,
      dom,
      pagesContainer,
      offset,
      zoom,
      overlay,
    );
  }

  overlay.replaceChildren(fragment);
}

function isAutofillGhostDom(dom: HTMLElement): boolean {
  return (
    dom.classList.contains('docx-autofill-ghost-wrap') ||
    dom.querySelector('.docx-autofill-ghost') != null
  );
}

type LineBand = {
  top: number;
  left: number;
  width: number;
  height: number;
};

function getParagraphLineBands(
  pagesContainer: HTMLElement,
  from: number,
  cursorOverlayY: number,
  offset: { x: number; y: number },
  zoom: number,
  metrics: { contentLeft: number; contentWidth: number },
): { cursorLineIdx: number; bands: LineBand[] } {
  const spanAtCursor = findSpanAtPos(pagesContainer, from);
  const paragraphEl = spanAtCursor?.closest('.layout-paragraph') as HTMLElement | null;
  if (!paragraphEl) {
    return { cursorLineIdx: 0, bands: [] };
  }

  const containerRect = pagesContainer.getBoundingClientRect();
  const bands: LineBand[] = [];
  let cursorLineIdx = 0;
  let bestDist = Infinity;

  for (const line of paragraphEl.querySelectorAll('.layout-line')) {
    const rect = line.getBoundingClientRect();
    const top = (rect.top - containerRect.top) / zoom + offset.y;
    const height = rect.height / zoom;
    const dist = Math.abs(top - cursorOverlayY);
    if (dist < bestDist) {
      bestDist = dist;
      cursorLineIdx = bands.length;
    }
    bands.push({
      top,
      left: metrics.contentLeft + offset.x,
      width: metrics.contentWidth,
      height,
    });
  }

  return { cursorLineIdx, bands };
}

function lineBandAt(
  bands: LineBand[],
  cursorLineIdx: number,
  lineIndex: number,
  lineHeight: number,
): LineBand {
  const idx = cursorLineIdx + lineIndex;
  if (idx < bands.length) return bands[idx]!;

  const last = bands[bands.length - 1]!;
  const prev = bands[idx - 1] ?? last;
  const spacing =
    idx > cursorLineIdx + 1 && bands[idx - 2]
      ? prev.top - bands[idx - 2]!.top
      : last.height || lineHeight;

  return {
    top: prev.top + spacing,
    left: last.left,
    width: last.width,
    height: last.height || lineHeight,
  };
}

function appendLineBandMask(fragment: DocumentFragment, band: LineBand): void {
  const el = document.createElement('div');
  el.className = 'docx-autofill-line-mask';
  el.style.cssText =
    `position:absolute;left:${band.left}px;top:${band.top}px;` +
    `width:${band.width}px;height:${band.height}px;` +
    `background:#ffffff;z-index:11;pointer-events:none;box-sizing:border-box;`;
  fragment.appendChild(el);
}

function renderAutofillOverlay(
  fragment: DocumentFragment,
  view: EditorView,
  from: number,
  coords: { x: number; y: number; height: number },
  dom: HTMLElement,
  pagesContainer: HTMLElement,
  offset: { x: number; y: number },
  zoom: number,
  measureMount: HTMLElement,
): void {
  const ghostText =
    dom.querySelector('.docx-autofill-ghost')?.textContent ?? dom.textContent ?? '';
  const $pos = view.state.doc.resolve(from);
  const suffix = view.state.doc.textBetween(from, $pos.end(), '');
  const spanAtCursor = findSpanAtPos(pagesContainer, from);
  const metrics = spanAtCursor
    ? getContentMetrics(spanAtCursor, pagesContainer.getBoundingClientRect(), coords.x, zoom)
    : {
        firstLineMax: Math.max(80, 468 - coords.x),
        contentLeft: coords.x,
        contentWidth: Math.max(80, 468 - coords.x),
      };
  const fontInfo = spanAtCursor
    ? fontStyleFromSpan(spanAtCursor, zoom)
    : { font: `${coords.height}px sans-serif`, css: `font-size:${coords.height}px;font-family:sans-serif;` };
  const lineHeight = coords.height;
  const charBefore =
    from > 0 ? view.state.doc.textBetween(from - 1, from, '') : '';
  const wordPrefix = getWordPrefixBefore(view.state, from);

  const measurer = createTextMeasurer(fontInfo.css, measureMount);
  try {
    const measure = measurer.measure;
    const leadingGap = needsLeadingWordGap(charBefore, wordPrefix, suffix);
    const leadingGapWidth = leadingGap ? measure(' ') : 0;
    const firstLineMax = Math.max(0, metrics.firstLineMax - leadingGapWidth);

    // Ghost + suffix reflow as one inline paragraph — suffix text shifts right/wraps
    // like it would if the ghost were real inserted text.
    const flowLines: AutofillFlowLine[] =
      suffix.length > 0
        ? layoutGhostWithSuffix(
            ghostText,
            suffix,
            firstLineMax,
            metrics.contentWidth,
            measure,
          )
        : layoutGhostLines(
            ghostText,
            firstLineMax,
            metrics.contentWidth,
            measure,
          ).map((ghost) => ({ ghost, suffix: '' }));

    const cursorOverlayY = coords.y + offset.y;
    const { cursorLineIdx, bands } = getParagraphLineBands(
      pagesContainer,
      from,
      cursorOverlayY,
      offset,
      zoom,
      metrics,
    );

    // Paint every wrapped ghost line, including the next visual line.
    const visibleLines = flowLines;
    const remainingParagraphLines = Math.max(1, bands.length - cursorLineIdx);
    const extraLines = Math.max(0, visibleLines.length - remainingParagraphLines);
    const paragraphEl = spanAtCursor?.closest('.layout-paragraph') as HTMLElement | null;
    if (paragraphEl && extraLines > 0) {
      shiftContentAfterParagraph(pagesContainer, paragraphEl, extraLines * lineHeight);
    }

    if (suffix.length > 0 && bands.length > 0) {
      // Mask only the current paragraph's remaining lines. Synthesized bands
      // below the paragraph painted opaque white over the following content.
      const maskCount = Math.max(0, bands.length - cursorLineIdx);
      for (let i = 0; i < maskCount; i++) {
        appendLineBandMask(fragment, bands[cursorLineIdx + i]!);
      }
    }

    for (let i = 0; i < visibleLines.length; i++) {
      const band = bands.length > 0
        ? lineBandAt(bands, cursorLineIdx, i, lineHeight)
        : null;
      const top = band?.top ?? overlayTopForLine(i, cursorOverlayY, getParagraphLineTops(pagesContainer, from, offset, zoom), lineHeight);
      appendAutofillLine(
        fragment,
        visibleLines[i],
        i,
        top,
        coords,
        metrics,
        offset,
        fontInfo.css,
        i === 0 ? leadingGapWidth : 0,
      );
    }
  } finally {
    measurer.destroy();
  }
}

function createTextMeasurer(
  fontCss: string,
  mount: HTMLElement,
): {
  measure: (text: string) => number;
  destroy: () => void;
} {
  const el = document.createElement('span');
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText =
    'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;white-space:pre;' +
    fontCss;
  mount.appendChild(el);
  return {
    measure: (text: string) => {
      el.textContent = text;
      return el.getBoundingClientRect().width;
    },
    destroy: () => {
      el.remove();
    },
  };
}

function appendAutofillLine(
  fragment: DocumentFragment,
  line: AutofillFlowLine,
  lineIndex: number,
  top: number,
  coords: { x: number; y: number; height: number },
  metrics: { firstLineMax: number; contentLeft: number; contentWidth: number },
  offset: { x: number; y: number },
  fontCss: string,
  leadingGapWidth = 0,
): void {
  const left =
    (lineIndex === 0 ? coords.x + leadingGapWidth : metrics.contentLeft) + offset.x;
  const maxW = lineIndex === 0 ? metrics.firstLineMax : metrics.contentWidth;

  const lineEl = document.createElement('div');
  lineEl.className = 'docx-autofill-line';
  lineEl.style.cssText =
    `position:absolute;left:${left}px;top:${top}px;` +
    `max-width:${maxW}px;box-sizing:border-box;` +
    `white-space:normal;overflow:visible;pointer-events:none;z-index:12;` +
    fontCss;

  if (line.ghost) {
    const ghostEl = document.createElement('span');
    ghostEl.className = 'docx-autofill-ghost';
    ghostEl.textContent = line.ghost;
    ghostEl.style.cssText = 'color:#9aa0a6;opacity:0.85;';
    lineEl.appendChild(ghostEl);
  }
  if (line.suffix) {
    const suffixEl = document.createElement('span');
    suffixEl.className = 'docx-autofill-suffix';
    suffixEl.textContent = line.suffix;
    suffixEl.style.cssText = 'color:#000000;';
    lineEl.appendChild(suffixEl);
  }

  fragment.appendChild(lineEl);
}

// ---------------------------------------------------------------------------
// Decoration introspection helpers
//
// PM doesn't export the internal `WidgetType` / `InlineType` / `NodeType`
// classes; we use a small typed escape hatch to read the pre-built widget
// DOM and the inline/node attrs. This is the same pattern PM's own
// `viewDecorations` uses internally and has been stable on `Decoration.type`
// since prosemirror-view 1.0.
// ---------------------------------------------------------------------------

interface CollectedDecoration {
  decoration: Decoration;
  from: number;
  to: number;
}

function collectDecorations(state: EditorState): CollectedDecoration[] {
  const out: CollectedDecoration[] = [];
  for (const plugin of state.plugins) {
    const decorationsFn = plugin.props.decorations;
    if (!decorationsFn) continue;
    const source = decorationsFn.call(plugin, state);
    if (!source) continue;
    // `decorations` returns a `DecorationSource` (could be a `DecorationSet`
    // or a `DecorationGroup` of multiple sets) — `forEachSet` iterates each
    // underlying set so multiple sources aggregate cleanly.
    source.forEachSet((set) => {
      set.find().forEach((decoration) => {
        // Honor opt-out for plugins that already render through their own
        // overlay (e.g. TemplateHighlightOverlay).
        if (decoration.spec?.noOverlay) return;
        out.push({ decoration, from: decoration.from, to: decoration.to });
      });
    });
  }
  return out;
}

type WidgetTypeShape = {
  toDOM: ((view: EditorView, getPos: () => number | undefined) => HTMLElement) | HTMLElement;
};

function getWidgetDOM(d: Decoration, view: EditorView): HTMLElement | null {
  const type = (d as unknown as { type?: WidgetTypeShape }).type;
  if (!type) return null;
  const toDOM = type.toDOM;
  if (typeof toDOM === 'function') return toDOM(view, () => d.from);
  if (toDOM instanceof HTMLElement) return toDOM.cloneNode(true) as HTMLElement;
  return null;
}

function getDecorationAttrs(d: Decoration): Record<string, string> | null {
  const type = (d as unknown as { type?: { attrs?: Record<string, string> } }).type;
  return type?.attrs ?? null;
}

function findSpanAtPos(pagesContainer: HTMLElement, pmPos: number): HTMLElement | null {
  const spans = findBodyPmSpans(pagesContainer);

  for (const spanEl of spans) {
    const pmStart = Number(spanEl.dataset.pmStart);
    const pmEnd = Number(spanEl.dataset.pmEnd);

    if (spanEl.classList.contains('layout-run-tab')) {
      if (pmPos >= pmStart && pmPos < pmEnd) return spanEl;
      continue;
    }

    if (pmPos >= pmStart && pmPos <= pmEnd) return spanEl;
  }

  const emptyRuns = findBodyEmptyRuns(pagesContainer);
  for (const emptyRun of emptyRuns) {
    const paragraph = emptyRun.closest('.layout-paragraph') as HTMLElement | null;
    if (!paragraph) continue;
    const pmStart = Number(paragraph.dataset.pmStart);
    const pmEnd = Number(paragraph.dataset.pmEnd);
    if (pmPos >= pmStart && pmPos <= pmEnd) return emptyRun as HTMLElement;
  }

  return null;
}

function getContentMetrics(
  spanEl: HTMLElement,
  containerRect: DOMRect,
  cursorX: number,
  zoom: number,
): { firstLineMax: number; contentLeft: number; contentWidth: number } {
  const contentEl =
    (spanEl.closest('.layout-page-content') as HTMLElement | null) ??
    (spanEl.closest('.layout-page') as HTMLElement | null);
  if (!contentEl) {
    return {
      firstLineMax: Math.max(80, 468 - cursorX),
      contentLeft: cursorX,
      contentWidth: Math.max(80, 468 - cursorX),
    };
  }

  const contentRect = contentEl.getBoundingClientRect();
  const contentLeft = (contentRect.left - containerRect.left) / zoom;
  const contentRight = (contentRect.right - containerRect.left) / zoom;
  const contentWidth = contentRect.width / zoom;

  return {
    firstLineMax: Math.max(0, contentRight - cursorX - 2),
    contentLeft,
    contentWidth: Math.max(40, contentWidth - 2),
  };
}

function fontStyleFromSpan(
  spanEl: HTMLElement,
  zoom: number,
): { font: string; css: string } {
  const style = getComputedStyle(spanEl);
  const sizePx = parseFloat(style.fontSize) / zoom;
  const font = `${style.fontStyle} ${style.fontWeight} ${sizePx}px ${style.fontFamily}`;
  const css =
    `font-family:${style.fontFamily};` +
    `font-size:${sizePx}px;` +
    `font-weight:${style.fontWeight};` +
    `font-style:${style.fontStyle};`;
  return { font, css };
}

type AutofillFlowLine = {
  ghost: string;
  suffix: string;
};

function getWordPrefixBefore(state: EditorState, from: number): string {
  const $pos = state.doc.resolve(from);
  const textBefore = state.doc.textBetween($pos.start(), from, '');
  const lastSpace = textBefore.lastIndexOf(' ');
  return lastSpace >= 0 ? textBefore.slice(lastSpace + 1) : textBefore;
}

function getParagraphLineTops(
  pagesContainer: HTMLElement,
  from: number,
  offset: { x: number; y: number },
  zoom: number,
): number[] {
  const spanAtCursor = findSpanAtPos(pagesContainer, from);
  const paragraph = spanAtCursor?.closest('.layout-paragraph');
  if (!paragraph) return [];
  const containerRect = pagesContainer.getBoundingClientRect();
  const tops: number[] = [];
  for (const line of paragraph.querySelectorAll('.layout-line')) {
    const rect = line.getBoundingClientRect();
    tops.push((rect.top - containerRect.top) / zoom + offset.y);
  }
  return tops.sort((a, b) => a - b);
}

function overlayTopForLine(
  lineIndex: number,
  cursorOverlayY: number,
  paragraphLineTops: number[],
  lineHeight: number,
): number {
  if (paragraphLineTops.length === 0) {
    return cursorOverlayY + lineIndex * lineHeight;
  }

  let cursorLineIdx = 0;
  for (let i = 1; i < paragraphLineTops.length; i++) {
    if (
      Math.abs(paragraphLineTops[i] - cursorOverlayY) <
      Math.abs(paragraphLineTops[cursorLineIdx] - cursorOverlayY)
    ) {
      cursorLineIdx = i;
    }
  }

  const targetIdx = cursorLineIdx + lineIndex;
  if (targetIdx < paragraphLineTops.length) {
    return paragraphLineTops[targetIdx];
  }

  const linesAfterCursor = paragraphLineTops.length - cursorLineIdx;
  const avgSpacing =
    linesAfterCursor > 1
      ? (paragraphLineTops[paragraphLineTops.length - 1] - paragraphLineTops[cursorLineIdx]) /
        (linesAfterCursor - 1)
      : lineHeight;

  const lastKnown = paragraphLineTops[paragraphLineTops.length - 1];
  return lastKnown + (targetIdx - paragraphLineTops.length + 1) * avgSpacing;
}

const AUTOFILL_SHIFT_ATTR = 'data-autofill-shift-y';

function clearAutofillLayoutShifts(pagesContainer: HTMLElement): void {
  for (const node of pagesContainer.querySelectorAll(`[${AUTOFILL_SHIFT_ATTR}]`)) {
    const el = node as HTMLElement;
    el.style.transform = '';
    el.removeAttribute(AUTOFILL_SHIFT_ATTR);
  }
  for (const node of pagesContainer.querySelectorAll('.layout-page[data-autofill-overflow]')) {
    const page = node as HTMLElement;
    page.style.overflow = page.dataset.autofillOverflow || 'hidden';
    delete page.dataset.autofillOverflow;
  }
}

/** Make room below the current paragraph so wrapped ghost text can occupy the next line. */
function shiftContentAfterParagraph(
  pagesContainer: HTMLElement,
  paragraphEl: HTMLElement,
  extraPx: number,
): void {
  if (extraPx <= 0) return;
  const blockEnd = Number(paragraphEl.dataset.pmEnd);
  if (!Number.isFinite(blockEnd)) return;

  const currentPage = paragraphEl.closest('.layout-page') as HTMLElement | null;
  for (const pageNode of pagesContainer.querySelectorAll('.layout-page')) {
    const page = pageNode as HTMLElement;
    if (currentPage && page !== currentPage) {
      const currentTop = currentPage.getBoundingClientRect().top;
      if (page.getBoundingClientRect().top < currentTop - 1) continue;
    }
    const content = page.querySelector('.layout-page-content');
    if (!content) continue;
    let shifted = false;
    for (const child of content.children) {
      const el = child as HTMLElement;
      const start = Number(el.dataset.pmStart);
      if (!Number.isFinite(start) || start < blockEnd) continue;
      el.style.transform = `translateY(${extraPx}px)`;
      el.setAttribute(AUTOFILL_SHIFT_ATTR, String(extraPx));
      shifted = true;
    }
    if (shifted && page === currentPage) {
      page.dataset.autofillOverflow = page.style.overflow || 'hidden';
      page.style.overflow = 'visible';
    }
  }
}

/** Visual / insert gap before ghost when continuing after a word without typing space. */
function needsLeadingWordGap(
  charBefore: string,
  wordPrefix: string,
  suffix: string,
): boolean {
  if (!charBefore || /\s/.test(charBefore)) return false;
  if (suffix.length > 0 && !/\s/.test(suffix[0]) && wordPrefix.length <= 2) {
    return false;
  }
  return true;
}

/** Lay out ghost suggestion + existing suffix as one flowing paragraph. */
function layoutGhostWithSuffix(
  ghostText: string,
  suffixText: string,
  firstLineMaxWidth: number,
  fullLineWidth: number,
  measure: (text: string) => number,
): AutofillFlowLine[] {
  type Token = { word: string; isGhost: boolean };
  const tokens: Token[] = [];
  for (const word of ghostText.trim().split(/\s+/).filter(Boolean)) {
    tokens.push({ word, isGhost: true });
  }
  for (const word of suffixText.split(/\s+/).filter(Boolean)) {
    tokens.push({ word, isGhost: false });
  }
  if (tokens.length === 0) return [];

  const lines: AutofillFlowLine[] = [];
  let ghost = '';
  let suffix = '';
  let lineWidth = 0;
  let maxWidth = firstLineMaxWidth;

  const flushLine = () => {
    if (ghost || suffix) lines.push({ ghost, suffix });
    ghost = '';
    suffix = '';
    lineWidth = 0;
    maxWidth = fullLineWidth;
  };

  for (const { word, isGhost } of tokens) {
    let chunk: string;
    if (isGhost) {
      chunk = ghost ? ` ${word}` : word;
    } else {
      chunk = suffix ? ` ${word}` : ghost ? ` ${word}` : word;
    }
    let chunkWidth = measure(chunk);
    const atLineStart = !ghost && !suffix;
    const noRoomOnFirstLine =
      atLineStart && lines.length === 0 && maxWidth < fullLineWidth && chunkWidth > maxWidth;
    if (((ghost || suffix) && lineWidth + chunkWidth > maxWidth) || noRoomOnFirstLine) {
      if (noRoomOnFirstLine) {
        lines.push({ ghost: '', suffix: '' });
        maxWidth = fullLineWidth;
      } else {
        flushLine();
      }
      chunk = word;
      chunkWidth = measure(word);
    }
    if (isGhost) ghost += chunk;
    else suffix += chunk;
    lineWidth += chunkWidth;
  }
  flushLine();
  return lines;
}

function layoutGhostLines(
  text: string,
  firstLineMaxWidth: number,
  fullLineWidth: number,
  measure: (text: string) => number,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  let maxWidth = firstLineMaxWidth;

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    const noRoomOnFirstLine =
      !line && lines.length === 0 && maxWidth < fullLineWidth && measure(word) > maxWidth;
    if ((line && measure(candidate) > maxWidth) || noRoomOnFirstLine) {
      lines.push(line);
      line = word;
      maxWidth = fullLineWidth;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

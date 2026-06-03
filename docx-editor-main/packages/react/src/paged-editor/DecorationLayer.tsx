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

  for (const { decoration, from, to } of decorations) {
    if (from === to) {
      // Widget decoration (anchored at one position).
      const dom = getWidgetDOM(decoration, view);
      if (!dom) continue;
      const coords = ctx.getCoordinatesForPosition(from);
      if (!coords) continue;
      const isAutofillGhost =
        dom.classList.contains('docx-autofill-ghost-wrap') ||
        dom.querySelector('.docx-autofill-ghost') != null;
      if (isAutofillGhost) {
        const ghostText =
          dom.querySelector('.docx-autofill-ghost')?.textContent ?? dom.textContent ?? '';
        const spanAtCursor = findSpanAtPos(pagesContainer, from);
        const metrics = spanAtCursor
          ? getContentMetrics(spanAtCursor, pagesContainer.getBoundingClientRect(), coords.x, zoom)
          : {
              firstLineMax: Math.max(80, 468 - coords.x),
              contentLeft: coords.x,
              contentWidth: Math.max(80, 468 - coords.x),
            };
        const font = spanAtCursor
          ? fontFromSpan(spanAtCursor, zoom)
          : `${coords.height}px sans-serif`;
        const lines = layoutGhostLines(
          ghostText,
          metrics.firstLineMax,
          metrics.contentWidth,
          font,
        );
        const lineHeight = coords.height;
        for (let i = 0; i < lines.length; i++) {
          const lineEl = document.createElement('span');
          lineEl.className = 'docx-autofill-ghost';
          lineEl.textContent = lines[i];
          lineEl.setAttribute('aria-hidden', 'true');
          const left =
            (i === 0 ? coords.x : metrics.contentLeft) + offset.x;
          const top = coords.y + offset.y + i * lineHeight;
          const maxW = i === 0 ? metrics.firstLineMax : metrics.contentWidth;
          lineEl.style.cssText =
            `position:absolute;left:${left}px;top:${top}px;` +
            `max-width:${maxW}px;box-sizing:border-box;` +
            `white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;` +
            `color:#9aa0a6;opacity:0.85;pointer-events:none;`;
          fragment.appendChild(lineEl);
        }
        continue;
      }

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
        `width:${rect.width}px;height:${rect.height}px;`;
      el.style.cssText = baseStyle + (attrs.style ?? '');
      fragment.appendChild(el);
    }
  }

  overlay.replaceChildren(fragment);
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
    firstLineMax: Math.max(40, contentRight - cursorX - 2),
    contentLeft,
    contentWidth: Math.max(40, contentWidth - 2),
  };
}

function fontFromSpan(spanEl: HTMLElement, zoom: number): string {
  const style = getComputedStyle(spanEl);
  const sizePx = parseFloat(style.fontSize) / zoom;
  return `${style.fontStyle} ${style.fontWeight} ${sizePx}px ${style.fontFamily}`;
}

function layoutGhostLines(
  text: string,
  firstLineMaxWidth: number,
  fullLineWidth: number,
  font: string,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return [trimmed];

  ctx.font = font;
  const measure = (s: string) => ctx.measureText(s).width;
  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  let maxWidth = firstLineMaxWidth;

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && measure(candidate) > maxWidth) {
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

/**
 * Visual Line Navigation Hook
 *
 * Implements visual-line-aware ArrowUp/ArrowDown navigation with sticky X.
 * Extracted from PagedEditor.tsx for better separation of concerns.
 *
 * This hook provides:
 * - getCaretClientX: Get the screen X of the caret at a PM position
 * - findLineElementAtPosition: Find the .layout-line element for a PM position
 * - findPositionOnLineAtClientX: Find a PM position on a line at a given screen X
 * - handlePMKeyDown: Key handler for ArrowUp/ArrowDown with sticky X
 */

import { useCallback, useRef } from 'react';
import { TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { findBodyPmSpans } from '@eigenpal/docx-core/layout-bridge';
import { findVerticalScrollParent } from './findVerticalScrollParent';

/** Body lines only. Marker rows are not a place the caret can sit. */
const CONTENT_LINE_SELECTOR = '.layout-page-content .layout-line:not(.layout-list-marker-line)';

function linePmRanges(lineEl: HTMLElement): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  lineEl.querySelectorAll<HTMLElement>('[data-pm-start][data-pm-end]').forEach((el) => {
    if (el.classList.contains('layout-empty-run') || el.classList.contains('layout-run-image')) return;
    const start = Number(el.dataset.pmStart);
    const end = Number(el.dataset.pmEnd);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) ranges.push({ start, end });
  });
  return ranges;
}

/**
 * Caret position on a line that has no glyphs.
 * A blank line after a hard break takes the position after that break.
 * A blank paragraph takes the position inside the paragraph.
 */
function caretOnBlankLine(lineEl: HTMLElement): number | null {
  const paragraph = lineEl.closest('.layout-paragraph') as HTMLElement | null;
  if (!paragraph?.dataset.pmStart) return null;
  const pStart = Number(paragraph.dataset.pmStart);
  const pEnd = Number(paragraph.dataset.pmEnd);
  let prev: Element | null = lineEl.previousElementSibling;
  while (prev) {
    if (
      prev.classList.contains('layout-line') &&
      !prev.classList.contains('layout-list-marker-line')
    ) {
      let end: number | null = null;
      prev.querySelectorAll<HTMLElement>('[data-pm-end]').forEach((node) => {
        const n = Number(node.dataset.pmEnd);
        if (Number.isFinite(n)) end = end === null ? n : Math.max(end, n);
      });
      if (end !== null && end > pStart && (!Number.isFinite(pEnd) || end < pEnd)) return end;
      break;
    }
    prev = prev.previousElementSibling;
  }
  if (Number.isFinite(pEnd) && pEnd > pStart + 1) return pStart + 1;
  return Number.isFinite(pStart) ? pStart + 1 : null;
}

/**
 * Which visual line a caret position belongs to.
 * Ranges are half-open, so the position after a line break is the next line
 * and one ArrowUp/ArrowDown crosses that break.
 */
function indexOfLineAtPos(lines: HTMLElement[], pos: number): number {
  let endedAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const ranges = linePmRanges(lines[i]);
    if (ranges.length === 0) {
      if (caretOnBlankLine(lines[i]) === pos) return i;
      continue;
    }
    for (const range of ranges) {
      if (pos >= range.start && pos < range.end) return i;
      if (pos === range.end) endedAt = i;
    }
  }
  return endedAt;
}

export interface VisualLineNavigationOptions {
  pagesContainerRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Scroll the nearest scrollable ancestor so that the target element is visible.
 * Uses manual scroll math because `scrollIntoView` misbehaves when the
 * content is inside a CSS `transform: scale()` viewport.
 */
function scrollIntoViewIfNeeded(el: HTMLElement): void {
  const container = findVerticalScrollParent(el);
  if (!container) return;
  const elRect = el.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  const margin = 40; // extra breathing room in px
  if (elRect.bottom > containerRect.bottom - margin) {
    container.scrollTop += elRect.bottom - containerRect.bottom + margin;
  } else if (elRect.top < containerRect.top + margin) {
    container.scrollTop -= containerRect.top - elRect.top + margin;
  }
}

export function useVisualLineNavigation({ pagesContainerRef }: VisualLineNavigationOptions) {
  const stickyXRef = useRef<number | null>(null);
  const lastVisualLineIndexRef = useRef<number>(-1);

  /**
   * Get the client X coordinate of the caret at a PM position.
   */
  const getCaretClientX = useCallback(
    (pmPos: number): number | null => {
      if (!pagesContainerRef.current) return null;

      const spans = findBodyPmSpans(pagesContainerRef.current);
      let endX: number | null = null;
      for (const spanEl of spans) {
        const pmStart = Number(spanEl.dataset.pmStart);
        const pmEnd = Number(spanEl.dataset.pmEnd);

        if (spanEl.classList.contains('layout-run-tab')) {
          if (pmPos >= pmStart && pmPos < pmEnd) {
            return spanEl.getBoundingClientRect().left;
          }
          if (pmPos === pmEnd) endX = spanEl.getBoundingClientRect().right;
          continue;
        }

        const textNode =
          spanEl.firstChild?.nodeType === Node.TEXT_NODE
            ? (spanEl.firstChild as Text)
            : spanEl.firstChild?.nodeType === Node.ELEMENT_NODE &&
                (spanEl.firstChild as HTMLElement).tagName === 'A' &&
                spanEl.firstChild.firstChild?.nodeType === Node.TEXT_NODE
              ? (spanEl.firstChild.firstChild as Text)
              : null;
        if (!textNode) continue;
        const ownerDoc = spanEl.ownerDocument;
        if (!ownerDoc || textNode.length === 0) continue;

        if (pmPos >= pmStart && pmPos < pmEnd) {
          const charIndex = Math.min(pmPos - pmStart, textNode.length);
          const range = ownerDoc.createRange();
          range.setStart(textNode, charIndex);
          range.setEnd(textNode, charIndex);
          const rect = range.getBoundingClientRect();
          if (rect.width > 0 || rect.left > 0) return rect.left;
        }

        if (pmPos === pmEnd) {
          // A collapsed range at the end of the text is often a 0×0 box at
          // the origin. Measure the last glyph instead of sticking the
          // column to the left edge of the page.
          const range = ownerDoc.createRange();
          range.setStart(textNode, textNode.length - 1);
          range.setEnd(textNode, textNode.length);
          const rect = range.getBoundingClientRect();
          if (rect.width > 0) endX = rect.right;
        }
      }
      if (endX !== null) return endX;

      // Check empty paragraphs
      const emptyRuns = pagesContainerRef.current.querySelectorAll('.layout-empty-run');
      for (const emptyRun of Array.from(emptyRuns)) {
        const paragraph = emptyRun.closest('.layout-paragraph') as HTMLElement;
        if (!paragraph) continue;
        const pmStart = Number(paragraph.dataset.pmStart);
        const pmEnd = Number(paragraph.dataset.pmEnd);
        if (pmPos >= pmStart && pmPos <= pmEnd) {
          return emptyRun.getBoundingClientRect().left;
        }
      }

      return null;
    },
    [pagesContainerRef]
  );

  /**
   * Find the visual line element (.layout-line) containing a PM position.
   */
  const findLineElementAtPosition = useCallback(
    (pmPos: number): HTMLElement | null => {
      if (!pagesContainerRef.current) return null;

      const allLines = Array.from(
        pagesContainerRef.current.querySelectorAll<HTMLElement>(CONTENT_LINE_SELECTOR)
      );
      const index = indexOfLineAtPos(allLines, pmPos);
      return index >= 0 ? allLines[index] : null;
    },
    [pagesContainerRef]
  );

  /**
   * Find the PM position on a visual line closest to a client X coordinate.
   */
  const findPositionOnLineAtClientX = useCallback(
    (lineEl: HTMLElement, clientX: number): number | null => {
      const spans = lineEl.querySelectorAll('span[data-pm-start][data-pm-end]');

      if (spans.length === 0) {
        return caretOnBlankLine(lineEl);
      }

      // Check each span for the target X
      for (const span of Array.from(spans)) {
        const spanEl = span as HTMLElement;
        const rect = spanEl.getBoundingClientRect();
        const pmStart = Number(spanEl.dataset.pmStart);
        const pmEnd = Number(spanEl.dataset.pmEnd);

        if (spanEl.classList.contains('layout-run-tab')) {
          if (clientX >= rect.left && clientX <= rect.right) {
            const mid = (rect.left + rect.right) / 2;
            return clientX < mid ? pmStart : pmEnd;
          }
          continue;
        }

        if (clientX >= rect.left && clientX <= rect.right) {
          const textNode = spanEl.firstChild;
          if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return pmStart;

          const text = textNode as Text;
          const ownerDoc = spanEl.ownerDocument;
          if (!ownerDoc) return pmStart;

          // The blank area after the last glyph is the end of the line. A
          // collapsed range there is often a 0×0 box, so don't search for it.
          if (text.length > 0) {
            const last = ownerDoc.createRange();
            last.setStart(text, text.length - 1);
            last.setEnd(text, text.length);
            const lastRect = last.getBoundingClientRect();
            if (lastRect.width > 0 && clientX >= lastRect.right - 0.5) return pmEnd;
          }

          // Binary search for the character at clientX
          let lo = 0;
          let hi = text.length;
          while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            const r = ownerDoc.createRange();
            r.setStart(text, mid);
            r.setEnd(text, mid);
            if (clientX < r.getBoundingClientRect().left) {
              hi = mid;
            } else {
              lo = mid + 1;
            }
          }

          // Refine: check closer boundary
          if (lo > 0 && lo <= text.length) {
            const r = ownerDoc.createRange();
            r.setStart(text, lo - 1);
            r.setEnd(text, lo - 1);
            const leftX = r.getBoundingClientRect().left;
            r.setStart(text, Math.min(lo, text.length));
            r.setEnd(text, Math.min(lo, text.length));
            const rightX = r.getBoundingClientRect().left;
            if (Math.abs(clientX - leftX) < Math.abs(clientX - rightX)) {
              return pmStart + (lo - 1);
            }
          }
          return pmStart + Math.min(lo, pmEnd - pmStart);
        }
      }

      // clientX not within any span - find closest span
      let closestSpan: HTMLElement | null = null;
      let closestDist = Infinity;
      for (const span of Array.from(spans)) {
        const spanEl = span as HTMLElement;
        const rect = spanEl.getBoundingClientRect();
        const dist = clientX < rect.left ? rect.left - clientX : clientX - rect.right;
        if (dist < closestDist) {
          closestDist = dist;
          closestSpan = spanEl;
        }
      }

      if (!closestSpan) return null;
      const rect = closestSpan.getBoundingClientRect();
      return clientX < rect.left
        ? Number(closestSpan.dataset.pmStart)
        : Number(closestSpan.dataset.pmEnd);
    },
    []
  );

  /**
   * Handle key events on the ProseMirror EditorView BEFORE PM processes them.
   * Implements visual-line-aware ArrowUp/ArrowDown with sticky X.
   */
  const handlePMKeyDown = useCallback(
    (view: EditorView, event: KeyboardEvent): boolean => {
      // Clear sticky state on non-vertical navigation
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
        if (
          ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) ||
          (event.key.length === 1 && !event.ctrlKey && !event.metaKey)
        ) {
          stickyXRef.current = null;
          lastVisualLineIndexRef.current = -1;
        }
        return false; // Let PM handle
      }

      // Don't intercept Ctrl/Meta + arrow (move to doc start/end)
      if (event.ctrlKey || event.metaKey) {
        stickyXRef.current = null;
        lastVisualLineIndexRef.current = -1;
        return false;
      }

      if (!pagesContainerRef.current) return false;

      const allLines = Array.from(
        pagesContainerRef.current.querySelectorAll<HTMLElement>(CONTENT_LINE_SELECTOR)
      );
      if (allLines.length === 0) return false;

      // Move the head. `from` is the top of the selection, so using it made
      // Shift+Down jump back to the start and sweep the whole document.
      const { head, anchor } = view.state.selection;
      const headLine = indexOfLineAtPos(allLines, head);

      // A stored line index from an earlier arrow press is only valid while
      // the caret is still on that line. A click somewhere else must not
      // keep walking from the old line.
      const continuing =
        headLine >= 0 && lastVisualLineIndexRef.current === headLine && stickyXRef.current !== null;
      if (!continuing) {
        const clientX = getCaretClientX(head);
        if (clientX === null || headLine < 0) {
          stickyXRef.current = null;
          lastVisualLineIndexRef.current = -1;
          return false;
        }
        stickyXRef.current = clientX;
        lastVisualLineIndexRef.current = headLine;
      }

      const currentIndex = lastVisualLineIndexRef.current;
      const direction = event.key === 'ArrowUp' ? -1 : 1;
      const stickyX = stickyXRef.current;
      if (stickyX === null) return false;

      // Skip a line when landing on it would not move the caret. A break
      // that shares its position with the line above used to eat a keypress.
      let landedPos: number | null = null;
      let landedIndex = -1;
      for (let target = currentIndex + direction; target >= 0 && target < allLines.length; target += direction) {
        const pos = findPositionOnLineAtClientX(allLines[target], stickyX);
        if (pos === null || pos === head) continue;
        const resolved = indexOfLineAtPos(allLines, pos);
        if (resolved < 0 || resolved === currentIndex) continue;
        landedPos = pos;
        landedIndex = resolved;
        break;
      }
      if (landedPos === null) {
        // Already on the first or last line. Swallow the key so the default
        // keymap doesn't take an extra jump and sweep the selection.
        return true;
      }

      lastVisualLineIndexRef.current = landedIndex;

      const { state, dispatch } = view;
      const clampedPos = Math.max(1, Math.min(landedPos, state.doc.content.size - 1));

      try {
        const sel = event.shiftKey
          ? TextSelection.create(state.doc, anchor, clampedPos)
          : TextSelection.create(state.doc, clampedPos);
        dispatch(state.tr.setSelection(sel));
      } catch {
        const $newPos = state.doc.resolve(clampedPos);
        const sel = event.shiftKey
          ? TextSelection.between(state.doc.resolve(anchor), $newPos, direction)
          : TextSelection.near($newPos, direction);
        dispatch(state.tr.setSelection(sel));
      }

      // Scroll the target line into view so the cursor stays visible across pages
      scrollIntoViewIfNeeded(allLines[landedIndex]);

      return true;
    },
    [pagesContainerRef, getCaretClientX, findPositionOnLineAtClientX]
  );

  return {
    stickyXRef,
    lastVisualLineIndexRef,
    getCaretClientX,
    findLineElementAtPosition,
    findPositionOnLineAtClientX,
    handlePMKeyDown,
  };
}

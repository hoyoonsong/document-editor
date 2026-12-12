/**
 * DOM-based Click-to-Position Mapping
 *
 * Uses the browser's actual rendered DOM to find ProseMirror positions.
 * This is more accurate than geometry-based calculation because it uses
 * the browser's own text rendering with document.elementsFromPoint().
 *
 * DOM elements are tagged with data-pm-start and data-pm-end attributes,
 * enabling binary search to find exact character positions.
 */

/**
 * Find ProseMirror position from a click using DOM-based detection.
 *
 * @param container - The pages container element
 * @param clientX - Client X coordinate from mouse event
 * @param clientY - Client Y coordinate from mouse event
 * @param zoom - Current zoom level (default 1)
 * @returns ProseMirror position, or null if not found
 */
export function clickToPositionDom(
  container: HTMLElement,
  clientX: number,
  clientY: number,
  zoom: number = 1
): number | null {
  // Get all elements at the click point
  const elements = document.elementsFromPoint(clientX, clientY);

  // Find the page element
  const pageEl = elements.find((el) => el.classList.contains('layout-page')) as HTMLElement | null;
  if (!pageEl) return null;

  // Find span with PM position data
  const spanEl = elements.find(
    (el) =>
      el.tagName === 'SPAN' &&
      (el as HTMLElement).dataset.pmStart !== undefined &&
      (el as HTMLElement).dataset.pmEnd !== undefined
  ) as HTMLElement | null;

  // Empty runs are a single nbsp with no PM range. A click on one belongs to
  // the line (the blank line itself), not the boundary before the paragraph.
  if (spanEl && !spanEl.classList.contains('layout-empty-run')) {
    return findPositionInSpan(spanEl, clientX, clientY);
  }

  // Clicks in the line box — the leading above/below the glyphs, the blank
  // area after the last character, or an empty line — never hit a text span.
  // Resolve them against that line so the caret lands in the line break the
  // way it does in a contenteditable field.
  const hitLine = elements.find(
    (el) =>
      el.classList.contains('layout-line') && !el.classList.contains('layout-list-marker-line')
  ) as HTMLElement | null;
  if (hitLine) {
    const onLine = positionOnLine(hitLine, clientX);
    if (onLine !== null) return onLine;
  }

  // Check for empty paragraphs (including inside table cells)
  const emptyRun = elements.find((el) =>
    el.classList.contains('layout-empty-run')
  ) as HTMLElement | null;
  if (emptyRun) {
    const line = emptyRun.closest('.layout-line') as HTMLElement | null;
    if (line) {
      const onLine = positionOnLine(line, clientX);
      if (onLine !== null) return onLine;
    }
  }

  // Check for paragraph elements directly (handles clicks in whitespace
  // to the right of text, or table cells where the narrow empty-run span
  // isn't hit but the parent paragraph div is)
  const paragraphEl = elements.find(
    (el) =>
      el.classList.contains('layout-paragraph') && (el as HTMLElement).dataset.pmStart !== undefined
  ) as HTMLElement | null;
  if (paragraphEl && paragraphEl.dataset.pmStart) {
    // Try to find the nearest span within this paragraph so clicks to the
    // right of text land at the end of the line, not the paragraph start.
    const nearestPos = findNearestSpanInElement(paragraphEl, clientX, clientY);
    if (nearestPos !== null) {
      return nearestPos;
    }
    return cursorInsideParagraph(paragraphEl);
  }

  // Check if click is within a table cell. When clicking in empty space below
  // text in a cell, restrict the search to spans within that cell to avoid
  // the cursor jumping to a different cell (fixes #54).
  const cellEl = elements.find((el) =>
    el.classList.contains('layout-table-cell')
  ) as HTMLElement | null;
  if (cellEl) {
    return findNearestSpanInElement(cellEl, clientX, clientY);
  }

  // Fallback: Find nearest text span on the page
  return findNearestSpan(container, pageEl, clientX, clientY, zoom);
}

/**
 * Find exact position within a text span using binary search on character boundaries.
 */
function findPositionInSpan(spanEl: HTMLElement, clientX: number, _clientY: number): number | null {
  const pmStart = Number(spanEl.dataset.pmStart);
  const pmEnd = Number(spanEl.dataset.pmEnd);

  // Special handling for tab spans - they have a visual width but only contain NBSP
  // Clicking anywhere on a tab should position cursor at start or end based on click position
  if (spanEl.classList.contains('layout-run-tab')) {
    const rect = spanEl.getBoundingClientRect();
    const midpoint = (rect.left + rect.right) / 2;
    // Click in left half -> start of tab, right half -> end of tab
    return clientX < midpoint ? pmStart : pmEnd;
  }

  const textNode = spanEl.firstChild;
  if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
    // No text content - return start position
    return pmStart;
  }

  const text = textNode as Text;
  const textLength = text.length;

  if (textLength === 0) {
    return pmStart;
  }

  const ownerDoc = spanEl.ownerDocument;
  if (!ownerDoc) return pmStart;

  // A collapsed range at the end of the text often reports a 0×0 box, so the
  // search below snaps to the character before the line break. The blank area
  // after the last glyph is the end of the line.
  const lastGlyph = ownerDoc.createRange();
  lastGlyph.setStart(text, textLength - 1);
  lastGlyph.setEnd(text, textLength);
  const lastGlyphRect = lastGlyph.getBoundingClientRect();
  if (lastGlyphRect.width > 0 && clientX >= lastGlyphRect.right - 0.5) {
    return pmEnd;
  }

  // Binary search for the character boundary
  let left = 0;
  let right = textLength;

  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    const range = ownerDoc.createRange();
    range.setStart(text, mid);
    range.setEnd(text, mid);

    const rect = range.getBoundingClientRect();
    const charX = rect.left;

    if (clientX < charX) {
      right = mid;
    } else {
      left = mid + 1;
    }
  }

  // Refine: check if we're closer to left-1 or left
  if (left > 0 && left <= textLength) {
    const range = ownerDoc.createRange();

    // Get position of character at left-1
    range.setStart(text, left - 1);
    range.setEnd(text, left - 1);
    const leftRect = range.getBoundingClientRect();

    // Get position of character at left
    range.setStart(text, Math.min(left, textLength));
    range.setEnd(text, Math.min(left, textLength));
    const rightRect = range.getBoundingClientRect();

    // Use the closer boundary
    const distLeft = Math.abs(clientX - leftRect.left);
    const distRight = Math.abs(clientX - rightRect.left);

    if (distLeft < distRight) {
      return pmStart + (left - 1);
    }
  }

  return pmStart + Math.min(left, pmEnd - pmStart);
}

/** Body lines that hold text. List-marker rows are not a caret target. */
function contentLines(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.layout-line')).filter(
    (el) => !el.classList.contains('layout-list-marker-line')
  );
}

/** Line whose box contains the point, otherwise the line closest in Y. */
function lineAtPoint(lines: HTMLElement[], clientX: number, clientY: number): HTMLElement | null {
  let closest: HTMLElement | null = null;
  let closestDist = Infinity;
  for (const lineEl of lines) {
    const rect = lineEl.getBoundingClientRect();
    if (rect.height <= 0) continue;
    if (
      clientY >= rect.top &&
      clientY <= rect.bottom &&
      clientX >= rect.left &&
      clientX <= rect.right
    ) {
      return lineEl;
    }
    const distance = Math.abs(clientY - (rect.top + rect.bottom) / 2);
    if (distance < closestDist) {
      closestDist = distance;
      closest = lineEl;
    }
  }
  return closest;
}

function maxPmEnd(el: HTMLElement): number | null {
  let end: number | null = null;
  el.querySelectorAll<HTMLElement>('[data-pm-end]').forEach((node) => {
    const n = Number(node.dataset.pmEnd);
    if (Number.isFinite(n)) end = end === null ? n : Math.max(end, n);
  });
  return end;
}

/** Cursor position inside a paragraph, not on the boundary before it. */
function cursorInsideParagraph(paragraph: HTMLElement): number {
  const start = Number(paragraph.dataset.pmStart);
  const end = Number(paragraph.dataset.pmEnd);
  if (Number.isFinite(end) && end > start + 1) return start + 1;
  return start;
}

/**
 * PM position of the caret on a blank line.
 * A line after a hard break takes the position after that break. A blank
 * paragraph takes the position inside the paragraph.
 */
function emptyLineCaret(lineEl: HTMLElement): number | null {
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
      const end = maxPmEnd(prev as HTMLElement);
      if (end !== null) {
        if (Number.isFinite(pEnd) && end >= pEnd) return Math.max(pStart + 1, pEnd - 1);
        return end;
      }
    }
    prev = prev.previousElementSibling;
  }
  return cursorInsideParagraph(paragraph);
}

function glyphSpans(lineEl: HTMLElement): HTMLElement[] {
  return Array.from(lineEl.querySelectorAll<HTMLElement>('span[data-pm-start][data-pm-end]')).filter(
    (el) => !el.classList.contains('layout-empty-run') && !el.classList.contains('layout-run-image')
  );
}

/** Map a click on a line box to a PM position, including the blank area past the text. */
function positionOnLine(lineEl: HTMLElement, clientX: number): number | null {
  const spans = glyphSpans(lineEl);
  if (spans.length === 0) return emptyLineCaret(lineEl);

  let closest: HTMLElement | null = null;
  let closestDist = Infinity;
  for (const spanEl of spans) {
    const rect = spanEl.getBoundingClientRect();
    if (clientX >= rect.left && clientX <= rect.right) {
      return findPositionInSpan(spanEl, clientX, 0);
    }
    const distance = clientX < rect.left ? rect.left - clientX : clientX - rect.right;
    if (distance < closestDist) {
      closestDist = distance;
      closest = spanEl;
    }
  }
  if (!closest) return emptyLineCaret(lineEl);
  const rect = closest.getBoundingClientRect();
  if (clientX < rect.left) return Number(closest.dataset.pmStart);
  return Number(closest.dataset.pmEnd);
}

function spanTextNode(spanEl: HTMLElement): Text | null {
  const first = spanEl.firstChild;
  if (first?.nodeType === Node.TEXT_NODE) return first as Text;
  if (
    first?.nodeType === Node.ELEMENT_NODE &&
    (first as HTMLElement).tagName === 'A' &&
    first.firstChild?.nodeType === Node.TEXT_NODE
  ) {
    return first.firstChild as Text;
  }
  return null;
}

/**
 * Find the nearest text span within a specific element (e.g. a table cell).
 * Used when a click lands in empty space within a cell to keep the cursor
 * inside that cell rather than jumping to a different one.
 */
function findNearestSpanInElement(
  element: HTMLElement,
  clientX: number,
  clientY: number
): number | null {
  const line = lineAtPoint(contentLines(element), clientX, clientY);
  if (line) {
    const onLine = positionOnLine(line, clientX);
    if (onLine !== null) return onLine;
  }

  // No lines - try paragraph directly
  const paragraph = element.querySelector(
    '.layout-paragraph[data-pm-start]'
  ) as HTMLElement | null;
  if (paragraph?.dataset.pmStart) {
    return cursorInsideParagraph(paragraph);
  }
  // Last resort: use the cell's own PM position
  if (element.dataset.pmStart) {
    return Number(element.dataset.pmStart);
  }
  return null;
}

/**
 * Find the nearest text span when click is not directly on text.
 * This handles clicks in margins, between lines, etc.
 */
function findNearestSpan(
  _container: HTMLElement,
  pageEl: HTMLElement,
  clientX: number,
  clientY: number,
  _zoom: number
): number | null {
  const line = lineAtPoint(contentLines(pageEl), clientX, clientY);
  if (line) {
    const onLine = positionOnLine(line, clientX);
    if (onLine !== null) return onLine;
  }

  const paragraphs = pageEl.querySelectorAll('.layout-paragraph');
  if (paragraphs.length > 0) {
    const firstP = paragraphs[0] as HTMLElement;
    return cursorInsideParagraph(firstP);
  }
  return null;
}

/**
 * Get selection rectangles for a PM range using DOM-based detection.
 *
 * @param container - The pages container element
 * @param from - Start PM position
 * @param to - End PM position
 * @param overlayRect - Bounding rect of the selection overlay
 * @returns Array of selection rectangles in overlay coordinates
 */
export interface DomSelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
  pageIndex: number;
}

export function getSelectionRectsFromDom(
  container: HTMLElement,
  from: number,
  to: number,
  overlayRect: DOMRect,
  zoom: number = 1
): DomSelectionRect[] {
  if (from === to) return [];
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const scale = zoom > 0 ? zoom : 1;
  const rects: DomSelectionRect[] = [];

  // Body only. Header/footer runs share PM positions with the body and would
  // paint a second highlight. See findBodyPmSpans.
  const lines = container.querySelectorAll<HTMLElement>(
    '.layout-page-content .layout-line:not(.layout-list-marker-line)'
  );

  for (const lineEl of Array.from(lines)) {
    const lineRect = lineEl.getBoundingClientRect();
    if (lineRect.width <= 0 || lineRect.height <= 0) continue;

    const contentEl = lineEl.querySelector('.layout-line-content') as HTMLElement | null;
    const contentRect = contentEl?.getBoundingClientRect() ?? lineRect;
    const pageEl = lineEl.closest('.layout-page') as HTMLElement | null;
    const pageIndex = pageEl ? Number(pageEl.dataset.pageNumber || 1) - 1 : 0;

    const push = (left: number, top: number, width: number, height: number) => {
      if (width < 0.5 || height < 0.5) return;
      rects.push({
        x: (left - overlayRect.left) / scale,
        y: (top - overlayRect.top) / scale,
        width: width / scale,
        height: height / scale,
        pageIndex,
      });
    };

    const spans = glyphSpans(lineEl);
    if (spans.length === 0) {
      // Nothing on this line. A single space is enough to show the break is
      // selected — the rest of the line stays empty, same as Google Docs.
      const caret = emptyLineCaret(lineEl);
      if (caret === null || caret < lo || caret > hi) continue;
      const empty = lineEl.querySelector('.layout-empty-run') as HTMLElement | null;
      const emptyRect = empty?.getBoundingClientRect();
      const space =
        emptyRect && emptyRect.width >= 1 && emptyRect.width <= lineRect.height
          ? emptyRect.width
          : Math.max(4, lineRect.height * 0.28);
      const left = emptyRect && emptyRect.width >= 1 ? emptyRect.left : contentRect.left;
      push(left, lineRect.top, Math.min(space, contentRect.width), lineRect.height);
      continue;
    }

    let glyphEnd = -Infinity;
    let textRight = -Infinity;
    for (const spanEl of spans) {
      const pmEnd = Number(spanEl.dataset.pmEnd);
      if (Number.isFinite(pmEnd)) glyphEnd = Math.max(glyphEnd, pmEnd);
      const spanRight = spanEl.getBoundingClientRect().right;
      if (spanRight > textRight) textRight = spanRight;

      const pmStart = Number(spanEl.dataset.pmStart);
      if (pmEnd <= lo || pmStart >= hi) continue;

      if (spanEl.classList.contains('layout-run-tab')) {
        const spanRect = spanEl.getBoundingClientRect();
        push(spanRect.left, lineRect.top, spanRect.width, lineRect.height);
        continue;
      }

      const textNode = spanTextNode(spanEl);
      if (!textNode) continue;
      const ownerDoc = spanEl.ownerDocument;
      if (!ownerDoc) continue;

      const startChar = Math.max(0, lo - pmStart);
      const endChar = Math.min(textNode.length, hi - pmStart);
      if (startChar >= endChar) continue;

      const range = ownerDoc.createRange();
      range.setStart(textNode, startChar);
      range.setEnd(textNode, endChar);
      for (const clientRect of Array.from(range.getClientRects())) {
        // Full line box vertically, so the leading between lines is part of
        // the selection, but only as wide as the glyphs on this line.
        push(clientRect.left, lineRect.top, clientRect.width, lineRect.height);
      }
    }

    // The selection continues past this line. Paint the break itself as one
    // space after the text, not a bar out to the margin.
    if (lo <= glyphEnd && hi > glyphEnd && textRight < contentRect.right) {
      const space = Math.max(4, Math.min(lineRect.height * 0.28, contentRect.right - textRight));
      push(textRight, lineRect.top, space, lineRect.height);
    }
  }

  return rects;
}

/**
 * Get caret position from DOM for a PM position.
 *
 * @param container - The pages container element
 * @param pmPos - ProseMirror position
 * @param overlayRect - Bounding rect of the selection overlay
 * @returns Caret position in overlay coordinates, or null
 */
export interface DomCaretPosition {
  x: number;
  y: number;
  height: number;
  pageIndex: number;
}

export function getCaretPositionFromDom(
  container: HTMLElement,
  pmPos: number,
  overlayRect: DOMRect
): DomCaretPosition | null {
  // Find span containing this position
  const spans = container.querySelectorAll('span[data-pm-start][data-pm-end]');

  for (const span of Array.from(spans)) {
    const spanEl = span as HTMLElement;
    const pmStart = Number(spanEl.dataset.pmStart);
    const pmEnd = Number(spanEl.dataset.pmEnd);

    // Special handling for tab spans - use exclusive end to avoid boundary conflicts
    // Tab at [5,6) means position 6 belongs to the next run, not the tab
    if (spanEl.classList.contains('layout-run-tab')) {
      if (pmPos >= pmStart && pmPos < pmEnd) {
        const spanRect = spanEl.getBoundingClientRect();
        const pageEl = spanEl.closest('.layout-page') as HTMLElement | null;
        const pageIndex = pageEl ? Number(pageEl.dataset.pageNumber || 1) - 1 : 0;
        const lineEl = spanEl.closest('.layout-line');
        const lineHeight = lineEl ? (lineEl as HTMLElement).offsetHeight : 16;

        // Position caret at start of tab (only position within tab)
        return {
          x: spanRect.left - overlayRect.left,
          y: spanRect.top - overlayRect.top,
          height: lineHeight,
          pageIndex,
        };
      }
      continue; // Skip to next span
    }

    // For text runs, use inclusive range
    if (pmPos >= pmStart && pmPos <= pmEnd) {
      const textNode = spanEl.firstChild;
      if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
        // No text - use span bounds
        const spanRect = spanEl.getBoundingClientRect();
        const pageEl = spanEl.closest('.layout-page') as HTMLElement | null;
        const pageIndex = pageEl ? Number(pageEl.dataset.pageNumber || 1) - 1 : 0;
        const lineEl = spanEl.closest('.layout-line');
        const lineHeight = lineEl ? (lineEl as HTMLElement).offsetHeight : 16;

        return {
          x: spanRect.left - overlayRect.left,
          y: spanRect.top - overlayRect.top,
          height: lineHeight,
          pageIndex,
        };
      }

      const text = textNode as Text;
      const charIndex = Math.min(pmPos - pmStart, text.length);

      const ownerDoc = spanEl.ownerDocument;
      if (!ownerDoc) continue;

      const range = ownerDoc.createRange();
      range.setStart(text, charIndex);
      range.setEnd(text, charIndex);

      const rangeRect = range.getBoundingClientRect();
      const pageEl = spanEl.closest('.layout-page') as HTMLElement | null;
      const pageIndex = pageEl ? Number(pageEl.dataset.pageNumber || 1) - 1 : 0;
      const lineEl = spanEl.closest('.layout-line');
      const lineHeight = lineEl ? (lineEl as HTMLElement).offsetHeight : 16;

      return {
        x: rangeRect.left - overlayRect.left,
        y: rangeRect.top - overlayRect.top,
        height: lineHeight,
        pageIndex,
      };
    }
  }

  // Check empty paragraphs
  const paragraphs = container.querySelectorAll('.layout-paragraph');
  for (const p of Array.from(paragraphs)) {
    const pEl = p as HTMLElement;
    const pStart = Number(pEl.dataset.pmStart);
    const pEnd = Number(pEl.dataset.pmEnd);

    if (pmPos >= pStart && pmPos <= pEnd) {
      const emptyRun = pEl.querySelector('.layout-empty-run');
      const targetEl = emptyRun || pEl;
      const rect = targetEl.getBoundingClientRect();

      const pageEl = pEl.closest('.layout-page') as HTMLElement | null;
      const pageIndex = pageEl ? Number(pageEl.dataset.pageNumber || 1) - 1 : 0;
      const lineEl = targetEl.closest('.layout-line') || targetEl;
      const lineHeight = (lineEl as HTMLElement).offsetHeight || 16;

      return {
        x: rect.left - overlayRect.left,
        y: rect.top - overlayRect.top,
        height: lineHeight,
        pageIndex,
      };
    }
  }

  return null;
}

import type { RenderedDomContext } from '../../plugin-api/types';
import type { ReactSidebarItem } from '../../plugin-api/types';
import { MIN_CARD_GAP } from './constants';

export interface ResolvedPosition {
  item: ReactSidebarItem;
  y: number;
  /** True when Y came from layout/DOM anchor (not the unanchored stack). */
  anchored: boolean;
}

export interface ResolveItemPositionsOptions {
  /**
   * When false, comment cards with an `anchorKey` stay unresolved until a real
   * layout/DOM anchor exists — avoids the top-of-sidebar flash on first load.
   * After layout settles, pass true so orphan threads still appear.
   */
  allowUnanchoredFallback?: boolean;
}

function commentIdFromAnchorKey(anchorKey: string | undefined): string | null {
  if (!anchorKey) return null;
  const m = /^comment-(\d+)$/.exec(anchorKey);
  return m?.[1] ?? null;
}

/** Build commentId → unscaled pages-local Y for every painted highlight. */
function commentHighlightYs(
  renderedDomContext: RenderedDomContext
): Map<string, number> {
  const out = new Map<string, number>();
  const nodes = renderedDomContext.pagesContainer.querySelectorAll<HTMLElement>(
    '[data-comment-id]'
  );
  if (nodes.length === 0) return out;
  const containerRect = renderedDomContext.pagesContainer.getBoundingClientRect();
  const z = renderedDomContext.zoom || 1;
  for (const el of nodes) {
    const id = el.dataset.commentId;
    if (!id || out.has(id)) continue;
    const elRect = el.getBoundingClientRect();
    out.set(id, (elRect.top - containerRect.top) / z);
  }
  return out;
}

/**
 * Resolve Y positions for sidebar items, then run collision avoidance.
 *
 * Position sources (in priority order):
 * 1. fixedY / anchorKey → anchorPositions Map (layout-engine-computed)
 * 2. painted `[data-comment-id]` highlight DOM (when layout map misses)
 * 3. anchorPos → renderedDomContext.getRectsForRange (DOM-based; skip invalid 0/-1)
 * 4. lastKnown cache — only values previously stored as anchored
 */
export function resolveItemPositions(
  items: ReactSidebarItem[],
  anchorPositions: Map<string, number>,
  renderedDomContext: RenderedDomContext | null,
  zoom: number,
  cardHeights: Map<string, number>,
  lastKnown: Map<string, number>,
  options?: ResolveItemPositionsOptions,
  /** Ids whose lastKnown entry came from a real anchor (not the orphan stack). */
  lastKnownAnchored?: Set<string>
): ResolvedPosition[] {
  if (items.length === 0) return [];

  const allowUnanchoredFallback = options?.allowUnanchoredFallback === true;
  const anchoredCache = lastKnownAnchored ?? new Set<string>();
  const containerOffset = renderedDomContext?.getContainerOffset();
  const highlightYs = renderedDomContext
    ? commentHighlightYs(renderedDomContext)
    : null;
  const positioned: { item: ReactSidebarItem; targetY: number; anchored: boolean }[] = [];

  for (const item of items) {
    let y: number | undefined;
    let anchored = false;
    const commentId = commentIdFromAnchorKey(item.anchorKey);

    // Source 0: explicit fixed Y (pre-computed, already in scroll-container coords)
    if (item.fixedY != null) {
      y = item.fixedY * zoom;
      anchored = true;
    }

    // Source 1: pre-computed anchor positions (layout engine)
    if (y == null && item.anchorKey) {
      const layoutY = anchorPositions.get(item.anchorKey);
      if (layoutY != null) {
        y = layoutY * zoom;
        anchored = true;
      }
    }

    // Source 1b: painted highlight span
    if (y == null && commentId && highlightYs && containerOffset) {
      const yUnscaled = highlightYs.get(commentId);
      if (yUnscaled != null) {
        y = (yUnscaled + containerOffset.y) * zoom;
        anchored = true;
      }
    }

    // Source 2: DOM-based position lookup via PM range.
    if (y == null && renderedDomContext && item.anchorPos > 0) {
      const rects = renderedDomContext.getRectsForRange(item.anchorPos, item.anchorPos + 1);
      if (rects.length > 0 && containerOffset) {
        y = (rects[0].y + containerOffset.y) * zoom;
        anchored = true;
      } else {
        const coords = renderedDomContext.getCoordinatesForPosition(item.anchorPos);
        if (coords && containerOffset) {
          y = (coords.y + containerOffset.y) * zoom;
          anchored = true;
        }
      }
    }

    // Source 3: last known — only if it was from a prior anchored resolve.
    // Unanchored stack Ys must never stick across tab switches / late layout.
    if (y == null) {
      const cached = lastKnown.get(item.id);
      if (cached != null && anchoredCache.has(item.id)) {
        y = cached;
        anchored = true;
      }
    }

    if (y != null) {
      positioned.push({ item, targetY: y, anchored });
      lastKnown.set(item.id, y);
      if (anchored) anchoredCache.add(item.id);
      else anchoredCache.delete(item.id);
    }
  }

  // Sort by target Y, then by priority
  positioned.sort((a, b) => {
    const dy = a.targetY - b.targetY;
    if (dy !== 0) return dy;
    return (a.item.priority ?? 0) - (b.item.priority ?? 0);
  });

  // Collision avoidance: push overlapping items down
  const result: ResolvedPosition[] = [];
  let lastBottom = 0;

  for (const pos of positioned) {
    const height = cardHeights.get(pos.item.id) ?? pos.item.estimatedHeight ?? 80;
    const y = Math.max(pos.targetY, lastBottom + MIN_CARD_GAP);
    result.push({ item: pos.item, y, anchored: pos.anchored });
    lastBottom = y + height;
  }

  // Orphan stack — do NOT write into lastKnown (would poison later resolves).
  if (allowUnanchoredFallback) {
    const placedIds = new Set(result.map((r) => r.item.id));
    let fallbackY = lastBottom > 0 ? lastBottom + MIN_CARD_GAP : 0;
    for (const item of items) {
      if (placedIds.has(item.id)) continue;
      const height = cardHeights.get(item.id) ?? item.estimatedHeight ?? 80;
      result.push({ item, y: fallbackY, anchored: false });
      anchoredCache.delete(item.id);
      fallbackY += height + MIN_CARD_GAP;
    }
  }

  return result;
}

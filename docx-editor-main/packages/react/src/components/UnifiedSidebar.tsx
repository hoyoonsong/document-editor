/**
 * UnifiedSidebar
 *
 * Renders sidebar items from any source (comments, template tags, plugins)
 * in a single column with shared collision avoidance and positioning.
 */

import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import type { ReactSidebarItem, RenderedDomContext } from '../plugin-api/types';
import {
  SIDEBAR_WIDTH,
  SIDEBAR_PAGE_GAP,
  SIDEBAR_DOCUMENT_SHIFT,
  MIN_CARD_GAP,
} from './sidebar/constants';
import { resolveItemPositions } from './sidebar/resolveItemPositions';
import { useTranslation } from '../i18n';

export { SIDEBAR_WIDTH, SIDEBAR_PAGE_GAP, SIDEBAR_DOCUMENT_SHIFT } from './sidebar/constants';

export interface UnifiedSidebarProps {
  items: ReactSidebarItem[];
  anchorPositions: Map<string, number>;
  renderedDomContext: RenderedDomContext | null;
  pageWidth: number;
  zoom: number;
  editorContainerRef: React.RefObject<HTMLDivElement | null>;
  onExpandedItemChange?: (itemId: string | null) => void;
  /** Controlled: sidebar item to expand based on cursor position. */
  activeItemId?: string | null;
}

export function UnifiedSidebar({
  items,
  anchorPositions,
  renderedDomContext,
  pageWidth,
  zoom,
  editorContainerRef,
  onExpandedItemChange,
  activeItemId,
}: UnifiedSidebarProps) {
  const { t } = useTranslation();
  // Fully controlled: parent owns expansion state via activeItemId
  const expandedItem = activeItemId ?? null;
  // Ref keeps toggleExpand stable so card children don't re-render on every cursor move
  const expandedItemRef = useRef(expandedItem);
  expandedItemRef.current = expandedItem;

  const [initialPositionsDone, setInitialPositionsDone] = useState(false);
  /** After layout settle, allow stacking comment cards that never got an anchor. */
  const [allowUnanchoredFallback, setAllowUnanchoredFallback] = useState(false);
  const cardHeightsRef = useRef<Map<string, number>>(new Map());
  const lastKnownRef = useRef<Map<string, number>>(new Map());
  /** Only lastKnown entries from real anchors — never orphan-stack Ys. */
  const lastKnownAnchoredRef = useRef<Set<string>>(new Set());
  const knownCardsRef = useRef<Set<string>>(new Set());
  const sidebarRef = useRef<HTMLDivElement>(null);
  const cardElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  // Stable ref callbacks per item ID — avoids creating new closures on every render
  const measureRefsRef = useRef<Map<string, (el: HTMLDivElement | null) => void>>(new Map());

  const [positionVersion, setPositionVersion] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);

  // Reset caches when the comment/anchor set changes (tab switch keeps length
  // the same but swaps ids — length-only deps missed that).
  const itemAnchorKey = useMemo(
    () =>
      items
        .map((i) => `${i.id}:${i.anchorKey ?? ''}:${i.anchorPos}`)
        .join('|'),
    [items]
  );

  const resolved = useMemo(
    () =>
      resolveItemPositions(
        items,
        anchorPositions,
        renderedDomContext,
        zoom,
        cardHeightsRef.current,
        lastKnownRef.current,
        { allowUnanchoredFallback },
        lastKnownAnchoredRef.current
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      items,
      itemAnchorKey,
      anchorPositions,
      renderedDomContext,
      zoom,
      positionVersion,
      allowUnanchoredFallback,
    ]
  );

  const hasPositions = resolved.length > 0;
  const anchoredIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of resolved) {
      if (r.anchored) set.add(r.item.id);
    }
    return set;
  }, [resolved]);

  const contentMinHeight = useMemo(() => {
    if (resolved.length === 0) return 0;
    let maxBottom = 0;
    for (const r of resolved) {
      const h = cardHeightsRef.current.get(r.item.id) ?? r.item.estimatedHeight ?? 80;
      maxBottom = Math.max(maxBottom, r.y + h);
    }
    return maxBottom + MIN_CARD_GAP;
  }, [resolved, positionVersion]);

  const pageWidthPx = pageWidth * zoom;
  const compactSidebar =
    containerWidth > 0 && containerWidth < pageWidthPx + SIDEBAR_WIDTH + SIDEBAR_PAGE_GAP + 48;

  const sidebarLeft = compactSidebar
    ? Math.max(8, containerWidth - SIDEBAR_WIDTH - 8)
    : undefined;

  // Build position map for O(1) lookup by item ID
  const positionMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of resolved) {
      map.set(r.item.id, r.y);
    }
    return map;
  }, [resolved]);

  // Track newly positioned cards in an effect (not during render)
  useEffect(() => {
    for (const r of resolved) {
      knownCardsRef.current.add(r.item.id);
    }
  }, [resolved]);

  // Re-measure card heights and bump positionVersion only if anything
  // changed, so the collision-avoidance useMemo re-runs with real sizes.
  // Reads are batched in a single rAF to avoid forced sync layout.
  const remeasureAll = useCallback(() => {
    let changed = false;
    for (const [id, el] of cardElsRef.current) {
      const h = el.offsetHeight;
      if (cardHeightsRef.current.get(id) !== h) {
        cardHeightsRef.current.set(id, h);
        changed = true;
      }
    }
    if (changed) setPositionVersion((v) => v + 1);
  }, []);

  // Items / tab body changed — wipe caches so stacked fallback from the previous
  // tab cannot pin cards to the top after a section switch.
  useEffect(() => {
    lastKnownRef.current.clear();
    lastKnownAnchoredRef.current.clear();
    knownCardsRef.current.clear();
    setAllowUnanchoredFallback(false);
    setInitialPositionsDone(false);
    const raf = requestAnimationFrame(remeasureAll);
    const timers = [50, 150, 300, 600, 1000].map((ms) =>
      setTimeout(() => {
        remeasureAll();
        setPositionVersion((v) => v + 1);
      }, ms)
    );
    // Orphan stack only after highlights have had time to paint post tab-switch.
    const timerFallback = setTimeout(() => {
      remeasureAll();
      setInitialPositionsDone(true);
      setAllowUnanchoredFallback(true);
      setPositionVersion((v) => v + 1);
    }, 2000);
    return () => {
      cancelAnimationFrame(raf);
      for (const t of timers) clearTimeout(t);
      clearTimeout(timerFallback);
    };
  }, [itemAnchorKey, remeasureAll]);

  const pagesContainer = renderedDomContext?.pagesContainer ?? null;
  const prevPagesContainerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!pagesContainer || pagesContainer === prevPagesContainerRef.current) return;
    prevPagesContainerRef.current = pagesContainer;
    lastKnownRef.current.clear();
    lastKnownAnchoredRef.current.clear();
    const raf = requestAnimationFrame(() => setPositionVersion((v) => v + 1));
    return () => cancelAnimationFrame(raf);
  }, [pagesContainer]);

  // Re-resolve when layout publishes comment anchors (common after tab remount).
  const anchorKeyFingerprint = useMemo(() => {
    if (anchorPositions.size === 0) return '';
    return [...anchorPositions.entries()]
      .filter(([k]) => k.startsWith('comment-'))
      .map(([k, y]) => `${k}:${Math.round(y)}`)
      .sort()
      .join('|');
  }, [anchorPositions]);
  useEffect(() => {
    if (!anchorKeyFingerprint) return;
    const raf = requestAnimationFrame(() => setPositionVersion((v) => v + 1));
    return () => cancelAnimationFrame(raf);
  }, [anchorKeyFingerprint]);

  // Watch painted pages for comment highlights after tab switches.
  useEffect(() => {
    if (!pagesContainer) return;
    let rafId = 0;
    let scheduled = false;
    const bump = () => {
      if (scheduled) return;
      scheduled = true;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        scheduled = false;
        setPositionVersion((v) => v + 1);
      });
    };
    const observer = new MutationObserver(bump);
    observer.observe(pagesContainer, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-comment-id'],
    });
    let ticks = 0;
    const poll = window.setInterval(() => {
      ticks += 1;
      bump();
      if (ticks >= 16) window.clearInterval(poll);
    }, 125);
    bump();
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      window.clearInterval(poll);
    };
  }, [pagesContainer, itemAnchorKey]);

  useEffect(() => {
    const container = editorContainerRef?.current;
    if (!container) return;

    const observer = new ResizeObserver(() => {
      setContainerWidth(container.clientWidth);
      requestAnimationFrame(() => setPositionVersion((v) => v + 1));
    });
    setContainerWidth(container.clientWidth);
    observer.observe(container);
    return () => observer.disconnect();
  }, [editorContainerRef]);

  // Re-measure on expand/collapse so collision avoidance uses up-to-date sizes.
  useEffect(() => {
    const raf = requestAnimationFrame(remeasureAll);
    return () => cancelAnimationFrame(raf);
  }, [expandedItem, remeasureAll]);

  // Watch expanded card for ongoing size changes (e.g. typing in reply input)
  useEffect(() => {
    if (!expandedItem) return;
    const el = cardElsRef.current.get(expandedItem);
    if (!el) {
      // Card just expanded but element not measured yet — trigger one recalc
      const raf = requestAnimationFrame(() => setPositionVersion((v) => v + 1));
      return () => cancelAnimationFrame(raf);
    }

    let rafId: number;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        cardHeightsRef.current.set(expandedItem, el.offsetHeight);
        setPositionVersion((v) => v + 1);
      });
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [expandedItem]);

  const getMeasureRef = useCallback((itemId: string): ((el: HTMLDivElement | null) => void) => {
    let fn = measureRefsRef.current.get(itemId);
    if (!fn) {
      fn = (el: HTMLDivElement | null) => {
        if (el) {
          cardElsRef.current.set(itemId, el);
          cardHeightsRef.current.set(itemId, el.offsetHeight);
        } else {
          cardElsRef.current.delete(itemId);
          cardHeightsRef.current.delete(itemId);
        }
      };
      measureRefsRef.current.set(itemId, fn);
    }
    return fn;
  }, []);

  const toggleExpand = useCallback(
    (itemId: string) => {
      onExpandedItemChange?.(expandedItemRef.current === itemId ? null : itemId);
    },
    [onExpandedItemChange]
  );

  if (items.length === 0) return null;

  return (
    <aside
      ref={sidebarRef}
      className="docx-unified-sidebar"
      role="complementary"
      aria-label={t('sidebar.ariaLabel')}
      style={{
        position: 'absolute',
        top: 0,
        ...(sidebarLeft != null
          ? { left: sidebarLeft }
          : {
              left: `calc(50% - ${SIDEBAR_DOCUMENT_SHIFT}px + ${pageWidthPx / 2 + SIDEBAR_PAGE_GAP}px)`,
            }),
        width: SIDEBAR_WIDTH,
        maxWidth: containerWidth > 0 ? Math.max(200, containerWidth - 16) : SIDEBAR_WIDTH,
        fontFamily: "'Google Sans', Roboto, Arial, sans-serif",
        zIndex: 40,
        backgroundColor: 'transparent',
        overflowY: 'visible',
        overflowX: 'visible',
        opacity: items.length > 0 ? 1 : 0,
        transition: 'opacity 0.15s ease',
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div style={{ position: 'relative', minHeight: contentMinHeight || undefined }}>
        {items.map((item) => {
          const yPos = positionMap.get(item.id);
          const isExpanded = expandedItem === item.id;
          const isKnown = knownCardsRef.current.has(item.id);
          const isAnchored = anchoredIds.has(item.id);
          const waitingForAnchor =
            Boolean(item.anchorKey) && !isAnchored && !allowUnanchoredFallback;
          const isNewCard = !isKnown && yPos !== undefined && isAnchored;

          // Keep comment cards invisible until we have a real anchor Y — showing
          // them at top:0 first causes the extension-sync "stick then jump".
          const visible = item.isTemporary || !waitingForAnchor;
          const style: React.CSSProperties =
            yPos !== undefined
              ? {
                  position: 'absolute',
                  top: yPos,
                  left: 0,
                  right: 0,
                  opacity: visible ? 1 : 0,
                  pointerEvents: visible ? 'auto' : 'none',
                }
              : waitingForAnchor
                ? {
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    opacity: 0,
                    pointerEvents: 'none',
                  }
                : hasPositions
                  ? {
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      opacity: 1,
                      marginBottom: 6,
                    }
                  : { marginBottom: 6 };

          const transition =
            isNewCard || item.isTemporary
              ? 'opacity 0.2s ease'
              : initialPositionsDone
                ? 'opacity 0.2s ease, top 0.15s ease'
                : waitingForAnchor
                  ? 'opacity 0.15s ease'
                  : 'none';

          return (
            <div key={item.id} style={{ ...style, transition }}>
              {item.render({
                isExpanded,
                onToggleExpand: () => toggleExpand(item.id),
                measureRef: getMeasureRef(item.id),
              })}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

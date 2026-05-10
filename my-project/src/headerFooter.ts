/** Persisted header/footer (section-style slots: default + optional first page). */
export type HeaderFooterModel = {
  /** Default header: all pages, or page 2+ when differentFirstPage. */
  headerText: string
  /** First-page-only header when differentFirstPage (separate slot, not “no header”). */
  headerFirstPageText: string
  footerText: string
  footerFirstPageText: string
  differentFirstPage: boolean
  showPageNumbers: boolean
  numberOnFirstPage: boolean
}

export const DEFAULT_HEADER_FOOTER: HeaderFooterModel = {
  headerText: '',
  headerFirstPageText: '',
  footerText: '',
  footerFirstPageText: '',
  differentFirstPage: false,
  showPageNumbers: false,
  numberOnFirstPage: true,
}

/** Merge legacy left/right fields into one string. */
export function normalizeHeaderFooter(raw: unknown): HeaderFooterModel {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_HEADER_FOOTER }
  const o = raw as Record<string, unknown>
  const legacyHeader =
    typeof o.headerLeft === 'string' || typeof o.headerRight === 'string'
      ? [o.headerLeft, o.headerRight]
          .map((s) => (typeof s === 'string' ? s.trim() : ''))
          .filter(Boolean)
          .join('   ')
      : ''
  const legacyFooter =
    typeof o.footerLeft === 'string' || typeof o.footerRight === 'string'
      ? [o.footerLeft, o.footerRight]
          .map((s) => (typeof s === 'string' ? s.trim() : ''))
          .filter(Boolean)
          .join('   ')
      : ''
  return {
    headerText: typeof o.headerText === 'string' ? o.headerText : legacyHeader,
    headerFirstPageText: typeof o.headerFirstPageText === 'string' ? o.headerFirstPageText : '',
    footerText: typeof o.footerText === 'string' ? o.footerText : legacyFooter,
    footerFirstPageText: typeof o.footerFirstPageText === 'string' ? o.footerFirstPageText : '',
    differentFirstPage: Boolean(o.differentFirstPage),
    showPageNumbers: Boolean(o.showPageNumbers),
    numberOnFirstPage: o.numberOnFirstPage === false ? false : true,
  }
}

export type HfPageSlot = 'first' | 'default'

/** Which header/footer band and slot is open in the overlay editor. */
export type HfEditState = null | { region: 'header' | 'footer'; slot: HfPageSlot }

export function hfSlotForPage(model: HeaderFooterModel, pageIndex: number): HfPageSlot {
  if (model.differentFirstPage && pageIndex === 1) return 'first'
  return 'default'
}

/** Resolved header string for a 1-based page index. */
export function headerDisplayForPage(model: HeaderFooterModel, pageIndex: number): string {
  return hfSlotForPage(model, pageIndex) === 'first'
    ? model.headerFirstPageText
    : model.headerText
}

/** Footer template string before page-number substitution. */
export function footerBaseForPage(model: HeaderFooterModel, pageIndex: number): string {
  return hfSlotForPage(model, pageIndex) === 'first' ? model.footerFirstPageText : model.footerText
}

/** First page index (1-based) where the default (non–first-page) header/footer slot appears. */
export function defaultHfEditorPageIndex(model: HeaderFooterModel): number {
  return model.differentFirstPage ? 2 : 1
}

export function footerRightDisplayForPage(value: HeaderFooterModel, pageIndex: number): string {
  const base = footerBaseForPage(value, pageIndex)
  if (!value.showPageNumbers) return base
  const num = String(pageIndex)
  if (!value.numberOnFirstPage && pageIndex === 1) {
    return base.replace(/\{page\}/g, '').replace(/\s+/g, ' ').trimEnd()
  }
  if (base.includes('{page}')) return base.split('{page}').join(num)
  return base ? `${base} ${num}` : num
}

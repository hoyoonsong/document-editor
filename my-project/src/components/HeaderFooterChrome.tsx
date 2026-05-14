/* eslint-disable react-refresh/only-export-components -- intentional barrel for header/footer model helpers. */
/** Re-export persisted model helpers (no always-visible panel). */
export {
  DEFAULT_HEADER_FOOTER,
  type HeaderFooterModel,
  type HfEditState,
  type HfPageSlot,
  defaultHfEditorPageIndex,
  footerBaseForPage,
  footerRightDisplayForPage,
  headerDisplayForPage,
  hfSlotForPage,
  normalizeHeaderFooter,
} from '../headerFooter'

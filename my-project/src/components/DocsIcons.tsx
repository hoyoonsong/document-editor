import type { SVGProps } from 'react'

const s = (props: SVGProps<SVGSVGElement>) => ({
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  xmlns: 'http://www.w3.org/2000/svg',
  'aria-hidden': true,
  ...props,
})

/** Google Docs–style 24×24 paths scaled to 20×20 viewBox */
export function IcSearch(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15zM16.5 16.5L21 21"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function IcUndo(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M9 14l-4-4 4-4M5 10h10.5a5.5 5.5 0 0 1 0 11H12"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function IcRedo(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M15 14l4-4-4-4M19 10H8.5a5.5 5.5 0 0 0 0 11H12"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function IcPrint(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M7 9V3h10v6M7 18H5a2 2 0 0 1-2-2v-5h18v5a2 2 0 0 1-2 2h-2M7 14h10v7H7v-7z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function IcSpellcheck(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M5.5 20L9 8.5l2.5 8.5M9 8.5h3" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M16 15l2 2 4-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcFormatPaint(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M19 11H5M5 11l2.5-6h9L19 11M7.5 16.5a2 2 0 1 0 4 0V11h-4v5.5z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function IcLink(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M10.5 13.5a4 4 0 0 1 0-6l1.5-1.5a4 4 0 0 1 5.66 5.66L16 12M13.5 10.5a4 4 0 0 1 0 6l-1.5 1.5a4 4 0 0 1-5.66-5.66L8 12"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function IcCommentAdd(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M6 18h12a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8l-2 2v-10a4 4 0 0 1 4-4h12a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H9l-3 3v-3z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M12 9v6M9 12h6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  )
}

export function IcImage(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <rect x="3" y="5" width="18" height="14" rx="2" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="8.5" cy="10" r="1.5" fill="currentColor" />
      <path d="M21 15l-5-5L5 19" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcTable(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6zM4 10h16M10 4v16"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function IcAlignLeft(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M4 6h12M4 12h16M4 18h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function IcAlignCenter(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M6 6h12M4 12h16M8 18h8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function IcAlignRight(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M8 6h12M4 12h16M10 18h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function IcAlignJustify(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function IcLineSpacing(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" opacity="0.4" />
      <path d="M7 8v8M17 8v8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  )
}

export function IcChecklist(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M5 7h4v4H5zM13 8h8M13 12h8M5 16h4v4H5zM13 17h8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M6.5 9l1 1L10 7.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

export function IcListBullet(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M9 6h11M9 12h11M9 18h11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="5" cy="6" r="1.25" fill="currentColor" />
      <circle cx="5" cy="12" r="1.25" fill="currentColor" />
      <circle cx="5" cy="18" r="1.25" fill="currentColor" />
    </svg>
  )
}

export function IcListNumber(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M10 6h10M10 12h10M10 18h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M4 5.5v3.5h1.5M4 17.5V19h2M4 11c0-1 .8-1.5 1.5-1.5h.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function IcIndentDecrease(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M4 6h16M8 12h12M4 18h16" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M5 9L2 12l3 3" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcIndentIncrease(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M4 6h16M8 12h12M4 18h16" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M7 9l3 3-3 3" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcClearFormat(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M6 20l6-14h4l-2.5 5.5M14 15l4-9" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M4 20h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function IcPencil(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
        fill="currentColor"
      />
    </svg>
  )
}

export function IcExpandLess(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M6 15l6-6 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcStar(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M12 17.3l-5.47 3.18 1.45-6.19L3 8.82l6.33-.54L12 2.5l2.67 5.78 6.33.54-4.98 5.47 1.45 6.19L12 17.3z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  )
}

export function IcDriveFolder(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M4 8a2 2 0 0 1 2-2h3l2 2h7a2 2 0 0 1 2 2v8H4V8z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M8 14h11l-2 2H6l2-2z" fill="currentColor" opacity="0.35" />
    </svg>
  )
}

export function IcCloudDone(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M7 18a5 5 0 0 1 0-10 1 0 0 0 1-1 6 6 0 0 1 11.65 2 4 4 0 0 1-.65 8H7z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M9 12l2.5 2.5L15 10" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcHistory(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M4 12a8 8 0 1 1 2.9 6.26M4 15v-4h4M12 7v5l3 2"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function IcComment(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M4 16V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H9l-5 3v-3H4z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function IcVideocam(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <rect x="3" y="7" width="12" height="10" rx="2" stroke="currentColor" strokeWidth="1.75" />
      <path d="M16 10l5-2v8l-5-2v-4z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
    </svg>
  )
}

export function IcDocLogo(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width={40} height={40} viewBox="0 0 40 40" aria-hidden {...p}>
      <rect x="6" y="4" width="28" height="32" rx="2.5" fill="#1a73e8" />
      <path d="M6 10h28v4H6z" fill="#185abc" opacity="0.35" />
      <rect x="10" y="16" width="20" height="2.5" rx="1" fill="#fff" opacity="0.95" />
      <rect x="10" y="22" width="14" height="2.5" rx="1" fill="#fff" opacity="0.65" />
      <rect x="10" y="28" width="18" height="2.5" rx="1" fill="#fff" opacity="0.45" />
    </svg>
  )
}

export function IcChevronRight(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcChevronDown(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s({ width: 16, height: 16, viewBox: '0 0 24 24', ...p })}>
      <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcArrowBack(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M15 6l-6 6 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcAdd(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function IcMoreVert(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <circle cx="12" cy="6" r="1.5" fill="currentColor" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      <circle cx="12" cy="18" r="1.5" fill="currentColor" />
    </svg>
  )
}

export function IcDocsTab(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path
        d="M7 4h7l4 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M13 4v4h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcRailTabs(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M5 7h14M5 12h14M5 17h10" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M19 16v4l2-2-2-2z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IcOutline(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M5 7h14M5 12h10M5 17h12" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  )
}

export function IcHighlightPen(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...s(p)}>
      <path d="M4 20h6l10.5-10.5a2.12 2.12 0 0 0 0-3L17 3.5a2.12 2.12 0 0 0-3 0L3.5 14V20z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M13 6l5 5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

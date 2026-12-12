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

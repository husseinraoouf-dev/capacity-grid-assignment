type Props = {
  /** Height of the mark in px; the wordmark scales with it. */
  size?: number
  /** Show the "Capacity" wordmark next to the mark. */
  wordmark?: boolean
  className?: string
}

/**
 * The app mark: three rising bars against a capacity line, the tallest one
 * poking over it. Decorative — the wordmark (or the page's h1) carries the name.
 * Keep in sync with public/favicon.svg.
 */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      className="logo-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <rect width="32" height="32" rx="8" fill="var(--logo-bg, #4f46e5)" />
      <rect x="6.5" y="17" width="5" height="9" rx="1.5" fill="var(--logo-fg, #fff)" opacity="0.7" />
      <rect x="13.5" y="12.5" width="5" height="13.5" rx="1.5" fill="var(--logo-fg, #fff)" opacity="0.85" />
      <rect x="20.5" y="6" width="5" height="20" rx="1.5" fill="var(--logo-fg, #fff)" />
      <path d="M20.5 7.5a1.5 1.5 0 0 1 1.5-1.5h2a1.5 1.5 0 0 1 1.5 1.5V10.5h-5z" fill="var(--logo-hot, #ff7a6b)" />
      <path d="M4.5 10.5h23" stroke="var(--logo-fg, #fff)" strokeWidth="1.25" strokeDasharray="2 1.75" strokeLinecap="round" />
    </svg>
  )
}

export function Logo({ size = 32, wordmark = true, className }: Props) {
  return (
    <span className={`logo${className ? ` ${className}` : ''}`}>
      <LogoMark size={size} />
      {wordmark && (
        <span className="logo-word" style={{ fontSize: size * 0.56 }}>
          Capacity
        </span>
      )}
    </span>
  )
}

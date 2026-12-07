import { useEffect, useRef, useState } from 'react'
import { CapacityGrid } from './CapacityGrid'
import { RangeControls } from './RangeControls'
import { isISODate, type Range } from './dates'
import { Logo } from './ui/Logo'
import { ThemeSwitcher } from './ui/ThemeSwitcher'
import { readCssWidths, useFitWeeks } from './ui/useFitWeeks'

// Opens on the weeks the seed's hand-written people are booked in. The range
// is mirrored to the URL so a view can be reloaded or shared.
const DEFAULT_RANGE: Range = { from: '2025-12-29', to: '2026-01-16' }

function rangeFromURL(): Range {
  const p = new URLSearchParams(window.location.search)
  const from = p.get('from') ?? ''
  const to = p.get('to') ?? ''
  return isISODate(from) && isISODate(to) && from <= to ? { from, to } : DEFAULT_RANGE
}

export function App() {
  const [range, setRange] = useState<Range>(rangeFromURL)
  // The grid fills this box, so its width decides how many weeks fit. Column
  // widths come from the CSS tokens, which narrow on phones.
  const gridBox = useRef<HTMLDivElement>(null)
  const fitWeeks = useFitWeeks(gridBox, {
    ...readCssWidths(document.documentElement),
    max: 26, // past half a year, "fit" stops being a useful default
  })

  useEffect(() => {
    const url = new URL(window.location.href)
    url.searchParams.set('from', range.from)
    url.searchParams.set('to', range.to)
    window.history.replaceState(null, '', url)
  }, [range])

  return (
    <>
      <header className="app-bar">
        <div className="app-bar-inner">
          <Logo size={30} />
          <ThemeSwitcher />
        </div>
      </header>
      <main className="app-main">
        <div className="page-head">
          <h1>Team capacity</h1>
          <p className="page-sub">Who is booked, and who is over, week by week.</p>
        </div>
        <RangeControls range={range} onChange={setRange} fitWeeks={fitWeeks} />
        <div ref={gridBox}>
          <CapacityGrid from={range.from} to={range.to} />
        </div>
      </main>
    </>
  )
}

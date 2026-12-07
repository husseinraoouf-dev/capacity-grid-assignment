import { useEffect, useState } from 'react'
import { CapacityGrid } from './CapacityGrid'
import { RangeControls } from './RangeControls'
import { isISODate, type Range } from './dates'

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

  useEffect(() => {
    const url = new URL(window.location.href)
    url.searchParams.set('from', range.from)
    url.searchParams.set('to', range.to)
    window.history.replaceState(null, '', url)
  }, [range])

  return (
    <main>
      <h1>Team capacity</h1>
      <RangeControls range={range} onChange={setRange} />
      <CapacityGrid from={range.from} to={range.to} />
    </main>
  )
}

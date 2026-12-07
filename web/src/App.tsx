import { useEffect, useRef, useState } from 'react'
import { CapacityGrid } from './CapacityGrid'
import { OverOnlySwitch } from './components/SummaryBar'
import { RangeControls } from './RangeControls'
import type { Range } from './dates'
import { Logo } from './ui/Logo'
import { ThemeSwitcher } from './ui/ThemeSwitcher'

// The submitted version, deployed as reviewed (deploy/cloudflare/deploy-submitted.sh).
const SUBMITTED_VERSION = 'https://capacity-submitted.hussein.raoufs.me'
import { useDebounced } from './ui/useDebounced'
import { readCssWidths, useFitWeeks } from './ui/useFitWeeks'
import { useStickyHeights } from './ui/useStickyHeights'
import { readViewState, viewUrl } from './urlState'

// The page scrolls as one: the table is part of it, not a box inside it. The
// app bar and the filter bar (range, search, over-only) stay pinned, and the
// grid's header strip sticks right under them, so filtering is always one
// click away however far down the list you are.
//
// Range, search and the over-only filter all live in the URL (see urlState),
// so any view can be reloaded or shared.
export function App() {
  const [initial] = useState(() => readViewState(window.location.search))
  const [range, setRange] = useState<Range>(initial.range)
  const [search, setSearch] = useState(initial.q)
  const [overOnly, setOverOnly] = useState(initial.over)
  const q = useDebounced(search.trim(), 250)

  // The grid fills this box, so its width decides how many weeks fit. Column
  // widths come from the CSS tokens, which narrow on phones.
  const gridBox = useRef<HTMLDivElement>(null)
  const fitWeeks = useFitWeeks(gridBox, {
    ...readCssWidths(document.documentElement),
    max: 26, // past half a year, "fit" stops being a useful default
  })

  // Publish the pinned bars' heights as --app-bar-h / --filter-bar-h.
  const appBar = useRef<HTMLElement>(null)
  const filterBar = useRef<HTMLDivElement>(null)
  useStickyHeights({ '--app-bar-h': appBar, '--filter-bar-h': filterBar })

  // replaceState, not pushState: tweaking a filter shouldn't fill Back with
  // every intermediate view. The debounced search keeps typing from
  // rewriting the URL on every keystroke.
  useEffect(() => {
    window.history.replaceState(null, '', viewUrl(window.location.href, { range, q, over: overOnly }))
  }, [range, q, overOnly])

  return (
    <>
      <header className="app-bar" ref={appBar}>
        <div className="app-bar-inner">
          <Logo size={30} />
          {/* This branch (fix/after-review) is a post-review demo; point to the submitted version. */}
          <p className="review-note">
            <span className="review-note-long">Includes changes made after the review.</span>
            <span className="review-note-short">Post-review build.</span>{' '}
            <a href={SUBMITTED_VERSION} target="_blank" rel="noreferrer">
              See the submitted version<span aria-hidden="true"> ↗</span>
            </a>
          </p>
          <ThemeSwitcher />
        </div>
      </header>
      <main className="app-main">
        <div className="page-head">
          <h1>Team capacity</h1>
          <p className="page-sub">Who is booked, and who is over, week by week.</p>
        </div>
        <div className="filter-bar" ref={filterBar}>
          <RangeControls range={range} onChange={setRange} fitWeeks={fitWeeks} />
          <div className="toolbar">
            <input
              type="search"
              placeholder="Filter people by name"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Filter people by name"
            />
            <OverOnlySwitch checked={overOnly} onChange={setOverOnly} />
          </div>
        </div>
        <div ref={gridBox}>
          <CapacityGrid from={range.from} to={range.to} q={q} overOnly={overOnly} />
        </div>
      </main>
    </>
  )
}

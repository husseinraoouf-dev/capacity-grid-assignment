import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CellBreakdown } from './CellBreakdown'
import { QuickPicks } from './QuickPicks'
import { SummaryBar } from './SummaryBar'

afterEach(cleanup)

describe('SummaryBar', () => {
  const summary = { people: 500, overPeople: 41, allocatedHours: 11_521, capacityHours: 52_400 }

  it('shows friendly chips for the range', () => {
    render(<SummaryBar summary={summary} loading={false} overOnly={false} onOverOnlyChange={() => {}} />)
    const chips = within(screen.getByRole('list', { name: 'Summary for this range' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent?.replace(/\s+/g, ' ').trim())
    expect(chips).toEqual(['▲41 over capacity', '500 people', '22% booked', `${(40_879).toLocaleString()} h free`])
  })

  it('says how far over the team is when allocation exceeds capacity', () => {
    render(
      <SummaryBar
        summary={{ people: 1, overPeople: 1, allocatedHours: 45, capacityHours: 40 }}
        loading={false}
        overOnly={false}
        onOverOnlyChange={() => {}}
      />,
    )
    expect(screen.getByText(/over in total/)).toHaveTextContent('5 h over in total')
    expect(screen.getByText('person')).toBeInTheDocument()
  })

  it('shows a loading placeholder before the first summary', () => {
    render(<SummaryBar summary={undefined} loading overOnly={false} onOverOnlyChange={() => {}} />)
    expect(screen.getByText('Loading summary…')).toBeInTheDocument()
  })

  it('toggles the over-capacity filter', () => {
    const onChange = vi.fn()
    render(<SummaryBar summary={summary} loading={false} overOnly={false} onOverOnlyChange={onChange} />)
    const toggle = screen.getByRole('switch', { name: 'Only over capacity' })
    expect(toggle).not.toBeChecked()
    fireEvent.click(toggle)
    expect(onChange).toHaveBeenCalledWith(true)
  })
})

describe('CellBreakdown', () => {
  it('lists projects largest first with their hours, and flags an over week', () => {
    render(
      <CellBreakdown
        personName="Dee Okafor"
        week="2026-01-05"
        loading={false}
        data={{
          allocatedHours: 45,
          capacityHours: 40,
          projects: [
            { id: 1, name: 'Billing', hours: 5 },
            { id: 2, name: 'Atlas', hours: 40 },
          ],
        }}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Dee Okafor' })).toBeInTheDocument()
    expect(screen.getByText(/allocated/)).toHaveTextContent('45 h allocated of 40 h — 5 h over')
    const rows = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(rows).toEqual(['Atlas40 h', 'Billing5 h'])
  })

  it('says when nothing is allocated', () => {
    render(<CellBreakdown personName="Ana" week="2026-01-05" loading={false} data={{ allocatedHours: 0, projects: [] }} />)
    expect(screen.getByText('Nothing allocated this week.')).toBeInTheDocument()
  })

  it('shows a skeleton while loading and the error when it fails', () => {
    const { rerender } = render(<CellBreakdown personName="Ana" week="2026-01-05" loading />)
    expect(screen.getByRole('list', { name: 'Loading projects' })).toHaveAttribute('aria-busy', 'true')
    rerender(<CellBreakdown personName="Ana" week="2026-01-05" loading={false} error="Couldn't load projects." />)
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load projects.")
  })
})

describe('QuickPicks', () => {
  it('marks the current value and picks a different one', () => {
    const onPick = vi.fn()
    render(<QuickPicks current={32} onPick={onPick} name="Ana" />)
    const group = screen.getByRole('group', { name: 'Quick weekly hours for Ana' })
    const buttons = within(group).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['40h', '32h', '24h', '20h', '0h'])
    expect(screen.getByRole('button', { name: '32h' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: '32h' }))
    expect(onPick).not.toHaveBeenCalled() // already the value
    fireEvent.click(screen.getByRole('button', { name: '20h' }))
    expect(onPick).toHaveBeenCalledWith(20)
  })

  it('can be disabled while a save is in flight', () => {
    render(<QuickPicks values={[40, 0]} current={40} onPick={() => {}} disabled />)
    for (const b of screen.getAllByRole('button')) expect(b).toBeDisabled()
  })
})

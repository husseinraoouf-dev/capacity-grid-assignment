import { describe, expect, it } from 'vitest'
import { cellTone, describeCell } from './cells'

const cell = (allocated: number, capacity: number) => ({
  allocated,
  capacity,
  overAllocated: allocated > capacity,
})

describe('cellTone', () => {
  it('bands a week by load', () => {
    expect(cellTone(cell(0, 40))).toBe('empty')
    expect(cellTone(cell(10, 40))).toBe('light')
    expect(cellTone(cell(30, 40))).toBe('busy')
    expect(cellTone(cell(40, 40))).toBe('full')
    expect(cellTone(cell(45, 40))).toBe('over')
  })

  it('handles people with no capacity', () => {
    expect(cellTone(cell(0, 0))).toBe('empty')
    expect(cellTone(cell(20, 0))).toBe('over')
  })

  it('trusts the server on what counts as over', () => {
    expect(cellTone({ allocated: 45, capacity: 40, overAllocated: false })).not.toBe('over')
  })

  it('says how far over a week is', () => {
    expect(describeCell(cell(45, 40))).toBe('45h allocated of 40h capacity — 5h over')
  })
})

import { formatHours } from '../cells'

export const DEFAULT_PICKS = [40, 32, 24, 20, 0] as const

type Props = {
  values?: readonly number[]
  /** The person's current weekly hours; its chip shows as pressed. */
  current: number
  onPick: (hours: number) => void
  disabled?: boolean
  /** Who the picks are for, for screen readers ("Set Ana's weekly hours to 32"). */
  name?: string
}

/** One-tap weekly-hours presets, rendered as a row of chips (.hours-quick). */
export function QuickPicks({ values = DEFAULT_PICKS, current, onPick, disabled, name }: Props) {
  return (
    <div className="hours-quick" role="group" aria-label={name ? `Quick weekly hours for ${name}` : 'Quick weekly hours'}>
      {values.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === current}
          disabled={disabled}
          onClick={() => {
            if (v !== current) onPick(v)
          }}
          title={`${formatHours(v)} hours per week`}
        >
          {formatHours(v)}h
        </button>
      ))}
    </div>
  )
}

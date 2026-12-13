import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Repeat2 } from 'lucide-react'

export default function RepeatInterval({ defaultDays = null }: { defaultDays?: number | null }) {
  const id = useId()
  const [enabled, setEnabled] = useState(defaultDays !== null)
  const [days, setDays] = useState(defaultDays ?? 7)
  const wheel = useRef<HTMLDivElement>(null)
  const rowHeight = 40
  useLayoutEffect(() => {
    // Restore the chosen position only when the wheel opens. Scrolling itself
    // updates the value without resetting the user's touch momentum.
    if (enabled && wheel.current) wheel.current.scrollTop = (days - 1) * rowHeight
  }, [enabled])
  const selectDay = (value: number) => {
    const selected = Math.min(365, Math.max(1, value))
    setDays(selected)
    wheel.current?.scrollTo({ top: (selected - 1) * rowHeight, behavior: 'auto' })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const values: Record<string, number> = { ArrowUp: days + 1, ArrowDown: days - 1, PageUp: days + 7, PageDown: days - 7, Home: 1, End: 365 }
    if (event.key in values) { event.preventDefault(); selectDay(values[event.key]) }
  }
  return <div className="repeat-field">
    <label className="repeat-toggle" htmlFor={id}><input id={id} type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /><span>Repeat</span><Repeat2 size={18} /></label>
    <input type="hidden" name="repeatDays" value={enabled ? days : ''} />
    {enabled ? <>
      <div className="day-wheel" aria-label="Repeat schedule">
        <span className="wheel-prefix">Every</span>
        <div className="wheel-drum">
          <div className="wheel-selection" aria-hidden="true" />
          <div ref={wheel} className="wheel-scroll" role="spinbutton" tabIndex={0} aria-label="Repeat interval in days" aria-valuemin={1} aria-valuemax={365} aria-valuenow={days} aria-valuetext={`${days} ${days === 1 ? 'day' : 'days'}`} onKeyDown={onKeyDown} onScroll={e => setDays(Math.min(365, Math.max(1, Math.round(e.currentTarget.scrollTop / rowHeight) + 1)))}>
            {Array.from({ length: 365 }, (_, i) => i + 1).map(day => <div key={day} className={`wheel-number ${day === days ? 'selected' : ''}`} aria-hidden="true" onClick={() => selectDay(day)}>{day}</div>)}
          </div>
        </div>
        <span className="wheel-suffix">{days === 1 ? 'day' : 'days'}</span>
      </div>
      <p>Return to the list {days === 1 ? '1 day' : `${days} days`} after it’s bought.</p>
    </> : <p>Turn on to choose how often this item returns.</p>}
  </div>
}

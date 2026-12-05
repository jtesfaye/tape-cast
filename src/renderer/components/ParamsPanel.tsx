import { useEffect, useRef, useState } from 'react'
import type { ParamSpecInfo, ParamValue } from '@shared/types'
import { useScriptStore } from '../store/useScriptStore'
import type { ParamMap } from '@shared/types'
import { effectiveValue, formatNumber, isOverridden, parseNumberInput, stepFor } from '../lib/paramInput'

const inputCls =
  'rounded border border-border bg-bg px-1.5 py-0.5 text-xs text-fg outline-none focus:border-accent disabled:opacity-50'

/** Number input that keeps what the user types until it is a valid number (only valid numbers fire a run). */
function NumberField({ spec, value, onValue }: { spec: ParamSpecInfo; value: number; onValue: (n: number) => void }) {
  const [text, setText] = useState(formatNumber(value))
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(formatNumber(value)) // follow external changes (slider, reset) unless typing
  }, [value])
  return (
    <input
      type="text"
      inputMode="decimal"
      data-testid={`param-${spec.name}`}
      className={`${inputCls} w-20 text-right tabular-nums`}
      value={text}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false
        setText(formatNumber(value)) // snap back to the clamped/rounded value
      }}
      onChange={(e) => {
        setText(e.target.value)
        const n = parseNumberInput(spec, e.target.value)
        if (n !== null) onValue(n)
      }}
    />
  )
}

function ParamRow({ spec, overrides, setParam }: { spec: ParamSpecInfo; overrides: ParamMap; setParam: (name: string, v: ParamValue) => void }) {
  const value = effectiveValue(spec, overrides)
  const modified = isOverridden(spec, overrides)
  const set = (v: ParamValue) => setParam(spec.name, v)

  let control: React.ReactNode
  if (spec.type === 'int' || spec.type === 'float') {
    const n = Number(value)
    const hasRange = spec.min !== null && spec.max !== null
    control = (
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-end gap-2">
          <NumberField spec={spec} value={n} onValue={set} />
        </div>
        {hasRange && (
          <input
            type="range"
            min={spec.min!}
            max={spec.max!}
            step={stepFor(spec)}
            value={Math.min(spec.max!, Math.max(spec.min!, n))}
            onChange={(e) => set(spec.type === 'int' ? Math.round(Number(e.target.value)) : Number(e.target.value))}
            className="h-1 w-full accent-accent"
            aria-label={`${spec.label} slider`}
            data-testid={`param-slider-${spec.name}`}
          />
        )}
      </div>
    )
  } else if (spec.type === 'bool') {
    control = (
      <input
        type="checkbox"
        data-testid={`param-${spec.name}`}
        checked={Boolean(value)}
        onChange={(e) => set(e.target.checked)}
        className="h-4 w-4 accent-accent"
      />
    )
  } else if (spec.type === 'choice') {
    control = (
      <select
        data-testid={`param-${spec.name}`}
        className={`${inputCls} max-w-[9rem]`}
        value={String(value)}
        onChange={(e) => {
          const c = spec.choices?.find((x) => String(x) === e.target.value)
          if (c !== undefined) set(c)
        }}
      >
        {(spec.choices ?? []).map((c) => (
          <option key={String(c)} value={String(c)}>
            {String(c)}
          </option>
        ))}
      </select>
    )
  } else {
    control = (
      <input
        type="text"
        data-testid={`param-${spec.name}`}
        className={`${inputCls} w-32`}
        value={String(value)}
        onChange={(e) => set(e.target.value)}
      />
    )
  }

  return (
    <div className="py-1.5" data-testid={`param-row-${spec.name}`}>
      <div className="flex items-start justify-between gap-2">
        <label className="min-w-0 pt-0.5 text-xs text-fg" title={`${spec.name} (${spec.type}${spec.min !== null ? `, ${spec.min}..${spec.max}` : ''}) default ${String(spec.default)}`}>
          <span className="truncate">{spec.label}</span>
          {modified && <span className="ml-1 text-accent" title="Differs from the script's default">●</span>}
        </label>
        <div className="min-w-0 flex-1">
          <div className="flex justify-end">{control}</div>
        </div>
      </div>
    </div>
  )
}

export interface ParamsFormProps {
  schema: ParamSpecInfo[]
  overrides: ParamMap
  setParam: (name: string, v: ParamValue) => void
  resetParams: () => void
  hasScript: boolean
  noun?: string
}

/** Controls generated from a script's / strategy's PARAMS (shared by the indicator and the strategy panels). */
export function ParamsForm({ schema, overrides, setParam, resetParams, hasScript, noun = 'script' }: ParamsFormProps) {
  const modifiedCount = schema.filter((p) => isOverridden(p, overrides)).length

  return (
    <div className="px-3 py-2" data-testid="params-panel">
      <div className="flex items-center justify-between">
        <div className="text-[10px] uppercase tracking-wide text-muted">Parameters</div>
        <button
          className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          disabled={Object.keys(overrides).length === 0}
          onClick={resetParams}
          title="Remove all overrides: every parameter goes back to the script's default"
        >
          Reset to defaults{modifiedCount > 0 ? ` (${modifiedCount})` : ''}
        </button>
      </div>
      {!hasScript ? (
        <div className="py-2 text-muted">No {noun} selected.</div>
      ) : schema.length === 0 ? (
        <div className="py-2 text-muted">This {noun} defines no PARAMS.</div>
      ) : (
        <div className="divide-y divide-border/60">
          {schema.map((p) => (
            <ParamRow key={p.name} spec={p} overrides={overrides} setParam={setParam} />
          ))}
        </div>
      )}
    </div>
  )
}

/** Indicator parameters: edits are stored per script and re-run the indicator (debounced). */
export function ParamsPanel() {
  const schema = useScriptStore((s) => s.paramsSchema)
  const overrides = useScriptStore((s) => s.paramOverrides)
  const setParam = useScriptStore((s) => s.setParam)
  const resetParams = useScriptStore((s) => s.resetParams)
  const hasScript = useScriptStore((s) => s.activeScriptPath !== null)
  return <ParamsForm schema={schema} overrides={overrides} setParam={setParam} resetParams={resetParams} hasScript={hasScript} />
}

import { useCallback, useEffect, useRef, useState } from 'react'
import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'

import { Icon, type IconName } from './Icon'
import { Button, Notice, Segmented, useTip } from './index'
import { describeFailure, failureParts, failureTone, screenLine, type Failure } from '../server'

/* THE SETTINGS SHEET'S PARTS (D275, every screen inherits the scaffold; the owner: "Kit first").
 * Manage box was the first sheet built as rows of one-line settings that each open an editor, and
 * its parts lived in `BoxOps.tsx`. They are here so the next sheet is built from the same parts at
 * the same bar. Nothing in this file names a box: a screen passes labels, details and the write
 * it wants run, and keeps its own nouns. Screens import these from `./kit`, and the
 * `R2-class` row of `make kit-adoption` refuses a `bn-set-*` class outside the kit. */

import { count } from './dataRules'
export { count }

/** One write at a time, with its refusal handling and its re-read in one place. `write` runs the
 *  call and returns the answer, or null for a refusal, so a caller can close its own editor on
 *  success and leave it open on a refusal. `onChanged`, when a screen gives one, is called after a
 *  write that landed; a screen that re-reads through `afterWrite` inside the write it passes gives none.
 *  The screen supplies what is written; this knows nothing of it.
 *
 *  `held` is the in-flight flag of a sheet that is closed and mounted again: the screen keeps it above the sheet, so a
 *  sheet opened before the answer lands is still busy and sends no second write. */
export function useSheetWrite(
  onChanged?: () => void,
  held?: readonly [busy: boolean, setBusy: (on: boolean) => void],
): {
  busy: boolean
  trouble: Failure | null
  write: <T>(run: () => Promise<T>) => Promise<T | null>
} {
  const own = useState(false)
  const [busy, setBusy] = held ?? own
  const [trouble, setTrouble] = useState<Failure | null>(null)

  const write = useCallback(
    async <T,>(run: () => Promise<T>): Promise<T | null> => {
      if (busy) return null
      setBusy(true)
      setTrouble(null)
      try {
        const answer = await run()
        onChanged?.()
        return answer
      } catch (err) {
        setTrouble(describeFailure(err))
        return null
      } finally {
        setBusy(false)
      }
    },
    [busy, setBusy, onChanged],
  )

  return { busy, trouble, write }
}

/** The refusal panel: the server's sentence, then the greppable code beneath it. A write that got no answer (`failureParts`) draws its
 *  title and then its body. `children` follow the body: a press that answers the failure. */
export function SettingsTrouble({
  failure,
  compact,
  reveal,
  children,
  action,
}: {
  failure: Failure | null
  compact?: boolean
  /** Scroll the refusal into view when it arrives: it stands below a press that may sit at the foot of the sheet. */
  reveal?: boolean
  children?: ReactNode
  action?: ReactNode
}) {
  const at = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (failure !== null) at.current?.scrollIntoView({ block: 'nearest' })
  }, [failure])
  if (failure === null) return null
  const shown = (notice: ReactNode) => (reveal ? <div ref={at} className="bn-set-reveal">{notice}</div> : notice)
  /* A REFUSAL WITH ITS OWN SCREEN WORDS (`screenLine`) draws them; the server's sentence sits behind "What the server said". */
  const line = screenLine(failure)
  if (line !== failure.message) {
    return shown(
      <Notice tone={failureTone(failure)} title={line} code={failure.code} detail={failure.message} compact={compact} action={action}>
        {children}
      </Notice>,
    )
  }
  const said = failureParts(failure)
  /* `Notice` draws its body block for any truthy `children`, and an array is always truthy: an empty body would still take a box. */
  const hasBody = said.body !== null || (children !== undefined && children !== null && children !== false)
  return shown(
    <Notice tone={failureTone(failure)} title={said.title} code={failure.code} detail={failure.detail} compact={compact} action={action}>
      {hasBody ? (
        <>
          {said.body}
          {children}
        </>
      ) : null}
    </Notice>,
  )
}

/** One titled group of rows: a small head, an optional quieter note beside it, and the rows on one
 *  edge. `danger` reddens the head. The rows are `SettingsOp`s, or a component that draws one. */
export function SettingsGroup({
  title,
  note,
  danger = false,
  children,
}: {
  title: string
  /** A quieter line beside the title, about the group as a whole. */
  note?: string
  danger?: boolean
  children: ReactNode
}) {
  return (
    <section className={danger ? 'bn-set-group bn-set-group-danger' : 'bn-set-group'}>
      <h3 className="bn-label">
        {title}
        {note === undefined ? null : <span className="bn-set-group-note">{note}</span>}
      </h3>
      <div className="bn-set-ops">{children}</div>
    </section>
  )
}

/** The overview group: a head over a grid of `SettingsCensus` figures. */
export function SettingsFigures({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bn-set-group">
      <h3 className="bn-label">{title}</h3>
      <dl className="bn-set-census">{children}</dl>
    </section>
  )
}

/**
 * One setting, drawn as a row in the sheet: an icon, what the press does, the value or quantity it
 * is about, and a chevron. The detail is inside the button so it is part of the accessible name
 * ("Rename, WB1 R4"); the explicit `aria-label` supplies the comma.
 */
export function SettingsOp({
  icon,
  label,
  detail,
  said,
  busy,
  danger = false,
  expanded,
  running,
  runningLabel = 'writing…',
  chevron = true,
  disabled = false,
  why,
  onClick,
}: {
  /** Why a `disabled` row is off, shown on hover and on focus. */
  why?: string
  icon: IconName
  label: string
  detail?: string
  /** This row has nothing to do yet — the detail says why — and is not pressable. */
  disabled?: boolean
  /** The accessible name in full, where the drawn label is shorter than the sentence. */
  said?: string
  busy: boolean
  /** THIS row is the one whose write is in flight. `busy` alone only greys every row out,
   *  which is a control saying nothing while it works; this puts the ring on the one that
   *  was pressed and swaps its detail for a word. */
  running?: boolean
  /** What the detail says while `running`. A screen whose write is not a "write" names its own. */
  runningLabel?: string
  /** A row that acts where it stands, rather than opening something, draws no chevron. */
  chevron?: boolean
  danger?: boolean
  expanded?: boolean
  onClick: () => void
}) {
  const tip = useTip(why ?? '')
  /* A row that says why it is off stays focusable (`aria-disabled`), so its reason shows on keyboard focus too. */
  const explained = disabled && why !== undefined
  const row = (
    <button
      className={danger ? 'bn-set-op bn-set-op-danger' : 'bn-set-op'}
      type="button"
      aria-label={said ?? (detail === undefined ? label : `${label}, ${detail}`)}
      aria-expanded={expanded}
      aria-busy={running ? true : undefined}
      data-running={running ? 'true' : undefined}
      {...(explained ? { 'aria-disabled': true, ...tip.on } : { disabled: busy || disabled, onClick })}
    >
      <span className="bn-set-op-icon">
        {running ? <span className="bn-set-op-spin" aria-hidden="true" /> : <Icon name={icon} size={16} />}
      </span>
      <span className="bn-set-op-label">{label}</span>
      {running ? (
        <span className="bn-set-op-detail">{runningLabel}</span>
      ) : detail === undefined ? null : (
        <span className="bn-set-op-detail">{detail}</span>
      )}
      {chevron ? <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={14} className="bn-set-op-chev" /> : null}
    </button>
  )
  return (
    <>
      {row}
      {explained ? tip.tip : null}
    </>
  )
}

/** One figure in the overview grid: a label over a number. A null value draws a dash, never a
 *  zero. `note` is a quieter line under the figure and may wrap. Wrap the cells in
 *  `<dl className="bn-set-census">`. */
export function SettingsCensus({
  label,
  value,
  help,
  note,
}: {
  label: string
  /** A number, or any node for a figure that is not a count (a rule's name, a price). */
  value: number | ReactNode | null
  help?: string
  note?: ReactNode
}) {
  return (
    <div className="bn-set-census-cell" title={help}>
      <dt>{label}</dt>
      <dd>
        {value === null ? '—' : typeof value === 'number' ? value.toLocaleString() : value}
        {note === undefined ? null : <span className="bn-set-census-note">{note}</span>}
      </dd>
    </div>
  )
}

/** The frame an opened setting draws in: a way back, a title, then the screen's own editor. */
export function SettingsEditor({
  title,
  onBack,
  children,
}: {
  title: string
  onBack: () => void
  children: ReactNode
}) {
  return (
    <div className="bn-set-editor">
      <button type="button" className="bn-set-back" onClick={onBack}>
        <Icon name="chevronLeft" size={14} /> All Settings
      </button>
      <h3 className="bn-set-editor-title">{title}</h3>
      {children}
    </div>
  )
}

/** One group of pickable items, in the order they are drawn. `index` is the item's own stable
 *  number, which the picker hands back. */
export type PickGroup = {
  readonly key: string
  readonly title: string
  /** `game` is the card's own game claim, for a setting whose choices differ by game. `name` is the card's name
   *  alone, for a receipt that says which card it was. */
  readonly cards: readonly { readonly index: number; readonly label: string; readonly name?: string | null; readonly departed?: boolean; readonly cid?: string | null; readonly game?: string | null }[]
}

/* THE ITEMS A SETTING REACHES, PICKED BESIDE THE ACT (D314, picked inside the sheet; the list
 * carries no ticks). It opens on the whole set; "Some cards" starts with every item picked, so
 * narrowing is unpicking. A group's check is partial while some of its items are picked.
 * `picked` is null for all, or the list of picked indices. */
export function CardPicker({
  whole,
  noun = { one: 'Card', many: 'Cards' },
  sections,
  picked,
  onChange,
}: {
  /** What the unnarrowed choice is called: "Whole box". The screen says its own noun. */
  whole: string
  /** What that choice's figure counts, where the items are not simply every card. */
  noun?: { readonly one: string; readonly many: string }
  sections: readonly PickGroup[]
  picked: readonly number[] | null
  /** `fresh` lists the indices picked anew as a set (the switch, "All", a group's own box). */
  onChange: (next: readonly number[] | null, fresh?: readonly number[]) => void
}) {
  const all = sections.flatMap((section) => section.cards.map((card) => card.index))
  const held = new Set(picked ?? [])
  const set = (next: Set<number>, fresh?: readonly number[]) => onChange(all.filter((index) => next.has(index)), fresh)
  const toggle = (indices: readonly number[], on: boolean, fresh?: readonly number[]) => {
    const next = new Set(held)
    for (const index of indices) {
      if (on) next.add(index)
      else next.delete(index)
    }
    set(next, fresh)
  }
  return (
    <div className="bn-set-picker">
      <Segmented
        label="Cards to include"
        value={picked === null ? 'all' : 'some'}
        options={[
          { value: 'all', label: `${whole}, ${count(all.length, noun.one, noun.many)}` },
          { value: 'some', label: 'Some Cards' },
        ]}
        onChange={(next) => onChange(next === 'all' ? null : all, all)}
      />
      {picked === null ? null : (
        <>
          <div className="bn-set-picker-bar">
            <span className="bn-set-picker-count" aria-live="polite">
              {picked.length} of {all.length} picked
            </span>
            <Button size="sm" variant="quiet" onClick={() => onChange(all, all)}>
              All
            </Button>
            <Button size="sm" variant="quiet" onClick={() => onChange([])}>
              None
            </Button>
          </div>
          <ul className="bn-set-picker-list">
            {sections.map((section) => {
              const indices = section.cards.map((card) => card.index)
              const n = indices.filter((index) => held.has(index)).length
              return (
                <li key={section.key} className="bn-set-picker-group" data-group={section.key}>
                  <label className="bn-check bn-set-picker-head">
                    <input
                      type="checkbox"
                      checked={n > 0 && n === indices.length}
                      ref={(node) => {
                        if (node !== null) node.indeterminate = n > 0 && n < indices.length
                      }}
                      aria-label={`All of ${section.title}`}
                      onChange={(event) => toggle(indices, event.target.checked, event.target.checked ? indices : undefined)}
                    />
                    <span>{section.title}</span>
                  </label>
                  <ul>
                    {section.cards.map((card) => (
                      <li key={card.index}>
                        <label className="bn-check bn-set-picker-card">
                          <input
                            type="checkbox"
                            checked={held.has(card.index)}
                            onChange={(event) => toggle([card.index], event.target.checked)}
                          />
                          <span>{card.label}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

/** An on/off switch: a checkbox with the switch role, painted by `.bn-switch-input` (kit.css). */
export function Switch({
  checked,
  onChange,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'checked' | 'onChange' | 'type' | 'role' | 'disabled'> & {
  readonly checked: boolean
  readonly onChange: (next: boolean) => void
}) {
  return (
    <input
      {...rest}
      className={['bn-switch-input', className].filter(Boolean).join(' ')}
      type="checkbox"
      role="switch"
      aria-checked={checked}
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
  )
}

/** A checkbox with its label, painted by `.bn-check` (kit.css). The label is the accessible name. */
export function Checkbox({
  checked,
  onChange,
  children,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'checked' | 'onChange' | 'type' | 'children'> & {
  readonly checked: boolean
  readonly onChange: (next: boolean) => void
  readonly children: ReactNode
}) {
  return (
    <label className="bn-check">
      <input {...rest} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

/** A short text field set in a line of words, as in "At most [ ] of each", painted by `.bn-inline-field` (kit.css). */
export function InlineField({
  before,
  after,
  value,
  onChange,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  readonly before?: ReactNode
  readonly after?: ReactNode
  readonly value: string
  readonly onChange: (next: string) => void
}) {
  return (
    <label className="bn-inline-field">
      {before}
      <input
        name="bn-input"
        {...rest}
        className={['bn-input', className].filter(Boolean).join(' ')}
        type="text"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {after}
    </label>
  )
}

/** A one-value field that grows to show the whole value, for a list that runs past the field's width: what is about to
 *  be saved is read whole. Enter adds no line, as in a one-line field. The mirror behind the box holds the same words,
 *  and it sets the height. */
export function WrapInput({
  value,
  onChange,
  className,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'rows' | 'onKeyDown' | 'disabled'> & {
  readonly value: string
  readonly onChange: (next: string) => void
}) {
  return (
    <div className={['bn-wrapfield', className].filter(Boolean).join(' ')} data-value={value}>
      <textarea
        {...rest}
        className={['bn-input', className].filter(Boolean).join(' ')}
        rows={1}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault()
        }}
      />
    </div>
  )
}

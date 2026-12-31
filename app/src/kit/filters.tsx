import { useId, useRef, useState } from 'react'
import type { MutableRefObject, ReactNode, RefObject } from 'react'

import { Icon } from './Icon'
import { Button, FailureNotice, IconButton, Pill } from './index'
import { Popover, Sheet } from './overlay'
import { atRest, restPicks } from './viewState'
import { Count, FilterChips, FilterCount, SortControl, countText, type FilterFacet, type FilterValue, type SortOption, type SortValue } from './data'
import { SearchField } from '../SearchField'
import './filters.css'

/* THE ONE FILTER BAR (FLT-15, and the owner's gripes: game-then-set-then-rarity locked in one
 * order on Inventory, and Orders' filters "aren't even the same widths"). `kit/data.tsx`
 * already builds the pieces this composes — `Select`, `FilterChips`, `FilterCount`,
 * `SortControl`, one control height, the kit's own panel, never the OS menu. This file is the
 * ONE PLACE a screen puts them together, so a screen built tomorrow gets a filter bar by
 * calling `FilterBar` once rather than inventing its own toolbar row (FLT-24: five controls of
 * four widths in four rows).
 *
 * FilterBar DRAWS "N of M" BY CONSTRUCTION (FLT-13): `count` is a required prop, and the
 * `FilterCount` line under the controls is always drawn, unless `count.quietAtRest` is set and
 * nothing narrows the list. The words
 * after "filtered by" are built here, from the facets, the search and the hide toggle, so a
 * caller never writes that sentence a second time. The line is also the bar's ONE clear-all:
 * `FilterChips`' own "Clear all" is not drawn inside a FilterBar (filters.css), so two clear
 * presses never sit side by side, and its reserved slot leaves no blank band in the sheet.
 *
 * ONE LINE, AT EVERY WIDTH (the owner, 2026-09-24, D270): "i question whether
 * they deserve all that real estate frankly it's egregious i imagined we had a plan to tighten
 * them up immensely". A filter bar is search plus one "Filters" trigger with a count badge.
 * Every facet, the sort and the hide toggle live behind that one press — never inline, at any
 * width. This SUPERSEDES the bar's earlier width-driven layout (a container query that showed
 * every facet inline above 480px of the bar's own width, and folded them below it): that
 * inline row is gone, in every direction, not only the narrow one.
 *
 * `compact` PICKS THE OVERLAY, NEVER WHETHER THERE IS ONE (default `'popover'`,
 * D270): `'popover'` opens a small floating panel anchored to the trigger (`kit/overlay`'s
 * `Popover`), the shape a desk press expects. `'sheet'` opens the kit's `Sheet` instead — a
 * phone's own thumb reach, which `BoxBrowse` (the inventory lane) passes explicitly
 * (`compact={phone ? 'sheet' : 'popover'}`) because a floating panel is the wrong shape once a
 * screen is phone width. No caller needs a third value: nothing here reads `matchMedia` or a
 * container query any more — the CALLER decides the shape, once, from what it already knows
 * about its own width. */

export type FilterBarSearch = {
  readonly query: string
  readonly onChange: (next: string) => void
  readonly placeholder?: string
  readonly label?: string
  /** `useSearch`'s `loading`: the answer on screen is not yet the answer to the text. */
  readonly loading?: boolean
  /** `useSearch`'s `failure`, drawn under the controls in the kit's one failure shape. */
  readonly failure?: { readonly code: string; readonly message: string; readonly kind?: 'refusal' | 'retry' } | null
  /** Ask again (`useSearch`'s `reload`), offered when the failure may pass on a second press. */
  readonly onRetry?: () => void
  /** Enter in the field, with text in it: a follow-up question of the answer. No button, no
   *  hint line (`SearchField`'s `onEnter`). */
  readonly onEnter?: (text: string) => void
  /** The field's input element, for a caller that hands focus back to it. */
  readonly inputRef?: MutableRefObject<HTMLInputElement | null>
}

export type FilterBarSort<K extends string = string> = {
  readonly options: readonly SortOption<K>[]
  readonly value: SortValue<K>
  readonly onChange: (next: SortValue<K>) => void
  readonly label?: string
  /** The screen's own resting order. The phone trigger's badge counts the sort only when it
   *  differs from this. Defaults to the first option in its first direction. */
  readonly defaultValue?: SortValue<K>
}

export type FilterBarHide = {
  readonly checked: boolean
  readonly onChange: (next: boolean) => void
  readonly label: string
  readonly count?: number
  /** There is nothing this could hide (`HideToggle`'s `empty`). */
  readonly empty?: boolean
  /** The screen's resting state. Hide sold is ON at rest (D132), so its badge, its Clear and
   *  the count line's "filtered by" words all skip it while it stays `true`: only a change from
   *  this value is marked. Default `false`. */
  readonly defaultChecked?: boolean
}

export type FilterBarCount = {
  readonly shown: number
  readonly total: number
  readonly noun?: { readonly one: string; readonly many: string }
  /** The caller already says the total elsewhere (the search placeholder): draw the line only
   *  once something narrows the list, where it carries the "filtered by" words and the clear. */
  readonly quietAtRest?: boolean
  /** A screen whose narrow column (under 560px) has no room for the line leaves it out there. A line that holds rows
   *  back (`aside`), or has shown them, is drawn at every width: it holds the only press for them. */
  readonly wideOnly?: boolean
  /** A screen whose line can be long passes this: in a column under 1100px the line takes a row of its own. Decide it
   *  from the list's data, not from the view's picks, so a press never moves the row. */
  readonly ownRow?: boolean
  /** The one card a multi-card search is narrowed to (`FilterCount`'s `card`). While set, the
   *  line leads with the card, the typed search text drops out of its "filtered by" words
   *  (the card stands for it), and Show All (`onShowAll`) takes Clear's place. */
  readonly card?: { readonly name: string; readonly onShowAll: () => void }
  /** Rows the resting view leaves out that no facet names; `count` is how many, shown or not, and 0 draws nothing
   *  (a screen whose empty state says them passes it). While they are left out, the line says `count` and `words`
   *  after "N of M" and draws `press`, which shows them. Once `shown`, `undo` stands in that place and leaves them out
   *  again, as Clear does. The line keeps the room of the first sentence, so a second press at the same point works. */
  readonly aside?: {
    readonly count: number
    readonly words: string
    readonly press: string
    readonly undo: string
    readonly shown: boolean
    readonly onChange: (shown: boolean) => void
  }
  /** Ask which card (`FilterCount`'s `onAsk`). Pass it only while the search matches several. */
  readonly onAsk?: () => void
  /** The count line's element: the anchor of a panel opened under it. */
  readonly lineRef?: RefObject<HTMLParagraphElement | null>
}

export type FilterBarProps<K extends string = string> = {
  readonly facets: readonly FilterFacet[]
  readonly value: FilterValue
  readonly onChange: (next: FilterValue) => void
  readonly count: FilterBarCount
  readonly search?: FilterBarSearch
  readonly sort?: FilterBarSort<K>
  /** One hide toggle, or several (Orders: unpullable and unknown). */
  readonly hide?: FilterBarHide | readonly FilterBarHide[]
  /** A screen's own control, drawn beside the search at every width: the rail's collapse
   *  press, a reload. One control, not a toolbar. */
  readonly beside?: ReactNode
  /** A screen's own press for the rows the count counts (Orders' Walk), drawn after the Filters
   *  trigger and just before the count line. The count is last, so a count that changes width
   *  moves nothing. One control, not a toolbar. */
  readonly action?: ReactNode
  /** The group's own label, for the facet row and the phone sheet's title. Defaults to
   *  "Filters". */
  readonly label?: string
  /** WHICH OVERLAY the "Filters" trigger opens — never whether it opens one
   *  (D270, the owner, 2026-09-24): `'popover'` (the default) is a small panel anchored to
   *  the trigger, right for a desk press. `'sheet'` is the kit's full sheet, right for a
   *  phone's thumb reach — pass it explicitly when the screen already knows its own width is
   *  phone-sized (`compact={phone ? 'sheet' : 'popover'}`, the inventory lane's own call). */
  readonly compact?: 'popover' | 'sheet'
  /** A write is in flight: the trigger cannot be pressed and an open overlay closes. The one
   *  home for a screen's own busy gate, so no caller hand-rolls a second. */
  readonly disabled?: boolean
  readonly className?: string
}

/** The words `FilterCount` reads after "filtered by": one per PICKED option the facet really
 *  has, across every facet, in the order `facets` is given in. A value no option carries (a
 *  hand-edited URL) is never a word here. */
function facetWords(facets: readonly FilterFacet[], value: FilterValue): string[] {
  const words: string[] = []
  for (const facet of facets) {
    for (const picked of value[facet.key] ?? []) {
      const option = facet.options.find((one) => one.value === picked)
      if (option === undefined) continue
      words.push(typeof option.label === 'string' ? option.label : (option.text ?? option.value))
    }
  }
  return words
}

function activeFacetCount(facets: readonly FilterFacet[], value: FilterValue): number {
  return facets.filter((facet) => !atRest(facet, value[facet.key])).length
}

function sortAtRest<K extends string>(sort: FilterBarSort<K>): SortValue<K> | null {
  if (sort.defaultValue !== undefined) return sort.defaultValue
  const first = sort.options[0]
  return first === undefined ? null : { key: first.key, dir: first.first ?? 'desc' }
}

function FiltersAndSort<K extends string>({
  facets,
  value,
  onChange,
  sort,
  hide,
  label,
}: {
  readonly facets: readonly FilterFacet[]
  readonly value: FilterValue
  readonly onChange: (next: FilterValue) => void
  readonly sort?: FilterBarSort<K>
  readonly hide: readonly FilterBarHide[]
  readonly label: string
}) {
  return (
    <>
      {facets.length > 0 ? <FilterChips facets={facets} value={value} onChange={onChange} label={label} /> : null}
      {sort === undefined ? null : <SortControl options={sort.options} value={sort.value} onChange={sort.onChange} label={sort.label} />}
      {hide.map((one) => (
        <HideToggle key={one.label} checked={one.checked} onChange={one.onChange} count={one.count} empty={one.empty}>
          {one.label}
        </HideToggle>
      ))}
    </>
  )
}

export function FilterBar<K extends string = string>({
  facets,
  value,
  onChange,
  count,
  search,
  sort,
  hide: hideProp,
  beside,
  action,
  label = 'Filters',
  compact = 'popover',
  disabled = false,
  className,
}: FilterBarProps<K>) {
  const id = useId().replace(/:/g, '')
  const hides: readonly FilterBarHide[] = hideProp === undefined ? [] : Array.isArray(hideProp) ? hideProp : [hideProp as FilterBarHide]
  const [overlayOpen, setOverlayOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const active = activeFacetCount(facets, value)

  const rest = sort === undefined ? null : sortAtRest(sort)
  const sortMoved = sort !== undefined && rest !== null && (sort.value.key !== rest.key || sort.value.dir !== rest.dir)
  const hidesMoved = hides.filter((one) => one.checked !== (one.defaultChecked ?? false))
  const hideMoved = hidesMoved.length > 0
  /* The badge on the compact trigger: what inside the SHEET differs from the screen at rest.
   *  A Hide sold that is on because it is on by default is not a change (D132). */
  const badge = active + (sortMoved ? 1 : 0) + hidesMoved.length

  const typed = search?.query.trim() ?? ''
  /* THE COUNT LINE NAMES EVERYTHING THAT NARROWS THE LIST: each picked option, the search's
   *  own words, and a hide toggle while it hides at least one row, unless it sits at its
   *  `defaultChecked` (a resting state is not a narrowing the reader chose). */
  const words = [
    ...facetWords(facets, value),
    ...(typed === '' ? [] : [`“${typed}”`]),
    ...hides.filter((one) => one.checked && !(one.defaultChecked ?? false) && (one.count ?? 1) > 0).map((one) => one.label),
  ]
  const aside = count.aside
  const leftOut = aside !== undefined && !aside.shown && aside.count > 0 ? aside : null
  const offer =
    aside === undefined || aside.count === 0
      ? undefined
      : {
          label: aside.shown ? aside.undo : aside.press,
          onPress: () => aside.onChange(!aside.shown),
          held: { shown: count.shown - (aside.shown ? aside.count : 0), also: `${countText(aside.count)} ${aside.words}` },
        }
  const omitNarrow = count.wideOnly === true && leftOut === null && aside?.shown !== true
  const clearable = active > 0 || typed !== '' || hideMoved
  const clearAll = () => {
    onChange(Object.fromEntries(facets.map((facet) => [facet.key, restPicks(facet)])))
    if (typed !== '') search?.onChange('')
    for (const one of hidesMoved) one.onChange(one.defaultChecked ?? false)
    if (aside?.shown === true) aside.onChange(false)
  }

  return (
    <div className={['bn-filterbar', count.ownRow === true ? 'bn-filterbar-countrow' : null, className].filter(Boolean).join(' ')} data-bn-filterbar>
      <div className="bn-filterbar-controls">
        {search === undefined && beside === undefined ? null : (
          <div className="bn-filterbar-lead">
            {search === undefined ? null : (
              <div className="bn-filterbar-search">
                <SearchField
                  persona="owner"
                  value={search.query}
                  onChange={search.onChange}
                  placeholder={search.placeholder}
                  label={search.label}
                  onEnter={search.onEnter}
                  inputRef={search.inputRef}
                  controlHeight="bar"
                  busy={search.loading === true}
                />
              </div>
            )}
            {beside === undefined ? null : <div className="bn-filterbar-beside">{beside}</div>}
          </div>
        )}

        {/* ONE LINE, ALWAYS: one trigger, one overlay (D270). No wide inline
            row exists any more, at any width. */}
        {facets.length > 0 || sort !== undefined || hides.length > 0 ? (
          <div className="bn-filterbar-compact">
            <IconButton
              ref={trigger}
              icon="filter"
              label={label}
              /* The badge is aria-hidden (D313: its arrival moves nothing, kit.css), so the
                 active count only reaches a screen reader through `name` — round 2's own
                 finding: before IconButton, the count sat in the button's own text. */
              name={badge > 0 ? `${label}, ${badge} on` : label}
              badge={badge > 0 ? badge : undefined}
              /* Sized to the field beside it through the SAME inline `style` IconButton already
                 merges a caller's `style` into — never a CSS override (FLT-24), the same pattern
                 `SortControl`'s own direction button uses. Without it the trigger sat at its
                 default (smaller) size: 28px beside a 34px search field, under the 40px thumb
                 floor at 390 (the orders lane's own finding, ux/orders 555d6b62). */
              style={{ width: 'var(--bn-control-h)', height: 'var(--bn-control-h)' }}
              className="bn-filterbar-trigger"
              aria-haspopup="dialog"
              aria-expanded={overlayOpen && !disabled}
              disabled={disabled}
              onClick={() => setOverlayOpen(true)}
            />
            {compact === 'sheet' ? (
              <Sheet open={overlayOpen && !disabled} onClose={() => setOverlayOpen(false)} title={label} icon="filter">
                <div className="bn-filterbar-sheet-body" id={`${id}-sheet`}>
                  <FiltersAndSort facets={facets} value={value} onChange={onChange} sort={sort} hide={hides} label={label} />
                </div>
              </Sheet>
            ) : (
              <Popover open={overlayOpen && !disabled} onClose={() => setOverlayOpen(false)} anchor={trigger} label={label} className="bn-filterbar-popover">
                <div className="bn-filterbar-sheet-body" id={`${id}-sheet`}>
                  <FiltersAndSort facets={facets} value={value} onChange={onChange} sort={sort} hide={hides} label={label} />
                </div>
              </Popover>
            )}
          </div>
        ) : null}
        {action === undefined || action === null ? null : <div className="bn-filterbar-action">{action}</div>}
      </div>

      {search?.failure === undefined || search.failure === null ? null : (
        <FailureNotice failure={search.failure} title="The search did not answer." onRetry={search.onRetry} retryLabel="Try Again" compact />
      )}

      {count.quietAtRest === true && words.length === 0 && offer === undefined && count.shown === count.total ? null : (
        <FilterCount
          shown={count.shown}
          total={count.total}
          noun={count.noun}
          filters={count.card === undefined || typed === '' ? words : words.filter((word) => word !== `“${typed}”`)}
          onClear={clearable ? clearAll : undefined}
          card={count.card?.name}
          onShowAll={count.card?.onShowAll}
          onAsk={count.onAsk}
          also={leftOut === null ? undefined : `${countText(leftOut.count)} ${leftOut.words}`}
          offer={offer}
          lineRef={count.lineRef}
          className={omitNarrow ? 'bn-filtercount-wideonly' : undefined}
        />
      )}
    </div>
  )
}

/* ============================================================================================
 * HideToggle — one control for "hide or show a kind of row" (FLT-16: a black pill, a 13px
 * checkbox and a dimming chip were three shapes for the same idea on three screens).
 *
 * QUIET (the filtering review, round 2): the pressed `Chip` filled the whole pill black in
 * light and white in dark, the heaviest object in any bar it sat in, for a state that is on by
 * default on Inventory (D132). This is a field-edged control of the bar's own height, with a
 * small check mark that fills with the accent when on — the same mark the pick list's
 * multi-choice rows draw. Its name is its words and its count ("Hide sold 8"); its state is
 * `aria-pressed` alone, never also a word in the name.
 * ============================================================================================ */

export function HideToggle({
  checked,
  onChange,
  count,
  empty,
  note,
  block,
  children,
  className,
}: {
  readonly checked: boolean
  readonly onChange: (next: boolean) => void
  /** How many rows this hides, drawn on the control itself (FLT-16: "with no count" was the
   *  defect on Orders' checkbox). Omit when the count is not yet known, or when a zero would say nothing beside a
   *  press that still hides rows elsewhere. */
  readonly count?: number
  /** There is nothing this could hide: it stands off, says so and draws no figure. A caller whose `count` is the rows
   *  hidden right now says this itself, since that count can be zero with rows still to hide. */
  readonly empty?: boolean
  /** Words at the row's end, where a bare count does not say what the press does. */
  readonly note?: ReactNode
  /** A row of a list: the whole width, the words at its start, a long one cut with the whole in the title. */
  readonly block?: boolean
  readonly children: ReactNode
  readonly className?: string
}) {
  const why = useId()
  const nothing = empty ?? (count === 0 && !checked)
  return (
    <button
      type="button"
      className={['bn-hidetoggle', block === true ? 'bn-hidetoggle-block' : '', className].filter(Boolean).join(' ')}
      title={block === true && typeof children === 'string' ? children : undefined}
      aria-pressed={nothing ? false : checked}
      aria-describedby={nothing ? why : undefined}
      disabled={nothing}
      onClick={() => onChange(!checked)}
    >
      <span className="bn-hidetoggle-mark" aria-hidden="true">
        <Icon name="check" size={11} strokeWidth={3} />
      </span>
      <span className="bn-hidetoggle-label">{children}</span>
      {nothing || count === undefined ? null : <span className="bn-hidetoggle-count bn-live-count">{Number.isFinite(count) ? Math.round(count).toLocaleString('en-US') : '—'}</span>}
      {/* The description, and out of the name: the toggle is still called by its own words. */}
      {nothing ? (
        <span className="bn-hidetoggle-why" id={why} aria-hidden="true">
          Nothing to hide
        </span>
      ) : null}
      {note === undefined ? null : <span className="bn-hidetoggle-note">{note}</span>}
    </button>
  )
}

/* ============================================================================================
 * FactFilter — one trigger whose list states a fact about many rows at once, and the facts in
 * force beside it, each with its own remove. It draws what it is given: the caller derives the
 * choices and their reach. A press on a choice keeps the list open.
 * ============================================================================================ */

export type FactChoice = { readonly key: string; readonly label: string; readonly note: ReactNode; readonly onPick: () => void }

export function FactFilter({
  label,
  ask,
  hint,
  none,
  groups,
  facts,
  disabled = false,
}: {
  /** The trigger's word and the list's name. */
  readonly label: string
  readonly ask: string
  readonly hint: string
  /** Said where no choice is left. */
  readonly none: string
  readonly groups: readonly { readonly label: string; readonly choices: readonly FactChoice[] }[]
  readonly facts: readonly { readonly key: string; readonly lead: string; readonly text: string; readonly onRemove: () => void }[]
  readonly disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLDivElement>(null)
  /* The pressed choice leaves the list, so focus moves to the panel before it goes. */
  const pick = (choice: FactChoice) => {
    body.current?.closest<HTMLElement>('[data-bn-overlay]')?.focus()
    choice.onPick()
  }
  return (
    <div className="bn-factfilter">
      <Button
        ref={trigger}
        iconRight="chevronDown"
        aria-haspopup="dialog"
        aria-expanded={open && !disabled}
        disabled={disabled}
        onClick={() => setOpen((up) => !up)}
      >
        {label}
        {facts.length === 0 ? null : <Count value={facts.length} />}
      </Button>
      {facts.map((fact) => (
        <Pill key={fact.key} onRemove={fact.onRemove} removeLabel={`Remove ${fact.text}`} title={fact.text}>
          <b>{fact.lead}:</b> {fact.text}
        </Pill>
      ))}
      <Popover open={open && !disabled} onClose={() => setOpen(false)} anchor={trigger} label={label} className="bn-factfilter-pop">
        <div ref={body} className="bn-factfilter-body">
          <p className="bn-factfilter-ask">{ask}</p>
          <p className="bn-factfilter-hint">{hint}</p>
          {groups.length === 0 ? <p className="bn-factfilter-hint">{none}</p> : null}
          {groups.map((group) => (
            <div key={group.label} className="bn-factfilter-group" role="group" aria-label={group.label}>
              <span className="bn-factfilter-field">{group.label}</span>
              {group.choices.map((choice) => (
                <HideToggle key={choice.key} checked={false} onChange={() => pick(choice)} note={choice.note} block>
                  {choice.label}
                </HideToggle>
              ))}
            </div>
          ))}
        </div>
      </Popover>
    </div>
  )
}

/* ============================================================================================
 * SortHeader — a table column that sorts itself, the active one marked (FLT-19: "every header
 * carries a chevron; only `aria-sort` tells which column is active").
 *
 * IT IS THE `<th>` ITSELF, with the press inside it. `aria-sort` belongs on the column header
 * (WAI-ARIA: the `columnheader` role), never on a button, where axe calls it an attribute the
 * role does not support. Only the ACTIVE column carries it.
 * ============================================================================================ */

export function SortHeader<K extends string>({
  sortKey,
  value,
  onChange,
  first = 'desc',
  align = 'start',
  rest,
  grid = false,
  children,
  className,
}: {
  readonly sortKey: K
  readonly value: SortValue<K>
  /** A sort press RE-SORTS AT ONCE (FLT-01, amending D296's freeze during a walk to the sort
   *  toggle only — the freeze still stops a SALE from re-ranking the list, never a press the
   *  owner made on purpose). */
  readonly onChange: (next: SortValue<K>) => void
  /** The direction this column starts in on its first press: a name reads A to Z (`asc`), a
   *  price or a date the largest first (`desc`, the default) — `SortOption.first`'s rule. */
  readonly first?: 'asc' | 'desc'
  readonly align?: 'start' | 'end'
  /** A THREE-STATE CYCLE: given, a press on the active column's second direction returns to this
   *  value (the list's default order) instead of flipping back, so the cycle is first direction,
   *  the other direction, then `rest`. Omitted, a press flips the direction (the two-state cycle). */
  readonly rest?: SortValue<K>
  /** GRID-CAPTION MODE, for a `display: grid` caption row (give that row `role="row"`): the cell is a
   *  `columnheader` span, not a `<th>`, it carries `aria-sort` always (`none` when inactive), the
   *  press is the caption's own type at the thumb floor, and the direction mark has its slot at all
   *  times and draws only while active, so a press moves and resizes nothing (D313). */
  readonly grid?: boolean
  readonly children: ReactNode
  readonly className?: string
}) {
  const active = value.key === sortKey
  const dir = active ? value.dir : undefined
  /* Already the active column: flip its direction, or leave the cycle at `rest`. Any other column: its own first direction. */
  const press = (): void => {
    if (!active) onChange({ key: sortKey, dir: first })
    else if (rest !== undefined && value.dir !== first) onChange(rest)
    else onChange({ key: sortKey, dir: value.dir === 'desc' ? 'asc' : 'desc' })
  }
  const sorted = dir === undefined ? (grid ? 'none' : undefined) : dir === 'asc' ? 'ascending' : 'descending'
  const classes = ['bn-sortth-cell', align === 'end' ? 'bn-sortth-cell-end' : '', className].filter(Boolean).join(' ')
  const button = (
    <button
      type="button"
      className={['bn-sortth', align === 'end' ? 'bn-sortth-end' : '', grid ? 'bn-sortth-grid' : ''].filter(Boolean).join(' ')}
      data-active={active ? 'true' : undefined}
      onClick={press}
    >
      <span className="bn-sortth-label">
        {children}
        {grid ? <span className="bn-sortth-box" aria-hidden="true" /> : null}
      </span>
      {grid ? (
        <span className="bn-sortth-mark">{active ? <Icon name={dir === 'asc' ? 'chevronUp' : 'chevronDown'} size={12} /> : null}</span>
      ) : (
        <Icon name={dir === 'asc' ? 'chevronUp' : 'chevronDown'} size={12} className="bn-sortth-icon" />
      )}
    </button>
  )
  return grid ? (
    <span role="columnheader" className={classes} aria-sort={sorted}>
      {button}
    </span>
  ) : (
    <th scope="col" className={classes} aria-sort={sorted}>
      {button}
    </th>
  )
}

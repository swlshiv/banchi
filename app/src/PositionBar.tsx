import { useEffect, useRef, useState, type CSSProperties } from 'react'

import type { Place, SectionDetail } from './types'
import {
  clamp,
  nonEmptySections,
  sectionBlankSentence,
  sectionDepthOf,
  sectionMarkOf,
  sentenceOf,
  sentencePartsOf,
  rulerTicksOf,
  spansOf,
} from './position'
import { isDeparted } from './server'
import type { Persona } from './position'
import './PositionBar.css'

/* Where a card sits: its section, drawn as a ruler that marks the card, and the box's sections
 * on either side of it.
 *
 * THE OWNER'S RULING, 2026-09-23, AMENDS D155 (D260). The ruler
 * uses SECTION NUMBERS THROUGHOUT: its two ends are card 1 and the section's last card, the same
 * count the caption and the big numeral use. The box-wide bounds it wrote before were a second
 * scale on one instrument (LOC-04). It MARKS THE EXACT CARD: the card's own cell is filled and the
 * pin stands at the cell's centre, where D155's fill counted the cards passed and its caret sat on
 * the middle of a chip (LOC-05). It SHOWS THE SECTIONS BEFORE AND AFTER: the strip under it is
 * one chip per section, numbered where the chip has room, with this section's chip marked.
 *
 * CARD 1 IS AT THE FAR BACK, AND BOTH DRAWINGS SAY SO. The owner's words: the card closest to
 * the body is the last card and the one all the way at the back is the first. So the left end
 * of both scales is `back` and the right end is `front`, written once under the strip.
 *
 * THE HEIGHT IS DECIDED BY THE PROP AND THE PAINT BY THE CARD'S STATE (D313). The zoom block is
 * mounted whenever `sectionDepth` is on, never on whether the depth RESOLVED, so every owner
 * state renders the identical DOM at the identical height, a departed copy included.
 *
 * Nothing here decides where a divider is: every width and percentage comes off numbers the
 * server sent. `persona` picks the density and what the strip measures. The Fulfiller's strip is
 * the card's SECTION, the same measure as his caption (`Position 13 of 36`), so the mark stands
 * where the words say. He never turns the section ruler on, and every rule this file's stylesheet
 * adds is scoped to `.position-bar-owner` or to `[data-depth]`.
 */

export type PositionBarProps = {
  place: Place

  /** Defaults to the owner, so a missing prop cannot hand the Fulfiller's density to a dense
   *  table. */
  persona?: Persona

  /** The box's real spans, from `GET /boxes`. Optional, and the picture is honest without it:
   *  the strip then draws the sections before, this section, and the sections after. */
  sections?: readonly SectionDetail[]

  /** Draw the section ruler above the box strip. Off by default; the Fulfiller's view never
   *  turns it on. An undeclared box gets the ruler too: its one section is the whole box. */
  sectionDepth?: boolean
}

export function PositionBar({
  place,
  persona = 'owner',
  sections,
  sectionDepth = false,
}: PositionBarProps) {
  /* F9 (the owner's report, 2026-09-27): THE RULER HIDES AN EMPTY SECTION. `sections` also
     reaches `BoxOps.tsx:BoxIdentity`'s own box-header track through the same `spansOf`, and
     that reading filters too, with its own `nonEmptySections` call keyed to the walk's
     selected row rather than to a `Place`. The Shelf view (`BoxShelf.tsx`, `?view=shelf`),
     Capture's own picker and the section move targets are the ones that stay untouched: none
     of the three reads `sections_detail` through `spansOf` at all. So the filter here is
     applied to the copy handed to THIS component's own `spansOf` call, never inside `spansOf`
     itself, and only under `sectionDepth`: the one mode that draws the strip, the caption and
     the ruler. `nonEmptySections` never drops the section the card being drawn stands in, or
     left from. */
  const visibleSections = sectionDepth && sections !== undefined ? nonEmptySections(place, sections) : sections
  /* His strip is one section, end to end: a box strip under a section count marks two different places. */
  const inSection = persona === 'fulfiller' && !sectionDepth && place.section !== null
  const spans = inSection
    ? [{ start: 1, end: 1, current: true, section: place.section }]
    : spansOf(place, visibleSections)
  const sentence = sentenceOf(place, persona)
  const parts = sentencePartsOf(place, persona)
  const depth = sectionDepth ? sectionDepthOf(place) : null
  const sectionSentence = sectionDepth
    ? (depth?.sentence ?? sectionBlankSentence(place, persona))
    : null
  const gone = isDeparted(place)

  /* WITH THE RULER THE STRIP HAS NO CAPTION (the owner's call, D310): the header
     already says `Section N`, and the chips say the rest. Without the ruler the caption is the
     card's own `Card 5 of 12`. */
  const boxCaption = parts.main
  const boxDetail = sectionDepth ? null : parts.detail

  /* Drawn only when the server said where the card is. The clamp is for layout, not truth. */
  const marker =
    place.fraction === null ? null : inSection ? sectionMarkOf(place) : clamp(place.fraction * 100, 0, 100)

  /* WHERE THE MARK WAS STANDING WHEN IT LOST ITS PLACE (D313). The sale nulls `fraction` in the
     same render that adds `data-gone`, and an absolutely positioned mark with no `left` snaps to
     the far end of the track, so it would teleport and only then fade. These refs are read ONLY
     on the way out. */
  const lastBox = useRef(50)
  const lastSection = useRef(50)
  if (marker !== null) lastBox.current = marker
  if (depth?.marker != null) lastSection.current = depth.marker
  const boxAt = marker ?? lastBox.current

  /* THE BAR STANDS ON THE CARD'S OWN CHIP. Chips are flex-grow with a 20px floor, so a box
     fraction of the strip's width lands on whichever chip happens to be there. With the ruler
     the bar is drawn INSIDE `.position-bar-here`, at `--pb-in`: how far across that chip the
     card's cell is. By construction, in every browser. */
  const own = spans.find((span) => span.current)
  const inChip =
    own === undefined || place.slot === null ? null : (place.slot - own.start + 0.5) / (own.end - own.start + 1)
  const lastIn = useRef(0.5)
  if (inChip !== null) lastIn.current = inChip
  const inOwnChip = sectionDepth && own !== undefined
  const boxMarker = (
    <span
      className="position-bar-marker"
      data-gone={marker === null ? 'true' : undefined}
      style={inOwnChip ? ({ '--pb-in': clamp(inChip ?? lastIn.current, 0, 1) } as CSSProperties) : { left: `${boxAt}%` }}
      aria-hidden="true"
    />
  )
  const sectionAt = depth?.marker ?? lastSection.current

  /* THE SECTION RULER NEVER PASSES ITS CONTAINER (the owner's report, 2026-09-25, box WB1 R2:
   * "sections can pass the width of their container ... only 11 show"). `PositionBar.css`
   * gives every chip a readable floor and lets the strip scroll past it rather than overflow
   * the card; what is left for here is making sure the CURRENT section is the one already in
   * view, and that a reader can tell there is more to either side.
   *
   * MEASURED, NOT ASSUMED: `data-fade-back`/`data-fade-front` are set from the track's own
   * `scrollLeft`/`scrollWidth`, so a box that fits needs no fade and one that does not gets a
   * fade only on the side that still has sections hidden past it. Re-measured on every resize
   * (a rail collapsing widens this panel) and on every place the walk lands on, since a new
   * card can change both which section is current and how many chips there are. */
  const trackRef = useRef<HTMLDivElement>(null)
  const [fade, setFade] = useState<{ back: boolean; front: boolean }>({ back: false, front: false })
  useEffect(() => {
    const el = trackRef.current
    if (el === null) return
    const measure = () => {
      const back = el.scrollLeft > 1
      const front = el.scrollLeft < el.scrollWidth - el.clientWidth - 1
      setFade((prev) => (prev.back === back && prev.front === front ? prev : { back, front }))
    }
    /* THE CURRENT CHIP SCROLLS INTO VIEW, never the track's own start — a box the owner just
       walked to at section 30 of 40 must not open scrolled to section 1. Set directly on THIS
       element's `scrollLeft` rather than `Element.scrollIntoView`, which walks every scrollable
       ANCESTOR looking for one to move — on this page that reached `.card-locations-rows`
       (harmless, it already had the row in view) and the whole document (not harmless: it
       moved `window.scrollY`, which broke `inventory.spec.ts`'s "a walk-to scrolls the walk and
       never the page"). Centering only this track's own `scrollLeft` cannot touch anything
       outside it. */
    const here = el.querySelector<HTMLElement>('.position-bar-here')
    if (here !== null) {
      const target = here.offsetLeft + here.offsetWidth / 2 - el.clientWidth / 2
      el.scrollLeft = Math.max(0, Math.min(target, el.scrollWidth - el.clientWidth))
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', measure)
      ro.disconnect()
    }
    // Re-run whenever the walk lands on a different card or a different section count.
  }, [place.label, place.section, sections?.length])

  return (
    <div
      className={`position-bar position-bar-${persona}`}
      role="img"
      /* The section scale is announced here or not at all: `role="img"` hides every descendant. */
      aria-label={sectionSentence === null ? sentence : `${sentence}, ${sectionSentence}`}
      data-place={place.label}
      data-gone={gone ? 'true' : undefined}
      data-depth={sectionDepth ? 'on' : undefined}
    >
      {/* DOM ORDER IS LOAD-BEARING AND IS NOT THE VISUAL ORDER. `inventory.spec.ts` reads the box
          track with `querySelector('.position-bar-track')`, and the section ruler carries that
          class too; only document order makes that selector return the strip. The visual order
          is done with CSS `order`. */}
      {/* WITH THE RULER, `back` AND `front` ARE WRITTEN ONCE, under the card ruler at the foot
          (D310): both strips run the same way, so one pair says it for both. */}
      {sectionDepth ? null : (
        <p className="position-bar-text position-bar-text-box">
          {boxCaption}
          {boxDetail === null ? null : <span className="position-bar-text-detail">{boxDetail}</span>}
        </p>
      )}
      <div
        className="position-bar-track"
        ref={sectionDepth ? trackRef : undefined}
        data-fade-back={sectionDepth && fade.back ? 'true' : undefined}
        data-fade-front={sectionDepth && fade.front ? 'true' : undefined}
      >
        {spans.length === 0 ? (
          <span className="position-bar-segment position-bar-segment-blank" />
        ) : (
          spans.map((span) => (
            <span
              key={`${span.start}-${span.end}`}
              className={span.current ? 'position-bar-segment position-bar-here' : 'position-bar-segment'}
              style={{ flexGrow: span.end - span.start + 1 }}
              title={span.section === null || span.section === undefined ? undefined : `Section ${span.section}`}
            >
              {/* MOUNTED EVEN WITH NOWHERE TO STAND (D313): the mark eases out on the render that
                  sells the card instead of being deleted between two frames. BEFORE THE NUMBER, so
                  the number is drawn over the mark and stays readable where they meet. */}
              {inOwnChip && span === own ? boxMarker : null}
              {/* THE SECTION NUMBERS BEFORE AND AFTER, on the strip itself. A chip too narrow for
                  its digits clips them (the stylesheet), and the chip still marks the run. */}
              {sectionDepth && span.section !== null && span.section !== undefined ? (
                <span className="position-bar-segment-num" aria-hidden="true">
                  {span.section}
                </span>
              ) : null}
            </span>
          ))
        )}
        {inOwnChip ? null : boxMarker}
      </div>

      {/* THE FULFILLER'S STRIP SAYS WHICH END IS CARD 1 TOO (the owner's orientation: the far back),
          at his 20px floor. The owner's is written once under the ruler, inside the zoom block. */}
      {persona !== 'fulfiller' ? null : (
        <p className="position-bar-ends" aria-hidden="true">
          <span className="position-bar-end-back">Back</span>
          <span className="position-bar-end-front">Front</span>
        </p>
      )}

      {!sectionDepth ? null : (
        <div className="position-bar-zoom">
          <div className="position-bar-track position-bar-sectiontrack">
            {depth === null ? null : (
              <>
                {/* THE CARD'S OWN CELL, filled: the mark sits on the card, not on the boundary
                    in front of it (LOC-05). */}
                {depth.cell === null ? null : (
                  <span
                    className="position-bar-cell"
                    style={{ left: `${depth.cell.left}%`, width: `${depth.cell.width}%` }}
                    aria-hidden="true"
                  />
                )}
                {/* THE TICKS (D310): every 5th card, every 10th darker and numbered. A number on or next to
                    the pin is left off: the chip says it. */}
                {rulerTicksOf(depth.of).map((tick) => (
                  <span
                    key={tick.card}
                    className="position-bar-tick"
                    data-major={tick.major ? 'true' : undefined}
                    style={{ left: `${tick.at}%` }}
                    aria-hidden="true"
                  >
                    {/* A number within 2 cards of the pin is left out: the chip names that place. */}
                    {tick.label && (place.card === null || Math.abs(tick.card - place.card) > 2) ? (
                      <span className="position-bar-tick-num">{tick.card}</span>
                    ) : null}
                  </span>
                ))}
                {/* SECTION NUMBERS AT BOTH ENDS (LOC-04): card 1 at the back, the last card at the
                    front, the same count as the caption above. */}
                <span className="position-bar-edge position-bar-edge-start" aria-hidden="true">{depth.firstCard}</span>
                <span className="position-bar-edge position-bar-edge-end" aria-hidden="true">{depth.lastCard}</span>
              </>
            )}
            <span
              className="position-bar-marker"
              data-gone={depth?.marker == null ? 'true' : undefined}
              style={{ left: `${sectionAt}%` }}
              aria-hidden="true"
            />
            {/* THE CARD'S NUMBER, centred on the pin and clamped inside the ruler at both ends. A
                sibling of the pin, not its child, so the clamp reads the ruler's own width. It
                eases and fades with the pin (same `left`, same `data-gone`). */}
            {depth?.marker == null || place.card === null ? null : (
              <span
                className="position-bar-chip"
                style={{ left: `clamp(var(--bn-3), ${sectionAt}%, calc(100% - var(--bn-3)))` }}
                aria-hidden="true"
              >
                {place.card}
              </span>
            )}
          </div>
          {/* RETIRED, NEVER DRAWN (the owner's Direction-B build, 2026-09-25): every fact this
              caption ever stated — the section's name, the card's count — is now said once, on
              `CardLocations.tsx`'s `RowIdentity` header. It stays computed, for `sentence`'s own
              use as part of this bar's accessible name a few lines below, but no longer rendered
              visually — which is also what fixed a real bug this round found: the ONE box this
              file's own `sectionDepthOf` cannot size (`depth === null`) always had a sentence to
              show (`sectionBlankSentence`), while an ordinary unnamed section had nothing, so
              those two states drew this bar at two different heights — caught by
              `app/tests/inventory.spec.ts`'s "every copy row draws the same bar height, located
              or not". Never rendering it at all is what makes every state the same height again,
              unconditionally, the way D313 always meant this block to be. */}
          {/* THE CARD RULER KEEPS ITS OWN BACK/FRONT (the owner's ruling, 2026-09-25: "Keep it
              on each ruler" — D260 stands). The section ruler already has its own words in
              `.position-bar-ends-row`; this is the card ruler's pair, so each of the two
              instruments orients on its own rather than sharing one row between them. NEVER
              GATED ON `depth`: D313 draws this whole block whether or not the depth resolved,
              a box the server cannot size included — gating this row alone on `depth` is what
              a real fixture in this round caught as a second per-row height disagreement. */}
          <p className="position-bar-zoom-ends" aria-hidden="true">
            <span className="position-bar-end-back">Back</span>
            <span className="position-bar-end-front">Front</span>
          </p>
        </div>
      )}
    </div>
  )
}

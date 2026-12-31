/* A DATE, SAID THE SAME WAY EVERYWHERE.
 *
 * EXTRACTED 2026-09-20, UX REVIEW FOLLOW-UP: `Revenue.tsx` padded its own "Last sold" column
 * (`5/2/2026` vs `12/13/2026` jittered the column's width) but `ProductHistory.tsx` was left
 * calling the identical bare `toLocaleDateString()` — the same defect, in a sibling file, that
 * a copy-instead-of-share always risks. `money.ts`'s own header states the reason this is a
 * separate file rather than a second copy: a second copy defeats the point of having one.
 *
 * TWO FORMATS AND NO MORE (UX review, 2026-09-23: the app drew seven). `relativeDate` is how
 * long ago something happened — `just now`, `5 minutes ago`, `yesterday`, `3 days ago` — and
 * past a week it hands over to `absoluteDate`, which is `Sep 9, 2026`: a short month, the day
 * with NO leading zero, and always the year. A screen picks one of the two. It never builds a
 * third. The full stamp a person may want on hover is `absoluteDate` too.
 *
 * `en-US` BY NAME, NOT THE RUNTIME'S LOCALE. The owner has one locale, and a formatter that
 * follows the machine made a spec true on one Mac only (see `playwright.config.ts`, which pins
 * the zone for the same reason). The ZONE still follows the runtime: a person sees their own
 * day. */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const ABSOLUTE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const CLOCK = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const CLOCK_SECONDS = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })

/** `4:12 PM`, or `—` where there is no date. THE one time-of-day format, for a moment inside
 *  today that a person will watch for (a send that went live, the check that follows it).
 *  `seconds` gives `4:12:41 PM`, for two moments that would otherwise read alike. */
export function clockTime(at: Date | string | number | null | undefined, { seconds = false }: { readonly seconds?: boolean } = {}): string {
  const when = toDate(at)
  return when === null ? '—' : (seconds ? CLOCK_SECONDS : CLOCK).format(when)
}

/** A stamp in any shape the wire sends it, as a `Date`, or null where it will not read. */
export function toDate(at: Date | string | number | null | undefined): Date | null {
  if (at === null || at === undefined) return null
  if (typeof at === 'string' && at.trim() === '') return null
  const when = at instanceof Date ? at : new Date(at)
  return Number.isNaN(when.getTime()) ? null : when
}

/** `Sep 9, 2026`, or `—` where there is no date. THE one absolute date format. */
export function absoluteDate(at: Date | string | number | null | undefined): string {
  const when = toDate(at)
  return when === null ? '—' : ABSOLUTE.format(when)
}

/** A `yyyy-mm-dd` day as `absoluteDate` prints it. Read at local noon, so a zone west of UTC does not
 *  slide the day back (a bare date parses as UTC midnight). THE one home of that read. */
export function dayDate(day: string | null | undefined): string {
  return day ? absoluteDate(`${day}T12:00:00`) : '—'
}

/** A queued card's `first_seen` as Review and Inventory both say it, `Aug 24`, and the raw string when it
 *  is not a date. A bare day is read as a local day, so it does not slip back a day west of UTC. */
export function sinceText(raw: string): string {
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00` : raw)
  if (Number.isNaN(parsed.getTime())) return raw
  return monthDay(parsed)
}

/** Whole calendar days from `when` to `now` in the runtime's zone. Counted from year, month and day, so a
 *  23 or 25 hour day is one day. THE one count of days between two moments. */
export function calendarDays(when: Date, now: Date): number {
  const day = (at: Date): number => Date.UTC(at.getFullYear(), at.getMonth(), at.getDate())
  return (day(now) - day(when)) / DAY
}

/** The days an age is said in: 0 under 24 hours, where hours are said, and `calendarDays` from there. It is 0
 *  too for 24 hours inside a 25 hour day. THE one day count of an age. */
export function ageDays(when: Date, now: Date): number {
  return now.getTime() - when.getTime() < DAY ? 0 : calendarDays(when, now)
}

/** `just now`, `5 minutes ago`, `2 hours ago`, `yesterday`, `3 days ago`; a week or more, or a
 *  moment in the future, reads as `absoluteDate`. `—` where there is no date. THE one relative
 *  format. Hours under 24; from there `yesterday` and the day counts are calendar days.
 *  `now` is a parameter so a spec can pin it. */
export function relativeDate(at: Date | string | number | null | undefined, now: Date = new Date()): string {
  const when = toDate(at)
  if (when === null) return '—'
  const elapsed = now.getTime() - when.getTime()
  if (elapsed < -MINUTE) return absoluteDate(when)
  if (elapsed < MINUTE) return 'just now'
  if (elapsed < HOUR) {
    const minutes = Math.floor(elapsed / MINUTE)
    return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  }
  const days = ageDays(when, now)
  if (days === 0) {
    const hours = Math.floor(elapsed / HOUR)
    return `${hours} hour${hours === 1 ? '' : 's'} ago`
  }
  if (days >= 7) return absoluteDate(when)
  return daysAgo(days)
}

/** `yesterday`, `3 days ago`. THE words for a count of days past. */
export function daysAgo(days: number): string {
  return days === 1 ? 'yesterday' : `${days} days ago`
}

/** `at 9:06 AM`, with the day when it was not today: `at 9:06 AM yesterday`, `at 9:06 AM 3 days ago`.
 *  THE one "at <time>[ <day>]" phrase. */
export function atClockTime(at: Date | string | number | null | undefined, now: Date = new Date()): string {
  const when = toDate(at)
  if (when === null) return `at ${clockTime(at)}`
  const day = localDay(when)
  if (day === localDay(now)) return `at ${clockTime(when)}`
  const eve = new Date(now)
  eve.setDate(eve.getDate() - 1)
  return `at ${clockTime(when)} ${day === localDay(eve) ? 'yesterday' : relativeDate(when, now)}`
}

/** `YYYY-MM-DD` in the runtime's zone: the shape `<input type="date">` and a day key use. THE one
 *  local day key; `toISOString().slice(0, 10)` is the UTC day and is wrong after dusk west of Greenwich. */
export function localDay(at: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`
}

const CENTRAL_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' })

/** `YYYY-MM-DD` on the US Central calendar, the one a run is named by (`cli/runs.py`). */
export function centralDay(at: Date): string {
  const part = Object.fromEntries(CENTRAL_DAY.formatToParts(at).map(({ type, value }) => [type, value]))
  return `${part.year}-${part.month}-${part.day}`
}

const CENTRAL_CLOCK = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })
const CENTRAL_CLOCK_SECONDS = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', second: '2-digit' })

/** `4:12 PM` on the US Central clock, the time beside a `centralDay`, with the seconds where two moments share a
 *  minute. '' where no stamp reads. */
export function centralClockTime(at: Date | string | number | null | undefined, seconds = false): string {
  const when = toDate(at)
  return when === null ? '' : (seconds ? CENTRAL_CLOCK_SECONDS : CENTRAL_CLOCK).format(when)
}

/** `localDay` of a stamp in any shape the wire sends it, or '' where no stamp reads. THE day a list sorts
 *  or groups a stamp by, the same day `absoluteDate` prints for it. */
export function stampDay(at: Date | string | number | null | undefined): string {
  const when = toDate(at)
  return when === null ? '' : localDay(when)
}

/** `YYYY-MM-DD` in UTC, for an axis of date-only values, each held as its UTC midnight: it reads the
 *  date back as written. A moment's day is `localDay`. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** `just now`, `5m ago`, `5h ago`, `2d ago`, `—` where there is no date: `relativeDate` cut to a
 *  narrow cell, counting the same days, and never a date. */
export function relativeDateShort(at: Date | string | number | null | undefined, now: Date = new Date()): string {
  const when = toDate(at)
  if (when === null) return '—'
  const elapsed = Math.max(0, now.getTime() - when.getTime())
  if (elapsed < MINUTE) return 'just now'
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m ago`
  const days = ageDays(when, now)
  return days === 0 ? `${Math.floor(elapsed / HOUR)}h ago` : `${days}d ago`
}

/** `Thursday, September 25`, or `—` where there is no date. For a screen naming today, not a
 *  stamp on a record — the year is redundant there. */
export function weekdayDate(at: Date | string | number | null | undefined): string {
  const when = toDate(at)
  return when === null ? '—' : WEEKDAY.format(when)
}
const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

/** `September 24`, or `—` where there is no date: the long month and the day, no year, for a
 *  sentence that reads "since September 24", where `absoluteDate`'s "Sep 24, 2026" reads wrong. */
export function dayMonth(at: Date | string | number | null | undefined): string {
  const when = toDate(at)
  return when === null ? '—' : DAY_MONTH.format(when)
}
const DAY_MONTH = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'long' })

/** `Aug 24`, or `—` where there is no date. Short month, numeric day, no year — for a stamp a
 *  screen already knows is within the current run of things (Review's own "since" line on a
 *  queued card). `weekOf` already built this exact formatter for its own two-date range;
 *  this is the one-date form of it, so a screen with a single stamp is not left to reach for
 *  `toLocaleDateString` on its own (R2-date). */
export function monthDay(at: Date | string | number | null | undefined): string {
  const when = toDate(at)
  return when === null ? '—' : MONTH_DAY.format(when)
}

/** THE OLD SALE-DATE SHAPE, `Sep 09, 2026`, kept only so `Revenue.tsx` and `ProductHistory.tsx`
 *  draw what they drew until their own lanes move them to `absoluteDate`. Do not call it from
 *  new code: the zero-padded day is one of the seven formats the review counted.
 *
 *  BOTH month and day are asked for explicitly, `2-digit`, so `Sep 09, 2026` and `Sep 13, 2026`
 *  take the same width — the month-only padding a first pass left in place still let the day
 *  jitter by one character. A column that moves to `absoluteDate` loses that fixed width, and
 *  its lane decides how the column aligns. */
export function saleDate(d: Date): string {
  return d.toLocaleDateString(undefined, { month: 'short', day: '2-digit', year: 'numeric' })
}

const MONTH_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' })
const MONTH_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })

/** `Sep 2026` for a `YYYY-MM` bucket key — `#/revenue`'s month strip (D298).
 *  The ONE place a calendar-month label is built, so a bucket label and `absoluteDate` never
 *  drift onto two different month spellings. */
export function monthOf(key: string): string {
  const [y, m] = key.split('-').map(Number)
  return MONTH_YEAR.format(new Date(y ?? 0, (m ?? 1) - 1, 1))
}

/** `Aug 28–Sep 3` for a week — `#/revenue`'s weekly strip below the month threshold. `end` is
 *  the EXCLUSIVE bound `weekStart` + 7 days already used everywhere else in this repo, so the
 *  label reads the day before it. Same month: the second date drops its own month name. A span of
 *  one day, a week or month cut that short, reads as that day alone. */
export function weekOf(start: Date, end: Date): string {
  const last = new Date(end)
  last.setDate(last.getDate() - 1)
  if (start.toDateString() === last.toDateString()) return MONTH_DAY.format(start)
  const sameMonth = start.getMonth() === last.getMonth() && start.getFullYear() === last.getFullYear()
  const lastStr = sameMonth ? String(last.getDate()) : MONTH_DAY.format(last)
  return `${MONTH_DAY.format(start)}–${lastStr}`
}

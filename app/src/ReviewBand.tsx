import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getCaptureSitting, getMatchSweep, getMatchState, getQueues, getRuns, preflightRun } from './server'
import { sendOfKeys } from './RunsComposer'
import type { MatchSweep, MatchSweepDetail } from './types'
import { usePoll } from './usePoll'
import { useRereadOnWrite } from './afterWrite'
import { Button, Money, QueuedNote, Sheet, Stat, UnreadLine } from './kit'
import { sayQueued } from './writeLine'
import { BandSheet, sheetHeading, type BandSheetData } from './ReviewBandSheet'
import { useRead } from './useRead'
import { paysUnderACent } from './money'

/* THE REVIEW SUMMARY BAND (`docs/specs/identify-engine-pick.md`, section 8). It sits where the Identify strip sat.
 *
 * THE SCOPE: a selection handed to Review (`carried`) wins; else this sitting, the Capture head's own keys, so "matched
 * free" here and "matched" there agree; else the cards the pipeline says wait (`waiting`, the parent's one list). One poll,
 * `usePoll`, about 3 s while a worker reads or the reader has cards to look at, and 20 s otherwise, over the keys-scoped sweep read.
 *
 * EVERY CARD IN SCOPE LANDS IN EXACTLY ONE COUNT. The server splits the unanswered ones (matched, paid, unread, unhinted);
 * a card that also has an open review row counts only in "waiting for you". Two kinds are in no count, and the health line
 * names both: a free answer banked for a card that is not identified yet, and a set-aside card with no product.
 *
 * IT HOLDS ITS LOADED SIZE FROM THE FIRST PAINT (D313): the four figures sit in equal columns with the number above the
 * label, so a figure gaining a digit moves nothing; the health line and the press row always take their room. */

const COUNTS = [
  ['matched', 'Matched Free'],
  ['paid', 'Waiting for a Paid Look'],
  ['unread', 'Not Looked at Yet'],
  ['you', 'Waiting for You'],
] as const

/* THREE COUNTS ABOVE ZERO AND THE SET-ASIDE, NOT-FILED AND SET-NAMED PARTS OF THE HEALTH LINE OPEN A SHEET (`ReviewBandSheet.tsx`); "waiting for you" opens nothing, so it stays plain
   (Review's rail is its list). A sheet's rows are a snapshot taken at open: `sigOf` is the signature of what the band counts now, so
   the sheet can tell when the count has moved. Its title count follows the band's live figure (D313's one exception). */

export function ReviewBand({
  waiting,
  held: waitingHeld,
  carried,
  reviewKeys,
  rate,
  unread: missed,
  busy,
  waits,
  onRead,
  onSetup,
  onOpenRuns,
}: {
  /** Every card that waits to be read: captured, photographed, no identification. The ones a run
   *  holds are in it; the press leaves them out. */
  readonly waiting: readonly string[]
  /** The waiting cards a run holds. When they move, the band reads again at once: the press leaves them out. */
  readonly held: readonly string[]
  /** The keys a selection handed to Review names, or null. */
  readonly carried: readonly string[] | null
  /** Position keys of the open review rows, or null while the queues load. */
  readonly reviewKeys: readonly string[] | null
  /** This store's past cost per card, null when it has none or cannot be read, undefined while that is read. */
  readonly rate: number | null | undefined
  /** The parent's reads that failed. `count`: the list of every waiting card is unknown. `cost`: the past cost is.
   *  `queues`: the review rows are. `onRetry` asks the failed ones again. */
  readonly unread: { readonly count: boolean; readonly cost: boolean; readonly queues: boolean; readonly busy: boolean; readonly onRetry: () => void }
  readonly busy: boolean
  /** What a paid read taken here waits for, while it waits (`sayQueued`'s word). */
  readonly waits: string | null
  /** Starts the paid look over exactly these keys. */
  readonly onRead: (keys: readonly string[]) => Promise<void>
  /** Opens the place that holds Prepare, for the health line's "Needs setup". */
  readonly onSetup: () => void
  /** Opens the runs sheet, where a stopped run's cards are released. */
  readonly onOpenRuns: () => void
}) {
  /* undefined until the sitting answers: the band reads no scope before it knows which one it is. A read that failed
     stays undefined, since it does not say that no sitting is open. */
  const sittingRead = useRead(getCaptureSitting)
  const sat = sittingRead.data
  const sitting = useMemo(() => (sat === null ? undefined : sat.open ? sat.cards.map((card) => card.key) : null), [sat])
  const [needsSetup, setNeedsSetup] = useState(false)
  useEffect(() => {
    let live = true
    void getMatchState()
      .then((state) => live && setNeedsSetup(!state.ready || state.runtime_missing))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  /* The keys the scope names, or null when the scope is every waiting card. */
  const named = carried ?? sitting ?? null
  /* No count of the scope is true, not even zero, while the scope itself was not read, or while the scope is every
     waiting card and that list was not read. A handoff and a sitting name their own cards. */
  const sittingUnread = carried === null && sitting === undefined && sittingRead.failure !== null
  const uncounted = sittingUnread || (missed.count && carried === null && sitting === null)
  const keys = useMemo(() => (uncounted ? null : carried !== null ? carried : sitting === undefined ? null : (sitting ?? waiting)), [uncounted, carried, sitting, waiting])
  const [sweep, setSweep] = useState<MatchSweep | null>(null)
  /* The last count read got no counts. It matters while no count has ever been read: a later miss keeps the figures. */
  const [countsMissed, setCountsMissed] = useState(false)
  /* Try Again asked for the counts and that read has no answer yet: the poll keeps no state for a read that is out. */
  const [countsRetrying, setCountsRetrying] = useState(false)
  /* After a press, runs are reading: poll at the live pace until nothing is left to read. */
  const pressed = useRef(false)
  /* Two answers alike after a press (a refused press, a reader that never starts) end it: back to the slow pace. */
  const runLive = useRef(false)
  const last = useRef<{ left: number; alike: number }>({ left: -1, alike: 0 })
  const { refresh } = usePoll<MatchSweep>({
    fn: async () => {
      const answer = await getMatchSweep([...(keys ?? [])])
      /* Runs are read only while a press is pending, never on an idle tick. */
      if (pressed.current) runLive.current = await getRuns().then((runs) => runs.some((run) => run.live)).catch(() => false)
      return answer
    },
    onData: (answer) => {
      setCountsRetrying(false)
      setCountsMissed(false)
      setSweep(answer)
    },
    onError: () => {
      setCountsRetrying(false)
      setCountsMissed(true)
    },
    liveMs: 3_000,
    idleMs: 20_000,
    isLive: (answer) => {
      const left = (answer.paid ?? 0) + (answer.unread ?? 0)
      /* A reader that is switched on, set up, able to run and has cards it has not looked at is about to move the counts: keep the live pace. */
      const reading = answer.on && answer.blocked == null && !needsSetup && answer.down !== true && answer.fault === undefined
      if (answer.running || (reading && (answer.unread ?? 0) > 0) || (pressed.current && runLive.current)) {
        last.current = { left, alike: 0 }
        return true
      }
      if (!pressed.current || left === 0) return false
      last.current = { left, alike: last.current.left === left ? last.current.alike + 1 : 0 }
      if (last.current.alike >= 2) pressed.current = false
      return pressed.current
    },
    enabled: keys !== null,
    restartKey: keys === null ? null : `${keys.join(',')}|${waitingHeld.join(',')}`,
  })
  /* A Start or a release in the runs sheet moves what is held: the band reads again at once (D73). */
  useRereadOnWrite(async () => refresh())

  /* Open review rows in scope; with no named scope every open row counts. A card with one counts here and nowhere else.
     The parent's own queue read is the answer (`reviewKeys`), so a visit and an answered card cost no read here. Only the
     matched set moving AFTER its first answer asks the queues again, so a card a reader just matched while it waits on
     a row is never counted twice; that read is good for the rows it was made against and no longer. */
  const [reread, setReread] = useState<{ sig: string; keys: readonly string[] } | null>(null)
  const matchedSig = (sweep?.matched_keys ?? []).join(',')
  const reviewSig = reviewKeys === null ? null : reviewKeys.join(',')
  const baseline = useRef<string | null>(null)
  useEffect(() => {
    if (sweep === null) return
    const first = baseline.current === null
    const moved = baseline.current !== matchedSig
    baseline.current = matchedSig
    if (first || !moved || reviewSig === null) return
    let live = true
    void getQueues()
      .then((snapshot) => {
        if (live) setReread({ sig: reviewSig, keys: snapshot.review.filter((entry) => !entry.cleared_by_human).map((entry) => `${entry.box}/${entry.index}`) })
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the matched signature is WHEN to read; the rest is read as it stands
  }, [matchedSig])
  const openKeys = reread !== null && reread.sig === reviewSig ? reread.keys : null
  const reviewing = useMemo(() => {
    const open = openKeys ?? reviewKeys
    if (open === null) return null
    if (named === null) return open
    const inside = new Set(named)
    return open.filter((key) => inside.has(key))
  }, [openKeys, reviewKeys, named])
  const matchedAlso = useMemo(() => {
    const open = new Set(reviewing ?? [])
    return (sweep?.matched_keys ?? []).filter((key) => open.has(key)).length
  }, [sweep, reviewing])

  const loaded = !uncounted && sweep !== null && reviewing !== null
  const figures = {
    matched: Math.max(0, (sweep?.matched_here ?? 0) - matchedAlso),
    paid: sweep?.paid ?? 0,
    unread: sweep?.unread ?? 0,
    you: reviewing?.length ?? 0,
  }
  /* The figure keeps every waiting card. The press counts and sends only the ones no run holds. */
  const free = useMemo(() => {
    const held = new Set(sweep?.held_keys ?? [])
    return (sweep?.paid_keys ?? []).filter((key) => !held.has(key))
  }, [sweep])
  const left = free.length
  /* THE PRESS NEVER SPENDS WITHOUT A NAMED COST. With no past rate, the figure is the free check's, at the
     paid model's own rates, over exactly the keys the press sends. */
  const paidSig = JSON.stringify(free)
  const [quote, setQuote] = useState<{ sig: string; usd: number | null } | null>(null)
  /* ONE CHECK AT A TIME: cards that change while one is out are checked when it answers. */
  const checking = useRef(false)
  useEffect(() => {
    const keys = JSON.parse(paidSig) as string[]
    if (rate !== null || keys.length === 0 || checking.current || quote?.sig === paidSig) return
    checking.current = true
    const answered = (usd: number | null) => {
      checking.current = false
      setQuote({ sig: paidSig, usd })
    }
    void preflightRun({ ...sendOfKeys(keys), engine: 'haiku' })
      .then((answer) => answered(answer.total.estimate_usd))
      .catch(() => answered(null))
  }, [rate, paidSig, quote])
  /* THE LAST FIGURE STANDS UNTIL THE NEXT ONE IS IN, FOR ITS OWN CARDS: the press counts and sends the cards
     that figure was read for, less any a run has since taken. It never sends a card that no figure was read for. */
  const priced = useMemo(() => {
    if (rate !== null) return free
    if (quote === null || quote.usd === null) return []
    const now = new Set(free)
    return (JSON.parse(quote.sig) as string[]).filter((key) => now.has(key))
  }, [rate, quote, free])
  const about = rate === undefined ? null : rate === null ? (priced.length > 0 ? (quote?.usd ?? null) : null) : rate * left
  const unchecked = rate === null && quote?.sig === paidSig && quote.usd === null
  const checkAgain = () => setQuote(null)
  /* A count or queue read that failed leaves figures with no number, so the line says so. */
  const noCounts = !loaded && ((sweep === null && countsMissed) || missed.queues)
  /* The one sentence for a read the band stands on that failed, in the order it matters: the scope, the count, then
     the past cost. With the past cost unread the free check prices the press, and where that fails too the sentence
     says that there is no cost. */
  const unreadWords = sittingUnread
    ? 'The capture sitting was not read.'
    : uncounted
      ? 'The waiting cards were not counted.'
      : noCounts
        ? 'The counts did not load.'
        : missed.cost && (carried !== null || sitting !== undefined)
          ? unchecked
            ? 'The cost could not be read.'
            : 'The past cost was not read.'
          : null
  const retryUnread = () => {
    if (sittingUnread) sittingRead.retry()
    if (countsMissed) {
      setCountsRetrying(true)
      refresh()
    }
    missed.onRetry()
  }
  /* With no keys the poll is off, so no count read is out and none can end the flag. */
  const retryOut = sittingRead.busy || missed.busy || (countsRetrying && keys !== null)
  /* WHY THE FIGURE AND THE PRESS DIFFER, or why there is no press at all: a held card is being read now, or its run
     stopped and the hold waits for a release. The second is its own press, to where the release is. */
  const stuck = loaded ? (sweep.stuck_keys?.length ?? 0) : 0
  /* THE CAUSE OF A STOP IS BEHIND A PRESS: written out, it wraps the line past the room the band holds. */
  const stopped = loaded && sweep.blocked == null && !needsSetup && sweep.on && sweep.down !== true ? sweep.fault : undefined
  /* A fault that names games stops their cards only: the reader goes on with the other games. */
  const stoppedGames = stopped === undefined ? undefined : sweep?.fault_games
  const setup = loaded && (sweep.blocked != null || needsSetup)
  const reader: string[] = []
  if (loaded) {
    if (setup) reader.push('Needs setup')
    /* Both clear by themselves: the server starts a reader that is not running, and a stopped one tries again. */
    else if (sweep.on && sweep.down === true) reader.push('Free reader not running, starting again')
    else if (stopped !== undefined && stoppedGames === undefined) reader.push('Stopped, trying again')
    else {
      if (sweep.running) reader.push('Matching now')
      if (stoppedGames !== undefined) reader.push(`${stoppedGames} matching stopped, trying again`)
    }
  }
  const reading = loaded ? (sweep.paid_keys?.length ?? 0) - left - stuck : 0
  const aside = loaded ? sweep.aside : 0
  const unhinted = loaded ? (sweep.unhinted ?? 0) : 0
  const unadopted = loaded ? (sweep.unadopted ?? 0) : 0
  /* The cause as it stood when pressed (D313); it outlives the close for the leave beat. */
  const [why, setWhy] = useState<{ open: boolean; cause: string; games?: string }>({ open: false, cause: '' })
  /* THE PARTS OF THE LINE THAT ARE PRESSES: each names cards, so each opens its sheet. */
  const presses = (
    [
      ['aside', aside],
      ['unadopted', unadopted],
      ['unhinted', unhinted],
    ] as const
  ).filter(([, n]) => n > 0)

  /* THE SHEETS. One read when a count is pressed, one more on "Show it again" or after a price list is fetched, and none when
     the poll ticks (D313). Matched rows leave out a card that also waits on a review row, as the figure does. */
  const [sheet, setSheet] = useState<(BandSheetData & { sig: string; on: boolean }) | null>(null)
  const [shown, setShown] = useState(false)
  const [again, setAgain] = useState(false)
  const inReview = useMemo(() => new Set(reviewing ?? []), [reviewing])
  const sigOf = (kind: MatchSweepDetail, answer: MatchSweep | null): string => {
    if (answer === null) return ''
    if (kind === 'paid') return (answer.paid_keys ?? []).join(',')
    if (kind === 'matched') return (answer.matched_keys ?? []).filter((key) => !inReview.has(key)).join(',')
    return String(answer[kind] ?? 0)
  }
  /* The sheet's one read. It opens nothing and writes nothing over another count's sheet, so one that answers after
     the person has closed the sheet, or opened another, moves nothing. */
  const readSheet = async (kind: MatchSweepDetail) => {
    setAgain(true)
    try {
      const answer = await getMatchSweep([...(keys ?? [])], kind)
      /* The box number is the key's own first part: the wire need not repeat it. */
      const cards = (answer.cards ?? [])
        .filter((card) => kind !== 'matched' || !inReview.has(card.key))
        .map((card) => ({ ...card, box: Number(card.key.split('/')[0]) }))
      setSheet((now) => (now !== null && now.kind !== kind ? now : { kind, cards, failed: false, sig: sigOf(kind, answer), on: answer.on }))
    } catch {
      setSheet((now) => (now !== null && (now.kind !== kind || now.cards !== null) ? now : { kind, cards: null, failed: true, sig: '', on: false }))
    } finally {
      setAgain(false)
    }
  }
  const openSheet = async (kind: MatchSweepDetail) => {
    setShown(true)
    if (sheet === null || sheet.kind !== kind) setSheet({ kind, cards: null, failed: false, sig: '', on: false })
    await readSheet(kind)
  }
  const moved = sheet !== null && sheet.cards !== null && sheet.sig !== sigOf(sheet.kind, sweep)
  const press = (kind: 'matched' | 'paid' | 'unread') => ({
    onPress: () => void openSheet(kind),
    expanded: shown && sheet?.kind === kind,
    disabled: !loaded,
  })

  /* THE HEALTH LINE, in reading order, joined by one comma, with a full stop before the unread sentence that may
     follow. A press stands right behind the words it belongs to. */
  const line: (readonly [string, ReactNode])[] = []
  /* A SITTING IS SAID: the counts are over its cards, and the screen under the band counts the whole store. */
  if (carried === null && sitting !== undefined && sitting !== null) line.push(['scope', 'This sitting'])
  if (reader.length > 0) line.push(['reader', reader.join(', ')])
  if (setup) {
    line.push([
      'setup',
      <button type="button" className="review-band-named" onClick={onSetup}>
        Set Up Matching
      </button>,
    ])
  }
  if (stopped !== undefined) {
    line.push([
      'why',
      <button
        type="button"
        className="review-band-named"
        aria-haspopup="dialog"
        aria-expanded={why.open}
        onClick={() => setWhy({ open: true, cause: stopped, games: stoppedGames })}
      >
        Why It Stopped
      </button>,
    ])
  }
  /* Said once: the unread line says it, with its Try Again, where the past cost is unread too. */
  if (loaded && unchecked && left > 0 && !missed.cost) line.push(['cost', 'The cost could not be read'])
  if (reading > 0) line.push(['reading', `${reading} being read now`])
  if (stuck > 0) {
    line.push([
      'stuck',
      <button type="button" className="review-band-named" aria-haspopup="dialog" onClick={onOpenRuns}>
        {stuck} locked by a stopped run
      </button>,
    ])
  }
  for (const [kind, n] of presses) {
    line.push([
      kind,
      <button
        type="button"
        className="review-band-named"
        aria-haspopup="dialog"
        aria-expanded={shown && sheet?.kind === kind}
        onClick={() => void openSheet(kind)}
      >
        {sheetHeading(kind, n)}
      </button>,
    ])
  }

  const read = async () => {
    pressed.current = true
    runLive.current = false
    last.current = { left: (sweep?.paid ?? 0) + (sweep?.unread ?? 0), alike: 0 }
    await onRead(priced)
    refresh()
  }

  return (
    <section className="review-band" aria-label="Where this sitting stands">
      <div className="review-band-counts">
        {COUNTS.map(([id, label]) => {
          /* "Waiting for You" comes off the review queues, so it stands when the waiting list was not read. With the
             sitting unread, which rows are in scope is unknown too. */
          const unknown = uncounted && (id !== 'you' || sittingUnread)
          const answered = loaded || (uncounted && !unknown && reviewing !== null)
          return (
            <Stat
              key={id}
              className={figures[id] === 0 && answered ? 'review-band-count review-band-zero' : 'review-band-count'}
              value={unknown ? '?' : figures[id]}
              label={label}
              pending={!unknown && !answered}
              press={unknown || id === 'you' || (loaded && figures[id] === 0) ? undefined : press(id)}
            />
          )
        })}
      </div>
      <div className="review-band-foot">
        {/* A press that waits says so in the health line's own room, so nothing moves (D313). */}
        <span className="review-band-health" aria-live="polite">
          {waits !== null ? (
            <QueuedNote>{sayQueued(waits)}</QueuedNote>
          ) : (
            <>
              {line.map(([name, part], at) => (
                <Fragment key={name}>
                  {at === 0 ? null : ', '}
                  {part}
                </Fragment>
              ))}
              {unreadWords === null ? null : (
                <>
                  {line.length === 0 ? null : '. '}
                  <UnreadLine words={unreadWords} onRetry={retryUnread} busy={retryOut} />
                </>
              )}
            </>
          )}
        </span>
        <span className="review-band-presses">
          <span className="review-band-slot">
            {!loaded || left === 0 ? null : unchecked ? (
              <Button variant="primary" icon="refresh" onClick={checkAgain} className="review-band-read">
                Check the Cost Again
              </Button>
            ) : about === null ? (
              /* Words and no press: a spend press is not drawn until its cost is known. */
              <span className="review-band-quoting" role="status">
                <span className="bn-btn-ring" aria-hidden="true" />
                Reading the cost of the {left} left
              </span>
            ) : (
              <Button variant="primary" icon="zap" busy={waits !== null ? 'queued' : busy ? 'labeled' : false} disabled={busy} onClick={() => void read()} className="review-band-read">
                Read the {priced.length} Left
                {paysUnderACent(about, priced.length) ? (
                  ', under a cent'
                ) : (
                  <>
                    , about <Money value={about} />
                  </>
                )}
              </Button>
            )}
          </span>
          <Button variant="ghost" icon="camera" onClick={() => (window.location.hash = '#/capture')} className="review-band-back">
            Back to Capture
          </Button>
        </span>
      </div>
      <BandSheet
        open={shown}
        onClose={() => setShown(false)}
        data={sheet}
        figure={sheet === null ? 0 : { ...figures, unhinted, unadopted, aside }[sheet.kind]}
        moved={moved}
        busy={again}
        readerOn={sheet?.on === true}
        onAgain={() => sheet !== null && void readSheet(sheet.kind)}
      />
      <Sheet open={why.open} onClose={() => setWhy((now) => ({ ...now, open: false }))} title="Why It Stopped" icon="alert" className="review-band-sheet">
        <p className="rbs-pointer">
          {why.games === undefined
            ? `The free reader stopped because ${why.cause}. The free reader tries again by itself.`
            : `The free reader stopped matching ${why.games} cards because ${why.cause}. The free reader matches the other cards and tries these again by itself.`}
        </p>
      </Sheet>
    </section>
  )
}

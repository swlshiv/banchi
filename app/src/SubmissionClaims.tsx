import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

import {
  describeFailure,
  getRun,
  getRuns,
  getSubmissions,
  gotNoAnswer,
  noAnswerToast,
  refusalToast,
  releaseSubmission,
  releaseUnreadableSubmission,
  restoreUnreadableSubmission,
  unconfirmedWrite,
  type Failure,
} from './server'
import type { RunSummary, SubmissionClaim, SubmissionClaims as ClaimsAnswer, UnreadableSubmission } from './types'
import { usePoll } from './usePoll'
import { useRead } from './useRead'
import { runPlace, runPlaceLabel } from './runScope'
import { runTitle } from './RunsStage'
import { afterWrite, useRereadOnWrite } from './afterWrite'
import { Button, ConfirmSheet, IconButton, Notice, Pill, ServerSaid } from './kit'
import { dismissToast, toast } from './kit/toast'
import { atClockTime } from './dates'
import './SubmissionClaims.css'

/* WHAT IS HELD RIGHT NOW, AND THE ONE WAY OUT OF A STUCK CLAIM (D174).
 *
 * WHY THIS IS A PANEL ON `#/runs` AND NOT A SCREEN. A claim exists only between a press and
 * the collection it paid for, so on a healthy store there is nothing here at all — this
 * component draws NOTHING when no claim is live, which is the state it is in almost always. A
 * route for that would be a nav item leading to an empty page. It belongs on `#/runs` because
 * that is where the press that makes a claim lives and where the run holding one is watched:
 * the refusal an operator meets says "watch that run, or unlock its cards", and both of those
 * are one screen.
 *
 * THE FREE COUNT COMES BEFORE THE CONTROL THAT FIRES, which is the box photo reclaim's shape
 * (D89) and the listing release's before it. `getSubmissions` is a read that holds nothing,
 * and the release button does not exist until it has answered — so the receipt, the run, the
 * card count and whether the holder is still alive are all on screen before anything can be
 * pressed.
 *
 * THE PRESS ASKS FIRST. A release cannot be undone, and the next send may buy the same cards
 * again, so a `ConfirmSheet` says which of the two it is before anything is written.
 *
 * A SEND THAT RUNS IS NOT OFFERED A RELEASE, one being collected included (`running`). Releasing a claim whose run is still submitting
 * re-opens those cards to a second press, and that press is the double invoice the claim
 * exists to prevent. So the button is only drawn for a claim whose holder is GONE, and a live
 * one says what to do instead: watch the run. That is not a disabled control with a tooltip —
 * the action genuinely does not apply, and D50's `not-allowed` cursor is for a control that
 * exists and cannot be used right now.
 */

/** How long between polls while a claim is live. The run list beside this polls at 4s; a
 *  claim changes at most twice in a run's life — once when it is made, once when the answers
 *  are banked — so this is deliberately slower and stops entirely when nothing is held. */
const POLL_MS = 8000

// R2-date: dates.ts is the one reader, and its "—" stands for a stamp that will not parse. A send
// stays on screen past its day, so the day is said where it was not today: a clock time alone reads as today.
function started(stamp: string): string {
  return atClockTime(stamp)
}

function cardCount(n: number): string {
  return `${n} card${n === 1 ? '' : 's'}`
}

/** The words of the press that unlocks a send's cards, on its row and on its question. */
const unlockPress = (cards: number) => `Unlock ${cards} Card${cards === 1 ? '' : 's'}`

/** A row's count and start. A collected row whose saved count is not read says no count. */
function metaLine(claim: SubmissionClaim, cards: number | undefined): string {
  return cards === undefined ? `Started ${started(claim.started_at)}` : `${cardCount(cards)} (started ${started(claim.started_at)})`
}

/** A send that runs: its holder does, or its run is being collected, which starts before the holder takes the claim. */
const running = (claim: SubmissionClaim) => claim.holder_alive || claim.collecting === true

/** A row's title: the name of its run (`runTitle`), told apart from the other runs in the list. The folder name is
 *  in the tooltip only. */
function rowTitle(claim: SubmissionClaim, run: RunSummary | undefined, among: readonly RunSummary[]): string {
  if (claim.run === null) return 'Starting up'
  return run === undefined ? 'A send' : runTitle(run, among)
}

/** What the words after a press call a send: by its box where its run names one, else by its count and start. */
function sendNamed(claim: SubmissionClaim, article: 'The' | 'the', run: RunSummary | undefined): string {
  return run === undefined || runPlace(run) === null
    ? `${article} send of ${metaLine(claim, claim.cards)}`
    : `${article} send for ${runPlaceLabel(run)} (started ${started(claim.started_at)})`
}

/** The held cards a bill may exist for. `mixed` says other held cards were never bought. */
function billSentence(cards: number, mixed: boolean): string {
  const one = cards === 1
  const who = mixed ? cardCount(cards) : one ? 'It' : 'They'
  const them = one ? 'it' : 'them'
  return `${who} may have already been billed, and answers are kept for 29 days. Look in the Anthropic console before you unlock ${them}, because unlocking ${them} risks buying ${one ? 'that card' : 'those cards'} again.`
}

/** The held cards no send was taken for. */
function freeSentence(cards: number, mixed: boolean): string {
  const them = cards === 1 ? 'it' : 'them'
  const whom = mixed ? `the other ${cardCount(cards)}` : them
  return `Nothing was bought for ${whom}, so unlocking ${them} is safe.`
}

/** The cards of these claims, split by whether a bill may exist. The server says when nothing was bought;
 *  without that word a bill may exist. */
function heldByBill(claims: readonly SubmissionClaim[]) {
  const cards = claims.reduce((sum, claim) => sum + claim.cards, 0)
  const unbought = claims.reduce((sum, claim) => sum + (claim.nothing_bought === true ? claim.cards : 0), 0)
  const bought = cards - unbought
  return { cards, bought, unbought, mixed: unbought > 0 && bought > 0 }
}

/** The warning about the sends that are no longer running and still hold their cards. */
function stuckSentence(claims: readonly SubmissionClaim[]): string {
  const { cards, bought, unbought, mixed } = heldByBill(claims)
  const sends = claims.length === 1 ? 'One of these sends is' : `${claims.length} of these sends are`
  return [
    `${sends} no longer running, and ${claims.length === 1 ? 'its' : 'their'} ${cards === 1 ? 'card stays' : 'cards stay'} locked.`,
    bought > 0 ? billSentence(bought, mixed) : '',
    unbought > 0 ? freeSentence(unbought, mixed) : '',
    claims.some((claim) => claim.collectable === true) ? "If a run offers Collect Answers, press it before you unlock that run's cards." : '',
  ].filter(Boolean).join(' ')
}

/* THE UNDO OUTLIVES THE SHEET. A closed Runs sheet unmounts this panel, so the unreadable records released
   here, the latest last, are held outside it. A reload of the page forgets them. */
let releasedRecords: readonly UnreadableSubmission[] = []
const releasedWatchers = new Set<() => void>()

function setReleasedRecords(next: (held: readonly UnreadableSubmission[]) => readonly UnreadableSubmission[]) {
  releasedRecords = next(releasedRecords)
  releasedWatchers.forEach((watch) => watch())
}

function watchReleasedRecords(watch: () => void): () => void {
  releasedWatchers.add(watch)
  return () => void releasedWatchers.delete(watch)
}

/** The claims the server cannot read, each with its release, and the undo of each release made here. */
function UnreadableClaims({
  rows,
  freed,
  busy,
  onRelease,
  onUndo,
}: {
  readonly rows: readonly UnreadableSubmission[]
  readonly freed: readonly UnreadableSubmission[]
  readonly busy: boolean
  readonly onRelease: (row: UnreadableSubmission) => void
  readonly onUndo: (row: UnreadableSubmission) => void
}) {
  return (
    <>
      {rows.map((row) => (
        <Notice
          key={row.key}
          tone="warn"
          title="Sending stopped"
          action={
            /* A running send is offered no release, the same as a readable claim with a live holder (D174). */
            row.holder_alive === true ? undefined : (
              <Button size="sm" icon="unlock" words="irreversible" busy={busy} disabled={busy} onClick={() => onRelease(row)}>
                Release This Record
              </Button>
            )
          }
        >
          {`A send started ${started(row.started_at)} cannot be read, so its cards are unknown and no other send can start. ${
            row.holder_alive === true
              ? 'It is still running, so wait for it to stop.'
              : 'Release it once you know that send has stopped.'
          }`}
        </Notice>
      ))}
      {freed.map((row) => (
        <Notice
          key={row.key}
          tone="ok"
          title="Record released"
          action={<IconButton icon="undo" label="Undo" busy={busy} disabled={busy} onClick={() => onUndo(row)} />}
        >
          {/* With two or more, each says which send its Undo puts back. */}
          {freed.length > 1 ? `The send started ${started(row.started_at)}. ` : ''}
          {rows.length === 0
            ? 'Sending is open again. Undo puts the record back and stops sending.'
            : 'Another record still cannot be read, so sending stays stopped. Undo puts this one back.'}
        </Notice>
      ))}
    </>
  )
}

export function SubmissionClaims() {
  const [claims, setClaims] = useState<readonly SubmissionClaim[] | null>(null)
  const [unreadable, setUnreadable] = useState<readonly UnreadableSubmission[]>([])
  /** The unreadable records released here, each with its Undo. */
  const freed = useSyncExternalStore(watchReleasedRecords, () => releasedRecords)
  const [askingRecord, setAskingRecord] = useState<{ readonly row: UnreadableSubmission; readonly open: boolean } | null>(null)
  const [writingRecord, setWritingRecord] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [releasing, setReleasing] = useState<string | null>(null)
  /** The claim the release question is about. It stays set while the closed question leaves. */
  const [asking, setAsking] = useState<{ readonly claim: SubmissionClaim; readonly open: boolean } | null>(null)
  /** Receipts this session has released, whose ROW IS STILL DRAWN (D313).
   *
   *  A PRESS CHANGES WHAT IS ON THE SCREEN AND NEVER WHERE THE REST OF IT IS. Adopting the
   *  server's post-release list straight away removes the row, the panel shrinks, and
   *  everything below it jumps — MEASURED at 156px over 25 elements, with the page 60px
   *  shorter, which is precisely the harm that floor was written for. So the row stays where
   *  it is and its action slot becomes its own receipt (D57's shape: the control becomes the
   *  way back), and the poll below drops it a beat later, away from the finger. */
  const [released, setReleased] = useState<ReadonlySet<string>>(() => new Set())
  /** Claims a Collect let go while this panel was up, one per run. Their rows stay, reading Collected. */
  const [collected, setCollected] = useState<readonly SubmissionClaim[]>([])
  /** By run name, how many cards the run says it saved answers for. A claim counts what it held, which
   *  takes in cards never sent. */
  const [saved, setSaved] = useState<ReadonlyMap<string, number>>(() => new Map())
  /** The runs seen being collected, by run name: a Collect takes a new claim of its own, so a receipt
   *  that leaves says nothing. The run is collected once no claim of it is left. */
  const collectingRuns = useRef(new Map<string, SubmissionClaim>())
  /** The receipts released here, for `take`: a release is read back at once, and that read keeps their rows. */
  const releasedNow = useRef(new Set<string>())
  /** By receipt, the toasts that say a release got no answer: a press that does answer takes them away. */
  const unanswered = useRef(new Map<string, readonly number[]>())
  /** Whether the last list read holds a record the server cannot read: no new send starts beside one. */
  const recordStuck = useRef(false)

  /** Whether a read has EVER landed, in a ref rather than derived from `claims`.
   *
   *  IT IS A REF SO THAT `read` BELOW CAN DECLARE `[]` AND MEAN IT. Asking `claims === null`
   *  instead put `claims` in that callback's dependency list, which made `read` a new function
   *  on every answer, which made the mount effect need an `exhaustive-deps` disable to avoid
   *  refetching on every render. `app/eslint.config.js` argues that a guard disabled inline is
   *  one the next person disables without reading, so the dependency is removed rather than
   *  the warning. */
  const everLoaded = useRef(false)

  /* Every answer lands here, so a claim a Collect ended is seen to leave. `polled` is the poll's own answer:
     it alone drops the row of a release pressed here. */
  const take = useCallback((answer: ClaimsAnswer, polled: boolean) => {
    const next = answer.claims
    setUnreadable(answer.unreadable ?? [])
    recordStuck.current = (answer.unreadable?.length ?? 0) > 0
    const seen = collectingRuns.current
    for (const claim of next) {
      if (claim.run === null) continue
      if (claim.collecting === true) seen.set(claim.run, claim)
      /* Its holder ended and the claim stands: that Collect did not finish. */
      else if (!claim.holder_alive) seen.delete(claim.run)
    }
    /* A claim with no run named yet may be the Collect's own, so nothing is judged done beside one. */
    const unnamed = next.some((claim) => claim.run === null)
    const done = unnamed ? [] : [...seen].filter(([run]) => !next.some((claim) => claim.run === run))
    for (const [run] of done) {
      seen.delete(run)
      void getRun(run)
        .then((detail) => {
          const count = detail.saved_answers
          if (typeof count === 'number') setSaved((held) => new Map(held).set(run, count))
        })
        .catch(() => {}) // unread: the row says no count
    }
    if (done.length > 0) {
      setCollected((rows) => [
        ...rows.filter((row) => !done.some(([run]) => run === row.run)),
        ...done.map(([, claim]) => claim),
      ])
    }
    everLoaded.current = true
    setClaims((shown) => {
      if (polled || shown === null) return next
      const rows = [...next]
      shown.forEach((claim, at) => {
        const gone = !next.some((other) => other.receipt === claim.receipt)
        if (gone && releasedNow.current.has(claim.receipt)) rows.splice(at, 0, claim)
      })
      return rows
    })
    setFailure(null)
  }, [])

  const read = useCallback(async () => {
    try {
      const answer = await getSubmissions()
      take(answer, false)
    } catch (err) {
      /* A claims read that fails is NOT drawn as a page failure. The run list next to this
         says the server is unreachable once, and a second statement of it here would be the
         same fault reported twice — `Runs.tsx` records that rule for the page. What this does
         instead is hold the last list it had, so a dropped poll cannot make a live claim
         vanish off the screen. Watched for real: the panel held both claims through a server
         restart while the run list reported unreachable. */
      if (!everLoaded.current) setFailure(describeFailure(err))
    }
  }, [take])

  /* A Collect pressed on the run turns this row's holder live, and a release here changes what the run
     offers: read again after any write. */
  useRereadOnWrite(read)

  /* THE POLL STOPS WHEN NOTHING IS HELD, which is the ordinary state — `stopWhenNotLive`
     (D207) is exactly this panel's own shape: one unconditional read on mount, and no
     more requests at all once the answer holds no claims. A timer running forever against a
     route that answers an empty list on a healthy store is the kind of cost nobody notices
     and nobody needs, which is the same argument this poll always made for itself. */
  usePoll<ClaimsAnswer>({
    fn: getSubmissions,
    onData: (answer) => take(answer, true),
    onError: (err) => {
      if (!everLoaded.current) setFailure(describeFailure(err))
    },
    isLive: (answer) => answer.claims.length > 0 || (answer.unreadable?.length ?? 0) > 0,
    stopWhenNotLive: true,
    liveMs: POLL_MS,
    idleMs: POLL_MS,
  })

  useEffect(() => {
    /* A RECEIPT FOR A ROW THAT HAS GONE IS A LEAK. Once the poll's answer no longer carries a
       receipt, its mark has nothing to describe — and keeping it would mean a later claim
       reusing that receipt drew as released. Receipts are unique, so this is hygiene rather
       than a correctness fix; the set is pruned because an ever-growing one in a panel that
       lives as long as the screen does is how a leak starts. */
    if (claims === null) return
    /* A question about a claim that has gone would open again under the next one. */
    setAsking((held) => (held !== null && claims.some((claim) => claim.receipt === held.claim.receipt) ? held : null))
    setReleased((held) => {
      if (held.size === 0) return held
      const live = new Set(claims.map((claim) => claim.receipt))
      const kept = new Set([...held].filter((receipt) => live.has(receipt)))
      return kept.size === held.size ? held : kept
    })
  }, [claims])

  /* The runs behind the rows, read again when a row names another run. */
  const named = [...new Set([...(claims ?? []), ...collected].flatMap((claim) => (claim.run === null ? [] : [claim.run])))].sort().join(' ')
  const runsRead = useRead(getRuns, named, named !== '')
  const runOf = (claim: SubmissionClaim) => runsRead.data?.find((row) => row.run === claim.run)

  const release = useCallback(
    async (claim: SubmissionClaim, run: RunSummary | undefined) => {
      setReleasing(claim.receipt)
      try {
        /* EVERY SCREEN READS AGAIN (`afterWrite`, D73): the run this claim held offers its Collect now. */
        const answer = await afterWrite(async () => {
          const done = await releaseSubmission(claim.receipt)
          releasedNow.current.add(claim.receipt)
          return done
        })
        /* `answer.claims` IS DELIBERATELY NOT ADOPTED HERE. It is the correct list and it is
           the list this row has left — adopting it is what moved the page 156px under the
           operator's finger. The row is marked instead, and the next poll takes the server's
           answer whole. */
        setReleased((held) => new Set(held).add(claim.receipt))
        unanswered.current.get(claim.receipt)?.forEach(dismissToast)
        unanswered.current.delete(claim.receipt)
        /* A RECEIPT, BECAUSE A RELEASE IS A WRITE WITH A FIGURE ON IT. `released: false` is
           the already-released answer and is a status rather than a receipt — nothing
           happened, so there is nothing to account for. */
        const them = answer.cards === 1 ? 'it' : 'them'
        const next = recordStuck.current ? '' : ` Another send may buy ${them} now.`
        toast(
          answer.released
            ? {
                kind: 'receipt',
                title: `Unlocked ${cardCount(answer.cards)}`,
                body: `${sendNamed(claim, 'The', run)} no longer locks ${them}.${next}`,
                icon: 'unlock',
              }
            : {
                kind: 'status',
                title: `${sendNamed(claim, 'The', run)} was already unlocked`,
              },
        )
      } catch (err) {
        /* A release with no answer may have landed. A second one releases nothing twice. `afterWrite` has asked for the
           list again: it says whether the claim still stands. */
        const id = toast(
          gotNoAnswer(err)
            ? noAnswerToast(err, () =>
                unconfirmedWrite(
                  'unlock',
                  `${sendNamed(claim, 'The', run)}. If its Unlock button is still there, press it again. If its row is gone, those cards are no longer locked.`,
                ),
              )
            : refusalToast(err, 'That send was not unlocked'),
        )
        if (gotNoAnswer(err)) {
          unanswered.current.set(claim.receipt, [...(unanswered.current.get(claim.receipt) ?? []), id])
        }
      } finally {
        setReleasing(null)
      }
    },
    [],
  )

  /* A record the server cannot read is released by its key, and the release is undone the same way. A press
     with no answer may have landed: `afterWrite` reads the list again, which says which. */
  const writeRecord = async (row: UnreadableSubmission, undo: boolean) => {
    setWritingRecord(true)
    const without = (held: readonly UnreadableSubmission[]) => held.filter((other) => other.key !== row.key)
    const remember = () => setReleasedRecords((held) => [...without(held), row])
    try {
      const answer = await afterWrite(() => (undo ? restoreUnreadableSubmission : releaseUnreadableSubmission)(row.key))
      if (undo) setReleasedRecords(without)
      else remember()
      take(answer, false)
    } catch (err) {
      /* A RELEASE WITH NO ANSWER MAY HAVE LANDED, so its Undo is kept ready. The list read back says which: the
         Undo shows only where the record is no longer listed. An Undo with no answer leaves `freed` as it is. */
      if (!undo && gotNoAnswer(err)) remember()
      const failed = undo ? 'That record was not put back' : 'That record was not released'
      toast(
        gotNoAnswer(err)
          ? noAnswerToast(err, () => unconfirmedWrite(undo ? 'undo' : 'release', 'Look at this list before you press again.'))
          : refusalToast(err, failed),
      )
    } finally {
      setWritingRecord(false)
    }
  }

  if (failure !== null && claims === null) return null
  /* THE SERVER'S LIST SAYS WHETHER A RECORD IS STILL HELD. One it lists is drawn with its release, whatever was
     pressed here, and an Undo is offered only for one it no longer lists. */
  const freedShown = freed.filter((row) => !unreadable.some((other) => other.key === row.key))
  const recordsDrawn = unreadable.length > 0 || freed.length > 0
  if (claims === null || (claims.length === 0 && collected.length === 0 && !recordsDrawn)) return null

  const records = (
    <>
      <UnreadableClaims
        rows={unreadable}
        freed={freedShown}
        busy={writingRecord}
        onRelease={(row) => setAskingRecord({ row, open: true })}
        onUndo={(row) => void writeRecord(row, true)}
      />
      <ConfirmSheet
        open={askingRecord?.open === true}
        onClose={() => setAskingRecord((held) => (held === null ? null : { ...held, open: false }))}
        onConfirm={() => {
          if (askingRecord === null || !askingRecord.open) return
          setAskingRecord({ ...askingRecord, open: false })
          void writeRecord(askingRecord.row, false)
        }}
        title="Release This Record?"
        confirmLabel="Release This Record"
      >
        <p>If that send is still running, or it already sent its cards, another send may buy them again. Look in the Anthropic console first.</p>
      </ConfirmSheet>
    </>
  )

  /* Only unreadable records: there is no card count to head the panel with. */
  if (claims.length === 0 && collected.length === 0) {
    return (
      <section className="claims bn-panel bn-panel-pad" aria-labelledby="claims-heading">
        <h2 className="claims-title" id="claims-heading">
          {unreadable.length > 0 ? 'A send is stuck' : 'No send is stuck'}
        </h2>
        {records}
      </section>
    )
  }

  /* THE FIGURES COUNT WHAT IS STILL HELD, never the rows on screen. A row kept for its
     receipt is not holding anything any more, and a headline that counted it would overstate
     what is held at the one moment the operator is watching it fall. */
  const standing = claims.filter((claim) => !released.has(claim.receipt))
  const stale = standing.filter((claim) => !running(claim))
  const held = standing.reduce((sum, claim) => sum + claim.cards, 0)
  /* THE NOTICE IS DRAWN OFF THE ROWS ON SCREEN, NOT OFF THE FIGURES, and that is the same
     rule as the row's own receipt one register up (D313). Basing it on `stale` unmounted it
     the instant the press landed and moved everything below the panel 75px — the notice is
     about 75px tall. So the block leaves on the same poll that removes the row, away from the
     finger. Its WORDS are of the claims still held, and its room is that of the words over every
     row on screen (`bn-room`). */
  const staleDrawn = claims.filter((claim) => !running(claim))
  const collecting = claims.some((claim) => claim.collecting === true)
  const collectingCards = claims.reduce((sum, claim) => sum + (claim.collecting === true ? claim.cards : 0), 0)
  const collectedCards = collected.reduce((sum, claim) => sum + claim.cards, 0)
  const rows = [...claims, ...collected.filter((done) => !claims.some((claim) => claim.run === done.run))]
  const done = new Set(collected.map((claim) => claim.receipt))
  const { mixed } = heldByBill(staleDrawn)
  /* With no send left standing, the rows on screen are receipts, so the heading and the pill say so. A record the
     server cannot read still locks cards it cannot name, so beside one they do not say unlocked. Each keeps the room
     of the words it replaces (`bn-room`). */
  const noneStands = standing.length === 0
  const stuck = noneStands && unreadable.length > 0
  const unlocked = noneStands && !stuck
  const headSaid = staleDrawn.length > 0 ? 'Cards locked by a send' : 'Cards locked by a running send'
  const sendsSaid = (cards: number, sends: number) => `${cardCount(cards)} locked by ${sends} send${sends === 1 ? '' : 's'}`
  const pillSaid = unlocked ? 'Cards unlocked' : stuck ? 'Locked cards unknown' : sendsSaid(held, standing.length)

  /* Said once every drawn row is unlocked and still on screen. No new send starts beside an unreadable record. */
  const oneUnlocked = heldByBill(staleDrawn).cards === 1
  const nowFree = oneUnlocked ? 'That card is unlocked' : 'Those cards are unlocked'
  const unlockedSaid =
    unreadable.length > 0 ? `${nowFree}.` : `${nowFree}, so a new send may read ${oneUnlocked ? 'it' : 'them'}.`

  const closeQuestion = () => setAsking((held) => (held === null ? null : { ...held, open: false }))

  return (
    <section className="claims bn-panel bn-panel-pad" aria-labelledby="claims-heading">
      <header className="claims-head">
        <h2 className="claims-title" id="claims-heading">
          {/* Read off the rows on screen, like the notice below, so a release moves nothing. */}
          <span className="bn-room" data-room={headSaid}>
            <span>{unlocked ? 'Cards unlocked' : stuck ? 'A send is stuck' : headSaid}</span>
          </span>
        </h2>
        {/* THE WORK, ON THE SCREEN. The count of rows and the count of CARDS are different
            facts and both are worth seeing: one claim over four hundred cards and four claims
            over one card each are the same row count and completely different situations. */}
        <Pill tone={unlocked ? 'ok' : stuck || stale.length > 0 ? 'warn' : 'accent'} icon={unlocked ? 'unlock' : 'lock'}>
          <span
            className="bn-room"
            data-room={noneStands ? sendsSaid(heldByBill(rows).cards, rows.length) : pillSaid}
          >
            <span>{pillSaid}</span>
          </span>
        </Pill>
      </header>

      <p className="claims-lede">
        A send locks its cards until answers are banked — avoids billing twice.
        {/* A send that has ended has no finish to wait for. */}
        {staleDrawn.length > 0 ? null : ' Clears when the run finishes.'}
      </p>

      {staleDrawn.length > 0 ? (
        <Notice tone={stale.length > 0 ? 'warn' : 'ok'}>
          <span className="bn-room" data-room={stuckSentence(staleDrawn)}>
            <span>{stale.length > 0 ? stuckSentence(stale) : unlockedSaid}</span>
          </span>
        </Notice>
      ) : collecting ? (
        <Notice>
          This send is being collected. {collectingCards === 1 ? 'Its card stays' : 'Its cards stay'} locked until
          collecting is done.
        </Notice>
      ) : collected.length > 0 ? (
        <Notice tone="ok">
          Collecting is done, so {collectedCards === 1 ? 'this card is' : 'these cards are'} no longer locked.
        </Notice>
      ) : null}

      <ul className="claims-list bn-list">
        {rows.map((claim) => (
          <li className="claims-row" key={claim.receipt}>
            <div className="claims-what">
              <span className="claims-who" title={claim.run ?? undefined}>{rowTitle(claim, runOf(claim), runsRead.data ?? [])}</span>
              <span className="claims-meta">
                {metaLine(claim, done.has(claim.receipt) ? saved.get(claim.run ?? '') : claim.cards)}
                {/* With both kinds drawn, the row says which one the notice calls safe. */}
                {mixed && !running(claim) && claim.nothing_bought === true ? ', nothing bought' : null}
              </span>
              {/* Enough of the positions to recognise which selection this is — two or three
                  is what tells a double-click from a drawer you had forgotten about. A collected row lists
                  none, because a claim can hold places that got no answer. Its line keeps its height. */}
              <span className="claims-sample">
                {done.has(claim.receipt)
                  ? '\u00a0'
                  : `${claim.sample.join(', ')}${
                      claim.cards > claim.sample.length ? ` and ${claim.cards - claim.sample.length} more` : ''
                    }`}
              </span>
            </div>
            <div className="claims-act">
              {done.has(claim.receipt) ? (
                <Pill tone="ok" icon="check">
                  Collected
                </Pill>
              ) : released.has(claim.receipt) ? (
                /* THE CONTROL BECAME ITS OWN RESULT, in the slot it stood in (D57). The row
                   goes on the next poll, not under the finger. */
                <Pill tone="ok" icon="check">
                  Unlocked {cardCount(claim.cards)}
                </Pill>
              ) : running(claim) ? (
                <Pill tone="live" icon="zap">
                  Running
                </Pill>
              ) : (
                <>
                  <Pill tone="warn" icon="alert">
                    Holder gone
                  </Pill>
                  <Button
                    variant="danger"
                    icon="unlock"
                    words="irreversible"
                    onClick={() => setAsking({ claim, open: true })}
                    disabled={releasing !== null}
                    busy={releasing === claim.receipt}
                  >
                    {unlockPress(claim.cards)}
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {records}
      {/* The receipts are what the release takes and what both refusals name. They are machine ids, so
          they stand behind the closed disclosure (D269). */}
      <ServerSaid className="bn-said-alone">
        <p className="claims-receipt">Receipts: {rows.map((claim) => claim.receipt).join(', ')}</p>
      </ServerSaid>
      <ConfirmSheet
        open={asking?.open === true}
        onClose={closeQuestion}
        onConfirm={() => {
          if (asking === null || !asking.open) return
          closeQuestion()
          void release(asking.claim, runOf(asking.claim))
        }}
        title={asking === null ? '' : `Unlock ${cardCount(asking.claim.cards)}?`}
        confirmLabel={asking === null ? '' : unlockPress(asking.claim.cards)}
      >
        {asking === null ? null : (
          <p>
            {/* The server says when nothing was bought. Without that word a bill may exist. */}
            {asking.claim.nothing_bought === true
              ? freeSentence(asking.claim.cards, false)
              : billSentence(asking.claim.cards, false)}
            {asking.claim.collectable === true ? ' Its run offers Collect Answers, so press that first.' : null}
          </p>
        )}
      </ConfirmSheet>
    </section>
  )
}

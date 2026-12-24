import { useCallback, useEffect, useRef, useState } from 'react'

import {
  describeFailure,
  getSubmissions,
  gotNoAnswer,
  noAnswerToast,
  refusalToast,
  releaseSubmission,
  unconfirmedWrite,
  type Failure,
} from './server'
import type { SubmissionClaim } from './types'
import { usePoll } from './usePoll'
import { afterWrite } from './afterWrite'
import { Button, ConfirmSheet, Notice, Pill } from './kit'
import { toast } from './kit/toast'
import { clockTime } from './dates'
import './SubmissionClaims.css'

/* WHAT IS HELD RIGHT NOW, AND THE ONE WAY OUT OF A STUCK CLAIM (D174).
 *
 * WHY THIS IS A PANEL ON `#/runs` AND NOT A SCREEN. A claim exists only between a press and
 * the collection it paid for, so on a healthy store there is nothing here at all — this
 * component draws NOTHING when no claim is live, which is the state it is in almost always. A
 * route for that would be a nav item leading to an empty page. It belongs on `#/runs` because
 * that is where the press that makes a claim lives and where the run holding one is watched:
 * the refusal an operator meets says "watch that run, or release its claim", and both of those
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
 * A LIVE HOLDER IS NOT OFFERED A RELEASE. Releasing a claim whose run is still submitting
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

// R2-date: dates.ts is the one reader. clockTime()'s "—" for an unparseable stamp replaces
// the raw wire string this used to fall back to — the same "no mechanism on screen" rule
// (D196) applies to a malformed ISO string as much as to a decision id.
function started(stamp: string): string {
  return clockTime(stamp)
}

function cardCount(n: number): string {
  return `${n} card${n === 1 ? '' : 's'}`
}

/** The held cards a bill may exist for. `mixed` says other held cards were never bought. */
function billSentence(cards: number, mixed: boolean): string {
  const one = cards === 1
  const who = mixed ? cardCount(cards) : one ? 'It' : 'They'
  return `${who} may have already been billed, and answers are kept for 29 days. Look in the Anthropic console before a release, because releasing ${one ? 'it' : 'them'} risks buying ${one ? 'that card' : 'those cards'} again.`
}

/** The held cards no send was taken for. */
function freeSentence(cards: number, mixed: boolean): string {
  const them = cards === 1 ? 'it' : 'them'
  return mixed
    ? `Nothing was bought for the other ${cardCount(cards)}, so releasing ${them} is safe.`
    : `Nothing was bought for ${them}, so a release is safe.`
}

export function SubmissionClaims() {
  const [claims, setClaims] = useState<readonly SubmissionClaim[] | null>(null)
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

  /** Whether a read has EVER landed, in a ref rather than derived from `claims`.
   *
   *  IT IS A REF SO THAT `read` BELOW CAN DECLARE `[]` AND MEAN IT. Asking `claims === null`
   *  instead put `claims` in that callback's dependency list, which made `read` a new function
   *  on every answer, which made the mount effect need an `exhaustive-deps` disable to avoid
   *  refetching on every render. `app/eslint.config.js` argues that a guard disabled inline is
   *  one the next person disables without reading, so the dependency is removed rather than
   *  the warning. */
  const everLoaded = useRef(false)

  const read = useCallback(async () => {
    try {
      const answer = await getSubmissions()
      everLoaded.current = true
      setClaims(answer.claims)
      setFailure(null)
    } catch (err) {
      /* A claims read that fails is NOT drawn as a page failure. The run list next to this
         says the server is unreachable once, and a second statement of it here would be the
         same fault reported twice — `Runs.tsx` records that rule for the page. What this does
         instead is hold the last list it had, so a dropped poll cannot make a live claim
         vanish off the screen. Watched for real: the panel held both claims through a server
         restart while the run list reported unreachable. */
      if (!everLoaded.current) setFailure(describeFailure(err))
    }
  }, [])

  /* THE POLL STOPS WHEN NOTHING IS HELD, which is the ordinary state — `stopWhenNotLive`
     (D207) is exactly this panel's own shape: one unconditional read on mount, and no
     more requests at all once the answer holds no claims. A timer running forever against a
     route that answers an empty list on a healthy store is the kind of cost nobody notices
     and nobody needs, which is the same argument this poll always made for itself. */
  usePoll<{ claims: readonly SubmissionClaim[] }>({
    fn: getSubmissions,
    onData: (answer) => {
      everLoaded.current = true
      setClaims(answer.claims)
      setFailure(null)
    },
    onError: (err) => {
      if (!everLoaded.current) setFailure(describeFailure(err))
    },
    isLive: (answer) => answer.claims.length > 0,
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

  const release = useCallback(
    async (claim: SubmissionClaim) => {
      setReleasing(claim.receipt)
      try {
        const answer = await afterWrite(() => releaseSubmission(claim.receipt))
        /* `answer.claims` IS DELIBERATELY NOT ADOPTED HERE. It is the correct list and it is
           the list this row has left — adopting it is what moved the page 156px under the
           operator's finger. The row is marked instead, and the next poll takes the server's
           answer whole. */
        setReleased((held) => new Set(held).add(claim.receipt))
        /* A RECEIPT, BECAUSE A RELEASE IS A WRITE WITH A FIGURE ON IT. `released: false` is
           the already-released answer and is a status rather than a receipt — nothing
           happened, so there is nothing to account for. */
        toast(
          answer.released
            ? {
                kind: 'receipt',
                title: `Released ${cardCount(answer.cards)}`,
                body: `${answer.run ?? answer.receipt} no longer locks ${answer.cards === 1 ? 'it. Another send may buy it' : 'them. Another send may buy them'} now.`,
                icon: 'unlock',
              }
            : {
                kind: 'status',
                title: `${answer.run ?? answer.receipt} was already released`,
              },
        )
      } catch (err) {
        /* A release with no answer may have landed. A second one releases nothing twice. */
        toast(
          gotNoAnswer(err)
            ? noAnswerToast(err, () =>
                unconfirmedWrite('release', `${claim.run ?? claim.receipt}. If its Release button is still there, press it again.`),
              )
            : refusalToast(err, 'That lock was not released'),
        )
        // Re-read rather than guess: the list is what says whether the claim still stands.
        await read()
      } finally {
        setReleasing(null)
      }
    },
    [read],
  )

  if (failure !== null && claims === null) return null
  if (claims === null || claims.length === 0) return null

  /* THE FIGURES COUNT WHAT IS STILL HELD, never the rows on screen. A row kept for its
     receipt is not holding anything any more, and a headline that counted it would overstate
     what is locked at the one moment the operator is watching it fall. */
  const standing = claims.filter((claim) => !released.has(claim.receipt))
  const stale = standing.filter((claim) => !claim.holder_alive)
  const held = standing.reduce((sum, claim) => sum + claim.cards, 0)
  /* THE NOTICE IS DRAWN OFF THE ROWS ON SCREEN, NOT OFF THE FIGURES, and that is the same
     rule as the row's own receipt one register up (D313). Basing it on `stale` unmounted it
     the instant the press landed and moved everything below the panel 75px — the notice is
     about 75px tall. Its sentence stays TRUE of a just-released row, because that row's
     holder is still gone; what has changed is that its cards are no longer held, which is
     what the headline figure says. So the block leaves on the same poll that removes the row,
     away from the finger. */
  const staleDrawn = claims.filter((claim) => !claim.holder_alive)
  /* The server says when nothing was bought. Without that word a bill may exist. */
  const unbought = staleDrawn.filter((claim) => claim.nothing_bought === true)
  const staleCards = staleDrawn.reduce((sum, claim) => sum + claim.cards, 0)
  const unboughtCards = unbought.reduce((sum, claim) => sum + claim.cards, 0)
  const boughtCards = staleCards - unboughtCards
  const mixed = unboughtCards > 0 && boughtCards > 0

  const closeQuestion = () => setAsking((held) => (held === null ? null : { ...held, open: false }))

  return (
    <section className="claims bn-panel" aria-labelledby="claims-heading">
      <header className="claims-head">
        <h2 className="claims-title" id="claims-heading">
          {/* Read off the rows on screen, like the notice below, so a release moves nothing. */}
          {staleDrawn.length > 0 ? 'Cards locked by a send' : 'Cards locked by a running send'}
        </h2>
        {/* THE WORK, ON THE SCREEN. The count of rows and the count of CARDS are different
            facts and both are worth seeing: one claim over four hundred cards and four claims
            over one card each are the same row count and completely different situations. */}
        <Pill tone={stale.length > 0 ? 'warn' : 'accent'} icon="lock">
          {cardCount(held)} locked by {standing.length} send{standing.length === 1 ? '' : 's'}
        </Pill>
      </header>

      <p className="claims-lede">
        A send locks its cards until answers are banked — avoids billing twice.
        {/* A send that has ended has no finish to wait for. */}
        {staleDrawn.length > 0 ? null : ' Clears when the run finishes.'}
      </p>

      {staleDrawn.length > 0 ? (
        <Notice tone="warn">
          {staleDrawn.length === 1
            ? 'One of these sends is'
            : `${staleDrawn.length} of these sends are`}{' '}
          no longer running, and {staleDrawn.length === 1 ? 'its' : 'their'}{' '}
          {staleCards === 1 ? 'card stays' : 'cards stay'} locked.
          {boughtCards > 0 ? ` ${billSentence(boughtCards, mixed)}` : null}
          {unboughtCards > 0 ? ` ${freeSentence(unboughtCards, mixed)}` : null}
        </Notice>
      ) : null}

      <ul className="claims-list bn-list">
        {claims.map((claim) => (
          <li className="claims-row" key={claim.receipt}>
            <div className="claims-what">
              <span className="claims-who">{claim.run ?? 'Starting up'}</span>
              <span className="claims-meta">
                {cardCount(claim.cards)} (started {started(claim.started_at)})
                {/* With both kinds drawn, the row says which one the notice calls safe. */}
                {mixed && !claim.holder_alive && claim.nothing_bought === true ? ', nothing bought' : null}
              </span>
              {/* Enough of the positions to recognise which selection this is — two or three
                  is what tells a double-click from a drawer you had forgotten about. */}
              <span className="claims-sample">
                {claim.sample.join(', ')}
                {claim.cards > claim.sample.length ? ` and ${claim.cards - claim.sample.length} more` : ''}
              </span>
            </div>
            <div className="claims-act">
              {released.has(claim.receipt) ? (
                /* THE CONTROL BECAME ITS OWN RESULT, in the slot it stood in (D57). The row
                   goes on the next poll, not under the finger. */
                <Pill tone="ok" icon="check">
                  Released {cardCount(claim.cards)}
                </Pill>
              ) : claim.holder_alive ? (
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
                    Release {cardCount(claim.cards)}
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="claims-receipt">
        {/* THE RECEIPT, ON SCREEN. It is what the release takes and what both refusals name,
            so it is the one string that joins this panel to the sentence an operator met. */}
        Receipts: {claims.map((claim) => claim.receipt).join(', ')}
      </p>
      <ConfirmSheet
        open={asking?.open === true}
        onClose={closeQuestion}
        onConfirm={() => {
          if (asking === null || !asking.open) return
          closeQuestion()
          void release(asking.claim)
        }}
        title={asking === null ? '' : `Release ${cardCount(asking.claim.cards)}?`}
        confirmLabel={asking === null ? '' : `Release ${cardCount(asking.claim.cards)}`}
      >
        {asking === null ? null : (
          <p>
            {/* The server says when nothing was bought. Without that word a bill may exist. */}
            {asking.claim.nothing_bought === true
              ? freeSentence(asking.claim.cards, false)
              : billSentence(asking.claim.cards, false)}
          </p>
        )}
      </ConfirmSheet>
    </section>
  )
}

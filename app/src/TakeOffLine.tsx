import { useEffect, useState } from 'react'

import { clockTime } from './dates'
import { CardLine } from './kit'
import { count } from './kit/dataRules'
import { holdToast, toastOnce, ToastLine, ToastPress } from './kit/toast'
import { refresh as refreshLive } from './liveCheck'
import { describeFailure, failureTone, refusalToast, screenLine, type Failure } from './server'
import { pressRefusedSays, SignInPress, useSavedSince, useSignIn } from './SignIn'
import { pressTakeOff, viewOf, type TakeOffView } from './takeOff'
import type { CardAim, MasterTakeOff, TakeOffOffer } from './types'

/* THE TAKE-OFF LINE ON A MASTER-SET RETIRE RECEIPT (`docs/specs/master-set.md`, section 5): "Take
 * It Off TCGplayer" at the pull, and the answer in the same place. Whatever is left undone waits
 * on Pricing's send card, and the line says so. The toast fades 20 seconds after the pull; while
 * the press runs it waits (`holdToast`), and the answer then stands for a full receipt's time.
 *
 * THE SAME LINE MAKES ROOM FOR A CORRECTION (D252), on the refusal that says how many live copies
 * may have to come down (`offerTakeOff`). `room` chooses that press and its words. */

/** A refusal that carries take-offs, as a toast with one press for each listing. False, and no
 *  toast, for any other failure. The refusal stays until it is closed, so its presses do too.
 *  `saidBeside` is for a screen that already says the refusal: the toast then carries only the presses. */
export function offerTakeOff(err: unknown, title: string, { saidBeside = false } = {}): boolean {
  const offers = (describeFailure(err).data as { take_offs?: TakeOffOffer[] } | undefined)?.take_offs
  if (offers === undefined) return false
  const toastId = { current: 0 }
  toastId.current = toastOnce({
    ...refusalToast(err, title),
    ...(saidBeside && { body: undefined }),
    /* One toast for these listings: the same refusal again takes its place, so no second press piles up. */
    about: `take-off ${offers.map((offer) => offer.sku).join(' ')}`,
    extra: offers.map((offer) => (
      <TakeOffLine key={offer.sku} at={offer} name={offer.name} start={offered(offer)} room={offer} toastId={toastId} />
    )),
  })
  return true
}

/** A correction's take-off as it stands before its press. */
const offered = (offer: TakeOffOffer): MasterTakeOff => ({
  state: 'offered',
  sku: offer.sku,
  excess: offer.copies,
  closed_on_hand: 0,
  taken_off: 0,
  stamp: null,
  failure: null,
  press: true,
})

/** The card the receipt is for, and where its take-off stood when the card was retired. */
export function TakeOffLine({
  at,
  name,
  start,
  room,
  toastId,
}: {
  readonly at: CardAim
  readonly name: string
  readonly start: MasterTakeOff
  /** Set for the press before a correction: what the refusal offered. */
  readonly room?: TakeOffOffer
  /** The receipt's toast id, set once the toast exists: a press happens later than the toast. */
  readonly toastId: { current: number }
}) {
  const [view, setView] = useState<TakeOffView>(viewOf(start.state))
  /* What answered last: the pull, then each press. A sign-in refusal is asked about on this. */
  const [answer, setAnswer] = useState<object>(start)
  const [busy, setBusy] = useState(false)
  const [taken, setTaken] = useState(start.taken_off)
  const [checkAfter, setCheckAfter] = useState<string | null>(null)
  /* A correction's button that the server says no longer fits: it takes no second press. */
  const [changed, setChanged] = useState(false)
  /* Why the last press was refused. A correction's press says it: nothing else on screen does. */
  const [why, setWhy] = useState<Failure | null>(null)
  /* The copies TCGplayer lists above what is on hand: what the store reckoned at the pull. */
  const listed = Math.max(1, start.excess)
  const off = taken > 0 ? taken : listed

  /* A sign-in that is missing or expired draws its press here. The take-off press is back once a save comes after that
     refusal, made here or anywhere else on the screen, and Undo of the save says the refusal again. A save that a
     sign-in set outside the app shadows counts only where it was pressed here. */
  const signIn = useSignIn(null, view === 'nosession')
  const savedSince = useSavedSince()
  const shown: TakeOffView = view === 'nosession' && (savedSince(answer) || signIn.phase.kind === 'done') ? 'offer' : view
  const unsaved = pressRefusedSays(signIn.phase)
  /* THE RECEIPT WAITS WHILE THE MAC IS ASKED FOR CHROME'S KEY, as it does while the take-off runs. */
  useEffect(() => {
    if (!signIn.working) return
    const id = toastId.current
    holdToast(id, true)
    return () => holdToast(id, false)
  }, [signIn.working, toastId])

  const press = async () => {
    /* What is drawn stays drawn while the press runs, though the reset forgets a save made here. */
    setView(shown)
    signIn.reset()
    setBusy(true)
    holdToast(toastId.current, true)
    const outcome = await pressTakeOff(at, room)
    setAnswer(outcome)
    setView(outcome.view)
    setTaken(outcome.taken)
    setCheckAfter(outcome.checkAfter)
    setChanged(outcome.failure?.code === 'take_off_changed' || outcome.failure?.code === 'take_off_not_needed')
    setWhy(outcome.failure)
    setBusy(false)
    holdToast(toastId.current, false)
    /* A correction waits on the live check. This read schedules it from any screen (`liveCheck.ts`). */
    if (room !== undefined) void refreshLive()
  }
  const pressWith = (label: string) => (
    <ToastPress busy={busy} onPress={() => void press()}>
      {label}
    </ToastPress>
  )

  /* A correction's take-off keeps no list on Pricing and has no Undo: the next move is the refused act
     again, a correction or a Review answer. */
  const correcting = room !== undefined
  const again = room?.then === 'answer again' ? 'Answer again' : 'Correct the card again'
  const onMac = signIn.off ? ' on the Mac' : ''

  return (
    <ToastLine
      current={changed ? 'changed' : shown}
      states={{
        offer: {
          /* Beside a refusal the button says the act, so the line says only which listing it is. Two listings can
             share a name, a set and a number, so the condition and the card's place tell them apart. */
          text: correcting ? (
            <>
              <CardLine name={name || undefined} set={room.set_name} number={room.number} condition={room.condition} />
              <div>{room.place}</div>
            </>
          ) : (
            `TCGplayer still lists ${count(listed, 'copy', 'copies')} you no longer hold. Leave it, and Pricing keeps it on a list.`
          ),
          press: pressWith(correcting ? `Take ${listed} ${listed === 1 ? 'Copy' : 'Copies'} Off TCGplayer` : 'Take It Off TCGplayer'),
        },
        sent: {
          tone: 'ok',
          icon: 'check',
          text: `TCGplayer accepted: ${count(off, 'copy', 'copies')} of ${name} ${off === 1 ? 'is' : 'are'} off. ${
            correcting
              ? `Banchi checks TCGplayer${checkAfter === null ? '' : ` after ${clockTime(checkAfter)}`}, while the app is open or when you next open Pricing. ${again} after that and before your next send, which would list ${off === 1 ? 'it' : 'them'} again.`
              : `Undo lists ${off === 1 ? 'it' : 'them'} again at your next send.`
          }`,
        },
        failed: {
          tone: correcting && why !== null ? failureTone(why) : 'danger',
          icon: 'alert',
          text: correcting
            ? why === null
              ? 'Nothing came off TCGplayer.'
              : screenLine(why)
            : 'TCGplayer did not take it, so nothing went live. It waits on Pricing, and the card stays in your master set.',
          press: pressWith('Try again'),
        },
        unconfirmed: {
          tone: 'warn',
          icon: 'alert',
          text: `TCGplayer did not confirm the take-off, so it may have gone. ${
            correcting ? 'Open Pricing later, so Banchi can check TCGplayer.' : 'It waits on Pricing until a check settles it.'
          }`,
          press: pressWith('Try again'),
        },
        matches: {
          tone: 'ok',
          icon: 'check',
          text: correcting
            ? `TCGplayer already lists few enough. Nothing was sent. ${again}.`
            : 'TCGplayer already lists only what you hold. Nothing was sent.',
        },
        ...(correcting && {
          changed: {
            tone: 'warn' as const,
            icon: 'alert' as const,
            text: `This listing has changed since this button was shown, so nothing was sent. ${again} to see what it needs now.`,
          },
        }),
        onway: { tone: 'info', icon: 'info', text: 'The take-off is on its way to TCGplayer. Pricing shows it until it is done.' },
        nosession: {
          tone: 'warn',
          icon: 'alert',
          /* Another device draws no press here, so the sentence says where the sign-in works. */
          text:
            unsaved === null || signIn.off
              ? correcting
                ? `TCGplayer is not signed in, so nothing came off. Sign in${onMac}, then take it off.`
                : `TCGplayer is not signed in, so ${count(listed, 'copy', 'copies')} ${listed === 1 ? 'stays' : 'stay'} listed. It waits on Pricing until you sign in${onMac}.`
              : correcting
                ? unsaved
                : `${unsaved} The card waits on Pricing.`,
          press: <SignInPress signIn={signIn} inToast />,
        },
      }}
    />
  )
}

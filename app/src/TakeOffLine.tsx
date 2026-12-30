import { useEffect, useState } from 'react'

import { count } from './kit/dataRules'
import { holdToast, toast, ToastLine, ToastPress } from './kit/toast'
import { describeFailure, refusalToast } from './server'
import { pressRefusedSays, SignInPress, useSavedSince, useSignIn } from './SignIn'
import { pressTakeOff, viewOf, type TakeOffView } from './takeOff'
import type { CardAim, MasterTakeOff, TakeOffOffer } from './types'

/* THE TAKE-OFF LINE ON A MASTER-SET RETIRE RECEIPT (`docs/specs/master-set.md`, section 5): "Take
 * It Off TCGplayer" at the pull, and the answer in the same place. Whatever is left undone waits
 * on Pricing's send card, and the line says so. The toast fades 20 seconds after the pull; while
 * the press runs it waits (`holdToast`), and the answer then stands for a full receipt's time.
 *
 * THE SAME LINE MAKES ROOM FOR A CORRECTION (D252), on the refusal that says how many live copies
 * must come down (`offerTakeOff`). `leaving` chooses that press and its words. */

/** A refusal that carries a take-off, as a toast with its press. False, and no toast, for any
 *  other failure. The refusal stays until it is closed, so the press does too. */
export function offerTakeOff(err: unknown, title: string): boolean {
  const offer = (describeFailure(err).data as { take_off?: TakeOffOffer } | undefined)?.take_off
  if (offer === undefined) return false
  const toastId = { current: 0 }
  const start: MasterTakeOff = {
    state: 'offered',
    sku: null,
    excess: offer.copies,
    closed_on_hand: 0,
    taken_off: 0,
    stamp: null,
    failure: null,
    press: true,
  }
  toastId.current = toast({
    ...refusalToast(err, title),
    extra: <TakeOffLine at={offer} name={offer.name} start={start} leaving={offer.leaving} toastId={toastId} />,
  })
  return true
}

/** The card the receipt is for, and where its take-off stood when the card was retired. */
export function TakeOffLine({
  at,
  name,
  start,
  leaving,
  toastId,
}: {
  readonly at: CardAim
  readonly name: string
  readonly start: MasterTakeOff
  /** Set for the press before a correction: how many cards are to move off the listing. */
  readonly leaving?: number
  /** The receipt's toast id, set once the toast exists: a press happens later than the toast. */
  readonly toastId: { current: number }
}) {
  const [view, setView] = useState<TakeOffView>(viewOf(start.state))
  /* What answered last: the pull, then each press. A sign-in refusal is asked about on this. */
  const [answer, setAnswer] = useState<object>(start)
  const [busy, setBusy] = useState(false)
  const [taken, setTaken] = useState(start.taken_off)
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
    const outcome = await pressTakeOff(at, leaving)
    setAnswer(outcome)
    setView(outcome.view)
    setTaken(outcome.taken)
    setBusy(false)
    holdToast(toastId.current, false)
  }
  const pressWith = (label: string) => (
    <ToastPress busy={busy} onPress={() => void press()}>
      {label}
    </ToastPress>
  )

  /* A correction's take-off keeps no list on Pricing and has no Undo: the next move is to correct the card. */
  const room = leaving !== undefined
  const onMac = signIn.off ? ' on the Mac' : ''

  return (
    <ToastLine
      current={shown}
      states={{
        offer: {
          text: room
            ? `Banchi can take ${count(listed, 'copy', 'copies')} off TCGplayer for you.`
            : `TCGplayer still lists ${count(listed, 'copy', 'copies')} you no longer hold. Leave it, and Pricing keeps it on a list.`,
          press: pressWith(room ? `Take ${listed} ${listed === 1 ? 'Copy' : 'Copies'} Off TCGplayer` : 'Take It Off TCGplayer'),
        },
        sent: {
          tone: 'ok',
          icon: 'check',
          text: `TCGplayer accepted: ${count(off, 'copy', 'copies')} of ${name} ${off === 1 ? 'is' : 'are'} off. ${
            room ? 'Correct the card again once Banchi has checked TCGplayer.' : `Undo lists ${off === 1 ? 'it' : 'them'} again at your next send.`
          }`,
        },
        failed: {
          tone: 'danger',
          icon: 'alert',
          text: room
            ? 'TCGplayer did not take it, so nothing came off.'
            : 'TCGplayer did not take it, so nothing went live. It waits on Pricing, and the card stays in your master set.',
          press: pressWith('Try again'),
        },
        unconfirmed: {
          tone: 'warn',
          icon: 'alert',
          text: `TCGplayer did not confirm the take-off, so it may have gone. ${
            room ? 'Banchi checks TCGplayer before it settles.' : 'It waits on Pricing until a check settles it.'
          }`,
          press: pressWith('Try again'),
        },
        matches: {
          tone: 'ok',
          icon: 'check',
          text: room
            ? 'TCGplayer already lists few enough. Nothing was sent. Correct the card again.'
            : 'TCGplayer already lists only what you hold. Nothing was sent.',
        },
        onway: { tone: 'info', icon: 'info', text: 'The take-off is on its way to TCGplayer. Pricing shows it until it is done.' },
        nosession: {
          tone: 'warn',
          icon: 'alert',
          /* Another device draws no press here, so the sentence says where the sign-in works. */
          text:
            unsaved === null || signIn.off
              ? room
                ? `TCGplayer is not signed in, so nothing came off. Sign in${onMac}, then take it off.`
                : `TCGplayer is not signed in, so ${count(listed, 'copy', 'copies')} ${listed === 1 ? 'stays' : 'stay'} listed. It waits on Pricing until you sign in${onMac}.`
              : room
                ? unsaved
                : `${unsaved} The card waits on Pricing.`,
          press: <SignInPress signIn={signIn} inToast />,
        },
      }}
    />
  )
}

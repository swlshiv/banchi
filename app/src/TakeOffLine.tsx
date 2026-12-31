import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'

import { clockTime } from './dates'
import { Button, CardLine, ServerSaid } from './kit'
import { count } from './kit/dataRules'
import { holdToast, toastOnce, ToastLine, ToastPress } from './kit/toast'
import { refresh as refreshLive } from './liveCheck'
import { failureTone, screenLine, type Failure } from './server'
import { pressRefusedSays, SignInPress, useSavedSince, useSignIn } from './SignIn'
import { pressTakeOff, viewOf, type TakeOffOutcome, type TakeOffView } from './takeOff'
import type { CardAim, MasterTakeOff, TakeOffOffer } from './types'

/* THE TAKE-OFF LINE ON A MASTER-SET RETIRE RECEIPT (`docs/specs/master-set.md`, section 5): "Take
 * It Off TCGplayer" at the pull, and the answer in the same place. Whatever is left undone waits
 * on Pricing's send card, and the line says so. The toast fades 20 seconds after the pull; while
 * the press runs it waits (`holdToast`), and the answer then stands for a full receipt's time.
 *
 * THE SAME LINE MAKES ROOM FOR A CORRECTION (D252), under the refusal that says how many live copies
 * may have to come down: in Review's notice, else in a toast (`offerTakeOff`). `room` chooses that press and its words. */

/* WHERE EACH TAKE-OFF STANDS, held by its offer and outside every line. Review's notice, a toast and a line drawn
 * again then show one answer, and a press that ends after its line has gone is not lost. */
type Stands = { readonly view: TakeOffView; readonly outcome: TakeOffOutcome | null; readonly busy: boolean }

const stands = new WeakMap<object, Stands>()
const watchers = new Set<() => void>()
let puts = 0

function put(key: object, next: Stands): void {
  stands.set(key, next)
  puts += 1
  for (const tell of watchers) tell()
}

const watch = (tell: () => void) => {
  watchers.add(tell)
  return () => void watchers.delete(tell)
}

/** The take-offs that a refusal carries (D252). None for any other failure. */
export function takeOffsOf(failure: { readonly data?: unknown }): readonly TakeOffOffer[] {
  return (failure.data as { take_offs?: TakeOffOffer[] } | undefined)?.take_offs ?? []
}

/** The question: has a press on one of these offers been answered? An answer draws the caller again. */
export function useTakeOffAnswered(): (offers: readonly TakeOffOffer[]) => boolean {
  useSyncExternalStore(watch, () => puts)
  return (offers) => offers.some((offer) => (stands.get(offer)?.outcome ?? null) !== null)
}

const NOT_SAVED = 'Your change was not saved, because TCGplayer might have shown more copies of a listing than you would hold.'

/** A refusal's own words, until a press under them is answered. They name a button that is then gone or renamed, and
 *  copies that may have come down, so a sentence that stays true takes their room (`bn-room`). `silent` is for words
 *  whose notice says that sentence on another line: the room then stays empty. */
export function TakeOffSaid({ offers, children, kept, silent = false }: { readonly offers: readonly TakeOffOffer[]; readonly children: ReactNode; readonly kept?: ReactNode; readonly silent?: boolean }) {
  const answered = useTakeOffAnswered()(offers)
  return (
    <div className="bn-room">
      <div className={answered ? 'bn-unseen' : undefined}>{children}</div>
      <div className={answered && !silent ? undefined : 'bn-unseen'}>
        {NOT_SAVED}
        {kept}
      </div>
    </div>
  )
}

/** A refusal that carries take-offs, as a toast that says why, with one press for each listing. The toast's id, or
 *  null and no toast for any other failure. The refusal stays until it is closed, so its presses do too. */
export function offerTakeOff(failure: Failure, title: string): number | null {
  const offers = takeOffsOf(failure)
  if (offers.length === 0) return null
  const toastId = { current: 0 }
  const line = screenLine(failure)
  toastId.current = toastOnce({
    kind: 'refusal',
    tone: failureTone(failure),
    title,
    /* One toast for these listings: the same refusal again takes its place, so no second press piles up. */
    about: `take-off ${offers.map((offer) => offer.sku).join(' ')}`,
    extra: [
      <div key="why" className="bn-toast-body">
        <TakeOffSaid offers={offers} kept={<ServerSaid detail={line} className="bn-said-alone" />}>
          {line}
        </TakeOffSaid>
      </div>,
      ...offers.map((offer) => <OfferedTakeOff key={offer.sku} offer={offer} toastId={toastId} />),
    ],
  })
  return toastId.current
}

/** The line of one offered take-off, in a toast or in a notice (`inNotice`). */
export function OfferedTakeOff({ offer, toastId, inNotice }: { readonly offer: TakeOffOffer; readonly toastId?: { readonly current: number }; readonly inNotice?: boolean }) {
  return <TakeOffLine at={offer} name={offer.name} start={offered(offer)} room={offer} toastId={toastId} inNotice={inNotice} />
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

/** No toast holds a line that a notice draws: no toast has this id. */
const NO_TOAST = { current: 0 }

/** The card the receipt is for, and where its take-off stood when the card was retired. */
export function TakeOffLine({
  at,
  name,
  start,
  room,
  toastId = NO_TOAST,
  inNotice = false,
}: {
  readonly at: CardAim
  readonly name: string
  readonly start: MasterTakeOff
  /** Set for the press before a correction: what the refusal offered. */
  readonly room?: TakeOffOffer
  /** The receipt's toast id, set once the toast exists: a press happens later than the toast. */
  readonly toastId?: { readonly current: number }
  /** A notice holds the line: its press is a notice's button. */
  readonly inNotice?: boolean
}) {
  const key = room ?? start
  const held = useSyncExternalStore(watch, () => stands.get(key))
  const view = held?.view ?? viewOf(start.state)
  const busy = held?.busy ?? false
  const outcome = held?.outcome ?? null
  /* What answered last: the pull, then each press. A sign-in refusal is asked about on this. */
  const [pulled] = useState<object>(start)
  const answer = outcome ?? pulled
  const taken = outcome?.taken ?? start.taken_off
  const checkAfter = outcome?.checkAfter ?? null
  /* Why the last press was refused. A correction's press says it: nothing else on screen does. */
  const why = outcome?.failure ?? null
  /* A correction's button that the server says no longer fits: it takes no second press. */
  const changed = why?.code === 'take_off_changed' || why?.code === 'take_off_not_needed'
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
    put(key, { view: shown, outcome, busy: true })
    signIn.reset()
    holdToast(toastId.current, true)
    const next = await pressTakeOff(at, room)
    put(key, { view: next.view, outcome: next, busy: false })
    holdToast(toastId.current, false)
    /* A correction waits on the live check. This read schedules it from any screen (`liveCheck.ts`). */
    if (room !== undefined) void refreshLive()
  }
  const pressWith = (label: string) =>
    inNotice ? (
      <Button size="sm" busy={busy} onClick={() => void press()} words="only-primary">
        {label}
      </Button>
    ) : (
      <ToastPress busy={busy} onPress={() => void press()}>
        {label}
      </ToastPress>
    )

  /* A correction's take-off keeps no list on Pricing and has no Undo: the next move is the refused act
     again, a correction or a Review answer. */
  const correcting = room !== undefined
  const again = room?.then === 'answer again' ? 'Answer again' : 'Correct the card again'
  const onMac = signIn.off ? ' on the Mac' : ''
  /* Which listing the line is about, in every state, so an answer and its Try again are never another card's. Two
     listings can share a name, a set and a number, so the condition and the card's place tell them apart. */
  const listing =
    room === undefined ? null : (
      <>
        <CardLine name={name || undefined} set={room.set_name} number={room.number} condition={room.condition} />
        <div>{room.place}</div>
      </>
    )
  const says = (text: string) =>
    listing === null ? (
      text
    ) : (
      <>
        {listing}
        <div>{text}</div>
      </>
    )

  return (
    <ToastLine
      current={changed ? 'changed' : shown}
      states={{
        offer: {
          /* Under a refusal the button says the act, so the line says only which listing it is. */
          text: listing ?? `TCGplayer still lists ${count(listed, 'copy', 'copies')} you no longer hold. Leave it, and Pricing keeps it on a list.`,
          press: pressWith(correcting ? `Take ${listed} ${listed === 1 ? 'Copy' : 'Copies'} Off TCGplayer` : 'Take It Off TCGplayer'),
        },
        sent: {
          tone: 'ok',
          icon: 'check',
          text: says(
            `TCGplayer accepted: ${count(off, 'copy', 'copies')} of ${name} ${off === 1 ? 'is' : 'are'} off. ${
              correcting
                ? `Banchi checks TCGplayer${checkAfter === null ? '' : ` after ${clockTime(checkAfter)}`}, while the app is open or when you next open Pricing. ${again} after that and before your next send, which would list ${off === 1 ? 'it' : 'them'} again.`
                : `Undo lists ${off === 1 ? 'it' : 'them'} again at your next send.`
            }`,
          ),
        },
        failed: {
          tone: correcting && why !== null ? failureTone(why) : 'danger',
          icon: 'alert',
          text: says(
            correcting
              ? why === null
                ? 'Nothing came off TCGplayer.'
                : screenLine(why)
              : 'TCGplayer did not take it, so nothing went live. It waits on Pricing, and the card stays in your master set.',
          ),
          press: pressWith('Try again'),
        },
        unconfirmed: {
          tone: 'warn',
          icon: 'alert',
          text: says(
            `TCGplayer did not confirm the take-off, so it may have gone. ${
              correcting ? 'Open Pricing later, so Banchi can check TCGplayer.' : 'It waits on Pricing until a check settles it.'
            }`,
          ),
          press: pressWith('Try again'),
        },
        matches: {
          tone: 'ok',
          icon: 'check',
          text: says(correcting ? `TCGplayer already lists few enough. Nothing was sent. ${again}.` : 'TCGplayer already lists only what you hold. Nothing was sent.'),
        },
        ...(correcting && {
          changed: {
            tone: 'warn' as const,
            icon: 'alert' as const,
            text: says(`This listing has changed since this button was shown, so nothing was sent. ${again} to see what it needs now.`),
          },
        }),
        onway: { tone: 'info', icon: 'info', text: says('The take-off is on its way to TCGplayer. Pricing shows it until it is done.') },
        nosession: {
          tone: 'warn',
          icon: 'alert',
          /* Another device draws no press here, so the sentence says where the sign-in works. */
          text: says(
            unsaved === null || signIn.off
              ? correcting
                ? `TCGplayer is not signed in, so nothing came off. Sign in${onMac}, then take it off.`
                : `TCGplayer is not signed in, so ${count(listed, 'copy', 'copies')} ${listed === 1 ? 'stays' : 'stay'} listed. It waits on Pricing until you sign in${onMac}.`
              : correcting
                ? unsaved
                : `${unsaved} The card waits on Pricing.`,
          ),
          press: <SignInPress signIn={signIn} inToast={!inNotice} />,
        },
      }}
    />
  )
}

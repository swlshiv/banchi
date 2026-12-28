/* THE SAVES THAT A SCREEN HAS NOT HAD ANSWERED. A press moves the screen on at once, so what was pressed is held here
 * until the store answers. It lives outside the screen, as the write line does (D329), so a move to another screen
 * loses neither the save nor the card it holds. */

import { ServerError, gotNoAnswer } from './server'
import { cancel, queueWrite, type LineJob } from './writeLine'

/** What the store made of one save. `result` is null where the second send found the first one written. */
export type Outcome =
  | { readonly kind: 'saved'; readonly result: unknown }
  | { readonly kind: 'refused'; readonly error: unknown }
  | { readonly kind: 'unconfirmed'; readonly error: unknown }

/** A save the store does not have, or did not say it has. */
export type Unsaved = Exclude<Outcome, { kind: 'saved' }>

/** `sent`: a save that waited its turn has gone out. */
export type SaveEvent = { readonly kind: 'sent' } | Outcome

/** One save: the cards it holds, by position, and what the screen kept of the press. */
export type Save<Press> = {
  readonly press: Press
  readonly positions: readonly string[]
  readonly job: LineJob
  /** Null until the store has answered. */
  readonly outcome: Outcome | null
}

/** A save with no answer is sent once more, and no third time. `done` is the refusal the second send meets where the first
 *  one did write. With no such code, a refused second send cannot say whether the first one wrote. */
async function sendOnceMore(send: () => Promise<unknown>, done: string | null): Promise<Outcome> {
  try {
    return { kind: 'saved', result: await send() }
  } catch (first) {
    if (!gotNoAnswer(first)) return { kind: 'refused', error: first }
  }
  try {
    return { kind: 'saved', result: await send() }
  } catch (second) {
    if (done !== null && second instanceof ServerError && second.code === done) return { kind: 'saved', result: null }
    return done === null || gotNoAnswer(second) ? { kind: 'unconfirmed', error: second } : { kind: 'refused', error: second }
  }
}

/** The saves of one screen's write line. `unheard` says a save that did not go through while no screen listened. */
export function saveHolder<Press>(line: string, unheard: (press: Press, outcome: Unsaved) => void) {
  type Listener = (save: Save<Press>, event: SaveEvent) => void
  const out = new Set<Save<Press>>()
  /* Saves that did not go through while no screen listened, for the next one. */
  const missed: [Save<Press>, Outcome][] = []
  /* When each card's save landed, so a queue read that was asked for earlier does not ask that card again. */
  const landed = new Map<string, number>()
  let saved = 0
  let listener: Listener | null = null

  return {
    hold(press: Press, positions: readonly string[], what: string, send: () => Promise<unknown>, done: string | null): Save<Press> {
      const save = { press, positions, outcome: null as Outcome | null } as { -readonly [K in keyof Save<Press>]: Save<Press>[K] }
      out.add(save)
      save.job = queueWrite(
        async () => {
          /* The first save in an empty line starts inside `queueWrite`, before there is a job to speak of. */
          if (save.job !== undefined) listener?.(save, { kind: 'sent' })
          const outcome = await sendOnceMore(send, done)
          save.outcome = outcome
          out.delete(save)
          if (outcome.kind === 'saved') {
            saved += 1
            for (const position of positions) landed.set(position, saved)
          }
          if (listener !== null) listener(save, outcome)
          else if (outcome.kind !== 'saved') {
            missed.push([save, outcome])
            unheard(press, outcome)
          }
        },
        { screen: line, what },
      )
      return save
    },

    /** Drops a save that has not been sent. False for one that is out or answered. */
    takeBack(save: Save<Press>): boolean {
      if (!cancel(save.job)) return false
      out.delete(save)
      return true
    },

    /** The saves not yet answered, newest first, as the recent answers are listed. */
    pending: (): Save<Press>[] => [...out].reverse(),

    /** The positions of the cards a save holds. */
    held: (): ReadonlySet<string> => new Set([...out].flatMap((save) => save.positions)),

    /** A point to ask `savedSince` about. */
    mark: (): number => saved,

    /** The positions whose saves landed after `mark`. */
    savedSince: (mark: number): ReadonlySet<string> => new Set([...landed].flatMap(([position, at]) => (at > mark ? [position] : []))),

    /** Settles once every write pressed before this call has been answered. */
    turn: (): Promise<void> => queueWrite(() => Promise.resolve(), { screen: line }).done,

    listen(next: Listener): () => void {
      listener = next
      for (const [save, outcome] of missed.splice(0)) next(save, outcome)
      return () => {
        if (listener === next) listener = null
      }
    },
  }
}

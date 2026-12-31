/* THE SAVES THAT A SCREEN HAS NOT HAD ANSWERED. A press moves the screen on at once, so what was pressed is held here
 * until the store answers. It lives outside the screen, as the write line does (D329), so a move to another screen
 * loses neither the save nor the card it holds.
 * The Orders walk keeps a holder of its own (`app/src/OrdersWalkPane.tsx` `lineSales`) until that screen moves onto this one. */

import { ServerError, gotNoAnswer } from './server'
import { cancel, queueWrite, type LineJob } from './writeLine'

/** What the store made of one save. `settled` marks an unconfirmed one whose card the second send found no longer
 *  waiting: it does not come back, and nothing says whose write that was. `skipped` is a press that was never sent,
 *  because it depended on a save that did not go through: `said` says so to the person. */
export type Outcome =
  | { readonly kind: 'saved'; readonly result: unknown }
  | { readonly kind: 'refused'; readonly error: unknown }
  | { readonly kind: 'unconfirmed'; readonly error: unknown; readonly settled?: true }
  | { readonly kind: 'skipped'; readonly said: string }

/** A save the store does not have, or did not say it has. */
export type Unsaved = Exclude<Outcome, { kind: 'saved' }>

/** `sent`: a save that waited its turn has gone out. */
export type SaveEvent = { readonly kind: 'sent' } | Outcome

/** One save: the keys of the cards it holds, and what the screen kept of the press. A key is whatever the screen names a
 *  card by, and the holder only compares it. */
export type Save<Press> = {
  readonly press: Press
  readonly keys: readonly string[]
  readonly job: LineJob
  /** Null until the store has answered, and for good on a save taken back before it was sent. */
  readonly outcome: Outcome | null
  /** Set on a reversal that `undo` queued: the save it takes back. */
  readonly undoes?: Save<Press>
}

export type Choice<Press> = {
  /** Sends a save with no answer once more. Turn it on only where the server refuses a repeat: a write it takes twice
   *  would happen twice. `settledCode` is the refusal that says the card no longer waits. */
  readonly again?: { readonly settledCode: string | null }
  /** A save of this holder that the press depends on. */
  readonly after?: Save<Press>
}

/** A save is sent once, and once more only where the caller chose that. No third time. The settled refusal proves no
 *  write of this save, since another device may have done it. With no such code, a refused second send cannot say
 *  whether the first one wrote. */
async function deliver(send: () => Promise<unknown>, again: Choice<unknown>['again']): Promise<Outcome> {
  try {
    return { kind: 'saved', result: await send() }
  } catch (first) {
    if (!gotNoAnswer(first)) return { kind: 'refused', error: first }
    if (again === undefined) return { kind: 'unconfirmed', error: first }
  }
  const { settledCode } = again
  try {
    return { kind: 'saved', result: await send() }
  } catch (second) {
    if (settledCode !== null && second instanceof ServerError && second.code === settledCode) return { kind: 'unconfirmed', error: second, settled: true }
    return settledCode === null || gotNoAnswer(second) ? { kind: 'unconfirmed', error: second } : { kind: 'refused', error: second }
  }
}

/** The saves of one screen's write line. `unheard` says a save that did not go through while no screen listened. */
export function saveHolder<Press>(line: string, unheard: (press: Press, outcome: Unsaved, save: Save<Press>) => void) {
  type Listener = (save: Save<Press>, event: SaveEvent) => void
  const out = new Set<Save<Press>>()
  /* Saves that did not go through while no screen listened, for the next one. */
  const missed: [Save<Press>, Outcome][] = []
  /* When each card's save landed, so a queue read that was asked for earlier does not ask that card again. */
  const landed = new Map<string, number>()
  const takenBack = new WeakSet<Save<Press>>()
  /* The reversal last queued for a save. */
  const reversals = new WeakMap<Save<Press>, Save<Press>>()
  let saved = 0
  let listener: Listener | null = null

  /* Why a press that depends on `before` is not sent, or null where it goes. The line is first in, first out, so `before`
     has answered or was taken back. A reversal is built from a saved answer. Any other press is held back only where the
     store surely does not have `before`. */
  const stopped = (before: Save<Press>, reversal: boolean): string | null => {
    const lead = reversal ? 'The Undo was not sent' : 'Not sent'
    if (takenBack.has(before)) return `${lead}, because the save before it was undone.`
    const kind = before.outcome?.kind
    if (kind === 'refused') return `${lead}, because the save before it was refused.`
    if (kind === 'skipped') return `${lead}, because the save before it was not sent.`
    if (reversal && kind === 'unconfirmed') return `${lead}, because the save before it was not confirmed.`
    return null
  }

  const enqueue = (press: Press, keys: readonly string[], what: string, send: () => Promise<unknown>, { again, after }: Choice<Press>, undoes?: Save<Press>): Save<Press> => {
    const save = { press, keys, undoes, outcome: null as Outcome | null } as { -readonly [K in keyof Save<Press>]: Save<Press>[K] }
    out.add(save)
    save.job = queueWrite(
      async () => {
        const said = after === undefined ? null : stopped(after, undoes !== undefined)
        /* The first save in an empty line starts inside `queueWrite`, before there is a job to speak of. */
        if (said === null && save.job !== undefined) listener?.(save, { kind: 'sent' })
        /* A press that is not sent is told a turn later too, so no listener hears of a save that `hold` has not returned. */
        const outcome = said === null ? await deliver(send, again) : await Promise.resolve<Outcome>({ kind: 'skipped', said })
        save.outcome = outcome
        out.delete(save)
        if (undoes !== undefined) {
          /* A reversal that lands puts the card back, so the save it takes back no longer stands against a read. */
          if (outcome.kind === 'saved') for (const key of keys) landed.delete(key)
        } else if (outcome.kind === 'saved' || (outcome.kind === 'unconfirmed' && outcome.settled === true)) {
          /* A card that no longer waits is off the queue too, whoever wrote it. */
          saved += 1
          for (const key of keys) landed.set(key, saved)
        }
        if (listener !== null) listener(save, outcome)
        else if (outcome.kind !== 'saved') {
          missed.push([save, outcome])
          unheard(press, outcome, save)
        }
      },
      { screen: line, what },
    )
    return save
  }

  /** Drops a save that has not been sent. False for one that is out or answered. */
  const takeBack = (save: Save<Press>): boolean => {
    if (!cancel(save.job)) return false
    out.delete(save)
    takenBack.add(save)
    return true
  }

  return {
    hold(press: Press, keys: readonly string[], what: string, send: () => Promise<unknown>, choice: Choice<Press> = {}): Save<Press> {
      return enqueue(press, keys, what, send, choice)
    },

    takeBack,

    /** Takes a save back. One not sent yet is dropped, and nothing is sent for it (`unsent`). One out or saved has
     *  `reverse` queued behind it, built from its answer when its turn comes, and held as a save of its own
     *  (`Save.undoes`). Null where the store does not have the save, or did not say it has. A second Undo adds nothing
     *  while the first waits, is out or has landed. */
    undo(save: Save<Press>, reverse: (result: unknown) => Promise<unknown>): Save<Press> | 'unsent' | null {
      if (takeBack(save)) return 'unsent'
      if (takenBack.has(save) || (save.outcome !== null && save.outcome.kind !== 'saved')) return null
      const prior = reversals.get(save)
      if (prior !== undefined && !takenBack.has(prior) && (prior.outcome === null || prior.outcome.kind === 'saved')) return prior
      /* `stopped` lets a reversal through only where the save landed, so its answer is there to read. */
      const send = () => reverse((save.outcome as Extract<Outcome, { kind: 'saved' }>).result)
      const reversal = enqueue(save.press, save.keys, 'undo', send, { after: save }, save)
      reversals.set(save, reversal)
      return reversal
    },

    /** The saves not yet answered, newest first, as the recent answers are listed. */
    pending: (): Save<Press>[] => [...out].reverse(),

    /** The keys of the cards a save holds. */
    held: (): ReadonlySet<string> => new Set([...out].flatMap((save) => save.keys)),

    /** A point to ask `savedSince` about. */
    mark: (): number => saved,

    /** The keys whose saves landed after `mark`. */
    savedSince: (mark: number): ReadonlySet<string> => new Set([...landed].flatMap(([key, at]) => (at > mark ? [key] : []))),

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

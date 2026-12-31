// Protects: the one holder of the saves a screen has pressed: a save is sent once unless the caller turns the second send on,
// an Undo never sends what was not saved, and a press that depends on a refused save is not sent and says so.
// Governs: D329 (a press that must wait says so at once); docs/specs/undo.md section 10
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import * as writeLine from '../../src/writeLine'
import { lifted } from './lifted'
import { expect, test } from './unit'

/* THE HOLDER'S API, AS THIS FILE PINS IT. `app/src/pressSaves.ts` exports `saveHolder(line, unheard)`, which has:
 *   hold(press, keys, what, send, choice?)  one save. `choice.again` turns the second send on no answer on (its
 *                                           `settledCode` is the refusal that says the first send may have landed), and
 *                                           `choice.after` names a save this press depends on.
 *   undo(save, reverse)                     `reverse(result)` sends the reversal, built from the saved answer at its turn.
 *   outcome                                 `skipped`, with its sentence in `said`, for a press that was not sent. */
type Outcome = { readonly kind: string; readonly said?: string }
type Save = { readonly job: writeLine.LineJob; readonly outcome: Outcome | null }
type Choice = { readonly again?: { readonly settledCode: string | null }; readonly after?: Save }
type Holder = {
  hold: (press: string, keys: readonly string[], what: string, send: () => Promise<unknown>, choice?: Choice) => Save
  undo: (save: Save, reverse: (result: unknown) => Promise<unknown>) => unknown
  held: () => ReadonlySet<string>
  mark: () => number
  savedSince: (mark: number) => ReadonlySet<string>
  listen: (next: (save: Save, event: Outcome) => void) => () => void
}
type Module = { saveHolder: (line: string, unheard: (press: string, outcome: Outcome) => void) => Holder }

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src')
const HOME = join(SRC, 'pressSaves.ts')
/* Where the holder stood before it was shared. Read while `HOME` is absent, so each case fails on what the holder does. */
const BEFORE = join(SRC, 'reviewSaves.ts')

/* `server.ts` cannot load in the unit tier, so the holder gets the product's own error and its own "no answer" rule. */
type Client = { ServerError: new (code: string, message: string, status: number) => Error }
const server = readFileSync(join(SRC, 'server.ts'), 'utf8')
const client = new Function(
  [
    lifted(server, 'ServerError', 'class'),
    lifted(server, 'isRefusalStatus', 'const'),
    lifted(server, 'gotNoAnswer', 'function'),
    lifted(server, 'failureGotNoAnswer', 'function'),
    'return { ServerError, gotNoAnswer, failureGotNoAnswer }',
  ].join('\n'),
)() as Client

function holderModule(): Module {
  const text = readFileSync(existsSync(HOME) ? HOME : BEFORE, 'utf8')
  const code = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
  const given: Record<string, unknown> = { './server': client, './writeLine': writeLine }
  const exports: Record<string, unknown> = {}
  new Function('require', 'exports', code)((id: string) => {
    if (!(id in given)) throw new Error(`the holder imports ${id}, which this file does not give it`)
    return given[id]
  }, exports)
  return exports as Module
}

function holderOn(line: string): { holder: Holder; unheard: string[] } {
  const unheard: string[] = []
  return { holder: holderModule().saveHolder(line, (press) => unheard.push(press)), unheard }
}

const noAnswer = () => new client.ServerError('unreachable', 'The server did not answer.', 0)
const serverBroke = () => new client.ServerError('http_error', 'The server failed.', 500)
const badBody = () => new TypeError('the body did not parse')
const refused = () => new client.ServerError('already_sold', 'This copy was already sold.', 409)

const answers = (result: unknown) => () => Promise.resolve(result)
const fails = (error: () => Error) => () => Promise.reject(error())

/** A write that answers each send with the next of `replies`, the last one again after that, and counts its sends. */
function sender(...replies: (() => Promise<unknown>)[]) {
  const send = Object.assign(
    () => {
      send.sent += 1
      return replies[Math.min(send.sent, replies.length) - 1]!()
    },
    { sent: 0 },
  )
  return send
}

/** A send that stays out until the case answers it. */
function gated() {
  let resolve: (result: unknown) => void = () => {}
  let reject: (error: unknown) => void = () => {}
  const out = new Promise<unknown>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { send: sender(() => out), resolve, reject }
}

/** A reversal that records the answer each call was built from. */
function reversal() {
  const built: unknown[] = []
  return { built, reverse: (result: unknown) => (built.push(result), Promise.resolve({})) }
}

function needsUndo(holder: Holder): void {
  expect(typeof holder.undo, 'the holder has no undo, so a screen cannot take back a save through it').toBe('function')
}

test('the holder has one home, app/src/pressSaves.ts', () => {
  expect(existsSync(HOME), 'the save holder is not shared: app/src/pressSaves.ts is not there').toBe(true)
  expect(existsSync(BEFORE), 'app/src/reviewSaves.ts still stands, a second holder beside the shared one').toBe(false)
})

test('a save with no answer is sent once, and reads as maybe written', async () => {
  const { holder } = holderOn('unit-once')
  for (const [name, error] of [['a lost connection', noAnswer], ['a 500', serverBroke], ['a body that did not parse', badBody]] as const) {
    const send = sender(fails(error))
    const save = holder.hold(name, ['cid-a'], 'sale', send)
    expect([...holder.held()], 'a card id is held as it was given while its save is out').toEqual(['cid-a'])
    await save.job.done
    expect(send.sent, `${name}: the write was sent again with no choice to, so a hand fill can close two copies`).toBe(1)
    expect(save.outcome?.kind, `${name}: the save may have written, so it never reads as refused or saved`).toBe('unconfirmed')
  }
  const send = sender(fails(refused))
  const save = holder.hold('a refusal', ['cid-a'], 'sale', send)
  await save.job.done
  expect([send.sent, save.outcome?.kind], 'a refusal is sent once and reads as refused').toEqual([1, 'refused'])
})

test('with the second send turned on, a save with no answer is sent twice and no third time', async () => {
  const { holder } = holderOn('unit-again')
  const again = { again: { settledCode: null } }
  const lost = sender(fails(noAnswer))
  const unconfirmed = holder.hold('both lost', ['cid-b'], 'answer', lost, again)
  await unconfirmed.job.done
  expect([lost.sent, unconfirmed.outcome?.kind]).toEqual([2, 'unconfirmed'])

  const mark = holder.mark()
  const second = sender(fails(noAnswer), answers({}))
  const saved = holder.hold('second answers', ['cid-c'], 'answer', second, again)
  await saved.job.done
  expect([second.sent, saved.outcome?.kind]).toEqual([2, 'saved'])
  expect([...holder.savedSince(mark)], 'the card whose save landed is named by the key it was held by').toEqual(['cid-c'])

  const no = sender(fails(refused))
  await holder.hold('refused', ['cid-d'], 'answer', no, again).job.done
  expect(no.sent, 'a refusal is not sent again').toBe(1)
})

test('an Undo of a save not sent yet sends neither the save nor a reversal', async () => {
  const { holder } = holderOn('unit-unsent')
  needsUndo(holder)
  const ahead = gated()
  const first = holder.hold('ahead', ['cid-e'], 'sale', ahead.send)
  const send = sender(answers({}))
  const waiting = holder.hold('waiting', ['cid-f'], 'sale', send)
  const { built, reverse } = reversal()
  holder.undo(waiting, reverse)
  expect([...holder.held()], 'the card of the cancelled save is no longer held').toEqual(['cid-e'])
  ahead.resolve({})
  await first.job.done
  await writeLine.lineDrained('unit-unsent')
  expect(send.sent, 'the cancelled save reached the server').toBe(0)
  expect(built.length, 'a reversal was sent for a save that never went out').toBe(0)
})

test('an Undo of a sent save waits for the answer and builds the reversal from it', async () => {
  const { holder } = holderOn('unit-out')
  needsUndo(holder)
  const sale = gated()
  const pressed = holder.hold('pressed', ['cid-g'], 'sale', sale.send)
  const early = reversal()
  holder.undo(pressed, early.reverse)
  await expect.poll(() => sale.send.sent, 'the save is out').toBe(1)
  expect(early.built.length, 'the reversal went out before its save was answered').toBe(0)
  sale.resolve({ state_at: 't1' })
  await expect.poll(() => early.built, 'the reversal is built from the answer of its own save').toEqual([{ state_at: 't1' }])

  const move = holder.hold('answered', ['cid-h'], 'move', sender(answers({ receipt: { move: 7 } })))
  await move.job.done
  const late = reversal()
  holder.undo(move, late.reverse)
  await expect.poll(() => late.built, 'a save already answered is reversed from that answer').toEqual([{ receipt: { move: 7 } }])
})

test('a refused save, or one with no answer, sends no reversal', async () => {
  const { holder } = holderOn('unit-refused')
  needsUndo(holder)
  const built: string[] = []
  const reverse = (name: string) => () => (built.push(name), Promise.resolve({}))
  for (const [name, error] of [['refused', refused], ['no answer', noAnswer]] as const) {
    const out = gated()
    const save = holder.hold(name, ['cid-i'], 'sale', out.send)
    holder.undo(save, reverse(`${name}, pressed while out`))
    out.reject(error())
    await writeLine.lineDrained('unit-refused')
    holder.undo(save, reverse(`${name}, pressed after`))
    await writeLine.lineDrained('unit-refused')
  }
  const saved = holder.hold('saved', ['cid-j'], 'sale', sender(answers({})))
  holder.undo(saved, reverse('saved'))
  await writeLine.lineDrained('unit-refused')
  expect(built, 'only the save the server has is reversed').toEqual(['saved'])
})

test('a press that depends on a refused save is not sent and says so', async () => {
  const { holder, unheard } = holderOn('unit-after')
  const out = gated()
  const first = holder.hold('first', ['cid-k'], 'move', out.send)
  const second = sender(answers({}))
  const third = sender(answers({}))
  const dependent = holder.hold('second', ['cid-k'], 'sale', second, { after: first })
  const chained = holder.hold('third', ['cid-k'], 'sale', third, { after: dependent })
  const free = sender(answers({}))
  const other = holder.hold('other', ['cid-l'], 'sale', free)
  out.reject(refused())
  await writeLine.lineDrained('unit-after')
  const fourth = sender(answers({}))
  const afterwards = holder.hold('fourth', ['cid-k'], 'sale', fourth, { after: first })
  await afterwards.job.done

  expect([second.sent, third.sent, fourth.sent], 'a press that depends on a refused save was sent').toEqual([0, 0, 0])
  expect([free.sent, other.outcome?.kind], 'a press that depends on nothing is still sent').toEqual([1, 'saved'])
  for (const save of [dependent, chained, afterwards]) {
    expect(save.outcome?.kind).toBe('skipped')
    expect(save.outcome?.said ?? '', 'a skipped press says so in a sentence').toMatch(/\S+ \S+.*\.$/)
    expect(save.outcome?.said, 'nothing was sent, so it never says the press may have saved').not.toMatch(/may have|might have|\u00b7|\u2022/i)
  }
  expect([...unheard].sort(), 'with no screen up, each press that did not save is told').toEqual(['first', 'fourth', 'second', 'third'])
  const heard: Save[] = []
  holder.listen((save) => heard.push(save))
  expect(new Set(heard), 'and the next screen hears each one').toEqual(new Set([first, dependent, chained, afterwards]))
  expect(holder.held().size, 'no card stays held').toBe(0)

  const sent = sender(answers({}))
  const landed = holder.hold('saved', ['cid-m'], 'move', sender(answers({})))
  await holder.hold('after a saved one', ['cid-m'], 'sale', sent, { after: landed }).job.done
  expect(sent.sent, 'a press that depends on a saved one is sent').toBe(1)
})

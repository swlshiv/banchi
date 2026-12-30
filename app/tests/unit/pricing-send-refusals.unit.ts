// Protects: a refusal the send press can raise before TCGplayer is asked never reads as "TCGplayer did not take the send".
// Governs: outcomes first (CLAUDE.md); server/send_routes.do_send
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

import { expect, test } from './unit'
import { lifted } from './lifted'

/* `refusalTitle` IS NOT EXPORTED, and exporting it is a product edit. So the unit tier asks the
 * language's own parser for the function, strips its types and runs it, and the cases check what
 * it SAYS. A text search for `case '<code>'` passes when the label sits in a comment, in a string
 * or in the other switch. The parser reads past comment openers inside strings, a multi-line
 * template literal and a lone quote in JSX text; the decoy case below pins that. The names it
 * reaches outside itself are lifted by the same parser from the file that declares them, so a case
 * runs the product's own code and words: the save and lost-file codes and sentences come from server.ts.
 * `emptySendTitle` is the one name stubbed: no case here passes `data`, so the stub is never
 * called. `noCopyTitle` is lifted for the cases that pass a press, which holds a copy, so it answers null. Any other outside name throws a ReferenceError when a case calls the function. */
type Title = (code: string, data?: unknown, noAnswer?: boolean, press?: { copies: number; prices: number; takeOff: number; download: boolean }) => string
function functionNamed(source: string, name: string, outside: string[] = []): Title {
  const js = lifted(source, name, 'function')
  const emptySendTitle = (): never => { throw new Error('emptySendTitle is outside this check') }
  return runInNewContext(`${outside.join('\n')}\n${js}\n${name}`, { emptySendTitle }) as Title
}

const SERVER = readFileSync(new URL('../../src/server.ts', import.meta.url), 'utf8')
const SAVE_CODE_JS = lifted(SERVER, 'UNCONFIRMED_SAVE_CODE', 'const')
const SAVE_SENTENCE_JS = [lifted(SERVER, 'unconfirmedLine', 'function'), lifted(SERVER, 'unconfirmedPriceSaveAtSend', 'function')]
const SAVE_CODE = runInNewContext(`${SAVE_CODE_JS}\nUNCONFIRMED_SAVE_CODE`) as string
const LOST_JS = [lifted(SERVER, 'PRICES_LOST_CODE', 'const'), lifted(SERVER, 'PRICES_LOST_LINE', 'const')]

const SEND_CARD = readFileSync(new URL('../../src/SendCard.tsx', import.meta.url), 'utf8')
const refusalTitle = functionNamed(
  SEND_CARD,
  'refusalTitle',
  [SAVE_CODE_JS, ...SAVE_SENTENCE_JS, ...LOST_JS, lifted(SEND_CARD, 'noCopyTitle', 'function')],
)

const TCG_LINE = 'TCGplayer did not take the send'
const UNKNOWN = 'zz_not_a_code'

/* THE CODES ARE READ FROM THE SERVER, never from a list here: a new refusal with no sentence goes red. Python's own parser
 * (`ast`) walks every function `send_routes.do_send` can reach in `send_routes.py` and `pipeline_routes.py`, and takes the code
 * argument of each refusal. A code held in a module constant is resolved. Any other code that is not a literal is listed as
 * unread, and a case below holds that list to the ones with a reason. The walk stops at two functions whose own codes never
 * reach the card: `refresh_before_send` answers a failed `do_prices_refresh` as `prices_stale` or a sign-in code, and
 * `_fetch_live` answers a failed `do_live_export` as `live_check_failed` or a sign-in code. */
const READER = `
import ast, json, pathlib, sys
root = pathlib.Path(sys.argv[1])
AT = {'PipelineRefusal': 1, '_fail': 2, '_rollback_then': 3}
STOP = {'do_prices_refresh', 'do_live_export'}
mods = {m: ast.parse((root / (m + '.py')).read_text(encoding='utf-8')) for m in ('send_routes', 'pipeline_routes')}
funcs = {m: {n.name: n for n in t.body if isinstance(n, ast.FunctionDef)} for m, t in mods.items()}
consts = {m: {n.targets[0].id: n.value.value for n in t.body if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name)
              and isinstance(n.value, ast.Constant) and isinstance(n.value.value, str)} for m, t in mods.items()}
todo, seen, codes, unread = [('send_routes', 'do_send')], set(), set(), set()
while todo:
    m, f = todo.pop()
    if (m, f) in seen or f in STOP:
        continue
    seen.add((m, f))
    for n in ast.walk(funcs[m][f]):
        if isinstance(n, ast.Name) and n.id in funcs[m]:
            todo.append((m, n.id))
        if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.attr in funcs.get(n.value.id, {}):
            todo.append((n.value.id, n.attr))
        if isinstance(n, ast.Call):
            name = getattr(n.func, 'id', None) or getattr(n.func, 'attr', None)
            at = AT.get(name)
            if at is None or len(n.args) <= at:
                continue
            code = n.args[at]
            if isinstance(code, ast.Constant):
                codes.add(code.value)
            elif isinstance(code, ast.Name) and code.id in consts[m]:
                codes.add(consts[m][code.id])
            else:
                unread.add(f + ': ' + ast.unparse(code))
print(json.dumps({'codes': sorted(codes), 'unread': sorted(unread)}))
`

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const VENV = resolve(ROOT, '.venv', 'bin', 'python')

function refusalCodes(serverDir: string): { codes: string[]; unread: string[] } {
  const out = execFileSync(existsSync(VENV) ? VENV : 'python3', ['-c', READER, serverDir], { encoding: 'utf8' })
  return JSON.parse(out) as { codes: string[]; unread: string[] }
}

/* A code the reader cannot name, with the reason it needs no sentence of its own here. */
const UNREAD = [
  '_empty_reasons: code', // `needs_price` or `under_cut_off`, both also raised as literals
  '_fail: code', // the parameter: the reader takes each caller's argument
  '_rollback_then: code', // the same
  '_push_and_publish: failed.code', // TCGplayer's own tcg_* code
  '_push_and_publish: refusal.code', // the same
  '_push_and_publish: code', // the nested `refused`'s parameter: every caller passes TCGplayer's own tcg_* code
  "_fetch_live: refusal.code if refusal.code in tcg_session.SIGN_IN_CODES else 'live_check_failed'", // a sign-in code, or live_check_failed
  'refresh_before_send: signed_out', // a sign-in code of the refresh's failed step
]

/* The codes whose sentence must not say "nothing was sent", or words it another way. */
const SAYS_ANOTHER_THING = new Set([
  'step_timed_out', // the step may have finished
  'send_unknown', // TCGplayer may have taken it
  'nothing_to_send', // "Nothing to send"
])

test('every refusal the press raises before TCGplayer has its own sentence, and says nothing was sent', () => {
  const { codes, unread } = refusalCodes(resolve(ROOT, 'server'))
  for (const known of ['runs_required', 'needs_price', 'claim_unreadable', 'step_timed_out', 'no_such_run', 'send_busy', 'prices_stale']) {
    expect(codes, 'the reader found the codes it must').toContain(known)
  }
  expect(unread.filter((one) => !UNREAD.includes(one)), 'a code the reader cannot name needs a reason in UNREAD').toEqual([])
  const fallback = refusalTitle(UNKNOWN)
  /* A tcg_ code comes from the far side and keeps the TCGplayer line (below). */
  for (const code of codes.filter((one) => !one.startsWith('tcg_'))) {
    const title = refusalTitle(code)
    expect.soft(title, `${code} reads as the TCGplayer line`).not.toContain(TCG_LINE)
    expect.soft(title, `${code} falls through to the default`).not.toBe(fallback)
    if (!SAYS_ANOTHER_THING.has(code)) expect.soft(title, `${code} does not say nothing was sent`).toMatch(/nothing was (priced or )?sent/i)
  }
})

test('a batch with no prices file says to match it again, then to send or to write the file', () => {
  const press = { copies: 1, prices: 0, takeOff: 0 }
  for (const code of ['pricing_not_written', 'pricing_unreadable']) {
    for (const [download, done, next] of [[false, 'sent', 'send'], [true, 'written', 'write the file']] as const) {
      expect.soft(refusalTitle(code, undefined, false, { ...press, download }), `${code}, ${next}`).toBe(
        `A batch on this list has no prices file that can be read, so nothing was ${done}. Match that batch again, then ${next}.`,
      )
    }
  }
})

test('the code reader walks what do_send reaches, past a comment opener in a string, a triple-quoted string and a lone quote', ({}, testInfo) => {
  const dir = testInfo.outputPath('server')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    resolve(dir, 'send_routes.py'),
    [
      'ROLLED = "from_a_constant"',
      'def do_send(payload):',
      '    note = "# not a comment", \'/* nor this\'',
      "    said = \"Don't\"",
      '    text = """',
      'raise PipelineRefusal(409, "inside_a_string", "x")',
      '    """',
      '    # raise PipelineRefusal(409, "inside_a_comment", "x")',
      '    pipeline_routes.gate()',
      '    _fail(None, None, "from_fail", "x")',
      '    raise PipelineRefusal(409, ROLLED, "x")',
      'def never_called():',
      '    raise PipelineRefusal(409, "unreached", "x")',
    ].join('\n'),
  )
  writeFileSync(resolve(dir, 'pipeline_routes.py'), 'def gate():\n    raise PipelineRefusal(409, code_of(), "x")\n')
  expect(refusalCodes(dir)).toEqual({ codes: ['from_a_constant', 'from_fail'], unread: ['gate: code_of()'] })
})

test('a send refused after an unanswered price save names that save in the server\'s own sentence', () => {
  expect(refusalTitle(SAVE_CODE), 'the save that got no answer has its own sentence').toBe(
    'The store did not confirm your last price save. Change the field to save it again before you send.',
  )
})

test('a Banchi failure is worded as Banchi\'s, and a timeout does not say nothing is live', () => {
  for (const code of ['step_timed_out', 'banchi_missing']) {
    expect(refusalTitle(code), code).toMatch(/^Banchi/)
  }
  expect(refusalTitle('step_timed_out')).not.toMatch(/nothing is live|nothing was sent/i)
})

test('a code nobody named gets a neutral line, and a tcg_ code keeps the TCGplayer line', () => {
  expect(refusalTitle(UNKNOWN)).not.toContain('TCGplayer')
  for (const code of ['tcg_write_refused', 'tcg_write_unreadable', 'tcg_session_expired', 'tcg_unreachable']) {
    expect(refusalTitle(code), code).toContain(TCG_LINE)
  }
})

test('the reader finds the real function past comment openers in strings, a template literal and a lone quote', () => {
  const decoy = [
    "// function refusalTitle(code) { return 'line comment' }",
    "/* function refusalTitle(code) { return 'block comment' } */",
    'const note = `',
    "function refusalTitle(code) { return 'template' }",
    '`',
    'function refusalTitle(code: string): string {',
    `  const a = '// not a comment', b = "/* not a block"`,
    `  return code === 'x' ? a + b + "*/" : 'real'`,
    '}',
    "export const Tip = () => <p>Don't</p>",
  ].join('\n')
  const read = functionNamed(decoy, 'refusalTitle')
  expect(read('x')).toBe('// not a comment/* not a block*/')
  expect(read('y')).toBe('real')
  expect(() => functionNamed('const refusalTitle = 1', 'refusalTitle')).toThrow(/found 0/)
})

/* `tcg_session.SIGN_IN_CODES` and `needsSignIn` are one list in two languages: a code the server keeps and the app does not
 * know draws no press. */
test('the app draws the sign-in press for every code the server keeps as a sign-in refusal', () => {
  const py = 'import json,sys; sys.path.insert(0, sys.argv[1]); from server import tcg_session; print(json.dumps(tcg_session.SIGN_IN_CODES))'
  const kept = JSON.parse(execFileSync(existsSync(VENV) ? VENV : 'python3', ['-c', py, ROOT], { encoding: 'utf8' })) as string[]
  const needsSignIn = runInNewContext(
    [lifted(SERVER, 'isSignInExpired', 'function'), lifted(SERVER, 'NO_SIGN_IN_CODES', 'const'), lifted(SERVER, 'needsSignIn', 'function'), 'needsSignIn'].join('\n'),
  ) as (code: string) => boolean
  expect(kept.filter((code) => !needsSignIn(code)), 'codes the server keeps and the app draws no press for').toEqual([])
})

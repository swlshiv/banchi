// Protects: every route the capture server dispatches has a client call in app/src/server.ts, or a named reason.
// Governs: CLAUDE.md, "A route is not a feature"; server/capture_server.py CaptureHandler
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { expect, test } from './unit'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const VENV = resolve(ROOT, '.venv', 'bin', 'python')
/* The server side is read by the module T7 reads it with. */
const READER = resolve(ROOT, 'harness', 'tests', 't7', 'server_routes.py')

/* Routes with no client call, each with its reason. A row whose route is gone, or now has a call, fails. */
const ALLOWED: Record<string, string> = {
  'GET /boxes/<n>': 'no route to read one box: it answers 404 with a sentence that says where to look',
  'POST /pipeline/markdowns/<stamp>/rollback': 'D273, one press sends a mark-down: the undo of a push has no screen',
  'GET /shipping/labels': 'label screen not built (docs/specs/order-pipeline.md T4)',
  'GET /shipping/labels/<*>/pdf': 'label screen not built (docs/specs/order-pipeline.md T4)',
  'GET /shipping/batches/<*>/labels/pdf': 'label screen not built (docs/specs/order-pipeline.md T4)',
  'POST /shipping/batches/<*>/labels': 'label screen not built (docs/specs/order-pipeline.md T4)',
  'POST /shipping/batches/<*>/labels/stop': 'label screen not built (docs/specs/order-pipeline.md T4)',
  'POST /shipping/labels/scans': 'label screen not built (docs/specs/order-pipeline.md T4)',
  'POST /boxes/<n>/cards/move': 'left over: 176f34df9 deleted its client function (docs/notes/routes-with-no-client.md)',
  'POST /boxes/<n>/sections/move': 'left over: 176f34df9 deleted its client function (docs/notes/routes-with-no-client.md)',
  'POST /pipeline/emit': 'left over: 176f34df9 deleted its client function (docs/notes/routes-with-no-client.md)',
  'GET /inventory/<n>/<n>/take-off': 'left over: 176f34df9 deleted its client function (docs/notes/routes-with-no-client.md)',
}

/* ------------------------------------------------------------------ the server side */

type Segment = string | { group: string }
type Route = { key: string; verb: string; segments: Segment[] }

/** A pattern's path segments. A `/` inside a group or a class does not split. */
function split(pattern: string): string[] {
  const out = ['']
  let depth = 0
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i] as string
    if (c === '\\') {
      out[out.length - 1] += c + (pattern[++i] ?? '')
      continue
    }
    if (c === '(' || c === '[') depth += 1
    if (c === ')' || c === ']') depth -= 1
    if (c === '/' && depth === 0) out.push('')
    else out[out.length - 1] += c
  }
  return out
}

const shown = (one: Segment): string =>
  typeof one === 'string' ? one : one.group === '(\\d+)' ? '<n>' : one.group.startsWith('([0-9]{8}-') ? '<stamp>' : '<*>'

/** The routes in dispatch order. A group of plain words, `(release|restore)`, is one route per word. */
function serverRoutes(serverDir: string): { routes: Route[]; unread: string[] } {
  const out = execFileSync(existsSync(VENV) ? VENV : 'python3', [READER, serverDir], { encoding: 'utf8' })
  const read = JSON.parse(out) as { routes: { verb: string; literal?: string; pattern?: string }[]; unread: string[] }
  const routes: Route[] = []
  for (const { verb, literal, pattern } of read.routes) {
    const parts = literal !== undefined ? literal.split('/') : split((pattern as string).replace(/^\^|\$$/g, ''))
    let paths: Segment[][] = [[]]
    for (const part of parts.slice(1)) {
      const words = /^\(([a-z-]+(?:\|[a-z-]+)*)\)$/.exec(part)?.[1]?.split('|')
      const choices: Segment[] = words ?? [part.startsWith('(') ? { group: part } : part]
      if (literal === undefined && words === undefined && !part.startsWith('(') && !/^[A-Za-z0-9_-]*$/.test(part)) {
        throw new Error(`cannot read the segment ${part} of ${pattern}`)
      }
      paths = paths.flatMap((path) => choices.map((one) => [...path, one]))
    }
    for (const segments of paths) routes.push({ key: `${verb} /${segments.map(shown).join('/')}`, verb, segments })
  }
  return { routes, unread: read.unread }
}

/* ------------------------------------------------------------------ the client side */

const WILD = '\u0000'
type Call = { verb: string; path: string }
type Bound = Map<ts.Symbol, string[]>

const product = (lists: string[][]): string[] => lists.reduce((all, next) => all.flatMap((a) => next.map((b) => a + b)), [''])

/** Every call `server.ts` can make, and the lines of those it could not read: `request`, `cardWrite` and each `${base}` address, `fetch` included. */
function clientCalls(file: string): { calls: Call[]; unread: string[] } {
  const program = ts.createProgram([file], { noLib: true, noResolve: true, noEmit: true, strict: true, target: ts.ScriptTarget.ES2022 })
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(file) as ts.SourceFile
  const functions = new Map<string, ts.FunctionDeclaration>()
  for (const s of source.statements) if (ts.isFunctionDeclaration(s) && s.name) functions.set(s.name.text, s)

  const literals = (node: ts.Expression): string[] | null => {
    const type = checker.getTypeAtLocation(node)
    const parts = type.isUnion() ? type.types : [type]
    return parts.every((t) => t.isStringLiteral()) ? parts.map((t) => (t as ts.StringLiteralType).value) : null
  }

  /** The strings an expression can be. A part nobody can read is WILD. */
  const values = (node: ts.Expression, bound: Bound, depth = 0): string[] => {
    if (depth > 8) return [WILD]
    const next = (one: ts.Expression): string[] => values(one, bound, depth + 1)
    if (ts.isStringLiteralLike(node)) return [node.text]
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return next(node.expression)
    if (ts.isTemplateExpression(node)) {
      return product([[node.head.text], ...node.templateSpans.flatMap((span) => [next(span.expression), [span.literal.text]])])
    }
    if (ts.isConditionalExpression(node)) return [...new Set([...next(node.whenTrue), ...next(node.whenFalse)])]
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return product([next(node.left), next(node.right)])
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node)
      const given = symbol && bound.get(symbol)
      if (given) return given
      const union = literals(node)
      if (union) return union
      const declared = symbol?.valueDeclaration
      if (declared && ts.isVariableDeclaration(declared) && declared.initializer && ts.getCombinedNodeFlags(declared) & ts.NodeFlags.Const) {
        return next(declared.initializer)
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) return inline(node.expression.text, [...node.arguments], bound, depth)
    return [WILD]
  }

  /** A top-level function that is one `return`, read with these arguments: `cardPath`, `shippingFilePath`. */
  const inline = (name: string, args: ts.Expression[], bound: Bound, depth = 0): string[] => {
    const declared = functions.get(name)
    const [only, more] = declared?.body?.statements ?? []
    if (!declared || !only || more || !ts.isReturnStatement(only) || !only.expression) return [WILD]
    const inner: Bound = new Map()
    declared.parameters.forEach((parameter, i) => {
      const symbol = checker.getSymbolAtLocation(parameter.name)
      const arg = args[i]
      if (symbol && arg) inner.set(symbol, values(arg, bound, depth + 1))
    })
    return values(only.expression, inner, depth + 1)
  }

  /** The verb an init object names, or null where it cannot be read. No `method` is a GET. */
  const verbOf = (init: ts.Expression | undefined): string | null => {
    if (!init || (ts.isIdentifier(init) && init.text === 'undefined')) return 'GET'
    if (ts.isObjectLiteralExpression(init)) {
      let verb: string | null = 'GET'
      for (const property of init.properties) {
        if (ts.isSpreadAssignment(property)) verb = verbOf(property.expression)
        else if (property.name && property.name.getText(source) === 'method') {
          verb = ts.isPropertyAssignment(property) && ts.isStringLiteralLike(property.initializer) ? property.initializer.text : null
        }
      }
      return verb
    }
    const declared = ts.isIdentifier(init) ? checker.getSymbolAtLocation(init)?.valueDeclaration : undefined
    return declared && ts.isVariableDeclaration(declared) ? verbOf(declared.initializer) : null
  }

  const calls: Call[] = []
  const unread = new Set<string>()
  const add = (at: ts.Node, verb: string | null, paths: string[]): void => {
    for (const path of paths) {
      if (verb !== null && path.startsWith('/')) calls.push({ verb, path })
      else unread.add(`server.ts line ${source.getLineAndCharacterOfPosition(at.getStart(source)).line + 1}`)
    }
  }
  const visit = (node: ts.Node): void => {
    /* The seam itself passes a caller's path on. `cardWrite` is read at each of its call sites. */
    if (ts.isFunctionDeclaration(node) && ['request', 'send', 'cardWrite'].includes(node.name?.text ?? '')) return
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const [first, second, third, , fifth] = node.arguments
      if (node.expression.text === 'request' && first) add(node, verbOf(second), values(first, new Map()))
      if (node.expression.text === 'cardWrite' && first && second && third) {
        const at = ts.factory.createIdentifier('at')
        add(node, fifth ? (ts.isStringLiteralLike(fifth) ? fifth.text : null) : 'POST', inline('cardPath', [first, at, at, third], new Map()))
      }
    }
    if (ts.isTemplateExpression(node) && node.head.text === '') {
      const lead = node.templateSpans[0]?.expression
      if (lead && ts.isIdentifier(lead) && lead.text === 'base') {
        const holder = node.parent
        const init = ts.isCallExpression(holder) && holder.arguments[0] === node ? holder.arguments[1] : undefined
        add(node, verbOf(init), values(node, new Map([[checker.getSymbolAtLocation(lead) as ts.Symbol, ['']]])))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { calls, unread: [...unread] }
}

/* ------------------------------------------------------------------ the match */

/** A literal client segment matches the same literal or a group that accepts it. A WILD one matches a group only, so
 *  `/pipeline/runs/${name}/${step}` cannot stand for a literal segment the server names. */
const fits = (route: Route, call: Call): boolean => {
  const parts = (call.path.split('?')[0] as string).split('/').slice(1)
  return route.verb === call.verb && parts.length === route.segments.length && route.segments.every((segment, i) => {
    const part = parts[i] as string
    if (typeof segment === 'string') return part === segment
    return part.includes(WILD) || new RegExp(`^${segment.group}$`).test(part)
  })
}

/** The routes no call reaches. A call reaches the first route that fits it, as the server's dispatch does. */
function unreached(routes: Route[], calls: Call[]): string[] {
  const reached = new Set(calls.map((call) => routes.find((route) => fits(route, call))))
  return [...new Set(routes.filter((route) => !reached.has(route)).map((route) => route.key))]
}

/* ------------------------------------------------------------------ the cases */

test('every route the server dispatches has a client call in server.ts, or a row with a reason', () => {
  const { routes, unread } = serverRoutes(resolve(ROOT, 'server'))
  const { calls, unread: unreadCalls } = clientCalls(resolve(ROOT, 'app', 'src', 'server.ts'))
  expect(unread, 'a use of `path` in a handler that the route reader cannot read').toEqual([])
  expect(routes.length, 'the server reader found the routes').toBeGreaterThanOrEqual(140)
  expect(calls.length, 'the client reader found the calls').toBeGreaterThanOrEqual(145)
  const dead = unreached(routes, calls)
  expect.soft(dead.filter((key) => !(key in ALLOWED)), `a route with no client call in app/src/server.ts. Calls this test cannot read: ${unreadCalls.join(', ') || 'none'}`).toEqual([])
  expect.soft(Object.keys(ALLOWED).filter((key) => !dead.includes(key)), 'an ALLOWED row whose route is gone or now has a call').toEqual([])
})

test('both readers read past comment openers in strings, a template literal and a lone quote, and a WILD segment is not a literal', ({}, testInfo) => {
  const dir = testInfo.outputPath('server')
  mkdirSync(dir, { recursive: true })
  writeFileSync(resolve(dir, 'send_routes.py'), 'STAMP = r"[0-9]{4}"\n')
  writeFileSync(
    resolve(dir, 'capture_server.py'),
    [
      'import re',
      '_STEP_RE = re.compile(r"^/runs/([a-z0-9]+)/([a-z]+)$")',
      '_HELD_RE = re.compile(r"^/held/([^/]+)/(unhold|hold)$")',
      '_TAKE_RE = re.compile(rf"^/sends/({send_routes.STAMP})/take$")',
      'class CaptureHandler:',
      '    def do_POST(self):',
      '        note = "# if path == \'/in-a-string\'"',
      "        said = \"Don't\"",
      '        text = """',
      'if path == "/in-a-docstring":',
      '        """',
      '        # if path == "/in-a-comment":',
      '        if path == "/runs/x/dead":',
      '            return',
      '        match = _STEP_RE.match(path)',
      '        match = _HELD_RE.match(path)',
      '        match = _TAKE_RE.match(path)',
      '        if path in ("/other",):',
      '            raise ValueError(f"no {path}")',
      '        if parsed.path == "/by-another-name":',
      '            return',
      '    def do_GET(self):',
      '        pass',
      '    def do_PUT(self):',
      '        pass',
      '    def do_DELETE(self):',
      '        pass',
      '    def do_PATCH(self):',
      '        pass',
    ].join('\n'),
  )
  const client = testInfo.outputPath('client.ts')
  writeFileSync(
    client,
    [
      "// request('/runs/x/dead', { method: 'POST' })",
      "const a = \"request('/runs/x/dead', { method: 'POST' })\", b = '/* not a comment'",
      'const c = `',
      "request('/runs/x/dead', { method: 'POST' })",
      '`',
      'function run(name: string, step: \'join\' | \'emit\') {',
      "  request(`/runs/${name}/${step}`, { method: 'POST' })",
      "  request(`/held/${name}/hold`, { method: 'POST' })",
      "  request(`/sends/${name}/take`, { method: 'POST' })",
      '}',
      "export const Tip = () => <p>Don't</p>",
    ].join('\n'),
  )
  const { routes, unread } = serverRoutes(dir)
  expect(unread, 'a new verb, `parsed.path == ...` and a membership test on `path` are not forms the reader knows').toEqual([
    'do_PATCH: a verb this reader does not read',
    'do_POST line 20',
    'do_POST line 18',
  ])
  expect(unreached(routes, clientCalls(client).calls)).toEqual(['POST /runs/x/dead', 'POST /held/<*>/unhold'])
})

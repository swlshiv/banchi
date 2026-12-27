#!/usr/bin/env node
/**
 * The one reader of this repository's stylesheets: every declaration with its file, its
 * at-rules, its selector, its property and its value. It reads with postcss, so a selector and
 * an at-rule are seen, a last declaration with no semicolon is read, and text in a comment or a
 * string is never a declaration. It judges nothing: a check brings its own rules.
 *
 *     import { declarations } from './css-declarations.mjs'
 *     node scripts/css-declarations.mjs [file ...]     JSON; with no file, every sheet of app/src
 *
 * NEVER WRITES.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const POSTCSS = path.join(ROOT, 'app', 'node_modules', 'postcss', 'lib', 'postcss.js')

if (!fs.existsSync(POSTCSS)) {
  throw new Error(
    'css-declarations: app/node_modules/postcss is missing, so no stylesheet was read. ' +
      'Run `npm --prefix app install` first.',
  )
}
const postcss = (await import(pathToFileURL(POSTCSS).href)).default

const oneLine = (text) => text.replace(/\s+/g, ' ').trim()

/** Every declaration of one stylesheet, in source order. `atRules` and the rules around a
 *  declaration run outermost first; nested selectors are joined by a space. `block` numbers
 *  the braces a declaration stands in, so two blocks with one selector stay two. Throws on a
 *  sheet postcss cannot parse. */
export function declarations(source, file) {
  const out = []
  const blocks = new Map()
  postcss.parse(source, { from: file }).walkDecls((decl) => {
    if (!blocks.has(decl.parent)) blocks.set(decl.parent, blocks.size)
    const atRules = []
    const selectors = []
    for (let node = decl.parent; node && node.type !== 'root'; node = node.parent) {
      if (node.type === 'atrule') atRules.unshift(oneLine(`@${node.name} ${node.params}`))
      else selectors.unshift(oneLine(node.selector))
    }
    out.push({
      file,
      atRules,
      selector: selectors.join(' '),
      block: blocks.get(decl.parent),
      property: decl.prop,
      value: decl.value,
      important: Boolean(decl.important),
      line: decl.source.start.line,
    })
  })
  return out
}

function everySheet(dir) {
  return fs
    .readdirSync(path.join(ROOT, dir), { recursive: true })
    .filter((name) => name.endsWith('.css'))
    .map((name) => `${dir}/${name.split(path.sep).join('/')}`)
    .sort()
}

function main(args) {
  const named = args.length > 0
  const out = []
  for (const file of named ? args : everySheet('app/src')) {
    try {
      const at = named ? path.resolve(file) : path.join(ROOT, file)
      for (const found of declarations(fs.readFileSync(at, 'utf8'), file)) out.push(found)
    } catch (error) {
      console.error(`css-declarations: ${file} could not be read: ${error.reason ?? error.message}` +
        (error.line ? ` (line ${error.line})` : ''))
      process.exitCode = 1
      return
    }
  }
  process.stdout.write(JSON.stringify(out))
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
}

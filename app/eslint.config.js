import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

/* eslint, flat config. Build-order step 7a item 6.
 *
 * `docs/decisions/`'s v1 bug table names "lint rule" as the guard on bugs 2 and 3, and
 * from the day that table was written until this file landed, neither guard existed. A
 * table that names a control which is not there is worse than one that admits there is
 * none: the next session reads the column and stops looking.
 *
 * THE RULES THAT ARE NOT FROM THAT TABLE ARE THE POINT RATHER THAN THE EXCEPTION. The two
 * above are v1 bugs, carried into this repo as history. The two-argument `.then` is a bug
 * this repo found in itself: Fulfillment.tsx hit it, wrote a paragraph naming the symptom,
 * fixed its own copy — and the same call shape stayed live in four other places for ten
 * days, because a paragraph in one file guards one file. That is the whole principle the
 * v1 rules already stand on, applied to a bug young enough that nothing had got round to
 * writing it down as a rule. A bug becomes a rule here.
 *
 * THE STORAGE RULE IS THE SAME MOVE MADE BEFORE THE BUG, which is new and worth naming.
 * D27 opened `sessionStorage` to the capture screen's own scratch state, narrowly, against
 * a repo-wide ban on browser storage that is really a ban on a second inventory. A carve-out
 * that lives only in prose is one every later session has to re-derive from `CLAUDE.md`'s
 * one-line rule and get right; the failure it invites — a card, a position, anything the
 * server owns, written into a browser store — is D13's two devices quietly disagreeing about
 * where a card is, which nothing downstream would report. So the boundary is a selector, and
 * the file that has argued its way past it is named.
 *
 * Deliberately no shared preset — not `tseslint.configs.recommended`, not
 * `eslint.configs.recommended`. Three reasons, because inheriting a preset is the
 * default and declining one has to be argued:
 *
 *  - Overlap. `app/tsconfig.json` runs strict with `noUnusedLocals`,
 *    `noUnusedParameters` and `noUncheckedIndexedAccess`, and tsc runs on every write
 *    through `scripts/typecheck-hook.py` as well as in `make typecheck`. The half of a
 *    recommended preset that is truth-shaped is already checked by something that runs
 *    more often than this does.
 *  - Precedent. `docs/specs/audit-retirement.md` section 9 rejected markdownlint-cli2 on
 *    565 findings, 91.7% of them one line-length rule: "syntax, never truth". A preset
 *    adopted without reading its findings first is the same purchase.
 *  - Cost of a red target. `make lint` is a prerequisite of `make check`. A check that
 *    goes red over a style opinion is a check people learn to route around — the
 *    argument D16 makes about `--no-verify`, applied one target over. The rules
 *    below are the ones worth stopping a build for, and each of them names what it cost
 *    the last time it was not there.
 *
 * Adopting a preset later is a decision made by running it and reading the output, not a
 * line someone adds because it is what the tseslint README shows.
 *
 * `typescript-eslint` is here for its parser: without it `.ts`/`.tsx` do not parse at
 * all, and the device picker these rules guard is `.tsx`. The umbrella package rather
 * than the bare `@typescript-eslint/parser` because the preset question above is left
 * open, and reopening it should not also be a dependency change.
 *
 * eslint is pinned to 9.x. 10 is out and `typescript-eslint` 8 supports both; there is
 * no rule here that needs anything 10 added, and a major bump is worth making on
 * purpose rather than collecting one on the first clean install after this commit.
 *
 * Nothing here writes. `npm run lint` carries no `--fix`, because `make lint` runs
 * inside `make check`: D18 forbids anything that writes from running on the path that
 * decides whether work is done. Fixing is a separate invocation a human types.
 */

/* Every message names what the rule is about, what it broke or would break, and where the
 * ruling lives — a bug number for the two from the v1 table, a decision id for the two that
 * are this repo's own. A rule whose message reads "Unexpected use of restricted syntax" is a
 * rule the next person deletes to get their build green, because nothing on screen tells
 * them what it cost last time. Consts rather than repeated literals: each guard needs two
 * selectors for esquery's sake and is composed into three config blocks below, so a
 * hand-copied message would have several places to drift between.
 */
const FACING_MODE =
  'v1 bug 3: `facingMode` broke desktop camera selection — a desktop browser has no ' +
  'front/back to choose between, so the constraint selects nothing or the wrong device. ' +
  'Pick the camera by deviceId with a device picker. See the v1 bug table at the end of ' +
  'docs/decisions/, and D13.'

const SPLIT_COMMA =
  'v1 bug 2: naive `split(",")` CSV parsing. TCGplayer export fields are quoted and ' +
  'contain commas (product names do), so this silently shreds rows and the damage ' +
  'surfaces as a wrong listing, not as an error. Use a real CSV library — PapaParse in ' +
  'JS, `csv` in Python. See CLAUDE.md and the v1 bug table at the end of docs/decisions/.'

/* Matched by name anywhere, not by the shape of a getUserMedia call. Constraints get
 * assembled in a variable and spread in later, so a selector anchored to
 * `navigator.mediaDevices.getUserMedia(...)` misses the `const c = { facingMode: ... }`
 * two lines above it. The word has no legitimate use in this repo, which is what makes
 * the broad selector safe — there is nothing here for it to be a false positive against.
 *
 * Two selectors because they catch different spellings: `Identifier` covers
 * `{ facingMode: x }` and `c.facingMode`; `Literal` covers `{ "facingMode": x }` and
 * `c["facingMode"]`, which the first is blind to.
 */
const FACING_MODE_RULES = [
  { selector: 'Identifier[name="facingMode"]', message: FACING_MODE },
  { selector: 'Literal[value="facingMode"]', message: FACING_MODE },
]

/* Regex on the argument, not an exact `","`, so `split(", ")` and `split(/,/)` are
 * caught too — those are the same bug wearing a coat, and an exact-match selector would
 * report the honest spelling and wave the sloppy one through. Second selector is the
 * regex-literal form, where the comma lives in `arguments.0.regex.pattern` and never in
 * `value`.
 */
const SPLIT_COMMA_RULES = [
  {
    selector: 'CallExpression[callee.property.name="split"][arguments.0.value=/,/]',
    message: SPLIT_COMMA,
  },
  {
    selector: 'CallExpression[callee.property.name="split"][arguments.0.regex.pattern=/,/]',
    message: SPLIT_COMMA,
  },
]

const TWO_ARG_THEN =
  '`.then(ok, fail)` does not cover its own success handler. Anything the success ' +
  'handler throws — walking a response body that is not the shape the screen expects ' +
  'is the usual one — becomes an unhandled rejection instead of reaching the failure ' +
  'handler beside it, so the screen shows no failure and offers no control to press. ' +
  'Measured: "the screen sat on \'Getting the cards.\' for the rest of the morning with ' +
  'no failure shown and no control to press." Write `.then(ok).catch(fail)`, which ' +
  'catches both and makes an unreadable body fail the same way a dead server does. ' +
  'See the loader in app/src/Fulfillment.tsx.'

/* Anchored on the ARITY and not on what the second argument looks like, because arity is
 * the defect. `.then(ok, fail)` is wrong whether the second argument is an arrow, a named
 * function or a variable, and there is no two-argument `.then` this repo wants: the
 * one-argument form and `.catch` cover every case between them.
 *
 * `callee.property.name` matches `p.then(a, b)` and nothing else, which is the honest
 * limit of this rule. `Promise.prototype.then.call(p, a, b)` and a destructured `then`
 * both slip past it, and neither is a shape anything in this app writes — a selector wide
 * enough to catch them would also fire on every unrelated `then` identifier in the tree.
 * The other two rules take the opposite trade for the opposite reason: `facingMode` has no
 * legitimate use here at all, so matching it by name anywhere is free.
 *
 * ONE SELECTOR, WHERE THE OTHER TWO GUARDS NEED TWO EACH. Nothing about this shape has a
 * second spelling: the member access cannot be written as a string subscript and still be
 * a call to `.then`, and the argument count is not something a literal can disguise.
 */
const TWO_ARG_THEN_RULES = [
  {
    selector: 'CallExpression[callee.property.name="then"][arguments.length=2]',
    message: TWO_ARG_THEN,
  },
]

const LOCAL_STORAGE =
  '`localStorage` survives closing the browser, and D27 permits it only for facts about THIS ' +
  'MACHINE. Two files are exempt outright and this is neither: app/src/useCamera.ts (the ' +
  'remembered camera and the photo rotation, neither of which can take a photograph on its ' +
  'own) and app/src/deviceMemory.ts (the theme, the rail, which order statuses this device ' +
  'bothers fetching, how the inventory walk is filtered, which boxes this browser has reached ' +
  "for, and the capture screen's last setup — how the screen the operator is sitting at is " +
  'dressed, and how they work at it). Put a new device-local key in deviceMemory.ts, where ' +
  'the argument for it is, rather than at the call site: this rule matches the STORE and not ' +
  'the key, so a named file is the only exception it can express, and that is what puts a new ' +
  'key in front of a reviewer. ONE VALUE ON THE CAPTURE SCREEN IS STILL `sessionStorage` AND ' +
  'THIS MESSAGE USED TO SAY SIX MORE WERE: the owner overruled that on 2026-09-11 ' +
  '(D142) — a shift ends when they stop feeding cards, not when a tab ' +
  'closes, so the box, the set hint, the finish, the rarity, the game and the product are ' +
  'remembered on the device. `banchi.session.captureId` is the exception and keeps the old ' +
  'clock: it is the in-flight id of a capture whose response was lost, and a stale one ' +
  'restored into a new shift asks for a card nobody is holding. No inventory goes in ' +
  '`localStorage`, and the only card there is the one in the Fulfiller\'s hand ' +
  '(`banchi.fulfiller.hand`, D27), read against the store before a sale. `sessionStorage` holds ' +
  'only the keys D27 names: D13 puts that one truth on the Mac so two devices cannot disagree ' +
  "about where a card is, which is what CLAUDE.md's ban on browser storage has always been about."

/* Two selectors, the same pair the facingMode guard needs and for the same reason:
 * `Identifier` covers `window.localStorage` and a bare `localStorage`, `Literal` covers
 * `window["localStorage"]`, which the first is blind to.
 *
 * MATCHED BY STORE, NOT BY KEY, and that is the honest limit of this rule. The permitted keys
 * are named in D27 and declared in one object in app/src/CaptureScreen.tsx, but a selector
 * cannot read them: `useCamera.ts` passes its keys as consts — `getItem(ROTATION_KEY)` — so
 * the argument is an Identifier with no `value` to test, and a rule that only caught inline
 * string literals would wave through the exact spelling this file already uses. So the store
 * is banned outright and the one file that has argued its way to an exception is named below.
 *
 * The same limit again, stated so nobody reads this guard as more than it is: it says nothing
 * about `sessionStorage`. A card written there would pass. What stops that is the key list
 * being declared in one place with the rule beside it, and a reviewer reading the diff — the
 * same last link D16 leaves in the chain for the docs audit. */
const LOCAL_STORAGE_RULES = [
  { selector: 'Identifier[name="localStorage"]', message: LOCAL_STORAGE },
  { selector: 'Literal[value="localStorage"]', message: LOCAL_STORAGE },
]

/* A CARD'S PATH HAS ONE BUILDER. A write that names a card by position must carry its `cid`, and
 * `cardWrite` in server.ts is what sends it. A template that spells `/inventory/<box>/<index>` or
 * `/review/<box>/<index>` by hand goes round it. */
const CARD_PATH_RULES = [
  {
    selector: 'TemplateLiteral[quasis.0.value.raw=/^\\/(inventory|review)\\/$/][quasis.1.value.raw="/"]',
    message:
      "A card write goes through `cardWrite` in server.ts, which sends the card's `cid`. " +
      'A card read builds its path with `cardPath`.',
  },
]

const HAND_SEARCH =
  'D271: every search field uses `matchQuery`/`filterByQuery` from app/src/kit/match.ts, ' +
  'never a hand-rolled case-folded comparison (`.includes`/`.startsWith`/`.endsWith`/' +
  '`.indexOf` over `.toLowerCase`/`.toLocaleLowerCase`). That fold covers only case, ' +
  'never accents or punctuation, tests one token instead of the shared word-order and ' +
  'digit rules, and drifts from the server\'s own `match_query`. A fixed constant on ' +
  'either side (a literal like `\'foil\'`) is not a typed query — silence this line with ' +
  'a one-line comment saying so, the way app/src/Revenue.tsx and app/src/kit/data.tsx ' +
  'already do.'

/* FOUR COMPARISON METHODS (`includes`, `startsWith`, `endsWith`, `indexOf`), FOLDED ON
 * EITHER SIDE (F11c, the reviewer's own finding: the round-one rule caught only
 * `x.toLowerCase().includes(y)` and let `.startsWith`, `.toLocaleLowerCase()` and a fold
 * on the ARGUMENT instead of the receiver — `x.includes(y.toLowerCase())` — through
 * silently). Two selectors, not one, because the fold can sit on either operand of the
 * comparison and esquery has no "either child" combinator:
 *
 *  - RECEIVER-FOLDED: `x.toLowerCase().includes(y)`. The comparison's own object is
 *    itself a call to the fold.
 *  - ARGUMENT-FOLDED: `x.includes(y.toLowerCase())`. One of the comparison's arguments is
 *    a call to the fold. `CallExpression.arguments` reaches into the arguments array by
 *    esquire's field-selector syntax, the same the SPLIT_COMMA_RULES selectors above use
 *    for `arguments.0`.
 *
 * Narrower than a bare ban on the four methods, which fire on ordinary array membership
 * and byte offsets everywhere in this codebase — the fold on one side is what marks a
 * case-folded STRING comparison, which is what a hand-rolled search is. Known non-query
 * uses are silenced at the call site rather than exempted by file, the same choice
 * `LOCAL_STORAGE_RULES` argues against for a store-wide ban: a fixed word like `'foil'` on
 * either side is not a typed query, and the comment says so where a reviewer is already
 * looking.
 *
 * WHAT THIS STILL CANNOT CATCH, ARGUED RATHER THAN CHASED (see D271's own amendment): a
 * fold assigned to a variable first (`const f = x.toLowerCase(); f.includes(y)`) breaks
 * the chain esquery matches on. A type-aware rule could follow the binding; this repo
 * declines type-aware linting for `make lint`'s own cost reasons (this file's own header,
 * "Overlap"). Disclosed, not mechanized. */
const HAND_SEARCH_METHODS = '/^(includes|startsWith|endsWith|indexOf)$/'
const HAND_SEARCH_FOLDS = '/^(toLowerCase|toLocaleLowerCase)$/'
const HAND_SEARCH_RULES = [
  {
    selector: `CallExpression[callee.property.name=${HAND_SEARCH_METHODS}][callee.object.callee.property.name=${HAND_SEARCH_FOLDS}]`,
    message: HAND_SEARCH,
  },
  {
    selector: `CallExpression[callee.property.name=${HAND_SEARCH_METHODS}] > CallExpression.arguments[callee.property.name=${HAND_SEARCH_FOLDS}]`,
    message: HAND_SEARCH,
  },
]

const SCREEN_KEY =
  "A screen's own key goes through `useScreenKeys` (or `listenScreenKeys`) in app/src/kit/overlay.tsx, " +
  'and `U` through `useUndoHotkey`. A `keydown` listener of its own on `window` or `document` acts ' +
  'under an open sheet, dialog or photo, on a screen the person cannot see: `U` undid a sale and a ' +
  'digit answered a card that way. A key a layer owns goes in the list of files beside this rule.'

/* BY THE CALL, on `window`, `document` or the bare global. A listener on an element is that
 * element's own and hears nothing from behind a layer. */
const SCREEN_KEY_RULES = [
  {
    selector: 'CallExpression[callee.object.name=/^(window|document)$/][callee.property.name="addEventListener"][arguments.0.value="keydown"]',
    message: SCREEN_KEY,
  },
  {
    selector: 'CallExpression[callee.name="addEventListener"][arguments.0.value="keydown"]',
    message: SCREEN_KEY,
  },
]

const UTC_DAY =
  '`toISOString().slice(0, 10)` is the UTC day, which is already tomorrow on a US evening. A day ' +
  'comes from app/src/dates.ts: `localDay` for a moment, `utcDay` for a date held as UTC midnight.'

/* By the call chain, so a longer cut of the same stamp (to the second) is not caught. */
const UTC_DAY_RULES = [
  {
    selector:
      'CallExpression[callee.property.name="slice"][callee.object.callee.property.name="toISOString"][arguments.0.value=0][arguments.1.value=10]',
    message: UTC_DAY,
  },
]

/* The guards of `src/` outside the kit. */
const SRC_RULES = [
  ...FACING_MODE_RULES,
  ...SPLIT_COMMA_RULES,
  ...TWO_ARG_THEN_RULES,
  ...LOCAL_STORAGE_RULES,
  ...HAND_SEARCH_RULES,
  ...CARD_PATH_RULES,
]

/* The files whose `keydown` listener is a layer's own key, not a screen's: the Runs composer's
 * preview arrows, and the Escape that closes an open reason on Slabs, added at load so it runs ahead
 * of every layer. The kit, which holds the one hook and the layers' keys, is exempt as a folder. */
const LAYER_KEY_FILES = ['src/RunsComposer.tsx', 'src/Slabs.tsx']

export default tseslint.config(
  {
    /* node_modules is ignored by flat config already. These three are build and test
     * output that `.gitignore` also excludes — linting a Playwright report is linting
     * the record of one run. */
    ignores: ['dist/**', 'test-results/**', 'playwright-report/**'],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js'],
    languageOptions: {
      /* Parser only. No `projectService`, so no type information: no rule here needs a
       * type to fire, and type-aware linting would make `make lint` a second full
       * compile of a tree `make typecheck` has already compiled. */
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      /* `no-restricted-syntax` rather than a custom plugin rule. A custom rule means a
       * plugin package or a local rule module plus a `plugins` entry in this file, and
       * buys nothing here: esquery expresses both shapes directly, and the message field
       * carries everything a rule's `meta.messages` would. */
      'no-restricted-syntax': ['error', ...SRC_RULES, ...UTC_DAY_RULES],
    },
  },
  {
    /* HAND_SEARCH_RULES DOES NOT REACH `tests/`: a Playwright spec asserting a device-storage
     * key's own casing, or proving a key absent from it, is not a screen matching a typed
     * query, and the first false positive this rule hit was exactly that
     * (`app/tests/capture-claims.spec.ts`, `fulfillment.spec.ts`, `moneyFace.ts`,
     * `review.spec.ts`). D271 governs what a SCREEN does, and every screen lives under
     * `src/`. This block re-declares the array without HAND_SEARCH_RULES, the same
     * exempt-by-file shape the next block below uses for useCamera.ts/deviceMemory.ts. */
    files: ['tests/**/*.ts', 'tests/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...FACING_MODE_RULES,
        ...SPLIT_COMMA_RULES,
        ...TWO_ARG_THEN_RULES,
        ...LOCAL_STORAGE_RULES,
        ...UTC_DAY_RULES,
      ],
    },
  },
  {
    /* THE PHONE SWITCH HAS ONE DOOR. A spec sizes its page through `setViewport`
     * (`tests/phoneSwitch.ts`), which skips a phone width while phone is off. A raw
     * `setViewportSize` walks round that switch, so only `phoneSwitch.ts` may call it. */
    files: ['tests/**/*.ts', 'tests/**/*.tsx'],
    ignores: ['tests/phoneSwitch.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { property: 'setViewportSize', message: "Use `setViewport(page, size)` from './phoneSwitch', so the phone switch reaches this case." },
      ],
    },
  },
  {
    /* THE SCREEN-KEY RULE REACHES `src/` OUTSIDE THE KIT. `no-restricted-syntax` takes one array per
     * block, so this block re-lists every guard of the first one. */
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/kit/**', ...LAYER_KEY_FILES],
    rules: {
      'no-restricted-syntax': ['error', ...SRC_RULES, ...SCREEN_KEY_RULES, ...UTC_DAY_RULES],
    },
  },
  {
    /* The home of the day, and so the one file that may cut a day out of `toISOString()`. It keeps
     * every other guard of the block above. */
    files: ['src/dates.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...SRC_RULES, ...SCREEN_KEY_RULES],
    },
  },
  {
    /* The second exception, and the fourth rule's whole reason for having a shape rather
     * than being a ban. TWO FILES, exempted outright. `useCamera.ts` is where D27's carve-out
     * was argued informally before it was a
     * decision — the remembered deviceId and the photo rotation, both of which that file
     * justifies at length beside the keys themselves. `deviceMemory.ts` holds the shell's own —
     * the theme, the rail, D91's order status filter, D132's two inventory-walk habits, and
     * the capture screen's last setup (D142), every one of which came here
     * rather than to its call site precisely because this message asks for that. All of them are facts about the
     * machine this browser is running on: meaningless on the Fulfiller's laptop, actively wrong
     * if shared, and none about a card.
     *
     * A THIRD CALL SITE EXISTS AND IS NOT A FILE EXEMPTION, which is this shape working rather
     * than leaking. `Orders.tsx` writes `banchi.orders.last-check` — when THIS device last
     * checked TCGplayer — through two `eslint-disable-next-line` comments that each state the
     * argument, on the owner's ruling of 2026-09-03. That is the deliberate second door: a file
     * exemption waives this guard over everything that file will ever store, so it is spent only
     * on files whose whole subject is device-local memory, and a single argued key goes in at
     * its call site where the diff shows the reason beside it. An earlier version of this
     * comment said these two files held every `localStorage` call in the app; it was true when
     * written and wrong for three days before anyone read it, which is why the roster lives in
     * CLAUDE.md and is checked by `make docs-audit`'s `storage keys` row rather than counted here.
     *
     * THE SECOND FILE EXISTS BECAUSE OF THIS RULE, which is the rule working rather than being
     * worked around. The theme and the rail were read and written at three call sites in
     * `App.tsx` and two in `kit/index.tsx`; exempting either file would have waved through
     * anything those files ever store, and `App.tsx` is the shell. Collecting the keys into one
     * small module put the exception back where a reviewer can read it whole.
     *
     * SCOPED TO THE ONE FILE, and only the storage guard is dropped: `facingMode` in
     * particular still errors here, which matters more in this file than anywhere else in
     * the repo, since it is the file that would be tempted. Every guard this block does not
     * name has to be re-listed, which is the cost of `no-restricted-syntax` taking one array
     * per config block — and the right cost, for the reason the block below gives.
     *
     * A blanket ban was the alternative and it is worse in the direction that matters: it
     * would have to be switched off with an inline disable comment at four call sites, and a
     * guard that is routinely disabled inline is one the next person disables without
     * reading. Naming the file keeps the exception in one place a reviewer can see whole. */
    files: ['src/useCamera.ts', 'src/deviceMemory.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...FACING_MODE_RULES,
        ...SPLIT_COMMA_RULES,
        ...TWO_ARG_THEN_RULES,
        ...SCREEN_KEY_RULES,
        ...UTC_DAY_RULES,
      ],
    },
  },
  {
    /* MEASURED FIRST, THEN ADOPTED — and the finding list is why it is `error` and not `warn`.
     *
     * The header above declines shared presets and says how a preset gets adopted here: "by
     * running it and reading the output, not a line someone adds because it is what the
     * tseslint README shows." This block is the other end of that sentence. The rule was
     * installed at `warn`, run, and the findings were read before anyone decided what they
     * were worth. They are recorded here because a rule whose cost nobody wrote down is a
     * rule the next person deletes to get their build green.
     *
     * WHAT IT FOUND, 2026-08-30, on a codebase of 96 effects and 207 `useState` calls it had
     * never run against: SEVEN findings in three files, and one of them was a live bug.
     *
     *  - `CaptureScreen.tsx` omitted `product` from `doCapture`'s dependency array, in code
     *    merged hours earlier. The claim is read as `product: product ?? undefined` and sent
     *    with the photograph; picking a product changes none of the other eight dependencies,
     *    so the memoised closure kept whatever the claim was when it was last built. The first
     *    stack of a session sends `null`, which is loud — an unclaimed code card is refused by
     *    both channel lanes. The SECOND stack sends stack one's product, on real cards, and
     *    nothing downstream can tell. The call site had already declined to write a `booster`
     *    default on the grounds that a quiet wrong claim is worse than a loud missing one; the
     *    stale closure was that same defect arriving by the other door. THIS IS THE COST LINE
     *    FOR THIS RULE: it caught, on its first run, exactly the class of bug the code beside
     *    it was written to avoid.
     *  - `Pricing.tsx` had a PAIR that could only be fixed together. `answers` and `unpriced`
     *    were `?? {}` expressions rebuilt every render and read as dependencies, so every memo
     *    below them was defeated while looking as though it worked. Memoising them alone would
     *    have ARMED a second finding — `onKey` omitted `suggestionFor`, harmless only because
     *    the churn above had been rebuilding the handler every paint. Fixing the first without
     *    the second would have introduced a wrong price on a listing after a preset change.
     *    A reviewer reading either finding alone would have called it noise.
     *  - `ReviewQueue.tsx` was an argued omission whose comment ended: "this project has no
     *    exhaustive-deps rule installed, so the omission is argued here rather than silenced
     *    with a disable comment for a rule that does not exist." It carries the disable now.
     *
     * ONE argued exception out of seven findings, and one real bug. That ratio is what the
     * header's third reason asks for — the rules here are "the ones worth stopping a build
     * for" — so this one stops the build. At `warn` it would have guarded nothing: `eslint .`
     * carries no `--max-warnings`, so warnings print and the target still exits 0, and a
     * printed line nobody has to answer is the unread check this file spends three paragraphs
     * arguing against.
     *
     * ONE RULE, NOT THE PRESET. Not `recommended` / `recommended-latest` / `flat`: v7 ships
     * the React Compiler rule set behind those names, so adopting one switches on rules whose
     * findings nobody has read — the purchase `docs/specs/audit-retirement.md` section 9
     * declined over markdownlint-cli2. `rules-of-hooks` is off for the same reason and is its
     * own measurement, which nobody has run.
     *
     * A BLOCK OF ITS OWN, TOUCHING NO OTHER RULE. The three blocks above each re-list their
     * `no-restricted-syntax` array in full, and a later block that merged into one of them
     * would silently drop whichever guards it did not name — the exact hole the second
     * block's comment exists to warn about. Adding a block rather than editing one is what
     * keeps all four guards intact in all three places.
     *
     * Scoped to `src/`, where the components and the hooks are. `tests/` is Playwright specs
     * and the config files at the root are not React.
     */
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    /* THE UNIT TIER TAKES `test` FROM `./unit`, whose `page`, `context` and `browser` fixtures
     * throw. Importing `test` from Playwright directly would skip that. A block of its own, on
     * `no-restricted-imports`, so no `no-restricted-syntax` list above is touched. */
    files: ['tests/unit/**/*.ts'],
    ignores: ['tests/unit/unit.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              importNames: ['test'],
              message: "Import `test` from './unit': it refuses a browser fixture (the unit tier opens no browser).",
            },
          ],
        },
      ],
    },
  },
)

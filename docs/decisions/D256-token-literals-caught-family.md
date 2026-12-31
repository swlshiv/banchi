# D256 — Token literals are caught by family

A number typed where a token belongs draws the same pixel today and diverges when the scale
moves. `css-var-check.py` cannot see it: that checker catches a `var()` pointed at nothing.
`scripts/token-literal-check.py` is the guard.

Kind: process
Home: scripts/token-literal-check.py

### Matched by property family, never value alone

`4px` is a spacing step under `padding` and a corner under `border-radius`. A check of the value
alone conflates two scales.

- **Equal to a token, or off the scale:** `font-size`, `letter-spacing`, spacing (padding,
  margin, gap, inset, `scroll-margin`, `scroll-padding`, every longhand) and durations. The token
  values are read from `tokens.css` on every run. A spacing literal on no rung is refused too.
  `top`, `width` and `height` are no spacing: an offset is not a gap.
- **Any typed number:** a weight, a layer, a ring (`outline`, `outline-width`,
  `outline-offset`), a line height and a corner, also inside `font`. Equality is not enough here:
  a 19th layer or a 7px corner is the drift.

Always legal: `var()`, `calc()`, a color function, any keyword, 0, a corner of 50%, a line
height of 1, and everything inside `@font-face`. `tokens.css` is the definition.

### One reader of stylesheets

`scripts/css-declarations.mjs` reads with `postcss`. It sees the selector, the at-rules and a
last declaration with no semicolon, and reads no comment or string as a declaration. It holds no
rule of this check, so another check can read it.

### A list of offenses, never a count

`scripts/token-literal-check.json` holds one entry for each offending declaration: file, family,
`<at-rule> <selector> { property: value }`, once for each copy and with no line number (D280).
An offense the list does not name fails, and so does an entry with no offense.

The list only shrinks (D275). `scripts/only_shrinks.py` compares it with the merge base. What it
counts is the family with `property: typed value`, over all sheets. So a renamed selector, a
moved rule or a declaration with one number fewer is no growth. A family born on a branch may
list its first offenses.

`scripts/token-literal-allow.json` excuses a number that only looks like a token's. An entry
that matches nothing fails.

### What the guard cannot see

A TSX inline style is counted and printed, never gated. A number built in a template string is
not seen. A near miss, such as `17px` beside a `16px` size, is not a duplicate, so a size,
spacing, tracking or duration near its token passes. A keyword such as `bold` passes. A size
inside the `font` shorthand is not read, so `font: 600 22px/1` passes its `22px`.

Color, font family, shadow and easing tokens are not read: a hex is the `raw color` row's, and
the rest are no single value. Page and control dimensions are not read either.

### Governed by

D18: nothing that writes may gate a commit, so only `token-literal-check-pin.py` writes the
list. D173: a rule that can be enforced is. D275 and D280: a list of offenders only shrinks.

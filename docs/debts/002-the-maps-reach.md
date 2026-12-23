## 2 — The map's reach

**What.** A map entry proves a file is described, never that the description is true.

- A `does` sentence about the wrong file passes. A stale cross-reference in prose is invisible to every row. `map.config.json` lists `json` in `codeExtensions`, so `.json` files are mapped.

`scripts/githooks/pre-commit` also compares its armed copy against main and refuses when the copy is behind main and this tree matches main. Its bypass is `BANCHI_HOOKS=off`.

**Outcome at risk.** A map entry describes the wrong file, with every row green.

**Closes when.** No mechanical check can close this.

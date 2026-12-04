# Settled decisions

Each file here is one decision, named `D<number>-<slug>.md`. A glob sorts the files into
corpus order. `ORDER.json` records that order.

The first paragraph under the title is the record's summary on the records page, so it states the ruling in one sentence.

Every entry is closed. Sessions do not re-litigate an entry. To reopen one, name the entry and
the new evidence, then wait for the owner. When a decision changes, rewrite its entry in place.
Do not append history.

## How to find one

- **By id.** Open the file that starts with the number. Cite an entry as `D<n>`.
- **By subject.** `ls docs/decisions/` lists every entry, and the file name carries the title.
  Open the file to read one entry in full.
- **By the file you are about to edit.** `scripts/decision-context.py` runs as a hook before an
  edit and names the entries that govern the file.

## How to add one

A branch writes `_<slug>.md` under this folder. The file opens with a frontmatter block, which holds an
empty `id:` line and a `title:` line, and then the title line `# D-<slug> — <title>`. The branch cites it as
`D-<slug>`. `make merge` claims the number, renames the file to `D<n>-<slug>.md`, fills in `id:`, and rewrites
every citation. A branch never picks its own number.

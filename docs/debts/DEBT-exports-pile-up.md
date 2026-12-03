## DEBT-exports-pile-up — each export fetch keeps a new copy of the whole catalog

**What.** Every fetch whose prices changed writes a new full export beside the old ones, so a game's export folder grows by a whole catalog per fetch and is never pruned.

- **Measured.** The owner's `inventory/.exports/riftbound/` holds 76 CSVs of about 1.7 MB each, 145 MB, and every one has 17 sets. `server/pipeline_routes.py` `_keep_export` drops only a byte-identical re-fetch, and a day's price change makes the bytes differ.
- **Cost now.** Disk only. `pipeline/setnames.py` `known_sets` reads the union of every file, and it used to parse all of them on every set-hinted capture: 2.8-4.2 s a call on a copy of this folder (77 files). It now parses each file once, kept by path, inode, modification time and size, so the pile no longer reaches the save. `pipeline/skus.py` `fill`, the `./banchi skus` walk, still parses every export once per run. The first set-hinted save after a server start still parses the whole folder once (2.2 s on that copy). A `_keep_export` reuse sets a file's modification time, so that file is parsed once more.
- **Owner.** shivinate7.
- **Outcome at risk.** Any other reader that walks every export pays the whole pile again, and the folder never shrinks.
- **Closes when.** A fetch keeps one export per game and scope, or the old ones are pruned once a newer one covers their sets, with the reader that needs history (price archive) named first.

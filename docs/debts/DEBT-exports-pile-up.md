## DEBT-exports-pile-up — each export fetch keeps a new copy of the whole catalogue

**What.** Every fetch whose prices changed writes a new full export beside the old ones, so a game's export folder grows by a whole catalogue per fetch and is never pruned.

- **Measured.** The owner's `inventory/.exports/riftbound/` holds 76 CSVs of about 1.7 MB each, 145 MB, and every one has 17 sets. `server/pipeline_routes.py` `_keep_export` drops only a byte-identical re-fetch, and a day's price change makes the bytes differ.
- **Cost now.** Disk only. `pipeline/setnames.py` `known_sets` reads the union of every file, and it used to parse all of them on every set-hinted capture: 3.4 s a save on this folder. It now parses each file once, kept by path, inode, change time and size, so the pile no longer reaches the save. `pipeline/skus.py` `fill`, the `./banchi skus` walk, still parses every export once per run. The first set-hinted save after a server start still parses the whole folder once (2.9 s here). A `_keep_export` reuse touches a file's change time, so that file is parsed once more.
- **Owner.** shivinate7.
- **Outcome at risk.** Any other reader that walks every export pays the whole pile again, and the folder never shrinks.
- **Closes when.** A fetch keeps one export per game and scope, or the old ones are pruned once a newer one covers their sets, with the reader that needs history (price archive) named first.

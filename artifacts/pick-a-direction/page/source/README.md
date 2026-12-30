# Pick a direction for Banchi: put the page up again

`page/page.html` is the page (its name on the web is `index.html`). Publish it, with everything under `page/files/` at the same paths, as a new artifact.
Then add the new link to this page's entry in `.claude/layout-extras.json`, one link for each account.

- Title: `Pick a direction for Banchi`. Icon: `Brush`. It declares one capability, the database: `{"db": {}}`. His marks stand in the collection `marks`, 17 of them, copied on December 30 to `marks/` beside `page/`: write each file back as `marks/<file name without .json>` once the page is up.
- The page's questions and drawings: `page/files/data.js`, `page/files/img/`, `page/files/live/`. Buyers and sales in the drawings are made up.
- The photo packs `live/photos-*.js` (28 files, 75 MB) are not in git, because the photos stand in git already. Make them again from the branch `design-real-cards`:
  1. Put `square_photos.py` in an empty folder and run it with banchi's own Python and `--all`. It writes `out/square/`.
  2. Run `python3 rebuild_photos.py <that folder>/out/square ../files/live`. On December 27 all 28 packs came out byte for byte as the page served them.
- One publish call takes at most 64 MB. Send `index.html`, `data.js`, `img/` and `live/` without the packs first, then the packs in two calls.
- `build.py` writes `data.js`, `live.py` writes `live/`, and `words.json` holds the questions. They read the review folder on the owner's Mac.

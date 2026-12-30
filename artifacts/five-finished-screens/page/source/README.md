# Banchi, five finished screens: put the page up again

`page/page.html` is the page (its name on the web is `index.html`). Publish it, with everything under `page/files/` at the same paths, as a new artifact.
Then add the new link to this page's entry in `.claude/layout-extras.json`, one link for each account.

- Title: `Banchi Design`, the one design page: the five screens, and as tabs the small parts, the colors and the open work (`page/files/ref/`, put in by `tabs.py` after `make_index.py`). Icon: `layout`. It declares two capabilities: `{"db": {}, "comments": {}}`. His marks stand in the collection `marks`. The press Send to Claude writes one comment.
- The page's texts and pictures: `page/files/data.js`, `page/files/img/`, `page/files/live/`. Buyers and sales in the drawings are made up.
- The drawings come from the branches `mock-orders-head-directed-8`, `mock-pricing-directed-8`, `mock-open-card-directed-8`, `mock-capture-setup-directed-8` and `mock-side-job-directed-8`.
- The photo packs `live/photos-*.js` (39 files, 104 MB) are not in git, because the photos stand in git already. They are the cut photos, not the ones on main:
  1. Put `artifacts/pick-a-direction/page/source/square_photos.py` in an empty folder and run it with banchi's own Python and `--all`. It reads the branch `design-real-cards` and writes `out/square/`.
  2. Run `python3 rebuild_photos.py <that folder>/out/square ../files/live`. On December 30 all 39 packs came out byte for byte as the page served them.
- One publish call takes at most 64 MB. Send the page without the packs first, then the packs in two calls.
- `make_index.py` writes the page, `live.py` writes `live/`, `shots.py` takes the pictures, `build.py` writes `data.js`, `try.py` presses the page on a copy. They read the review folder on the owner's Mac.

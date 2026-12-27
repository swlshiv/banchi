# Banchi work picture: put the page up again

`page/page.html` is the page (its name on the web is `index.html`). Publish it, with everything under `page/files/` at the same paths, as a new artifact.
Then add the new link to this page's entry in `.claude/layout-extras.json`, one link for each account.

- Title: `Banchi work picture`. Icon: `Chart`. It is one file and declares nothing.
- To bring it up to date: `merged_since.py` reads GitHub and writes `merged-since.json`, the words stand in `work.json`, and `build.py` writes `index.html`.

# Colors You Can Read: put the page up again

`page/page.html` is the page (its name on the web is `index.html`). Publish it, with everything under `page/files/` at the same paths, as a new artifact.
Then add the new link to this page's entry in `.claude/layout-extras.json`, one link for each account.

- Title: `Colors You Can Read`. Icon: `Palette`. It is one file and declares nothing.
- It shows question 311 (`reds-and-chosen-row`) in pictures. `build.py` cuts the pictures in `img/` out of screenshots, and `mock.py` draws the rest.

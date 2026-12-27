# Layers: what covers what

Each selector that types a `z-index`, its number, what it covers or sits under, and the name it
will take. No sheet is converted yet. `scripts/token-literal-check.json` lists each typed number.

The six names are in `app/src/tokens.css`:

| Name | Value |
|---|---|
| `--bn-z-raise` | 1 |
| `--bn-z-pin` | 20 |
| `--bn-z-float` | 40 |
| `--bn-z-overlay` | 60 |
| `--bn-z-toast` | 80 |
| `--bn-z-top` | 90 |

In the last column, "raise + 4" means `calc(var(--bn-z-raise) + 4)`. A row with a plain name keeps
today's order with that name alone. A row with a step would change what covers what without it.

A number counts only inside its stacking context. `app/src/kit/overlay.tsx` also sets 60 to 63
inline on each open layer (`BASE_LAYER_Z`), so the overlay layer and that constant move together.

## Raise: inside one part

| Sheet | Selector | Today | Covers, or sits under | Name |
|---|---|---|---|---|
| `app/src/kit/filters.css` | `.bn-sortth-box` | -1 | Sits under its own column label. | raise, negated: `calc(-1 * var(--bn-z-raise))`. A plain name puts the hover box over the label. |
| `app/src/BoxBrowse.css` | `.browse-unread > .bn-notice` | 1 | Covers the hidden loading shape. | raise |
| `app/src/BoxBrowse.css` | `.browse-secthead` | 1 | Covers the card rows that scroll under it. | raise |
| `app/src/BoxBrowse.css` | `.browse-hero-empty` | 1 | Covers the hidden figures. | raise |
| `app/src/CaptureScreen.css` | `.capture-undo-row .capture-key` | 1 | Covers the corner of its thumbnail. | raise |
| `app/src/CaptureScreen.css` | `.capture-boxes-failed` | 1 | Covers the rows of the open Box list. | raise |
| `app/src/Home.css` | `.home-stage-arrow` | 1 | Covers the gap to the next tile. | raise |
| `app/src/Inventory.css` | `.inventory-stuck > .bn-notice` | 1 | Covers the inert card list. | raise |
| `app/src/MixView.css` | `.mix-table thead th` | 1 | Covers the body rows. | raise |
| `app/src/MixView.css` | `.mix-table .mix-rowname` | 1 | Covers the cells that scroll under it. | raise |
| `app/src/PositionBar.css` | `.position-bar-marker` | 1 | Covers the track. Sits under the chip. | raise |
| `app/src/RunPanel.css` | `.run-group` | 1 | Covers the runs that scroll under it. | raise |
| `app/src/kit/dialog.css` | `.inv-sheet-head` | 1 | Covers the sheet body that scrolls under it. | raise |
| `app/src/kit/dialog.css` | `.inv-lightbox-close` | 1 | Covers the photo. | raise |
| `app/src/CaptureScreen.css` | `.capture-undo-drop` | 2 | Covers its row. Sits at the corner opposite the key cap. | raise |
| `app/src/MixView.css` | `.mix-table thead th:first-child` | 2 | Covers the head row and the first column. | raise + 1. A plain name ties it with both. |
| `app/src/PositionBar.css` | `.position-bar-chip` | 2 | Covers the marker. | raise + 1. A plain name ties it with the marker. |
| `app/src/ReviewQueue.css` | `.review-caption` | 2 | Covers the photo well. Sits under the loupe. | raise |
| `app/src/ReviewQueue.css` | `.review-stage-hint` | 2 | Covers the photo well. Sits under the loupe. | raise |
| `app/src/ReviewQueue.css` | `.review-next` | 2 | Covers the photo well. Sits under the loupe. | raise |
| `app/src/Shipping.css` | `.shipping-chip` | 2 | Covers the lane rows that scroll under it. | raise + 1. It then covers a raised part in a row too. |
| `app/src/CaptureScreen.css` | `.capture-open-pinned` | 3 | Covers the shutter, the blocker list and the recent rows. | raise + 2. A plain name ties it with the recent rows' keys. |
| `app/src/ReviewQueue.css` | `.review-inset` | 3 | The loupe covers the caption, the hint and the lookahead. | raise + 2. A plain name ties it with them. |
| `app/src/ReviewQueue.css` | `.review-under .review-tray-over` | 4 | Covers the panel under it. | raise + 3. A plain name lets the loupe tie it. |
| `app/src/ReviewQueue.css` | `.review-tray` (phone) | 4 | Covers the column it sticks over, the loupe too. | raise + 3. A plain name puts the loupe over it. |
| `app/src/CaptureScreen.css` | `.capture-card:has(.capture-open-pinned)` | 5 | Covers the later cards and the recent footer. | raise + 4. A plain name ties it with the footer's parts. |
| `app/src/CaptureScreen.css` | `.capture-halt` | 5 | Covers the top of the page. | raise + 4. A plain name lets an open list cover it. |
| `app/src/CaptureScreen.css` | `.capture-tuning-body` | 5 | Covers the stage above its foot. | raise + 4 |
| `app/src/CardLocations.css` | `.card-locations-bill` | 5 | Covers the rows around the Undo press. | raise + 4. A plain name ties it with their raised parts. |
| `app/src/Fulfillment.css` | `.ff-bar` | 5 | Covers the rows that scroll under it. Sits under the notice and the sheet. | raise + 4. A plain name ties it with raised parts in a row. |
| `app/src/Gallery.css` | `.kit-index` | 5 | Covers the specimens that scroll under it. | raise + 4. A plain name ties it with their raised parts. |
| `app/src/SendCard.css` | `.send-moves .send-names, .send-older-list` | 5 | The open list covers the worklist. | raise + 4. A plain name ties it with raised parts in a row. |
| `app/src/Pricing.css` | `.pricing-sheet-trouble .bn-notice-said-body` | 30 | The server's words cover the fields of the mark-down sheet. | raise. No other part of that sheet has a layer. |

## Pin: stays while the page scrolls

| Sheet | Selector | Today | Covers, or sits under | Name |
|---|---|---|---|---|
| `app/src/App.css` | `.bn-side` | 20 | Covers the page beside it. | pin |
| `app/src/BoxBrowse.css` | `.browse-mobilebar` | 20 | Covers the rows. Sits under the top bar. | pin |
| `app/src/Pricing.css` | `.pricing-bar` | 20 | Covers the price rows. | pin |
| `app/src/App.css` | `.bn-banner-slot` | 25 | Covers the page and its pinned bars. | pin + 5. A plain name ties it with them. |
| `app/src/BoxBrowse.css` | `.browse-actionbar` | 25 | Covers the list above the tab bar. | pin + 5. A plain name ties it with the pinned bars. |
| `app/src/App.css` | `.bn-topbar` (phone) | 30 | Covers the page and the bars at 20 and 25. | pin + 10. A plain name puts the banner over it. |
| `app/src/App.css` | `.bn-tabbar` (phone) | 30 | Covers the page and the bars at 20 and 25. | pin + 10. A plain name puts the banner over it. |
| `app/src/Pricing.css` | `.pricing-bar` (phone) | 30 | Covers the price rows, above the tab bar. | pin + 10. A plain name puts the banner over it. |

## Float: over a page that stays live

| Sheet | Selector | Today | Covers, or sits under | Name |
|---|---|---|---|---|
| `app/src/BoxShelf.css` | `.shelf-answer` | 30 | Covers the box map under the presses. | pin + 10. The float name lifts it over the phone's tab bar, which covers it today. |
| `app/src/kit.css` | `.bn-notice-compact .bn-notice-said-body, .bn-status-slot > .bn-notice:where(:not(.bn-notice-under)) .bn-notice-said-body` | 30 | The server's words cover the page below. | pin + 10. The float name lifts it over the phone's tab bar, which covers it today. |
| `app/src/Pricing.css` | `.pricing-line-trouble .bn-notice-said-body` | 30 | The server's words cover the price rows under the line. | pin + 10. A plain name ties it with the send bar. |
| `app/src/HistoryFloat.css` | `.hfloat` | 40 | Covers the list and every pinned bar. | float |

## Overlay: a scrim and what stands on it

| Sheet | Selector | Today | Covers, or sits under | Name |
|---|---|---|---|---|
| `app/src/Fulfillment.css` | `.ff-notice` | 60 | Covers the Fulfiller's page. Sits under the sheet. | overlay |
| `app/src/kit.css` | `.bn-scrim` | 60 | Dims the page. Sits under its dialog. | overlay |
| `app/src/Fulfillment.css` | `.ff-sheet` | 61 | Covers the notice. | overlay + 1. A plain name ties it with the notice. |
| `app/src/ReviewQueue.css` | `.bn-shell:not([data-rail='true']) .review-rail` | 61 | The queue drawer covers its scrim. | overlay + 1. A plain name ties it with the scrim. |
| `app/src/ReviewQueue.css` | `.review-rail` (narrow) | 61 | The queue drawer covers its scrim. | overlay + 1. A plain name ties it with the scrim. |
| `app/src/kit.css` | `.bn-dialog` | 61 | Covers its scrim. | overlay + 1. A plain name ties it with the scrim. |
| `app/src/kit.css` | `.bn-sheet` | 61 | Covers its scrim. | overlay + 1. A plain name ties it with the scrim. |
| `app/src/kit/dialog.css` | `.inv-lightbox` | 61 | Covers the page and a scrim. | overlay + 1. A plain name ties it with the scrim. |
| `app/src/kit.css` | `.bn-popover` | 62 | Covers the dialog or sheet it opens from. | overlay + 2. A plain name puts it under them. |
| `app/src/App.css` | `.bn-whichkey` | 65 | Covers a dialog. | overlay + 5. A plain name puts it under one. |
| `app/src/Fulfillment.css` | `.ff-zoom` | 70 | The big photo covers the sheet. The layer stack overrides it inline. | overlay + 10. A plain name puts it under the sheet. |
| `app/src/kit/data.css` | `.bn-pick-panel` | 75 | Covers a sheet. Sits under a toast. | overlay + 15. A plain name puts it under the sheet. |

## Toast

| Sheet | Selector | Today | Covers, or sits under | Name |
|---|---|---|---|---|
| `app/src/kit.css` | `.bn-toasts` | 80 | Covers an open dialog. Sits under a tip. | toast |
| `app/src/kit.css` | `.bn-toast-guard` | 80 | Holds a gone toast's place. | toast |

## Top

| Sheet | Selector | Today | Covers, or sits under | Name |
|---|---|---|---|---|
| `app/src/App.css` | `.bn-nav-link[data-tip]::after` | 30 | The rail's tip. Its number counts only inside the sidebar. | top |
| `app/src/App.css` | `.bn-skip` | 90 | The skip link covers everything. | top |
| `app/src/BoxBrowse.css` | `.browse-hero-chip-tip` | 90 | A tip covers everything. | top |
| `app/src/Slabs.css` | `.slabs-tip` | 90 | A tip covers everything. | top |
| `app/src/kit.css` | `.bn-icon-tip` | 90 | A tip covers everything. | top |
| `app/src/Orders.css` | `.orders-skip-link` | 100 | Covers the shell's skip link, at the same corner. | top + 10. A plain name ties the two. |

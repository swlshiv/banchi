import { byteSize, count } from './kit/dataRules'
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode } from 'react'

import { readUpload } from './csvUpload'
import { Button, EmptyFrame, EmptyState, Icon, IconButton, Money, Notice, OrderLink, PHONE_WIDTH, Pill, ShipTo, Slot, type IconName, type PillTone } from './kit'
import { dismissToast, toast, toastOnce } from './kit/toast'
import { SHIP_LANES, hubState, loseBatch, noteSavedFile, setHub, useHub, type HubState } from './OrdersHubStore'
import { describeFailure, fetchShippingFile, fillShippingStamps, forgetShippingExport, isServerFault, readShippingExport, shippingFileUrl, failureTone } from './server'
import type { Failure } from './server'
import { hasGoneOut, pulledOf, shipToOf } from './orderBuyers'
import { isCanceled } from './revenueMath'
import type { OrderRow, OrdersPayload, ShippingBatch, ShippingLane, ShippingReason, ShippingRow } from './types'
import './Shipping.css'

/* MUST BE MODULE-LOCAL, AND THAT IS THE WHOLE REASON IT IS DECLARED HERE RATHER THAN
 * IMPORTED. Vite substitutes `import.meta.env.VITE_DEMO` with a literal at build time, so
 * this folds to `false` in an ordinary build and Rollup then eliminates the branch and the
 * dynamic `import()` inside it. An IMPORTED constant does not fold: it stays a live binding
 * across the module boundary, the branch survives, and the chunk is emitted. Measured — a
 * first version exported `IS_DEMO` from `server.ts`, and a normal build shipped
 * `demoCamera-*.js` plus three references to `demoStream` in the main bundle. Three
 * declarations of one expression is the price of the guard actually working. */
const IS_DEMO = __BN_DEMO__


/* THE SHIP STAGE — TCGplayer's `Orders → Export Shipping`, read into three lanes.
 *
 * `pipeline/shipping.py` is the whole argument and this file draws its answer: an order under
 * $50 that is all cards goes in a stamped envelope, an order at or over $50 goes in a tracked
 * parcel whatever it weighs, an order carrying something that is not a card goes in a parcel
 * whatever it cost — and the router ABSTAINS rather than guessing when it cannot tell. The
 * abstention is a third answer (D61) and this stage draws it as the lane that needs a person.
 *
 * NO BUYER PII. No name, no street, no city, no postcode — none of it is read out of the batch
 * and none of it is rendered. It crosses the wire exactly once, inside the CSV the download
 * carries to Pirate Ship.
 *
 * NO SORT AND NO SEARCH. Each lane lists its orders in the export's own order, always. A lane
 * can be collapsed, which removes and never reorders.
 *
 * NO WEIGHT FIELD AND NO INSURANCE CONTROL. `Package Weight` ships blank on purpose (understated
 * postage is charged back weeks later) and insurance is the owner's per-order choice inside
 * Pirate Ship. Nothing here spends.
 *
 * NO SERVER READ ON MOUNT. The server holds no list of batches; there is nothing to read until
 * the operator hands this stage a file. The batch itself lives in the hub store so a switch to
 * the Pull stage and back does not lose it — and its end is heard THERE, by a clock and a D73
 * boot listener that outlive this stage: a restart is observed by whichever request first sees
 * the new boot id, and that request is usually another screen's (see `OrdersHubStore.ts`). */

/* Not exported. Nothing outside this file has ever read it — `Orders.tsx` carries its own
 * `ORDER_LANE_LABEL` — and the export was enough on its own to stop React Refresh updating
 * this module in place, so every edit to the Ship stage reloaded the whole page. */
const LANE_LABEL: Record<ShippingLane, string> = {
  envelope: 'Envelope',
  parcel: 'Parcel',
  unjudged: 'Needs a Look',
}

const LANE_ICON: Record<ShippingLane, IconName> = {
  envelope: 'mail',
  parcel: 'package',
  unjudged: 'alert',
}

/* THE $50 THRESHOLD, MONO (D221): a plain string here would be a bare dollar figure in the
   wrong face, the money-face check's own job to catch. `<Money>` gives it two decimal places
   ("$50.00") where the rest of the screen's figures do the same, rather than inventing a
   whole-dollar-only formatter for one word. One element, reused: it is never on screen twice
   at once (the guide tiles below show before a file is read, the chip head after). */
const THRESHOLD = <Money value={50} />

const LANE_SAYS: Record<ShippingLane, ReactNode> = {
  envelope: <>Cards only and under {THRESHOLD}. A stamped envelope.</>,
  parcel: <>{THRESHOLD} or more, or something that is not a card. Tracked.</>,
  unjudged: 'The export could not say. Open each order and decide.',
}

/* The column head's helper line: short enough to stay whole beside the count at every width the
   three columns get. The long form above is for the guide tiles, where there is room for it. */
/* F5 verbiage cut: the $50 threshold each of these restated is kept in full, in the guide
   tile's own longer sentence (`LANE_SAYS`, above) — this column head is the short form and
   loses nothing the screen no longer says. */
const LANE_HEAD: Record<ShippingLane, ReactNode> = {
  envelope: 'Light',
  parcel: 'Heavy',
  unjudged: 'Manual',
}

/* The reason, in a sentence, and the three abstentions do not share one — each names a
   different next action. The judged three say what was READ rather than what was concluded,
   because the conclusion is the lane the row sits in. */
const REASON_SAYS: Record<ShippingReason, string> = {
  value_at_threshold: 'Worth $50 or more, so tracking is required.',
  non_card_signal: 'Heavier per item than cards run, so something in it is not a card.',
  cards_only: 'Cards only, and under $50.',
  no_weight_data: 'Unweighed',
  no_value_data: 'No value on the row, so the threshold cannot be asked.',
  sub_single_weight: 'Lighter per item than one card, so the weight model does not apply here.',
  outside_us: 'Ships outside the US, so a US envelope will not do.',
}

/** What the ledger says of a row that is not live work, and the file of a canceled one. */
type RowStatus = 'canceled' | 'shipped' | 'closed'

const STATUS_PILL: Record<RowStatus, { readonly tone: PillTone; readonly icon: IconName; readonly says: string }> = {
  canceled: { tone: 'warn', icon: 'x', says: 'Canceled' },
  shipped: { tone: 'warn', icon: 'truck', says: 'Already Shipped' },
  closed: { tone: 'default', icon: 'minus', says: 'Closed' },
}

/* TCGplayer's menu path to the export, however a sentence joins it. */
const MENU_PATH = /Orders(?:, then| →| ->) Export Shipping/

/** `text` with each of `parts` in a box of its own, so a line ends before a part and not inside it.
 *  A part wider than the line still wraps. A stop or a comma after a part stays with it. */
function keptWhole(text: string, parts: readonly (string | RegExp)[]): ReactNode {
  const either = parts.map((part) => (typeof part === 'string' ? part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : part.source))
  return text.split(new RegExp(`((?:${either.join('|')})[.,]?)`)).map((piece, at) =>
    at % 2 === 1 ? (
      <span key={at} className="shipping-whole">
        {piece}
      </span>
    ) : (
      piece
    ),
  )
}

/* Whether a fill put a pick location anywhere. `stamped` counts the file's parcels alone, and a row
   of any lane may carry one. */
const foundAny = (batch: ShippingBatch) =>
  (batch.stamps?.stamped ?? 0) > 0 || batch.rows.some((row) => row.stamp !== null)

const doNot = (orders: number) => `${orders} ${orders === 1 ? 'does' : 'do'} not`

/* An export the server no longer holds. The card names which end it met. */
const LOST_SAYS: Record<'expired' | 'gone', { readonly label: string; readonly why: string }> = {
  expired: { label: 'Export expired', why: 'This file’s time ran out.' },
  gone: { label: 'Export not held', why: 'Banchi no longer holds this file.' },
}

/* A refused download shows nothing, so away from the Mac the press is off and this stands under it. */
const MAC_ONLY_SAYS =
  'The file holds buyers’ addresses, so it downloads on the Mac only. Read this export again on the Mac to ' +
  'download it. Press Locations on the Mac as well, because pick locations filled here do not carry over.'

/** The two reasons that ARE a lane's own rule, restated: `LANE_HEAD` already says "cards only,
 *  under $50" and "$50 or more". A card whose reason is one of these carries no fact its lane
 *  header did not already give it (TXT-01). Every other reason is a card that reached its lane
 *  on different ground, or an abstention the header cannot explain by itself, and keeps its own
 *  sentence. */
const LANE_OWN_REASON: Partial<Record<ShippingReason, ShippingLane>> = {
  cards_only: 'envelope',
  value_at_threshold: 'parcel',
}

/** The reason sentence, or null where the lane header already said it. Always shown on the
 *  Needs-a-look lane: its header names no single ground, so each abstention still has to say
 *  which one it is. */
function reasonSentenceOf(row: ShippingRow): string | null {
  if (LANE_OWN_REASON[row.reason] === row.lane) return null
  return REASON_SAYS[row.reason]
}

/** The weight and item-count figures, with every ABSENT figure drawing nothing at all. A
 *  missing number is never rendered as `0`: the router abstains precisely because a figure is
 *  absent, and `0.0000 oz/item` under "no usable weight" would undo that in the one place the
 *  operator looks. `row.value` is drawn separately, through the kit's `Money` (D221/R2-money),
 *  because it is money and this array is plain strings.
 *
 *  THE WEIGHT DRAWS ONLY WHERE IT IS EVIDENCE (TXT-04). `cards_only` and `value_at_threshold`
 *  are the two reasons a lane's own rule already explains (see `LANE_OWN_REASON`); the ratio
 *  that put the row there is, on those two reasons, the plain per-card constant on nearly
 *  every row — the same figure repeated with nothing to say. `non_card_signal` and
 *  `sub_single_weight` are the two reasons the ratio itself is the finding, so the number
 *  stays, rounded to what a person reads rather than the module's four decimal places. */
function figuresOf(row: ShippingRow): string[] {
  const parts: string[] = []
  if (row.weight_per_item_oz !== null && (row.reason === 'non_card_signal' || row.reason === 'sub_single_weight')) {
    parts.push(`${Number(row.weight_per_item_oz).toFixed(2)} oz each`)
  }
  if (row.item_count !== null) parts.push(`${count(row.item_count, 'item')}`)
  if (row.shipping_method) parts.push(row.shipping_method)
  return parts
}

/** Certain or inferred, on judged rows only. An abstention is neither — it is the absence of
 *  a claim — so an unjudged row draws no word. */
function qualityOf(row: ShippingRow): 'Certain' | 'Inferred' | null {
  if (row.lane === 'unjudged') return null
  return row.certain ? 'Certain' : 'Inferred'
}

/** The full sentence behind the quality icon (TXT-03): the word first, then what it means, so
 *  the tooltip and the accessible name carry what the visible face no longer does. */
function qualityTitleOf(row: ShippingRow): string {
  return row.certain
    ? 'Certain — the export said so outright'
    : 'Inferred — read from the weight and value on the row'
}

/** The whole minutes left on the held export, counted again as they pass. `seconds` stands where
 *  no clock runs, which is the demo. */
function useMinutesLeft(heldUntil: number | null, seconds: number): number {
  const subscribe = useCallback((changed: () => void) => {
    const timer = window.setInterval(changed, 5000)
    return () => window.clearInterval(timer)
  }, [])
  return useSyncExternalStore(subscribe, () =>
    Math.max(1, Math.ceil((heldUntil === null ? seconds : (heldUntil - Date.now()) / 1000) / 60)),
  )
}

/** Whether the viewport is a phone, for the one thing that changes shape there: a freshly
 *  loaded batch's lanes start folded (UX-016/D61) rather than all three open,
 *  because the Needs-a-look lane — the one that needs a person — could sit 32,000 px down a
 *  37,000 px page. The same convention `ReviewQueue.tsx`, `Pricing.tsx`, `Orders.tsx` and
 *  `BoxBrowse.tsx` already use. */
function usePhone(): boolean {
  const [phone, setPhone] = useState(() => (typeof window === 'undefined' ? false : window.matchMedia(PHONE_WIDTH).matches))
  useEffect(() => {
    const media = window.matchMedia(PHONE_WIDTH)
    const onChange = () => setPhone(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])
  return phone
}

export function ShipStage({
  payload,
  onReread,
  trouble,
}: {
  readonly payload: OrdersPayload | null
  /** Read the ledger's orders again. */
  readonly onReread: () => void
  /** The failed order read, said in this stage's column. */
  readonly trouble: ReactNode
}) {
  const hub = useHub()
  const batch = hub.batch
  const lanes = hub.lanes
  const gone = hub.gone
  const lost = hub.lost
  const [failure, setFailure] = useState<Failure | null>(null)
  /* A replacement file the server refused. The held export stays, and this is said under the two
     cards until the export's own end changes what there is to say. */
  const [refused, setRefused] = useState<{ readonly failure: Failure; readonly lost: HubState['lost']; readonly name: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const phone = usePhone()
  const macOnlyId = useId()
  const minutesLeft = useMinutesLeft(hub.heldUntil, batch?.expires_in ?? 0)
  /* The toast of a fill speaks of the file as it was then. */
  const fillToast = useRef<number | null>(null)
  const dropFillToast = () => {
    if (fillToast.current !== null) dismissToast(fillToast.current)
  }

  const readFile = async (chosen: File) => {
    setBusy('read')
    setHub({ gone: null })
    setFailure(null)
    setRefused(null)
    dropFillToast()
    try {
      const answer = await readShippingExport(await readUpload(chosen))
      /* EVERY READ STARTS WITH EVERY LANE SHOWING ITS OWN CONTENT — except on a phone, where D61
         (amended: D61) folds all three shut so the operator sees three counts,
         not a 37,000 px scroll, before choosing which to open. A collapsed lane is about the
         file on screen; carrying it across a new file would hide orders the operator has never
         seen, so a fresh read still resets to the width's own default rather than to whatever
         was open before. */
      setHub({ batch: answer, lanes: phone ? new Set() : new Set(SHIP_LANES) })
    } catch (err) {
      const said = describeFailure(err)
      if (hubState().batch === null) setFailure(said)
      else setRefused({ failure: said, lost: hubState().lost, name: chosen.name })
    } finally {
      setBusy(null)
      /* Cleared so the SAME file can be picked again — a native file input fires no `change`
         when the chosen file is the one already in it. */
      if (pick.current !== null) pick.current.value = ''
    }
  }

  /* THE PUBLISHED DEMO HAS NOBODY TO HAND IT A FILE, so it hands itself one.
   *
   * This stage reads nothing on mount by design — the note at the top of this file says why,
   * and that is right at the desk, where the operator arrives holding an export. A viewer
   * clicking a shared link is not holding anything, and every other screen in the demo fills
   * itself, so this one would be the single blank stage of six for a reason that is about
   * hardware rather than about the product.
   *
   * The content is ignored in demo mode: `demoServer.ts` answers this POST with the batch
   * that was recorded from `fixtures/orders-shipping.csv` — anonymised at rest, every row
   * reading `Buyer001 Placeholder`. Runs once, and only when nothing has been read yet, so
   * a viewer who then drops their own file keeps it. */
  const demoLoaded = useRef(false)
  useEffect(() => {
    if (!IS_DEMO || demoLoaded.current || batch !== null) return
    demoLoaded.current = true
    void (async () => {
      try {
        /* The name is what the screen shows above the lanes, so it says where this came
           from rather than pretending a file was chosen. The content is ignored. */
        const frozen = { name: 'orders-shipping.csv (demo)', content: '' }
        /* Bound, then folded — the same shape `readFile` above uses, and what
           `make screen-freshness` looks for: a write whose answer goes back into the screen
           rather than one that leaves it guessing. */
        const answer = await readShippingExport(frozen)
        setHub({ batch: answer, lanes: phone ? new Set() : new Set(SHIP_LANES) })
      } catch {
        /* Left to the empty state, which is the honest thing to draw and already exists. */
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batch])

  const onPick = () => {
    const chosen = pick.current?.files?.[0]
    if (chosen === undefined) return
    void readFile(chosen)
  }

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setOver(false)
    if (busy !== null) return
    const chosen = event.dataTransfer.files[0]
    if (chosen === undefined) return
    void readFile(chosen)
  }

  const onForget = () => {
    void (async () => {
      if (batch === null) return
      setFailure(null)
      setRefused(null)
      /* The server has nothing left to forget, so the press clears the list and sends nothing. */
      if (lost !== null) {
        setHub({ batch: null, gone: null })
        return
      }
      setBusy('forget')
      try {
        await forgetShippingExport(batch.batch)
        setHub({ batch: null, gone: null })
        toast({ kind: 'status', icon: 'trash', title: 'Export forgotten', body: batch.name })
      } catch (err) {
        const said = describeFailure(err)
        if (said.code === 'no_such_batch') setHub({ batch: null, gone: 'Banchi was no longer holding this file.' })
        else setFailure(said)
      } finally {
        setBusy(null)
      }
    })()
  }

  /* THE PRESS THAT FILLS THE LABEL'S THREE CORNERS (T2b). Free, re-runnable and idempotent —
     the server re-asks the store every time and SETS the stamps rather than adding to them —
     so this needs no confirmation and no money gate, and pressing it twice is a no-op rather
     than a refusal.

     IT REPLACES THE BATCH WHOLESALE. The route answers the same object `readShippingExport`
     does, counts and rows together, so merging fields into the batch already held would be a
     second assembly of a payload the server has already assembled. */
  const onStamps = () => {
    void (async () => {
      if (batch === null) return
      setBusy('stamps')
      setFailure(null)
      setRefused(null)
      try {
        const filled = await fillShippingStamps(batch.batch)
        setHub({ batch: filled, gone: null })
        const counts = filled.stamps
        /* A fill that put no location on a parcel order is said by the card's warning alone. */
        if (counts === null ? !foundAny(filled) : counts.stamped === 0) {
          dropFillToast()
          return
        }
        /* One toast for the fill, so a second press takes the first one's place and the one id held is all there is. */
        fillToast.current = toastOnce({
          about: 'shipping-fill',
          kind: 'status',
          icon: 'check',
          title: 'Pick locations filled',
          /* THE UNSTAMPED COUNT IS SAID OUT LOUD RATHER THAN INFERRED FROM THE DIFFERENCE. An
             order gets all three corners or none, so "8 of 20" leaves the operator to work out
             both how many were missed and why — and the why is the part that matters, because
             an order over three copies is a different problem from an order the ledger has
             never seen. */
          body:
            counts === null
              ? batch.name
              : `${counts.stamped} of ${filled.parcel_count} parcel orders carry one; ${doNot(counts.unstamped)}.`,
        })
      } catch (err) {
        const said = describeFailure(err)
        if (said.code === 'no_such_batch') loseBatch('gone')
        else setFailure(said)
      } finally {
        setBusy(null)
      }
    })()
  }

  /* The link stays a link, and a plain press fetches the file instead: the browser cancels a
     download the server refuses and tells the page nothing, so a dropped export would keep a
     button that cannot work. A modified press is the browser's own, and the demo has no server. */
  const onDownload = (event: MouseEvent<HTMLAnchorElement>) => {
    if (IS_DEMO || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (batch === null || busy !== null) return
    setBusy('download')
    setFailure(null)
    setRefused(null)
    void (async () => {
      try {
        const file = await fetchShippingFile(batch.batch, batch.file.name)
        const url = URL.createObjectURL(file)
        const save = document.createElement('a')
        save.href = url
        save.download = batch.file.name
        save.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        noteSavedFile(batch.rows, await file.text())
        /* The server left out any order canceled by now, so the rows and counts read the ledger again. */
        onReread()
      } catch (err) {
        const said = describeFailure(err)
        if (said.code === 'no_such_batch') loseBatch('gone')
        else setFailure(said)
      } finally {
        setBusy(null)
      }
    })()
  }

  const toggleLane = (lane: ShippingLane) => {
    setHub((current) => {
      const next = new Set(current.lanes)
      if (next.has(lane)) next.delete(lane)
      else next.add(lane)
      return { lanes: next }
    })
  }

  /* THE LEDGER'S HALF, JOINED BY ORDER NUMBER AND VIEW-ONLY. The export says which envelope; the
     ledger says how many copies have been pulled for it. Neither side is written by this.
     The export names no marketplace, so a number two sources both spell has no one order: it maps to
     null and the row shows nothing from the ledger, as `Ledger.name_ship_tos_by_number` refuses it. */
  const ledger = useMemo(() => {
    const out = new Map<string, OrderRow | null>()
    for (const order of payload?.orders ?? []) {
      const folded = order.number.trim().toLowerCase()
      out.set(folded, out.has(folded) ? null : order)
    }
    return out
  }, [payload])

  /* `room` is the other label this place takes, so a change of label moves nothing. The icon swaps
     with its word, so the two center together in that room. */
  const picker = (label: string, icon: IconName, variant: 'primary' | 'default' = 'default', room?: string) => {
    const face = (word: string) => (
      <>
        <Icon name={icon} size={16} />
        {word}
      </>
    )
    return (
      <label className={`bn-btn shipping-pick${variant === 'primary' ? ' bn-btn-primary' : ''}`}>
        {room === undefined ? (
          face(label)
        ) : (
          <span className="shipping-swap shipping-swap-btn">
            <span data-ghost aria-hidden="true">
              {face(room)}
            </span>
            <span>{face(label)}</span>
          </span>
        )}
        <input
          aria-label={label}
          type="file"
          accept=".csv,text/csv"
          ref={pick}
          onChange={onPick}
          disabled={busy !== null}
          className="bn-sr"
        />
      </label>
    )
  }

  const refusal = refused !== null && refused.lost === lost ? refused : null
  /* Both files are named, so a refusal never reads as a fact about the export still held. With
     no answer from the server, the screen cannot say what was read or what is still held. A
     dropped connection may carry a status, and is still no answer. */
  const refusedSays = (() => {
    if (refusal === null) return null
    const { status, code, message } = refusal.failure
    if (status === 0 || code === 'unreachable') return `No answer came back for ${refusal.name}. ${message}`
    const stands = lost === null && batch !== null ? ` ${batch.name} is still loaded.` : ''
    return isServerFault(status)
      ? `The server could not take ${refusal.name}. ${message}${stands}`
      : `${refusal.name} did not load. ${message}${stands}`
  })()

  /* THE KIT'S NOTICE, NOT THIS SCREEN'S. Tone, title and the reason code in its own slot: a
     refusal here is drawn exactly as a refusal on Runs or Pricing is.
     NO ANSWER CONTROL BESIDE IT. Every refusal this route sends has the same remedy — read a
     different file — and the file control on this stage already is that control. */
  const notices = (
    <>
      {trouble}
      {gone === null ? null : <Notice tone="warn" className="shipping-note" title={gone} />}
      {failure === null ? null : (
        <Notice tone={failureTone(failure)} className="shipping-note" title={keptWhole(failure.message, [MENU_PATH])} code={failure.code} />
      )}
    </>
  )

  const refusalNotice =
    refusal === null || refusedSays === null ? null : (
      <Notice
        tone={failureTone(refusal.failure)}
        className="shipping-note"
        title={keptWhole(refusedSays, [refusal.name, ...(batch === null ? [] : [batch.name]), MENU_PATH])}
        code={refusal.failure.code}
      />
    )

  /* ------------------------------------------------------------------------- before a file */

  if (batch === null) {
    return (
      <div className="shipping-stage">
        {/* Inside the centred column, not above it: the hero is the only content on this branch
            and a banner left-aligned beside it read as belonging to another screen. */}
        <EmptyFrame className="shipping-empty">
          {notices}
          <label
            className={`shipping-drop${over ? ' shipping-drop-over' : ''}`}
            data-busy={busy === 'read' ? 'true' : undefined}
            onDragOver={(event) => {
              event.preventDefault()
              if (!over) setOver(true)
            }}
            onDragEnter={(event) => {
              event.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
          >
            <input
              type="file"
              accept=".csv,text/csv"
              ref={pick}
              onChange={onPick}
              disabled={busy !== null}
              aria-label="Read an export"
            />
            <span className="shipping-drop-art" aria-hidden="true">
              <Icon name="upload" size={24} />
            </span>
            <span className="shipping-drop-title">
              {busy === 'read' ? 'Reading the export…' : 'Drop the Export Shipping file here'}
            </span>
            <span className="shipping-drop-body">
              or <span className="shipping-drop-link">choose it</span>.
              {/* The path is written once: a refusal that names it takes this sentence's place. */}
              {failure !== null && MENU_PATH.test(failure.message) ? null : (
                <> It comes from TCGplayer&apos;s {keptWhole('Orders → Export Shipping.', [MENU_PATH])}</>
              )}
            </span>
            {busy === 'read' ? (
              <span className="bn-progress shipping-drop-progress" aria-hidden="true">
                <span />
              </span>
            ) : null}
          </label>
          <p className="shipping-empty-note">
            The file is held for a short time, then forgotten. Reading it saves only the name each order ships to,
            on the order. The street stays in the file you download.
          </p>
          <div className="shipping-lane-guide" aria-label="The three lanes">
            {SHIP_LANES.map((lane) => (
              <div key={lane} className={`shipping-guide shipping-guide-${lane}`}>
                <span className="shipping-guide-icon">
                  <Icon name={LANE_ICON[lane]} size={16} />
                </span>
                <span className="shipping-guide-label">{LANE_LABEL[lane]}</span>
                <span className="shipping-guide-says">{LANE_SAYS[lane]}</span>
              </div>
            ))}
          </div>
        </EmptyFrame>
      </div>
    )
  }

  /* ------------------------------------------------------------------- a file with no rows */

  if (batch.shipments === 0) {
    return (
      <div className="shipping-stage">
        {notices}
        <div className="bn-panel">
          <EmptyState
            icon={lost === null ? 'inbox' : 'alert'}
            title={lost === null ? 'Export has no orders' : LOST_SAYS[lost].label}
            body={
              lost === null ? (
                `${batch.name} was read and accepted. It is simply empty — read the file for a day that has orders.`
              ) : (
                <span className="shipping-note" role="status">
                  {LOST_SAYS[lost].why}
                </span>
              )
            }
            actions={
              <>
                {picker(lost === null ? 'Replace' : 'Read an Export', 'upload', 'primary')}
                {/* ICON-MAP.md "Shipping": stays WORDS, alone in an empty state. `danger-solid`
                    (not the quieter `danger` the loaded state used before its own button
                    became an IconButton): the kit's R2-icon-only-button rule only leaves a
                    vocabulary-verb label ("Forget…") unflagged on `primary` or `danger-solid`,
                    and this is the one other action offered here, beside primary. */}
                <Button variant="danger-solid" icon="trash" onClick={onForget} busy={busy === 'forget'} disabled={busy !== null}>
                  {lost === null ? 'Forget this export' : 'Close This Export'}
                </Button>
              </>
            }
          />
        </div>
        {/* Under the panel, so a refused replacement moves none of its presses. */}
        {refusalNotice}
      </div>
    )
  }

  /* ------------------------------------------------------------------------------ the lanes */

  const saved = batch.ship_to_saved ?? null
  const macOnly = batch.file.downloads_here === false
  const knownOf = (row: ShippingRow) => ledger.get(row.order.trim().toLowerCase()) ?? null
  const isOut = (row: ShippingRow) => {
    const known = knownOf(row)
    return row.canceled === true || (known !== null && isCanceled(known.status))
  }
  /* A cancel the ledger learned after the server's reply. The download leaves that parcel out, so
     the card's counts do too. */
  const late = batch.rows.filter((row) => row.lane === 'parcel' && row.canceled !== true && isOut(row))
  const going = batch.parcel_count - late.length
  /* The parcel lane lists every order, and the file leaves the canceled ones out. */
  const leftOut = batch.lane_counts.parcel - going
  const lateStamped = late.filter((row) => row.stamp !== null).length
  const stamps =
    batch.stamps === null
      ? null
      : { stamped: batch.stamps.stamped - lateStamped, unstamped: batch.stamps.unstamped - (late.length - lateStamped) }
  const lostSays =
    lost === null ? null : `${LOST_SAYS[lost].why}${going > 0 ? ' Read it again to download.' : ''}`

  /* CANCELED AFTER A DOWNLOAD. A file saved here still holds the parcel, and may already be in
     Pirate Ship, so a newer download does not end the warning. More than one saved file may hold
     the order, so the sentence names no single file. It speaks of a new download only where there
     is a press for it. */
  const inSavedFile = (row: ShippingRow) => row.lane === 'parcel' && hub.savedOrders.has(row.order) && isOut(row)
  const canceledSince = batch.rows.filter(inSavedFile).length
  /* A re-read can bring it with no press, so it stands out of the flow, in the place of lines the
     screen already draws, and moves nothing. */
  const sinceWarning =
    canceledSince === 0 ? null : (
      <div className="shipping-card-foot">
        <span className="shipping-file-meta shipping-note-warn" role="status">
          <Icon name="alert" size={13} />
          {`${count(canceledSince, 'canceled order')} ${canceledSince === 1 ? 'is in a file' : 'are in files'} you saved. Do not import any file saved before the cancel. If you did, remove ${canceledSince === 1 ? 'the order' : 'the orders'} in Pirate Ship.${lost === null && going > 0 ? ` A new download leaves ${canceledSince === 1 ? 'it' : 'them'} out.` : ''}`}
        </span>
      </div>
    )

  const meta = (
    <>
      <span>{count(batch.shipments, 'order')}</span>
      <span>{`kept ${minutesLeft} min`}</span>
      {saved === null || saved.named + saved.unchanged === 0 ? null : (
        <span>{saved.named > 0 ? `Ship To saved on ${count(saved.named, 'order')}` : 'Ship To already saved'}</span>
      )}
    </>
  )
  const fileRow = (
    <span className="shipping-file-row">
      <span className="shipping-file-name" title={batch.file.name}>
        {batch.file.name}
      </span>
      {/* The size is of the file as last rendered, which a later cancel makes wrong. */}
      {late.length > 0 ? null : <span className="shipping-file-size">{byteSize(batch.file.bytes)}</span>}
      {/* Every canceled order the file leaves out, so this and Download add up to the parcel lane.
          A narrow card holds its line from the first read. */}
      <span className="shipping-left-room">
        {leftOut > 0 ? (
          <span className="shipping-left-out">
            <Icon name="x" size={13} />
            {count(leftOut, 'canceled order')} left out
          </span>
        ) : null}
      </span>
    </span>
  )
  /* THE COUNT IS SAID ONCE, ON THE DOWNLOAD BUTTON BELOW (TXT-05): a second count
     here duplicated it in the same breath as the lede above and the tab beside it.
     This line keeps only what the button cannot say — the stamp state. Before a fill it has
     nothing to say, and its line is held so the presses stay put when it does. */
  const filledNone = stamps !== null && !foundAny(batch)
  /* The fill put no location on a parcel order, wherever else one was found. The server's count, so only a
     press can add the mark, which may wrap the line. */
  const noParcel = batch.stamps?.stamped === 0
  /* An order that needs more locations than a label holds gets none, and they were still found. */
  const overLimit = batch.over_limit ?? []
  const tooMany = batch.rows.filter((row) => row.lane === 'parcel' && !isOut(row) && overLimit.includes(row.order)).length
  const tooManySays = tooMany === 0 ? '' : ` ${tooMany} ${tooMany === 1 ? 'needs' : 'need'} more than 3 locations.`
  const stampNote =
    stamps === null ? null : (
      <>
        {noParcel ? <Icon name="alert" size={13} /> : null}
        {filledNone && overLimit.length === 0
          ? 'No pick locations found'
          : `${stamps.stamped} of ${going} carry a pick location, ${doNot(stamps.unstamped)}.${tooManySays}`}
      </>
    )
  const stampsLabel = stamps === null || filledNone ? 'Locations' : 'Refill'
  const downloadFace = (
    <>
      <span>Download</span>
      {/* The room is of every parcel order, so a canceled one does not narrow the press. */}
      <span className="shipping-download-tail">
        <span className="shipping-swap">
          <span data-ghost aria-hidden="true">
            {count(batch.lane_counts.parcel, 'order')}
          </span>
          <span className="shipping-download-count">{count(going, 'order')}</span>
        </span>
      </span>
    </>
  )

  return (
    <div className="shipping-stage">
      {notices}

      <div className="shipping-files">
        <section
          className={`bn-panel shipping-file-card${lost === null ? '' : ' shipping-file-card-gone'}`}
          aria-label="The export that was read"
        >
          <span className={`shipping-file-icon${lost === null ? '' : ' shipping-file-icon-warn'}`} aria-hidden="true">
            <Icon name={lost === null ? 'list' : 'alert'} size={18} />
          </span>
          <div className="shipping-file-text">
            <span className="bn-label">{lost === null ? 'Export loaded' : LOST_SAYS[lost].label}</span>
            <span className="shipping-file-title" title={batch.name}>
              {batch.name}
            </span>
            {lostSays === null ? (
              <span className="shipping-file-meta">{meta}</span>
            ) : (
              <span className="shipping-swap">
                <span className="shipping-file-meta" data-ghost aria-hidden="true">
                  {meta}
                </span>
                <span className="shipping-file-meta shipping-note" role="status">
                  {lostSays}
                </span>
              </span>
            )}
          </div>
          <div className="shipping-file-actions">
            {lost === null
              ? picker('Replace', 'upload', 'default', 'Read an Export')
              : picker('Read an Export', 'upload', 'primary', 'Replace')}
            {/* ICON-MAP.md "Shipping": Forget converts (UX-108's risk note applies to the
                empty-state Button below, not this one — this drops the read batch from
                memory only, and reading the file again brings it straight back). */}
            <IconButton
              icon="trash"
              label={lost === null ? 'Forget This File' : 'Clear This List'}
              tone="danger"
              onClick={onForget}
              busy={busy === 'forget'}
              disabled={busy !== null}
            />
          </div>
        </section>

        {going === 0 ? (
          <section className="bn-panel shipping-ship shipping-ship-none" aria-label="The Pirate Ship import">
            <span className="shipping-file-icon" aria-hidden="true">
              <Icon name="download" size={18} />
            </span>
            <div className="shipping-file-text">
              <span className="bn-label">Pirate Ship import</span>
              <span className="shipping-file-title">Nothing to download</span>
              <span className="shipping-file-meta">
                {leftOut <= 0
                  ? 'No orders in the parcel lane.'
                  : leftOut === 1
                    ? 'The only parcel order is canceled.'
                    : `All ${leftOut} parcel orders are canceled.`}
              </span>
            </div>
            {sinceWarning}
          </section>
        ) : (
          <section className="bn-panel shipping-ship" aria-label="The Pirate Ship import">
            <span
              className={`shipping-file-icon${lost === null ? ' shipping-file-icon-accent' : ''}`}
              aria-hidden="true"
            >
              <Icon name="download" size={18} />
            </span>
            <div className="shipping-file-text">
              <span className="bn-label">Pirate Ship import</span>
              {lost === null ? (
                fileRow
              ) : (
                <span className="shipping-swap">
                  <span data-ghost aria-hidden="true">
                    {fileRow}
                  </span>
                  <span className="shipping-file-title">Nothing to download</span>
                </span>
              )}
              <Slot
                as="p"
                role="status"
                className={`shipping-ship-note shipping-stamp-note${noParcel ? ' shipping-note-warn' : ''}`}
                show={lost === null}
                ghost={stampNote}
              >
                {stampNote}
              </Slot>
            </div>
            {/* A file the server let go keeps the room of its presses and holds none of them. */}
            <Slot
              className="shipping-file-actions"
              show={lost === null}
              ghost={
                <>
                  <span className="bn-btn">
                    <Icon name="pin" size={16} />
                    {stampsLabel}
                  </span>
                  <span className="bn-btn bn-btn-primary">
                    <Icon name="download" size={16} />
                    {downloadFace}
                  </span>
                  {macOnly ? <p className="shipping-ship-note shipping-off-why">{MAC_ONLY_SAYS}</p> : null}
                </>
              }
            >
              {/* BEFORE THE DOWNLOAD, BECAUSE IT CHANGES WHAT THE DOWNLOAD CONTAINS. The file is
                  re-rendered server-side on this press, so an operator who grabs the CSV first
                  gets blank corners — reading order is the only thing that says so here. */}
              <Button variant="default" icon="pin" onClick={onStamps} busy={busy === 'stamps'} disabled={busy !== null}>
                {stampsLabel}
              </Button>
              {macOnly ? (
                <>
                  <Button variant="primary" icon="download" aria-disabled="true" aria-describedby={macOnlyId}>
                    {downloadFace}
                  </Button>
                  <p className="shipping-ship-note shipping-off-why" id={macOnlyId}>
                    {MAC_ONLY_SAYS}
                  </p>
                </>
              ) : (
                <a
                  className="bn-btn bn-btn-primary shipping-file shipping-download"
                  href={shippingFileUrl(batch.batch, batch.file.name)}
                  download={batch.file.name}
                  onClick={onDownload}
                  /* `onDownload` drops a press while another action runs, so the link looks off too. */
                  aria-disabled={busy !== null ? 'true' : undefined}
                  data-busy={busy === 'download' ? 'true' : undefined}
                >
                  <Icon name="download" size={16} />
                  {downloadFace}
                </a>
              )}
            </Slot>
            {sinceWarning}
          </section>
        )}
      </div>

      {/* THE WORD, SAID ONCE (TXT-03), rather than on up to 292 cards. The icon on each row
          still carries it, in its tooltip and its accessible name. */}
      <p className="shipping-quality-legend" data-covered={canceledSince > 0 ? 'true' : undefined}>
        {/* "Ship To" is said once here and keyed to the bold name; each row keeps the words for a
            screen reader only (`ShipTo` with `bare`). Drawn only when a row carries a name. */}
        {!batch.rows.some((row) => row.ship_to != null) ? null : (
          <span className="shipping-legend-shipto">
            <b>Ship To</b> in Bold
          </span>
        )}
        {/* F5 verbiage cut (rows 118/119): "Certain"/"Inferred", not the reviewer's own
            "Exact"/"Estimated", to match the exact words `qualityOf` already gives each row's
            own icon as its accessible name a few lines below — a legend that named its icons
            differently from the icons themselves would be its own new defect. */}
        <span className="shipping-legend-quality">
          <Icon name="check" size={11} /> Certain{' '}
          <Icon name="circle" size={11} /> Inferred
        </span>
      </p>

      {/* Under both cards, so it moves no press on either, and under the legend's place, so the
          canceled-order warning never covers it. */}
      {refusalNotice}

      <div className="shipping-lanes" role="group" aria-label="The three lanes">
        {SHIP_LANES.map((lane) => {
          /* `filter` over the batch's own array preserves the export's order exactly. Nothing
             here sorts, and nothing here may. */
          const rows = batch.rows.filter((row) => row.lane === lane)
          const on = lanes.has(lane)
          return (
            <section key={lane} className={`shipping-lane-col shipping-lane-col-${lane}`} data-on={on ? 'true' : 'false'}>
              <button
                type="button"
                className={`shipping-chip shipping-chip-${lane}${on ? ' shipping-chip-on' : ''}`}
                aria-pressed={on}
                aria-controls={`shipping-lane-${lane}`}
                data-holds={batch.lane_counts[lane] > 0 ? 'true' : undefined}
                onClick={() => toggleLane(lane)}
              >
                <span className="shipping-chip-icon" aria-hidden="true">
                  <Icon name={LANE_ICON[lane]} size={16} />
                </span>
                <span className="shipping-chip-text">
                  <span className="shipping-chip-label">{LANE_LABEL[lane]}</span>
                  <span className="shipping-chip-says">{LANE_HEAD[lane]}</span>
                </span>
                <span className="shipping-chip-count">{batch.lane_counts[lane]}</span>
                <Icon name={on ? 'chevronUp' : 'chevronDown'} size={14} className="shipping-chip-chev" />
              </button>

              {/* THE ID IS ALWAYS HERE, so `aria-controls` above always resolves — only its
                  content is conditional. A FOLDED LANE DRAWS NO SENTENCE (fixed alongside
                  D61): the chip's own count already says how many, and on a
                  phone, where every lane opens folded, three lanes repeating "N orders folded
                  away" was the exact repeated-sentence shape TXT-01 exists to catch — restating
                  a figure the chip already shows, three times over. */}
              <div id={`shipping-lane-${lane}`}>
                {!on ? null : rows.length === 0 ? null : (
                  <ol className="shipping-list">
                    {rows.map((row, at) => {
                    const quality = qualityOf(row)
                    const figures = figuresOf(row)
                    const known = knownOf(row)
                    const sentence = reasonSentenceOf(row)
                    const pulled = known === null ? null : pulledOf(known)
                    const canceled = isOut(row)
                    const status: RowStatus | null = canceled
                      ? 'canceled'
                      : known === null
                        ? null
                        : hasGoneOut(known)
                          ? 'shipped'
                          : !known.open && pulled?.done === false
                            ? 'closed'
                            : null
                    const pill = status === null ? null : STATUS_PILL[status]
                    /* ONE NAME WHEN THE BUYER SHIPS TO THEMSELVES. The buyer is the ledger's, so a row
                       for an order Banchi has not read in has only the file's name. */
                    const boughtBy =
                      row.ship_to != null && known !== null && shipToOf({ buyer: known.buyer, ship_to: row.ship_to }) !== null
                        ? known.buyer
                        : null
                    return (
                      <li
                        key={row.order}
                        className={`shipping-row bn-stagger-item shipping-row-${row.lane}${canceled ? ' shipping-row-out' : ''}`}
                        style={{ '--i': at } as CSSProperties}
                      >
                        <div className="shipping-row-top">
                          <span className="shipping-order">
                            {known === null ? row.order : <OrderLink orderKey={known.key}>{row.order}</OrderLink>}
                          </span>
                          <span className="shipping-row-marks">
                            {pill === null ? null : (
                              <Pill size="sm" tone={pill.tone} icon={pill.icon}>
                                {pill.says}
                              </Pill>
                            )}
                            {/* No mark on a canceled row: a green check there reads as go. */}
                            {quality === null || canceled ? null : (
                              <span
                                className={`shipping-quality shipping-quality-${row.certain ? 'certain' : 'inferred'}`}
                                title={qualityTitleOf(row)}
                                aria-label={qualityTitleOf(row)}
                              >
                                <Icon name={row.certain ? 'check' : 'circle'} size={11} aria-hidden="true" />
                              </span>
                            )}
                          </span>
                        </div>
                        {row.ship_to == null ? null : <ShipTo bare name={row.ship_to} by={boughtBy} />}
                        {sentence === null ? null : <p className="shipping-says">{sentence}</p>}
                        {row.value === null && figures.length === 0 ? null : (
                          <div className="shipping-row-meta">
                            <span className="shipping-figures">
                              {/* D221/R2-money: a dollar figure is drawn only through the kit's
                                  `Money`, never a hand-rolled `$${...}` template. */}
                              {row.value === null ? null : (
                                <span className="shipping-figure">
                                  <Money value={Number(row.value)} />
                                </span>
                              )}
                              {figures.map((figure) => (
                                <span key={figure} className="shipping-figure">
                                  {figure}
                                </span>
                              ))}
                            </span>
                          </div>
                        )}
                        {!canceled && row.stamp === null && known === null ? null : (
                          <div className="shipping-row-foot">
                            {inSavedFile(row) ? (
                              <span className="shipping-left-out">
                                <Icon name="alert" size={13} />
                                In a file you saved
                              </span>
                            ) : canceled ? (
                              <span className="shipping-left-out">
                                <Icon name="x" size={13} />
                                {row.lane === 'parcel' ? 'Not in the file' : 'Do not pack'}
                              </span>
                            ) : row.stamp === null ? null : (
                              <span className="shipping-stamp">
                                <Icon name="pin" size={13} />
                                {row.stamp}
                              </span>
                            )}
                            {pulled === null ? null : (
                              <span
                                className={`shipping-pull${status !== null ? ' shipping-pull-still' : pulled.done ? ' shipping-pull-done' : ''}`}
                              >
                                <Icon name={pulled.done ? 'check' : 'hand'} size={12} />
                                {pulled.done ? 'every copy pulled' : `${pulled.pulled} of ${pulled.wanted} pulled`}
                              </span>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                  </ol>
                )}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

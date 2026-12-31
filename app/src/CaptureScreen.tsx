import { count, nounFor } from './kit/dataRules'
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'

import { PositionLabel } from './PositionLabel'
import { usePoll } from './usePoll'
import type {
  BoxRecord,
  CardAim,
  CardSummary,
  CaptureSitting,
  DividerMove,
  FinishClaim,
  GameEntry,
  GameRegistry,
  MatchSweep,
  RemoveResult,
  SectionDetail,
  InventoryCard,
} from './types'
import {
  getTcgSets,
  ServerError,
  capture,
  createBox,
  describeFailure,
  getBoxes,
  getCaptureSitting,
  getGames,
  getMatchSweep,
  getStatus,
  needsSignIn,
  newCaptureId,
  noAnswerToast,
  setMatchSweep,
  unconfirmedWrite,
  openSection,
  photoUrl,
  type PhotoRef,
  type PhotoWidth,
  removeCardInPlace,
  undoCapture,
  undoMove,
  moveInTheWay,
  gotNoAnswer,
  unconfirmedLine,
  unconfirmedSaid,
  closeSection,
  updateCard,
  cardAim,
  getInventoryBox,
  PHOTO_ALREADY_STORED,
} from './server'
import { Dialog as Overlay } from './kit/overlay'
import { SignInNotice, SignInPress, signInTitle, useSavedSince, useSignIn } from './SignIn'
import { resolveSetHint } from './setHint'
import { isEditableTarget } from './keys'
import type { HintVerdict, SetOption } from './setHint'
import { manualTrigger } from './trigger'
import { motionTrigger } from './motion'
import type { MotionControls, MotionDiagnostics, MotionPhase } from './motion'
import { MotionTrace } from './trace'
import { DEFAULT_PARAMS } from './motion'
import { useCamera, CameraRefusal, ENCODE_FAILED_MESSAGE, EncodeRefusal, PIPELINE_LONG_EDGE, ROTATIONS } from './useCamera'
import { reloadAfterAsking, useHoldUnsavedWork } from './useLeaveWarning'
import {
  forgetCaptureSetup,
  forgetSectionPick,
  rememberCaptureSetup,
  rememberSectionPick,
  storedBoxRecency,
  storedCaptureSetup,
  storedSectionPicks,
  touchBox,
} from './deviceMemory'
import type { CaptureSetup, SectionPick } from './deviceMemory'
import { boxTitle } from './kit/data'
import { useLeaveWarning } from './useLeaveWarning'
import { captureBoxLabel } from './runScope'
// The one thing this screen takes from the library drawing: how long a pause has to be
// before it is a different sitting. Imported rather than restated — see `sitting` below.
import { GAP_MINUTES } from './storeHistory'
import { useChangedElsewhere, WriteOut } from './changedElsewhere'
import { Button, ConfirmSheet, Icon, IconButton, Kbd, Notice, Page, Pill, Slot, Stat, useScreenKeys } from './kit'
import { DEALING_RAIL_TILES, SAID_NO_PHOTO, dealerSupported, useDealer, type Dealer } from './dealer'
import { matchQuery } from './kit/match'
import { toast } from './kit/toast'
import { placePartsOf } from './position'
import type { IconName, PillTone } from './kit'
import './CaptureScreen.css'

// The trigger seam (spec section 6). Gate B fired on this key and button; the motion
// machine (Gate C, src/motion.ts) sits in the same slot behind the mode toggle below.
//
// 'c' rather than Space or Enter, which are the obvious rig keys and lost for a specific
// reason: both activate whatever button currently has focus. Click Undo with the mouse and
// Space would then mean undo AND capture on every press — a double-fire that writes a
// position for a card nobody photographed. A letter key activates nothing.
const CAPTURE_KEY = 'c'
const UNDO_KEY = 'u'

const SECTION_KEY = 's'

/** How long the settle ring takes to fill: the machine's own still window, in frames, at
 *  the 30 fps `motion.ts` derives its frame counts against. Written inline on the ring so
 *  it depicts the wait it stands for rather than a constant that finishes early or late. */
const SETTLE_MS = Math.round((DEFAULT_PARAMS.stillWindow * 1000) / 30)

// What the chips say. The key compared against `event.key` is lower case; the chip is not.
const CAPTURE_KEY_LABEL = 'C'
const UNDO_KEY_LABEL = 'U'
const SECTION_KEY_LABEL = 'S'
/** THE NEW-SECTION ASK (D010, Capture asks about a new section after a pause): more than this many
 *  cards in the section the next card goes to, then this long with no capture, and Capture asks.
 *  "Not Now" hides the ask until the section holds this many more. */
const SECTION_ASK_CARDS = 10
const SECTION_ASK_PAUSE_MS = 10_000

/** THE SECTION PICK'S OWN KEYS — sub-box capture (docs/specs/subbox-capture.md §5). Brackets
 *  are not letters, so they need no place in `RESERVED_KEYS`/`OPTION_KEYS`: they never
 *  collide with an option keycap or a field letter, exactly the way the plan argued. `[`
 *  steps the pick toward the back (a lower section number) and `]` steps it toward the front
 *  (a higher one, toward the last). */
const SECTION_BACK_KEY = '['
const SECTION_FRONT_KEY = ']'
/** Two caps, drawn side by side by `KeyCaps` — never one cap holding the joined string `"[ ]"`,
 *  which wraps inside a one-letter cap's fixed width and reads as a stray bracket. */
const SECTION_STEP_KEYS: readonly [string, string] = [SECTION_BACK_KEY, SECTION_FRONT_KEY]
/** Why a stored pick was dropped. Each must fit the Section row's second line whole. */
const STALE_PICK_NOTE: Record<'gone', string> = {
  gone: 'Your pick is gone.',
}
/** A pick pressed while the box row lags moves nothing. It stands until the next pick or capture, so a read that
 *  lands after the press does not take the word away. */
const UNREAD_PICK_NOTE = 'Not changed'
/** What a press that moves a card says while a photo is held and can be sent again. */
const RETRY_FIRST = 'Retry saving first.'
/** The same press under a section stop, where `Retry saving` is off until a section is chosen. */
const CHOOSE_FIRST = 'Choose a section first.'
/** The end of a line that counts cards. The press takes the whole line away, so it is its last step. */
const THEN_SET_ASIDE = ', then press Set aside.'
/** A frame that failed with no words of its own. Its steps begin with Resume, which a stop over a photo that cannot be
 *  sent does not offer, so that stop leaves this sentence out. */
const CAMERA_GAVE_NOTHING = 'The camera gave no photo. Resume captures and capture again. If it repeats, reload the page.'
/** The same over a held photo that can be sent: it is saved at once, no capture runs before that, and a reload would
 *  drop it. */
const CAMERA_GAVE_NOTHING_HELD = 'The camera gave no photo. Press Retry saving, resume captures, then capture again.'

/** The stand line's sentence, and the room its shorter words stand in. */
const SAID_CLEAR_STAND = 'Clear the stand, then press Re-baseline.'

// Finish strings are rendered VERBATIM rather than as friendly labels: D3 rung 1 treats the
// claim as trusted, and the string on screen is the string written into the sidecar and
// quoted back by a review reason. Friendly labels would create a second vocabulary nothing
// audits — docs/DESIGN.md's own argument for showing reason codes as well as names.
//
// The list itself used to live here as `FINISHES`, Pokemon's three. It is per-game data now
// and comes from `GET /games`; see `finishChips` below.

const NO_CLAIM_LABEL = 'None'

/** UX-076 (owner, 2026-09-24): "do we have that data? if so name the reason." We do —
 *  `halt.code` already carries the server's own refusal code, and the screen used to print
 *  it raw, behind the disclosure, and say nothing else about it. This is the roster of every
 *  code `POST /capture`'s own call chain can answer with, collected from
 *  `server/capture_server.py` (`_require_box`, `_require_image`, `_optional_game`,
 *  `_optional_rarity_claim`/`_check_variant_members`, `allocate_capture`) and the dispatcher
 *  that turns a store exception into one of these (`_dispatch`'s own `except` chain).
 *
 *  ONE ENTRY EACH, HEADLINE FIRST, NEVER THE CODE ITSELF (D196) — `capture-halt-code` still
 *  prints the raw code behind "What the server said", which is the one place D196 exempts.
 *  `resume` is what pressing Resume actually gets the operator: most codes clear on their
 *  own (the box reopened, the lock let go), so the sentence says what to check rather than
 *  promising a fix this button cannot make.
 *
 *  `stuck` is for a held photo. Retry saving sends the frame and the claims taken at the press, so a
 *  refusal of either comes back every time. It then names the way out: a reload, which drops the
 *  photo. `null` where the same send can succeed later.
 *
 *  MOST OF THESE ARE DEFENSIVE, NOT LIKELY. `CaptureScreen.tsx` already refuses to fire on an
 *  unpicked box, an unverified game or a game the operator did not choose from the loaded
 *  registry, so `box_required`, `game_invalid` and `game_unverified` mean this device's own
 *  copy of the registry or the setup has gone stale since the page loaded — the same class of
 *  problem `store_busy` is, just caught one layer later. (A box has no seal since
 *  `D299`, so no capture is refused as `box_closed`.) `image_*` would
 *  mean the frame the camera handed the screen was not a usable photograph. */
/** The way out of a photo that cannot be sent: what to check first, how to get a fresh page, what to set again. */
type WayOut = { check?: string; open?: string; fix?: string }

const HALT_CODE_INFO: Record<string, { headline: string; resume: string; stuck: WayOut | null; names?: true }> = {
  /* `names`: the server's sentence says which card has the photograph, so it is shown. */
  [PHOTO_ALREADY_STORED]: {
    headline: 'Captures stopped — that photo is already stored.',
    resume:
      'The camera may have stopped and sent the same picture again. Check that its picture is live, ' +
      'then resume and capture the card again.',
    stuck: null,
    names: true,
  },
  server_busy: {
    headline: 'Captures stopped — the server is answering too many requests right now.',
    resume: 'Nothing was read or written. Wait a moment, then resume.',
    stuck: null,
  },
  origin_not_allowed: {
    headline: 'Captures stopped — this page is not the one the server trusts to write.',
    resume: 'Reload the page from the address the server expects, then resume.',
    stuck: { open: 'Open the page at the address the server expects' },
  },
  store_busy: {
    headline: 'Captures stopped — the store is busy.',
    resume: 'An identify or a send is using it. Wait for it to finish, then resume.',
    stuck: null,
  },
  store_unavailable: {
    headline: 'Captures stopped — the store could not be reached.',
    resume: 'Check that the app is still running on the Mac, then resume.',
    stuck: null,
  },
  inventory_conflict: {
    headline: 'Captures stopped — the store disagreed with what this screen expected.',
    resume: 'Reload the page before you resume, so this screen reads the store fresh.',
    stuck: {},
  },
  game_invalid: {
    headline: 'Captures stopped — this device is capturing as a game the server does not know.',
    resume: 'Reload the page to pick up the current game list, then choose Game again.',
    stuck: { fix: 'choose Game again and ' },
  },
  game_unverified: {
    headline: 'Captures stopped — this game has no export to check its cards against.',
    resume: 'Choose a different game, or leave this one for a note-only capture, then resume.',
    stuck: { fix: 'choose a different game and ' },
  },
  rarity_claim_invalid: {
    headline: 'Captures stopped — the Rarity claim no longer matches this game.',
    resume: 'Reopen Rarity and re-pick your claim, then resume.',
    stuck: { fix: 're-pick your Rarity claim and ' },
  },
  variant_invalid: {
    headline: 'Captures stopped — the Finish claim no longer matches this game.',
    resume: 'Reopen Finish and re-pick your claim, then resume.',
    stuck: { fix: 're-pick your Finish claim and ' },
  },
  box_required: {
    headline: 'Captures stopped — no box reached the server.',
    resume: 'Reopen the Box field and pick one again, then resume.',
    stuck: { fix: 'pick the box again and ' },
  },
  box_invalid: {
    headline: 'Captures stopped — the box number did not reach the server whole.',
    resume: 'Reopen the Box field and pick one again, then resume.',
    stuck: { fix: 'pick the box again and ' },
  },
  image_required: {
    headline: 'Captures stopped — no photograph reached the server.',
    resume: 'Check the camera feed is live, then resume.',
    stuck: {},
  },
  image_invalid: {
    headline: 'Captures stopped — the photograph did not reach the server intact.',
    resume: 'Check the camera feed is live, then resume.',
    stuck: {},
  },
  image_too_large: {
    headline: 'Captures stopped — the photograph was too large to send.',
    resume: 'Check the camera resolution, then resume.',
    stuck: { check: 'Check the camera resolution. ' },
  },
  image_not_jpeg: {
    headline: 'Captures stopped — the camera sent a frame the server will not store.',
    resume: 'Check the camera feed is live, then resume.',
    stuck: { check: 'Check the camera feed. ' },
  },
  server_error: {
    headline: 'Captures stopped — the server hit a problem.',
    resume: 'Wait a moment, then resume. If it repeats, restart the app on the Mac.',
    stuck: null,
  },
  disk_full: {
    headline: 'Captures stopped — the disk on the Mac is full.',
    resume: 'Free some space, then press Retry saving.',
    stuck: null,
  },
}

const haltCodeInfoOf = (code: string | null | undefined) =>
  code === null || code === undefined ? undefined : HALT_CODE_INFO[code]

/** What to say of a held photo that cannot be sent. A reload drops every held photo, so it counts them. */
function wayOut(way: WayOut, held: number): string {
  const one = held === 1
  return (
    `${one ? 'This photo' : 'These photos'} cannot be sent. ${way.check ?? ''}${way.open ?? 'Reload the page'}. ` +
    `That drops ${one ? 'the photo' : held === 2 ? 'both photos' : `all ${held} photos`}. Then ${way.fix ?? ''}capture the same ` +
    `${one ? 'card' : `${held} cards`} again${one ? '' : ', in the order they were taken'}.`
  )
}

/** 409 `section_gone` or 400 `layout_token_required` (subbox-capture.md 1.2): the aimed section is not
 *  there any more. NOTHING WAS WRITTEN. */
const isSectionRefusal = (err: unknown): err is ServerError =>
  err instanceof ServerError && (err.code === 'section_gone' || err.code === 'layout_token_required')

/** A finish member drawn as a word. The KEY — `reverse_holo` — is what the claim stores,
 *  sends and compares (D3); only the eye gets the label. An unknown member falls back to
 *  the key with its underscores opened, so no game's vocabulary ever prints as a raw enum. */
const FINISH_LABEL: Record<string, string> = {
  normal: 'Normal',
  holo: 'Holo',
  reverse_holo: 'Reverse holo',
  foil: 'Foil',
}
function finishLabel(member: string): string {
  const known = FINISH_LABEL[member]
  if (known !== undefined) return known
  const opened = member.replace(/_/g, ' ')
  return opened.charAt(0).toUpperCase() + opened.slice(1)
}

const PROMPT_UNWRITTEN = 'unwritten'

/** One capture made in this session: what the server recorded, and what we sent with it. */
type Shot = {
  card: CardSummary
  /** THE CARD NUMBER OF A SHOT WHOSE LABEL WAS RETIRED by a remove ahead of it (D67): the old
   *  label's card minus one per slide, so the tile still names its card. Absent until a slide. */
  cardNo?: number | null
  /** A write may have moved this card and no read of the sitting has said where it is, so it draws no number.
   *  A read clears it. */
  unread?: boolean
  // The client's own copy of what accompanied this photo, NOT a server echo — the capture
  // response carries neither. Shown under the photo because the bar above shows what the
  // *next* card will get, and a stack toggled wrong is D3's expensive failure: it is
  // discovered here or not until the review queue.
  setHint: string | null
  // EMPTY when nothing was claimed, which is what was sent: no `variant` key at all. Shown
  // as such rather than as 'normal', because the whole point of the state is that the two
  // are different things. A SET since D3 rung 1's amendment of 2026-08-23, so this is what
  // the stack was said to hold rather than what one card was said to be.
  finish: FinishClaim
  // NOT NULLABLE, unlike the two above, and that is D21 rather than an oversight: a game is
  // always claimed, so there is always one to record here. Kept per shot for the same
  // reason as the other two — the sidebar shows what the NEXT card gets, and the game is
  // the one claim that decides whether this card will ever be identified at all.
  game: GameEntry

  /* WHEN THIS BROWSER TOOK IT — `Date.now()` at the moment the capture response landed, and
   * the only field here the server has no opinion about. `CardSummary` carries no
   * `captured_at`, so there is nothing to echo; the store stamps its own in
   * `store/master.py:record_capture` and this is deliberately not a second copy of that. It
   * answers one question and it is a question about THIS HAND: which of these shots belong
   * to the stretch of work still going on. See `sitting` below. */
  at: number
}

/** The sitting's rows a capture can still undo. */
const undoable = (sitting: CaptureSitting) =>
  sitting.cards.filter((card) => card.state === 'captured' || card.state === 'identified')

/** A shot rebuilt from the store's own row (UN-2). The sitting read sends every row with `created: false`, the
 *  mark of a replayed capture. A restored row is not one. */
function shotOf(card: CaptureSitting['cards'][number], registry: GameRegistry): Shot {
  return {
    card: { ...card, created: true },
    setHint: card.set_hint,
    finish: (Array.isArray(card.metadata_finish)
      ? card.metadata_finish
      : card.metadata_finish === null
        ? []
        : [card.metadata_finish]) as unknown as FinishClaim,
    /* A GAME REMOVED FROM THE REGISTRY SINCE THIS CARD WAS SHOT IS THE ONE CASE
     * THIS FALLS BACK ON: `registry.games[0]` rather than a crash, because the
     * card and its own undo belong on the strip even where its exact game entry
     * no longer resolves. */
    game: registry.games.find((entry) => entry.key === card.game) ?? registry.games[0]!,
    at: card.captured_at === null ? Date.now() : Date.parse(card.captured_at),
  }
}

/** Whether the store's row still says what a shot draws: its slot, its section and its place words. A card whose
 *  place this window moved has no label until a read, so its label and number are not compared. The sitting read
 *  sends no divider key, so `section_div` is compared only where both sides name one. */
function standsAs(held: CardSummary, card: CardSummary): boolean {
  if (card.key !== held.key || card.section !== held.section) return false
  if (card.section_div !== undefined && held.section_div !== undefined && card.section_div !== held.section_div) return false
  return held.label === '' || (card.label === held.label && card.card === held.card)
}

/** A shot whose place words a write made stale: the label goes until a read brings the store's, and `cardNo`
 *  keeps the card's number, moved by `by`. This screen composes no label of its own (D67). */
function retireLabel(shot: Shot, card: CardSummary, by: 0 | -1): Shot {
  const number = shot.cardNo ?? placePartsOf(shot.card.label)?.card ?? null
  return { ...shot, cardNo: number === null ? null : number + by, card: { ...card, label: '' } }
}

/** What stands where a place would, for a shot that is `unread`. */
const PLACE_UNREAD = 'Place not read'

/** A shot that may have moved to a place nobody can work out here: its label and its number both go. */
function unreadPlace(shot: Shot): Shot {
  return { ...shot, unread: true, cardNo: null, card: { ...shot.card, label: '' } }
}

/** A divider put in or taken out mid-box moves each later section by one and changes no card's number. The strip
 *  takes the new section numbers at the write, so a failed read leaves no old one to draw or to compare. */
function sectionsMoved(shots: Shot[], box: number, first: number, by: 1 | -1): Shot[] {
  return shots.map((shot) => {
    const { section } = shot.card
    if (shot.card.box !== box || section === null || section < first) return shot
    return retireLabel(shot, { ...shot.card, section: section + by }, 0)
  })
}

/** A message the app shows verbatim. `code` is the server's own error code, or null when
 *  the failure never reached the server. */
type Note = { text: string; code: string | null }

/** A stopped run. `where` decides what to do next, which is the only thing the app adds to
 *  the server's own message — spec section 4 forbids paraphrasing that message.
 *
 *  `where: 'section'` IS THE OPUS REVIEW'S SECOND FINDING, 2026-09-26: a `section_gone`/
 *  `layout_token_required` refusal (subbox-capture.md 1.2) means NOTHING WAS WRITTEN, unlike
 *  every other halt code's genuine uncertainty (D172's own replay guard is what makes those
 *  ones "check whether it was recorded" rather than a certainty either way) — so its copy
 *  never uses that sentence, and its own two named actions (`keepDiv`/"the last section")
 *  are the ONLY way past it. There is deliberately no generic "Resume" for this branch: a
 *  bare resume with no chosen destination would be exactly the silent-fallback the review
 *  refused. `box`/`bid` pin WHICH box this halt is about, read again at press time against
 *  the live `box`/`boxBid` state (finding 6) — a box switch while this halt is up must not
 *  let its answer apply to whatever box is on screen when the operator finally answers. */
type Halt =
  /* `lost`: the camera's track ended or muted in motion mode. `unencoded`: a frame came and could not be
   * made into a photo. */
  | (Note & { where: 'camera' | 'server'; lost?: boolean; unencoded?: boolean })
  | {
      where: 'section'
      text: string
      code: string | null
      box: number
      bid: number | null
      /** The picked section's number and name as the stop rose: the words while `keepDiv` names no section. */
      ordinal: number | null
      name: string | null
      /** The divider key of the picked section, once the box is known to hold it. "Keep" follows this key and
       *  says the number the section has at this render. */
      keepDiv: string | null
      /** The box's sections in the read that found `keepDiv`: a later read without that key is judged against them. */
      keepSpans?: readonly SectionDetail[]
      /** The box was read after the refusal, and the picked divider was taken out. */
      gone?: boolean
      /** The pick's own clock ran out (D300). Nothing was refused, so the copy names the expiry. */
      expired?: boolean
      /** Motion mode, and the server refused this card: it is photographed again after the answer if it
       *  is still the card at the lens. */
      retake?: boolean
      /** The lens mark at the refused card's press. A different mark now means another card may be there. */
      lens?: string
      /** The refused card's place among the presses: one pressed past an owed S goes after that S. */
      press?: number
      /** The box is being read again, to see whether "Keep section N" can be offered. */
      reading?: boolean
    }

/** What the next undo would delete. `label` is null for a card captured before this session
 *  loaded: `pipeline/join.py:Position.label` renders that string and the app never composes
 *  a second one, so with no capture response in hand there is nothing to show but the store
 *  key the server addressed it by — drawn with its sigil, never as a bare `#` (D92). */
/*  `cid` RIDES ALONG FOR THE SAME REASON `label` DOES, and is null in the same case (D172):
 *  a target built from a shot carries the capture response's own name for the photograph, and
 *  the one built from the server's high-water mark carries nothing, because there is no
 *  response behind it to carry anything. `photoSrc` addresses the first by name and falls
 *  back to the slot — with its nonce — for the second. */
/* `captureId` RIDES ALONG BESIDE `label` AND `cid` as the photograph's own version, which the strip
 * draws it by. The writes aim with `cid` (`cardAim`): a shift the operator has not seen yet refuses
 * `card_changed` rather than remove whatever now sits at that index. */
type UndoTarget = {
  box: number
  index: number
  label: string | null
  cid: string | null
  captureId: string | null
  /** THE SECTION THIS CARD LANDED IN, carried so `undoBack` and `doRemoveOne` can decrement
   *  `patchSectionCount` the same way the capture handler increments it (D260's own count).
   *  Null for a pooled card and for the blind arm (no capture response to read one from) — an
   *  undo or a remove that finds no section here patches nothing, and the next `GET /boxes`
   *  is what settles it, same as always. */
  sectionDiv: string | null
  /** The box's stored name, for a tile or a note when there is no rendered label (D259). */
  boxName: string | null
  /** A slid card's own number (see `Shot.cardNo`); null everywhere else. */
  cardNo: number | null
  /** See `Shot.unread`: the tile says that the place is not read. */
  unread: boolean
}

/** What to call a position on screen — the server's own rendered label, or the record's own
 *  store key when there is no capture response holding one.
 *
 *  THE FALLBACK IS A KEY AND IT NOW SAYS SO (D92, swept 2026-09-04). It read `box 3, index 7`,
 *  which names `Place.index` — the `/inventory/<box>/<index>` path, the `<index>.jpg` the
 *  photograph is named after — in prose, on a screen whose every other number is D58's count.
 *  The two spaces disagree the moment a card is removed from a box, and this string is the
 *  accessible name of a control that removes cards. `B3 #7` is `storeKey.ts`'s own spelling of
 *  a key, so what the row draws and what a screen reader is told are one idea said twice.
 *
 *  It still cannot be mistaken for the rendered label: `Box 3 · Section 1 · Card 7` is a string
 *  only `pipeline/join.py` writes, and a client-side imitation of it would be a second copy of
 *  D10's divider size that nothing keeps in step. `PositionLabel` — which this feeds through
 *  `undoNote.position` — draws a bare key whole, because it peels one off a label only when
 *  there are position parts in front of it. */
function positionText(target: UndoTarget): string {
  if (target.label !== null) return target.label
  const name = boxTitle(target.boxName, target.box)
  if (target.unread) return `${name}, ${PLACE_UNREAD.toLowerCase()}`
  return target.cardNo === null ? name : `${name}, Card ${target.cardNo}`
}

const BOX_DIGITS = /^[0-9]+$/

/** One row of the Box field: what the registry calls it and how full it is. It carries no next
 *  number: a card counts within its section (D260), and the store's `next_index` is no card number.
 *  A box has no seal (`D299`), so every box here takes cards. */
type BoxOption = {
  box: number
  /** WHICH DRAWER THIS ROW IS, as opposed to which number it wears (D145). Carried so a pick
   *  can record it and never so a row can draw it. `null` where `GET /boxes` sent none, and
   *  `null` for a box this screen knows about only because `/status` named it — that route
   *  carries a next index and nothing else. */
  bid: number | null
  name: string | null
  /** Cards the box HOLDS — `BoxRecord.on_hand`, or its arithmetic where the server sent the
   *  parts and not the total. The hand order's second term (D142). `null`
   *  for a box this screen only knows about because `/status` named it: `GET /boxes` is what
   *  carries the count, and a box the registry did not return has none to read. Null sorts
   *  after every counted box rather than as zero, which is `BoxBrowse`'s rule for the same
   *  figure — an uncountable box is not known to be empty. */
  onHand: number | null
}

/** THE HAND'S ORDER OVER TWO BOXES, given what this browser remembers reaching for.
 *
 *  THREE TERMS, AND THE THIRD IS THE ONE BEING DEMOTED. Recency wins; where neither box has
 *  been reached for — or both were, in the same millisecond, which `Date.prototype.toISOString`
 *  makes possible and nothing else does — the fuller box leads; and the number decides what is
 *  left. `BoxBrowse.tsx`'s rail comparator is this, plus a search term this field has no
 *  equivalent of (its own exact match is hoisted separately, by `boxRows`).
 *
 *  A NEVER-TOUCHED BOX SORTS AFTER EVERY TOUCHED ONE because `''` is below every ISO stamp,
 *  and an UNCOUNTED one after every counted one because `-1` is below every count. Both are
 *  the same choice: the rank is what this browser KNOWS, and a box it knows nothing about does
 *  not get to lead on an absence.
 *
 *  A PLAIN FUNCTION RATHER THAN A HOOK, so the box field and anything that later wants this
 *  order can share one comparator without either owning it, and so it is readable straight
 *  through — a sort this screen's whole list depends on should not be spread across a closure
 *  and three dependency arrays. */
function handOrder(
  recency: ReadonlyMap<number, string>,
): (left: BoxOption, right: BoxOption) => number {
  return (left, right) => {
    const ra = recency.get(left.box) ?? ''
    const rb = recency.get(right.box) ?? ''
    if (ra !== rb) return ra > rb ? -1 : 1
    const ha = left.onHand ?? -1
    const hb = right.onHand ?? -1
    if (ha !== hb) return hb - ha
    return left.box - right.box
  }
}

/** Why the set suggestions are missing, in the operator's terms (D65).
 *
 *  SENTENCES, NOT FILE PATHS. The session lives in `.env`, and that is a fact for the person
 *  setting the rig up rather than the one at the lens. Each case is stated plainly and no
 *  more — the field still works — and the code is kept on the end of anything unnamed
 *  because `docs/DESIGN.md` shows reason codes beside names, so what you saw stays greppable.
 *  **THAT RULE IS OLDER THAN THIS COMMENT AND IT SURVIVED A SESSION WRITING OVER IT**: the
 *  build that widened this map first wrote `set BANCHI_TCG_USER_AGENT in .env` into two of
 *  these clauses, which is the remedy for the person at the keyboard and noise to the person
 *  holding a card over a stand. It says what is wrong; where the knob is lives one layer down.
 *
 *  EVERY CODE `server/tcg_export.py:filters` CAN RAISE IS NAMED HERE, and until 2026-09-06
 *  two of the nine were. The other seven fell to the unknown-code tail — which is a designed
 *  fallback and not a defect, but it is the FLOOR, and seven of nine landing on the floor
 *  means the map had stopped being the answer. `make docs-audit`'s `hint reasons` row
 *  reconciles this map against the codes that route can send, in both directions, so a tenth
 *  cannot arrive unlabelled and a branch cannot go dead unnoticed.
 *
 *  `message` IS UNDER THE FLOOR AND ABOVE THE BARE CODE. The route carries the transport's
 *  own sentence now, so a code this map has not caught up with reads as words rather than as
 *  a token — with the code still beside it, because greppable is the rule above. It is not
 *  what the operator normally reads and it must not become that: a sentence written for the
 *  pipeline's reader names `.env` and this screen does not.
 *
 *  THE REGISTER IS THE RIG'S. Each clause ends mid-sentence — the caller appends *"The hint
 *  is stored exactly as typed"* — and none of them asks the operator to stop capturing. That
 *  is the whole shape of this failure: the hint field still works, typed by hand, and the
 *  autocomplete is what is missing. */
function hintReason(code: string | null, message?: string | null): string {
  if (!code) return ''
  // The sign-in — the likeliest of these by far. Said as every screen says it, without its last stop.
  if (code === 'tcg_session_expired' || code === 'tcg_cookie_missing' || code === 'tcg_cookie_malformed')
    return signInTitle(code, 'the set list could not be read').replace(/\.$/, '')
  // The portal, or the way out to it. None of it is fixed at the lens, so none of it carries a
  // verb the operator cannot perform here: they say what is wrong and stop.
  if (code === 'tcg_blocked') return 'TCGplayer refused this client'
  if (code === 'tcg_unavailable') return 'TCGplayer is down — the set list will come back'
  if (code === 'tcg_unreachable') return 'TCGplayer could not be reached'
  // The client's own: this app's server did not answer, so TCGplayer is not blamed.
  if (code === 'unreachable') return 'The app did not answer, so the set list could not be read'
  if (code === 'tcg_unexpected_response') return 'TCGplayer answered with something unreadable'
  if (code === 'tcg_filters_unreadable') return 'TCGplayer changed the shape of its set list'
  // This machine's own, and deliberately not naming the variable — see the rule above.
  if (code === 'tcg_url_invalid') return 'The set list is pointed somewhere the session may not go'
  if (code === 'no_category') return 'No TCGplayer category for this game'
  // THE FLOOR, and reaching it means `hint reasons` is already failing a commit. The
  // transport's sentence if there is one, else a plain one. Never the code (D196).
  return message ? message.trim().replace(/\.$/, '') : 'The server did not accept this hint'
}

function hintMetaText(verdict: HintVerdict, needsHint = false): string {
  // Short enough not to squeeze the entry — `.capture-entrymeta` never wraps, and the box
  // beside it is where the operator is typing.
  // `no hint` rather than `optional`, which the head row two lines up already says: the meta
  // reports the STATE of what is typed, and repeating the field's own modality there would
  // spend the one line beside the entry on a word already on screen.
  //
  // NOTHING ON A GAME WHOSE EXPORT CANNOT BE FETCHED WITHOUT ONE: the field's head says
  // `Needed` a line up, and `no hint` would read as a state the operator can leave.
  if (verdict.state === 'blank') return needsHint ? '' : 'no hint'
  if (verdict.state === 'unchecked') return 'not checked'
  if (verdict.state === 'ambiguous') return `${verdict.among.length} sets`
  if (verdict.state === 'unmatched') return 'names no set'
  return verdict.exact ? 'names a set' : 'enter completes'
}

/** The same verdict as a sentence, in the operator's terms rather than the matcher's.
 *  `game` is the registry's display name — `Pokémon`, `Riftbound` — because "widens to the
 *  whole category" is TCGplayer's word for a thing the operator calls a game. */
function hintNoteText(verdict: HintVerdict, game: string, needsHint = false): string {
  /* WHEN THE EXPORT CANNOT BE FETCHED WITHOUT ONE, THE NOTE SAYS THAT AND NOT "OPTIONAL".
   *
   * `GameEntry.export_needs_hint` marks a game whose whole category is too wide to widen
   * into on a guess, so every state that fails to name a set —
   * blank, ambiguous, unmatched — is a run `#/runs` will refuse rather than a run that
   * merely fetches wide. Saying "optional" there is the sentence that costs an hour of
   * captures, which is the defect `setHint.ts` was written for in the first place.
   *
   * IT STILL REFUSES NOTHING HERE. Same field, same free text, same shutter; what changes
   * is the sentence under it. */
  if (needsHint && verdict.state !== 'matched' && verdict.state !== 'unchecked') {
    const why =
      verdict.state === 'blank'
        ? 'No hint yet'
        : verdict.state === 'ambiguous'
          ? `${verdict.among.length} sets answer to that, so it names none of them`
          : `No set of ${game} answers to that`
    return (
      `${why}. ${game} needs one: without it the export asks for the whole category, ` +
      `so the fetch in Past Runs on Review will refuse the run. Set it here — or later, under Manage, ` +
      `the gear beside the box on Inventory.`
    )
  }
  if (verdict.state === 'blank') {
    return (
      'Optional, and it has to name a set TCGplayer publishes. Left empty, a collector ' +
      'number that matches rows in two sets comes back as a review rather than a listing.'
    )
  }
  if (verdict.state === 'unchecked') return 'Stored exactly as typed.'
  if (verdict.state === 'matched') {
    // THE SECOND SENTENCE USED TO SAY THE JOIN READ ONLY THE FULL NAME, and it was true when
    // it was written: the fetch and the join were two matchers with two rule sets, so a code
    // scoped the export and then failed to narrow the rows it had fetched. They are one
    // ladder now (`pipeline/setnames.py`), so completing is a courtesy to the next reader of
    // the sidecar rather than something the pipeline needs.
    return verdict.exact
      ? `Names ${verdict.set}, and the export will scope to that set.`
      : `Resolves to ${verdict.set}, and the export will scope to that set. Enter writes the name out.`
  }
  if (verdict.state === 'ambiguous') {
    // The ambiguity is the whole message, so the sets themselves are named: `Origins` and
    // `Origins: Proving Grounds` is the shape, and knowing which two is how you pick one.
    return (
      `${verdict.among.length} sets answer to that — ${verdict.among.slice(0, 3).join(', ')}` +
      `${verdict.among.length > 3 ? ', …' : ''} — so it names none of them, and the export ` +
      `widens to all of ${game}.`
    )
  }
  return (
    `No set of ${game} answers to that. It is still stored and still sent to the model; ` +
    `what it will not do is scope the export, which widens to the whole game.`
  )
}

/* TWO KEYS ARE IN `sessionStorage`: the pending divider (D27's roster says why) and the one D27 was
 * actually about.
 *
 * THAT ENTRY PUT SEVEN HERE AND THE OWNER HAS SINCE OVERRULED SIX (D142):
 * *"ideally let it save my last used on capture on all settings ... so the game i picked,
 * camera i picked, all stay saved in some sorta session history"*. D27's argument for session
 * scope was that *"a new tab is a new shift and closing the browser ends one"*, and the
 * operator's own report is that the premise is wrong — a shift ends when they stop feeding
 * cards, which is neither of those moments. The six SETTINGS moved to `deviceMemory.ts`'s
 * `banchi.capture.setup`, beside the camera and the rotation `useCamera.ts` has kept in
 * `localStorage` since before that carve-out was generalised, for this reason.
 *
 * `captureId` DID NOT MOVE, AND IT IS THE VALUE THE CARVE-OUT EXISTS FOR. It is the in-flight
 * id of a capture whose response was lost. D27 records what losing it costs — the ambiguity
 * becomes permanently unresolvable, and D10's high-water mark hands the burned position to the
 * next physical card — and everything about it is scoped to ONE PAGE: it is minted for a
 * photograph being taken now, it is answered or abandoned within seconds, and the banner it
 * raises asks the operator to put THAT card back at the lens. So each id is stored with the card's
 * name (`writeSessionCaptures`), and the banner can say which card.
 *
 * SO A RESTORED ONE IS STRICTLY WORSE THAN NONE, which is the argument the six cannot make. A
 * setting restored into a new shift is at worst a stale claim that is on screen and one press
 * from being right. This restored into a new shift is a banner about a card that was at the
 * lens yesterday, asking for a card nobody is holding — and the honest answer to it, feeding
 * that card again, would burn a position on a capture that resolved hours ago. Session scope
 * is what holds the window to "this page load", which is the window the banner's own sentence
 * is true in.
 *
 * THE `pkmnscan.` PREFIX WAS RENAMED TO `banchi.` ON 2026-09-06, ON THE OWNER'S WORD, AND
 * NOTHING MIGRATES. `useCamera.ts` carries the argument in full beside its own two keys; the
 * short of it is that the split between `banchi.*` and `pkmnscan.*` was chronological rather
 * than principled, and the owner declined a read-time fallback because a fallback can never
 * safely be deleted afterwards. */
const SESSION_KEYS = {
  captureId: 'banchi.session.captureId',
  pendingDivider: 'banchi.session.pendingDivider',
} as const

/* Storage can throw outright — Safari private browsing, a profile with site data disabled,
 * and `setItem` can throw on quota as well. `useCamera.ts` records the rule and it applies
 * here with more force: losing a remembered camera costs one click, and letting the exception
 * out white-screens the view the owner spends hours in. A screen that will not render is a
 * strictly worse outcome than a screen that has forgotten which box you were in.
 *
 * Empty string reads back as null on purpose: it is the shape a cleared text field would
 * write, and "the operator typed nothing" is the same state as "nothing was stored". */
function readSession(key: string): string | null {
  try {
    const stored = window.sessionStorage.getItem(key)
    return stored === null || stored === '' ? null : stored
  } catch {
    return null
  }
}

function writeSession(key: string, value: string | null): void {
  try {
    if (value === null) window.sessionStorage.removeItem(key)
    else window.sessionStorage.setItem(key, value)
  } catch {
    /* Ignored on purpose. See readSession. */
  }
}

/* A STORED VALUE IS INPUT, NOT STATE. It can be hand-edited in devtools, and it can be stale
 * in ways the live control could never produce — a box that was legal when it was typed, a
 * finish claim from before the game was changed.
 *
 * `deviceMemory.ts` VALIDATES THE SHAPE AND THIS SCREEN VALIDATES THE MEANING, and the split
 * is where the knowledge is. That file can say a box is a safe integer 1 or higher and that a
 * claim is a list of strings, because those are rules about the value itself. It cannot say
 * whether box 7 still exists, is still open, or has been deleted and its number handed to a
 * different drawer — nor whether `Illustration Rare` is still a rarity `pipeline/games.py`
 * authors. Every one of those is asked HERE, against the answer that arrives, by the same
 * check the live control makes:
 *
 *   - the game, in `loadGames`, which falls back to the registry's own default
 *   - the two claims, in the pair of effects beside `offeredFinishes`, member by member
 *   - the box, in `restoredBoxCheck` below, once `GET /boxes` has actually answered
 */

const CAPTURE_ID_SHAPE = /^[A-Za-z0-9-]{8,64}$/

/** An unsaved capture: its id, and the card's name where it was known, so that a reload can say which card. */
type Unsaved = { id: string; name: string | null }

/** Every unsaved capture, oldest first, space-joined in the one session key: the id, then `~` and the card's name
 *  encoded so it holds no space. A stored value that does not read back is dropped. */
function readSessionCaptures(): Unsaved[] {
  const stored = readSession(SESSION_KEYS.captureId)
  if (stored === null) return []
  const captures = stored.split(' ').map((entry) => {
    const [id = '', encoded] = entry.split('~')
    let name: string | null = null
    try {
      if (encoded !== undefined) name = decodeURIComponent(encoded)
    } catch {
      /* A name that does not decode leaves the card unnamed. */
    }
    return { id, name }
  })
  return captures.every(({ id }) => CAPTURE_ID_SHAPE.test(id)) ? captures : []
}

const writeSessionCaptures = (captures: readonly Unsaved[]): void =>
  writeSession(
    SESSION_KEYS.captureId,
    captures.length === 0
      ? null
      : captures.map(({ id, name }) => (name === null ? id : `${id}~${encodeURIComponent(name)}`)).join(' '),
  )

/** The divider `U` takes back out (UN-15). `priorDiv` is the pick from before its S. */
type PendingDivider = { box: number; div: string; at: number; priorDiv: string | null }

/** Kept for the tab, so a reload does not turn the next `U` into a card delete. */
function readSessionDivider(): PendingDivider | null {
  try {
    const v = JSON.parse(readSession(SESSION_KEYS.pendingDivider) ?? 'null') as Partial<PendingDivider> | null
    if (v === null || typeof v !== 'object') return null
    if (typeof v.box !== 'number' || typeof v.div !== 'string' || typeof v.at !== 'number') return null
    return { box: v.box, div: v.div, at: v.at, priorDiv: typeof v.priorDiv === 'string' ? v.priorDiv : null }
  } catch {
    return null
  }
}

/** Where a card or a divider is aimed: the picked section's key (null is the last one) and the box's layout token. */
type Aim = { div: string | null; token: string | undefined }

/** The store already holds these bytes: the same frame can never save, so it is not sent again. */
const isAlreadyStored = (err: unknown): err is ServerError =>
  err instanceof ServerError && err.code === PHOTO_ALREADY_STORED

/** A save refused to send because an earlier save failed: that card is held, in order, for Retry saving. */
class SaveHeld extends Error {}
/** A card pressed behind an S that did not confirm its divider: sent, it could file in front of it. */
class SectionDropped extends Error {}
/** A saved card taken for one that the note asks for in front of an S that started no section, as an undo has to
 *  take it back. `spare`: it was lost or retaken, so in no count. `guessed`: the screen cannot know it is that card. */
type Took = { id: string; spare: boolean; guessed: boolean }
/** Keeps only the note of an S with no answer. That S may have written its divider, so no press takes its words
 *  down: a reload does, or an S that lands. */
const unansweredOnly = <T extends { failed?: string }>(note: T | null): T | null =>
  note?.failed === 'unanswered' ? note : null
/** What `times` reads for `now`, an S that started no section, after `was`, the note at its press. A press that
 *  leaves the same words on screen looks unheard, so the note counts it. Undefined where the words are new. */
const pressesSaid = (
  was: { done: boolean; text: string; atStop?: boolean; gone?: string; savedSince?: boolean; removed?: unknown; times?: number } | null,
  now: { text: string; atStop?: boolean; gone?: string },
): number | undefined =>
  was === null || was.done || was.removed !== undefined || was.savedSince === true || was.text !== now.text || was.atStop !== now.atStop || was.gone !== now.gone
    ? undefined
    : (was.times ?? 1) + 1
/** The section a counted card passed in. `section` is null where the screen could not say. `untold`: the card
 *  passed under a section stop that gave it no section, so a line that names sections says so. */
type Spot = { box: number | null; div: string | null; section: number | null; untold?: boolean }
const NO_SPOT: Spot = { box: null, div: null, section: null }
/** The counted cards that passed in `box`, or in a box the screen could not say. A box change drops the owed S, so
 *  no step of an S pressed in `box` is about a card of another box. */
const passedIn = (spots: readonly Spot[], box: number | null): Spot[] =>
  spots.filter((spot) => spot.box === null || spot.box === box)
/** The section a divider key names in `spans`. A section is known by its key: its number is only the word the
 *  screen writes for it now. Undefined where there is no key, or `spans` no longer holds it. */
const spanAt = (spans: readonly SectionDetail[], div: string | null | undefined): SectionDetail | undefined =>
  div === null || div === undefined ? undefined : spans.find((span) => span.div === div)
/** Whether `now`, a later read of the box that `then` was read from, holds a divider fewer. With the same number of
 *  dividers, a key that is missing can be a divider that only moved, so the screen does not call it gone. A read
 *  with no sections tells nothing. */
const dividerTakenOut = (then: readonly SectionDetail[], now: readonly SectionDetail[]): boolean =>
  now.length > 0 && now.length < then.length
/** Which section of `now` is `was`, a section of `then`, read under another layout. A re-space gives every divider a
 *  new key, and an old key can then name another section. So sections that match, count for count and name for name,
 *  say that at most the keys moved, and the place in the list holds. Else the key holds where the other dividers kept
 *  theirs, or none was added. `gone`: the key holds, no section has it and a divider was taken out. No `span` and no
 *  `gone` where the screen cannot tell. */
const sameSection = (
  was: SectionDetail,
  then: readonly SectionDetail[],
  now: readonly SectionDetail[],
): { span: SectionDetail | undefined; gone: boolean } => {
  const matched =
    then.length === now.length &&
    then.every((a, at) => {
      const b = now[at]!
      const sameFront = a.first_cid == null || b.first_cid == null || a.first_cid === b.first_cid
      return a.count === b.count && a.name === b.name && sameFront
    })
  if (matched) return { span: now[then.indexOf(was)], gone: false }
  const keysHold =
    then.every((a) => a.div === was.div || spanAt(now, a.div) !== undefined) ||
    now.every((b) => spanAt(then, b.div) !== undefined)
  const span = keysHold ? spanAt(now, was.div) : undefined
  return { span, gone: keysHold && span === undefined && dividerTakenOut(then, now) }
}
/** Its number now: a divider put in farther back renumbers it. */
const spotNumber = (spot: Spot, spans: readonly SectionDetail[]): number | null =>
  spanAt(spans, spot.div)?.section ?? spot.section
/** A card in a section whose divider was taken out is in `before`, the section that stands before it now. */
const rejoined = (spot: Spot, box: number, div: string, before: SectionDetail | undefined): Spot =>
  spot.box !== box || spot.div !== div || before === undefined
    ? spot
    : { box, div: before.div ?? null, section: before.section }
/** The newest S that landed in a box with counted cards still in front of its divider: the first `ahead` of them.
 *  `from` is the section just before the new one, `to` the new one. `earlier` is the same of the S before it, which
 *  stands again when `U` takes this divider out. `left`: another box was picked since the press. */
type Landed = { ahead: number; from: Spot; to: Spot; earlier: Landed | null; left: boolean }
const oldestLanded = (landed: Landed): Landed => (landed.earlier === null ? landed : oldestLanded(landed.earlier))
/** A section a note names: its box, and the box's sections when the note was written. Its number and count are read
 *  at render, so a remove or another window's divider shows. */
type Named = { box: number; span: SectionDetail; spans: readonly SectionDetail[] }
/** A divider that was taken out leaves no step: `landed` without any S, newest or older, that put it in. */
const withoutDivider = (landed: Landed | null, div: string): Landed | null => {
  if (landed === null) return null
  const earlier = withoutDivider(landed.earlier, div)
  return landed.to.div === div ? earlier : { ...landed, earlier }
}
/** The box was left, so each S that stands, and each that may stand again, names its sections by number from here. */
const leftLanded = (landed: Landed): Landed => ({ ...landed, left: true, earlier: landed.earlier && leftLanded(landed.earlier) })
/** The cards of one box that are still owed after `Set aside` took them off the counts: the note keeps their step.
 *  `olds` passed before an S. `after` holds the cards that went with them and passed after that S, null for one
 *  behind a divider not yet written. With no `olds`, `Set aside` was pressed with another box on screen. `to` is
 *  the new section of the first S that any of them is from before, null until it lands: only `U` on that
 *  divider drops the step. `next` is the newest new section. `later`: an S came after the first, or the box was
 *  left, so each section goes by its number. `refused`: a card fed into one of these sections was refused.
 *  `owedBefore`: a card was already owed when `to` landed, so `U` on `to` drops nothing. */
type Kept = {
  box: number
  olds: Spot[]
  after: (Spot | null)[]
  from: Spot
  to: Spot | null
  next: Spot | null
  later: boolean
  refused?: boolean
  owedBefore?: boolean
}
/** A card of a kept step that has saved since: the step as it was, and the list the card left. */
type Fed = { step: Kept; list: 'olds' | 'after'; spot: Spot }
/** One box's entry of a map by box, stepped. A null answer takes the box out. */
const inBox = <T,>(held: Readonly<Record<number, T>>, of: number, next: (was: T | null) => T | null): Readonly<Record<number, T>> => {
  const { [of]: was, ...rest } = held
  const now = next(was ?? null)
  if (now === (was ?? null)) return held
  return now === null ? rest : { ...rest, [of]: now }
}
const SAME_SECTION = 'the section you were in'
const UNTOLD_SECTION = 'the right section (this screen cannot tell which)'
/* The steps that put each card from before an S in the section it passed in. `from` is the section just before
 * the new one, called `the section you were in`; null names every section by its number. A card whose section
 * is unknown, or in another box, counts as `from`. `one` words the step where one section holds them all.
 * `moved`: a card goes somewhere else. `away`: the last step leaves somewhere else picked. `end`: what the
 * last step calls the section it leaves picked. */
const pickSteps = (
  olds: readonly Spot[],
  from: Spot | null,
  box: number | null,
  spans: readonly SectionDetail[],
  one: (name: string) => string,
  unfed: string,
): { said: string; moved: boolean; away: boolean; end: string } => {
  const just = from === null ? null : spotNumber(from, spans)
  const groups: { name: string; n: number }[] = []
  for (const spot of olds) {
    const at = spot.box === box ? spotNumber(spot, spans) : null
    const known = at === null || (from !== null && (just === null || just === at)) ? SAME_SECTION : `Section ${at}`
    const name = spot.box === box && spot.untold === true ? UNTOLD_SECTION : known
    const group = groups.find((entry) => entry.name === name)
    if (group === undefined) groups.push({ name, n: 1 })
    else group.n += 1
  }
  const each = (group: { name: string; n: number }) =>
    `pick ${group.name} and feed the ${nounFor(group.n, 'card')} that passed there${unfed}`
  const end = groups[groups.length - 1]?.name ?? SAME_SECTION
  return {
    said: groups.length < 2 ? one(groups[0]?.name ?? SAME_SECTION) : groups.map(each).join(', then '),
    moved: groups.some((group) => group.name !== SAME_SECTION),
    away: end !== SAME_SECTION,
    end,
  }
}
/** The box and section a card was aimed at when it was pressed: what a later refusal is about, whatever
 *  is on screen by then. */
type AimedAt = { box: number; bid: number | null; section: SectionDetail | null; spans: readonly SectionDetail[] }
/** A box row, stamped with when the store was asked for it. */
type BoxRow = BoxRecord & { readonly asked?: number }
/** The section a write's answer named, held while the box row on screen was asked for before it (`at`).
 *  `div` is null for a pick of the last section made meanwhile. `next` is that section's next card, null where it
 *  cannot be known. */
type PickAhead = { box: number; div: string | null; token: string; at: number; section: number | null; name: string | null; next: number | null }
/** What a capture answer says of the section its card is in. */
const sectionSaid = (card: CardSummary) => ({
  section: card.place.section ?? null,
  name: card.place.section_name ?? null,
  next: card.place.card == null ? null : card.place.card + 1,
})

/** A photo the store has not answered for, named by its box, its section and its card number in that
 *  section (D260). A part that is not known is left out: a wrong number would name another card. */
const unsavedCardName = (box: string, section: number | null, card: number | null): string =>
  card === null ? `A photo for ${box}` : section === null ? `${box}, Card ${card}` : `${box}, Section ${section}, Card ${card}`

/** `aim` is read at each send, so the section stop's answer can re-aim a held photo. `code` is the refusal the
 *  photo stands on, null where none came: its notice reads it. `letGo` hands back the card number a held frame
 *  took, when it is dropped and takes no card. */
type HeldSave = {
  id: string
  label: string
  aim: Aim
  about: AimedAt
  code: string | null
  run: () => Promise<void>
  letGo: () => void
}

function describe(err: unknown): Note {
  // The server's own message, unchanged. docs/DESIGN.md's copy rules already reach these
  // strings — they say what happened and what to do next — and rewording them into
  // something friendlier makes them less actionable, not more.
  if (err instanceof ServerError) return { text: err.message, code: err.code }
  return { text: describeFailure(err).message, code: null }
}

/** The strip's note for a press with no answer, which may have gone through. `read` says whether
 *  the strip was read again after it, and `press` is what to do where the press did not go through.
 *  A full disk and a damaged store are named in place of both (`unconfirmedSaid`). */
function unanswered(err: unknown, thing: string, read: boolean, press = ''): Note {
  const body = read
    ? ['The strip shows what the store holds now.', press].filter(Boolean).join(' ')
    : 'Reload the page to see what the store holds now.'
  return { text: unconfirmedLine(unconfirmedSaid(describeFailure(err), () => unconfirmedWrite(thing, body))), code: null }
}

/* THE ADDRESS FIRST, AND THE NONCE ONLY WHERE THE ADDRESS CANNOT ANSWER (D172).
 *
 * `cid` NAMES THE PHOTOGRAPH, which is exactly what this screen could never say before. It is
 * frozen at issue and UNIQUE in the store, so the frame just taken, the card `U` deletes and
 * the card that takes the released index back (D10) are three different URLs with nothing
 * appended — and the index a fresh capture lands on is one the box has never had, which is the
 * case the slot route serves worst and the undo hazard `do_photo`'s own docstring opens with.
 *
 * `?v=` SURVIVES FOR THE ONE ROW THAT HAS NO NAME: the undo strip's fallback target, which is
 * the server's high-water mark minus one and carries no record at all (see `undoStack`), so
 * `photoUrl` has nothing to address it by and falls back to the slot. Spending the nonce on a
 * by-card URL would be worse than useless — that response is `immutable` for a year, and a URL
 * that changed on every undo would re-fetch the 1.9 MB per photograph D183 measured to show the
 * same bytes back.
 *
 * THE TEST IS WHETHER THE NAME CHANGED THE ADDRESS, never whether a cid was passed. `photoUrl`
 * ignores one in the demo build, where the nonce is still owed, and answers null for a
 * `moved:`/`nophoto:` name, which draws no image at all. */
function photoSrc(box: number, index: number, ref: PhotoRef, nonce: string, width?: PhotoWidth): string | undefined {
  const url = photoUrl(box, index, ref, null, width)
  if (url === null) return undefined
  return /[?&]v=/.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}v=${nonce}`
}

/* THE PHOTO JUST SENT, KEPT FOR ITS TILE. The page already holds the JPEG it uploaded, so the Recent
 * rail and the last-shot frame draw it from here and `/photo` is asked only for a card this page did
 * not take (a reload). Keyed by the response's own `capture_id`, so the card shown is the card the
 * server saved and a released index never shows its predecessor. Object URLs are revoked oldest
 * first past TAKEN_KEPT; an evicted tile keeps what it drew, and a later render asks `/photo`.
 * ponytail: newest 30 only, about 57 MB of frames; a thumbnail encode would keep all of them. */
const TAKEN_KEPT = 30
const TAKEN = new Map<string, string>()
function rememberTaken(captureId: string, frameBase64: string): void {
  try {
    const bin = atob(frameBase64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
    const old = TAKEN.get(captureId)
    if (old !== undefined) URL.revokeObjectURL(old)
    TAKEN.delete(captureId)
    TAKEN.set(captureId, URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })))
    for (const [id, url] of TAKEN) {
      if (TAKEN.size <= TAKEN_KEPT) break
      URL.revokeObjectURL(url)
      TAKEN.delete(id)
    }
  } catch {
    // No local copy: the tile asks `/photo`, as it always did.
  }
}
/** Revoke every kept frame except those of `keep`: a new sitting, and the screen's unmount (keep nothing). */
function pruneTaken(keep: ReadonlySet<string>): void {
  for (const [id, url] of TAKEN) {
    if (keep.has(id)) continue
    URL.revokeObjectURL(url)
    TAKEN.delete(id)
  }
}
/** `width` sizes the server's file; a frame this page took is drawn as it is. */
function photoOrTaken(box: number, index: number, ref: PhotoRef, nonce: string, width?: PhotoWidth): string | undefined {
  return (ref.capture_id != null ? TAKEN.get(ref.capture_id) : undefined) ?? photoSrc(box, index, ref, nonce, width)
}

function blurActive(): void {
  // A trigger ignores keys typed into an input, a textarea or a select — correctly, since
  // typing a set name must not photograph five cards. The cost is that focus left in a field
  // makes C and U dead keys, and a dead key at a rig reads as a broken app. So Enter hands
  // focus back rather than leaving the operator pressing a key nothing is listening for.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

/** Which field is open. One at a time, by construction: the state is a single id, so a
 *  second field cannot be open without closing the first — the mockup's rule enforced by
 *  the type rather than by bookkeeping. */
type FieldId =
  | 'box'
  | 'section'
  | 'set'
  | 'rarity'
  | 'finish'
  | 'game'
  | 'product'
  | 'camera'
  | 'rotation'
  | 'trigger'

/** The three fields the Rig panel's own disclosure folds away — used to keep the panel open
 *  while one of them is being edited, regardless of the disclosure's own state. Game moved out
 *  to the Stack panel (owner's feedback, 2026-09-26): it is a per-card claim, not rig hardware. */
const RIG_FIELDS: ReadonlySet<FieldId> = new Set(['camera', 'rotation', 'trigger'])

/* The field letters, none of which may be `c`, `u` or `s` — those are the run's own keys and
 * stay reserved (see CAPTURE_KEY). `v` for the camera because `c` is taken, `o` for rotation
 * because `r` is, and `h` for the set hint because `s` is: the mnemonic bends before an act
 * does, three times now. The `,` leader chord (App.tsx) is consumed in the capture phase
 * before any of these are offered a key, so `,` then `b` navigates and does not also open the
 * box field. */
const FIELD_KEYS: Readonly<Record<string, FieldId>> = {
  b: 'box',
  h: 'set',
  r: 'rarity',
  f: 'finish',
  g: 'game',
  /* C10's product claim, and `p` was free. It costs one key out of `OPTION_KEYS`, at
   * position 20 — past the longest authored vocabulary in the registry (thirteen), so no
   * option row that exists today moves. `app/tests/capture-claims.spec.ts` pins the tenth
   * through thirteenth rarities to `0 a d e` and is unaffected for the same reason. */
  p: 'product',
  v: 'camera',
  o: 'rotation',
  t: 'trigger',
}

const RESERVED_KEYS: ReadonlySet<string> = new Set([
  ...Object.keys(FIELD_KEYS),
  CAPTURE_KEY,
  UNDO_KEY,
  SECTION_KEY,
])

const OPTION_KEYS: readonly string[] = [...'1234567890abcdefghijklmnopqrstuvwxyz'].filter(
  (key) => !RESERVED_KEYS.has(key),
)

/** Key -> position, so the keydown handler is a lookup rather than a scan of the array on
 *  every press. Built once, from the array above, so the two can never disagree. */
const OPTION_INDEX: ReadonlyMap<string, number> = new Map(
  OPTION_KEYS.map((key, position) => [key, position]),
)

/* ---- the rail's grammar: a row at rest, an open field, an option, a track ----
 *
 * `aria-expanded` on every row and `aria-pressed` on every option are facts about the
 * document, and the stylesheet selects on them rather than on state classes. */

/** A field at rest: keycap · label · current value · chevron. A button, because the whole
 *  line is the control that opens it. */
/** Which implementation is behind the trigger seam: the key and the settle machine. TWO
 *  AGAIN AS OF 2026-09-11 — the beat-locked cadence trigger D144 added is deleted, on the
 *  owner's word after the settle machine's rescue reached its cards without it. Never
 *  persisted — arming is an act (D19). */
type TriggerMode = 'manual' | 'motion'

/** What the HUD reads. One machine, so this is the machine's own readout and no longer a
 *  union over two of them. */
type HudDiag = MotionDiagnostics

function triggerIcon(mode: TriggerMode): IconName {
  return mode === 'motion' ? 'eye' : 'keyboard'
}

/** Most rows carry one key. The section pick carries two — `[` steps back, `]` steps front
 *  (SECTION_BACK_KEY/SECTION_FRONT_KEY) — and a single cap holding `"[ ]"` as one string wraps
 *  inside the one-letter cap's fixed width and reads as a stray bracket. Two caps side by side,
 *  the way the Box row already draws its own single `B` cap, says "two keys" rather than
 *  "one broken one". */
function KeyCaps({ k }: { k: string | readonly [string, string] }) {
  if (typeof k === 'string') return <Kbd className="capture-k">{k}</Kbd>
  // `.bn-kbd-group` is the kit's own primitive for holding several caps together (already used
  // for a multi-key shortcut elsewhere) — reused rather than a second wrapper invented here.
  return (
    <span className="bn-kbd-group capture-k-pair">
      <Kbd className="capture-k">{k[0]}</Kbd>
      <Kbd className="capture-k">{k[1]}</Kbd>
    </span>
  )
}

/** A rig row with no key and no fold: one switch, drawn on the same grid as `Row` so the panel keeps
 *  its columns. `on` is null until the store has answered, and the row holds its size meanwhile
 *  (D313): the value is a non-breaking space, never a word that then changes width. */
function SwitchRow({
  label,
  icon,
  on,
  busy,
  down,
  title,
  onToggle,
}: {
  label: string
  icon: IconName
  on: boolean | null
  busy: boolean
  down: boolean
  title: string
  onToggle: () => void
}) {
  const unread = on === null && down
  return (
    <button
      type="button"
      className="capture-row capture-row-switch"
      role="switch"
      aria-checked={on === true}
      disabled={(on === null && !down) || busy}
      title={unread ? 'Could not read the switch. Press to try again.' : title}
      onClick={onToggle}
    >
      <span aria-hidden="true" />
      <Icon name={icon} size={15} className="capture-row-icon" />
      <span className="capture-lab">{label}</span>
      <span className={unread ? 'capture-right is-unread' : 'capture-right'}>
        <span className={on === true ? 'capture-val is-armed' : 'capture-val'}>
          {on === null ? (down ? 'Unavailable' : '\u00a0') : on ? 'On' : 'Off'}
        </span>
      </span>
      {/* A switch nothing has read has no position to draw, and the word takes its column. */}
      {unread ? null : (
        <span
          aria-hidden="true"
          className={['bn-switch', on === true ? 'is-on' : '', (on === null && !down) || busy ? 'is-disabled' : ''].filter(Boolean).join(' ')}
        />
      )}
    </button>
  )
}

function keyShortcutsText(k: string | readonly [string, string]): string {
  return typeof k === 'string' ? k : k.join(' ')
}

function Row({
  k,
  label,
  icon,
  right,
  onToggle,
  size,
  className,
  disabled,
}: {
  k: string | readonly [string, string]
  label: string
  icon?: IconName
  right: ReactNode
  onToggle: () => void
  size?: 'lg'
  /** UX-069: the Box row's own way of staying in flow (for its height) while an overlay
   *  covers it. See `.capture-row-covered` in the stylesheet. */
  className?: string
  /** The row states its value and is not a press, while another control holds its question. */
  disabled?: boolean
}) {
  const classes = [size === 'lg' ? 'capture-row capture-row-lg' : 'capture-row']
  if (typeof k !== 'string') classes.push('capture-row-keypair')
  if (className !== undefined) classes.push(className)
  return (
    <button
      type="button"
      className={classes.join(' ')}
      aria-expanded={false}
      aria-keyshortcuts={keyShortcutsText(k)}
      disabled={disabled}
      onClick={onToggle}
    >
      <KeyCaps k={k} />
      {icon === undefined ? null : <Icon name={icon} size={15} className="capture-row-icon" />}
      <span className="capture-lab">{label}</span>
      <span className="capture-right">{right}</span>
      <Icon name="chevronDown" size={14} className="capture-chev" />
    </button>
  )
}

/** The one open field: the same row as its head (now closing), and the field's own body
 *  under it. */
function OpenField({
  k,
  label,
  icon,
  meta,
  onClose,
  children,
  size,
  pin,
  toPick = false,
  settled,
}: {
  k: string | readonly [string, string]
  label: string
  icon?: IconName
  meta: ReactNode
  onClose: () => void
  children: ReactNode
  size?: 'lg'
  /** UX-069 (D313): opens as an overlay, out of flow, instead of pushing what is below it
   *  down. Only the Box field asks for this — see `.capture-open-pinned` in the stylesheet
   *  for why nothing else in this file needs it. */
  pin?: boolean
  /** The field opens on the choice that is picked: that row takes the keyboard, and its list is scrolled to it. */
  toPick?: boolean
  /** Changes when the body gets its late content, so the field comes into view again with it. */
  settled?: unknown
}) {
  const classes = ['capture-open']
  if (size === 'lg') classes.push('capture-open-lg')
  if (pin === true) classes.push('capture-open-pinned')
  const bodyRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  /* UX-138: every field agrees on where focus goes when it opens, now — the body's own
   *  first control. Box and Set hint already did this by hand, through their own refs (kept:
   *  Set hint's effect also loads the set vocabulary, which is not this component's job to
   *  know about); this is what puts Rarity, Finish, Game, Camera, Rotation and Trigger on the
   *  same footing, in one place instead of six. `OpenField` remounts fresh each time a field
   *  opens (the parent's own `openField === X ? <OpenField> : <Row>` ternary), so an
   *  empty-deps effect fires exactly once per open — the same "just opened" moment a per-field
   *  ref would have caught, without a ref for each one. */
  useEffect(() => {
    const body = bodyRef.current
    const picked = toPick ? body?.querySelector<HTMLElement>('[aria-pressed="true"]:not(:disabled)') : null
    const first = picked ?? body?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex]')
    first?.focus({ preventScroll: true })
    if (!body || !picked) return
    // The list alone scrolls to the pick, so the field's head stays and the page does not move for it. Read from
    // the layout, not the painted box, which the field's opening animation scales.
    const end = picked.offsetTop + picked.offsetHeight - body.offsetTop
    if (end > body.clientHeight) body.scrollTop = end - body.clientHeight
  }, [toPick])
  useEffect(() => {
    /* The list itself comes into view, and nothing else moves: it scrolls only when an edge
       is past a bar, and `.capture-open-pinned`'s scroll-margin keeps it clear of the bar.
       `block: 'nearest'` was tried first and does nothing here: Chromium counts a box whose
       edge is inside the window as seen and ignores the fixed bar over it. */
    const root = rootRef.current
    if (root !== null) {
      const rect = root.getBoundingClientRect()
      const margin = parseFloat(getComputedStyle(root).scrollMarginBottom) || 0
      if (rect.bottom > window.innerHeight - margin) root.scrollIntoView({ block: 'end' })
      else if (rect.top < (parseFloat(getComputedStyle(root).scrollMarginTop) || 0)) {
        root.scrollIntoView({ block: 'start' })
      }
    }
  }, [settled])
  return (
    <div className={classes.join(' ')} ref={rootRef}>
      <button
        type="button"
        className={typeof k === 'string' ? 'capture-row' : 'capture-row capture-row-keypair'}
        aria-expanded={true}
        aria-keyshortcuts={keyShortcutsText(k)}
        onClick={onClose}
      >
        <KeyCaps k={k} />
        {icon === undefined ? null : <Icon name={icon} size={15} className="capture-row-icon" />}
        <span className="capture-lab">{label}</span>
        <span className="capture-meta">{meta}</span>
        <Icon name="chevronUp" size={14} className="capture-chev" />
      </button>
      <div className="capture-open-body" ref={bodyRef}>
        {children}
      </div>
    </div>
  )
}

/** One option row inside an open field: keycap (or none), the selection mark, the name, an
 *  optional machine trail on the right. Past the end of `OPTION_KEYS` there is no keycap
 *  at all — drawn keyless rather than with a key that does nothing. */
function Opt({
  k,
  on,
  name,
  sfx,
  trail,
  trailWord = false,
  disabled = false,
  onPick,
}: {
  k?: string
  on: boolean
  name: string
  /** The de-emphasised shared suffix — ` Rare` on eleven of Pokemon's thirteen. */
  sfx?: string | null
  trail?: string
  /** The trail is a word (`Premium`) rather than a key (`pokemon`, `next 12`). */
  trailWord?: boolean
  disabled?: boolean
  onPick: () => void
}) {
  return (
    <button type="button" className="capture-opt" aria-pressed={on} disabled={disabled} onClick={onPick}>
      {k === undefined ? (
        <span className="capture-k capture-k-blank" aria-hidden="true" />
      ) : (
        <Kbd className="capture-k">{k}</Kbd>
      )}
      <span className="capture-mark" aria-hidden="true">
        <Icon name="check" size={11} strokeWidth={3} />
      </span>
      <span className="capture-opt-name">
        {name}
        {sfx == null ? null : <span className="capture-sfx">{sfx}</span>}
      </span>
      {trail === undefined ? null : (
        <span className={trailWord ? 'capture-opt-trail is-word' : 'capture-opt-trail'}>{trail}</span>
      )}
    </button>
  )
}

/** A segmented track for single-selects whose whole vocabulary fits one line (finish,
 *  rotation, trigger). `aria-pressed` buttons in a named group; a disabled cell stays
 *  rendered, dimmed, refusing — never hidden. */
function Track({
  label,
  cells,
}: {
  label: string
  cells: readonly {
    text: string
    on: boolean
    disabled?: boolean
    onPick: () => void
  }[]
}) {
  return (
    <div className="capture-trackline">
      <div className="capture-track bn-seg" role="group" aria-label={label}>
        {cells.map((cell) => (
          <button
            key={cell.text}
            type="button"
            className="capture-cell bn-seg-item"
            aria-pressed={cell.on}
            aria-disabled={cell.disabled === true ? true : undefined}
            onClick={() => {
              if (cell.disabled !== true) cell.onPick()
            }}
          >
            {cell.text}
          </button>
        ))}
      </div>
    </div>
  )
}

/** One tile the rail drew last time, with what it was drawn from. */
type RailEntry = { target: UndoTarget; nonce: string; spans: boolean; el: ReactNode }

/** The Recent rail's grid columns: `.capture-undo-list`'s `repeat(5, ...)` and the spacer's row count read the same five. */
const RAIL_COLUMNS = 5
/** The most older tiles one idle moment draws once dealing stops: five rows. */
const BACKFILL_TILES = RAIL_COLUMNS * 5
/** A backfill step's cost is about its tiles times the tiles already drawn (each new tile is laid out and observed
 *  against the whole list), so a step draws `BACKFILL_COST / drawn` tiles, between 3 and `BACKFILL_TILES`: every
 *  step is about the same length: 3 tiles at 800 drawn, `BACKFILL_TILES` while 72 or fewer are drawn. */
const BACKFILL_COST = 1800
const backfillStep = (drawn: number) => Math.max(3, Math.min(BACKFILL_TILES, Math.round(BACKFILL_COST / Math.max(1, drawn))))

/** A slot's photo nonce: its own stamp and the box's revision. The one place it is composed. */
function nonceOf(stamps: Record<string, number>, revision: number, box: number, index: number): string {
  return `${stamps[`${box}/${index}`] ?? 0}.${revision}`
}

/* TWO TARGETS DRAW THE SAME TILE WHEN EVERY FIELD AGREES. `undoStack` rebuilds each target object
 * whenever the sitting moves, so identity says nothing; the fields do. */
function sameTarget(a: UndoTarget, b: UndoTarget): boolean {
  return (
    a.box === b.box && a.index === b.index && a.label === b.label && a.cid === b.cid &&
    a.captureId === b.captureId && a.sectionDiv === b.sectionDiv && a.boxName === b.boxName && a.cardNo === b.cardNo &&
    a.unread === b.unread
  )
}

/* THE PART OF A TILE THAT DOES NOT DEPEND ON ITS RANK. The rank (`at`) moves for every tile on
 * every capture, so the tile's own button must re-render; its photograph and caption must not,
 * or a capture costs one image and caption per card in the sitting. */
const UndoFace = memo(
  function UndoFace({ target, nonce, spansDrawers }: { target: UndoTarget; nonce: string; spansDrawers: boolean }) {
    return (
      <>
        <img
          className="capture-undo-thumb capture-undo-thumb-portrait"
          src={photoOrTaken(target.box, target.index, { cid: target.cid, capture_id: target.captureId }, nonce, 480)}
          alt=""
          loading="lazy"
          decoding="async"
        />
        {/* THE DRAWER GOES IN THE CAPTION, WHICH IS ALREADY ABSOLUTE — `left: 0;
            right: 0; bottom: 0` over the bottom of the thumbnail, so a second
            line grows UPWARD over the photograph and moves no layout at all
            (D313). The cell's height is the thumbnail's `aspect-ratio`, which
            this cannot reach.
            THE BOX'S NAME, never its number or a store key (D259, owner 2026-09-28):
            `boxTitle` over the record's stored name, and the card's own number
            from the rendered label. A tile with no label names its box alone. */}
        <span className="capture-undo-pos">
          {spansDrawers || undoFigure(target) === null ? (
            <span className="capture-undo-drawer" data-typed>{boxTitle(target.boxName, target.box)}</span>
          ) : null}
          {undoFigure(target)}
        </span>
      </>
    )
  },
  (prev, next) => prev.nonce === next.nonce && prev.spansDrawers === next.spansDrawers && sameTarget(prev.target, next.target),
)

const UndoDrop = memo(
  function UndoDrop({ target, onRemove }: { target: UndoTarget; onRemove: (target: UndoTarget) => void }) {
    return (
      <IconButton
        icon="trash"
        label="Remove just this card"
        name={`Remove just this card, ${positionText(target)}`}
        tone="danger"
        size="sm"
        className="capture-undo-drop"
        /* THE FACE FOLLOWS `--undo-drop-size` (CaptureScreen.css), 40px on a
           phone or a coarse pointer (D117), and the kit's own 24px `sm` face
           everywhere else. IconButton merges `style` over its inline face size,
           so no `!important` is needed to beat it. */
        style={{ width: 'var(--undo-drop-size, 24px)', height: 'var(--undo-drop-size, 24px)' }}
        onClick={(event) => {
          event.stopPropagation()
          onRemove(target)
        }}
      />
    )
  },
  (prev, next) => prev.onRemove === next.onRemove && sameTarget(prev.target, next.target),
)

/* A FAR TILE (D313). `capture-undo-far` (CaptureScreen.css) lays out only the tile's row button. The drop
 * button is more than a box: every `IconButton` portals a tooltip span into `<body>`, outside the list, where
 * it costs layout objects on every capture. So a far tile also unmounts it, through the setter its cell
 * registers here. The class changes at once, and the unmount is a state update React renders next. */
/** How long the rail holds still before the tiles a scroll woke ahead of its view go back to far. */
const SCROLL_IDLE_MS = 150
const FAR_SETTERS = new WeakMap<Element, (far: boolean) => void>()
function setTileFar(item: Element, far: boolean): void {
  item.classList.toggle('capture-undo-far', far)
  FAR_SETTERS.get(item)?.(far)
}

/* ONE FILMSTRIP TILE, RANK-FREE. A tile's props are its card and nothing about where it sits, so a
 * capture changes no existing tile's props and `railElements` hands React the very same element
 * for each, which it skips. What depends on rank (the keycap, the "Undo N" label, the data
 * attribute, the off-screen class) is written onto the DOM once per change by `railRank`, a
 * layout effect over the list, because React cannot be asked to render N tiles per capture. The
 * attributes below are the ones that do not move. `at` only seeds the entrance stagger. */
const UndoCell = memo(function UndoCell({
  target,
  at,
  nonce,
  spansDrawers,
  onUndo,
  onRemove,
}: {
  target: UndoTarget
  at: number
  nonce: string
  spansDrawers: boolean
  onUndo: (target: UndoTarget, at: number) => void
  onRemove: (target: UndoTarget) => void
}) {
  const [far, setFar] = useState(false)
  const item = useRef<HTMLLIElement | null>(null)
  const registerFar = useCallback((node: HTMLLIElement | null) => {
    item.current = node
    if (node !== null) FAR_SETTERS.set(node, setFar)
  }, [])
  /* REACT WRITES THIS `li`'S `className` WHENEVER THE TILE'S `at` CHANGES, which drops the class `setTileFar`
     put there. This runs after every render of the cell, before paint, and puts the class back to the state. */
  useLayoutEffect(() => {
    item.current?.classList.toggle('capture-undo-far', far)
    // A woken tile's drop button mounts after `writeTile` ran, so it takes the row's state here.
    const row = item.current?.querySelector<HTMLButtonElement>('.capture-undo-row')
    item.current?.querySelector('.capture-undo-drop')?.toggleAttribute('disabled', row?.disabled === true)
  })
  return (
    <li
      ref={registerFar}
      className={at >= DEALING_RAIL_TILES ? 'capture-undo-still' : 'bn-stagger-item'}
      style={{ '--i': at } as CSSProperties}
    >
      {/* THE CELL WRAPS TWO SIBLING BUTTONS RATHER THAN NESTING ONE INSIDE THE
          OTHER — an interactive element cannot hold a second one and stay valid,
          and the two mean different things: the row still walks the plan back to
          here (`undoBack`, unchanged, D164); the corner control is section 6's
          granular press, `removeCardInPlace` aimed at this one card alone. */}
      <div className="capture-undo-cell">
        <button
          type="button"
          className="capture-undo-row"
          onClick={(event) => {
            const item = event.currentTarget.closest('li')
            onUndo(target, item === null ? -1 : Array.prototype.indexOf.call(item.parentElement?.children ?? [], item))
          }}
          data-where={positionText(target)}
        >
          <UndoFace target={target} nonce={nonce} spansDrawers={spansDrawers} />
          <span className="capture-key" />
        </button>
        {/* SECTION 6: THIS CARD ALONE, NOT EVERYTHING NEWER THAN IT. The owner's
            own complaint — undoing a mid-sitting shot loses every capture after
            it too. `removeCardInPlace` is the route that already exists for it
            (D10 ruling 1), and this is its second door, beside the row's own. */}
        {far ? null : <UndoDrop target={target} onRemove={onRemove} />}
      </div>
    </li>
  )
}, (prev, next) =>
  prev.nonce === next.nonce && prev.spansDrawers === next.spansDrawers &&
  prev.onUndo === next.onUndo && prev.onRemove === next.onRemove && sameTarget(prev.target, next.target))

/** WHAT AN UNDO THUMBNAIL DRAWS UNDER THE CARD — the whole figure, sigil and all, because the
 *  two cases it covers are two different numbers and they may not wear one sigil (D92).
 *
 *  OUT OF A RENDERED LABEL IT IS A COUNT. `Box 3 · Section 1 · Card 40` ends on D58's countable
 *  number — the fortieth card in the box, which is what a hand counts to — and a bare `#40` is
 *  exactly what that sigil means on every other screen in the product.
 *
 *  WITH NO LABEL THERE IS NO COUNT TO DRAW, AND THIS DREW ONE ANYWAY. `undoStack` builds one
 *  target from the server's high-water mark alone when this session never saw the capture
 *  response — `{ box, index, label: null }` — and all it holds is `Place.index`, the store key.
 *  That went out as `#7`: the key wearing the count's sigil, on the one screen where the two
 *  spaces provably differ, which is the single confusion D92 exists to end. It draws `B3 #7`
 *  now, through the one function that spells a key.
 *
 *  `scripts/sigil-check.py` never saw it and could not have: it matches the text inside a `#{…}`
 *  and the text here was a call to this function, not the word `index`. That is the ceiling
 *  DEBT9 wrote down in advance, not a new hole.
 *
 *  THE TAIL MUST BE `<word> <number>` TO BE PROMOTED. `/(\d+)$/` alone would take the `31` off
 *  a `… · departed · B3 #31` tail and print `#31` — a bare sigil over a key by the other door.
 *  No undo target carries a departed label today, because a card captured this session has not
 *  left the box; the guard costs a character class and does not depend on that staying true. */
function undoFigure(target: UndoTarget): string | null {
  if (target.unread) return PLACE_UNREAD
  /* The card number the label names, off the one label reader (`position.ts:placePartsOf`),
     which reads the server's comma form and the old dotted one alike. No label, no figure:
     a store key is never drawn (D259) — the tile names the box instead. */
  const card = target.cardNo ?? placePartsOf(target.label)?.card ?? null
  return card === null ? null : `#${card}`
}

/** `Radiant Rare` → `Radiant` + a de-emphasised ` Rare`. The bare `Rare` keeps its whole
 *  name — there is no stem left if the suffix is taken from it. Rendering only; the string
 *  compared, claimed and sent is always the export's exact cell (D22). */
function rarityNameParts(name: string): [string, string | null] {
  return name !== 'Rare' && name.endsWith(' Rare') ? [name.slice(0, -5), ' Rare'] : [name, null]
}

export function CaptureScreen() {
  const camera = useCamera()

  /* THE REGISTRY, FETCHED — never mirrored in a `games.ts` on this side. `pipeline/games.py`
   * is hand-authored and audited against the committed exports; a second copy here would be
   * hand-authored and audited by nobody. `GET /games` is the whole of what the app knows
   * about what a game is. */
  const [registry, setRegistry] = useState<GameRegistry | null>(null)
  const [registryNote, setRegistryNote] = useState<Note | null>(null)

  /* THE SETUP THIS BROWSER HAD LAST TIME, read once and then owned by the six `useState`s
     below (D142). One `localStorage` document rather than six keys, because
     it is one habit — `deviceMemory.ts` carries that argument beside `banchi.orders.
     fetch-filter`, which makes it for its own two fields.

     PASSED AS A FUNCTION, NOT CALLED. An initialiser EXPRESSION is evaluated on every render
     and thrown away, and this one touches a synchronous store; a function is read on the first
     render and never again. That was already the rule for the per-key readers this replaced,
     and it matters more now that one read serves six values.

     A FRESH DEVICE ALWAYS ASKS (D142): `storedCaptureSetup`
     reads `restored.box` as `null` when this device has never written `banchi.capture.setup`,
     and nothing below seeds it from anywhere else — not Home's own figure, not
     `banchi.box-recency`'s top entry, not the store's highest-numbered box. The Box row opens
     `No box yet. Pick one` on that device's first visit, by construction rather than by a
     check that runs and happens to say no. */
  const [restored] = useState<CaptureSetup>(storedCaptureSetup)

  // Box, game, set hint and finish are client state resent on every capture (spec 5.2). The
  // server holds no notion of a current box, which is what lets two devices work without a
  // session.
  const [box, setBox] = useState<number | null>(restored.box)
  /* WHICH DRAWER `box` IS, carried beside the number it wears so the next sitting's restore can
     tell them apart (D145). Never rendered and never sent: `POST /capture` addresses a box by
     its number, which is the address the store takes.

     STATE RATHER THAN A LOOKUP THROUGH `boxRecords`, and the difference is not style. That list
     starts empty and is repopulated on every open of the field, so a derived id would read null
     on mount — and the persist effect below, which deliberately runs on mount, would write that
     null straight over the id this browser is holding. The fact would be destroyed by the act of
     remembering it, and only on a slow or failed fetch, which is the shape of bug that is found
     months later at a rig. A pick is the one moment the id is known for certain, so the pick is
     what records it. */
  const [boxBid, setBoxBid] = useState<number | null>(restored.bid)
  const [boxNote, setBoxNote] = useState<string | null>(null)
  // Creating a box is now a REQUEST, where it used to be a local assignment: a name has to
  // reach the store before anything can be captured into it, and it can be refused
  // (`name_taken`). This gates the entry's Enter so a double press cannot post twice.
  const [boxBusy, setBoxBusy] = useState(false)
  const [setHint, setSetHint] = useState(restored.setHint)

  
  const [tcgSets, setTcgSets] = useState<
    Record<
      string,
      {
        sets: SetOption[]
        aliases: Record<string, string>
        reason: string | null
        message: string | null
      }
    >
  >({})
  /* THE NAMES AND THE ALIAS TABLE ARE KEPT APART, where this used to concatenate them into
     one list of strings for the `datalist` and throw the distinction away. `resolveSetHint`
     needs them apart: an alias resolves to another HINT and the shape rules then match THAT,
     which is `server/tcg_export.py:match_sets`'s rule zero and cannot be expressed over a
     flattened list. The suggestions are still the concatenation — see `hintSuggestions`. */
  /* The games whose set list this app's own server did not answer. Kept apart from `tcgSets`, which is
     a cache: a failed list is asked for again, and is never blamed on TCGplayer. */
  const [setsFailed, setSetsFailed] = useState<Record<string, boolean>>({})
  const loadSets = useCallback(
    /* `again`: the list held is one that came back with a reason, and the person asks for it once more. */
    (forGame: string, again = false) => {
      if (!forGame || (!again && tcgSets[forGame] !== undefined)) return
      void getTcgSets(forGame)
        .then((answer) => {
          setSetsFailed((prev) => ({ ...prev, [forGame]: false }))
          setTcgSets((prev) => ({
            ...prev,
            [forGame]: {
              sets: answer.sets.map((row: { name: string }) => ({ name: row.name })),
              aliases: answer.aliases ?? {},
              reason: answer.reason,
              message: answer.message ?? null,
            },
          }))
        })
        .catch(() => setSetsFailed((prev) => ({ ...prev, [forGame]: true })))
    },
    [tcgSets],
  )
  // EMPTY, not ['normal']. See NO_CLAIM_LABEL above: the default has to be "the operator
  // has said nothing", or D3's rungs 2 and 3 are dead for every card this rig ever sees.
  // A SET since the amendment of 2026-08-23 — any number of members is legal, including all
  // of them, and toggling the last one off IS the clear, exactly as the rarity claim beside
  // it behaves. That sameness is D3's stated point, not a coincidence of implementation.
  const [finish, setFinish] = useState<FinishClaim>(() => [...restored.finish])

  /* D23's stack claim: which of the chosen game's rarities this pre-sorted stack may hold.
   * Empty is NO CLAIM — the wire omits the key, the sidecar records nothing, and the ladder
   * walks exactly as it did before the field existed. Any number of members is legal,
   * including all of them; toggling the last one off IS the clear, so the control needs no
   * separate reset. Restored from `sessionStorage` (D27) and validated against the registry
   * by the effect beside the finish one, exactly as the finish claim is. */
  const [rarityClaim, setRarityClaim] = useState<string[]>(() => [...restored.rarityClaim])

  /* WHICH FIELD IS OPEN, or null for the all-at-rest column. One id rather than a set —
   * pass D's one-field-open rule enforced by the shape of the state. Session-only and
   * deliberately not persisted: an open picker is a moment, not a claim. */
  const [openField, setOpenField] = useState<FieldId | null>(null)

  /* THE RIG PANEL'S OWN DISCLOSURE — Game, Camera, Rotation and Trigger folded away once a box
   * is picked, because those four are set once when the rig is set up and read afterward
   * ("the rig, set once ... then read"), and re-showing all four every sitting is the same
   * "explain twice" cost the box list and the sections editor already avoid. `restored.box`
   * is the SAME `banchi.capture.setup` document D142 already reads (no new key, per the
   * owner's framing) — a browser that remembers a box from a prior sitting starts folded, and
   * a browser that has never chosen one starts open, because the fields have to be visible to
   * choose the first time. Once a box is picked THIS sitting, the panel folds on its own
   * unless the operator has already touched the disclosure by hand — `rigTouched` is what
   * keeps a manual re-open from being immediately re-closed the next render. */
  const [rigOpen, setRigOpen] = useState(restored.box === null)
  const rigTouched = useRef(false)
  /* THE BACKGROUND READER'S SWITCH is a store row, not a device key: it is a fact about this store.
     It is read once on mount, so the head's counter shows with the rig folded, and written by the person pressing the row. */
  const [sweepOn, setSweepOn] = useState<boolean | null>(null)
  const [sweepBusy, setSweepBusy] = useState(false)
  const [sweepDown, setSweepDown] = useState(false)
  /* A FAILED READ RETRIES ON THE POLL'S IDLE CADENCE, and a press on the "Unavailable" row asks again at once:
     the switch never waits on the state it would recover. */
  const { refresh: rereadSweep } = usePoll<MatchSweep>({
    fn: () => getMatchSweep(),
    onData: (answer) => {
      setSweepDown(false)
      setSweepOn(answer.on)
    },
    onError: () => setSweepDown(true),
    liveMs: 20_000,
    idleMs: 20_000,
    enabled: sweepOn === null,
  })
  const flipSweep = () => {
    if (sweepOn === null) {
      rereadSweep()
      return
    }
    setSweepBusy(true)
    setMatchSweep(!sweepOn)
      .then((answer) => setSweepOn(answer.on))
      /* A FAILED PRESS SAYS SO, and the row then shows what the store holds, since a lost reply may have
         written it. When that read fails too, the row is unread and the poll above asks again. */
      .catch(async (err: unknown) => {
        const held = await getMatchSweep()
          .then((answer) => answer.on)
          .catch(() => null)
        setSweepOn(held)
        const shows = held === null ? 'The switch shows what the store holds once the store answers.' : 'The switch shows what the store holds now.'
        toast(noAnswerToast(err, () => unconfirmedWrite('Background Match change', shows)))
      })
      .finally(() => setSweepBusy(false))
  }
  useEffect(() => {
    if (rigTouched.current) return
    if (box !== null) setRigOpen(false)
  }, [box])

  const [boxEntry, setBoxEntry] = useState('')

  
  const [boxRecords, setBoxRecords] = useState<BoxRow[]>([])
  /* The rows on screen now, for a write that reads one after an await. */
  const boxRecordsRef = useRef(boxRecords)
  boxRecordsRef.current = boxRecords
  /* The box list was not read: the Box field says so and asks again. */
  const [boxesFailed, setBoxesFailed] = useState(false)
  const [boxesAsk, setBoxesAsk] = useState(0)

  const asksRef = useRef(0)
  const nextAsk = useCallback(() => (asksRef.current += 1), [])
  /* Every box row the store answers with comes in here, stamped with when it was asked for; a write's answer is
   * stamped when it lands. A row asked for before the one on screen is older, and is not taken. `whole` is the
   * full list, which also drops the older rows of the boxes it does not name. */
  const takeBoxes = useCallback((rows: readonly BoxRecord[], asked: number, whole = false) => {
    setBoxRecords((prev) => {
      const held = new Map(prev.map((entry) => [entry.box, entry]))
      const taken = rows.map((row) => {
        const now = held.get(row.box)
        return now !== undefined && (now.asked ?? 0) > asked ? now : { ...row, asked }
      })
      const named = new Set(rows.map((row) => row.box))
      // A full list keeps an unnamed box only where its row was taken after the list was asked for.
      const kept = prev.filter((entry) => !named.has(entry.box) && (!whole || (entry.asked ?? 0) > asked))
      if (whole && kept.length === 0) return taken
      return [...kept, ...taken].sort((left, right) => left.box - right.box)
    })
  }, [])
  const aheadRef = useRef<PickAhead | null>(null)

  /* D58, THE R1D FIX: `on_hand` is a fact off `GET /boxes`, fetched once on mount and
   * again only when the Box field opens or closes, a box is created, or a divider goes in
   * — never on a capture, an undo or a remove. Those three DO change on-hand, and nothing
   * else told this screen so, so `newCardNumber` below kept answering the same number for
   * every capture in a sitting. Each of the three write handlers now calls this with the
   * server's own fresh count — never client arithmetic on a number the server can (and
   * now does) say outright. A box `GET /boxes` never listed (known only from `/status`)
   * is left alone: patching a record that does not exist would invent one with every
   * other field guessed, and the next `GET /boxes` still corrects it. */
  const patchOnHand = useCallback((forBox: number, onHand: number) => {
    setBoxRecords((prev) =>
      prev.map((record) => (record.box === forBox ? { ...record, on_hand: onHand } : record)),
    )
  }, [])

  /* THE SAME PATCH, ONE LEVEL DOWN — a captured-into section's own `count`, so every "next card N"
   * on the screen moves with every capture. `sections_detail` is otherwise only refreshed by
   * `GET /boxes` (mount, a field open/close, a box creation, a divider), never by a capture. */
  const patchSectionCount = useCallback((forBox: number, div: string, delta: number) => {
    // A card that left the box moves the numbers behind it, so the held pick's next card is not known.
    if (delta < 0 && aheadRef.current?.box === forBox) aheadRef.current = { ...aheadRef.current, next: null }
    setBoxRecords((prev) =>
      prev.map((record) => {
        if (record.box !== forBox) return record
        const patched = spanAt(record.sections_detail, div)
        if (patched === undefined) return record
        return {
          ...record,
          sections_detail: record.sections_detail.map((span) =>
            span.section === patched.section ? { ...span, count: span.count + delta } : span,
          ),
        }
      }),
    )
  }, [])

  /* WHETHER `GET /boxes` HAS ACTUALLY ANSWERED, which `boxRecords` cannot say: `[]` is both
     the starting value and what a store with no boxes returns. Only the restored-box check
     reads it, and only because judging a restore against a list that has not arrived would
     clear a good box on every slow fetch. */
  const [boxesSeen, setBoxesSeen] = useState(false)
  /* The newest read a held pick waits on brought nothing back: the Section row says so and asks again. */
  const [pickReadFailed, setPickReadFailed] = useState(false)

  /* How many box reads are out: Ask again stays drawn and busy while one is. */
  const [boxReads, setBoxReads] = useState(0)

  /* THE WHOLE BOX LIST, READ. A failed read keeps the rows on screen. `wanted` is false once the caller no longer
     wants the answer. Answers the rows it read, or nothing. */
  const readBoxes = useCallback(
    async (wanted: () => boolean = () => true) => {
      setBoxReads((n) => n + 1)
      try {
        const asked = nextAsk()
        const answer = await getBoxes()
        if (!wanted()) return
        takeBoxes(answer.boxes, asked, true)
        setBoxesSeen(true)
        setBoxesFailed(false)
        setPickReadFailed(false)
        return answer.boxes
      } catch {
        // The field degrades to numbers. `boxesSeen` stays false on purpose — a restored box must
        // never be judged against a list that did not arrive.
        if (!wanted()) return
        setBoxesFailed(true)
        setPickReadFailed(true)
      } finally {
        setBoxReads((n) => n - 1)
      }
    },
    [nextAsk, takeBoxes],
  )

  /* WHY THE RESTORED BOX WAS LET GO OF, if it was. Separate from `boxNote` on purpose: that
     one explains ONE REJECTED ENTRY and is cleared by every change of `openField`, including
     the change this check itself makes — so a restore message written into it would be wiped
     by the very act of opening the field to show it. This is about the arrival, and it lives
     until a box is chosen. */
  const [restoreNote, setRestoreNote] = useState<string | null>(null)

  /* WHICH BOXES THIS BROWSER HAS REACHED FOR, newest first, shared with `#/inventory`'s rail
     (D142). Read once into state and advanced by `touchBox`'s return value
     rather than re-read after every write — `BoxBrowse.tsx` does the same, and it is what keeps
     the order from depending on a second round trip through `localStorage`. */
  const [recency, setRecency] = useState<ReadonlyMap<number, string>>(storedBoxRecency)

  
  const [game, setGame] = useState<string | null>(restored.game)
  /* C10's product claim, and it behaves exactly like `game` above: session state, resent
   * with every capture, written to the record and the sidecar, correctable afterwards on the
   * card that got it wrong. `null` is NO CLAIM and is never defaulted to `booster` — being
   * right most of the time is precisely the problem, because the times it is wrong a $1.50
   * Pokemon Center ETB code leaves in a penny lot and nobody finds out. The Codes screen
   * counts unclaimed codes and refuses to put them in either lane for the same reason. */
  const [product, setProduct] = useState<string | null>(restored.product)

  /* The note on the LAST capture, and this is the only control on the screen that writes to
   * a card other than the one about to be photographed. `noteBusy` is deliberately separate
   * from `busy`: `busy` gates the shutter and counts swallowed trigger fires, and a save
   * that blocked the trigger would drop feeder cards while somebody typed. */
  const [noteDraft, setNoteDraft] = useState('')
  const [noteBusy, setNoteBusy] = useState(false)
  const [noteSaved, setNoteSaved] = useState<(Note & { done: boolean }) | null>(null)
  /* What the note field last agreed with the store on: nothing on a new card, the text after Save note.
   * A draft that differs from it is not saved. `noteField` counts the field's resets, so an answer that
   * arrives after one says nothing about the field on screen. */
  const [noteStored, setNoteStored] = useState('')
  const noteField = useRef(0)

  // The server's own high-water mark per box, from GET /status. Display only — the docstring
  // on `Inventory.next_index` says so, and the allocator takes no index for exactly that
  // reason. Kept current locally rather than refetched after every capture: a round trip per
  // card at a rig that fires every few seconds buys nothing a reload cannot fix.
  const [nextIndex, setNextIndex] = useState<Record<string, number>>({})
  const [statusNote, setStatusNote] = useState<Note | null>(null)

  const [shots, setShots] = useState<Shot[]>([])
  const [halt, setHalt] = useState<Halt | null>(null)
  /* The stop on screen now, for the answer to a photo that was sent before it. */
  const haltNow = useRef<Halt | null>(null)
  haltNow.current = halt
  const haltRef = useRef<HTMLElement>(null)
  /* Display only. When a halt lands the keyboard goes to its first step (`data-first`), else to Resume —
   * `role="alert"` already speaks it; this is for the hands. The halt is an overlay over the viewfinder, out of
   * the flow (CaptureScreen.css, D313). From 768 it scrolls with the page, so it is scrolled into view here
   * where it is off screen. Below 768 it is fixed and already on screen. */
  useEffect(() => {
    if (halt === null) return
    const node = haltRef.current
    if (node === null) return
    /* A read of the box makes the stop anew, so this runs again for one stop. It never takes the keyboard
     * from a field he is typing in, nor moves it once it is inside the stop. */
    const held = document.activeElement
    if (!isEditableTarget(held) && !node.contains(held)) {
      const first = node.querySelector<HTMLButtonElement>('[data-first]:not(:disabled)')
      const press = first ?? node.querySelector<HTMLButtonElement>('.capture-resume:not([data-none])')
      press?.focus({ preventScroll: true })
    }
    node.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [halt])
  const [busy, setBusy] = useState(false)
  // `position` is the rendered label of what was deleted, shown separately from `text` so it
  // can carry the utility face inside a body sentence. Null on a refusal, where the whole
  // message is the server's own and names its own position.
  // `did` and `want` are 1 and 1 for the ordinary press and differ only for a walk-back that
  // stopped early — the one outcome the operator cannot see for themselves, because the
  // cards that went and the cards that did not both leave the list.
  const [undoNote, setUndoNote] = useState<
    (Note & {
      done: boolean
      position: string | null
      did: number
      want: number
      /* UN-2's "built on" fix-after (undo.md 11.1's own table row for Capture): Inventory
       * deletes the card. Set only when the refusal's own code is `capture_built_on`
       * — the sitting the failing card belongs to has already ended (the 30-minute gap
       * closed it, or the card was moved) — and it names the card the fix-after link opens.
       * Null otherwise, including for every other refusal, which keeps its plain sentence. */
      builtOn?: CardAim | null
      /** The move that stands above the card `U` or a remove reached for, while its undo still goes
       *  through. "Undo Move" takes it back from here: Inventory keeps a move's Undo only while it stays open. */
      moveInTheWay?: CardAim | null
      /** The note of a remove that went through: it says which labels changed. */
      answersRemove?: boolean
      /** The note's height at an Undo Move press, kept by its answer so no press below comes under the pointer. */
      held?: number
    }) | null
  >(null)
  const undoNoteRef = useRef<HTMLParagraphElement>(null)
  /* A note that is not done answers a press, as the note of a remove does, and under a long strip it opens
   * below the fold. The strip's last element is the note, or the press under it, so that one comes into view. */
  const recentRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (undoNote === null || (undoNote.done && undoNote.answersRemove !== true)) return
    recentRef.current?.lastElementChild?.scrollIntoView({ block: 'nearest' })
  }, [undoNote])
  /* SECTION 6'S GRANULARITY: A SEPARATE PRESS BESIDE `U`, NOT INSTEAD OF IT. `undoBack` above
   * always deletes the newest of a box (`undoCapture`) and walks newest-first; this is D10
   * ruling 1's other route (`removeCardInPlace`), aimed at any row the strip still shows, and
   * it moves every higher card in the same box down one index rather than refusing to touch
   * one behind the newest. `removeConfirm` is the target a dialog is open over — null closes it. The
   * note shares `undoNote`'s shape and paragraph: both are the strip reporting on itself, and
   * a second note region one row down would say the same thing twice in two places. */
  const [removeConfirm, setRemoveConfirm] = useState<UndoTarget | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  /* THE SLOT NONCE IS PER SLOT. A capture or an undo rewrites one slot, so it stamps that slot
   * only (`stampSlot`) and every other thumbnail keeps its URL and its cached bytes. `revision`
   * moves only for a mid-box remove, which shifts every higher slot's bytes. */
  const [revision, setRevision] = useState(0)
  const [slotStamps, setSlotStamps] = useState<Record<string, number>>({})
  const stampSlot = useCallback((box: number, index: number) => {
    setSlotStamps((prev) => ({ ...prev, [`${box}/${index}`]: (prev[`${box}/${index}`] ?? 0) + 1 }))
  }, [])
  const slotNonce = (box: number, index: number): string => nonceOf(slotStamps, revision, box, index)
  /* Bumped on every capture the server answered, and only then: the viewfinder flashes
   * on it. Undo bumps `revision` (the photo URL must change) and never this. */
  const [flash, setFlash] = useState(0)
  /* The Last capture photo that would not load, by its address. */
  const [brokenPhoto, setBrokenPhoto] = useState<string | null>(null)

  
  const [sectionNote, setSectionNote] = useState<
    (Note & {
      done: boolean
      /** The section an S that landed made. */
      place: Named | null
      /** THE OWNER'S HAND IS ON A MIDDLE SECTION'S DIVIDER, NOT THE END OF THE BOX (Q1, D-
       *  sections-are-sub-boxes). Every later section moved up one ordinal, and no card
       *  number in any of them changed — the sentence names the range that shifted. Null
       *  for the ordinary S at the back, which renumbers nothing. */
      renumbered: { from: number; to: number } | null
      /** A normal no-op (an empty section), drawn quiet rather than as an error. */
      quiet?: boolean
      /** The empty last section a box change took out, and the box it was in (D10).
       *  `back` is true only where `S` there would put it back. */
      removed?: { section: number; box: string; back: boolean }
      /** No section was started, for a card ahead of it: `held` unsaved, `lost` not recorded, `retaken`
       *  photographed again by a section stop's answer, `captured` once a card has saved there since `lost`.
       *  Its sentence is written at render, from what is true then. */
      cardAhead?: 'held' | 'lost' | 'retaken' | 'captured'
      /** A card pressed behind this S was not sent. The words for it are written at render, with the count then. */
      cardBehind?: boolean
      /** A card was saved in that box without this S. The note then says that, not which cards wait. */
      savedSince?: boolean
      /** Why no section was started. A refused S wrote nothing. One with no answer may have written its divider,
       *  so no line says to press S again. A stopped one waits for a section to be chosen. */
      failed?: 'refused' | 'unanswered' | 'stopped'
      /** For an S with no answer: the counted cards that passed before it, so they belong in the old section. */
      before?: number
      /** For an S with no answer: the section it was pressed in. */
      from?: Spot
      /** Another box was picked while this S was out. */
      left?: boolean
      /** The section an S that landed closed. */
      closed?: Named | null
      /** How many presses of S in a row got these words. Unset for the first. */
      times?: number
      /** For an S with no answer: the store has said since that the section is there. */
      started?: boolean
      /** S was pressed with a section stop up, or raised it, or found the pick gone. That S is owed like any other,
       *  so the line stays after the stop is answered. Its sentence is written at render. */
      atStop?: boolean
      /** S found the pick gone. The line asks for a section until one is chosen. */
      gone?: 'ask' | 'chosen'
    }) | null
  >(null)
  /* Cards that passed behind an S that started no section, sent or not. None was saved. The count outlives the next
   * press of S, `Set aside` and a card saved without that S: each of them goes behind that divider until an S lands
   * or the box changes. */
  const [behindS, setBehindS] = useState(0)
  const behindSRef = useRef(0)
  behindSRef.current = behindS
  /* The S that started no section: its box, and the last card pressed when the screen said so. A card pressed later
   * and saved there goes on without that S. `ahead`: how many cards the note asks for first, so those do not count.
   * `spare`: saves still to come that are in no count, of a lost card or one a stop's answer photographs. `took`:
   * the saved cards taken for asked ones, so an undo asks again. `taking`: a stop's answer is photographing one. */
  const owedSRef = useRef<{ box: number; after: number; ahead: number; spare: number; took: Took[]; taking?: boolean } | null>(null)
  /* A card that passes in `onBox` now goes behind an S: cards are counted behind one already, or one is owed there
   * with none behind it yet. */
  const sOwedIn = useCallback((onBox: number | null) => behindSRef.current > 0 || owedSRef.current?.box === onBox, [])
  /* Set while some of the cards counted on screen may be saved already, so the lines ask only for those not fed:
   * an S has since caught up with them, or a card saved after an S that started none may be one of them. */
  const [caughtUp, setCaughtUp] = useState(false)
  /* What had passed when the S now owed was pressed, so is in front of its divider: `all` the cards on screen or
   * held by a stop, the `stalls` among them, and the `stop`'s own. `refused`: the stop's refused card is in that
   * last count already. `from`: the section the next card went to at that press. */
  const [atS, setAtS] = useState({ all: 0, stalls: 0, stop: 0, refused: false, from: NO_SPOT })
  const atSRef = useRef(atS)
  atSRef.current = atS
  /* Where the next card goes, and where each counted card went, in the order they passed. Written by the render. */
  const spotRef = useRef(NO_SPOT)
  const countedInRef = useRef<Spot[]>([])
  /* The entry there of the card that a section stop refused, and that card's press. */
  const refusedSpotRef = useRef<{ press: number | undefined; spot: Spot } | null>(null)
  /* Counted cards whose box saved a card after they passed, so each may be stored by now. */
  const maybeSavedRef = useRef(new WeakSet<Spot>())
  /* Counted cards of a box left after an S with no answer: the pick there may be another, so the line names their section. */
  const byNumberRef = useRef(new WeakSet<Spot>())
  /* Counted cards that passed behind a divider the box does not hold: its S never landed before the box was left,
   * or leaving the box took its empty section out. No section number is theirs. */
  const strandedRef = useRef(new WeakSet<Spot>())
  /* The cards behind the S owed on the box on screen: `total`, and `spots`, those still counted. Written by the render. */
  const behindNowRef = useRef<{ total: number; spots: readonly Spot[] }>({ total: 0, spots: [] })
  /* The landed S of each box, by its number. Its step waits while another box is on screen. */
  const [landedIn, setLandedIn] = useState<Readonly<Record<number, Landed>>>({})
  const landed = box === null ? null : (landedIn[box] ?? null)
  const setLanded = useCallback((of: number, next: (was: Landed | null) => Landed | null) => {
    setLandedIn((held) => inBox(held, of, next))
  }, [])
  /* What each box still owes after `Set aside`, by its number. */
  const [keptIn, setKeptIn] = useState<Readonly<Record<number, Kept>>>({})
  const setKept = useCallback((of: number, next: (was: Kept | null) => Kept | null) => {
    setKeptIn((held) => inBox(held, of, next))
  }, [])
  /* The kept cards saved since, by that save's id: an undo of the save asks for the card again. */
  const fedRef = useRef(new Map<string, Fed>())
  /* A DIVIDER WAS TAKEN OUT OF `of`, by `U` (`undone`) or by leaving the box. No card is from before it, so what stood
   * before its S stands again. A card that passed behind it is in the section before, `before`. */
  const dropDivider = useCallback((of: number, div: string, before: SectionDetail | undefined, undone: boolean) => {
    const gone = (spot: Spot) => rejoined(spot, of, div, before)
    /* Leaving the box took the divider out, and the section before holds cards: a card that passed behind it, fed
     * there now, files in front of the divider. So it still goes after a Section press. */
    const stranded = (spot: Spot) => !undone && spot.box === of && spot.div === div && (before?.count ?? 0) > 0
    countedInRef.current = countedInRef.current.map((spot) => {
      const now = gone(spot)
      if (stranded(spot)) strandedRef.current.add(now)
      return now
    })
    setLanded(of, (prev) => withoutDivider(prev, div))
    // Two boxes can hold one key, and a set-aside card of another box keeps its step.
    setKept(of, (prev) => {
      if (prev === null) return null
      const after = prev.after.map((spot) => (spot === null || stranded(spot) ? null : gone(spot)))
      if (prev.to?.div !== div) return { ...prev, next: prev.next && gone(prev.next), after }
      // `U` takes the first S back, and the step of the cards from before it goes with it. Under a later S, a card
      // was owed before that S, so the step stays.
      if (undone && prev.olds.length > 0 && prev.owedBefore !== true) return null
      // Else each card is still owed in its section, and no words may name the S that went.
      return { ...prev, olds: [], after: [...prev.olds, ...after], to: null, next: null, later: true }
    })
  }, [setKept, setLanded])
  /* The note cell's height at its `Done` press, held so that nothing under it moves up beneath the pointer. */
  const sectionCellRef = useRef<HTMLDivElement>(null)
  const [doneHeld, setDoneHeld] = useState<number | null>(null)
  /* The counted cards from before a landed S, written by the render: a save asks whether it may be one of them. */
  const landedOpen = useRef<Spot[]>([])
  /* A new object for each press that changed the section, so an S still out can tell that one came after it. */
  const pickedRef = useRef<{ box: number; div: string | null } | null>(null)
  const [sectionBusy, setSectionBusy] = useState(false)
  /** Captures saved since this box was chosen, and whether 10 seconds have passed since the last one.
   *  A capture sets the first and clears the second, so the ask comes back at the next pause. */
  const [captureTick, setCaptureTick] = useState(0)
  const [askPauseRan, setAskPauseRan] = useState(false)
  /** Where Not Now was pressed: the box, the section and the count then. */
  const [askSnooze, setAskSnooze] = useState<{ box: number; section: number; count: number } | null>(null)

  /* UN-15: A DIVIDER'S OWN UNDO, "WHILE NO CARD IS BEHIND IT". `closeSection` takes that one
   * divider back out BY ITS OWN KEY (`div`, `ux/divider-fix`'s keyed route, now required —
   * see `server.ts:closeSection`) — never only the box's last one, because an S in the middle
   * no longer puts its divider there. This is set ONLY when the response actually carried a
   * `sections_detail[].div` — an older server or a fixture that predates the field leaves no
   * key to undo by, and `U` then falls through to the ordinary capture undo instead of trying
   * a route that would refuse `div_required`. `at` is when the divider was opened, compared
   * against the newest shot's own `at` (`sitting`, D164's stack) so `U` reaches whichever
   * write is actually the newest — a capture into ANOTHER box after this one opened does not
   * touch it, because a divider is a fact about ONE box (D10) and `doCapture` clears this only
   * when the capture lands in the SAME box, which is "built on" in the plan's own words
   * (11.1). */
  /* THE RE-REVIEW'S FINDING 4 (2026-09-26): A REF, NEVER STATE — nothing here renders, so
   * there is no reason to pay for a re-render on every S/U, and a `useState` would tempt the
   * exact bug this fix removes. A `useLayoutEffect` re-points `fireUndoRef` before PAINT, but
   * a paint only follows a COMMIT, and a commit only follows React deciding to process a
   * `setState` — there is a real gap between "the S's network response landed" and "the next
   * render committed", and a keydown can land inside it. `--repeat-each 20` on the old
   * state-plus-layout-effect fix failed 3 of 20 for exactly this reason: `doUndo` fell through
   * to `undoBack(1)`, deleting a real card instead of closing the divider S had just opened.
   *
   * This ref is written SYNCHRONOUSLY, the instant each fact is known, with no render in
   * between — a plain JS assignment, not something React schedules. `doUndo` reads
   * `pendingDividerRef.current` directly, so there is no commit for a keydown to race. */
  const [restoredDivider] = useState(readSessionDivider)
  const pendingDividerRef = useRef<PendingDivider | null>(restoredDivider)
  /** The one writer: ref first, session store second, never one without the other. */
  const setPendingDivider = useCallback((value: PendingDivider | null) => {
    pendingDividerRef.current = value
    writeSession(SESSION_KEYS.pendingDivider, value === null ? null : JSON.stringify(value))
  }, [])

  /** THE DEVICE-MEMORY KEY FOR THIS BOX'S PICK — `bid` where the store gave one (D145/D153),
   *  because a box NUMBER is reused and a `bid` never is; the box number itself where it did
   *  not, which is the same fallback `CaptureSetup.bid` already reads as "no id to give". */
  const sectionPickKey = useCallback(
    (forBox: number, bid: number | null) => (bid !== null ? `bid:${bid}` : `box:${forBox}`),
    [],
  )
  /* A delete of the box's newest card can move a divider down. What is held under its old key follows it: `U`'s aim,
   * the counted cards, the landed and kept steps, the note's sections and the strip. Then the box is read again, and
   * the section pick follows under the box's new layout token. */
  const followDividers = useCallback(
    async (of: number, moved: readonly DividerMove[] | undefined) => {
      if (moved === undefined) return
      const left = boxRecordsRef.current.find((record) => record.box === of)
      const now = (div: string) => moved.find((move) => move.from === div)?.to ?? div
      // One new entry for one old, whoever holds it, and the marks on a card go with it.
      const made = new Map<Spot, Spot>()
      const spot = (was: Spot): Spot => {
        let next = made.get(was)
        if (next === undefined) {
          const div = was.box === of && was.div !== null ? now(was.div) : was.div
          next = div === was.div ? was : { ...was, div }
          for (const marked of [maybeSavedRef, byNumberRef, strandedRef]) if (marked.current.has(was)) marked.current.add(next)
          made.set(was, next).set(next, next)
        }
        return next
      }
      const landedNow = (was: Landed): Landed => ({
        ...was,
        from: spot(was.from),
        to: spot(was.to),
        earlier: was.earlier && landedNow(was.earlier),
      })
      const keptNow = (was: Kept): Kept => ({
        ...was,
        olds: was.olds.map(spot),
        after: was.after.map((entry) => entry && spot(entry)),
        from: spot(was.from),
        to: was.to && spot(was.to),
        next: was.next && spot(was.next),
      })
      const span = (was: SectionDetail): SectionDetail => (was.div == null ? was : { ...was, div: now(was.div) })
      const named = (was: Named): Named => {
        if (was.box !== of) return was
        const spans = was.spans.map(span)
        return { ...was, spans, span: spans[was.spans.indexOf(was.span)] ?? span(was.span) }
      }
      const pending = pendingDividerRef.current
      if (pending !== null && pending.box === of)
        setPendingDivider({ ...pending, div: now(pending.div), priorDiv: pending.priorDiv && now(pending.priorDiv) })
      countedInRef.current = countedInRef.current.map(spot)
      setLandedIn((held) => Object.fromEntries(Object.entries(held).map(([at, was]) => [at, landedNow(was)])))
      setKeptIn((held) => Object.fromEntries(Object.entries(held).map(([at, was]) => [at, keptNow(was)])))
      fedRef.current.forEach((fed, id) => fedRef.current.set(id, { ...fed, step: keptNow(fed.step), spot: spot(fed.spot) }))
      setAtS((prev) => ({ ...prev, from: spot(prev.from) }))
      setSectionNote(
        (note) =>
          note && {
            ...note,
            from: note.from && spot(note.from),
            place: note.place && named(note.place),
            closed: note.closed && named(note.closed),
          },
      )
      setShots((prev) =>
        prev.map((shot) =>
          shot.card.box !== of || shot.card.section_div == null
            ? shot
            : { ...shot, card: { ...shot.card, section_div: now(shot.card.section_div) } },
        ),
      )
      const read = (await readBoxes())?.find((record) => record.box === of)
      if (left === undefined || read === undefined) return
      /* The new token is taken only where this move is all that changed the dividers. After any other change the
       * pick stays under its old token, and the next press finds it gone. */
      const keys = (spans: readonly SectionDetail[] = []) => spans.map((entry) => entry.div).join()
      if (keys(left.sections_detail?.map(span)) !== keys(read.sections_detail)) return
      const key = sectionPickKey(of, left.bid ?? null)
      const stored = storedSectionPicks()[key]
      if (stored === undefined || stored.token !== (left.layout_token ?? null)) return
      const div = now(stored.div)
      rememberSectionPick(key, { ...stored, div, token: read.layout_token ?? null })
      if (boxNowRef.current === of) setSelectedDiv((pick) => (pick === stored.div ? div : pick))
    },
    [readBoxes, sectionPickKey, setPendingDivider],
  )
  /* THE SAME FINDING'S OTHER HALF: A U PRESSED WHILE AN S IS STILL IN FLIGHT MUST NEVER FALL
   * THROUGH TO `undoBack` — that deletes a real card, and there is no capture yet for a
   * divider that has not finished opening to be "built on". `doSection` sets this to its own
   * in-flight promise before its first `await`, and clears it in its `finally`; `doUndo` awaits
   * it first, so a keydown that lands mid-request waits for the S to answer (successfully or
   * not) rather than guessing what it will do. */
  /* It resolves to where the next card goes once the divider is written, or null when nothing was.
     A card pressed while it is out waits for it, so it lands behind the new divider. */
  const sectionInFlightRef = useRef<Promise<(Aim & { box: number }) | null> | null>(null)
  /* From a refusal of the aimed section until the person answers its halt, nothing is captured and no
     divider is written. It is set at the refusal itself, before the halt has rendered. */
  const sectionStopRef = useRef(false)
  /* Cards pressed so far, and the S now waiting on the ones pressed before it. A card that fails (no frame,
   * or the section refused it) stops that S only when it was pressed before the S. An S that got no answer
   * stays here: the cards that the dispenser deals behind it wait until an S lands, the store says that its
   * section is there, another section is picked, the box changes or the page reloads. A card fed by hand, or
   * fired by motion with the dispenser not dealing, is sent, and the note says where it may be. */
  const pressRef = useRef(0)
  const sectionWaitRef = useRef<{
    upTo: number
    failed: boolean
    dropped: boolean
    box: number
    /** The newest pick when S was pressed. */
    picked: { box: number; div: string | null } | null
    /** A card was pressed behind this S: in its box, with no other section picked since. */
    cardBehind: boolean
    /** This S, or an earlier one of this box, got no answer: its divider may or may not be written. */
    unconfirmed: boolean
  } | null>(null)
  const cardNotRecorded = useCallback((press: number) => {
    const waiting = sectionWaitRef.current
    if (waiting !== null && press <= waiting.upTo) waiting.failed = true
  }, [])
  /* The newest capture answer that moved a box's layout token: where its card went, under the new token. */
  const rekeyRef = useRef<(Aim & { box: number }) | null>(null)

  // The position a replayed capture came back with, or null. Set only when the server
  // answers `created: false` — see the capture path below for why that is the payoff of
  // holding the capture id rather than a curiosity.
  const [replayed, setReplayed] = useState<string | null>(null)

  /* Which trigger is behind the seam. SESSION-ONLY, never persisted — deliberately unlike
   * the camera choice and the rotation chip, both remembered per device. A remembered
   * camera cannot take a photo on its own; a remembered MOTION mode arms an automatic
   * shutter on page load, pointed at whatever happens to be in front of the lens, with
   * nobody having asked for it this session. Arming the trigger is starting the run, so it
   * is an act, not a setting. */
  const [triggerMode, setTriggerMode] = useState<TriggerMode>('manual')

  // The machine's own counters and live signal, for the HUD. Null until the first frame
  // reaches the machine, which is also the "is it actually seeing anything" indicator.
  const [motionDiag, setMotionDiag] = useState<HudDiag | null>(null)
  /* WHICH CARD IS AT THE LENS. The mark moves with everything that can put another card there: a motion fire
   * (taken or declined), a START the dispenser sent, a change of trigger (nothing watches the stand while
   * motion is off) and a stall. A refused card is taken again only while the mark is the one of its press. */
  const lensRef = useRef(0)
  const stalledRef = useRef(0)
  stalledRef.current = motionDiag?.stalled ?? 0
  const lensMark = useCallback(() => `${lensRef.current}/${stalledRef.current}`, [])
  /* STALLS THE OPERATOR HAS ALREADY BEEN TOLD ABOUT AND SPENT. `stalled` is a total and
   * totals do not say "this is happening right now" — the lesson `noCardRun` is the receipt
   * for, and the reason the halt banner's count is per accounting period rather than per
   * session (spec §3). A stall is a card that went past the lens with no photograph, so the
   * sentence below stands until the operator says they have set those cards aside, and then
   * it starts again from zero. Not persisted and reset on arming, like every other counter
   * this screen keeps about a machine. */
  const [stallsSpent, setStallsSpent] = useState(0)
  /* Cards the screen declined and nobody has set aside yet. Apart from `swallowed`, which a pause
     zeroes: the word about a card with no photo stays until the person answers it. */
  const [declined, setDeclined] = useState(0)
  const declinedRef = useRef(0)
  declinedRef.current = declined
  /* The stalls on screen now, for the mode switch to carry. Written by the render that draws them. */
  const stallsOpen = useRef(0)
  /* Those of them behind an owed S, and the cards a stop now holds. Written by the render too. */
  const stallsBehindOpen = useRef(0)
  const passedOpen = useRef(0)
  /* Whether a card waits on the owed S, and whether the stop's answer takes its card again. From the render too. */
  const behindOpen = useRef(false)
  const retakesOpen = useRef(false)
  /* A card that the note or a kept step asked for is taken back, so it is asked for again. */
  const askAheadAgain = useCallback((target: UndoTarget) => {
    const owed = owedSRef.current
    const id = target.captureId ?? `${target.box}/${target.index}`
    const fed = fedRef.current.get(id)
    if (fed !== undefined) {
      fedRef.current.delete(id)
      const { step, list, spot } = fed
      setKept(step.box, (was) => {
        const held = was ?? { ...step, olds: [], after: [], later: true }
        return list === 'olds' ? { ...held, olds: [...held.olds, spot] } : { ...held, after: [...held.after, spot] }
      })
    }
    const back = owed?.took.find((took) => took.id === id)
    if (owed === null || back === undefined) return
    owed.took.splice(owed.took.indexOf(back), 1)
    if (back.spare) owed.spare += 1
    owed.ahead += 1
    setSectionNote((note) =>
      note?.cardAhead === 'captured' || note?.cardAhead === 'retaken' ? { ...note, cardAhead: 'lost' } : note,
    )
  }, [setKept])
  /* Fires the SCREEN declined, by reason. The trigger's own suppressions (same card, empty
   * stand) live in the machine's counters; these are the seam's other half — the trigger
   * fired and the screen's guards ate it. Under a key that silence is fine, because the
   * finger that pressed is attached to someone watching the screen. Under a feeder it is
   * spec 5.5's exact failure: every entry here is a card that may have passed the lens
   * unrecorded, so the count is rendered loudly rather than kept as a curiosity. */
  const [swallowed, setSwallowed] = useState<{
    busy: number
    halted: number
    noBox: number
    notReady: number
    held: number
    /** No game it can capture as, or a section pick that went away. */
    blocked: number
  }>({ busy: 0, halted: 0, noBox: 0, notReady: 0, held: 0, blocked: 0 })

  /* A mode change starts a fresh accounting period. Arming builds a fresh machine, so a
   * HUD still showing the dead session's counters would render numbers no live machine
   * owns — and the swallowed counts belong to the run that swallowed them, not to the
   * session. Both zero together or the two halves of the readout desynchronise. */
  const switchTrigger = useCallback(
    (mode: TriggerMode) => {
      if (mode === triggerMode) return

      setTriggerMode(mode)
      setMotionDiag(null)
      lensRef.current += 1
      // The machine that counted the stalls goes with the mode, so the unanswered ones are carried.
      const stalls = stallsOpen.current
      stallsOpen.current = 0
      setDeclined((n) => n + stalls)
      setStallsSpent(0)
      // A stall behind an owed S stays behind it once it is carried.
      const behindStalls = stallsBehindOpen.current
      stallsBehindOpen.current = 0
      setBehindS((n) => n + behindStalls)
      setAtS((prev) => ({ ...prev, stalls: 0 }))
      // A stop that is still up keeps its count: the cards it counted are unrecorded until it is answered.
      const stopped = halt !== null || sectionStopRef.current
      setSwallowed((prev) => ({ busy: 0, halted: stopped ? prev.halted : 0, noBox: 0, notReady: 0, held: 0, blocked: 0 }))
      // The trace belongs to one armed session, exactly like the machine's own counters:
      // arming starts a fresh recording, disarming keeps the old one around so it can
      // still be saved after the run stops. The file says which machine recorded it.
      if (mode === 'motion') traceRef.current = new MotionTrace(DEFAULT_PARAMS, 'motion')
    },
    [halt, triggerMode],
  )

  /* D19's Tier-1 tuning instrument. A ref, not state: it takes ~30 writes a second and
   * nothing re-renders on its account — the HUD's frame counter already moves via the
   * throttled diagnostics. */
  const traceRef = useRef<MotionTrace | null>(null)

  /* The armed machine's own control surface — today only `rebaseline`. Null whenever motion
   * is not armed, which is exactly when the control below must not render. */
  const motionControls = useRef<MotionControls | null>(null)

  // Read synchronously inside the capture path. React state cannot serve here: two fires in
  // one tick — a key repeat, or a focused button activated by the same press — would both
  // read the stale `false` and send two photos of one card.
  const busyRef = useRef(false)

  
  const [leftUnsaved] = useState(readSessionCaptures)
  const captureNames = useRef(new Map(leftUnsaved.flatMap(({ id, name }) => (name === null ? [] : [[id, name] as const]))))
  const captureIdRef = useRef<string | null>(leftUnsaved[0]?.id ?? null)
  /* Saves out: captures whose frame is grabbed and whose answer has not come. `busyRef` covers only
   * the grab, so with the dispenser dealing one photo may be unsaved while the next is taken.
   * `unsavedIds` holds each such capture's id in capture order; `captureIdRef` (and the stored key)
   * is the OLDEST of them, the one a reload could still need to resend. `applyTail` makes answers
   * land in capture order even when saves return out of order. */
  const savesOut = useRef(0)
  const unsavedIds = useRef<string[]>(leftUnsaved.map(({ id }) => id))
  const heldSaves = useRef<HeldSave[]>([])
  /** The one answer to "is a photo held unsaved?": Capture, Start, Resume and Section all ask it. */
  const photoHeld = useCallback(() => heldSaves.current.length > 0, [])
  /* A press that would move a card or the place cards go, while a photo is held unsaved or (for a
   * write) still saving, says so and does nothing. `writes` false asks only about a held photo. */
  const refuseWhileSaving = useCallback(
    (writes = true) => {
      const refuse = (text: string) => {
        // `want: 0` draws no "Undid 0 of 1": nothing was tried.
        setUndoNote({ done: false, text, code: null, position: null, did: 0, want: 0 })
        return true
      }
      if (photoHeld())
        return refuse(
          haltCodeInfoOf(heldSaves.current[0]?.code)?.stuck
            ? 'A photo cannot be sent. Read the notice above.'
            : sectionStopRef.current || haltNow.current?.where === 'section'
              ? CHOOSE_FIRST
              : RETRY_FIRST,
        )
      if (!writes) return false
      if (busyRef.current) return true
      if (savesOut.current === 0) return false
      return refuse('A photo is still saving. Wait a moment, then press again.')
    },
    [photoHeld],
  )
  const [heldView, setHeldView] = useState<Array<{ id: string; label: string; code: string | null }>>([])
  const showHeld = useCallback(() => setHeldView(heldSaves.current.map(({ id, label, code }) => ({ id, label, code }))), [])
  const retryingRef = useRef(false)
  const applyTail = useRef<Promise<boolean>>(Promise.resolve(true))
  const dealingRef = useRef(false)
  const pickedSince = useCallback(
    (wait: { box: number; picked: { box: number; div: string | null } | null }) =>
      pickedRef.current?.box === wait.box && pickedRef.current !== wait.picked,
    [],
  )
  /* The S that a card fed now is behind: in its box, with no other section picked since it was pressed. An S that
   * has given up holds only what the dispenser deals. */
  const sectionAhead = useCallback(
    (at: number | null) => {
      const wait = sectionWaitRef.current
      if (wait === null || wait.box !== at || pickedSince(wait)) return null
      return sectionInFlightRef.current !== null || dealingRef.current ? wait : null
    },
    [pickedSince],
  )
  /* A card that waits on an S which has given up owes that S again, also after a card saved without it. */
  const oweAgain = useCallback((at: number) => {
    owedSRef.current ??= { box: at, after: pressRef.current, ahead: 0, spare: 0, took: [] }
  }, [])
  /* The latest verdict was an empty stand, read while dealing. Dealing stops after one such
   * card, so `noCardRun` never reaches the warning's three; this lets that stop name the
   * baseline. Every verdict rewrites it, so an arm-time verdict (re-baseline, re-arm) or a
   * good fire after the stop clears it. */
  const [noCardDealt, setNoCardDealt] = useState(false)

  
  const [carried, setCarried] = useState(leftUnsaved.length)
  /* Ids are answered oldest first, so those still carried are the last ones left from before the reload. */
  const carriedName = carried === 0 ? null : (leftUnsaved[leftUnsaved.length - carried]?.name ?? null)

  /** The one writer of the unsaved capture ids: ref first, store second, never one without the
   *  other. The key holds every unsaved id and its card's name, oldest first; the ref holds the oldest,
   *  the one the next capture resends when no save is out. `useCallback` with no dependencies so
   *  `doCapture`'s identity does not change per render. */
  const syncCaptureIds = useCallback(() => {
    const ids = unsavedIds.current
    captureIdRef.current = ids[0] ?? null
    writeSessionCaptures(ids.map((id) => ({ id, name: captureNames.current.get(id) ?? null })))
    // What came from before the reload shrinks as those ids are answered.
    setCarried((count) => Math.min(count, ids.length))
  }, [])
  /** This capture's answer came: drop its id and any held frame, and let the next oldest take the key. */
  const settleCaptureId = useCallback(
    (id: string) => {
      unsavedIds.current = unsavedIds.current.filter((held) => held !== id)
      heldSaves.current = heldSaves.current.filter((held) => held.id !== id)
      showHeld()
      syncCaptureIds()
    },
    [showHeld, syncCaptureIds],
  )
  /** A failed grab's or save's halt never replaces the section stop: only the stop's two answers lift it, and
   *  it draws the held photo itself. */
  const haltOnFailure = useCallback((next: Halt) => setHalt((prev) => (prev?.where === 'section' ? prev : next)), [])
  /** A save that did not go out stays in memory, in capture order, until Retry saving. */
  const holdUnsaved = useCallback((held: HeldSave) => {
    if (heldSaves.current.some((entry) => entry.id === held.id)) return
    heldSaves.current = [...heldSaves.current, held]
    showHeld()
  }, [showHeld])

  
  /* THE SETUP, WRITTEN WHOLE ON EVERY CHANGE TO ANY OF IT (D142). One
     document, so the six can never be stored half-updated and the clear is one removal rather
     than six that can fail apart.

     THE VALUES GO IN AS THE SCREEN HOLDS THEM, empty lists and all — unlike the six session
     keys this replaced, which each stored "empty" as ABSENT so a cleared field and an
     unwritten one read alike. That trick bought nothing here: the document is present or it is
     not, and `storedCaptureSetup` reads a missing field as the same nothing it reads a missing
     document as.

     IT RUNS ON MOUNT TOO, writing the restored setup straight back. Harmless and deliberate —
     it is the same value, and the alternative is a ref that exists only to skip one write. */
  useEffect(() => {
    rememberCaptureSetup({ box, bid: boxBid, game, setHint, finish, rarityClaim, product })
  }, [box, boxBid, setHint, finish, game, rarityClaim, product])

  const loadStatus = useCallback(async () => {
    try {
      const status = await getStatus()
      setNextIndex(status.next_index ?? {})
      setStatusNote(
        status.next_index === null
          ? {
              text:
                status.problem ??
                'The server could not list the boxes in use. Positions cannot be allocated until that is corrected.',
              code: null,
            }
          : null,
      )
    } catch (err) {
      setStatusNote(describe(err))
    }
  }, [])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  /* THE REGISTRY, ONCE. Not polled, unlike `/status`: it changes when somebody edits a
   * Python file and restarts the server, which is not something a capture session watches
   * for. A failure leaves `game` null and therefore blocks capture — see `blocked` below —
   * which is the honest outcome, because a capture with no game is a record no join can
   * ever resolve. The note carries the server's own words and a way to ask again. */
  const loadGames = useCallback(async () => {
    try {
      const answer = await getGames()
      setRegistry(answer)
      setRegistryNote(null)
      
      setGame((prev) =>
        prev !== null && answer.games.some((entry) => entry.key === prev) ? prev : answer.default,
      )
    } catch (err) {
      setRegistryNote(describe(err))
    }
  }, [])

  useEffect(() => {
    void loadGames()
  }, [loadGames])

  /** The chosen game's entry, or null while the registry is still on its way.
   *
   *  Null after a successful load would mean the server named a game it does not serve,
   *  which cannot happen — `game` is only ever set from `registry.default` or from a chip
   *  built out of `registry.games`. */
  const gameEntry = useMemo<GameEntry | null>(
    () => registry?.games.find((entry) => entry.key === game) ?? null,
    [registry, game],
  )

  /* UN-2: A RELOAD KEEPS THE SITTING. `GET /capture/sitting` rebuilds it off the store, by
   * the same `GAP_MINUTES` gap `sitting` below already applies to `shots` — the two never
   * disagree about when a sitting ended, because the server's is the one this screen's own
   * `sitting` memo is a client-side echo of.
   *
   * READ ONCE, AND ONLY ONCE THE REGISTRY CAN RESOLVE A CARD'S `game` KEY. Not before: a
   * card fetched with no `GameEntry` to carry has nothing for `last.game.display` to read.
   * Not twice: this only refills memory a reload emptied, and a second read after the
   * operator has already shot into this browser would duplicate every row `shots` holds. */
  const sittingHydrated = useRef(false)
  const [sittingFailed, setSittingFailed] = useState(false)
  /* The last read of the strip's labels failed. */
  const [placesFailed, setPlacesFailed] = useState(false)
  /* The read came back, so an empty strip means nothing is recorded. */
  const [sittingRead, setSittingRead] = useState(false)
  const [sittingAsk, setSittingAsk] = useState(0)
  useEffect(() => {
    if (registry === null || sittingHydrated.current) return
    sittingHydrated.current = true
    void (async () => {
      let sitting: CaptureSitting
      try {
        sitting = await getCaptureSitting()
      } catch {
        // The strip says so, and asking again reads it once more.
        sittingHydrated.current = false
        setSittingFailed(true)
        return
      }
      setSittingFailed(false)
      setSittingRead(true)
      if (!sitting.open || sitting.cards.length === 0) return
      /* A MOVED CARD IS NEVER AN UNDOABLE ROW (lane S's review found the server once
       * answering one). The server already leaves a moved card out of `_open_sitting` —
       * this is the second reader of that same fact: undoing a capture deletes the record
       * and its photograph, and a card this screen never captured into its CURRENT box is
       * not that, whatever a future server answer says. An identified card stays a row
       * (D10 ruling 2): undo reaches it until its SKU has a listing hold. */
      const captured = undoable(sitting)
      if (captured.length === 0) return
      // A card taken while the read was failing stays newest; the rest go behind it.
      setShots((prev) => {
        const have = new Set(prev.map((shot) => shot.card.key))
        return [...captured.filter((card) => !have.has(card.key)).map((card) => shotOf(card, registry)), ...prev]
      })
    })()
  }, [registry, sittingAsk])


  const pickGame = useCallback((key: string) => {
    setGame(key)
    setFinish([])
    setRarityClaim([])
  }, [])

  
  /* THE PRODUCT CLAIM BELONGS TO THE PRODUCT GAME (C10): under any other game no row shows it and
     nothing can clear it, so a change of game or a stored claim from elsewhere drops it. */
  useEffect(() => {
    if (registry !== null && game !== null && game !== registry.product_game) setProduct(null)
  }, [registry, game])

  const offeredFinishes = useMemo<ReadonlySet<string> | null>(() => {
    if (gameEntry === null || rarityClaim.length === 0) return null
    const rows = rarityClaim.map((rarity) => gameEntry.finish_by_rarity[rarity])
    if (rows.some((row) => row === undefined)) return null
    const union = new Set<string>()
    for (const row of rows) for (const member of row ?? []) union.add(member)
    return union
  }, [gameEntry, rarityClaim])

  
  useEffect(() => {
    if (finish.length === 0 || gameEntry === null) return
    /* A GAME THAT DRAWS NO FINISH FIELD MAY NOT CARRY A FINISH CLAIM, and this is the case
     * the membership check above cannot see: `pokemon_code` stocks `normal`, so a `normal`
     * claimed under Pokemon is a MEMBER of the new game's enum and survives the line above
     * — while the control that could take it back has just stopped being drawn (the field
     * renders only at two or more finishes, per the owner's 2026-08-23 ruling). The claim
     * would then ride invisibly onto every capture of the run, which is worse than the
     * auto-selection D23 refuses: at least an auto-selected claim is on screen. */
    if (gameEntry.finishes.length < 2) {
      setFinish([])
      return
    }
    
    const kept = finish.filter(
      (member) =>
        gameEntry.finishes.includes(member) &&
        (offeredFinishes === null || offeredFinishes.has(member)),
    )
    if (kept.length !== finish.length) setFinish(kept.length <= 1 ? [] : kept)
  }, [finish, gameEntry, offeredFinishes])

  /* The rarity claim's copy of the effect above, for the same two arrivals — a restored
   * claim, and a registry restart that renamed a rarity. Members the chosen game does not
   * author are DROPPED, not the whole claim: the surviving members are claims the operator
   * really made about this stack, and `rarity_claim_invalid` mid-run is the failure this
   * exists to head off. Mirrors `readSessionRarityClaim`'s member-wise salvage. */
  useEffect(() => {
    if (gameEntry === null || rarityClaim.length === 0) return
    /* A GAME THAT DRAWS NO RARITY FIELD MAY NOT CARRY A RARITY CLAIM — the finish row's
     * rule, for the finish row's reason. A one-rarity game passes the membership filter
     * below whenever the claim happens to be that rarity, so without this the claim would
     * survive onto a screen with no control to take it back. */
    if (gameEntry.rarities.length < 2) {
      setRarityClaim([])
      return
    }
    const kept = rarityClaim.filter((member) => gameEntry.rarities.includes(member))
    if (kept.length !== rarityClaim.length) setRarityClaim(kept)
  }, [rarityClaim, gameEntry])

  /* Toggle one rarity in or out — and REBUILD THE LIST IN STACK ORDER whichever way the
   * toggle went. The claim is rendered as the bitfield and written into the sidecar, and
   * both should read in the catalog's own order however the operator happened to tap:
   * `games.py` says stack order is the point of the list, and a claim stored in tap order
   * would put the same four rarities in a different order per session. */
  /* Toggle one finish in or out — and REBUILD THE LIST IN THE GAME'S ENUM ORDER whichever
   * way the toggle went, which is `toggleRarity` below with a different order to impose.
   * `pipeline/variant.py:_check_claim`, `identify/sidecar.py:_check_variant` and the capture
   * route all canonicalise to that same order; doing it here as well means the claim leaves
   * this screen already in the form everything downstream will put it in, so two identical
   * claims tapped in different orders are one value and a restated correction diffs as no
   * change rather than churning a sidecar and a history line. */
  const toggleFinish = useCallback(
    (member: string) => {
      const order = gameEntry?.finishes ?? []
      setFinish((prev) => {
        const next = prev.includes(member)
          ? prev.filter((f) => f !== member)
          : [...prev, member]
        return order.filter((f) => next.includes(f))
      })
    },
    [gameEntry],
  )

  const toggleRarity = useCallback(
    (name: string) => {
      const order = gameEntry?.rarities ?? []
      setRarityClaim((prev) => {
        const next = prev.includes(name) ? prev.filter((r) => r !== name) : [...prev, name]
        return order.filter((r) => next.includes(r))
      })
    },
    [gameEntry],
  )

  
  /* THE BOX LIST, IN THE ORDER THE OPERATOR'S HAND WORKS (D142).
   *
   * THE OWNER ASKED FOR THIS SORT BY NAME: *"same box style sorting in inventory (where most
   * recently selected/most filled go to the top, rather than box #, determines the order of
   * box in Workflow: Capture)"*. It is `BoxBrowse.tsx`'s rail rule and it is the SAME rule
   * rather than a second one — the box this browser last reached for, then the box holding the
   * most cards, then the number, which is the last thing the owner thinks in and so the last
   * thing this sorts by. `deviceMemory.ts:storedBoxRecency` is the one store both read.
   *
   * WHAT IT REPLACES WAS A PROXY THAT SAID SO IN ITS OWN COMMENT. The list was sorted by
   * number and `boxRows` took the highest nine, on the reasoning that *"boxes are allocated
   * upward and recency is not a fact either route carries"*. That was true of the ROUTES and
   * stopped being true of the browser when D132 started recording which boxes the hand opened.
   * The proxy fails exactly where it matters: a long-running drawer the operator has fed for
   * three weeks sinks below every box made since, and the only box that can never sink is the
   * one made last — which is the one case a person does not need help finding.
   *
   * `on_hand` AND NOT `cards`, `fill` OR `next_index`, for `BoxBrowse`'s reason: a box full of
   * sold records is not a box worth reaching for, and the three others count records that have
   * left. */
  const boxOptions = useMemo(() => {
    const byNumber = new Map<number, BoxOption>()
    for (const record of boxRecords) {
      if (!Number.isInteger(record.box)) continue
      byNumber.set(record.box, {
        box: record.box,
        bid: record.bid ?? null,
        name: record.name,
        /* The server's own count first, its arithmetic second — `BoxBrowse` does the same, and
           for the same reason: `on_hand` is nullable because an uncountable box is not an
           empty one, and a payload predating the field is not either. */
        onHand:
          record.on_hand ?? record.cards - record.sold - record.retired - (record.moved ?? 0),
      })
    }
    for (const key of Object.keys(nextIndex)) {
      const value = Number(key)
      if (!Number.isInteger(value)) continue
      if (!byNumber.has(value)) {
        byNumber.set(value, {
          box: value,
          // `/status` carries a next index per box and nothing else, so a box this screen
          // knows about only from there has no id to offer. Null, exactly as an uncountable
          // box has a null `onHand` one line down — not a guess, and not a zero.
          bid: null,
          name: null,
          onHand: null,
        })
      }
    }
    return [...byNumber.values()].sort(handOrder(recency))
  }, [boxRecords, nextIndex, recency])

  const nextForBox = box === null ? undefined : nextIndex[String(box)]

  /* THE COUNTED NUMBER THE NEXT CARD GETS (D58, D92) — not `nextForBox`. `next_index` is
   * the STORED slot's high-water mark (`store/master.py:next_index`, "not count+1, which
   * agrees only while the set is dense") — it climbs and never comes back down, even past
   * a sold, retired or moved card. D58's counted number does come back down: sell card 17
   * and the next card becomes 17. `on_hand + 1` is that number, because a freshly
   * captured card always lands after every card the box currently holds. `onHand` reads
   * null for a box this screen knows about only from `/status` (D142's own gap, not yet
   * in the registry) — the count is never guessed there. */
  const boxOnHand = box === null ? null : (boxOptions.find((option) => option.box === box)?.onHand ?? null)
  const newCardNumber = boxOnHand === null ? undefined : boxOnHand + 1

  // Information, not a confirmation step. The owner was offered a confirmation on a new box
  // and declined it (spec 5.2), and this does not reinstate one: nothing is blocked and
  // nothing is dismissed. It is also the earlier of the two chances to catch a typed 33 for
  // 3 — the server's own `new_box` flag arrives after a photo has already been written.
  const boxIsEmpty = box !== null && (nextForBox === undefined || nextForBox <= 1)

  /* ---- the picked section: a picked section fills like a sub-box (docs/specs/subbox-capture.md) ---- */

  /** The current box's own sections, rendered — `[]` for a box `GET /boxes` has not answered
   *  for yet, which reads exactly like an undeclared single section: nothing to pick past the
   *  default. */
  const currentBoxRecord = box === null ? null : (boxRecords.find((r) => r.box === box) ?? null)
  const sectionsDetail: readonly SectionDetail[] = useMemo(
    () => currentBoxRecord?.sections_detail ?? [],
    [currentBoxRecord],
  )
  const lastSection = sectionsDetail.length === 0 ? null : sectionsDetail[sectionsDetail.length - 1]!

  /** THE BOX'S LAYOUT TOKEN (subbox-capture.md 1, the Opus review's first finding) — sent
   *  beside any aim that names a section, so a re-space between the pick and the press
   *  cannot make a stale key silently name the wrong one. `undefined` for a box `GET /boxes`
   *  has not answered for, or an older server: the aim is then sent with no token, and the
   *  server's own `layout_token_required` reads through the same fallback a `section_gone`
   *  does below. */
  const layoutToken = currentBoxRecord?.layout_token

  /** null MEANS "THE LAST SECTION" — the default, and the one value that sends no `section`
   *  field at all (I1: byte-identical to a capture before this feature existed). A picked
   *  section is named by its OWN divider key, never by ordinal — the wire's own rule
   *  (subbox-capture.md 1). */
  const [selectedDiv, setSelectedDiv] = useState<string | null>(null)
  const [sectionPickNote, setSectionPickNote] = useState<string | null>(null)
  /* The box whose stored pick is now on screen. State and not only the ref below, so it lands in the same
   * render as the pick itself. */
  const [restoredFor, setRestoredFor] = useState<number | null>(null)

  /** The held pick, for the box on screen, while the row there was asked for before the answer that named it.
   *  Judged against that older row it would read as gone, or its key would name another section. A row asked
   *  for after the answer judges the pick as usual. */
  const pickAhead = useCallback(() => {
    const ahead = aheadRef.current
    if (ahead === null || ahead.box !== box) return null
    return (currentBoxRecord?.asked ?? 0) < ahead.at ? ahead : null
  }, [box, currentBoxRecord])
  useLayoutEffect(() => {
    if (aheadRef.current?.box !== box || pickAhead() !== null) return
    aheadRef.current = null
  }, [box, pickAhead])
  /* The row on screen is older than the pick, so nothing is picked off its list: the box is read again, and
   * the Section row says the section stayed. The read starts here, whichever field is open. */
  const readBeforePick = useCallback(() => {
    void readBoxes()
    setSectionPickNote(UNREAD_PICK_NOTE)
  }, [readBoxes])

  /** A STORED PICK'S OWN VERDICT — fresh-and-known, expired, or gone — shared by the restore
   *  effect below and by `doCapture`'s live check (the Opus review's finding 5: "check
   *  expiry on a live page too, not only on restore"). A `token` on the stored entry must
   *  match the box's CURRENT `layout_token` (finding 1) — a re-space can leave `div` a real
   *  key in `sectionsDetail` that now names a DIFFERENT section, and a token mismatch is the
   *  one thing a bare membership check cannot see. A tokenless pick (an older write, or a
   *  server that sends none) falls back to membership alone, same as before this fix. */
  const pickVerdict = useCallback(
    (stored: SectionPick, detail: readonly SectionDetail[], token: string | undefined): 'fresh' | 'expired' | 'gone' => {
      if (Date.now() - stored.at > GAP_MINUTES * 60_000) return 'expired'
      const known = detail.some((span) => span.div === stored.div)
      if (!known) return 'gone'
      if (stored.token !== null && token !== undefined && stored.token !== token) return 'gone'
      return 'fresh'
    },
    [],
  )

  /** AN EXPIRED PICK STOPS CAPTURE (D300): the sitting ended, so the screen asks which section
   *  the next card goes to rather than filing it somewhere the operator did not choose. The same
   *  halt a re-space raises, so its two buttons are the only way past. The key may still be good,
   *  so "Keep" offers it unless the layout token moved since the pick. */
  const haltOnExpiredPick = useCallback(
    (forBox: number, forBid: number | null, stored: SectionPick) => {
      // A pick from another layout may name a different section under the same key, so no Keep.
      const rekeyed = stored.token !== null && layoutToken !== undefined && stored.token !== layoutToken
      const span = rekeyed ? undefined : sectionsDetail.find((entry) => entry.div === stored.div)
      // The stored pick stays until the operator answers (Keep or Use re-write it): a box
      // switch or an earlier halt then cannot lose the stop, and a later press finds it again.
      setSelectedDiv(null)
      setSectionPickNote(null)
      setHalt((prev) =>
        prev !== null
          ? prev
          : {
              where: 'section',
              code: null,
              text: 'Your pick expired.',
              box: forBox,
              bid: forBid,
              ordinal: span?.section ?? null,
              name: span?.name ?? null,
              keepDiv: span?.div ?? null,
              expired: true,
            },
      )
    },
    [layoutToken, sectionsDetail],
  )

  /** THE ONE EXPIRY STOP, called by a capture and by S alike (D300): true when the stored pick for
   *  this box ran out and the halt is now up, so the caller does nothing. S on a stale pick would
   *  otherwise re-stamp it fresh through `pickSection`, and the stop would never fire. After Keep
   *  or Use the operator presses again; neither press re-runs the one that was stopped. */
  const haltIfPickExpired = useCallback((): boolean => {
    if (box === null) return false
    const stored = storedSectionPicks()[sectionPickKey(box, boxBid)]
    if (stored === undefined || Date.now() - stored.at <= GAP_MINUTES * 60_000) return false
    haltOnExpiredPick(box, boxBid, stored)
    return true
  }, [box, boxBid, haltOnExpiredPick, sectionPickKey])

  /* S found the pick gone and started nothing, so the first motion fire after it is still to be declined (D300). */
  const goneOwedRef = useRef(false)

  /** A pick that went away under a live screen takes no photo: the pick falls back to the last section and
   *  the Section row says so (D300, a gone pick keeps its note). True when this press or fire found one. */
  const dropGonePick = useCallback((): boolean => {
    if (box === null || selectedDiv === null || pickAhead() !== null) return false
    const key = sectionPickKey(box, boxBid)
    const stored = storedSectionPicks()[key]
    if (stored !== undefined && pickVerdict(stored, sectionsDetail, layoutToken) === 'fresh') return false
    forgetSectionPick(key)
    setSelectedDiv(null)
    setSectionPickNote(STALE_PICK_NOTE.gone)
    return true
  }, [box, boxBid, layoutToken, pickAhead, pickVerdict, sectionPickKey, sectionsDetail, selectedDiv])

  /** Where a card or divider pressed now is aimed. Before the box list answers, no pick is on screen
   *  yet, so the stored one is sent and the server judges it (an expired one stopped above). Once it has
   *  answered, the screen's pick is the only one sent. */
  const aimNow = useCallback((): Aim => {
    const ahead = pickAhead()
    if (ahead !== null) return { div: ahead.div, token: ahead.token }
    if (box !== null && selectedDiv === null && restoredFor !== box) {
      const stored = storedSectionPicks()[sectionPickKey(box, boxBid)]
      // The pick's own token where it has one: a box re-spaced since then refuses it.
      if (stored !== undefined) return { div: stored.div, token: stored.token ?? layoutToken }
    }
    return { div: selectedDiv, token: layoutToken }
  }, [box, boxBid, layoutToken, pickAhead, restoredFor, sectionPickKey, selectedDiv])

  /** THE PICK RESTORE, ONCE PER BOX (Q2, "until the sitting ends"). Runs when the box changes
   *  or `sections_detail` first arrives for it — not on every `boxRecords` refresh mid-sitting,
   *  which would put a manual pick back to whatever this box's stored entry says the moment a
   *  divider or an on-hand patch touches `boxRecords`. `resolvedFor` is the box this effect has
   *  already answered for, `null` counting as its own box needing no resolution. */
  const resolvedSectionFor = useRef<number | null | 'none'>('none')
  // A layout effect: no frame may show a box without its section, where S or a capture acts on the old box's pick.
  useLayoutEffect(() => {
    if (box === null) {
      resolvedSectionFor.current = 'none'
      setRestoredFor(null)
      setSelectedDiv(null)
      setSectionPickNote(null)
      return
    }
    if (resolvedSectionFor.current === box) return
    // Sections have not answered for this box yet — wait for the fetch rather than resolve
    // against an empty list and read a real middle pick as gone.
    if (!boxesSeen) return
    resolvedSectionFor.current = box
    setRestoredFor(box)
    setSectionPickNote(null)
    const key = sectionPickKey(box, boxBid)
    const stored = storedSectionPicks()[key]
    if (stored === undefined) {
      setSelectedDiv(null)
      return
    }
    const verdict = pickVerdict(stored, sectionsDetail, layoutToken)
    if (verdict === 'fresh' || (verdict === 'gone' && pickAhead()?.div === stored.div)) {
      setSelectedDiv(stored.div)
      return
    }
    // GONE AND EXPIRED READ DIFFERENTLY (finding 5) — "gone" names a key a re-space took away
    // or repointed and shows a note; "expired" names the sitting itself ending and stops
    // Capture until the operator chooses (D300).
    if (verdict === 'expired') {
      haltOnExpiredPick(box, boxBid, stored)
      return
    }
    forgetSectionPick(key)
    setSelectedDiv(null)
    setSectionPickNote(STALE_PICK_NOTE[verdict])
  }, [box, boxBid, boxesSeen, haltOnExpiredPick, layoutToken, pickAhead, pickVerdict, sectionPickKey, sectionsDetail])

  /* The box row on screen cannot draw the pick: it is older than the answer that named it, or it no longer
   * holds its key. The last section never stands in for such a pick. A row with no keys at all (an older
   * server) cannot say a key is gone. */
  const aheadNow = pickAhead()
  const pickUndrawn =
    aheadNow !== null ||
    (box !== null &&
      restoredFor === box &&
      selectedDiv !== null &&
      sectionsDetail.some((span) => span.div != null) &&
      !sectionsDetail.some((span) => span.div === selectedDiv))
  /** WHICH SECTION THE PICK NAMES, RIGHT NOW — `null` (the default) resolves to the last
   *  section for every read below, so a screen that has never picked anything still draws a
   *  real section rather than a blank. Null while the row cannot draw the pick. */
  const pickedSection: SectionDetail | null = pickUndrawn
    ? null
    : selectedDiv === null
      ? lastSection
      : (spanAt(sectionsDetail, selectedDiv) ?? lastSection)

  /* A read that shows the pick is gone takes the unread word down: the row then says what to do. */
  const pickGone = pickUndrawn && aheadNow === null
  useLayoutEffect(() => {
    if (pickGone) setSectionPickNote((note) => (note === UNREAD_PICK_NOTE ? null : note))
  }, [pickGone])

  const pickedIsLast = pickedSection !== null && lastSection !== null && pickedSection.section === lastSection.section
  /* While the section stop asks about the box on screen, no next number holds there, and a section picked from the
   * list is the stop's answer. */
  const sectionAsked = halt?.where === 'section' && halt.box === box && halt.bid === boxBid
  // A list that was open when the stop came closes too: the banner asks now.
  useEffect(() => {
    if (sectionAsked) setOpenField((open) => (open === 'section' ? null : open))
  }, [sectionAsked])

  /** THE NEXT CARD NUMBER WITHIN THE PICKED SECTION — a card counts within its section (D260),
   *  so it is one past the `count` the section holds now, patched per capture by
   *  `patchSectionCount`. The section's `start` counts through the box and is never a card number. */
  const nextCardInSection = pickedSection === null ? (aheadNow?.next ?? undefined) : pickedSection.count + 1

  /** WHERE THE NEXT CAPTURE ACTUALLY LANDS — every "next card" on this screen reads this one
   *  number and names `nextSection` beside it. It falls back to `newCardNumber` only where the box
   *  declares no section (`pickedSection === null`), which makes the box one section. A pick the
   *  row cannot draw never falls back: its number is the answer's, or unknown. */
  const nextCaptureCardNumber = pickUndrawn ? nextCardInSection : (nextCardInSection ?? newCardNumber)
  const nextSection = sectionAsked ? null : pickUndrawn ? (aheadNow?.section ?? null) : (pickedSection?.section ?? null)

  /** WHERE A CARD CAPTURED HERE PHYSICALLY GOES, when the pick is not the last section — "the
   *  gap on the back side of" the NEXT section's divider (the physical model, subbox-capture.md
   *  §2). Null when the pick already is the last section, or there is no next section to name. */
  const behindSection: number | null =
    pickedSection !== null && !pickedIsLast
      ? (sectionsDetail.find((span) => span.section === pickedSection.section + 1)?.section ?? null)
      : null

  /* The row could not be read for a pick it lags: said on the row, with its own press to ask again. */
  const boxUnread = aheadNow !== null && pickReadFailed

  /** A dropped pick's sentence, drawn as the Section row's second line while it is set. */
  const sectionWarn = sectionPickNote === null ? null : <span className="capture-refused">{sectionPickNote}</span>

  const pickSection = useCallback(
    (div: string | null, token?: string | null, answering = false) => {
      // The section stop's answer is allowed while a photo is held: it re-aims that photo.
      if (!answering && refuseWhileSaving(false)) return
      // A key off the older row may name another section now. The last section has no key.
      if (!answering && div !== null && token === undefined && pickAhead() !== null) {
        readBeforePick()
        return
      }
      /* The last section has no key, so it can be picked off an older row. That row cannot say its next card,
         so the pick stays undrawn until the box is read. */
      const lagging = !answering && token === undefined ? pickAhead() : null
      aheadRef.current = lagging === null ? null : { ...lagging, div: null, section: null, name: null, next: null }
      goneOwedRef.current = false // a section is chosen
      // The note stops asking for one. Its words change, so its count of presses starts again.
      setSectionNote((note) => (note?.gone === 'ask' ? { ...note, gone: 'chosen', times: undefined } : note))
      setSelectedDiv(div)
      setSectionPickNote(null)
      if (box === null) return
      // An S's own answer passes its token; an operator's press passes none.
      const named = div ?? lastSection?.div ?? null
      if (token === undefined && named !== (pickedSection?.div ?? null)) pickedRef.current = { box, div: named }
      if (div === null) {
        // The default is never itself remembered as a stale pick to fall back FROM — a
        // browser that picks the last section on purpose forgets the entry outright, same
        // as it never wrote one.
        forgetSectionPick(sectionPickKey(box, boxBid))
        return
      }
      // THE TOKEN RIDES ALONG WITH THE DIV (finding 1) — read now, at pick time, so a restore
      // later can tell "this key still names what it named" from "this key now resolves, by
      // coincidence, to a different section after a re-space".
      rememberSectionPick(sectionPickKey(box, boxBid), { div, at: Date.now(), token: token ?? layoutToken ?? null })
    },
    [box, boxBid, lastSection, layoutToken, pickAhead, pickedSection, readBeforePick, refuseWhileSaving, sectionPickKey],
  )

  /** REFRESH THE PICK'S CLOCK ON EVERY CAPTURE INTO IT (finding 5, "until the sitting ends" —
   *  D164's own 30-minute gap) — a capture is the one act that proves the operator is still
   *  at this section, so it is what keeps the pick's sitting alive, the same way a capture
   *  keeps `sitting` itself alive below. Read from `doCapture`'s success branch, never called
   *  for the default (`selectedDiv === null`), which is never stored at all. */
  const touchSectionPick = useCallback(
    (div: string, token: string | null) => {
      if (box === null) return
      // A late answer never revives an expired pick (D300): the halt's buttons and a step key
      // are the operator's own acts and still re-stamp it.
      const held = storedSectionPicks()[sectionPickKey(box, boxBid)]
      // Only the pick this card went into: a re-pick made while it was saving stands.
      if (held === undefined || held.div !== div || Date.now() - held.at > GAP_MINUTES * 60_000) return
      rememberSectionPick(sectionPickKey(box, boxBid), { div, at: Date.now(), token })
    },
    [box, boxBid, sectionPickKey],
  )

  /** `[` toward the back (a lower ordinal), `]` toward the front (a higher one, toward the
   *  last) — the picked-list order IS the physical order (D260), so stepping the array is
   *  stepping the drawer. A box with one section or fewer has nothing to step between. */
  const stepSection = useCallback(
    (toward: 'back' | 'front') => {
      // The row on screen is older than the pick: there is no place to step from until the box is read again.
      // Before the count: the older row may show one section where there are two, and the press still gets its word.
      if (pickAhead() !== null) {
        readBeforePick()
        return
      }
      if (sectionsDetail.length < 2) return
      // A step is no answer to the stop, so it moves nothing under one. A held photo still says what comes first.
      if (sectionAsked) {
        refuseWhileSaving(false)
        return
      }
      const at = pickedSection === null ? sectionsDetail.length - 1 : pickedSection.section - 1
      const next = toward === 'back' ? Math.max(0, at - 1) : Math.min(sectionsDetail.length - 1, at + 1)
      const span = sectionsDetail[next]
      if (span === undefined) return
      pickSection(span.section === sectionsDetail.length ? null : (span.div ?? null))
    },
    [pickAhead, pickSection, pickedSection, readBeforePick, refuseWhileSaving, sectionAsked, sectionsDetail],
  )

  /* A section picked from the list, by press or by key. The stop's answer is built below, so it is reached by ref. */
  const answerStopRef = useRef<(div: string | null) => void>(() => {})
  const pickFromList = useCallback(
    (div: string | null) => {
      if (sectionAsked) answerStopRef.current(div)
      else pickSection(div)
    },
    [pickSection, sectionAsked],
  )

  /* ---- the open field's machinery: who is open, what its filter shows, where focus goes ---- */

  const closeField = useCallback(() => setOpenField(null), [])

  const toggleField = useCallback(
    (id: FieldId) => {
      /* The pickers that move where cards go stay shut while a photo is held unsaved. Under a section stop the
       * Section list opens: a pick there is the stop's answer. */
      if ((id === 'box' || (id === 'section' && !sectionAsked)) && refuseWhileSaving(false)) return
      setOpenField((prev) => (prev === id ? null : id))
    },
    [refuseWhileSaving, sectionAsked],
  )

  // An entry belongs to one opening. Cleared on every change of `openField` — including to
  // null — so no field ever reopens pre-narrowed by a search the operator cannot see the
  // reason for. `boxNote` rides along: it explains one rejected entry, not a field.
  useEffect(() => {
    setBoxEntry('')
    setBoxNote(null)
  }, [openField])

  
  const boxEntryRef = useRef<HTMLInputElement>(null)
  const hintRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (openField === 'box') boxEntryRef.current?.focus({ preventScroll: true })
    else if (openField === 'set') {
      hintRef.current?.focus({ preventScroll: true })
      /* THE VOCABULARY FOLLOWS THE FIELD BEING OPEN, not the row being tapped. `H` opens it
         from the key handler and never touches the row's `onToggle`, so hanging the load off
         the tap left the list empty for every operator who uses the keyboard — which on this
         screen is all of them. Keyed on the effect that already fires for both paths. */
      if (game !== null) loadSets(game)
    }
  }, [openField, game, loadSets])

  /* WHETHER WHAT IS TYPED NAMES A REAL SET, ANSWERED WHILE IT IS BEING TYPED.
   *
   * `undefined` until the field has been opened once for this game, which is D65's laziness
   * and not a defect: most sessions never touch the hint, and the vocabulary costs a
   * TCGplayer round trip. `resolveSetHint` reads an absent vocabulary as `unchecked` — the
   * verdict that says THIS SCREEN CANNOT TELL — so the loading window, a game with no sets
   * and an expired session all render as silence rather than as an accusation. */
  const hintVocabulary = game === null ? undefined : tcgSets[game]
  /* A SET LIST THAT A SIGN-IN STOPPED DRAWS THE PRESS, and is asked for again once one is saved. */
  const hintStopped = openField === 'set' && needsSignIn(hintVocabulary?.reason ?? '') ? (hintVocabulary ?? null) : null
  const hintSignIn = useSignIn(hintStopped, hintStopped !== null)
  const savedSince = useSavedSince()
  const hintSaved = hintStopped !== null && savedSince(hintStopped)
  useEffect(() => {
    if (hintSignIn.phase.kind !== 'done' && !hintSaved) return
    setTcgSets((held) => Object.fromEntries(Object.entries(held).filter(([, list]) => !needsSignIn(list.reason ?? ''))))
  }, [hintSignIn.phase, hintSaved])
  const hintVerdict = useMemo<HintVerdict>(
    () => resolveSetHint(setHint, hintVocabulary?.sets ?? [], hintVocabulary?.aliases ?? {}),
    [setHint, hintVocabulary],
  )

  /* The `datalist`'s entries: the alias codes the owner types, then TCGplayer's own names.
     Concatenated HERE rather than in the store, so `hintVerdict` can still tell them apart
     (an alias resolves to another hint; a name resolves to itself). */
  const hintSuggestions = useMemo<string[]>(
    () =>
      hintVocabulary === undefined
        ? []
        : [...Object.keys(hintVocabulary.aliases), ...hintVocabulary.sets.map((row) => row.name)],
    [hintVocabulary],
  )

  /** Does this game's export refuse to be fetched without a hint? The registry's own field,
   *  served verbatim by `GET /games` — not a threshold re-decided here, which is what keeps
   *  this screen and `_scope_for_run` from ever disagreeing about the same box. */
  const needsHint = gameEntry?.export_needs_hint === true

  /** Flagging, in `--accent`'s "the system is unsure" job. A hint that names no set is not
   *  an error — nothing is refused and the capture is unaffected — so it is drawn at text
   *  weight, never as a halt. `ambiguous` joins it: `match_sets` returns both as misses.
   *
   *  BLANK JOINS THEM ON A GAME THAT NEEDS ONE, and only there. `blank` is the default
   *  state of an optional field and flagging it everywhere would flag the field on every
   *  fresh session of every game; on a game whose fetch will refuse the run, it is the same
   *  "the system is unsure" that `unmatched` already earns. Still text weight, still no
   *  halt — the shutter is untouched. */
  const hintAlert =
    hintVerdict.state === 'unmatched' ||
    hintVerdict.state === 'ambiguous' ||
    (needsHint && hintVerdict.state === 'blank')

  
  const boxQuery = boxEntry.trim()

  /* THE SHARED MATCHER (D271). `9` keeps 9, 19, 95 and 99 through the `raw` field (rule 8,
   * a plain substring — a box number is not read in words). `com` keeps every box whose
   * name carries it, and `box 3` keeps "common box 3", both through `text` (rule 7). */
  const boxMatchesAll = useMemo(() => {
    if (boxQuery === '') return boxOptions
    return boxOptions.filter((option) =>
      matchQuery(boxQuery, { text: [option.name], raw: [String(option.box)] }),
    )
  }, [boxOptions, boxQuery])

  const boxMatchTotal = boxMatchesAll.length

  /* AN EXACT MATCH LEADS, because it is what the operator typed and it is what Enter takes.
   * Exact on the NUMBER as a whole string, or on the NAME folded and trimmed — the same
   * comparison `store/master.py:_check_name_free` refuses a duplicate by, so what this
   * screen treats as one box and what the store treats as one name cannot come apart. */
  const boxExact = useMemo(() => {
    if (boxQuery === '') return undefined
    const folded = boxQuery.toLowerCase()
    return boxOptions.find(
      (option) =>
        String(option.box) === boxQuery || (option.name ?? '').trim().toLowerCase() === folded,
    )
  }, [boxOptions, boxQuery])

  /* THE ROWS THAT DRAW. Nine of them, and the reason for the number is a HEIGHT budget
   * rather than a keyboard one: `OPTION_KEYS` carries twenty-five, but nothing in this field
   * rides a key at all (see the entry — digits are typing here), and boxes are the one
   * vocabulary on this screen that is unbounded. `boxMatchTotal` is the pre-cap count, so the
   * note can say how many did not draw.
   *
   * THE FIRST NINE, TYPED OR NOT, because `boxOptions` is already in the hand's order
   * (D142). This took the LAST nine with nothing typed until then — the
   * highest-numbered, standing in for "most recent" on the reasoning that boxes are allocated
   * upward. The list is now sorted by what this browser actually reached for, so the front of
   * it is the answer in both cases and the two branches collapse into one. */
  const boxRows = useMemo(() => {
    const shown = boxMatchesAll.slice(0, 9)
    if (boxExact === undefined) return shown
    const rest = shown.filter((option) => option.box !== boxExact.box)
    return [boxExact, ...rest].slice(0, 9)
  }, [boxMatchesAll, boxExact])

  /** The row Enter takes, hoisted so the meta and the handler read the same one thing. */
  const boxTop = boxRows.length > 0 ? boxRows[0] : undefined
  /** The box Enter takes, read by the handler, the readout and the note. A number takes only its own box, so
   *  one whose number merely holds the digits is not it: Enter makes the box instead. */
  const boxEnter = BOX_DIGITS.test(boxQuery) ? boxExact : boxTop

  /** WHETHER THIS ROW STILL DRAWS ITS NUMBER: only when the operator typed one and this row is
   *  an answer to it (D145).
   *
   *  THE OWNER'S INSTRUCTION, 2026-09-11: *"on the capture screen, i shouldn't even need to see
   *  box. numbers here, it's waste of space"*. D142 took the number off every other part of this
   *  screen the same day and kept it HERE, with a reason that is still correct: *"a row that hid
   *  the number would answer a search for `9` with nine rows that do not visibly contain a 9."*
   *  That reason is about a row's answer to a TYPED NUMBER, and it was spent as though it were
   *  about every row all the time.
   *
   *  SO THE NUMBER IS DRAWN EXACTLY WHERE IT IS DOING THAT JOB AND NOWHERE ELSE. At rest — which
   *  is the screen the owner was looking at — the list is names. Type `9` and every row that
   *  matched because of a 9 shows the 9 it matched on, which is the whole of what D142 was
   *  protecting. Type `com` and no number appears, because none of those rows matched on one.
   *  D145 is why this can be given up at all: identity has moved to `bid`, so the number here is
   *  a label and a search term, and never the thing that says which drawer this is.
   *
   *  AN UNNAMED BOX IS NOT AN EXCEPTION AND NEVER DOUBLES. `captureBoxLabel` has already put the
   *  number in the name's place, so the suffix would draw `Box 4` twice; the first term stops
   *  that. It reads the TRIMMED name, which is the same test `captureBoxLabel` itself applies —
   *  `option.name === null` was the old test and a whitespace-only name slipped past it into
   *  exactly that doubling. */
  const boxNumberShown = useCallback(
    (option: BoxOption) =>
      (option.name ?? '').trim() !== '' &&
      boxQuery !== '' &&
      String(option.box).includes(boxQuery),
    [boxQuery],
  )

  
  const boxOffer = useMemo(() => {
    if (boxQuery === '' || boxExact !== undefined) return null
    if (BOX_DIGITS.test(boxQuery)) {
      const value = Number(boxQuery)
      if (!Number.isSafeInteger(value) || value < 1) return null
      return { box: value, name: null as string | null }
    }
    return { box: null as number | null, name: boxQuery }
  }, [boxQuery, boxExact])

  /** One selection ends the opening: set the box, record the reach, drop the note, close, and
   *  hand focus back so C and U are live again the moment a drawer is chosen.
   *
   *  THE REACH IS RECORDED HERE AND NOWHERE ELSE ON THIS SCREEN (D142).
   *  Picking a box is the act — it is a deliberate press, it happens once a sitting, and it is
   *  the moment the operator's attention moves to that drawer. Two things that might look like
   *  candidates are deliberately not:
   *
   *  A CAPTURE IS NOT ONE, and that is a cost argument as much as a semantic one. It fires once
   *  per card at a measured 623 ms cadence, so touching here would put a `localStorage`
   *  read-modify-write on the feeder's hot path — hundreds of times a box — to re-record a fact
   *  that has not changed since the pick that preceded every one of them.
   *
   *  A RESTORED BOX IS NOT ONE EITHER, for `BoxBrowse.tsx`'s stated reason: a page load is not
   *  an opening. The restore carries the box the operator last PICKED, and that pick already
   *  wrote its stamp; touching again on every mount would let a screen left open overnight
   *  outrank a box somebody actually reached for this morning. */
  /** The box on screen now, for an answer that lands after a box change. */
  const boxNowRef = useRef(box)
  useLayoutEffect(() => {
    boxNowRef.current = box
  }, [box])

  /** Counts the operator's box changes, so a late answer knows that another one came after. */
  const boxChangesRef = useRef(0)

  /** D10, "Leaving a box drops an empty last section no card was ever in". The screen sees
   *  only that the last section holds nothing; whether the drop is proved safe is the store's
   *  answer, so every refusal is silent and the section stays. */
  const dropEmptyLastSection = useCallback(
    async (left: BoxRecord, change: number) => {
      const spans = left.sections_detail ?? []
      const last = spans[spans.length - 1]
      if (spans.length < 2 || last === undefined || last.count !== 0 || last.name !== null) return
      const div = last.div
      if (div === undefined || div === null) return
      let record: BoxRecord
      try {
        record = await closeSection(left.box, div, true)
      } catch {
        return
      }
      takeBoxes([record], nextAsk())
      const now = record.sections_detail ?? []
      const end = now[now.length - 1]
      dropDivider(left.box, div, end, false) // the divider taken out was the last one
      const pending = pendingDividerRef.current
      if (pending !== null && pending.box === left.box && pending.div === div) setPendingDivider(null)
      // The pick of the section that went is forgotten. A pick of another one is still good,
      // under the box's new layout token.
      const key = sectionPickKey(left.box, left.bid ?? null)
      const stored = storedSectionPicks()[key]
      if (stored?.div === div) forgetSectionPick(key)
      else if (stored !== undefined && stored.token === (left.layout_token ?? null))
        rememberSectionPick(key, { ...stored, token: record.layout_token ?? null })
      // Back on that box before the answer: the pick on screen may still name what went.
      if (aheadRef.current?.box === left.box) aheadRef.current = null
      if (boxNowRef.current === left.box) setSelectedDiv((pick) => (pick === div ? null : pick))
      // A later box change took the operator elsewhere: this note is not about that box.
      if (boxChangesRef.current !== change) return
      // `S` on a return goes after the restored pick, so it puts the section back only when
      // that pick is the last one, and it refuses while that one holds nothing.
      const kept = storedSectionPicks()[key]
      const earlier =
        kept !== undefined && pickVerdict(kept, now, record.layout_token) === 'fresh' && kept.div !== end?.div
      // A note already on screen was said after the box was left, such as an S's, so it stands.
      setSectionNote(
        (said) =>
          said ?? {
            done: false,
            quiet: true,
            text: 'Removed empty',
            place: null,
            renumbered: null,
            code: null,
            removed: {
              section: last.section,
              box: captureBoxLabel(left.box, left.name),
              back: !earlier && (end?.count ?? 0) > 0,
            },
          },
      )
    },
    [dropDivider, nextAsk, pickVerdict, sectionPickKey, setPendingDivider, takeBoxes],
  )

  /*  THE ID IS TAKEN AT THE PICK, AND THE PICK IS THE ONLY PLACE IT CAN BE TAKEN (D145). The
   *  caller passes the drawer's own id off the row it pressed — `BoxOption.bid` from the list,
   *  or the created box's, straight out of the response that made it. `null` from a caller that
   *  has no id to give is the honest answer and the restore has an arm for it; a lookup here
   *  through `boxRecords` would answer null for a different reason — the list has not arrived —
   *  and the two would be indistinguishable one sitting later. */
  /* The box on screen is being left. What its cards still owe waits for the return, and its sections then go by
   * number: the pick there may be another by then. */
  const leaveSteps = useCallback(() => {
    if (box === null) return
    // The box opens on the new section again, so the step of a card from before its S stands when he is back.
    setLanded(box, (was) => was && leftLanded(was))
    /* This box change drops the S owed here, and the cards behind it are still behind the divider in the box. A
     * counted one is marked; one that `Set aside` took off the counts goes into the kept step. */
    const { total, spots } = behindNowRef.current
    spots.forEach((spot) => strandedRef.current.add(spot))
    const from = atSRef.current.from
    setKept(box, (was) => {
      const held = was?.after.filter((spot) => spot === null).length ?? 0
      const more = Math.max(0, total - spots.length - held)
      if (more === 0) return was && { ...was, later: true }
      const base = was ?? { box, olds: [], after: [], from, to: null, next: null, later: true }
      return { ...base, after: [...base.after, ...Array<null>(more).fill(null)], later: true }
    })
    // An S with no answer may have written its divider, and its note goes with the box.
    if (sectionNote?.failed === 'unanswered' && sectionNote.from?.box === box)
      passedIn(countedInRef.current.slice(0, sectionNote.before ?? 0), box).forEach((spot) => byNumberRef.current.add(spot))
  }, [box, sectionNote, setKept, setLanded])

  const chooseBox = useCallback(
    (value: number, bid: number | null) => {
      if (refuseWhileSaving(false)) return
      // A note about the box being left is not a fact about the next one.
      boxChangesRef.current += 1
      setSectionNote(value === box ? unansweredOnly : null)
      if (value !== box) {
        setBehindS(0)
        // The words about a lost S go with its box, so its hold on the cards goes too. An S still out keeps its own.
        if (sectionInFlightRef.current === null) sectionWaitRef.current = null
        owedSRef.current = null
        leaveSteps()
        setDoneHeld(null)
      }
      // Not while a photo is being taken or is still saving: its card may be bound for that last section.
      const left =
        value === box || busyRef.current || savesOut.current > 0 ? undefined : boxRecords.find((r) => r.box === box)
      if (left !== undefined) void dropEmptyLastSection(left, boxChangesRef.current)
      setBox(value)
      setBoxBid(bid)
      setRecency(touchBox(value))
      setBoxNote(null)
      setRestoreNote(null)
      closeField()
      blurActive()
    },
    [box, boxRecords, closeField, dropEmptyLastSection, leaveSteps, refuseWhileSaving],
  )

  
  useEffect(() => {
    if (openField !== null && openField !== 'box') return
    let live = true
    void readBoxes(() => live)
    return () => {
      live = false
    }
  }, [openField, boxesAsk, readBoxes])

  /* A RESTORED BOX IS CHECKED AGAINST THE STORE, ONCE, AND FAILS SOFTLY
     (D142).

     PHOTOGRAPHING INTO THE WRONG DRAWER IS THE EXPENSIVE FAILURE ON THIS SCREEN, and the
     setup now outlives the browser, so the gap between "the box I last picked" and "a box that
     still exists" is a gap that can be days wide. Between two sittings a box can be deleted
     (D34's panel), or deleted and its number handed to a different physical drawer by
     `next_box_number`'s lowest-free allocation. The first is refused at the shutter anyway;
     the SECOND is refused HERE, and was refused nowhere at all
     until 2026-09-12, because box 7 exists and takes cards — it is simply not the box the
     operator thinks they are looking at.

     SO THE RESTORE FALLS BACK TO NO SELECTION, NEVER TO A GUESS, and it says which box it let
     go of and why. The field opens with focus in it, which is the same state `Pick a box` puts
     the operator in, so the remedy is the press they were going to make anyway.

     IT WAITS FOR `boxesSeen` AND NOT FOR A NON-EMPTY LIST. `boxRecords` starts `[]`, and `[]`
     is also what a store with no boxes answers — judging on emptiness would clear a perfectly
     good restored box every time the fetch was merely slow, which on a cold capture server is
     every time. `boxesSeen` is set only where the answer actually arrived.

     IT RUNS ONCE. `restoredBoxRef` is spent on the first answer — nulled before the verdict,
     so the good path spends it too — because the operator may deliberately re-pick a box this
     effect just cleared, and an ungated version would
     take it straight back off them. What is being judged is the RESTORE, which happens on mount
     and never again.

     THE REUSED NUMBER IS THE ID'S CASE, AND IT WAS REFUSED NOWHERE UNTIL 2026-09-12
     (D153, on D145's id). A reallocated number passes `found !== undefined` because box 7
     exists. The
     paragraph above it — *"the restore falls back to NO SELECTION, never to a guess"* — read as
     though it covered every case, and a reader had no way to tell that the code covered two.
     Photographs then go to an address that does not match the shelf, silently, and D36's realign
     cannot re-bind them: it re-binds a run to the slots its photographs are at NOW, and these
     photographs are in the drawer the operator never meant.

     THE COMPARISON IS THE ID AND IT IS NOT A HEURISTIC. Two rejected signals, for the record,
     because both look serviceable: the NAME turns a rename into a false positive and says
     nothing at all about an unnamed box, and `next_index` drops on a reallocation but drops
     equally on a capture-undo — `doUndo` writes `target.index` back — so a decrease proves
     nothing. `bid` is allocated once at the drawer's creation and never reused, so a
     disagreement is a fact rather than an inference. D36's `refuse_reallocated` already refuses
     a RUN over such a box; this is the same hazard, one step earlier, at the only screen that
     can still prevent it.

     THE ARMS ARE ORDERED, AND THE TWO SILENCES ARE NOT THE SAME SILENCE. D145 keeps an id from
     softening what it cannot see, and the same care applies here in both directions:

       the BOX has no id     The store cannot tell its drawers apart at all — a box holding
                             cards with no registry entry, or a store an older build migrated.
                             The rule that predates the id decides, unchanged, and the restore
                             stands. Clearing here would refuse a good box on EVERY load,
                             forever, over a fault the operator cannot fix from this screen.
       the SETUP has no id   This browser remembered a number before it recorded which drawer
                             that was. One press wide and self-extinguishing — the next pick
                             writes one — and the press is the remedy anyway, so it clears, and
                             says it cannot tell rather than claiming the drawer changed.

     That asymmetry is the whole migration decision and it is deliberate: a browser is one
     re-pick from being certain, and a store is not. */
  const restoredBoxRef = useRef<number | null>(restored.box)
  const restoredBidRef = useRef<number | null>(restored.bid)
  useEffect(() => {
    const wanted = restoredBoxRef.current
    const wantedBid = restoredBidRef.current
    if (wanted === null || !boxesSeen) return
    restoredBoxRef.current = null
    restoredBidRef.current = null
    const found = boxRecords.find((record) => record.box === wanted)
    if (found !== undefined) {
      const bid = found.bid ?? null
      // The store has no id for this drawer: nothing to compare, and the older rule stands.
      if (bid === null) return
      // Both present and equal — the drawer the operator left is the drawer at that number.
      if (wantedBid === bid) return
      setBox(null)
      setBoxBid(null)
      setRestoreNote(
        wantedBid === null
          ? `${captureBoxLabel(found.box, found.name)} may not be the drawer you left — this ` +
              'browser remembered the number before it started recording which box that was, ' +
              'and a deleted box hands its number to the next one. Nothing is selected; pick ' +
              'the drawer in front of you.'
          : /* D153's OWN EXCEPTION SURVIVES D259, confirmed by this file's own test
               ("it says it by number... naming the box now at it (`Epics`) would be telling
               the operator their drawer is something it has never been"). The number is the
               one fact the two drawers share, and this sentence is ABOUT the number's own
               reallocation, not a label identifying the current drawer — D259's "never a bare
               number standing for the drawer" is about identifying a box, which this is not.
               Allow-listed in kit-adoption for the same reason the picker's search suffix is
               (below). */
            `Box ${found.box} is a different drawer now — the one you last captured into was ` +
              'deleted, and its number went to this one. Nothing is selected; pick the drawer ' +
              'in front of you.',
      )
      setOpenField('box')
      return
    }
    setBox(null)
    setBoxBid(null)
    setRestoreNote(
      'The box this browser was last set to is not in the store any more, so nothing is ' +
        'selected. Pick the drawer in front of you.',
    )
    setOpenField('box')
  }, [boxesSeen, boxRecords])

  
  
  const createOfferedBox = useCallback(async () => {
    if (boxBusy) return
    if (boxOffer === null) {
      // Only reachable from an entry that is neither a box nor a name: `0`, or twenty
      // digits. The sentence says what a box is rather than what was wrong with the entry,
      // because both rejected shapes are things a person would call a number.
      setBoxNote('A box number is a whole number, 1 or higher. A name can be anything else.')
      return
    }
    setBoxBusy(true)
    setBoxNote(null)
    try {
      const row = await createBox(
        boxOffer.box === null ? { name: boxOffer.name ?? '' } : { box: boxOffer.box },
      )
      // Folded in rather than re-fetched: the answer IS the row `GET /boxes` would return
      // (`_box_row` renders all three routes), so a round trip would buy nothing and would
      // put a second await between the press and the box being current.
      takeBoxes([row], nextAsk())
      chooseBox(row.box, row.bid ?? null)
    } catch (error) {
      setBoxNote(
        error instanceof ServerError
          ? error.message
          : 'The box could not be created. Check that the app is running on the Mac, then try again.',
      )
    } finally {
      setBoxBusy(false)
    }
  }, [boxBusy, boxOffer, chooseBox, nextAsk, takeBoxes])

  /** ONE PRESS PUTS THE SETUP BACK TO NOTHING CHOSEN (D142).
   *
   *  THE OWNER ASKED FOR IT IN FOUR WORDS: *"a quick clear all settings button"*. Since
   *  2026-09-28 (owner's ruling) the press asks first — `clearOpen`, a `ConfirmSheet` carrying
   *  the sentence that used to sit under the button — and this runs only on confirm. The
   *  receipt toast with Undo stays.
   *
   *  IT CLEARS CHOICES ABOUT CARDS, AND LEAVES THE RIG ALONE. Box, game, set hint, rarity,
   *  finish and product are things the operator decided about the stack in front of them, and
   *  the next stack is a different decision. The camera and the rotation are not decisions about
   *  cards at all — they are which piece of hardware is plugged in and which way it is mounted
   *  (D13), they are the same tomorrow as today, and `useCamera.ts` owns them. Clearing those
   *  would mean re-picking a 4K capture card to start a run that needs none of it re-picked, so
   *  the control says on its face what it leaves behind rather than surprising anybody.
   *
   *  NOTHING IN THE STORE IS TOUCHED AND THE CONTROL IS BUILT TO SAY SO. No route is called,
   *  no card moves, and the copy names the store explicitly — `docs/DESIGN.md`'s register
   *  reserves danger styling for destructive acts, and this is the opposite of one. A control
   *  that could be misread as deleting cards, on the screen where cards are created, is worth
   *  a sentence.
   *
   *  THE GAME GOES TO THE REGISTRY'S DEFAULT, NOT TO NULL, and that is what "nothing chosen"
   *  means for this one field. A fresh browser does not sit on no game: `loadGames` puts it on
   *  `registry.default` and the operator changes it if they want something else. Clearing to
   *  null would leave the screen drawing *"Waiting for the game list from the server"* — the
   *  blocked reason for a registry that has not arrived — which would be a sentence that is
   *  simply untrue, about a fetch that finished minutes ago. */
  const [clearOpen, setClearOpen] = useState(false)
  const clearSetup = useCallback(() => {
    const before: CaptureSetup = { box, bid: boxBid, game, setHint, finish, rarityClaim, product }
    boxChangesRef.current += 1
    setSectionNote(null)
    setBehindS(0)
    if (sectionInFlightRef.current === null) sectionWaitRef.current = null
    owedSRef.current = null
    leaveSteps()
    setDoneHeld(null)
    setBox(null)
    // The id goes with the number it belongs to. A cleared box holding an id would be a claim
    // about a drawer nobody has chosen, and the undo below puts both back together.
    setBoxBid(null)
    setGame(registry?.default ?? null)
    setSetHint('')
    setFinish([])
    setRarityClaim([])
    setProduct(null)
    setBoxNote(null)
    setRestoreNote(null)
    closeField()
    blurActive()
    /* FORGOTTEN OUTRIGHT RATHER THAN OVERWRITTEN WITH NOTHING. The persist effect below will
       write the cleared setup back on the next render anyway; removing the key first is what
       makes the clear true even if this tab is closed before that effect runs. */
    forgetCaptureSetup()
    toast({
      kind: 'receipt',
      icon: 'refresh',
      title: 'Setup cleared.',
      /* WHAT IS *NOT* AFFECTED, because what IS affected is already on screen — every row
         went back to its empty state as the toast appeared. A receipt that recited the six
         fields ran to four lines in the stack and said nothing the operator could not see. */
      body: 'The camera, the rotation and everything in the store are untouched.',
      action: {
        label: 'Undo',
        onPress: () => {
          setBox(before.box)
          setBoxBid(before.bid)
          setGame(before.game)
          setSetHint(before.setHint)
          setFinish([...before.finish])
          setRarityClaim([...before.rarityClaim])
          setProduct(before.product)
        },
      },
    })
  }, [box, boxBid, game, setHint, finish, rarityClaim, product, registry, closeField, leaveSteps])

  /* WHAT ENTER DOES, which is a POLICY and not a control: take the top row if there is one,
     and otherwise make what the offer names. That ordering is what keeps typing `com` from
     making a junk box when `common box 3` is right there — and it is exactly why the offer
     row must not route through here. */
  const takeBoxEntry = useCallback(async () => {
    if (boxBusy) return
    if (boxEnter !== undefined) {
      chooseBox(boxEnter.box, boxEnter.bid)
      return
    }
    await createOfferedBox()
  }, [boxBusy, boxEnter, chooseBox, createOfferedBox])

  /* The rarity list, whole and in the game's own stack order. Never capped: the vocabulary
   * is fixed per game (`pipeline/games.py`) and every member must stay claimable — and since
   * 2026-08-24 every member is claimable BY KEY as well, because `OPTION_KEYS` runs past the
   * digits. This comment described a filter that no longer exists and a nine-chip cap that
   * no longer binds; both were the same stale sentence, and Pokemon's last four rarities
   * were what it was quietly costing. */
  const visibleRarities = useMemo(() => gameEntry?.rarities ?? [], [gameEntry])

  
  const fieldPick = useCallback(
    (nth: number) => {
      if (nth < 0) return
      if (openField === 'rarity') {
        const name = visibleRarities[nth]
        if (name !== undefined) toggleRarity(name)
      } else if (openField === 'section') {
        const span = sectionsDetail[nth]
        if (span !== undefined) {
          pickFromList(span.section === sectionsDetail.length ? null : (span.div ?? null))
          closeField()
        }
      } else if (openField === 'game') {
        const entry = (registry?.games ?? [])[nth]
        if (entry !== undefined) {
          pickGame(entry.key)
          closeField()
        }
      } else if (openField === 'product') {
        const entry = (registry?.products ?? [])[nth]
        // The list ends in "None", which takes the next key.
        if (entry === undefined && nth === (registry?.products.length ?? -1)) {
          setProduct(null)
          closeField()
        }
        if (entry !== undefined) {
          // Re-pressing the claimed product takes it back out, exactly as the finish and
          // rarity cells do. Getting back to NO CLAIM has to be reachable by the same key
          // that made the claim — otherwise the only way out of a wrong product is a page
          // reload, on the screen the operator spends hours in.
          setProduct((current) => (current === entry.key ? null : entry.key))
          closeField()
        }
      } else if (openField === 'camera') {
        const device = camera.devices[nth]
        if (device !== undefined) camera.selectDevice(device.deviceId)
      } else if (openField === 'finish') {
        /* CELL ORDER IS THE GAME'S ENUM ORDER, FLAT — the "no claim" cell that used to sit
         * at position 1 is gone (owner's ruling, 2026-08-23), so digit N is the Nth finish
         * rather than the Nth-minus-one. This branch is the reason that ruling could not be
         * a render-only change: left as it was, `1` would have CLEARED the claim while
         * every other digit picked one finish too far along — silently, on the control the
         * operator uses at feeder pace, with the track drawing the right thing all the
         * while. The digits are the keyboard path this screen is built around, so a
         * one-cell change to the track is always a change here too. */
        const member = (gameEntry?.finishes ?? [])[nth]
        if (member === undefined) return
        if (offeredFinishes !== null && !offeredFinishes.has(member)) return
        // Re-pressing a claimed finish takes it back out, exactly as tapping its own cell
        // does — the toggle rule the removed "no claim" cell handed over to every cell, and
        // since D3's amendment the way to clear the whole claim as well.
        //
        // NO `closeField()` HERE ANY MORE, and it is a real cadence change rather than a
        // tidy-up: a multi-select cannot close on the first press or the second member
        // could never be claimed. The field now closes on Esc or F, which is one more key
        // on a screen that runs at a 623 ms feeder cadence — and it is the rarity field's
        // existing behaviour a few branches up, so the idiom is one the operator already
        // has rather than a second rule for one control.
        toggleFinish(member)
      } else if (openField === 'rotation') {
        const value = ROTATIONS[nth]
        if (value !== undefined) {
          camera.setRotation(value)
          closeField()
        }
      } else if (openField === 'trigger') {
        if (nth === 0) switchTrigger('manual')
        else if (nth === 1) switchTrigger('motion')
        else return
        closeField()
      }
    },
    [
      openField,
      visibleRarities,
      toggleRarity,
      registry,
      pickGame,
      closeField,
      camera,
      gameEntry,
      offeredFinishes,
      toggleFinish,
      switchTrigger,
      pickFromList,
      sectionsDetail,
    ],
  )

  /* THE FIELD KEYS, screen keys (`useScreenKeys`) in the bubble phase — after the `,` leader's
   * capture-phase listener (App.tsx), beside the two run keys the trigger seam owns.
   * `c` and `u` never appear in FIELD_KEYS, so this listener and the triggers cannot
   * contest a press; a key typed into any input is typing, except
   * Esc, which types nothing and must work from inside a filter or the open field
   * becomes a mouse-only trap. Modifier chords pass through untouched for App.tsx's
   * reason: Cmd-R is the browser's, and a shell that eats it broke something it does
   * not own. */
  useScreenKeys(
    (event) => {
      if (event.key !== 'Escape' || openField === null) return
      event.preventDefault()
      setOpenField(null)
      blurActive()
    },
    { repeats: true, inFields: true },
  )
  /* THE CONTROL THE PERSON MOVED THE FOCUS TO, with Tab or an arrow. A focus the screen set, or a click, is not
     one. Where the focus was is read on the way down, and compared once the key is up. */
  const focusFromRef = useRef<Element | null>(null)
  const keyReachedRef = useRef<Element | null>(null)
  const movesFocus = (key: string) => key === 'Tab' || key.startsWith('Arrow')
  useScreenKeys(
    (event) => {
      if (movesFocus(event.key)) focusFromRef.current = document.activeElement
    },
    { capture: true, inFields: true, underLayers: true, withModifiers: true },
  )
  useEffect(() => {
    const reached = (event: KeyboardEvent) => {
      const from = focusFromRef.current
      if (!movesFocus(event.key) || from === null) return
      focusFromRef.current = null
      if (document.activeElement !== from) keyReachedRef.current = document.activeElement
    }
    window.addEventListener('keyup', reached, true)
    return () => window.removeEventListener('keyup', reached, true)
  }, [])

  useScreenKeys(
    (event) => {
      /* THE MOTION PAUSE KEY (owner, 2026-09-24, verbatim): "i'd love it if when i'm on
       * motion mode i get a pause button and/or a super prominent / easy way (maybe
       * spacebar) to just turn off the motion mode... if there was just a pause play of
       * motion by one press that'd be a game change." Space is free — no `SHORTCUTS` row,
       * no App.tsx binding, and `trigger.ts`'s own `manualTrigger` already anticipated it
       * (`manual:Space`) without ever using it. THIS CALLS THE SAME `switchTrigger` THE
       * TRACK'S OWN `1`/`2` OPTIONS CALL (owner correction: "literally be like if i
       * switched it off motion mode ... no new behaviour"). No new state, no new hold,
       * no re-baseline logic of its own — whatever `switchTrigger('motion')` already does
       * on a resume is exactly what happens here too. `event.repeat` is guarded so a
       * finger left on the bar cannot machine-gun the toggle. */
      if (event.key === ' ') {
        /* Space presses a button the person moved to, and Reload Page, where nothing else can be done. */
        const control = event.target instanceof Element ? event.target.closest('button, summary') : null
        if (control !== null && (control === keyReachedRef.current || control.matches('.capture-reload'))) return
        event.preventDefault()
        // A stop that rose under a pause press is not answered unread, and stays up.
        if (event.repeat || control?.closest('.capture-halt') != null) return
        switchTrigger(triggerMode === 'motion' ? 'manual' : 'motion')
        return
      }

      /* THE SECTION PICK'S OWN STEP KEYS (docs/specs/subbox-capture.md §5) — brackets, never
       * letters, so they cannot collide with a field letter or an option keycap. `[` toward
       * the back (a lower section number), `]` toward the front. A box with fewer than two
       * sections has nothing to step between and `stepSection` no-ops. */
      if (event.key === SECTION_BACK_KEY || event.key === SECTION_FRONT_KEY) {
        event.preventDefault()
        stepSection(event.key === SECTION_BACK_KEY ? 'back' : 'front')
        return
      }

      const key = event.key.toLowerCase()
      const field = FIELD_KEYS[key]
      if (field !== undefined) {
        // A letter for a field the chosen game does not draw is dead, not an error: `misc`
        // renders no Rarity or Finish row, and opening an empty picker would render a
        // control with nothing to pick — the not-loaded look this screen avoids by rule.
        if (field === 'rarity' && (gameEntry?.rarities.length ?? 0) === 0) return
        if (field === 'finish' && (gameEntry?.finishes.length ?? 0) === 0) return
        if (field === 'product' && game !== registry?.product_game) return
        event.preventDefault()
        toggleField(field)
        return
      }

      if (openField === null) return

      const nth = OPTION_INDEX.get(key)
      if (nth !== undefined) {
        event.preventDefault()
        fieldPick(nth)
        return
      }
    },
    { repeats: true },
  )

  /* What the video track actually negotiated — CameraPicker carried this readout and the
   * camera field inherits it whole, because it is the one number that makes the screen
   * honest: useCamera asks for 4K with a 720p floor, a constraint is a request, and showing
   * the result is how the owner finds out today's stream came up short BEFORE a box is shot
   * through it. `resize` on a video element is an intrinsic-dimension change — it fires when
   * the HDMI source switches mode mid-session, which a one-shot read at open would miss. */
  const [signal, setSignal] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    const video = camera.videoRef.current
    if (video === null) {
      setSignal(null)
      return
    }
    const read = () => {
      // Zero until the first frame decodes, and zero again after a teardown. Reporting
      // "0 x 0" as a resolution would be worse than reporting nothing.
      if (video.videoWidth === 0 || video.videoHeight === 0) {
        setSignal(null)
        return
      }
      setSignal({ width: video.videoWidth, height: video.videoHeight })
    }
    read()
    video.addEventListener('loadedmetadata', read)
    video.addEventListener('resize', read)
    return () => {
      video.removeEventListener('loadedmetadata', read)
      video.removeEventListener('resize', read)
    }
  }, [camera.videoRef, camera.deviceId, camera.ready])

  const underTarget = signal !== null && Math.max(signal.width, signal.height) < PIPELINE_LONG_EDGE

  const last = shots.length === 0 ? undefined : shots[shots.length - 1]

  
  /* THIS SITTING: the tail of `shots` after the last gap longer than `GAP_MINUTES`.
   *
   * WHY A SITTING AND NOT "SINCE THIS SCREEN LOADED". `shots` is already only what THIS
   * browser took, so the two agree on every day the owner has ever worked. They part on one
   * case and it is the cheap one to rule out: a screen left open overnight, where the load
   * time would count yesterday's drawer as part of this morning's work and offer a card from
   * it under `U`. One subtraction per shot removes that.
   *
   * WHY THIS GAP AND NOT A SECOND ONE. `GAP_MINUTES` is `storeHistory.ts`'s own — the 30
   * minutes `#/` clusters the library drawing by (D121) — and that file records it as a
   * measurement rather than a preference: 30, 60, 120 and 240 all give the owner's store the
   * same answer. A word this product already defines does not get a second definition on one
   * screen; two definitions of "sitting" is how `#/` and `#/capture` come to disagree about
   * what the operator just did.
   *
   * WHAT IT COSTS ON A RELOAD: the whole sitting. `shots` is memory, so a reload empties it
   * and the count restarts at zero. That is exactly today's behaviour, unchanged — and the
   * undo stack's blind arm below is what covers the reload, for the reason its own comment
   * has always given.
   *
   * NOT PER-FRAME WORK. This runs when `shots` changes, which is once per capture — 623 ms
   * apart at the rig's measured cadence — over a list that is one sitting long (555 at the
   * owner's longest). The camera and the trigger never touch it. */
  const sitting = useMemo(() => {
    const gap = GAP_MINUTES * 60_000
    let from = 0
    for (let i = 1; i < shots.length; i += 1) {
      if (shots[i]!.at - shots[i - 1]!.at > gap) from = i
    }
    return shots.slice(from)
  }, [shots])

  /* THE RETURN READ of the rail (`changedElsewhere.tsx`): the sitting is read again, and drawn only on the
     person's press. A sitting that aged out was not changed by another window, so it says nothing. */
  const drawnShots = useRef({ shots, sitting })
  drawnShots.current = { shots, sitting }
  /* The newest read of the strip's labels (`refreshShotLabels`). */
  const labelReadRef = useRef(0)
  /* THE STRIP, DRAWN FROM A FRESH SITTING READ, `held` being the shots it replaces: the return read
     below and the move undo's re-read both draw it. `labelsAt` is the newest label read when this one was asked. */
  const drawSitting = useCallback(
    (cards: CaptureSitting['cards'], boxes: BoxRecord[], held: readonly Shot[], asked: number, labelsAt: number) => {
      if (registry === null) return
      // A label read asked before this one may not draw older places over it.
      if (labelReadRef.current === labelsAt) labelReadRef.current += 1
      const byId = new Map(held.map((shot) => [shot.card.capture_id, shot]))
      setShots(
        cards.map((card) => {
          const known = byId.get(card.capture_id)
          if (known === undefined || known.card.key !== card.key) stampSlot(card.box, card.index)
          /* A kept card keeps its claims, and whether its save was a replay, and takes the store's place words. */
          return known === undefined
            ? shotOf(card, registry)
            : { ...known, unread: false, cardNo: null, card: { ...known.card, ...card, created: known.card.created } }
        }),
      )
      takeBoxes(boxes, asked, true)
      setNextIndex((prev) => ({ ...prev, ...Object.fromEntries(boxes.map((row) => [String(row.box), row.next_index])) }))
    },
    [registry, stampSlot, takeBoxes],
  )
  useChangedElsewhere(async () => {
    if (registry === null) return null
    const saving = () => busyRef.current || savesOut.current > 0
    if (saving()) throw new WriteOut()
    const held = drawnShots.current
    const labelsAt = labelReadRef.current
    const fresh = await getCaptureSitting()
    const unmoved = () => !saving() && drawnShots.current.shots === held.shots
    if (!unmoved()) return null
    const newest = held.sitting[held.sitting.length - 1]
    if (!fresh.open && newest !== undefined && Date.now() - newest.at > GAP_MINUTES * 60_000) return null
    const cards = undoable(fresh)
    const mine = new Map(held.sitting.map((shot) => [shot.card.capture_id, shot.card]))
    const same = (card: CardSummary) => {
      const shown = mine.get(card.capture_id)
      return shown !== undefined && standsAs(shown, card)
    }
    if (cards.length === held.sitting.length && cards.every(same)) return null
    const asked = nextAsk()
    const boxes = (await getBoxes()).boxes
    return () => {
      if (!unmoved()) return
      drawSitting(cards, boxes, held.shots, asked, labelsAt)
      setUndoNote(null)
      setReplayed(null)
    }
  })

  /* THE HEAD'S THIRD COUNTER: `matched_here` for this sitting's keys, polled only while the switch is on
     and a card exists, about 3 s while the reader works and 20 s otherwise. The server never probes the
     watcher's lock on this path, so polling cannot stop it starting. */
  const [matchedHere, setMatchedHere] = useState(0)
  const sittingKeys = useMemo(() => sitting.map((shot) => shot.card.key), [sitting])
  usePoll<MatchSweep>({
    fn: () => getMatchSweep(sittingKeys),
    onData: (answer) => {
      setSweepDown(false)
      setSweepOn(answer.on)
      setMatchedHere(answer.matched_here ?? 0)
    },
    onError: () => setSweepDown(true),
    liveMs: 3_000,
    idleMs: 20_000,
    isLive: (answer) => answer.running,
    enabled: sweepOn === true && sittingKeys.length > 0,
  })

  /* THE ODOMETER COUNTS THE SITTING, AND THE SPLIT UNDERNEATH SAYS WHERE IT WENT.
   *
   * It counted `shots.filter((shot) => shot.card.box === box)` until 2026-09-12, so changing
   * the Box field restarted the figure at zero mid-sitting. Measured on the owner's store by
   * clustering `captured_at` at `GAP_MINUTES`: the 2026-09-01 sitting ran 555 cards in 23.9
   * minutes across boxes 3 → 4 → 5 and this stat read 394 → 0 → 56 → 0 → 105; the 2026-09-11
   * sitting ran 536 in 46.2 minutes across boxes 4 and 1 and read 214 → 0 → 322. Two of ten
   * sittings, 1,091 of 2,535 cards — the figure was wrong for 43% of the store.
   *
   * THE SPAN AND THE GAP COUNT STAY IN ONE DRAWER'S INDEX SPACE, because that is the only
   * space either means anything in: box 3 #394 beside box 4 #1 is not a span of 1–394, it is
   * two spans, and the subtraction that finds a hole would report 337 of them. `span` is the
   * CURRENT drawer's within this sitting; `gaps` is summed per drawer, so a hole left behind
   * in box 3 is still on screen after the hand has moved to box 5 — which the old per-box
   * figure could not do either.
   *
   * `ids` IS COUNTED OVER THE WHOLE SITTING, because a `capture_id` is per photograph: two
   * shots sharing one is the same defect whichever drawers they landed in. */
  const runCount = useMemo(() => {
    if (sitting.length === 0) return null

    // One entry per drawer, ordered by when the hand first opened it. A drawer returned to
    // later is one entry, not two — the split is where the sitting went, not a tape of the
    // switches.
    const order: number[] = []
    const byBox = new Map<number, number[]>()
    for (const shot of sitting) {
      const seen = byBox.get(shot.card.box)
      if (seen === undefined) {
        byBox.set(shot.card.box, [shot.card.index])
        order.push(shot.card.box)
      } else {
        seen.push(shot.card.index)
      }
    }

    let gaps = 0
    const drawers = order.map((which) => {
      const indices = byBox.get(which)!
      const low = Math.min(...indices)
      const high = Math.max(...indices)
      gaps += high - low + 1 - new Set(indices).size
      return { box: which, shots: indices.length, low, high }
    })

    const ids = new Set(sitting.map((shot) => shot.card.capture_id ?? `none:${shot.card.key}`))
    const here = box === null ? undefined : drawers.find((drawer) => drawer.box === box)

    return {
      shots: sitting.length,
      drawers,
      span: here === undefined ? null : { low: here.low, high: here.high },
      gaps,
      ids: ids.size,
    }
  }, [box, sitting])

  
  /* THE UNDO STACK IS THIS SITTING'S OWN SHOTS, NEWEST FIRST, WHATEVER DRAWER THEY WENT IN.
   *
   * It was `shots.filter((shot) => shot.card.box === box)` until 2026-09-12 — a filter on a
   * field the operator changes with one keystroke, so switching the Box field mid-sitting
   * refilled the stack from the NEW drawer. Capture-undo deletes the record AND the
   * photograph (D10 ruling 1), so what sat under `U` was never a display: it was a hard
   * delete aimed where the hand had not been.
   *
   * MEASURED ON THE OWNER'S STORE, at all three real mid-sitting switches: 394, 56 and 214
   * shots left the stack at the instant the field changed. 664 photographs that had been one
   * keypress from a correction, and then were not reachable at all.
   *
   * THE SHARPER ARM HAS NOT FIRED AND IS ONE KEYSTROKE AWAY. All three real switches went to
   * a drawer that was empty, so the fall-through offered nothing. Switch instead to a drawer
   * already fed — a top-up, which is most of what a second drawer is for — and the old code
   * offered ITS high-water card, with a null label, for `U` to delete: box 2 has stood at
   * #543 through nine consecutive sittings, 19 days old, the whole time.
   *
   * NOT "reset the stack on a box change", which hides the card just shot rather than
   * offering it. The order is the order the hand took them, and `spansDrawers` puts the
   * drawer on every row, so `Box 3 · 412` and `Box 4 · 1` sit adjacent — which is what
   * actually happened.
   *
   * THE WALK IS STILL CORRECT ACROSS DRAWERS, and this is the property that makes the whole
   * change safe. `undoBack` walks the plan in order and the server removes only the newest
   * card in a box (`server/capture_server.py`'s DELETE route). Reverse-chronological over the
   * sitting preserves reverse-chronological WITHIN each drawer, so every target is still its
   * own box's newest when it is reached: B4 #2, B4 #1, B3 #411, B3 #410 is four legal deletes
   * in that order. A target that is not the newest earns a refusal naming the one that is —
   * `undoBack` already renders exactly that — and never a mid-box delete.
   *
   * THE BLIND ARM IS KEPT AND NARROWED TO AN EMPTY SITTING. Its job, in its own words, is a
   * card captured before this session loaded: with no shots in hand there is nothing else to
   * offer and the server's high-water mark is the honest answer, which is what covers a
   * reload. With shots in hand that job is done by the shots, and leaving the arm live is
   * precisely what aimed `U` at another drawer. What is given up is named: where another
   * device writes into the drawer this one is shooting, the head is now this hand's card, the
   * server refuses it, and the note says which position is undoable. A loud wrong answer in
   * place of a quiet deletion of a card this operator never took. */
  const boxNameOf = useCallback(
    (number: number) => boxRecords.find((record) => record.box === number)?.name ?? null,
    [boxRecords],
  )
  /* THE BLIND ARM'S CARD IS READ BEFORE IT IS OFFERED: an undo aims by `cid`, and `GET /status`'s
   * high-water mark (minus one, zero for an empty or unknown box) is only a number. A read that
   * fails, or a box with no card there, offers nothing. */
  const serverNewest = sitting.length === 0 && box !== null && nextForBox !== undefined ? nextForBox - 1 : 0
  const [head, setHead] = useState<{ box: number; card: InventoryCard } | null>(null)
  /* The box whose newest card could not be read. */
  const [headFailed, setHeadFailed] = useState<number | null>(null)
  const [headAsk, setHeadAsk] = useState(0)
  /* A move undo can change the card at the same number, so it asks for this read again. */
  const [headRead, setHeadRead] = useState(0)
  useEffect(() => {
    if (box === null || serverNewest < 1) return
    let live = true
    getInventoryBox(box)
      .then((read) => {
        const card = read.cards[`${box}/${serverNewest}`]
        if (!live) return
        /* A moved card's old place is no capture: it has no photo, and no undo can delete it. */
        setHead(card === undefined || card.state === 'moved' ? null : { box, card })
        setHeadFailed(null)
      })
      .catch(() => {
        if (!live) return
        setHead(null)
        setHeadFailed(box)
      })
    return () => {
      live = false
    }
  }, [box, serverNewest, headAsk, headRead])
  const undoStack = useMemo<UndoTarget[]>(() => {
    if (sitting.length === 0) {
      if (box === null || head === null || head.box !== box || head.card.index !== serverNewest) return []
      // NO LABEL: no capture response stands behind this row.
      const { cid, capture_id: captureId } = head.card
      return [{ box, index: serverNewest, label: null, cid: cid ?? null, captureId: captureId ?? null, sectionDiv: null, boxName: boxNameOf(box), cardNo: null, unread: false }]
    }

    /* THE WHOLE SITTING, NEWEST FIRST — UN-1, the owner's own example: from capture 36, the
     * 13th newest is capture 24, and the cap that put it out of reach is gone (D164, Q1). The
     * strip that draws this scrolls rather than growing the page (CaptureScreen.css). */
    return sitting
      .slice()
      .reverse()
      .map((shot) => ({
        box: shot.card.box,
        index: shot.card.index,
        label: shot.card.label === '' ? null : shot.card.label,
        // The capture response's own name for the photograph it just wrote (D172).
        cid: shot.card.cid ?? null,
        captureId: shot.card.capture_id,
        sectionDiv: shot.card.section_div ?? null,
        boxName: boxNameOf(shot.card.box),
        cardNo: shot.cardNo ?? null,
        unread: shot.unread === true,
      }))
  }, [box, boxNameOf, head, serverNewest, sitting])

  /* WHETHER THE STRIP NAMES A DRAWER ON EVERY ROW — it does the moment what is IN VIEW spans
   * more than one, and then on every row rather than only the rows that differ from the Box
   * field. A label on some rows makes the unlabelled ones read as "the current drawer", which
   * is the exact inference the old box filter invited and this change exists to end. With one
   * drawer in view there is nothing to disambiguate and the Box field two panels up already
   * says which, so the caption stays off the photograph.
   *
   * OVER `undoStack` AND NOT THE SITTING: switch drawers, shoot ten, and the strip is one
   * drawer again. Nothing in view is ambiguous, so nothing in view is labelled. */
  const spansDrawers = useMemo(
    () => new Set(undoStack.map((target) => target.box)).size > 1,
    [undoStack],
  )

  /* THE STRIP'S OWN ROW COUNT NEVER SHRINKS DURING A SITTING (D313). The desktop layout wraps
   * the strip onto a second grid row past five cards; a granular remove (section 6) can drop
   * the count back under that line while the operator is still mid-shoot, and the footer
   * losing a row would move the Stack card that sits under it — exactly the "moves where the
   * REST of it is" D313 forbids. `stripFloor` is the highest row count this sitting has shown,
   * and ghost cells below pad the grid back up to it; it resets only when the strip goes
   * empty, which is the one case nothing is reserving space for. */
  const [stripFloor, setStripFloor] = useState(0)
  useEffect(() => {
    setStripFloor((prev) => (undoStack.length === 0 ? 0 : Math.max(prev, undoStack.length)))
  }, [undoStack.length])

  /* WHAT ONE PRESS OF `U` DELETES IS `undoStack[0]`, and there is deliberately no binding
   * for it any more. There used to be an `undoTarget`, and every guard on this screen read
   * it; now the depth is the only thing that varies and `undoBack` takes it as an argument,
   * so a second name for "the top of the stack" would be a second thing to keep in step
   * with the first. `doUndo` is the nullary call the trigger seam still needs.
   */

  /** A PICKED SECTION WENT STALE UNDER THE HAND — `section_gone` (a bad key or a stale
   *  layout token) or `layout_token_required` (no token to send at all). NOTHING WAS WRITTEN
   *  (the wire contract's own promise), so this HALTS rather than silently reverting — the
   *  Opus review's second finding: no capture may happen before the owner answers. It re-reads
   *  the box, and if the box still holds the divider of the picked section, the halt offers to
   *  "Keep" it, under the number it has now; either way it also offers "Use the last section". One of those
   *  two presses is the only way past it — there is no generic Resume for this halt (see the
   *  `Halt` type). `doSection` calls it only for an S with a card pressed behind it: with none,
   *  its own inline refusal carries the server's sentence. */
  const handleSectionMismatch = useCallback(
    async (code: string, text: string, about: AimedAt, retake: boolean, lens?: string, press?: number) => {
      sectionStopRef.current = true
      // THE STORED PICK REVERTS NOW — whatever the operator answers, a stale localStorage
      // entry must not survive to mislead the NEXT restore.
      forgetSectionPick(sectionPickKey(about.box, about.bid))
      if (aheadRef.current?.box === about.box) aheadRef.current = null
      // The pick on screen is that box's only while that box is on screen.
      if (boxNowRef.current === about.box) {
        setSelectedDiv(null)
        setSectionPickNote(null)
      }
      const ordinal = about.section?.section ?? null
      // The stop goes up before the re-read, so no press lands in a silent gap. PINNED NOW (finding 6):
      // it is about THIS box and THIS bid, and its two actions check the live ones again at press time.
      const raised: Extract<Halt, { where: 'section' }> = {
        where: 'section',
        code,
        text,
        box: about.box,
        bid: about.bid,
        ordinal,
        name: about.section?.name ?? null,
        keepDiv: null,
        retake,
        lens,
        press,
        reading: ordinal !== null,
      }
      setHalt(raised)
      const picked = about.section
      let keepDiv: string | null = null
      let keepSpans: readonly SectionDetail[] | undefined
      let gone = false
      try {
        const asked = nextAsk()
        const answer = await getBoxes()
        const fresh = answer.boxes.find((entry) => entry.box === about.box)
        if (fresh !== undefined) {
          takeBoxes([fresh], asked)
          // A server with no keys gives nothing to follow.
          if (picked !== null && picked.div != null) {
            const now = sameSection(picked, about.spans, fresh.sections_detail)
            keepDiv = now.span?.div ?? null
            keepSpans = fresh.sections_detail
            gone = now.gone
          }
        }
      } catch {
        // The re-read itself failed — `keepDiv` stays null, and the halt offers only the
        // one action the box's OLD record can still support: the last section.
      }
      // Only the stop this read was for: one already answered stays answered.
      setHalt((prev) => (prev === raised ? { ...raised, keepDiv, keepSpans, gone, reading: false } : prev))
    },
    [nextAsk, sectionPickKey, takeBoxes],
  )

  /* `retrySaving` is built once, so it reaches the newest handler through a ref. */
  const sectionMismatchRef = useRef(handleSectionMismatch)
  sectionMismatchRef.current = handleSectionMismatch

  /* The dispenser's `photoTaken`, set once `useDealer` runs below `doCapture`. It runs the save
   * at once and, while dealing, retries it once from the same bytes. */
  const photoTakenRef = useRef<Dealer['photoTaken']>((save) => save())
  /* The dispenser's `photosSaved`, for `retrySaving`, which is built above `useDealer`. */
  const photosSavedRef = useRef<() => void>(() => {})
  /* Hands on the cards of a server stop that `retrySaving` takes down. */
  const serverStopClearedRef = useRef<() => void>(() => {})
  /* The dispenser's `mayPhotograph`: one photo per dealt card, and not before its push is answered. Asked
   * before the frame is grabbed, so a refused fire costs no capture id and no save. */
  const mayPhotographRef = useRef<Dealer['mayPhotograph']>(() => true)
  /* The dispenser's `sighted`: the trigger saw what may be a card, so no card is pushed on top of it. */
  const sightedRef = useRef<Dealer['sighted']>(() => {})
  const watchedRef = useRef<Dealer['watched']>(() => {}) // the dispenser's log of what the camera saw
  /* A Start found the stand unlike the armed baseline: said until it reads as armed, or a landing changes it. */
  const [standChanged, setStandChanged] = useState(false)
  /* A press that takes no photo says why, under the dispenser button. The line replaces the dealer's
   * own in a slot that already holds two lines, so nothing moves (D313). The dealer's refusal lasts a
   * few seconds; the camera's stands until the camera is ready, any other until the next photo. */
  const [pressNote, setPressNote] = useState<{ kind: 'dealer' | 'camera' | 'next'; text: string } | null>(null)
  useEffect(() => {
    if (pressNote?.kind !== 'dealer') return
    const t = setTimeout(() => setPressNote(null), 4_000)
    return () => clearTimeout(t)
  }, [pressNote])
  useEffect(() => {
    if (camera.ready) setPressNote((note) => (note?.kind === 'camera' ? null : note))
  }, [camera.ready])
  /* A frame is being grabbed: `busyRef` alone also covers an undo or a remove. */
  const grabbingRef = useRef(false)
  /* A photo this page holds and the store has not answered for, so leaving would drop it. */
  const [photoOut, setPhotoOut] = useState(false)
  /* Where the next card will land, for naming a card whose save has not come back. */
  /* `n` is the card's number within `section` (D260), null where it is not known: the stored slot mark would
   * name another card. */
  const nextCardRef = useRef<{ box: number | null; name: string | null; section: number | null; n: number | null }>({
    box: null,
    name: null,
    section: null,
    n: null,
  })
  nextCardRef.current = {
    box,
    name: box === null ? null : boxNameOf(box),
    section: nextSection,
    n: nextCaptureCardNumber ?? (!pickUndrawn && nextForBox === 1 ? 1 : null),
  }
  /* The last number given to a card whose answer has not yet reached a render: the next card of that section
   * is one past it. Dropped as soon as the screen's own next number moves. */
  const assignedRef = useRef<{ box: number | null; section: number | null; n: number } | null>(null)
  useEffect(() => {
    assignedRef.current = null
  }, [nextCaptureCardNumber, nextSection, nextForBox, box])
  /* `fired`: the trigger asks, which tells the dispenser that a card may be there. A press does not. */
  const doCapture = useCallback(async (fired = true) => {
    // While any photo is held unsaved nothing new is captured: Retry saving comes first.
    if (photoHeld()) return
    if (!mayPhotographRef.current(fired)) return
    if (busyRef.current || (savesOut.current > 0 && !dealingRef.current)) {
      // The card is at the lens whatever is still saving: a photo, or an undo.
      const last = grabbingRef.current || savesOut.current > 0 ? 'one' : 'change'
      if (halt === null) setPressNote({ kind: 'next', text: `No photo taken: the last ${last} was still saving. Press Capture again.` })
      return
    }
    // A halted run ignores the trigger entirely. Not "queues it": spec 5.5 rejected
    // queue-and-continue outright, because photos held in the browser and not yet on the Mac
    // are a second place inventory lives, and D13 has exactly one.
    // `gameEntry` rather than `game`, and it is not belt-and-braces: it is the guard that
    // makes the send below type-check without a non-null assertion, and it also refuses the
    // one state a bare `game !== null` would let through — a key the registry no longer
    // carries, after a server restart under a running session.
    if (halt !== null || sectionStopRef.current || box === null || gameEntry === null) return
    // An unverified game cannot be captured at all (D22): no export exists, so the record
    // could never be joined. The server refuses it as `game_unverified` and this refuses it
    // one step earlier so the run is not halted by a refusal the screen could see coming.
    // NOT the same test as `catalogued` — see the message rendered under the Game field.
    if (gameEntry.unverified) return
    // Every other block has its words on screen already; the camera's answer is to this press.
    if (!camera.ready) {
      setPressNote({
        kind: 'camera',
        text: camera.started
          ? 'No photo taken: the camera is not sending video. Reopen it, then press Capture.'
          : 'No photo taken: the camera is off. Turn it on, then press Capture.',
      })
      return
    }

    // LIVE EXPIRY, NOT ONLY AT RESTORE (finding 5) — a pick can go stale while the page just
    // sits open, no navigation and no re-mount to trigger the restore effect above. Checked
    // here, before the request goes out. An expired pick halts (D300); a gone one falls back
    // with a note rather than bouncing off a 409 the screen could see coming.
    // It reads the stored pick even before the restore effect has answered (`selectedDiv` still
    // null): an expired pick stops a press that lands in that window too (D300).
    if (haltIfPickExpired()) return
    if (dropGonePick()) {
      setPressNote({ kind: 'next', text: 'No photo taken: your section pick is gone. Check the Section row, then press Capture.' })
      return
    }

    // Both read at the press: an S still out moves the aim, and a later re-pick does not.
    const ahead = sectionInFlightRef.current
    const behind = sectionAhead(box)
    if (behind !== null) behind.cardBehind = true
    const aim = aimNow()
    // A pick the box list does not show yet names no section of that list.
    const about: AimedAt = { box, bid: boxBid, section: pickAhead() !== null ? null : pickedSection, spans: sectionsDetail }
    goneOwedRef.current = false // a card pressed here goes where the row says
    const lens = lensMark()
    busyRef.current = true
    grabbingRef.current = true
    setBusy(true)
    setPhotoOut(true)
    setPressNote((note) => (note?.kind === 'next' ? null : note))
    setSectionPickNote((note) => (note === UNREAD_PICK_NOTE ? null : note))
    let saving = false // the frame is grabbed and the save is out
    let sent = false // this save was answered and applied
    let answered!: (ok: boolean | Promise<boolean>) => void
    const prior = applyTail.current
    const press = ++pressRef.current
    // Set before the grab, so an S pressed during it waits for this card.
    applyTail.current = new Promise<boolean>((resolve) => (answered = resolve))
    try {
      let frame: string
      try {
        frame = await camera.grabFrameJpeg()
      } catch (err) {
        // A capture that produced no frame is a capture that produced no record. Same halt,
        // different remedy — the run stops either way. No request was made. Only a `CameraRefusal` is
        // written for the person. The fallback asks only for what can be done while this halt is up.
        cardNotRecorded(press)
        const own = err instanceof CameraRefusal
        if (!own) console.error('The camera frame could not be taken.', err)
        haltOnFailure({
          where: 'camera',
          text: own ? err.message : CAMERA_GAVE_NOTHING,
          code: null,
          unencoded: err instanceof EncodeRefusal,
        })
        return
      }

      // Trimmed once, so what is shown under the photo is exactly what was sent.
      const hint = setHint.trim() === '' ? undefined : setHint.trim()

      
      // A held id is a lost response to resend: only when no save is out. Else this photo's own id.
      const captureId = (savesOut.current === 0 ? captureIdRef.current : null) ?? newCaptureId()
      // The number this card is to take, said before the store has answered: the next one of its section, plus
      // every unsaved card ahead of it. A card behind an S still out goes to a section with no number yet.
      const slot = nextCardRef.current
      const given = assignedRef.current
      const follows = given !== null && given.box === slot.box && given.section === slot.section
      const slotNumber = behind !== null ? null : follows ? given.n + 1 : slot.n
      if (slotNumber !== null) assignedRef.current = { box: slot.box, section: slot.section, n: slotNumber }
      /* A frame that is let go takes no card, so the number it was given is the next card's again. */
      const giveBackNumber = () => {
        const last = assignedRef.current
        if (slotNumber !== null && last !== null && last.box === slot.box && last.section === slot.section)
          assignedRef.current = { ...last, n: last.n - 1 }
      }
      const heldLabel =
        slot.box === null ? 'A photo' : unsavedCardName(captureBoxLabel(slot.box, slot.name), slot.section, slotNumber)
      // A resent id keeps the name it was first given: that is the card a reload asks for.
      if (!unsavedIds.current.includes(captureId)) {
        unsavedIds.current.push(captureId)
        if (slot.box !== null && slotNumber !== null) captureNames.current.set(captureId, heldLabel)
      }
      syncCaptureIds()
      // The photo is taken: the shutter is free again, the save carries on behind it.
      saving = true
      savesOut.current += 1
      grabbingRef.current = false
      busyRef.current = false

      const sendFrame = () =>
        capture({
          box,
          imageBase64: frame,
          // ALWAYS SENT, never omitted, unlike the two claims below it — D21 makes the game
          // required because nothing downstream can infer one. See the `game` state.
          game: gameEntry.key,
          setHint: hint,
          // Omitted when nothing has been claimed, so the sidecar records no `variant` and
          // D3's rungs 2 and 3 stay live for this card. See NO_CLAIM_LABEL. Byte-identical
          // to the rarity claim's rule on the next line, which is what D3 asked for when it
          // made the two claims one shape.
          variant: finish.length === 0 ? undefined : finish,
          // Same omission rule one claim over (D23): an empty claim sends no key, the
          // sidecar records nothing, and the ladder walks as if the field never existed.
          rarityClaim: rarityClaim.length === 0 ? undefined : rarityClaim,
          // C10, and the omission rule is the other two's exactly: no claim sends no key,
          // and the sidecar stays a record of claims actually made. What is NOT here is a
          // default — an unclaimed code card reaches the Codes screen as unclaimed and is
          // refused by both channel lanes, which is the loud outcome. Writing `booster`
          // here would be the quiet one.
          product: product ?? undefined,
          captureId,
          // THE PICKED SECTION, BY ITS DIVIDER KEY (subbox-capture.md 1.2) — `null` (the
          // default, the last section) omits the field, so a browser that never picks stays
          // byte-identical to a capture before this feature existed (I1).
          section: aim.div ?? undefined,
          // REQUIRED ALONGSIDE `section` (the Opus review's own guard against a stale key
          // surviving a re-space) — omitted along with it.
          layoutToken: aim.div === null ? undefined : aim.token,
        })
      const applyAnswer = (card: Awaited<ReturnType<typeof capture>>) => {
        // Answered, so the next photograph gets its own id. Cleared on a replay too: the
        // ambiguity that id existed to resolve is now resolved. Through `rememberCaptureId`,
        // so the stored copy goes with it — an id left in the store after the server has
        // answered would be resent by the next capture and would answer for the wrong card.
        settleCaptureId(captureId)
        // An answer can land after a box change: what it says of the pick is about its own box only.
        const onScreen = boxNowRef.current === card.box
        if (card.created && card.capture_id === captureId) rememberTaken(captureId, frame)
        /* `created: false` means this id had already been committed — the halt before it
         * lost a response, not a card. The server returned the original position and burned
         * no index, which is only true because the id was held across the halt.
         *
         * Surfaced rather than swallowed, because the operator is holding a card and needs
         * to know whether it has a position. Cleared by the next capture that creates one. */
        setReplayed(card.created ? null : card.label)
        setShots((prev) => {
          // A replayed capture_id returns the original card with `created` false. Guarding on
          // the key rather than on `created` keeps that from appending a second entry for one
          // physical card, which would put a phantom position under the undo control.
          if (!prev.some((shot) => shot.card.key === card.key))
            return [...prev, { card, setHint: hint ?? null, finish, game: gameEntry, at: Date.now() }]
          // The sitting read can draw a card before its replay answers: that row is a replay now.
          return card.created
            ? prev
            : prev.map((shot) => (shot.card.key === card.key ? { ...shot, card: { ...shot.card, created: false } } : shot))
        })
        setNextIndex((prev) => ({ ...prev, [String(card.box)]: card.index + 1 }))
        // D58, R1d: the box's on-hand count after THIS capture, off the same response —
        // never a client increment, which would drift the moment the server refused a
        // replay or another device wrote into the same box.
        // A POOLED OR UNLABELED PLACE CARRIES `box_total: 0` (the server's own degraded
        // block): that is "no count", not "an empty box", so it never overwrites the row.
        if (card.place.located !== false && card.place.label !== null) patchOnHand(card.box, card.place.box_total)
        // THE SECTION THE CARD ACTUALLY LANDED IN, READ AFTER THE WRITE
        // (subbox-capture.md 1.2) — correct after a re-space too, and null only for a pooled
        // card. `patchSectionCount` moves the Section row's own "next card N" the same way
        // `patchOnHand` moves the Box row's, off the same response rather than a re-fetch.
        if (card.section_div !== undefined && card.section_div !== null) {
          patchSectionCount(card.box, card.section_div, 1)
        }
        // THE BOX'S LAYOUT TOKEN AFTER THE WRITE — moves when this very capture caused a
        // re-space, so the NEXT aim at this box carries the fresh one rather than a stale
        // one this capture itself invalidated.
        //
        // FINDING 1: A CHANGED TOKEN MEANS EVERY `sections_detail[].div` KEY MAY NOW NAME A
        // DIFFERENT SECTION, not only the one this capture happened to land in — an
        // incremental patch of `layout_token` alone (what this used to do) left `selectedDiv`
        // and the rest of `sectionsDetail` pointing at the OLD layout, a stale key that could
        // silently resolve to the wrong section on the very next aim. `card.section_div` is
        // the one key the wire contract guarantees still names where THIS card actually went
        // (subbox-capture.md 1.2), so a token change re-points the pick there and re-reads the
        // whole record rather than patching one field of a now-untrustworthy one.
        if (card.layout_token !== undefined && card.layout_token !== null && card.layout_token !== aim.token) {
          rekeyRef.current = { box: card.box, div: card.section_div ?? null, token: card.layout_token }
          // With no section and no token sent, the token was only learned: no pick was made, so none is stored.
          const learned = aim.div === null && aim.token === undefined
          if (!learned) {
            if (onScreen) setSelectedDiv(card.section_div ?? null)
            if (card.section_div != null) {
              // A new key for an expired pick does not make it fresh (D300): the next press still stops.
              const held = storedSectionPicks()[sectionPickKey(card.box, boxBid)]
              const expired = held !== undefined && Date.now() - held.at > GAP_MINUTES * 60_000
              rememberSectionPick(sectionPickKey(card.box, boxBid), {
                div: card.section_div,
                at: expired ? held.at : Date.now(),
                token: card.layout_token,
              })
              aheadRef.current = { box: card.box, div: card.section_div, token: card.layout_token, at: nextAsk(), ...sectionSaid(card) }
            } else {
              forgetSectionPick(sectionPickKey(card.box, boxBid))
              aheadRef.current = null
            }
          }
          const asked = nextAsk()
          setPickReadFailed(false)
          void getBoxes()
            .then((answer) => {
              const fresh = answer.boxes.find((entry) => entry.box === card.box)
              if (fresh !== undefined) takeBoxes([fresh], asked)
            })
            /* Unread, the row stays as it was, under its old token: the pick is drawn from what the answer said,
             * and an old key is refused by the server. A new token on old keys could name another section. */
            .catch(() => setPickReadFailed(true))
        } else {
          // THE TOKEN DID NOT MOVE — REFRESH THE PICK'S OWN CLOCK (finding 5): a capture into
          // it is the act that proves the sitting is still going, so it re-arms the 30-minute
          // window from now rather than from whenever the pick was first made.
          if (aim.div !== null) touchSectionPick(aim.div, aim.token ?? null)
          // A held pick the box row still lags: this card moves its next number.
          const lagged = aheadRef.current
          if (lagged !== null && lagged.box === card.box && lagged.div === card.section_div)
            aheadRef.current = { ...lagged, ...sectionSaid(card) }
        }
        // A card saved in the section of a counted card from before a landed S may be that card.
        if (landedOpen.current.some((spot) => spot.box === card.box && spot.div === aim.div)) setCaughtUp(true)
        // And it may be any counted card of its box: a line about that box, read from another one, says so.
        if (card.created)
          countedInRef.current.forEach((spot) => {
            if (spot.box === box) maybeSavedRef.current.add(spot)
          })
        /* A kept step asks for a card in an older section, and a section is older only once its S has landed. A card
         * saved there was picked back for that step, so the step stops asking for one. Where cards go anyway, the
         * screen cannot tell it from the next card of the pile, and `Done` ends the step. */
        const older = aim.div
        if (card.created && older !== null && owedSRef.current?.box !== card.box) {
          const id = card.capture_id ?? card.key
          setKept(card.box, (was) => {
            if (was === null || was.to === null || (was.next ?? was.to).div === older) return was
            const asked = (spot: Spot | null) => spot?.div === older
            const old = was.olds.findIndex(asked)
            const late = old === -1 ? was.after.findIndex(asked) : -1
            const spot = old === -1 ? was.after[late] : was.olds[old]
            if (spot === null || spot === undefined) return was
            fedRef.current.set(id, { step: was, list: old === -1 ? 'after' : 'olds', spot })
            return { ...was, olds: was.olds.filter((_, at) => at !== old), after: was.after.filter((_, at) => at !== late) }
          })
        }
        stampSlot(card.box, card.index)
        setFlash((prev) => prev + 1)
        if (card.created) setCaptureTick((prev) => prev + 1)
        setUndoNote(null)
        // A saved card ends the word that a section is still empty.
        if (onScreen) setSectionNote((note) => (note?.quiet === true && note.removed === undefined ? null : note))
        // Not the word about a pick pressed while this card was saving: that stands until the next press.
        if (onScreen) setSectionPickNote((note) => (note === UNREAD_PICK_NOTE ? note : null))
        // A card saved in that box since the S that started no section.
        const owed = owedSRef.current
        if (owed !== null && owed.box === card.box && press > owed.after) {
          const id = card.capture_id ?? card.key
          const spare = owed.spare > 0
          if (spare) owed.spare -= 1
          /* Only the screen's own retake is known to be the card it is taken for. Any other may be one counted
           * from in front of the S, or the next card: no count drops, and the lines ask only for those not fed. */
          const guessed = owed.taking !== true
          if (guessed && atSRef.current.all > 0) setCaughtUp(true)
          if (owed.ahead > 0) {
            // A card the note asked for first. The last of them ends the ask.
            owed.took.push({ id, spare, guessed })
            owed.ahead -= 1
            owed.taking = false
            if (owed.ahead === 0)
              setSectionNote((note) => (note?.cardAhead === 'lost' ? { ...note, cardAhead: 'captured' } : note))
          } else {
            // It went without the S. A card behind that S still goes after its divider, so the count and the
            // order stay. With none behind, no card waits on it. The note stays, in words that are true now:
            // nothing else says that no section was started.
            if (!behindOpen.current) {
              owedSRef.current = null
              setBehindS(0)
            }
            setSectionNote((note) =>
              note === null || note.done || note.quiet
                ? note
                : { ...note, savedSince: true, atStop: undefined, cardAhead: undefined, cardBehind: undefined, times: undefined },
            )
          }
        }
        // UN-15: a card behind the divider is "built on" (undo.md 11.1) — this capture is in
        // the SAME box as the pending divider, so its own undo takes over.
        if (pendingDividerRef.current !== null && pendingDividerRef.current.box === card.box) {
          setPendingDivider(null)
        }
      }
      try {
        // The store never commits card 2 before card 1: this frame waits in memory for the earlier
        // answer, and a failed earlier save holds it (never sends) until Retry saving.
        const card = (await photoTakenRef.current(async () => {
          const after = ahead === null ? null : await ahead
          if (behind?.dropped === true) throw new SectionDropped()
          // A section picked after S wins: it keeps its key, under the token that S answered with.
          if (after !== null && after.box === box)
            Object.assign(aim, { div: behind === null ? (aim.div ?? about.section?.div ?? null) : after.div, token: after.token })
          if (!(await prior)) throw new SaveHeld()
          return sendFrame()
        }, isAlreadyStored)) as Awaited<ReturnType<typeof capture>>
        applyAnswer(card)
        sent = true
      } catch (err) {
        // Not sent and not held: the viewfinder says to feed it again, behind the divider put in again.
        if (err instanceof SectionDropped) {
          sent = true // nothing unsaved is left behind it
          settleCaptureId(captureId)
          giveBackNumber()
          cardNotRecorded(press)
          setDeclined((n) => n + 1)
          // Another box on screen owes no S.
          if (boxNowRef.current === box) {
            oweAgain(box)
            setBehindS((n) => n + 1)
          }
          setSectionNote((note) => (note === null ? note : { ...note, cardBehind: true }))
          return
        }
        // A refused section is a certainty, not the usual "check whether it was recorded" (finding 2):
        // `handleSectionMismatch` raises its own halt. Nothing was written, so the id is dropped
        // here — kept, it swallows every later motion fire as 'held'.
        if (isSectionRefusal(err)) {
          sent = true
          settleCaptureId(captureId)
          giveBackNumber()
          cardNotRecorded(press)
          // Refused in a section that a set-aside card goes in: it may be that card, so it is not stored.
          const aimed = about.section?.div
          if (aimed != null)
            setKept(about.box, (was) =>
              was !== null && [...was.olds, ...was.after].some((spot) => spot?.div === aimed) ? { ...was, refused: true } : was,
            )
          if (sectionStopRef.current) {
            // A second card behind the same stop: its photo is dropped too, so it is counted.
            if (triggerMode !== 'manual') setSwallowed((prev) => ({ ...prev, halted: prev.halted + 1 }))
            return
          }
          void handleSectionMismatch(err.code, describe(err).text, about, triggerMode !== 'manual', lens, press)
          return
        }
        // The store already holds these bytes. The same frame can never save, so it is let go.
        if (isAlreadyStored(err)) {
          sent = true
          settleCaptureId(captureId)
          giveBackNumber()
          // A section stop keeps its place, and counts this card, which was not recorded.
          if (sectionStopRef.current || haltNow.current?.where === 'section') setSwallowed((prev) => ({ ...prev, halted: prev.halted + 1 }))
          haltOnFailure({ where: 'server', ...describe(err) })
          return
        }
        // This frame stays in memory, in capture order, for Retry saving. A save held behind an
        // earlier failure raises no halt of its own: the earlier one already did.
        const code = err instanceof ServerError ? err.code : null
        const run = async () => applyAnswer(await sendFrame())
        holdUnsaved({ id: captureId, label: heldLabel, aim, about, code, run, letGo: giveBackNumber })
        if (err instanceof SaveHeld) return
        // The id stays in the ref. This is the case it exists for: the request may have
        // committed, and only resending the same id can tell the difference without costing
        // a position.
        haltOnFailure({ where: 'server', ...describe(err) })
      }
    } finally {
      if (saving) {
        savesOut.current -= 1
        answered(sent && heldSaves.current.length === 0) // a failure never releases the saves queued behind it
      } else {
        grabbingRef.current = false
        busyRef.current = false
        answered(prior) // no photo, so what was ahead still decides
      }
      if (!busyRef.current && savesOut.current === 0) {
        setBusy(false)
        setPhotoOut(false)
      }
    }
    // `rememberCaptureId` is stable (no dependencies of its own), so it is listed for
    // honesty rather than because it can change: an identity that moved per render would
    // re-arm the trigger seam, which keys its effect off `doCapture`.
    //
    // `product` WAS MISSING FROM THIS LIST AND IT SENT THE PREVIOUS STACK'S CLAIM. Found by
    // `react-hooks/exhaustive-deps` the day it was switched on, in code that had been merged
    // hours earlier. The claim is read at `product: product ?? undefined` above; the callback
    // is memoised on this array; and picking a product changes NONE of the other eight, so
    // the memoised closure kept whatever `product` held when it was last built. First stack
    // of a session that sends `null` is the loud outcome the comment at the call site is
    // counting on — an unclaimed code card is refused by both channel lanes. The SECOND stack
    // is the quiet one: it carries stack one's product, on real cards, and nothing downstream
    // can tell. That is precisely the failure the call site says it declined to create by not
    // writing a `booster` default, arriving by the other door.
    //
    // It belongs here for the same reason `finish` and `rarityClaim` do, and it costs what
    // they cost: the identity moves when the operator makes a claim, which is an act, not a
    // render. The seam re-arms on a keypress the operator made and not on a paint.
  }, [
    box,
    boxBid,
    aimNow,
    photoHeld,
    camera,
    finish,
    gameEntry,
    halt,
    handleSectionMismatch,
    lensMark,
    patchOnHand,
    patchSectionCount,
    pickedSection,
    sectionsDetail,
    haltIfPickExpired,
    dropGonePick,
    nextAsk,
    takeBoxes,
    pickAhead,
    cardNotRecorded,
    setKept,
    sectionAhead,
    oweAgain,
    product,
    rarityClaim,
    syncCaptureIds,
    settleCaptureId,
    holdUnsaved,
    haltOnFailure,
    sectionPickKey,
    setHint,
    setPendingDivider,
    stampSlot,
    touchSectionPick,
    triggerMode,
  ])

  
  /* RETRY SAVING: the held frames go again, oldest first, one at a time. The first failure stops it. */
  const retrySaving = useCallback(async () => {
    const queue = heldSaves.current.slice()
    if (retryingRef.current || queue.length === 0) return
    retryingRef.current = true
    savesOut.current += 1
    setBusy(true)
    let release!: (ok: boolean) => void
    applyTail.current = new Promise<boolean>((resolve) => (release = resolve))
    let ok = true
    let letGo = false // a frame the store already holds: its halt stays up
    for (const held of queue) {
      try {
        await held.run()
      } catch (err) {
        // The store already holds these bytes: this frame can never save, so it is let go.
        if (isAlreadyStored(err)) {
          haltOnFailure({ where: 'server', ...describe(err) })
          settleCaptureId(held.id)
          held.letGo()
          letGo = true
          continue
        }
        held.code = err instanceof ServerError ? err.code : null
        showHeld()
        // The held photo stays; the section stop's answer re-aims it, and Retry saving sends it.
        if (!isSectionRefusal(err)) haltOnFailure({ where: 'server', ...describe(err) })
        else if (!sectionStopRef.current) void sectionMismatchRef.current(err.code, describe(err).text, held.about, false)
        ok = false
        break
      }
    }
    release(ok) // a failed retry still holds every save behind it
    savesOut.current -= 1
    retryingRef.current = false
    if (!busyRef.current && savesOut.current === 0) setBusy(false)
    if (ok) {
      if (!letGo) {
        setHalt((prev) => (prev?.where === 'server' ? null : prev))
        serverStopClearedRef.current()
      }
      photosSavedRef.current()
    }
  }, [haltOnFailure, settleCaptureId, showHeld])

  /** The sitting and the boxes read again after a press that may have changed the store, or null
   *  where the read failed and the strip stays as it was drawn. */
  const readStrip = useCallback(async (): Promise<BoxRecord[] | null> => {
    try {
      const asked = nextAsk()
      const labelsAt = labelReadRef.current
      const [fresh, answer] = await Promise.all([getCaptureSitting(), getBoxes()])
      drawSitting(undoable(fresh), answer.boxes, drawnShots.current.shots, asked, labelsAt)
      setHeadRead((read) => read + 1)
      return answer.boxes
    } catch {
      // The strip stays as it was drawn until the next read.
      return null
    }
  }, [drawSitting, nextAsk])

  const undoBack = useCallback(
    async (depth: number) => {
      if (refuseWhileSaving()) return
      const plan = undoStack.slice(0, Math.max(0, depth))
      if (plan.length === 0) return
      busyRef.current = true
      setBusy(true)
      setUndoNote(null)
      let did = 0
      let failure: unknown = null
      try {
        for (const target of plan) {
          try {
            /* `deleted` is the store's own key — "3/7" — and that is not a thing the
             * operator has ever seen on this screen or anywhere else; `types.ts` says as
             * much where it defines the field ("Not a label and not a SKU"). What goes on
             * screen is the rendered position that was under the control a moment ago,
             * which is the same string the server sent when the card was captured.
             * `on_hand`, unlike `deleted`, is NOT discarded (D58, R1d): it is the box's
             * counted number after this undo, off the same response. */
            const undone = await undoCapture(cardAim(target))
            patchOnHand(target.box, undone.on_hand)
            // THE CAUSE, NOT THE SYMPTOM (reviewer's finding): the capture handler increments
            // this same section's count on the way in; an undo removes exactly
            // that card, so it decrements it back on the way out. Left undone, the Section
            // row's own "next card N" stayed one too high until the next `GET /boxes` — the
            // number every other "next card" on this screen now also reads (D313's one number).
            if (target.sectionDiv !== null) patchSectionCount(target.box, target.sectionDiv, -1)
            // Awaited while busy, so no press is aimed by a pick that has not followed its box yet.
            await followDividers(target.box, undone.dividers_moved)
          } catch (err) {
            // STOP, do not carry on down the plan. The next card is only undoable because
            // this one was going to be gone, so continuing would aim at a card that is no
            // longer the newest and buy a second refusal — or, worse, be right for the
            // wrong reason.
            failure = err
            break
          }
          did += 1
          askAheadAgain(target)
          setShots((prev) =>
            prev.filter(
              (shot) => !(shot.card.box === target.box && shot.card.index === target.index),
            ),
          )
          setNextIndex((prev) => ({ ...prev, [String(target.box)]: target.index }))
          stampSlot(target.box, target.index)
          // Whatever the replay note said is about a card that may be the one just deleted,
          // and a stale sentence about a position that no longer exists is worse than none.
          setReplayed(null)
        }

        const reached = plan[Math.max(0, did - 1)]
        if (failure === null) {
          // "Undo capture" produced "Undone" — docs/DESIGN.md's copy rule that an action
          // keeps its name through the flow. The count rides beside it rather than inside
          // it, so the one-card press reads exactly as it always did.
          setUndoNote({
            done: true,
            text: 'Undone',
            position: reached === undefined ? null : positionText(reached),
            code: null,
            did,
            want: plan.length,
          })
        } else if (gotNoAnswer(failure)) {
          // No count: the press that got no answer may have undone its card.
          const read = (await readStrip()) !== null
          const press = 'If a card you meant to undo is still in the strip, press U again.'
          setUndoNote({ done: false, position: null, did: 0, want: 0, ...unanswered(failure, 'undo', read, press) })
        } else {
          /* Deliberately not a halt. Spec 5.5 stops the run when a card may have gone past
           * unrecorded; a refused undo changed nothing at all, and the refusal names the
           * position that IS undoable. That is information beside the control, not a
           * stopped run.
           *
           * A PARTIAL WALK IS REPORTED AS ONE. `did` cards really are gone and the rest are
           * not, and both halves leave the list either way — so the count is the only thing
           * left that says where the operator actually is. */
          const failed = describe(failure)
          const blocked = plan[did]
          setUndoNote({
            done: false,
            position: did === 0 || reached === undefined ? null : positionText(reached),
            did,
            want: plan.length,
            ...failed,
            // UN-2: `capture_built_on` names the sitting the failing card already left —
            // the gap closed, or the card was moved. `blocked` is that card, the first one this
            // walk never reached. undo.md 11.1's own fix-after for Capture, once its sitting
            // is built on, is Inventory's delete — offered below, open at that card.
            builtOn: failed.code === 'capture_built_on' && blocked !== undefined ? cardAim(blocked) : null,
            moveInTheWay: moveInTheWay(failure),
          })
        }
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    },
    [askAheadAgain, followDividers, patchOnHand, patchSectionCount, readStrip, refuseWhileSaving, stampSlot, undoStack],
  )
  /* STABLE HANDLES FOR THE FILMSTRIP'S MEMOIZED TILES: the ref is re-pointed each render, the
   * callbacks never change identity, so a tile re-renders only when its own props move. */
  const undoBackRef = useRef(undoBack)
  undoBackRef.current = undoBack
  /* A TILE NAMES ITS CARD, NOT ITS RANK: the rail can hold a list older than the live one while the
   * dispenser deals, so the depth is read off the live stack at the press. */
  const undoStackRef = useRef<UndoTarget[]>([])
  undoStackRef.current = undoStack
  const onUndoCell = useCallback((target: UndoTarget, painted: number) => {
    const at = undoStackRef.current.findIndex((entry) => entry.box === target.box && entry.index === target.index)
    if (at < 0) return
    /* THE TILE WAS PAINTED AS "UNDO <painted + 1>". If cards landed since, that depth now reaches
     * cards the rail never showed, so nothing is undone and the person presses again. */
    if (at !== painted) {
      toast({ kind: 'refusal', title: 'New cards arrived. Press again.' })
      return
    }
    void undoBackRef.current(at + 1)
  }, [])
  const onRemoveCell = useCallback((target: UndoTarget) => {
    setUndoNote(null)
    setRemoveConfirm(target)
  }, [])


  /** THE STRIP'S OWN LABELS, RE-READ off the sitting after a write that moved cards' places: a mid-box S,
   *  its undo, a remove (D58's labels are rendered at read time, so a stored string goes stale the
   *  moment a divider or a card ahead of it moves — subbox-capture.md §6, "Queue labels"). Patches
   *  `label`/`section`/`card`/`section_div` of the same card at the same key, drops the strip's own count
   *  (`cardNo`), and leaves everything else a shot carries (its claims, its thumbnail) untouched — never a
   *  wholesale replace, which would drop a card this browser captured moments ago and the server has not
   *  answered about yet. */
  const refreshShotLabels = useCallback(async () => {
    const asked = (labelReadRef.current += 1)
    try {
      const fresh = await getCaptureSitting()
      // A later read is out, and this one may show the box before the write that asked for it.
      if (asked !== labelReadRef.current) return
      setPlacesFailed(false)
      const byKey = new Map(fresh.cards.map((entry) => [entry.key, entry] as const))
      setShots((prev) =>
        prev.map((shot) => {
          const updated = byKey.get(shot.card.key)
          // Another card can sit at this key now: its place is not this card's.
          if (updated === undefined || updated.capture_id !== shot.card.capture_id) return shot
          return {
            ...shot,
            unread: false,
            cardNo: null,
            card: {
              ...shot.card,
              label: updated.label,
              section: updated.section,
              card: updated.card,
              // The sitting read sends no divider key: the capture's own answer stands.
              section_div: updated.section_div ?? shot.card.section_div,
            },
          }
        }),
      )
    } catch {
      // The strip keeps what it draws. A card whose place is not read has a press that reads it again.
      if (asked === labelReadRef.current) setPlacesFailed(true)
    }
  }, [])

  /** UN-15: takes the divider back out through `closeSection`, by its own key — the keyed
   *  route `ux/divider-fix` built, which reaches a middle divider and not only the box's
   *  last one. Not `updateBox({ sections })`: that route reads card counts, and the box
   *  record's `sections` are order keys, so re-sending them moved every other divider whose
   *  key was not its count. Shares `busyRef`/`busy` and `undoNote` with the capture undo
   *  above — one strip, reporting on itself either way. */
  const undoDivider = useCallback(
    async (target: PendingDivider) => {
      if (refuseWhileSaving()) return
      busyRef.current = true
      setBusy(true)
      setUndoNote(null)
      /* THE DIVIDER IS GONE, SO NOTHING MAY HOLD IT: not the pick, and no card is from before it.
       * RESTORE THE PICK THE OWNER HAD BEFORE THE S THIS UNDOES — never leave `selectedDiv` naming the
       * divider U just removed, which would halt the very next capture on a key that no longer exists.
       * The restore is guarded on the CURRENT box, not `target.box` alone: a box switch between S and U
       * means it is not about the box on screen any more. */
      const dividerGone = (record: BoxRecord) => {
        if (aheadRef.current?.box === target.box) aheadRef.current = null
        if (box === target.box) {
          const spans = record.sections_detail ?? []
          const stillThere = target.priorDiv === null || spans.some((span) => span.div === target.priorDiv)
          const restored = stillThere ? target.priorDiv : null
          setSelectedDiv(restored)
          setSectionPickNote(null)
          if (restored === null) forgetSectionPick(sectionPickKey(target.box, boxBid))
          else {
            // U after an expired S does not make the old pick fresh (D300): the next press stops.
            const key = sectionPickKey(target.box, boxBid)
            const since = storedSectionPicks()[key]?.at ?? target.at
            const at = Date.now() - since > GAP_MINUTES * 60_000 ? since : Date.now()
            rememberSectionPick(key, { div: restored, at, token: record.layout_token ?? null })
          }
        }
        setPendingDivider(null)
        setSectionNote(unansweredOnly)
        const now = record.sections_detail ?? []
        // The section before the divider is the one that this S went after: the picked one, or else the last one.
        dropDivider(target.box, target.div, target.priorDiv === null ? now[now.length - 1] : spanAt(now, target.priorDiv), true)
      }
      try {
        const record = await closeSection(target.box, target.div)
        const asked = nextAsk()
        // Taking a mid-box divider out renumbers the later sections back, as S renumbered them. Its section
        // joins the one picked before its S, so the sections two or more past that one move.
        const joined = record.sections_detail?.find((span) => span.div === target.priorDiv)?.section
        if (joined !== undefined) setShots((prev) => sectionsMoved(prev, target.box, joined + 2, -1))
        await refreshShotLabels()
        takeBoxes([record], asked)
        dividerGone(record)
        setUndoNote({ done: true, text: 'Undone', position: null, code: null, did: 1, want: 1 })
      } catch (err) {
        if (gotNoAnswer(err)) {
          const boxes = await readStrip()
          const record = boxes?.find((entry) => entry.box === target.box)
          const stands = record?.sections_detail?.some((span) => span.div === target.div)
          // THE DIVIDER STAYS PENDING WHILE IT MAY STAND, so `U` tries it again and takes no card.
          if (record !== undefined && !stands) dividerGone(record)
          const press = stands ? 'The divider is still there, so press U again.' : ''
          setUndoNote({ done: false, position: null, did: 0, want: 0, ...unanswered(err, 'undo', boxes !== null, press) })
        } else {
          // A REFUSED DIVIDER UNDO IS FINAL: the divider is built on, so `U` goes back to the
          // captures, and the server's one sentence says why.
          setPendingDivider(null)
          setUndoNote({ done: false, position: null, did: 0, want: 1, ...describe(err) })
        }
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    },
    [box, boxBid, dropDivider, nextAsk, readStrip, refreshShotLabels, refuseWhileSaving, sectionPickKey, setPendingDivider, takeBoxes],
  )

  /** One card, which is what `U` and the trigger seam mean by undo. Kept as its own
   *  function so the trigger's ref keeps pointing at a nullary call and D10's "undo stays
   *  manual forever" reads the same in the wiring below as it always did.
   *
   *  UN-15: A DIVIDER TAKES PRIORITY OVER A CAPTURE ONLY WHILE IT IS THE NEWER OF THE TWO.
   *  `pendingDividerRef.current.at` against the sitting's own newest shot — never a second
   *  clock, and never "if a divider is pending", which would undo a divider from three
   *  drawers ago in preference to the capture the operator just took after it.
   *
   *  THE RE-REVIEW'S FINDING 4: reads `pendingDividerRef`, not `pendingDivider` state, and
   *  waits out `sectionInFlightRef` first — a U that lands before an in-flight S answers must
   *  never guess by falling through to `undoBack`, which deletes a real card. */
  const doUndo = useCallback(async () => {
    // A U that waited on an S which wrote no divider was aimed at that divider: it takes no card.
    if (sectionInFlightRef.current !== null && (await sectionInFlightRef.current) === null) return
    const pending = pendingDividerRef.current
    const newestShotAt = sitting.length === 0 ? -Infinity : sitting[sitting.length - 1]!.at
    if (pending !== null && pending.at > newestShotAt) {
      await undoDivider(pending)
      return
    }
    await undoBack(1)
  }, [undoBack, undoDivider, sitting])

  /** The move in the way of `U` or a remove, taken back here. The card returns to its number, so the
   *  strip, the counts and the next number are read again, whether or not the store answered the
   *  press. The note is drawn after that read, and calls the strip current only when the read
   *  succeeded. It counts no captures (`did` equals `want`): the press undoes a move, and one
   *  with no answer may have undone it. `builtOn` is the card a refusal said to delete on
   *  Inventory after this press, so every answer here keeps the press that opens it. */
  const undoTheMove = useCallback(
    async (aim: CardAim, builtOn: CardAim | null | undefined) => {
      if (refuseWhileSaving()) return
      busyRef.current = true
      setBusy(true)
      const held = undoNoteRef.current?.offsetHeight
      let failure: unknown = null
      try {
        await undoMove(aim)
      } catch (err) {
        failure = err
      }
      const read = (await readStrip()) !== null
      if (failure === null) {
        /* The press that sent him here was to clear the way to that delete, so the note says it is next. A later
         * card may still block it, and Inventory's own refusal names what does. */
        const text =
          builtOn == null
            ? 'Move undone'
            : 'Move undone. Now delete this card on Inventory. If a later card blocks that, Inventory says which.'
        setUndoNote({ done: true, text, position: null, code: null, did: 0, want: 0, builtOn, held })
      } else {
        // NOT `U`: the strip leaves out a moved card, so `U` would take another one.
        const said = gotNoAnswer(failure)
          ? { ...unanswered(failure, 'undo', read, 'If the card is still moved, press Undo Move again.'), moveInTheWay: aim }
          : describe(failure)
        setUndoNote({ done: false, position: null, did: 0, want: 0, ...said, builtOn, held })
      }
      busyRef.current = false
      setBusy(false)
    },
    [readStrip, refuseWhileSaving],
  )

  /** Section 6's one card, at any row the strip shows — `removeCardInPlace`, D10 ruling 1's
   *  other route, aimed by the row's own card id. Shares `busyRef`/`busy` with every other
   *  write this screen makes, because a shift mid-shot is exactly the state the shutter guard
   *  exists for. */
  const doRemoveOne = useCallback(
    async (target: UndoTarget) => {
      if (refuseWhileSaving()) return
      busyRef.current = true
      setBusy(true)
      setRemoveBusy(true)
      setUndoNote(null)
      // `shifted` counts the whole box and a card number counts inside its own section, so the count says whose
      // numbers changed only in a box of one section.
      const spans = boxRecords.find((record) => record.box === target.box)?.sections_detail
      const oneSection = spans !== undefined && spans.length <= 1
      try {
        const result: RemoveResult = await removeCardInPlace(cardAim(target), { removing: true })
        askAheadAgain(target)
        setShots((prev) => {
          const gone = prev.find((shot) => shot.card.box === target.box && shot.card.index === target.index)
          return (
            prev
              // The removed shot itself leaves the sitting, the same filter `undoBack` uses.
              .filter((shot) => shot !== gone)
              // EVERY SHOT AT A HIGHER INDEX IN THE SAME BOX SLID DOWN ONE INDEX ON THE SERVER, and this
              // sitting's own copies have to say the same thing or the next press aims at a
              // position that moved out from under it.
              .map((shot) => {
                if (shot.card.box !== target.box || shot.card.index <= target.index) return shot
                const slid = { ...shot.card, index: shot.card.index - 1, key: `${shot.card.box}/${shot.card.index - 1}` }
                // Nobody knows which section an unread card left, so no card behind it keeps a number.
                if (gone?.unread === true) return unreadPlace({ ...shot, card: slid })
                // A card number counts inside its own section, so another section's label still holds.
                if (shot.card.section !== gone?.card.section) return { ...shot, card: slid }
                // Its own section: the number drops by one until the read below brings the store's words.
                return retireLabel(shot, slid, -1)
              })
          )
        })
        void refreshShotLabels()
        setNextIndex((prev) => ({ ...prev, [String(target.box)]: result.next_index }))
        // D58, R1d: same as the undo path — the box's counted number after this remove.
        patchOnHand(target.box, result.on_hand)
        // THE SAME FIX AS `undoBack`'s: this card also leaves its section, so the section's
        // own count comes back down with it.
        if (target.sectionDiv !== null) patchSectionCount(target.box, target.sectionDiv, -1)
        await followDividers(target.box, result.dividers_moved)
        setRevision((prev) => prev + 1)
        setReplayed(null)
        setUndoNote({
          done: true,
          text:
            result.shifted === 0
              ? 'Removed. It was the last card in its box, so nothing else moved.'
              : oneSection
                ? `Removed. ${count(result.shifted, 'card')} behind it moved down one place — every one of those labels just changed.`
                : 'Removed. Any card behind it in its section moved down one place. Other sections keep their card numbers.',
          position: positionText(target),
          code: null,
          did: 1,
          want: 1,
          answersRemove: true,
        })
      } catch (err) {
        // CLOSED HERE TOO, NOT ONLY ON SUCCESS. The dialog is portalled over the whole page
        // (kit/overlay.tsx's `Dialog`), and `undoNote` renders under the footer behind it — a
        // refusal left open behind its own dialog would satisfy no reader at all. The
        // paragraph is the same one `undoBack`'s refusal already uses, so a blocked press
        // reads exactly the way a blocked walk does.
        /* A REMOVE IS NOT AN UNDO, so the note counts none (`did` equals `want`) and names the act. */
        if (gotNoAnswer(err)) {
          const read = (await readStrip()) !== null
          const press = 'If the card is still in the strip, remove it again.'
          setUndoNote({ done: false, position: null, did: 0, want: 0, ...unanswered(err, 'removal', read, press) })
        } else {
          const refused = describe(err)
          setUndoNote({
            done: false,
            position: positionText(target),
            did: 0,
            want: 0,
            ...refused,
            text: `Not removed. ${refused.text}`,
            moveInTheWay: moveInTheWay(err),
          })
        }
      } finally {
        setRemoveConfirm(null)
        busyRef.current = false
        setBusy(false)
        setRemoveBusy(false)
      }
    },
    [askAheadAgain, boxRecords, followDividers, patchOnHand, patchSectionCount, readStrip, refreshShotLabels, refuseWhileSaving],
  )


  const sectionBusyRef = useRef(false)
  const doSection = useCallback(async () => {
    if (box === null || sectionBusyRef.current || photoHeld()) return // Retry saving first
    // This S comes after the one a kept card is from before, so its note names each section by its number.
    setKept(box, (prev) => (prev?.to ? { ...prev, later: true } : prev))
    // With no S owed yet, every card already counted, or held by a stop, passed in front of this one's divider.
    const markAhead = () => {
      const stalls = stallsOpen.current
      const stop = passedOpen.current
      let all = declinedRef.current + stalls + stop
      /* A card stranded behind a divider the box does not hold is behind this S too: it is the same divider in
       * the box. So are this box's cards counted after it, and those the kept step holds behind it. */
      const first = countedInRef.current.findIndex((spot) => spot.box === box && strandedRef.current.has(spot))
      let late = 0
      if (first !== -1 && first < all) {
        late = passedIn(countedInRef.current.slice(first, all), box).length
        all = first
      }
      const behind = late + (keptIn[box]?.after.filter((spot) => spot === null).length ?? 0)
      if (behind > 0) setBehindS(behind)
      const refused = halt?.where === 'section' && halt.retake === true && !retakesOpen.current
      setAtS({ all, stalls, stop: Math.min(stop, all), refused, from: spotRef.current })
      return passedIn(countedInRef.current.slice(0, all), box).length
    }
    /* A stop is answered first, and a gone pick is chosen again first, so this S starts no section. The hand has
     * placed the divider, so it is owed like any other: the cards in front of it are asked for, and those that
     * pass from now on go after it. A line that already says why an S started no section stays, unless a card
     * has saved since. */
    const oweAtStop = (gone: boolean) => {
      if (!sOwedIn(box)) {
        const retaken = retakesOpen.current ? 1 : 0
        /* A card refused under a key press is in no count and motion does not take it again. It is captured by
         * hand, in front of this S. */
        const byHand = halt?.where === 'section' && halt.retake === false && halt.box === box ? 1 : 0
        const uncounted = retaken + byHand
        owedSRef.current = { box, after: pressRef.current, ahead: markAhead() + uncounted, spare: uncounted, took: [] }
      }
      setSectionNote((note) => {
        const stands =
          unansweredOnly(note) ??
          (note !== null && !note.done && !note.quiet && note.atStop !== true && note.savedSince !== true ? note : null)
        if (stands !== null) return { ...stands, times: (stands.times ?? 1) + 1 }
        const said = { done: false, atStop: true, gone: gone ? ('ask' as const) : undefined, place: null, renumbered: null, code: null, text: '' }
        return { ...said, times: pressesSaid(note, said) }
      })
    }
    /* The second test raises the stop for an expired pick. The third drops a gone pick, as a capture does: its key
     * sent under a newer layout could put the divider behind another section. Each stops this S. */
    const stopped = sectionStopRef.current || halt?.where === 'section' || haltIfPickExpired()
    const gone = !stopped && dropGonePick()
    if (stopped || gone) {
      if (gone) goneOwedRef.current = true
      oweAtStop(gone)
      return
    }
    sectionBusyRef.current = true
    setSectionBusy(true)
    const noteAtPress = sectionNote
    setSectionNote(unansweredOnly)
    const pressedIn = spotRef.current
    if (!sOwedIn(box)) markAhead()
    // READ BEFORE THE AWAIT: the section the pick names and the box's own last section, as
    // this render already has them — a `boxRecords` update from the response below must
    // never move which section this S was ASKED to go after.
    // While the box list lags the pick, its sections say nothing of it: the S answer's own do.
    const lagging = pickAhead() !== null
    const priorPicked = lagging ? null : pickedSection
    const priorLast = lagging ? null : lastSection
    const pressed = aimNow()
    const changesAtPress = boxChangesRef.current
    // Every card pressed before this S, its grab included: the divider is written behind them.
    const cardsAhead = applyTail.current
    // An earlier S of this box with no answer stands, unless another section has been picked since it.
    const prior = sectionWaitRef.current
    const unconfirmed = prior !== null && prior.box === box && prior.unconfirmed && !pickedSince(prior)
    const waiting = { upTo: pressRef.current, failed: false, dropped: false, box, picked: pickedRef.current, cardBehind: false, unconfirmed }
    sectionWaitRef.current = waiting
    const rekeyBefore = rekeyRef.current
    // THE RE-REVIEW'S FINDING 4, OTHER HALF: `sectionInFlightRef` IS SET NOW, SYNCHRONOUSLY,
    // before this async IIFE reaches its first `await` — so a `doUndo` invoked from ANY later
    // keydown (which can only run after this synchronous stretch finishes) is guaranteed to
    // see it. `doUndo` awaits it before reading `pendingDividerRef`, so a U that lands mid-S
    // waits for this S to answer instead of falling through to `undoBack` and deleting a card.
    const run = (async (): Promise<(Aim & { box: number }) | null> => {
      try {
        await cardsAhead
        // A card ahead was not recorded, so a divider now would sit in front of it. The hand has placed
        // the divider already, so the screen says that no section was started.
        if (photoHeld() || waiting.failed) {
          waiting.dropped = true
          // A lost card is captured again before the S; a held one is sent by Retry saving, an older press.
          const lost = photoHeld() ? 0 : 1
          owedSRef.current = { box, after: pressRef.current, ahead: lost, spare: lost, took: [] }
          const cardAhead = photoHeld() ? 'held' : 'lost'
          setSectionNote((note) => ({
            ...(unansweredOnly(note) ?? { done: false, place: null, renumbered: null, code: null, text: '' }),
            cardAhead,
          }))
          return null
        }
        // A card ahead can re-key the box; its answer says where the pick is now.
        const rekey = rekeyRef.current !== rekeyBefore && rekeyRef.current?.box === box ? rekeyRef.current : null
        const aim: Aim = rekey ?? pressed
        const record = await openSection(
          box,
          aim.div ?? undefined,
          aim.div === null ? undefined : aim.token,
        )
        waiting.unconfirmed = false
        const at = nextAsk()
        takeBoxes([record], at)
        /* UX-024: `sections_detail` itself can be MISSING from the answer, not only empty —
         * measured against the demo server, whose `openSection` reply carries no such field at
         * all. `?? []` first, so a box the server could not render a layout for falls through
         * to the same "no detail" receipt as an EMPTY array already did, rather than crashing
         * before it gets there. */
        const spans = record.sections_detail ?? []
        /* THE NEW SECTION IS THE ONE DIRECTLY AFTER THE PICK, never the array's last entry any
         * more (subbox-capture.md 1.3) — that was only ever true because every S used to go at
         * the back. `?? null` because `noUncheckedIndexedAccess` is on and is right to be. */
        // A card ahead that re-keyed the box leaves the ordinals read at the press behind too.
        const byAnswer = lagging || rekey !== null
        const priorOrdinal = (byAnswer ? undefined : priorPicked?.section) ?? spans.find((span) => span.div === aim.div)?.section
        const opened =
          priorOrdinal === undefined
            ? (spans[spans.length - 1] ?? null)
            : (spans.find((span) => span.section === priorOrdinal + 1) ?? null)
        // THE OWNER'S HAND WAS ON A MIDDLE SECTION, NOT THE BACK OF THE BOX (Q1) — every
        // section after it moved up one ordinal, and no card number in any of them changed.
        const renumbered = byAnswer
          ? opened !== null && opened.section < spans.length
            ? { from: opened.section, to: spans.length - 1 }
            : null
          : priorPicked !== null && priorLast !== null && priorPicked.section < priorLast.section
            ? { from: priorPicked.section + 1, to: priorLast.section }
            : null
        // A new section is a fresh count: the old section's Not Now no longer applies.
        setAskSnooze(null)
        if (behindSRef.current > 0 && declinedRef.current > 0) setCaughtUp(true)
        owedSRef.current = null
        setBehindS(0)
        const just = opened === null ? undefined : spans.find((span) => span.section === opened.section - 1)
        if (opened === null || just === undefined) setLanded(box, () => null)
        else {
          const ahead = atSRef.current.all
          const from = { box, div: just.div ?? null, section: just.section }
          const to = { box, div: opened.div ?? null, section: opened.section }
          // Those that passed in this box after the press are behind the divider, in the new section.
          countedInRef.current = countedInRef.current.map((spot, at) =>
            at >= ahead && (spot.box === null || spot.box === box) ? to : spot,
          )
          const left = boxChangesRef.current !== changesAtPress
          setLanded(box, (prev) => (ahead > 0 ? { ahead, from, to, earlier: prev, left } : null))
          // The first S to land is the one a kept card is from before: a later one moves neither end.
          setKept(box, (prev) =>
            prev === null
              ? null
              : {
                  ...prev,
                  ...(prev.to === null ? { from, to, owedBefore: prev.after.some((spot) => spot !== null) } : {}),
                  next: to,
                  after: prev.after.map((spot) => spot ?? to),
                },
          )
        }
        setSectionNote({
          done: true,
          // The act's own name, kept through the flow (docs/DESIGN.md's copy rule), with what
          // it produced beside it. `from card 1` and not `at card 1`: the number is where the
          // section STARTS, and the next card is the first one in it.
          // The place names the section, so the word is said only where no place can be.
          text: opened === null ? 'Section' : '',
          place: opened === null ? null : { box, span: opened, spans },
          // The store's count of the section just closed, to hold against the pile in the hand.
          closed: just === undefined ? null : { box, span: just, spans },
          renumbered,
          code: null,
        })
        /* THE NEW DIVIDER'S OWN KEY, for `pickSection` and for `U`'s own aim. `opened.div` is
         * what a current server always sends (subbox-capture.md 1.1) and is read first.
         *
         * THE FALLBACK'S ONE REAL CLIENT: an older capture server. `sections_detail[].div` is
         * this feature's own addition to a route that already existed for D264's box map, so a
         * tab whose bundle has already reloaded onto this build while the Python process behind
         * it has not yet restarted onto the matching server patch reads a `sections_detail` with
         * every other field but this one — the same version-skew window `GET /status`'s
         * `boot_id`/`started_at` exist to name elsewhere in this app. `record.sections`, the RAW
         * divider list `BoxRecord.sections` has carried since D10, is the one thing every server
         * this repo has ever shipped answers, so its own last entry is a safe stand-in — ONLY
         * when `after` was omitted (S at the back), the one case that list's tail is guaranteed
         * to name. A middle S against such a server has no reachable key at all — `U` then falls
         * through to the ordinary capture undo, same as a truly divider-less answer.
         *
         * THE GUARD IS `selectedDiv === null`, NOT `priorPicked === null`. `priorPicked` resolves
         * to the box's own last section (an ordinary S) even when nothing was ever explicitly
         * picked, the moment `sectionsDetail` is non-empty — so testing it for `null` only ever
         * caught the narrower case of a box whose sections had not loaded at all yet. What
         * decides whether `after` was sent is `selectedDiv`, so that is what decides whether the
         * tail of `record.sections` is a safe read of the divider `after`'s omission put at the
         * back.
         *
         * `app/tests/capture-section.spec.ts` proves this exact case; every other fixture in
         * this app now carries `div`, so the real path (`opened.div`) is what they exercise. */
        const backDiv = record.sections[record.sections.length - 1]
        const newDiv = opened?.div ?? (aim.div === null && backDiv !== undefined ? String(backDiv) : null)
        // THE SCREEN PICKS THE NEW SECTION, exactly as it always has — only now that is not
        // always the last one.
        // The closure's `layoutToken` predates this answer; the answer's own token is the new one.
        // Unless a section was picked after S: that pick stands, under this answer's token.
        const repick = pickedRef.current !== waiting.picked && pickedRef.current?.box === box ? pickedRef.current : null
        const landedDiv = repick === null ? newDiv : repick.div
        const landed = repick === null ? opened : (spans.find((span) => span.div === repick.div) ?? null)
        if (landed !== null) {
          // A pick of the last section holds no key.
          const kept = repick !== null && landed.section === spans.length ? null : landedDiv
          if (boxNowRef.current === box) pickSection(kept, record.layout_token)
          else if (landedDiv !== null)
            rememberSectionPick(sectionPickKey(box, boxBid), { div: landedDiv, at: Date.now(), token: record.layout_token ?? null })
          // The next press can run before this answer is drawn.
          if (landedDiv !== null && record.layout_token != null)
            aheadRef.current = { box, div: landedDiv, token: record.layout_token, at, section: landed.section, name: landed.name, next: landed.count + 1 }
        }
        // UN-15: which divider `U` takes back out, and when it went in — its OWN key, never
        // the box's last one: an S in the middle puts its divider somewhere past the front,
        // and the keyed route (`ux/divider-fix`) is what `undoDivider` needs to reach it.
        // `closeSection` now REQUIRES a key, so this is only set when one was found above.
        // THE REF, SYNCHRONOUSLY, THE MOMENT THE RESPONSE LANDS — no `setState` in between
        // for a keydown to race (finding 4).
        if (newDiv !== null) setPendingDivider({ box, div: newDiv, at: Date.now(), priorDiv: aim.div })
        // A mid-box S renumbers every later section, and a shot's label was rendered against
        // the layout before it (D58) — reload the sitting and patch the strip by key.
        if (renumbered !== null) {
          setShots((prev) => sectionsMoved(prev, box, renumbered.from, 1))
          void refreshShotLabels()
        }
        return {
          box,
          div: opened !== null ? newDiv : aim.div,
          token: record.layout_token ?? aim.token,
        }
      } catch (err) {
        // An empty section is a normal no-op, not a fault (owner, 2026-09-28): one quiet
        // sentence naming the section. The server stays the judge, so a stale client count
        // can never block a good press. Every other refusal keeps the server's own words.
        const empty = err instanceof ServerError && err.code === 'section_empty'
        /* No divider is confirmed, so a card pressed behind this S is not sent: it would file in front of the
         * divider the hand has placed. An empty section is the one refusal that takes the card anyway. */
        if (!empty) waiting.dropped = true
        // An empty section has its divider already, so no card waits on an S any more.
        if (empty && behindSRef.current > 0 && declinedRef.current > 0) setCaughtUp(true)
        if (empty) setBehindS(0)
        owedSRef.current = empty ? null : { box, after: pressRef.current, ahead: 0, spare: 0, took: [] }
        const dropsCard = waiting.dropped && waiting.cardBehind
        const unanswered = !empty && gotNoAnswer(err)
        // After an S with no answer, an empty section says that one was started.
        const started = empty && unconfirmed
        // An empty section says its divider is there. A refusal says nothing of an earlier lost S.
        if (empty) waiting.unconfirmed = false
        else if (unanswered) waiting.unconfirmed = true
        /* The divider may be written, so the places on the strip may be old. They go, and the sitting is read
         * again. That read only patches the cards it names, so a card saved meanwhile stays on the strip. */
        if (unanswered) {
          setShots((prev) => prev.map((shot) => (shot.card.box === box ? unreadPlace(shot) : shot)))
          setPlacesFailed(false)
          void refreshShotLabels()
        }
        /* A refused section is stale for a card behind the S too, from this press or an earlier one, and pressing S
         * again repeats it: the stop asks first. */
        const owesCard = !empty && (dropsCard || behindSRef.current > 0)
        const failed: 'stopped' | 'unanswered' | 'refused' =
          owesCard && isSectionRefusal(err) ? 'stopped' : unanswered ? 'unanswered' : 'refused'
        if (owesCard && isSectionRefusal(err))
          void sectionMismatchRef.current(err.code, describe(err).text, { box, bid: boxBid, section: priorPicked, spans: sectionsDetail }, false)
        // Another box was picked while this S was out, so `the section you were in` no longer says which.
        const left = boxChangesRef.current !== changesAtPress
        const said = {
          done: false,
          place: null,
          renumbered: null,
          quiet: empty && !started,
          ...(started
            ? // It keeps the steps of an S with no answer: a reload, and the cards from before S.
              { text: '', code: null, started, failed: 'unanswered' as const, before: atSRef.current.all, from: pressedIn, left }
            : empty
              ? {
                  text: `${priorPicked === null && priorLast === null ? 'This section' : `Section ${(priorPicked ?? priorLast)!.section}`} is still empty. Capture a card first.`,
                  code: null,
                }
              : { ...describe(err), cardBehind: dropsCard, failed, before: atSRef.current.all, from: pressedIn, left }),
        }
        // An earlier S with no answer is not settled by this one, save by an empty section.
        setSectionNote((note) => {
          const open = unansweredOnly(note)
          if (open === null) return { ...said, times: pressesSaid(noteAtPress, said) }
          return {
            ...open,
            times: (open.times ?? 1) + 1,
            started: !unanswered && (started || open.started === true),
            cardAhead: undefined,
            cardBehind: !empty && (dropsCard || open.cardBehind === true),
          }
        })
        return null
      } finally {
        sectionBusyRef.current = false
        sectionWaitRef.current = waiting.unconfirmed ? waiting : null
        setSectionBusy(false)
        sectionInFlightRef.current = null
      }
    })()
    sectionInFlightRef.current = run
    await run
  }, [aimNow, box, boxBid, dropGonePick, halt, haltIfPickExpired, keptIn, lastSection, nextAsk, photoHeld, pickAhead, pickSection, pickedSection, pickedSince, refreshShotLabels, sOwedIn, sectionNote, sectionPickKey, sectionsDetail, setKept, setLanded, setPendingDivider, takeBoxes])

  /* The seam, with both implementations behind it now. The key trigger is Gate B's; the
   * motion trigger is Gate C's, and the screen still does not know which one is armed —
   * it renders `captureTrigger.name` and fires whatever calls back. Undo is on the manual
   * primitive for its guards rather than for its future — auto-repeat, held modifiers and
   * keys typed into an input are all decided once, in one module, instead of in a second
   * window listener here that would have to be kept in step with it. Undo stays manual
   * forever: an automatic anything must never reach a control that hard-deletes. */
  const keyTrigger = useMemo(() => manualTrigger(CAPTURE_KEY), [])
  const machineTrigger = useMemo(
    // `camera.videoRef` is a stable ref object, so this is built once; each arm builds a
    // fresh machine, so counters restart when the mode is toggled — which reads correctly,
    // because toggling into motion is starting a run. The onFrame lambda reads the trace
    // through the ref, so a fresh recording per arm needs no re-memoisation. `motionControls`
    // is filled in by the armed machine and nulled on teardown, which is what makes the
    // Re-baseline control render only while there is a machine to ask.
    () =>
      motionTrigger(
        camera.videoRef,
        setMotionDiag,
        DEFAULT_PARAMS,
        (t, d, dBase, luma, event, cells, moving) => {
          if (event !== null) setNoCardDealt(event === 'suppressed:no-card' && dealingRef.current)
          // Both verdicts make this picture the armed stand, or find it unchanged.
          if (event === 'suppressed:no-card' || event === 'suppressed:uniform') setStandChanged(false)
          watchedRef.current(d, event, moving)
          traceRef.current?.record(t, d, dBase, luma, event, cells)
        },
        motionControls,
        (landed) => {
          if (landed) setStandChanged(false)
          sightedRef.current(landed)
        },
      ),
    [camera.videoRef],
  )
  const captureTrigger = triggerMode === 'motion' || ((window as unknown as { stuck?: boolean }).stuck ||= document.querySelector('.capture-dealer-said')?.textContent?.startsWith('Out of cards') === true) ? machineTrigger : keyTrigger
  const undoTrigger = useMemo(() => manualTrigger(UNDO_KEY), [])
  /* On the same primitive as the shutter and the undo, and never on the motion seam. A
   * divider is a physical act somebody performs with their hands; there is nothing for a
   * machine to detect and nothing it could be right about. `manualTrigger` is also what
   * makes a held `s` one divider rather than a run of them, and what keeps the letter from
   * firing while it is being typed into the set hint. */
  const sectionTrigger = useMemo(() => manualTrigger(SECTION_KEY), [])

  /* Triggers arm once per identity and dispatch through a ref. Re-arming whenever the
   * closure changes would tear the motion machine down on every keystroke in the set hint
   * field and reset it mid-card — the exact failure the ref indirection was built against,
   * back when the machine was still hypothetical. A MODE CHANGE is the one legitimate
   * teardown moment, and it is exactly when `captureTrigger`'s identity changes, so the
   * effect's dependency does the right thing in both directions. */
  const fireCaptureRef = useRef<() => void>(() => {})
  const fireUndoRef = useRef<() => void>(() => {})
  // A LAYOUT EFFECT, NOT A PASSIVE ONE (D128, the Opus review's fourth finding) — a passive
  // effect runs AFTER paint, so an S immediately followed by a U (no round trip between them)
  // could fire the U keypress before this ref had been re-pointed at the new `doUndo` closure,
  // running a STALE one that still names the divider just added rather than deleting the newest
  // card. `useLayoutEffect` runs before the browser paints, so the ref is current by the time
  // any input this render could possibly have produced reaches it. `capture-section.spec.ts`'s
  // no-wait spec proves this: it goes red on a plain `useEffect` here.
  useLayoutEffect(() => {
    fireCaptureRef.current = () => {
      // A card declined while an S is out, or after one that started no section, passed behind its divider too.
      const countDeclined = () => {
        setDeclined((n) => n + 1)
        const behind = sectionAhead(box)
        if (behind !== null && sectionInFlightRef.current === null) oweAgain(behind.box)
        if (behind !== null || sOwedIn(box)) setBehindS((n) => n + 1)
      }
      /* In motion mode a declined fire is COUNTED, not just dropped. `doCapture` keeps its
       * own guards (they are the authority and other callers rely on them); this wrapper
       * reads the same conditions first so the drop leaves a number behind. Under a feeder
       * that keeps delivering, each of these is a card that may have passed the lens with
       * no record — spec 5.5's failure — and the halt banner below renders the `halted`
       * count as exactly that sentence. */
      if (triggerMode !== 'manual') {
        lensRef.current += 1
        const reason = busyRef.current || (savesOut.current > 0 && !dealingRef.current)
          ? ('busy' as const)
          : halt !== null || sectionStopRef.current
            ? ('halted' as const)
            : captureIdRef.current !== null && savesOut.current === 0
              ? ('held' as const)
              : box === null
                ? ('noBox' as const)
                : gameEntry === null || gameEntry.unverified
                  ? ('blocked' as const)
                  : !camera.ready
                    ? ('notReady' as const)
                    : null
        if (reason !== null) {
          setSwallowed((prev) => ({ ...prev, [reason]: prev[reason] + 1 }))
          // A halt says its own count.
          if (reason !== 'halted') countDeclined()
          return
        }
        // The fire that trips the expired-pick stop is a card with no photo too.
        if (haltIfPickExpired()) {
          setSwallowed((prev) => ({ ...prev, halted: prev.halted + 1 }))
          return
        }
        // And the fire that finds the pick gone, or the first one after an S found it: no photo, so it is counted.
        const goneOwed = goneOwedRef.current
        goneOwedRef.current = false
        if (dropGonePick() || goneOwed) {
          setSwallowed((prev) => ({ ...prev, blocked: prev.blocked + 1 }))
          countDeclined()
          return
        }
      }
      void doCapture()
    }
  }, [box, camera.ready, doCapture, dropGonePick, gameEntry, halt, haltIfPickExpired, oweAgain, sectionAhead, sOwedIn, triggerMode])
  const fireSectionRef = useRef<() => void>(() => {})
  // BOTH LAYOUT EFFECTS TOO, SAME REASON — the S-then-U race is exactly a stale `fireUndoRef`
  // racing a stale-or-fresh `fireSectionRef`, and only running both before paint closes it.
  useLayoutEffect(() => {
    fireUndoRef.current = () => void doUndo()
  }, [doUndo])
  useLayoutEffect(() => {
    fireSectionRef.current = () => void doSection()
  }, [doSection])
  /* LAYOUT EFFECTS, for the same reason the field-key listener above is one (D128): a
   * passive effect runs after paint, so a key struck right after the pause/play button's
   * own click — the button already redrawn — can arrive between the commit that flips
   * `captureTrigger` and the passive effect that re-arms its listener, and is answered by
   * no listener at all. A layout effect tears the old trigger down and arms the new one
   * inside the same commit, before the browser can dispatch anything else. Measured: a
   * 50ms delay injected here made the manual-key-after-Resume case fail 10/10; restoring
   * useLayoutEffect passed 50/50. */
  useLayoutEffect(() => captureTrigger.start(() => fireCaptureRef.current()), [captureTrigger])
  useLayoutEffect(() => undoTrigger.start(() => fireUndoRef.current()), [undoTrigger])
  useLayoutEffect(() => sectionTrigger.start(() => fireSectionRef.current()), [sectionTrigger])

  
  const saveNote = useCallback(
    async (target: Shot, text: string) => {
      if (noteBusy) return
      setNoteBusy(true)
      setNoteSaved(null)
      const trimmed = text.trim()
      const field = noteField.current
      const at = target.unread === true || target.card.label === '' ? '' : ` on ${target.card.label}`
      try {
        await updateCard(cardAim(target.card), {
          note: trimmed === '' ? null : trimmed,
        })
        if (noteField.current === field) setNoteStored(trimmed)
        setNoteSaved({
          done: true,
          code: null,
          text: trimmed === '' ? `Note cleared${at}.` : `Note saved${at}.`,
        })
      } catch (err) {
        // NOT A HALT. A failed note leaves a card that is photographed, positioned and
        // recorded — everything a halt exists to protect. Stopping the run over a line of
        // text would cost cards to save prose.
        setNoteSaved({ done: false, ...describe(err) })
      } finally {
        setNoteBusy(false)
      }
    },
    [noteBusy],
  )

  /* A new capture is a new card, so the draft and its receipt belong to it and not to the
   * one before. Keyed on the position rather than on `last` itself: a re-render that rebuilt
   * the shot object would otherwise wipe a note being typed. */
  /* THE SECTION STOP'S ANSWER, BOTH BUTTONS. A held photo is re-aimed at it. A card the server refused
   * in motion mode is still at the lens and motion will not fire on it again, so it is photographed
   * here — unless another card may have replaced it, or another box is on screen: then the stop counts it. */
  const [retake, setRetake] = useState(0)
  /* The press of the screen's own second photo of a refused card: a stop for that photo is about the same card. */
  const retakenRef = useRef(0)
  useEffect(() => {
    if (retake === 0) return
    const before = pressRef.current
    fireCaptureRef.current()
    if (pressRef.current > before) retakenRef.current = pressRef.current
  }, [retake])
  /* A refused card pressed past an owed S goes after its divider, so a photo of it now would file in front. */
  const passedAfterS = () => {
    const owed = owedSRef.current
    if (halt?.where !== 'section' || halt.press === undefined || owed?.box !== halt.box) return false
    return halt.press > owed.after && halt.press !== retakenRef.current
  }
  /* One answer for the stop's sentence, its count and its buttons. */
  const willRetake = () =>
    halt !== null &&
    halt.where === 'section' &&
    halt.retake === true &&
    triggerMode === 'motion' &&
    box === halt.box &&
    boxBid === halt.bid &&
    halt.lens === lensMark() &&
    !passedAfterS() &&
    // An S with no answer may have written its divider, with this card behind it: the note's reload comes first.
    sectionNote?.failed !== 'unanswered'
  /* A refused card that motion was to take again is one of the stop's cards once it cannot be taken again. */
  const passedCount = () =>
    swallowed.halted + (halt !== null && halt.where === 'section' && halt.retake === true && !willRetake() ? 1 : 0)
  /* The stop's cards that passed behind an owed S. Those it held at the press are in front of that S, and so is a
   * refused card still owed there. */
  const refusedAhead = () => {
    const owed = owedSRef.current
    return (
      halt?.where === 'section' &&
      halt.retake === true &&
      !willRetake() &&
      !passedAfterS() &&
      !atS.refused &&
      owed?.box === halt.box &&
      owed.ahead > 0
    )
  }
  const passedBehindS = () => passedCount() - atS.stop - (refusedAhead() ? 1 : 0)
  /* The banner's cards go to the viewfinder's count when the banner goes, behind the S where one is owed. */
  const carryPassed = () => {
    const carried = passedCount()
    const behind = passedBehindS()
    // A refused card still owed in front of the S joins the count here, so it joins the number before S too.
    const owed = owedSRef.current
    const joins = owed !== null && owed.spare > 0 && refusedAhead() ? 1 : 0
    if (owed !== null) owed.spare -= joins
    setDeclined((n) => n + carried)
    if (sOwedIn(box)) setBehindS((n) => n + behind)
    setSwallowed((prev) => ({ ...prev, halted: 0 }))
    setAtS((prev) => ({ ...prev, all: prev.all + joins, stop: 0, refused: false }))
  }
  serverStopClearedRef.current = () => {
    if (halt?.where === 'server') carryPassed()
  }
  const answerSectionStop = (div: string | null) => {
    if (halt === null || halt.where !== 'section') return
    const again = willRetake()
    sectionStopRef.current = false
    // A re-space leaves every held aim of that box stale, on screen or not. An expired pick does not.
    if (halt.expired !== true) {
      const record = boxRecords.find((entry) => entry.box === halt.box)
      const token = record?.layout_token
      const spans = record?.sections_detail ?? []
      const to = div === null ? spans[spans.length - 1] : spanAt(spans, div)
      // A held photo now goes to the section chosen here, so its name says that section.
      heldSaves.current
        .filter((held) => held.about.box === halt.box)
        .forEach((held, at) => {
          Object.assign(held.aim, { div, token })
          const name = captureBoxLabel(halt.box, boxNameOf(halt.box))
          held.label = unsavedCardName(name, to?.section ?? null, to === undefined ? null : to.count + 1 + at)
          if (to !== undefined) captureNames.current.set(held.id, held.label)
          else captureNames.current.delete(held.id)
        })
      showHeld()
      syncCaptureIds()
    }
    // The pick on screen checks the LIVE box: a switch while the stop is up must not take another box's answer.
    // That box's answer is stored for it, and shows when it is on screen again.
    if (box === halt.box && boxBid === halt.bid) pickSection(div, undefined, true)
    else {
      const key = sectionPickKey(halt.box, halt.bid)
      const token = boxRecords.find((record) => record.box === halt.box)?.layout_token ?? null
      if (aheadRef.current?.box === halt.box) aheadRef.current = null
      if (div === null) forgetSectionPick(key)
      else rememberSectionPick(key, { div, at: Date.now(), token })
    }
    // A card the stop takes again needs no second capture, so the S note stops asking for one.
    if (again) {
      setSectionNote((note) => (note?.cardAhead === 'lost' ? { ...note, cardAhead: 'retaken' } : note))
      const owed = owedSRef.current
      if (owed !== null) {
        // The retaken card is in no count.
        owed.spare = Math.max(owed.spare, 1)
        if (owed.ahead > 0) owed.taking = true
      }
    }
    /* A card counted under the stop passed with no section chosen. It goes where this answer sends the captures.
     * Answered from another box, no section of it is named. */
    const spans = boxRecords.find((record) => record.box === halt.box)?.sections_detail ?? []
    const chosen = box !== halt.box || boxBid !== halt.bid ? undefined : div === null ? spans[spans.length - 1] : spanAt(spans, div)
    if (chosen !== undefined)
      countedInRef.current = countedInRef.current.map((spot) =>
        // A card an earlier stop left with no section stays so: this answer was not about it.
        spot.box === halt.box && spot.section === null && spot.untold !== true
          ? { box: halt.box, div: chosen.div ?? null, section: chosen.section }
          : spot,
      )
    else
      // The entry itself is marked: a kept step and `maybeSavedRef` hold that same object.
      countedInRef.current.forEach((spot) => {
        if (spot.box === halt.box && spot.section === null) spot.untold = true
      })
    // The answered stop changes the note's words, so its count of presses starts again.
    setSectionNote((note) => (note?.times === undefined ? note : { ...note, times: undefined }))
    setHalt(null)
    carryPassed()
    void loadStatus()
    if (again) setRetake((n) => n + 1)
  }

  answerStopRef.current = answerSectionStop

  /* Takes a stop banner down, where a press can: Resume, or Close while a photo cannot be sent. */
  const closeHalt = () => {
    if (halt !== null && halt.where !== 'section' && halt.lost === true && camera.lost) lostClosedRef.current = true
    setHalt(null)
    carryPassed()
    void loadStatus()
  }

  /* A closed banner stays closed until the camera is back. */
  const lostClosedRef = useRef(false)

  /* A LOST CAMERA IN MOTION MODE STOPS THE RUN. No card is at a shutter to fail on, and nobody at a
     feeder reads the viewfinder. */
  useEffect(() => {
    if (!camera.lost) lostClosedRef.current = false
    if (!camera.lost || triggerMode !== 'motion' || halt !== null || lostClosedRef.current) return
    setHalt({ where: 'camera', lost: true, code: null, text: '' })
  }, [camera.lost, triggerMode, halt])
  const lostHalt = halt !== null && halt.where !== 'section' && halt.lost === true
  useEffect(() => {
    // The camera is back: the next press is Resume, or the save of a held photo where the banner holds it.
    if (lostHalt && camera.ready)
      haltRef.current?.querySelector<HTMLButtonElement>('[data-first], .capture-resume-go')?.focus({ preventScroll: true })
  }, [lostHalt, camera.ready])

  /* Why the oldest held photo cannot be sent, where it cannot. Read off the photo, so it outlasts Resume. */
  const way = haltCodeInfoOf(heldView[0]?.code)?.stuck ?? null
  /* Its way out is a fresh page, so that press takes the keyboard, over either Resume above. */
  const reloads = way !== null && way.open === undefined
  useEffect(() => {
    if (reloads) document.querySelector<HTMLButtonElement>('.capture-reload')?.focus({ preventScroll: true })
  }, [reloads, halt, camera.ready])

  const lastKey = shots.length === 0 ? null : shots[shots.length - 1]?.card.key
  useEffect(() => {
    noteField.current += 1
    setNoteDraft('')
    setNoteStored('')
    setNoteSaved(null)
  }, [lastKey])

  /* A HELD PHOTO, A TYPED NOTE AND A CARD STILL OWED LIVE IN THIS SCREEN ALONE, so a reload would lose them: the
   * page asks first. A move to another screen loses a held photo and an owed card too, so it asks for those. A save
   * that is out holds the page by itself (`server.ts` `request`). A card is owed where it is counted or kept, where
   * only the note asks for it (behind an S that started no section, or in front of one), and where a section stop
   * that is still up refused it: `retake` is set by a refusal alone. */
  const cardOwed =
    (halt?.where === 'section' && halt.retake !== undefined) ||
    Object.values(keptIn).some((step) => step.olds.length + step.after.length > 0) ||
    behindS > 0 ||
    (owedSRef.current?.ahead ?? 0) > 0 ||
    sectionNote?.cardBehind === true ||
    sectionNote?.cardAhead === 'lost' ||
    declined > 0 ||
    swallowed.halted > 0 ||
    (triggerMode !== 'manual' && (motionDiag?.stalled ?? 0) > stallsSpent)
  useHoldUnsavedWork(noteDraft.trim() !== noteStored)
  /* A kept step with no card left still owes the pick of the newest section. A reload would drop that line, and the
     next card would go into an old section, so a reload asks. A move to another screen asks nothing for it. */
  useHoldUnsavedWork(Object.values(keptIn).some((step) => step.olds.length + step.after.length === 0))
  /* An S still out leaves too: `U` learns of its divider only from the answer. A photo's or a section's sentence
     comes before the one for an owed card. */
  const saving = photoOut || heldView.length > 0 || sectionBusy
  useLeaveWarning(
    saving || cardOwed,
    !saving
      ? 'One or more cards that passed may not be saved, and leaving drops the lines that ask for them.'
      : heldView.length === 0
        ? photoOut
          ? 'A photo is still saving. Stay a moment until it is saved.'
          : 'A new section is still saving. Stay a moment until it is saved.'
        : heldView.length === 1
          ? way === null
            ? 'A photo is not confirmed saved. Stay and press Retry saving, or capture that same card again when you come back.'
            : 'A photo cannot be sent, and leaving drops it. Capture that same card again when you come back.'
          : way === null
            ? `${heldView.length} photos are not confirmed saved. Stay and press Retry saving, or capture the same ${heldView.length} cards again when you come back, in the order they were taken.`
            : `${heldView.length} photos cannot be sent, and leaving drops them. Capture the same ${heldView.length} cards again when you come back, in the order they were taken.`,
  )

  const canCapture =
    halt === null &&
    !busy &&
    !photoHeld() &&
    box !== null &&
    camera.ready &&
    gameEntry !== null &&
    !gameEntry.unverified

  
  const traceFrames = traceRef.current?.frameCount ?? 0

  
  const liveMediaClass = `capture-media capture-media-turn${camera.rotation}`

  
  /* EVERY reason a capture is blocked, not just the first one that happens to have a button.
   * A cause with a one-press way out carries it on its own row; a cause without one — the
   * game list, or a game with no TCGplayer export — is written out in the same list rather
   * than being replaced by the ones that can be pressed. Before this the shortcuts rendered
   * INSTEAD of the sentence, so an unverified game behind a closed camera said only "Open
   * the camera" and the operator never learned the cards could not join. */
  type Blocker = {
    key: string
    icon: IconName
    tone: 'plain' | 'warn'
    /* NULL WHEN THE FIX BUTTON ALREADY SAYS IT (TXT-29/30, density): "Open the camera." and
     * "Pick or name a box." repeated the button sitting right beside them and were cut. A
     * blocker with no fix keeps its sentence — that is the only place this list speaks. */
    text: string | null
    fix: { label: string; icon: IconName; onPress: () => void } | null
  }

  const blockers: Blocker[] = []
  if (halt !== null) {
    /* Alone, and nothing else is worth pressing until the run is resumed. It has no words of its own: the
     * stop's banner says them and holds the presses, and a failed save with no banner has its notice. */
    blockers.push({
      key: 'halt',
      icon: 'alert',
      tone: 'warn',
      text: null,
      fix: null,
    })
  } else {
    if (!camera.started) {
      /* `started` false is nobody has asked — an ordinary beginning to a session, not a
       * fault, and the only one of the camera's three states that belongs here. `missing`
       * and `error` stay out: CameraPicker prints both, verbatim, a few pixels up. */
      blockers.push({
        key: 'camera',
        icon: 'camera',
        tone: 'plain',
        text: null,
        // The stage keeps the Camera control (D211); Setup does not repeat it.
        fix: null,
      })
    } else if (!camera.ready) {
      /* STARTED BUT NOT READY — asked for, and not delivering frames: a device that vanished,
       * a permission withdrawn, a stream that failed to negotiate. `canCapture` requires
       * `ready`, so the shutter is off in this state, and until now this list said NOTHING
       * about it: a disabled shutter with no stated cause, which is the exact failure the
       * "state every cause" ruling exists to end. The fault's own text is printed by the
       * stage and the Camera row; what belongs here is why the shutter will not fire, and
       * the same one press that reopens it. */
      blockers.push({
        key: 'camera-fault',
        icon: 'alert',
        tone: 'warn',
        text: 'The camera is open but sending no frames. Reopen it before capturing.',
        fix: { label: 'Reopen the camera', icon: 'refresh', onPress: camera.retry },
      })
    }
    if (box === null) {
      blockers.push({
        key: 'box',
        icon: 'box',
        tone: 'plain',
        // The disabled Capture button above answers to this row, so it says why in a sentence.
        text: 'Pick a box before you capture.',
        // The Shooting group keeps the Box select (D211); Setup keeps only the sentence.
        fix: null,
      })
    }
    if (gameEntry === null) {
      /* NOT "pick a game" — there is nothing to pick from yet, and telling the operator to do
       * something the screen cannot offer is worse than saying nothing. Which of the two
       * sentences depends on whether the fetch failed or is simply outstanding, and only the
       * failure is a warning. */
      blockers.push(
        registryNote === null
          ? {
              key: 'game',
              icon: 'layers',
              tone: 'plain',
              text: 'Waiting for the game list from the server.',
              fix: null,
            }
          : {
              key: 'game',
              icon: 'layers',
              tone: 'warn',
              text:
                'The game list did not load, so there is nothing to capture as. Ask again ' +
                'under Stack.',
              fix: null,
            },
      )
    } else if (gameEntry.unverified) {
      /* D22's refusal, in the operator's terms rather than the server's. It names the game,
       * says what is missing, and says what would fix it. The file the rarities are authored
       * in (`pipeline/games.py`) is a fact for the person at the repo, not the one at the
       * lens, so it stays out of the sentence. */
      blockers.push({
        key: 'unverified',
        icon: 'layers',
        tone: 'warn',
        text:
          `${gameEntry.display} has no TCGplayer export yet, so a card captured as one could ` +
          'never be identified, priced or listed. Pick another game, or add its export and ' +
          'author its rarities first.',
        fix: null,
      })
    }
  }

  /* ---- what the rebuilt screen derives for itself, from state the plumbing already owns ---- */

  /* The newest card's place in words, or that it is not read. */
  const lastPlace = last === undefined ? '' : last.unread === true ? PLACE_UNREAD : last.card.label

  const lastPhoto =
    last === undefined
      ? undefined
      : photoOrTaken(last.card.box, last.card.index, last.card, slotNonce(last.card.box, last.card.index), 960)

  const boxName = box === null ? null : (boxRecords.find((record) => record.box === box)?.name ?? null)

  const cameraLabel = (() => {
    if (camera.deviceId === null) return null
    const chosen = camera.devices.find((device) => device.deviceId === camera.deviceId)
    return chosen === undefined || chosen.label === '' ? 'Camera' : chosen.label
  })()

  const cameraFault = camera.missing || camera.error !== null

  const phase: MotionPhase | null =
    triggerMode !== 'manual' && motionDiag !== null ? motionDiag.phase : null

  /* The stage lamp: what the feed is doing, in one pill. */
  const lamp: { tone: PillTone; icon: IconName; text: string } = !camera.started
    ? { tone: 'default', icon: 'camera', text: 'Off' }
    : cameraFault
      ? { tone: 'danger', icon: 'alert', text: 'Camera fault' }
      : !camera.ready
        ? camera.deviceId === null
          ? { tone: 'warn', icon: 'camera', text: 'Pick a camera' }
          : { tone: 'warn', icon: 'refresh', text: 'Connecting' }
        : { tone: 'live', icon: 'dot', text: 'Live' }

  /* The trigger's state, beside it. Manual mode is one word — its key rides on the shutter,
   * the one keycap on this stage; motion mode is the machine's own phase, which is the most
   * icon-shaped state in the product. */
  const mode: { tone: PillTone; icon: IconName; text: ReactNode } =
    triggerMode === 'manual'
      ? { tone: 'accent', icon: 'keyboard', text: 'Manual' }
      : motionDiag === null
        ? {
            tone: 'warn',
            icon: 'eye',
            /* TWO FACTS, DRAWN WITH A CSS DOT (D218): the state and what it is waiting on. */
            text: (
              <>
                <span className="capture-list-part">Armed</span>
                <span className="capture-list-part">no signal</span>
              </>
            ),
          }
        : !motionDiag.hasBaseline
          ? { tone: 'warn', icon: 'eye', text: 'Baseline pending' }
          : phase === 'moving'
            ? { tone: 'live', icon: 'zap', text: 'Moving' }
            : phase === 'settling'
              ? { tone: 'accent', icon: 'clock', text: 'Settling' }
              : { tone: 'ok', icon: 'eye', text: 'Watching' }

  /* The presence meter: how far the scene is from the session's baseline against the floor
   * it has to clear. Drawn as a bar with a tick at the floor, so "is there a card" is a
   * glance rather than two decimals. */
  const presence =
    triggerMode !== 'manual' && motionDiag !== null && motionDiag.hasBaseline
      ? {
          value: motionDiag.dBase,
          floor: motionDiag.presenceFloor,
          pct: Math.max(
            0,
            Math.min(100, (motionDiag.dBase / Math.max(motionDiag.presenceFloor * 2, 1)) * 100),
          ),
        }
      : null

  /* Busy is WORKING, not disabled: the shutter keeps its fill and shows a spinner for the
   * encode and the POST, and `busyRef` inside `doCapture` is what refuses a second fire. */
  const shutterDisabled = !canCapture && !busy

  const swallowedTotal = swallowed.busy + swallowed.noBox + swallowed.notReady + swallowed.held + swallowed.blocked

  /* The dispenser (D316). It deals only while motion can photograph: armed with a
   * baseline, camera ready, capture not halted. Any fire the screen declines stops it. */
  const motionArmed = triggerMode === 'motion' && motionDiag?.hasBaseline === true
  const dealer = useDealer({
    onMark: (name, card) => {
      if (name === 'start-sent') {
        setNoCardDealt(false)
        lensRef.current += 1
      }
      traceRef.current?.mark(name, card)
    },
    halted: halt !== null,
    dropped: swallowedTotal + swallowed.halted,
    ready: blockers.length === 0,
    armed: motionArmed,
  })
  const traceHeld = traceFrames > 0 || dealer.log().entries.length > 0
  photoTakenRef.current = dealer.photoTaken
  photosSavedRef.current = dealer.photosSaved
  mayPhotographRef.current = dealer.mayPhotograph
  sightedRef.current = dealer.sighted
  watchedRef.current = dealer.watched
  // A waiting Start counts: the card it waits for was dealt, so its photo may go while an earlier one saves.
  dealingRef.current = dealer.state === 'dealing' || dealer.waiting
  /* Last in the list: a halt's own line stays the first reason. */
  const held = photoHeld()
  const stuckLine = way === null ? null : wayOut(way, heldView.length)
  /* A photo held for a section that moved is refused again until the stop's answer gives it a section. So under a
   * section stop the words ask for the section first, and Retry saving waits for it. */
  const sectionFirst = held && halt?.where === 'section'
  // "Press Capture again" is false once a held photo blocks Capture.
  useEffect(() => {
    if (held) setPressNote((note) => (note?.kind === 'next' ? null : note))
  }, [held])
  useEffect(() => {
    setCaptureTick(0)
    setAskSnooze(null)
    goneOwedRef.current = false
  }, [box, boxBid])
  useEffect(() => {
    setAskPauseRan(false)
    if (captureTick === 0) return
    const timer = setTimeout(() => setAskPauseRan(true), SECTION_ASK_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [captureTick])
  /* The ask only asks: it never presses S. It waits out a halt, a photo still saving and a busy S. */
  const askCards = pickedSection?.count ?? 0
  const askSnoozed =
    askSnooze !== null &&
    askSnooze.box === box &&
    askSnooze.section === pickedSection?.section &&
    askCards < askSnooze.count + SECTION_ASK_CARDS
  /* The ask covers the note line, so it also waits while that line says an S did not start a section, and while it
   * keeps a step for cards set aside, which its own `Done` press ends. */
  const sectionFault = sectionNote !== null && !sectionNote.done && !sectionNote.quiet
  const keptStep = box === null ? null : (keptIn[box] ?? null)
  /* A step whose cards have all saved asks for none: it only sends the person on to the newest section. */
  const keptHere = keptStep !== null && keptStep.olds.length + keptStep.after.length > 0 ? keptStep : null
  const sendOn = keptHere === null ? (keptStep?.next ?? keptStep?.to ?? null) : null
  const askShown =
    !sectionFault &&
    keptStep === null &&
    askPauseRan &&
    captureTick > 0 &&
    box !== null &&
    pickedSection !== null &&
    askCards > SECTION_ASK_CARDS &&
    !askSnoozed &&
    halt === null &&
    !busy &&
    !sectionBusy &&
    !held
  // A `U` answered before the stop rose, or under it, names a press that is off now.
  useEffect(() => {
    const off = sectionFirst ? RETRY_FIRST : CHOOSE_FIRST
    setUndoNote((note) => (note?.text === off ? null : note))
  }, [sectionFirst])
  if (held) {
    blockers.push({
      key: 'unsaved',
      icon: 'alert',
      tone: 'warn',
      text:
        stuckLine !== null
          ? 'A photo cannot be sent. Read the notice above.'
          : `A photo is not saved. ${sectionFirst ? 'Choose a section, then press' : 'Press'} Retry saving.`,
      fix: null,
    })
  }
  /* A halt is an overlay over the viewfinder, so it carries the not-saved notice INSIDE it: no second notice is
   * ever laid where the overlay lands. */
  const haltShown = halt !== null && !(halt.where === 'server' && heldView.length > 0 && triggerMode !== 'manual')
  /* A held photo that can be sent is saved at once, with no Resume first. So a server or camera stop over one names
   * Retry saving first, and holds that press itself, ahead of its others. */
  const saveFirst = haltShown && halt?.where !== 'section' && heldView.length > 0 && way === null
  const saveFirstSaid = saveFirst ? 'Press Retry saving first. ' : ''
  /* A reason kept for a screen reader alone: the camera, or a stop whose banner is up and says it. So the banner
   * is the one place that says captures stopped, and the one place with its presses. */
  const quietWhy = haltShown
    ? halt?.where === 'section'
      ? 'Choose a section first'
      : way !== null
        ? 'A photo cannot be sent'
        : saveFirst
          ? 'Retry saving first'
          : 'Resume captures first'
    : blockers.length === 1 && blockers[0]?.key === 'camera'
      ? 'Open the camera first'
      : null
  /* One reason per blocker the Capture button already answers to: the same `blockers` list, never a copy. */
  const blockerWord: Record<string, string> = {
    unsaved: way !== null ? 'A photo cannot be sent' : sectionFirst ? 'Choose a section first' : 'Retry saving first',
    halt: 'Resume captures first',
    camera: 'Open the camera first',
    'camera-fault': 'The camera is sending no frames',
    box: 'Pick a box first',
    game: 'Waiting for a game',
    unverified: 'Pick another game first',
  }
  /* No capture runs while a photo is held, so the motion machine's phase gives way to one short word: the panel
   * has no room for the reason, which the notice says. */
  const modeSaid: typeof mode =
    held && triggerMode !== 'manual' && motionDiag?.hasBaseline === true
      ? { tone: 'warn', icon: 'pause', text: 'Paused' }
      : mode
  const dealerReason = !dealerSupported()
    ? 'Needs Chrome on the Mac'
    : triggerMode !== 'motion'
      ? 'Turn on motion first'
      : !motionArmed
        ? 'Waiting for motion to settle'
        : blockers.length > 0
          ? // A failed save with no Resume button on screen: Retry saving is the way out.
            saveFirst || (halt?.where === 'server' && photoHeld()) || (way !== null && halt?.where !== 'section')
            ? blockerWord.unsaved
            : halt?.where === 'section' && blockers[0]?.key === 'halt'
              ? 'Choose a section first'
              : (blockerWord[blockers[0]?.key ?? ''] ?? 'Capture is blocked')
          : null
  // A stop banner that holds the press says what to do first, so this panel does not say it again. A full disk is
  // still named here where that banner is about something else.
  const diskFull = heldView[0]?.code === 'disk_full'
  const unsavedNext = sectionFirst
    ? diskFull
      ? ' The disk on the Mac is full. Free some space, choose a section, then press Retry saving.'
      : ' Choose a section, then press Retry saving.'
    : saveFirst
      ? diskFull && halt?.code !== 'disk_full'
        ? ' The disk on the Mac is full. Free some space before you retry.'
        : ''
      : diskFull
        ? ' The disk on the Mac is full. Free some space, then press Retry saving.'
        : ' Press Retry saving.'
  // In a stop's banner this is the first step, so it takes the keyboard (`data-first`).
  const retryPress = (className?: string) => (
    <Button
      variant={sectionFirst ? 'default' : 'primary'}
      size="lg"
      className={className}
      disabled={sectionFirst}
      data-first=""
      onClick={() => void retrySaving()}
    >
      Retry saving
    </Button>
  )
  const unsavedPanel = heldView.length === 0 ? null : (
        <section className="capture-unsaved" role="alert">
          <Notice tone="warn" title={`${heldView[0]!.label} was not saved`}>
            {heldView.length === 1 ? null : `${heldView.length} photos were not saved in all. `}
            {stuckLine === null
              ? `Nothing after it was sent.${unsavedNext}`
              : haltShown && halt?.where === 'server' // that halt says the way out itself
                ? 'Nothing after it was sent.'
                : `Nothing after it was sent. ${stuckLine}`}
          </Notice>
          {/* A photo that cannot be sent is refused again by the same send, so the press offered is a fresh page.
              A page on the wrong address is not mended by a reload. */}
          {way === null ? (
            saveFirst ? null : (
              retryPress()
            )
          ) : way.open === undefined ? (
            <Button variant="primary" size="lg" icon="refresh" className="capture-reload" onClick={reloadAfterAsking}>
              {heldView.length === 1 ? 'Reload and Drop Photo' : 'Reload and Drop Photos'}
            </Button>
          ) : null}
        </section>
  )
  /* A READ OF THE STRIP THAT FAILED, in one line with one press that reads again. */
  const placesUnread = placesFailed && undoStack.some((target) => target.unread)
  const readFailed = sittingFailed
    ? 'Could not read your recent captures.'
    : headFailed !== null && headFailed === box && sitting.length === 0
      ? 'Could not read the newest card, so U cannot undo it.'
      : placesUnread
        ? 'Could not read where your recent captures are.'
        : null
  const dealerIdle = dealer.state === 'connected' || dealer.state === 'stopped'
  const pressSaid = pressNote === null || (pressNote.kind === 'dealer' && dealer.state !== 'dealing') ? null : pressNote.text

  /* THE STOP SAYS HOW MANY CARDS PASSED. Motion fires count into `halted`, and so does a photo that the store
   * already holds, in either trigger mode. So the line stands through a mode switch. */
  const retakes = willRetake()
  const passed = passedCount()
  /* Which box a stop is about, named only when another box is on screen. */
  const stopBox =
    halt !== null && halt.where === 'section' && (halt.box !== box || halt.bid !== boxBid)
      ? captureBoxLabel(halt.box, boxNameOf(halt.box))
      : null
  /* What "Keep" would take, as the box holds it at this render: a later read can renumber it, or take it out. */
  const stopSpans =
    halt !== null && halt.where === 'section' ? (boxRecords.find((record) => record.box === halt.box)?.sections_detail ?? []) : []
  const keepSpan = halt !== null && halt.where === 'section' ? spanAt(stopSpans, halt.keepDiv) : undefined
  // The section that "Keep" offered, as the read of the stop held it. `sameSection` judges a later read, so a divider
  // that only moved is not called gone while another one was taken out.
  const keepWas = halt !== null && halt.where === 'section' ? spanAt(halt.keepSpans ?? [], halt.keepDiv) : undefined
  const stopGone =
    halt !== null &&
    halt.where === 'section' &&
    (halt.gone === true || (keepWas !== undefined && sameSection(keepWas, halt.keepSpans ?? [], stopSpans).gone))
  const stopSpan = keepSpan ?? keepWas
  const stopName = stopSpan === undefined ? (halt?.where === 'section' ? halt.name : null) : stopSpan.name
  const owedNow = owedSRef.current
  // A saved card was taken for one the note asked for. It may be another, so the words hold for either.
  const unsure =
    owedNow?.box === box && owedNow.took.some((took) => took.guessed)
      ? ' If a card that passed before you pressed Section is not captured yet, capture it first.'
      : ''
  // The condition is read before the press it changes.
  const pressAgain = unsure === '' ? ' Press Section again.' : `${unsure} Then press Section.`
  /* What follows `No section was started`. */
  const cardAheadSaid =
    sectionNote?.cardAhead === undefined
      ? null
      : sectionNote.cardAhead === 'captured'
        ? `.${pressAgain}`
        : sectionNote.cardAhead === 'retaken'
          ? `: a card before it was not recorded at first.${pressAgain}`
          : sectionNote.cardAhead === 'lost'
            ? retakes
              ? ': a card before it was not recorded. It is photographed again after you choose a section. Then press Section.'
              : ': a card before it was not recorded. Capture that card, then press Section again.'
            : heldView.length === 0
              ? `, because a card before it was still unsaved when you pressed Section.${pressAgain}`
              : way === null
                ? `: a card before it is not saved. ${sectionFirst ? 'Choose a section, press' : 'Press'} Retry saving, then press Section again.`
                : ': a card before it cannot be sent. Read the notice above, then press Section after that card.'
  /* A section the note names, as its box holds it at this render. No `span` where it cannot be told. */
  const namedAt = (named: Named) =>
    sameSection(named.span, named.spans, boxRecords.find((record) => record.box === named.box)?.sections_detail ?? [])
  const namedNow = (named: Named | null | undefined): SectionDetail | undefined =>
    named == null ? undefined : namedAt(named).span
  const closedNow = namedNow(sectionNote?.closed)
  const made = sectionNote?.place ?? null
  // A server with no keys gives nothing to follow, so the new section keeps the row the press was answered with.
  const madeNow = namedNow(made) ?? (made !== null && made.span.div == null ? made.span : undefined)
  // Another window took the new divider out: the receipt of the press is over, and no pile is closed.
  const madeGone = made !== null && madeNow === undefined && namedAt(made).gone
  /* The later sections an S renumbered count from the new one, so they move with its number. Unsaid where the new
   * section cannot be told. */
  const renumberedNow = ((): { from: number; to: number } | null => {
    const said = sectionNote?.renumbered ?? null
    if (said === null || (made !== null && madeNow === undefined)) return null
    const moved = made === null || madeNow === undefined ? 0 : madeNow.section - made.span.section
    return { from: said.from + moved, to: said.to + moved }
  })()
  /* While an S is owed, these go after it: the note under Section holds the order. */
  const sOwed =
    sectionNote !== null &&
    !sectionNote.done &&
    (sectionNote.cardAhead !== undefined || sOwedIn(box) || sectionNote.cardBehind === true)
  /* THE STAGE'S ONE WARNING: each of these sits at the same place, so one is drawn at a time. A card
     that stalled and a fire the screen declined are both cards with no photo. */
  const emptyStand =
    triggerMode !== 'manual' &&
    ((motionDiag?.noCardRun ?? 0) >= 3 ||
      ((motionDiag?.noCardRun ?? 0) >= 1 && noCardDealt && dealer.said === SAID_NO_PHOTO))
  const stalledNow = triggerMode === 'manual' ? 0 : Math.max(0, (motionDiag?.stalled ?? 0) - stallsSpent)
  stallsOpen.current = stalledNow
  passedOpen.current = passed
  retakesOpen.current = retakes
  /* A counted card keeps the section it passed in. Under a section stop no section is chosen yet. */
  const aimedAt = halt?.where === 'section' ? null : (aheadNow ?? pickedSection)
  spotRef.current = { box, div: aimedAt?.div ?? null, section: aimedAt?.section ?? null }
  const countedNow = declined + stalledNow + passed
  /* The card that a section stop refused passed in the stop's box, however late it joins the count. It leaves
   * the count again where the stop can take it again. */
  const refusal = halt?.where === 'section' && halt.retake === true ? halt : null
  const refused = refusedSpotRef.current
  const refusedAt =
    refusal !== null && refused !== null && refused.press === refusal.press ? countedInRef.current.indexOf(refused.spot) : -1
  if (retakes && refusedAt !== -1) countedInRef.current.splice(refusedAt, 1)
  countedInRef.current.length = Math.min(countedInRef.current.length, countedNow)
  /* A card counted after one stranded behind a divider passed behind that divider too: the divider is in the box. */
  const countCard = (spot: Spot) => {
    if (countedInRef.current.some((held) => held.box === spot.box && strandedRef.current.has(held))) strandedRef.current.add(spot)
    countedInRef.current.push(spot)
  }
  if (refusal !== null && !retakes && refusedAt === -1 && countedInRef.current.length < countedNow) {
    const spot = { box: refusal.box, div: null, section: null }
    countCard(spot)
    refusedSpotRef.current = { press: refusal.press, spot }
  }
  while (countedInRef.current.length < countedNow) countCard(spotRef.current)
  const oldIn = (cards: number) => countedInRef.current.slice(0, cards)
  /* Those of them that passed in the box on screen: the only cards that an S pressed here is about. */
  const hereIn = (cards: number) => passedIn(oldIn(cards), box)
  const cardsHere = hereIn(countedNow).length
  const beforeHere = hereIn(atS.all).length
  const landedOlds = landed === null ? [] : hereIn(landed.ahead)
  landedOpen.current = landedOlds
  /* A server stop over a held photo draws no banner in motion mode, so its cards are in the viewfinder's count. */
  const undrawn = halt !== null && !haltShown ? passed : 0
  const missedNow = stalledNow + declined + undrawn
  const them = missedNow === 1 ? 'it' : 'them'
  /* HOW MANY CARDS WAIT ON THAT S. Only those that passed behind it: the note asks for them after the S. A reload
     drops the count, so the note says the number before it asks for one. A stop holds its cards until it goes,
     drawn as a banner or not, so the note counts those behind the S too. */
  const countedBehind = sOwedIn(box) ? behindS + (halt !== null ? passedBehindS() : 0) : 0
  /* A stall is in no count behind an S, so it is worked out here: the stalls since the press. */
  const stallsBehind = sOwedIn(box) ? Math.max(0, stalledNow - atS.stalls) : 0
  stallsBehindOpen.current = stallsBehind
  const behindOwed = countedBehind > 0 || stallsBehind > 0
  behindOpen.current = behindOwed
  // An S is owed and every card here passed in front of it: they are fed before that S, unless it has no answer.
  const allAhead = sOwedIn(box) && !behindOwed
  /* The note asks for the cards it counts, so a line that sends the person there ends with that. It counts no stall,
     and after a saved card it asks for none. */
  const noteAsks = countedBehind > 0 && stallsBehind === 0 && sectionNote?.savedSince !== true
  /* The cards a stopped S still asks for in front of its divider. One the stop's answer takes asks for nothing. */
  const aheadAsked = owedNow?.box === box ? Math.max(0, owedNow.ahead - (retakes || owedNow.taking === true ? 1 : 0)) : 0
  /* A card pressed behind an S that started no section goes after the S, so the line says that order. An S that
     got no answer may have started it, a stopped one needs a section chosen, a card ahead of the S, set aside or
     not, has a step of its own first, and a card saved since has changed what to do: those lines send the person
     to the note. A card declined before the S goes in front of it. */
  const toNote =
    sectionNote !== null &&
    (sectionNote.cardAhead !== undefined ||
      keptHere !== null ||
      sectionNote.failed === 'unanswered' ||
      sectionNote.failed === 'stopped' ||
      sectionNote.savedSince === true ||
      (sectionNote.atStop === true && (aheadAsked > beforeHere || sectionNote.gone !== undefined)))
  const beforeS = behindOwed ? beforeHere : 0
  /* Once an S has caught up with counted cards, some may be fed and saved already, and the count does not drop
     for them: the line asks only for the ones not fed. */
  const unfed = caughtUp ? ' if you have not' : ''
  /* No card is taken while a photo is held, so a line that asks for one says what the feeding waits for. A page
     on the wrong address is not mended by a reload. */
  const heldWhen = !held
    ? null
    : way === null
      ? `after ${heldView.length === 1 ? 'the held photo is' : 'the held photos are'} saved`
      : way.open === undefined
        ? 'after you reload'
        : 'after you open the page at the address the server expects'
  const heldEnd = heldWhen === null ? '' : ` ${heldWhen}`
  const sentence = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`
  // A reload loses a held photo, so it is sent first. One that cannot be sent has its own notice.
  const retryFirst =
    heldView.length === 0 || way !== null ? '' : `${sectionFirst ? 'Choose a section and press' : 'Press'} Retry saving first. `
  /* An S with no answer may have written its divider. A card that passed before it goes in the old section, so
   * it is fed there before the new one is picked. With no such card, and no counted card behind the S, a card fed
   * now can still be filed in the old section, so the lines send the person to the note's reload first. */
  const lostOlds = sectionNote?.failed === 'unanswered' ? hereIn(sectionNote.before ?? 0) : []
  const oldCards = lostOlds.length
  const noteFirst = sectionNote?.failed === 'unanswered' && !behindOwed
  /* A card fed after an S of this box goes in this box. Where a line's `total` cards hold another box's, beside
   * the `here` of this one, the words for that feed name this box's alone, and the box to press S in. This is
   * that box's name, or null where every card of the line is from it. */
  const onlyHere = (here: number, total: number) =>
    box === null || here >= total ? null : captureBoxLabel(box, boxNameOf(box))
  const thoseAgain = (those: string, here: number, total: number) => {
    const only = onlyHere(here, total)
    return only === null ? those : `the ${nounFor(here, 'card')} that passed in ${only}`
  }
  const theRest = (here: number, total: number) => {
    const only = onlyHere(here, total)
    return only === null ? 'the rest' : `the rest that passed in ${only}`
  }
  /* ` in <box>` where the line says to press S and holds another box's card, else nothing. */
  const pressIn = (here: number, total: number) => {
    const only = onlyHere(here, total)
    return only === null ? '' : ` in ${only}`
  }
  const pressThenRest = (here: number, total: number) =>
    `press Section again${pressIn(here, total)} and feed the rest${onlyHere(here, total) === null ? '' : ' that passed there'}`
  const feedAfterNote = (those: string, here: number, total: number) =>
    `Set ${those} aside. Do what the note under Section says first, then feed ${thoseAgain(those, here, total)} again${unfed}.`
  /* The section the steps of an S call `the section you were in`: the one it was pressed in. Null names every
   * section by its number, which is the only word that holds once another box was picked while the S was out. */
  const justBefore = (note: { from?: Spot; left?: boolean } | null): Spot | null =>
    note === null || note.left === true ? null : (note.from ?? null)
  /* The reload takes this line and the note with it, so the line gives every step. `here`: the line's cards of the
   * box on screen. The rest to feed after that S are among them. */
  const feedOldFirst = (those: string, total: number, old: number, here: number) => {
    const all = old >= total
    const rest = old < here
    const who = !all ? `${old} of them` : total === 1 ? 'It' : 'They'
    // A card already set aside has its step in the note alone, so the note then gives every step.
    if (keptHere !== null)
      return `Set ${those} aside. ${who} passed before you pressed Section. Do what the note under Section says${rest ? ` first, then feed ${theRest(here, total)}` : ''}.`
    const feed = all ? those : old === 1 ? 'that one' : 'those'
    const pressed = sectionNote?.from ?? null
    const one = (name: string) => `pick ${name}, and feed ${feed}${unfed}`
    const pick = pickSteps(lostOlds.slice(-old), justBefore(sectionNote), box, sectionsDetail, one, unfed)
    // A new section that is not there goes after the one the S was pressed in, so that one is picked again.
    const at = pressed === null ? null : spotNumber(pressed, sectionsDetail)
    const back = pick.away && at !== null && pick.end !== `Section ${at}` ? `pick Section ${at} and ` : ''
    const where = rest ? pressIn(here, total) : ''
    const after = !rest ? '' : `, and feed the rest${where === '' ? '' : ' that passed there'}`
    return (
      `Set ${those} aside. ${who} passed before you pressed Section. ${retryFirst}Reload the page, ${pick.said}. ` +
      `Then pick the new section if it is there, or ${back}press Section${where} if it is not${after}.`
    )
  }
  /* `Feed that one first` for an S still owed, or the picks that end on the section it was pressed in. */
  const feedFirst = (cards: number, lead: string) => {
    const which = cards === 1 ? 'that one' : 'those'
    const one = (name: string) => `pick ${name} and feed ${which} first${unfed}`
    const pick = pickSteps(hereIn(atS.all), atS.from, box, sectionsDetail, one, unfed)
    if (!pick.moved) return `${lead === '' ? 'Feed' : `${lead}, feed`} ${which} first${unfed}`
    const was = spotNumber(atS.from, sectionsDetail)
    const said = `${pick.said}${pick.away && was !== null ? `, then pick Section ${was}` : ''}`
    return lead === '' ? sentence(said) : `${lead}, ${said}`
  }
  /* After an S that landed, a card from before it goes in its own section, and the pick then goes to the new one. Once
   * another box was picked, `the section you were in` and `the new section` no longer say which. */
  const feedOwnFirst = (aside: string, those: string, total: number, lead: string, here: number) => {
    const old = Math.min(landedOlds.length, total)
    const all = old >= total
    const who = !all ? `${old} of them` : total === 1 ? 'It' : 'They'
    const which = all ? those : old === 1 ? 'that one first' : 'those first'
    const one = (name: string) => `pick ${name} and feed ${which}${unfed}`
    const from = landed === null || landed.left ? null : landed.from
    const newest = landed?.left === true ? `Section ${spotNumber(landed.to, sectionsDetail)}` : 'the new section'
    const pick = pickSteps(landedOlds, from, box, sectionsDetail, one, unfed)
    const said = lead === '' ? sentence(pick.said) : `${lead}, ${pick.said}`
    const after = old < here ? ` and feed ${theRest(here, total)}${unfed}` : ''
    return `${aside}. ${who} passed before you pressed Section. ${said}. Then pick ${newest}${after}.`
  }
  const waitForSection = (those: string) => `Set ${those} aside and wait for the new section to save.`
  /* A person acts in reading order, and a box change drops an S owed here. So a line's cards of this box are fed
   * before another box is picked, and its words to feed name them alone. */
  const mine = (those: string, here: number, total: number) => (here > 0 ? thoseAgain(those, here, total) : those)
  const anyStranded = (spots: readonly Spot[]) => spots.some((spot) => strandedRef.current.has(spot))
  /* `late` passed behind a divider the box does not hold, so each is fed after it. The others keep their sections. */
  const feedStranded = (spots: readonly Spot[], late: readonly Spot[], those: string, what: string, verb: string, tail: string, when: string | null) => {
    const olds = spots.filter((spot) => !late.includes(spot))
    const divide = 'pick the new section if it is there, or press Section if it is not'
    if (olds.length === 0) return `Set ${those} aside. ${sentence(divide)}, then ${verb} ${what}${tail}.`
    const old = `the ${nounFor(olds.length, 'card')} from before you pressed Section`
    // `when` leads: after `before you pressed Section`, a word of time reads as part of that.
    const pick = pickSteps(olds, null, box, sectionsDetail, (name) => `pick ${name} and ${verb} ${old}`, '')
    return (
      `Set ${those} aside. ${sentence(when === null ? pick.said : `${when}, ${pick.said}`)}. Then ${divide}, and ${verb} ` +
      `the ${nounFor(late.length, 'card')} that passed after you pressed Section${unfed}.`
    )
  }
  /* Put them by, then feed them. A card of a box left after an S with no answer names its section on the way, and then
   * so does every card of the line: one sentence for them all would send another into that section. */
  const setAsideAndFeed = (spots: readonly Spot[], those: string, what: string, verb: string, tail: string, when: string | null) => {
    const late = spots.filter((spot) => strandedRef.current.has(spot))
    if (late.length > 0) return feedStranded(spots, late, those, what, verb, tail, when)
    const step = `${verb} ${what}${tail}`
    const named = spots.some((spot) => byNumberRef.current.has(spot)) ? spots : []
    const pick = pickSteps(named, null, box, sectionsDetail, (name) => `pick ${name} and ${step}`, tail)
    return pick.moved ? `Set ${those} aside, ${pick.said}.` : `Set ${those} aside and ${step}.`
  }
  /* The cards of an S that has caught up. A reload takes the line and its press away, so no press is named there. */
  const mineNow = mine(them, cardsHere, missedNow)
  const mineAgain = mineNow === them ? them : cardsHere === 1 ? 'it' : 'them'
  const feedCaughtUp =
    heldWhen === null
      ? `Feed ${mineNow} again${unfed}${THEN_SET_ASIDE}`
      : `If you have not fed ${mineNow} again, feed ${mineAgain} ${heldWhen}${way === null ? THEN_SET_ASIDE : '.'}`
  const feedAgain =
    oldCards > 0
      ? sectionBusy
        ? waitForSection(them)
        : feedOldFirst(them, missedNow, oldCards, cardsHere)
      : noteFirst && cardsHere > 0
        ? feedAfterNote(them, cardsHere, missedNow)
        : !behindOwed
          ? sectionBusy && beforeHere > 0 // a card fed while the S is out lands behind its divider
            ? waitForSection(them)
            : landedOlds.length > 0 && !anyStranded(hereIn(missedNow))
              ? feedOwnFirst(`Set ${them} aside`, them, missedNow, heldWhen === null ? '' : sentence(heldWhen), cardsHere)
              : caughtUp && !anyStranded(hereIn(missedNow))
                ? feedCaughtUp
                : setAsideAndFeed(hereIn(missedNow), them, mineNow, 'feed', ` again${heldEnd}`, heldWhen)
          : sectionBusy
            ? waitForSection(them)
            : beforeS > 0
              ? `Set ${them} aside. ${beforeS} of them passed before you pressed Section. ` +
                `${feedFirst(beforeS, heldWhen === null ? '' : sentence(heldWhen))}, ` +
                `then ${toNote ? `do what the note under Section says for ${theRest(cardsHere, missedNow)}` : pressThenRest(cardsHere, missedNow)}.`
              : toNote
                ? `Set ${them} aside. Do what the note under Section says${noteAsks ? '.' : `, then feed ${thoseAgain(them, cardsHere, missedNow)} again${heldEnd}.`}`
                : `Set ${them} aside. Press Section again${pressIn(cardsHere, missedNow)} first, then feed ${thoseAgain(them, cardsHere, missedNow)} again${heldEnd}.`
  // A reload drops these lines, so another box's card is put by before it.
  const dropsLines = sectionNote?.failed === 'unanswered' || (held && way !== null && way.open === undefined)
  /* An S still to be pressed here, with no card behind it: no other words name it, and a box change drops it. */
  const sFirst =
    !allAhead || sectionBusy || box === null || sectionNote?.failed === 'unanswered'
      ? ''
      : sectionNote !== null && (toNote || sectionNote.atStop === true || halt?.where === 'section')
        ? ' Do what the note under Section says before you pick another box.'
        : ` Press Section again in ${captureBoxLabel(box, boxNameOf(box))} before you pick another box.`
  /* A counted card goes in the box it passed in. With another box on screen, each line that counts such cards
   * names that box, and keeps all of the steps. A box opens on its newest pick, so the card's own section of several is
   * named with it. The box sentence ends the steps where the line holds a card of the box on screen, else it leads them. */
  const withBox = (spots: readonly Spot[], steps: string): string => {
    const elsewhere: { label: string; pick: string; after: boolean; n: number; maybe: boolean }[] = []
    for (const spot of spots) {
      if (spot.box === null || spot.box === box) continue
      const spans = boxRecords.find((record) => record.box === spot.box)?.sections_detail ?? []
      // A stranded card is behind a divider that box does not hold, so no section there is named for it.
      const after = strandedRef.current.has(spot)
      const at = after || spans.length < 2 ? null : spotNumber(spot, spans)
      const name = captureBoxLabel(spot.box, boxNameOf(spot.box))
      const label = at === null ? name : `Section ${at} of ${name}`
      const pick = after
        ? 'that box and its new section, or press Section if there is none,'
        : at === null
          ? 'that box'
          : 'that box and section'
      const maybe = maybeSavedRef.current.has(spot)
      const group = elsewhere.find((entry) => entry.label === label && entry.after === after)
      if (group === undefined) elsewhere.push({ label, pick, after, n: 1, maybe })
      else {
        group.n += 1
        group.maybe ||= maybe
      }
    }
    if (elsewhere.length === 0) return steps
    // Read before the step that reloads.
    const apart = dropsLines
      ? elsewhere.map(({ label, n }) => `Keep the ${nounFor(n, 'card')} for ${label} apart before you reload. `).join('')
      : ''
    // Where the steps say `that one` of a card of this box, a card of another box is not called that too.
    const lone = steps.includes('that one') ? 'it' : 'that one'
    const pickBoxes = elsewhere
      .map(({ label, pick, after, n, maybe }) => {
        const who = n < spots.length ? `${n} of them` : n === 1 ? 'It' : 'They'
        const which = spots.length === 1 ? 'it' : n === spots.length ? 'them' : n === 1 ? lone : 'those'
        const passed = after ? 'passed after you pressed Section in' : 'passed in'
        return ` ${who} ${passed} ${label}, so pick ${pick} before you feed ${which}${maybe ? ', if you have not' : ''}.`
      })
      .join('')
    const said = `${sFirst}${pickBoxes}`
    if (passedIn(spots, box).length === 0) return `${apart}${said.trimStart()} ${steps}`
    // The other box's card is named before the press that takes the line away.
    if (steps.endsWith(THEN_SET_ASIDE)) return `${apart}${steps.slice(0, -THEN_SET_ASIDE.length)}.${said} Then press Set aside.`
    return `${apart}${steps}${said}`
  }
  /* ONE TOTAL UNDER A BANNER. The banner covers the viewfinder's warning, so it counts those cards with its own,
     gives their order, and the warning is not drawn. */
  const oneTotal = haltShown && !emptyStand && missedNow > 0
  const inBanner = passed + (oneTotal ? missedNow : 0)
  const passedThem = inBanner === 1 ? 'it' : 'them'
  const bannerCards = countedInRef.current.slice(countedNow - inBanner)
  const bannerHere = passedIn(bannerCards, box).length
  // Those of the stop's cards at the press.
  const stopHere = passedIn(oldIn(atS.all).slice(atS.all - atS.stop), box).length
  // A section stop has no Resume to name, and neither has a stop with a photo that cannot be sent.
  const sectionStopped = halt?.where === 'section'
  const once = sectionStopped
    ? 'after you choose a section'
    : way !== null
      ? 'once captures run again'
      : 'after you resume'
  const onceFirst = sentence(once)
  const feedWhen = heldWhen ?? once
  /* With no card of the viewfinder's in the total, only the stop's own can have passed before the S. A refused
     card still owed in front of the S is one of them, though the stop did not hold it at the press. */
  const bannerBeforeS = (oneTotal ? beforeS : behindOwed ? stopHere : 0) + (behindOwed && refusedAhead() ? 1 : 0)
  const bannerOld = oneTotal ? oldCards : Math.min(oldCards, stopHere)
  // A section stop takes no card until a section is chosen, so that step is read before the feed.
  const chooseFirst = sectionStopped ? ' and choose a section' : ''
  const stopLead = sectionStopped && heldWhen === null ? '' : sentence(feedWhen)
  const passedSteps =
    bannerOld > 0
      ? sectionBusy
        ? waitForSection(passedThem)
        : feedOldFirst(passedThem, inBanner, bannerOld, bannerHere)
      : noteFirst && bannerHere > 0
        ? feedAfterNote(passedThem, bannerHere, inBanner)
        : oneTotal && (behindS > 0 || beforeHere > 0) && sectionBusy
          ? waitForSection(passedThem)
          : oneTotal && !behindOwed && landedOlds.length > 0 && !anyStranded(passedIn(bannerCards, box))
            ? feedOwnFirst(`Set ${passedThem} aside${chooseFirst}`, passedThem, inBanner, stopLead, bannerHere)
          : bannerBeforeS > 0
            ? `Set ${passedThem} aside${chooseFirst}. ${bannerBeforeS} of them passed before you pressed Section. ` +
              `${feedFirst(bannerBeforeS, stopLead)}, ` +
              `then ${toNote ? `do what the note under Section says for ${theRest(bannerHere, inBanner)}` : pressThenRest(bannerHere, inBanner)}.`
            : sOwed && !allAhead && bannerHere > 0
              ? `Set ${passedThem} aside. ${onceFirst}, do what the note under Section says${noteAsks ? '.' : `, then feed ${thoseAgain(passedThem, bannerHere, inBanner)} again${heldEnd}.`}`
              : oneTotal && caughtUp && behindS === 0 && !anyStranded(passedIn(bannerCards, box))
                ? heldWhen === null
                  ? `Set ${passedThem} aside. ${onceFirst}, feed ${mine(passedThem, bannerHere, inBanner)} again if you have not.`
                  : `Set ${passedThem} aside. If you have not fed ${mine(passedThem, bannerHere, inBanner)} again, feed ${mine(passedThem, bannerHere, inBanner)} ${heldWhen}.`
                : setAsideAndFeed(passedIn(bannerCards, box), passedThem, mine(passedThem, bannerHere, inBanner), 're-feed', ` ${feedWhen}`, feedWhen)
  const passedLine =
    inBanner > 0 ? (
      <p className="capture-halt-message capture-halt-count">
        <span className="capture-inline-count">{count(inBanner, 'card')}</span>{' '}
        {oneTotal
          ? `passed and ${inBanner === 1 ? 'was' : 'were'} not saved.`
          : sectionStopped // the card that raised the stop is among them, and it passed before the stop
            ? `${inBanner === 1 ? 'was' : 'were'} not saved.`
            : 'may have passed the lens unrecorded while captures were stopped.'}{' '}
        {withBox(bannerCards, passedSteps)}
      </p>
    ) : null
  const waitingCards = countedBehind > 0 ? countedBehind : sectionNote?.cardBehind === true ? 1 : 0
  behindNowRef.current = sOwedIn(box)
    ? { total: waitingCards + stallsBehind, spots: passedIn(countedInRef.current.slice(atS.all), box) }
    : { total: 0, spots: [] }
  const waitingNotSaved = waitingCards === 1 ? 'the next card was not saved' : `${waitingCards} cards were not saved`
  const waitingSaid = `${sentence(waitingNotSaved)}.`
  const waitingThose = waitingCards === 1 ? 'that card' : 'those cards'
  /* A kept card that was fed and refused is not stored, so it is asked for until it is saved, fed or not. The words
     hold for one card and for several. */
  const keptUnfed = keptHere?.refused === true ? ' if not already saved' : ' if you have not'
  /* The kept cards that passed after an S that landed: each goes in the section it passed in. `said` is empty
   * where there is none, and `end` is then the section that the steps before it leave picked. */
  const keptCards = keptHere?.after.filter((spot): spot is Spot => spot !== null) ?? []
  // The rest passed behind a divider not yet written, so they are fed after it.
  const keptBehind = (keptHere?.after.length ?? 0) - keptCards.length
  const behindFeed =
    keptBehind === 0 ? '' : `, then feed the ${nounFor(keptBehind, 'card')} that passed after you pressed Section,${keptUnfed}`
  const keptPassed = (left: string): { said: string; end: string } => {
    if (keptCards.length === 0) return { said: '', end: left }
    const one = (name: string) => `pick ${name} and feed the ${nounFor(keptCards.length, 'card')} that passed there,${keptUnfed}`
    const pick = pickSteps(keptCards, null, box, sectionsDetail, one, `,${keptUnfed}`)
    return { said: `Then ${pick.said}. `, end: pick.end }
  }
  const sectionNoteSaid = (note: NonNullable<typeof sectionNote>): string => {
    /* A card from before an S with no answer is fed in its own section, between the reload and the new pick.
       The reload drops the kept step, so the cards that `Set aside` took off the counts are asked for here too. */
    const olds = [...(keptHere?.olds ?? []), ...lostOlds]
    const oldAsked = olds.length
    const oldUnfed = keptHere === null ? unfed : keptUnfed
    const one = (name: string) => `pick ${name} and feed the ${nounFor(oldAsked, 'card')} from before you pressed Section${oldUnfed}`
    const from = keptHere?.to ? null : justBefore(note)
    const pick = pickSteps(olds, from, box, sectionsDetail, one, oldUnfed)
    const { said: keptSteps, end } = keptPassed(pick.end)
    const pressedIn = note.from === undefined ? null : spotNumber(note.from, sectionsDetail)
    const away = end !== SAME_SECTION && end !== `Section ${pressedIn}`
    const back = away && pressedIn !== null ? `pick Section ${pressedIn} and ` : ''
    // A note that counts cards behind S asks for them itself. After a saved card it counts none.
    const uncounted = waitingCards === 0 || note.savedSince === true
    /* A kept card behind S is among those the note counts, so one ask names them all. */
    const late = Math.max(waitingCards, keptBehind)
    const passedAfter = uncounted
      ? behindFeed
      : keptBehind === 0
        ? ''
        : `, then feed the ${nounFor(late, 'card')} that passed after you pressed Section,${keptUnfed}`
    // Once the store has said that the section is there, no line asks whether it is.
    const started = note.started === true
    /* The reload drops the kept step, so this note asks for each of its cards, one from before an S or not. */
    const owedFirst = oldAsked > 0 || (keptHere?.after.length ?? 0) > 0
    const oldFirst =
      `${retryFirst}Reload the page. ${oldAsked > 0 ? `${sentence(pick.said)}. ` : ''}${keptSteps}` +
      `Then pick the new section${started ? '' : ` if it is there, or ${back}press Section if it is not`}${passedAfter}.`
    const reloadThenPick = `${retryFirst}Reload the page, then pick the new section.`
    const unansweredSaid = (body: string) =>
      started ? `The section was started already. ${body}` : unconfirmedLine(unconfirmedWrite('new section', body))
    if (note.savedSince === true) {
      // An S with no answer may have written its divider, so it keeps its reload and claims no section for certain.
      if (note.failed === 'unanswered') {
        const since = 'Cards saved since may be in the old section.'
        const look =
          owedFirst
            ? oldFirst
            : started
              ? reloadThenPick
              : `${retryFirst}Reload the page. Pick the new section if it is there. If it is not, press Section before you feed cards for the new one.`
        return unansweredSaid(`${since} ${look}`)
      }
      // `An old section`: a section picked since this S is one too.
      return 'No section was started. Cards saved since are in an old section. Press Section before you feed cards for the new one.'
    }
    /* Beside a card set aside from before S, the count may hold that card, fed as asked and then refused. So no
       words ask for the counted cards after S. */
    const sinceS = keptHere === null ? null : 'any card that passed after you pressed Section'
    const thenCapture = sinceS ?? waitingThose
    const after =
      waitingCards === 0
        ? ''
        : ` ${waitingSaid} ${sinceS === null ? `Capture ${waitingCards === 1 ? 'it' : 'them'} after you press Section.` : `Then capture ${sinceS}.`}`
    // An S with no answer may have written, so its reload outranks what a later S found.
    if (note.failed === 'unanswered') {
      const look =
        owedFirst
          ? oldFirst
          : started
            ? reloadThenPick
            : `${retryFirst}Reload the page. Pick the new section if it is there, or press Section if it is not.`
      const lost = note.cardAhead === 'lost'
      // With a kept card behind S, the ask in `look` covers every counted card too.
      const body =
        waitingCards === 0 || keptBehind > 0
          ? `${waitingCards === 0 ? '' : `${waitingSaid} `}${look}${lost ? ' Then capture the card that was not recorded.' : ''}`
          : `${waitingSaid} ${look} Then capture ` +
            // Beside a card asked for above, `that card` would read as that one.
            `${owedFirst ? `the ${nounFor(waitingCards, 'card')} that passed after you pressed Section` : waitingThose}` +
            `${lost ? ' and the one not recorded' : ''}.`
      return unansweredSaid(body)
    }
    if (cardAheadSaid !== null) return `No section was started${cardAheadSaid}${after}`
    if (note.atStop === true) {
      // Where a section is still to be chosen: at the stop, or in the row after an S that found the pick gone.
      const choose = halt?.where === 'section' ? 'above' : note.gone === 'ask' ? 'in the Section row' : null
      // After a guessed save no number of cards holds, so the sentence that holds for either card is the ask.
      if (unsure !== '')
        return `No section was started.${choose === null ? '' : ` Choose a section ${choose}.`}${unsure} Then press Section.${after}`
      const first = aheadAsked === 0 ? '' : `capture the ${nounFor(aheadAsked, 'card')} from before you pressed Section, then `
      const press = choose !== null
        ? `Choose a section ${choose}, ${first || 'then '}press Section.`
        : first === '' ? 'Press Section again.' : `${sentence(first)}press Section.`
      return `No section was started. ${press}${after}`
    }
    if (note.failed === 'stopped') {
      const press = halt?.where === 'section' ? 'Choose a section, press Section' : 'Press Section'
      return `No section was started, and ${waitingNotSaved}. ${press}, then capture ${thenCapture}.`
    }
    if (note.failed === 'refused' && waitingCards > 0)
      return `${note.text} ${waitingSaid} Press Section, then capture ${thenCapture}.`
    return note.text
  }

  /* A step with no card left ends once the next card goes to the newest section. */
  const sentOn = sendOn !== null && (aheadNow ?? pickedSection)?.div === sendOn.div
  const keptOver = keptStep !== null && keptHere === null && (sendOn === null || sentOn)
  useEffect(() => {
    if (keptOver && box !== null) setKept(box, () => null)
  }, [keptOver, box, setKept])
  /* The kept step, beside any note but that of an S with no answer, which holds it in its own words. */
  const keptSaid = ((): string | null => {
    if (sectionNote?.failed === 'unanswered') return null
    if (keptHere === null) return sendOn === null || sentOn ? null : `Pick Section ${spotNumber(sendOn, sectionsDetail)}.`
    const { to, later, after } = keptHere
    // The note beside asks for the cards behind S only while it counts them, and a box change drops that count.
    const noteCounts = sectionNote !== null && sectionNote.savedSince !== true && waitingCards > 0
    const behindSaid =
      behindFeed === '' || noteCounts ? '' : ` Then pick the new section if it is there, or press Section if it is not${behindFeed}.`
    /* `Set aside` was pressed with another box on screen: each card goes in the section it passed in. The pick then
     * goes back to where the next card belongs: the newest section, or the one a still-owed S was pressed in. */
    if (keptHere.olds.length === 0) {
      // Every card of it is behind a divider the box does not hold. A note that counts them asks for them.
      if (keptCards.length === 0)
        return noteCounts ? null : `Pick the new section if it is there, or press Section if it is not${behindFeed}.`
      const owed = sOwedIn(box)
      const newest =
        to !== null ? spotNumber(keptHere.next ?? to, sectionsDetail) : owed ? spotNumber(atS.from, sectionsDetail) : null
      const { said, end } = keptPassed(SAME_SECTION)
      // With no divider after it, a card with no known section goes where the box's pick already is.
      const unnamed = said === '' || keptCards.every((spot) => spot.section === null && (spot.untold !== true || newest === null))
      const steps = unnamed
        ? `Feed the ${nounFor(keptCards.length, 'card')} that passed in this box,${keptUnfed}`
        : sentence(said.slice('Then '.length, -'. '.length))
      const back = unnamed || newest === null || end === `Section ${newest}` ? null : `pick Section ${newest}`
      if (to === null && owed) return `${steps}${back === null ? '' : `, then ${back}`}, before you press Section again.${behindSaid}`
      return `${steps}.${back === null ? '' : ` Then ${back}.`}${owed ? ' Do this before you press Section.' : ''}${behindSaid}`
    }
    const card = `the ${nounFor(keptHere.olds.length, 'card')} from before you pressed Section${keptUnfed}`
    const one = (name: string) => `pick ${name} and feed ${card}`
    // After a later S, or away from the box, `the section you were in` and `the new section` no longer say which.
    const pick = pickSteps(keptHere.olds, later ? null : keptHere.from, box, sectionsDetail, one, keptUnfed)
    if (to === null) {
      /* A card set aside with another box on screen goes in the section it passed in. It is fed first, so the
       * last pick is the one that S goes in, and each section is then named by its number. */
      const elsewhere = keptPassed(SAME_SECTION).said.slice('Then '.length)
      const own = elsewhere === '' ? pick : pickSteps(keptHere.olds, null, box, sectionsDetail, one, keptUnfed)
      const lead = elsewhere === '' ? '' : `${sentence(elsewhere)}Then `
      const words = (said: string) => (lead === '' ? sentence(said) : `${lead}${said}`)
      const was = spotNumber(keptHere.from, sectionsDetail)
      // After another section was picked, a card with no known section is still fed where S was pressed.
      const feed = own.moved ? own.said : lead === '' || was === null ? `feed ${card}` : one(`Section ${was}`)
      const again = own.away && was !== null && own.end !== `Section ${was}` ? `, then pick Section ${was}` : ''
      return `${words(feed)}${again}, before you press Section again.${behindSaid}`
    }
    if (!later) {
      const rest = after.length > 0 ? ` and feed the ${nounFor(after.length, 'card')} that passed after you pressed Section,${keptUnfed}` : ''
      return `${sentence(pick.said)}. Then pick the new section${rest}.`
    }
    // The steps end on the newest section, where the cards go now.
    const { said: keptSteps, end } = keptPassed(pick.end)
    const newest = `Section ${spotNumber(keptHere.next ?? to, sectionsDetail)}`
    const back = end === newest ? '' : `Then pick ${newest}. `
    const owed = sOwedIn(box) ? 'Do this before you press Section.' : ''
    return `${`${sentence(pick.said)}. ${keptSteps}${back}${owed}`.trimEnd()}${behindSaid}`
  })()

  /* A step to be done before an S that is still to be pressed is read ahead of the note that asks for that S. */
  const keptFirst = keptHere !== null && (keptHere.to === null || sOwedIn(box))
  const keptLine =
    keptSaid === null ? null : (
      <p className="capture-refused">
        <Icon name="alert" size={13} />
        {keptSaid}
      </p>
    )

  /* WHILE THE DISPENSER DEALS THE RECENT RAIL SHOWS ONLY THE NEWEST `DEALING_RAIL_TILES` (D316):
   * a capture then costs a constant, not one tile per card in the sitting. When dealing ends the
   * older tiles load in BELOW those, which stay where they are, with no entrance animation. The
   * Last capture panel is untouched, and undo and its keys read the live `undoStack`. The one
   * source of "dealing" is `useDealer`. */
  const dealing = dealer.state === 'dealing'
  /* ponytail: a cache written inside `useMemo`, the one impure step. It only holds elements the last
   * run built, so a dropped memo costs one full rebuild and is never wrong. */
  const railCache = useRef(new Map<string, RailEntry>())
  const sittingFirst = sitting[0]?.card.capture_id
  useEffect(() => {
    pruneTaken(new Set(sitting.map((shot) => shot.card.capture_id).filter((id): id is string => id !== null)))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new sitting starts when its first shot changes
  }, [sittingFirst])
  useEffect(() => () => pruneTaken(new Set()), [])
  /* THE OLDEST TILES NOT DRAWN YET. While dealing it is everything past the newest `DEALING_RAIL_TILES`; once
   * dealing stops (Pause, Stop, a halt) it falls by `backfillStep` tiles per idle moment to 0, so the stop draws the
   * same 15 tiles and the rest arrive in short steps, never as one stall that grows with the sitting. It
   * counts from the OLD end, so a capture or an undo at the newest end moves no hidden count. A ref written in
   * render, like `railCache`: the same value every render of one state, and a dropped ref restarts at 15 drawn. */
  const hiddenOldRef = useRef<number | null>(null)
  const stackLenRef = useRef(0)
  const [backfillTick, setBackfillTick] = useState(0)
  const olderThanNewest = Math.max(0, undoStack.length - DEALING_RAIL_TILES)
  /* A BULK ARRIVAL IS UNDRAWN, NOT ONE CAPTURE: a reload's hydrated sitting replaces a one-entry stack with
   * hundreds, so a jump of more than one is hidden like a stop's older tiles, and the ref cannot stay at the 0
   * the one-entry stack gave it. A single capture or an undo moves the stack by one and keeps the old edge. */
  if (dealing || hiddenOldRef.current === null || undoStack.length - stackLenRef.current > 1) hiddenOldRef.current = olderThanNewest
  stackLenRef.current = undoStack.length
  const hiddenOld = Math.min(hiddenOldRef.current ?? 0, olderThanNewest)
  const drawnNow = undoStack.length - hiddenOld
  useEffect(() => {
    if (dealing || hiddenOld === 0) return
    const step = () => {
      hiddenOldRef.current = Math.max(0, hiddenOld - backfillStep(drawnNow))
      setBackfillTick((n) => n + 1)
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(step, { timeout: 250 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(step, 50)
    return () => window.clearTimeout(id)
  }, [dealing, hiddenOld, drawnNow, backfillTick])
  const railListRef = useRef<HTMLUListElement>(null)
  const railList = useMemo(() => {
    const shown = dealing ? undoStack.slice(0, DEALING_RAIL_TILES) : hiddenOld > 0 ? undoStack.slice(0, undoStack.length - hiddenOld) : undoStack
    const spaced = dealing || hiddenOld > 0
    /* THE CARDS NOT DRAWN WHILE DEALING ARE ONE SPACER, NOT ONE CELL EACH: its size is the hidden
     * count times the tile's own size (CaptureScreen.css), so the rail keeps the height it will
     * have when they load in, and a capture's cost does not grow with the sitting (D313). */
    const total = Math.max(stripFloor, undoStack.length)
    const hidden = spaced ? total - shown.length : 0
    /* ROWS, NOT CARDS, FROM THE TOTAL: the full rail draws ceil(total / columns) rows, and the shown
     * tiles already fill ceil(shown / columns) of them, partial last row included. */
    const spacerRows = Math.ceil(total / RAIL_COLUMNS) - Math.ceil(shown.length / RAIL_COLUMNS)
    const floor = spaced ? 0 : stripFloor
    const used = new Map<string, RailEntry>()
    const list = (
      <ul className="capture-undo-list" ref={railListRef}>
        {shown.map((target, at) => {
          const key = `${target.box}/${target.index}`
          // A tile whose kept frame is gone gets a new nonce, so its element rebuilds and asks `/photo`.
          const nonce =
            nonceOf(slotStamps, revision, target.box, target.index) +
            (target.captureId !== null && TAKEN.has(target.captureId) ? 't' : '')
          const had = railCache.current.get(key)
          /* THE SAME ELEMENT OBJECT FOR A TILE NOTHING ABOUT WHICH CHANGED: React skips it without
             rendering it or diffing its props, so a capture creates one element, not one per card. */
          const el =
            had !== undefined && had.nonce === nonce && had.spans === spansDrawers && sameTarget(had.target, target) ? (
              had.el
            ) : (
              <UndoCell
                key={key}
                target={target}
                at={at}
                nonce={nonce}
                spansDrawers={spansDrawers}
                onUndo={onUndoCell}
                onRemove={onRemoveCell}
              />
            )
          used.set(key, { target, nonce, spans: spansDrawers, el })
          return el
        })}
        {hidden > 0 ? (
          <li
            className={spacerRows > 0 ? 'capture-undo-spacer' : 'capture-undo-spacer capture-undo-spacer-flat'}
            aria-hidden="true"
            style={{ '--hidden-cards': hidden, '--hidden-rows': spacerRows } as CSSProperties}
          />
        ) : null}
        {Array.from({ length: Math.max(0, floor - shown.length) }).map((_, at) => (
          <li key={`ghost-${at}`} className="capture-undo-ghost" aria-hidden="true" />
        ))}
      </ul>
    )
    railCache.current = used
    return list
  }, [dealing, hiddenOld, undoStack, slotStamps, revision, spansDrawers, stripFloor, onUndoCell, onRemoveCell])
  /* THE RANK-DEPENDENT FACE OF A TILE, WRITTEN ONTO THE DOM. A tile's rank moves for every tile on a
   * capture, and React would have to render all N to say so. This writes six values per tile
   * instead (no element is created), and only for the tiles a person can reach or see: the newest
   * `DEALING_RAIL_TILES` and the tiles near the scroller's view. A tile further out is written when
   * it scrolls near or takes focus, before it can be read or pressed. The same observer marks a tile
   * far (`capture-undo-far`): only its row button stays laid out, so a capture re-lays a bounded
   * number of tiles, not one per card in the sitting (D313). Same text and attributes the
   * tiles carried when React drew them. */
  const busyNow = useRef(busy)
  busyNow.current = busy || held
  const railObserver = useRef<{ root: Element; observer: IntersectionObserver } | null>(null)
  const writeTile = useCallback((item: Element, rank: number) => {
    const row = item.querySelector<HTMLButtonElement>('.capture-undo-row')
    const key = row?.querySelector<HTMLElement>('.capture-key')
    if (row === null || row === undefined || key === null || key === undefined) return
    const where = row.dataset.where ?? ''
    if (row.disabled !== busyNow.current) {
      row.disabled = busyNow.current
      item.querySelector<HTMLButtonElement>('.capture-undo-drop')?.toggleAttribute('disabled', busyNow.current)
    }
    const label = rank === 0 ? `Undo the newest capture, ${where}` : `Undo ${rank + 1} captures, back to ${where}`
    if (row.getAttribute('aria-label') !== label) row.setAttribute('aria-label', label)
    const undo = rank === 0 ? 'Undo' : `Undo ${rank + 1}`
    if (row.dataset.undo !== undo) row.dataset.undo = undo
    const text = rank === 0 ? UNDO_KEY_LABEL : String(rank + 1)
    if (key.textContent !== text) key.textContent = text
    const cls = rank === 0 ? 'capture-key is-newest' : 'capture-key'
    if (key.className !== cls) key.className = cls
    if (rank >= DEALING_RAIL_TILES) item.classList.add('capture-undo-still')
  }, [])
  /* A TILE IS AWAKE WHILE ITS BOX TOUCHES THE RAIL'S VIEW WIDENED BY `ahead` LIST-SIZES ON EACH SIDE, and far
   * otherwise. The woken tiles cost about twenty layout objects each, so a capture wakes only the tiles in the
   * view (`ahead` 0): a wider zone would grow the cost of a capture with the sitting. A scroll widens it to one
   * list-size, so a tile is awake, and its photo decoded, before it scrolls in. */
  const inZone = useCallback((box: DOMRect, view: DOMRect, ahead: number) => (
    box.bottom >= view.top - ahead * view.height && box.top <= view.bottom + ahead * view.height &&
    box.right >= view.left - ahead * view.width && box.left <= view.right + ahead * view.width
  ), [])
  /* WAKES, BEFORE PAINT, EACH FAR TILE IN THE ZONE. The observer below reports after a frame, so a tile that
   * came into view with no scroll (a capture or an undo that shifted the tiles, a resize) or by a scroll would
   * show its bare box for that frame. A scroll event, the layout effect after a commit and a resize observer all
   * run before the frame paints, and read where the tiles are now. This only wakes. Sending a tile far is
   * `sendBack` and the observer, and both read a tile's box now, never an answer a frame old. */
  const wake = useCallback((ahead: number) => {
    const list = railListRef.current
    if (list === null) return
    const view = list.getBoundingClientRect()
    const woken: number[] = []
    for (let rank = 0; rank < list.children.length; rank += 1) {
      const item = list.children[rank]!
      if (!item.classList.contains('capture-undo-far')) continue
      const box = item.getBoundingClientRect()
      // Tiles run in order along the rail's one scrolling axis, so the first one past the zone ends the walk.
      if (box.top > view.bottom + ahead * view.height || box.left > view.right + ahead * view.width) break
      if (inZone(box, view, ahead)) woken.push(rank)
    }
    for (const rank of woken) {
      const item = list.children[rank]!
      setTileFar(item, false)
      writeTile(item, rank)
    }
  }, [inZone, writeTile])
  /* SENDS BACK EACH AWAKE TILE OUT OF VIEW, once the rail has been still for `SCROLL_IDLE_MS`: a scroll wakes
   * tiles ahead of the view that the observer never reported, so the observer cannot send them back. A timer
   * from the last scroll event does it in every browser; `scrollend` is not in all of them. A tile holding
   * focus stays awake. */
  const sendBackTimer = useRef(0)
  const sendBack = useCallback(() => {
    const list = railListRef.current
    if (list === null) return
    const view = list.getBoundingClientRect()
    for (const item of Array.from(list.children)) {
      if (item.classList.contains('capture-undo-far') || item.matches(':focus-within')) continue
      if (item.querySelector('.capture-undo-row') !== null && !inZone(item.getBoundingClientRect(), view, 0)) setTileFar(item, true)
    }
  }, [inZone])
  const onRailScroll = useCallback(() => {
    wake(1)
    window.clearTimeout(sendBackTimer.current)
    sendBackTimer.current = window.setTimeout(sendBack, SCROLL_IDLE_MS)
  }, [wake, sendBack])
  useLayoutEffect(() => {
    const list = railListRef.current
    if (list === null) return
    if (railObserver.current?.root !== list) {
      railObserver.current?.observer.disconnect()
      const observer = new IntersectionObserver(
        (entries) => {
          const view = list.getBoundingClientRect()
          for (const entry of entries) {
            const item = entry.target
            if (entry.isIntersecting) {
              setTileFar(item, false)
              writeTile(item, Array.prototype.indexOf.call(list.children, item))
            } else if (!item.matches(':focus-within') && !inZone(item.getBoundingClientRect(), view, 0)) {
              setTileFar(item, true)
            }
          }
        },
        { root: list },
      )
      railObserver.current = { root: list, observer }
    }
    const { observer } = railObserver.current
    const children = list.children
    for (let rank = 0; rank < children.length; rank += 1) {
      const item = children[rank]!
      if (item.classList.contains('capture-undo-ghost') || item.classList.contains('capture-undo-spacer')) continue
      /* EVERY TILE IS OBSERVED ON EVERY RUN, a no-op for one already observed. The unmount cleanup below
         disconnects the observer, and a remount runs this effect again over the same list: a tile skipped
         for having been seen would never be observed again. */
      observer.observe(item)
      // An awake tile is written on every run, since a capture moves its rank.
      if (rank < DEALING_RAIL_TILES || !item.classList.contains('capture-undo-far')) writeTile(item, rank)
    }
    wake(0)
  }, [railList, busy, held, writeTile, wake, inZone])
  useEffect(() => () => {
    railObserver.current?.observer.disconnect()
    window.clearTimeout(sendBackTimer.current)
  }, [])
  /* A tile out of view that takes focus is written first, so what a screen reader reads is current. */
  const onRailFocus = useCallback(
    (event: FocusEvent) => {
      const item = (event.target as Element).closest('.capture-undo-list > li')
      if (item?.parentElement) {
        setTileFar(item, false)
        writeTile(item, Array.prototype.indexOf.call(item.parentElement.children, item))
      }
    },
    [writeTile],
  )
  useEffect(() => {
    const list = railListRef.current
    if (list === null) return
    list.addEventListener('focusin', onRailFocus)
    list.addEventListener('scroll', onRailScroll, { passive: true })
    // A resize moves the tiles with no scroll and no commit. This callback runs after layout, before paint.
    const resize = new ResizeObserver(() => wake(0))
    resize.observe(list)
    return () => {
      list.removeEventListener('focusin', onRailFocus)
      list.removeEventListener('scroll', onRailScroll)
      resize.disconnect()
    }
  }, [railList, onRailFocus, onRailScroll, wake])
  // One cause for one stop: while the viewfinder warns of an empty stand, the line does not send him to the tray.
  const dealerSaid = !dealerSupported()
    ? dealerReason
    : dealerIdle && dealerReason !== null
      ? dealerReason
      : emptyStand && dealer.said === SAID_NO_PHOTO
        ? ''
        : dealer.said

  /** WHETHER THERE IS ANYTHING TO CLEAR, which is what disables the control rather than hiding
   *  it (D142). A control that appears and disappears with the state it acts
   *  on makes the rail's height move under the operator's hand, and D313 forbids exactly that.
   *
   *  THE GAME IS COMPARED AGAINST THE REGISTRY'S DEFAULT, not against null, because that is
   *  what the clear writes — so a screen sitting on the default with no other claim reads as
   *  nothing chosen, which is what it is. Before the registry lands there is no default to
   *  compare with, and a null game is then genuinely unchosen. */
  const setupChosen =
    box !== null ||
    setHint.trim() !== '' ||
    finish.length > 0 ||
    rarityClaim.length > 0 ||
    product !== null ||
    (game !== null && registry !== null && game !== registry.default)

  /* The stage foot's word for the drawer: the name, or the number where there is no name
     (D142). This read `Box 3 · RB Epics` and carried the number twice on one
     screen, since the row above it opened with `Box 3` too. */
  const boxSentence = box === null ? 'None' : captureBoxLabel(box, boxName)

  /* THE CARD'S NUMBER IN ITS SECTION, NEVER THE STORED SLOT (D58, D260): the Box row and the odometer
   * read the one `nextCaptureCardNumber` and name the section it counts in. The word is "card",
   * never "index" (D196). */
  const nextSaid = sectionAsked ? '?' : (nextCaptureCardNumber ?? '?')
  const boxNextText = boxIsEmpty ? (
    'Empty'
  ) : nextSection === null ? (
    `next card ${nextSaid}`
  ) : (
    <>
      <span className="capture-list-part">Section {nextSection}</span>
      <span className="capture-list-part">next card {nextSaid}</span>
    </>
  )

  // UX-076: the known-code lookup for the halt banner, read once here so the two JSX spots
  // that need it (headline, resume sentence) do not each re-index a possibly-undefined map.
  const haltCodeInfo = haltCodeInfoOf(halt?.code)

  const gameSentence =
    gameEntry === null ? (registryNote === null ? 'Loading…' : 'Unavailable') : gameEntry.display

  /* Two or fewer claims are named; more than that reads as a count. `rarityParts` is null in
     the counted case (and when there is nothing to claim) — `rarityCountText` carries that
     sentence instead. Never a joined string: each named rarity is its own element and the
     separator between them is drawn by CSS, not typed (D218). */
  const rarityParts: readonly string[] | null =
    gameEntry === null || rarityClaim.length === 0 || rarityClaim.length > 2 ? null : rarityClaim
  const rarityCountText =
    gameEntry !== null && rarityClaim.length > 2
      ? `${rarityClaim.length} of ${gameEntry.rarities.length} claimed`
      : null
  const rarityIsBlank = gameEntry === null || rarityClaim.length === 0

  /* THE ODOMETER: this sitting's own count, on the kit's actions slot beside the title
     (UX-048 — Page's own h1 stays reachable at every width, where the hand-rolled header it
     replaces went to `display: none` at 390 with nothing left in its place). */
  const odometer = (
    <div className="capture-odo-wrap">
      <div className="capture-odo" aria-label="This sitting">
        <Stat value={runCount === null ? '0' : String(runCount.shots)} label="captured" />
        <span className="capture-odo-rule" aria-hidden="true" />
        <Stat
          className="capture-odo-next"
          value={box === null ? '—' : String(nextSaid)}
          label={
            box === null || nextSection === null ? (
              'next card'
            ) : (
              <>
                <span className="capture-list-part">next card</span>
                <span className="capture-list-part">section {nextSection}</span>
              </>
            )
          }
        />
        {/* ALWAYS A SLOT OF FIXED WIDTH, so the switch flipping adds no width and moves neither counter (D313). */}
        <span className="capture-odo-matched">
          {sweepOn === true ? (
            <>
              <span className="capture-odo-rule" aria-hidden="true" />
              <Stat value={String(matchedHere)} label="matched" />
            </>
          ) : null}
        </span>
        {runCount === null ? null : runCount.gaps === 0 && runCount.ids === runCount.shots ? (
          <Pill tone="ok" icon="check" className="capture-odo-verdict">
            no gaps
          </Pill>
        ) : (
          <Pill tone="danger" icon="alert" className="capture-odo-verdict">
            {runCount.gaps === 0 ? null : (
              <span className="capture-list-part">{runCount.gaps} missing</span>
            )}
            {runCount.ids === runCount.shots ? null : (
              <span className="capture-list-part">
                {runCount.ids} ids of {runCount.shots}
              </span>
            )}
          </Pill>
        )}
      </div>
      {/* ALWAYS RENDERED, EVEN AT ONE DRAWER AND EVEN EMPTY — the line holds its own
          height from a `min-height` in the sheet, so opening a second drawer adds a
          figure and moves nothing (D313). A line that appeared on the first switch would
          push the whole screen down at the exact moment the operator's hands are full. */}
      <p className="capture-odo-split">
        <span className="bn-sr">Where this sitting went: </span>
        {runCount === null
          ? null
          : runCount.drawers.map((drawer) => (
              // The line breaks only between drawers, and a break adds no text.
              <Fragment key={drawer.box}>
                <wbr />
                <span
                  className={
                    drawer.box === box
                      ? 'capture-odo-drawer is-here'
                      : 'capture-odo-drawer'
                  }
                >
                  <span data-typed>{captureBoxLabel(drawer.box, boxNameOf(drawer.box))}</span> <b>{drawer.shots}</b>
                </span>
              </Fragment>
            ))}
      </p>
    </div>
  )

  return (
    <Page className="capture" title="Capture" icon="camera" actions={odometer}>
      {/* Announces every record written, for anyone not looking at the screen. */}
      <div className="bn-sr" aria-live="polite">
        {last === undefined || last.unread === true ? '' : `Recorded ${last.card.label}`}
      </div>

      {/* A capture that outlived the page (D27). Not rendered under a halt, which says it
          louder. */}
      {halt !== null || carried === 0 ? null : (
        <section className="capture-carried" role="status">
          <Notice
            tone="warn"
            title={carried === 1 ? 'Unconfirmed capture from before reload' : `${carried} unconfirmed captures from before reload`}
          >
            {carried === 1
              ? `Capture ${carriedName ?? 'the same card'} again, not the next one.`
              : `Capture the same ${carried} cards again, ${carriedName === null ? '' : `starting with ${carriedName}, `}in the order they were taken, not the next one.`}
          </Notice>
        </section>
      )}

      {heldView.length === 0 || haltShown ? null : unsavedPanel}

      <div className="capture-shell">
      {/* THE HALT (spec 5.5): an overlay held inside the viewfinder's column (D313) — a stopped
          run never moves the header or the shell under the operator's hand, and it covers no
          control that answers it, the Box and Section tiles included. The server's own sentence
          and its code are kept verbatim behind a disclosure. */}
      {halt !== null && halt.where === 'section' ? (
        /* FINDING 2's OWN HALT: NOTHING WAS WRITTEN, so the copy never says "check whether
           that card was recorded" — that sentence is a certainty this branch does not have to
           hedge on. There is no generic "Resume": the two named actions below are the only way
           past it, and each checks the LIVE `box`/`boxBid` state at press time (finding 6) —
           a box switch while this halt sits on screen must never let its answer land on
           whatever box happens to be on screen when the operator finally presses one. */
        <section className="capture-halt" role="alert" ref={haltRef}>
          <div className="capture-halt-main">
            <span className="capture-halt-glyph" aria-hidden="true">
              <Icon name="alert" size={18} />
            </span>
            <div className="capture-halt-text">
              <h2 className="capture-halt-title">
                {halt.expired === true
                  ? `Captures stopped — your section pick${stopBox === null ? '' : ` for ${stopBox}`} expired.`
                  : halt.ordinal === null || stopGone
                  ? `Captures stopped — that section${stopBox === null ? '' : ` of ${stopBox}`} is gone.`
                  : `Captures stopped — section ${stopSpan?.section ?? halt.ordinal}${stopName === null ? '' : ` (${stopName})`}${stopBox === null ? '' : ` of ${stopBox}`} changed after a re-space.`}
              </h2>
              <p className="capture-halt-message">
                {halt.expired === true
                  ? 'No photo was taken. Choose where the next capture goes.'
                  : retakes
                    ? 'Nothing was written. Choose where the next capture goes. The card at the lens is then photographed again.'
                    : 'Nothing was written. Choose where the next capture goes.'}
              </p>
              {passedLine}
            </div>
            <div className="bn-actions-stack">
              {/* "Keep" holds its place while the box is read again, so the other button does not move (D313). */}
              {/* A read that found nothing to keep leaves the place empty, for the same reason. */}
              {halt.keepDiv === null && (halt.reading === undefined || halt.ordinal === null) ? null : (
                <Button
                  variant="primary"
                  size="lg"
                  className="capture-resume"
                  data-none={keepSpan === undefined && halt.reading !== true ? '' : undefined}
                  disabled={keepSpan === undefined}
                  onClick={() => answerSectionStop(halt.keepDiv)}
                >
                  {keepSpan === undefined
                    ? 'Checking the box'
                    : keepSpan.name === null
                      ? `Keep section ${keepSpan.section}`
                      : `Keep ${keepSpan.name}`}
                </Button>
              )}
              <Button
                variant={keepSpan === undefined && halt.reading !== true ? 'primary' : 'default'}
                size="lg"
                className="capture-resume"
                onClick={() => answerSectionStop(null)}
              >
                Use the last section
              </Button>
            </div>
          </div>
          <details className="capture-halt-details">
            <summary>
              <Icon name="chevronRight" size={14} />
              What the server said
            </summary>
            <p className="capture-halt-message capture-halt-server">{halt.text}</p>
            {halt.code === null ? null : <p className="capture-halt-code">{halt.code}</p>}
          </details>
          {unsavedPanel}
        </section>
      ) : null}
      {halt !== null && halt.where !== 'section' && halt.lost === true ? (
        <section className="capture-halt" role="alert" ref={haltRef}>
          <div className="capture-halt-main">
            <span className="capture-halt-glyph" aria-hidden="true">
              <Icon name="alert" size={18} />
            </span>
            <div className="capture-halt-text">
              <h2 className="capture-halt-title">Captures stopped — the camera stopped sending video.</h2>
              <p className="capture-halt-message" id="capture-lost-why">
                {saveFirstSaid}Check the Cam Link cable and that the camera is awake, then reopen the camera.
              </p>
              {/* It names the last card recorded and not the one at the lens: the track can end between two. */}
              {last === undefined && !sittingRead ? null : (
                <p className="capture-halt-message capture-halt-count">
                  {last === undefined ? (
                    'Nothing is recorded yet. Set aside every card you fed.'
                  ) : (
                    <>
                      Set aside any card you fed after the last one recorded:{' '}
                      <span className="capture-inline-label">
                        <PositionLabel label={lastPlace} flow="run" />
                      </span>
                    </>
                  )}
                </p>
              )}
              {passedLine}
            </div>
            <div className="bn-actions-stack">
              {saveFirst ? retryPress('capture-resume') : null}
              <Button
                variant={camera.ready || way !== null || saveFirst ? 'default' : 'primary'}
                size="lg"
                icon="refresh"
                className="capture-resume"
                onClick={camera.retry}
              >
                Reopen the camera
              </Button>
              {way === null ? (
                <Button
                  variant={camera.ready && !saveFirst ? 'primary' : 'default'}
                  size="lg"
                  icon="play"
                  className="capture-resume capture-resume-go"
                  disabled={!camera.ready}
                  aria-describedby="capture-lost-why"
                  onClick={closeHalt}
                >
                  Resume captures
                </Button>
              ) : (
                // Nothing resumes while a photo cannot be sent, so the press only takes the banner down.
                <IconButton
                  icon="x"
                  label="Close"
                  size="lg"
                  className="capture-resume capture-resume-go"
                  aria-describedby="capture-lost-why"
                  onClick={closeHalt}
                />
              )}
            </div>
          </div>
          {unsavedPanel}
        </section>
      ) : null}
      {halt === null || halt.where === 'section' || halt.lost === true || (halt.where === 'server' && heldView.length > 0 && triggerMode !== 'manual') ? null : (
        <section className="capture-halt" role="alert" ref={haltRef}>
          <div className="capture-halt-main">
            <span className="capture-halt-glyph" aria-hidden="true">
              <Icon name="alert" size={18} />
            </span>
            <div className="capture-halt-text">
              <h2 className="capture-halt-title">
                {halt.where === 'camera'
                  ? halt.unencoded === true
                    ? 'Captures stopped — that frame could not be made into a photo.'
                    : 'Captures stopped — no frame came from the camera.'
                  /* UX-023: this used to say "the card was not recorded", a certainty the
                     next line already contradicted ("if it was already recorded..."). A
                     server halt means the response was lost, not that the write was — the
                     replay on the next capture (`captureId`) exists exactly because the
                     server may have already committed it. The headline now says what is
                     actually known: the run stopped, and the card's fate is unconfirmed.
                     UX-076: a KNOWN code overrides this generic sentence with its own —
                     `HALT_CODE_INFO` — since a known cause is a stronger, truer headline
                     than "unconfirmed" and D196 forbids printing the code itself here. */
                  : (haltCodeInfo?.headline ?? 'Captures stopped — check whether that card was recorded.')}
              </h2>
              {/* THE CAMERA'S OWN INSTRUCTION, in the open: it says what to do, and no server said it. For a frame
                  that was not made into a photo it stands after the card is set aside, in the line below. */}
              {halt.where === 'camera' && halt.unencoded !== true && (way === null || halt.text !== CAMERA_GAVE_NOTHING) ? (
                <p className="capture-halt-message">
                  {!saveFirst ? halt.text : halt.text === CAMERA_GAVE_NOTHING ? CAMERA_GAVE_NOTHING_HELD : `${saveFirstSaid}${halt.text}`}
                </p>
              ) : null}
              <p className="capture-halt-message">
                {halt.where === 'camera'
                  ? halt.unencoded === true // a frame came, so the camera is not what to look at
                    ? `Set aside the card at the lens. No photo of it was saved. ${saveFirstSaid}${halt.text}`
                    : `Set aside the card at the lens and check the camera feed${way === null ? ' before you resume' : ''}.`
                  : stuckLine !== null && heldView.length > 0
                    ? stuckLine
                    : haltCodeInfo?.names
                      ? `${halt.text} ${saveFirstSaid}${haltCodeInfo.resume}`
                      : heldView.length > 0
                        ? /* The photo is held, so Capture is blocked. Retry saving sends it and takes this stop
                             down with it, so it is the one press named. */
                          haltCodeInfo === undefined
                          ? 'Retry saving will not save it twice.'
                          : `${haltCodeInfo.resume.replace('then resume', 'then press Retry saving')} The photo is kept.`
                        : (haltCodeInfo?.resume ??
                          'Leave the card at the lens. Resume, then capture it again. It will not save twice.')}
              </p>
              {passedLine}
              {triggerMode !== 'manual' && halt.where === 'server' && heldView.length === 0 ? (
                <p className="capture-halt-message">
                  After you resume, capture the held card with the button yourself — the
                  machine will not re-present a card it has already fired on.
                </p>
              ) : null}
            </div>
            {way !== null ? (
              <IconButton icon="x" label="Close" size="lg" className="capture-resume capture-close" onClick={closeHalt} />
            ) : halt.where === 'camera' && halt.text === ENCODE_FAILED_MESSAGE ? (
              // The words ask for a reload, so the stop holds that press. A held photo is sent before it.
              <div className="bn-actions-stack">
                {saveFirst ? retryPress('capture-resume') : null}
                <Button
                  variant={saveFirst ? 'default' : 'primary'}
                  // Behind a held photo a reload drops it, and nothing brings it back.
                  words="irreversible"
                  size="lg"
                  icon="refresh"
                  className="capture-resume"
                  data-first=""
                  onClick={reloadAfterAsking}
                >
                  Reload Page
                </Button>
                <Button size="lg" icon="play" className="capture-resume" onClick={closeHalt}>
                  Resume captures
                </Button>
              </div>
            ) : saveFirst ? (
              <div className="bn-actions-stack">
                {retryPress('capture-resume')}
                <Button size="lg" icon="play" className="capture-resume" onClick={closeHalt}>
                  Resume captures
                </Button>
              </div>
            ) : (
              <Button variant="primary" size="lg" icon="play" className="capture-resume" onClick={closeHalt}>
                Resume captures
              </Button>
            )}
          </div>
          <details className="capture-halt-details">
            <summary>
              <Icon name="chevronRight" size={14} />
              {halt.where === 'camera' ? 'Details' : 'What the server said'}
            </summary>
            {halt.where === 'camera' ? null : (
              <>
                <p className="capture-halt-message capture-halt-server">{halt.text}</p>
                {halt.code === null ? null : <p className="capture-halt-code">{halt.code}</p>}
              </>
            )}
            {last === undefined && !sittingRead ? null : (
              <p className="capture-halt-message capture-halt-last">
                {last === undefined ? (
                  'Nothing has been recorded in this session.'
                ) : (
                  <>
                    Last recorded:{' '}
                    <span className="capture-inline-label">
                      <PositionLabel label={lastPlace} flow="run" />
                    </span>
                  </>
                )}
              </p>
            )}
          </details>
          {unsavedPanel}
        </section>
      )}

        {/* ============ THE VIEWFINDER: the hero, on a dark stage in either theme ============ */}
        <section className="capture-stage" aria-label="Viewfinder">
          {/* The stage head: the feed and the trigger as lamps, and the presence meter while a
              machine is judging. A real row rather than an overlay, so nothing sits on the
              card. */}
          <div className="capture-stage-head">
            <div className="capture-lamps">
              <Pill tone={lamp.tone} icon={lamp.icon} className={lamp.tone === 'live' ? 'capture-lamp is-live' : 'capture-lamp'}>
                {lamp.text}
              </Pill>
              <Pill tone={modeSaid.tone} icon={modeSaid.icon} className="capture-lamp capture-lamp-mode">
                {modeSaid.text}
              </Pill>
            </div>
            {presence === null ? null : (
              <div
                className={presence.value >= presence.floor ? 'capture-meter is-present' : 'capture-meter'}
                role="img"
                aria-label={`presence ${presence.value.toFixed(1)}, floor ${presence.floor.toFixed(1)}`}
              >
                <span className="capture-meter-label">presence</span>
                <span className="capture-meter-bar">
                  <span className="capture-meter-fill" style={{ width: `${presence.pct}%` }} />
                  <span className="capture-meter-tick" />
                </span>
                <span className="capture-meter-val">{presence.value.toFixed(1)}</span>
              </div>
            )}
          </div>

          <div className="capture-viewfinder">
            <div className="capture-viewport">
              <div className="capture-frame capture-frame-live" data-phase={phase ?? triggerMode}>
                {/* muted and playsInline are required for autoplay to start at all. No
                    facingMode anywhere — the Cam Link presents the rig camera as a plain UVC
                    webcam. This is the first `.capture-media` in the DOM and must stay so. */}
                <video className={liveMediaClass} ref={camera.videoRef} autoPlay playsInline muted />
                <span className="capture-corner capture-corner-tl" aria-hidden="true" />
                <span className="capture-corner capture-corner-tr" aria-hidden="true" />
                <span className="capture-corner capture-corner-bl" aria-hidden="true" />
                <span className="capture-corner capture-corner-br" aria-hidden="true" />
                {flash > 0 ? <span key={flash} className="bn-flash" aria-hidden="true" /> : null}
                {phase === 'settling' ? (
                  <svg
                    key={motionDiag?.fires ?? 0}
                    className="capture-ring"
                    viewBox="0 0 48 48"
                    aria-hidden="true"
                    style={{ '--cap-settle-ms': `${SETTLE_MS}ms` } as CSSProperties}
                  >
                    <circle className="capture-ring-track" cx="24" cy="24" r="20" />
                    <circle className="capture-ring-fill" cx="24" cy="24" r="20" />
                  </svg>
                ) : null}

                {/* THE PAUSE/PLAY OVERLAY (owner, 2026-09-24), a YouTube-style control on the
                    pane itself rather than a row beside the shutter — the owner's own picture,
                    left to this lane to place. Large and centred while paused (`triggerMode
                    === 'manual'`): nothing is being judged, so the centre of the frame is
                    free to hold it. Small and quiet, moved to a corner, while motion is
                    running: it never sits over the middle of the frame, which is the region
                    the presence read judges, and it never blocks a manual click on the card
                    itself. It is `switchTrigger`, the exact call the Trigger field's own
                    track makes — no new state, no new behaviour, just a second, faster door
                    to the same act.

                    ONLY WHILE THE CAMERA IS ACTUALLY LIVE (`camera.ready`, R3). With no feed
                    there is no motion read to pause, and the button used to sit centred over
                    the frame note's own "Open the camera" prompt at 390 — unreachable, since
                    the note painted on top of it. `phone.spec.ts` caught it: a control drawn
                    but not pressable is worse than one not drawn at all. */}
                {camera.ready ? (
                  <button
                    type="button"
                    className={
                      triggerMode === 'manual'
                        ? 'capture-pauseplay is-paused'
                        : 'capture-pauseplay is-running'
                    }
                    onClick={() => switchTrigger(triggerMode === 'motion' ? 'manual' : 'motion')}
                    aria-label={
                      triggerMode === 'manual'
                        ? 'Resume motion (Space)'
                        : 'Pause motion (Space)'
                    }
                    title={triggerMode === 'manual' ? 'Resume motion — Space' : 'Pause motion — Space'}
                  >
                    <Icon name={triggerMode === 'manual' ? 'play' : 'pause'} size={triggerMode === 'manual' ? 30 : 16} />
                    {triggerMode === 'manual' ? <span className="capture-pauseplay-label">Paused</span> : null}
                  </button>
                ) : null}

                {camera.ready ? null : (
                  <div className="capture-frame-note">
                    {!camera.started ? (
                      <>
                        <span className="capture-frame-glyph" aria-hidden="true">
                          <Icon name="camera" size={26} />
                        </span>
                        <p className="capture-frame-body">Camera is off. Turn it on to start.</p>
                        <Button variant="primary" icon="camera" className="capture-frame-open-words" onClick={camera.retry}>
                          Camera
                        </Button>
                        {/* A SHORT VIEWFINDER DRAWS ONLY THE ICON (the PR 3 integration). The
                            frame is 9:16, so its width follows the stage's height, and on a
                            phone it is narrower than the words (61px at 390x667, 155px at
                            390x844, against a 166px press). CaptureScreen.css shows exactly one
                            of these two presses by the viewport's own height; the other is
                            `display: none`, so a screen reader meets one "Open the camera". */}
                        <IconButton icon="camera" size="lg" label="Camera" className="capture-frame-open-icon" onClick={camera.retry} />
                      </>
                    ) : cameraFault ? (
                      <>
                        <span className="capture-frame-glyph is-danger" aria-hidden="true">
                          <Icon name="alert" size={26} />
                        </span>
                        <p className="capture-frame-title">Camera fault</p>
                        <p className="capture-frame-body">
                          {camera.error ??
                            'The remembered camera is not connected. Check the Cam Link and that the camera is awake.'}
                        </p>
                        <Button icon="refresh" onClick={camera.retry}>
                          Reopen the camera
                        </Button>
                      </>
                    ) : camera.deviceId === null ? (
                      <>
                        <span className="capture-frame-glyph" aria-hidden="true">
                          <Icon name="camera" size={26} />
                        </span>
                        <p className="capture-frame-title">Pick a camera</p>
                        <p className="capture-frame-body">
                          None is remembered for this rig. Choose one under Rig, or press V.
                        </p>
                      </>
                    ) : (
                      <>
                        <span className="capture-frame-spinner" aria-hidden="true" />
                        <p className="capture-frame-title">Waiting for frames.</p>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* A run of empty-stand verdicts has exactly one likely cause and one remedy. A
                dealing stop after one such card is the same run, cut short by the dealer. */}
            {emptyStand ? (
              <div className="capture-stage-warn is-stacked" role="alert">
                <Icon name="alert" size={16} />
                <p className="capture-refused">
                  {(motionDiag?.noCardRun ?? 0) >= 3
                    ? `${motionDiag?.noCardRun} settles in a row read as an empty stand. If cards are going past the lens, the baseline was taken with something on the stand — clear it and re-baseline. Those cards were not photographed.`
                    : 'The last card read as an empty stand, so the dispenser stopped. The baseline was likely taken with something on the stand — clear it and re-baseline. That card was not photographed.'}
                </p>
                <Button size="sm" icon="refresh" onClick={() => motionControls.current?.rebaseline()}>
                  Re-baseline
                </Button>
              </div>
            ) : null}

            {/* Asked, never enforced: after a stop in mid-stack the dealt cards lie there too. The words claim no
                card: where one lay at arm time, the stand that differs is the empty one. The press waits for the
                run to end: while pushes go on, a dealt card on the stand would become the empty picture. The
                waiting words stand in the sentence's room, so the line never grows over the camera view. */}
            {!emptyStand && !haltShown && missedNow === 0 && triggerMode !== 'manual' && standChanged ? (
              <div className="capture-stage-warn" role="alert">
                <Icon name="alert" size={16} />
                <p className="capture-refused">
                  <span className="bn-room" data-room={SAID_CLEAR_STAND}>
                    <span>
                      {dealer.state === 'dealing' || dealer.waiting
                        ? 'Check the stand. Stop the dispenser first.'
                        : SAID_CLEAR_STAND}
                    </span>
                  </span>
                </p>
                <Button
                  size="sm"
                  icon="refresh"
                  disabled={dealer.state === 'dealing' || dealer.waiting}
                  onClick={() => motionControls.current?.rebaseline()}
                >
                  Re-baseline
                </Button>
              </div>
            ) : null}

            {/* A STALL IS A CARD THAT WENT PAST THE LENS WITH NO PHOTOGRAPH, AND UNTIL TODAY
                IT WAS A NUMBER ON A READOUT BEHIND A DISCLOSURE. `stall` sat between `empty`
                and `escape` in the HUD row — inside a collapsed `<details>` — while the
                operator watched the stage, so the one event that costs a card was the one
                event nothing said out loud. That is the same defect `noCardRun` above was
                given a sentence for, and the fix is the same shape: what it means, what to
                do, and a press that spends the count.

                IT SURVIVES THE RESCUE ON PURPOSE. Most cards that used to stall are
                photographed now (`rescueK`), so what reaches here is a card whose scene never
                came near still for the whole stall clock — genuinely dropped, and rarer,
                which is exactly when a sentence beats a counter. */}
            {!emptyStand && !haltShown && missedNow > 0 ? (
              <div className="capture-stage-warn is-stacked" role="alert">
                <Icon name="alert" size={16} />
                <p className="capture-refused">
                  {/* He works looking at the photo, so a pick that went away is said here too. */}
                  {triggerMode !== 'manual' && sectionPickNote === STALE_PICK_NOTE.gone ? `${STALE_PICK_NOTE.gone} ` : null}
                  {missedNow === stalledNow
                    ? `${count(stalledNow, 'card')} never settled at the lens and ${missedNow === 1 ? 'was' : 'were'} not photographed. ${withBox(oldIn(missedNow), feedAgain)}`
                    // A declined card may be a photo that was taken and then dropped, so the words are about saving.
                    : `${count(missedNow, 'card')} passed and ${missedNow === 1 ? 'was' : 'were'} not saved. ${withBox(oldIn(missedNow), feedAgain)}`}
                </p>
                <Button
                  size="sm"
                  icon="check"
                  onClick={() => {
                    // An undrawn stop's cards are in this count, so they leave the stop with it.
                    if (halt !== null) carryPassed()
                    // The cards from before S leave the counts, and the note keeps their step.
                    // An S still owed or out comes first: its count holds those of an S that landed earlier.
                    const asked =
                      sectionNote?.failed === 'unanswered'
                        ? { olds: lostOlds, from: sectionNote.from ?? NO_SPOT }
                        : beforeS > 0 || (sectionBusy && beforeHere > 0)
                          ? { olds: hereIn(atS.all), from: atS.from }
                          : allAhead
                            ? { olds: hereIn(missedNow), from: atS.from }
                            : null
                    // Cards of another box leave no step of this box's S to keep.
                    const owed = asked !== null && asked.olds.length > 0 ? asked : null
                    const chain = landed
                    const taken = owed ?? (chain !== null && landedOlds.length > 0 ? { olds: landedOlds, from: chain.from } : null)
                    // A card behind a divider the box does not hold is still owed, with no section to name.
                    const stranded = hereIn(missedNow).filter((spot) => strandedRef.current.has(spot))
                    if ((taken !== null || stranded.length > 0) && box !== null) {
                      setDoneHeld(null)
                      // The first S any of them is from before: one already kept, else the oldest that landed.
                      const to = keptHere?.to ?? (chain === null || taken === null ? null : oldestLanded(chain).to)
                      const olds = taken?.olds ?? []
                      const passedOn = taken === null ? stranded : hereIn(missedNow).slice(olds.length)
                      setKept(box, () => ({
                        box,
                        olds: [...(keptHere?.olds ?? []), ...olds],
                        after: [
                          ...(keptHere?.after ?? []),
                          ...passedOn.map((spot) => (owed === null && !strandedRef.current.has(spot) ? spot : null)),
                        ],
                        from: keptHere?.to ? keptHere.from : (taken?.from ?? keptHere?.from ?? atS.from),
                        to,
                        next: chain?.to ?? keptHere?.next ?? null,
                        later:
                          keptHere?.later === true || taken === null || chain?.left === true || (to !== null && (owed !== null || to.div !== chain?.to.div)),
                        refused: keptHere?.refused,
                        owedBefore: keptHere?.owedBefore,
                      }))
                    }
                    /* A card of another box stays owed there: this press puts it by, and that box's note asks for
                     * it. An S that landed there says which of its cards passed in front of the divider. */
                    const counted = oldIn(missedNow)
                    for (const other of new Set(counted.map((spot) => spot.box))) {
                      if (other === null || other === box) continue
                      const there = landedIn[other] ?? null
                      const ahead = there?.ahead ?? 0
                      const olds = counted.slice(0, ahead).filter((spot) => spot.box === other)
                      const after = counted.slice(ahead).filter((spot) => spot.box === other)
                      setKept(other, (was) => ({
                        box: other,
                        olds: [...(was?.olds ?? []), ...olds],
                        after: [...(was?.after ?? []), ...after.map((spot) => (strandedRef.current.has(spot) ? null : spot))],
                        from: was?.to ? was.from : (there?.from ?? was?.from ?? after[0] ?? NO_SPOT),
                        to: was?.to ?? (there === null ? null : oldestLanded(there).to),
                        next: there?.to ?? was?.next ?? null,
                        later: true,
                        refused: was?.refused,
                        owedBefore: was?.owedBefore,
                      }))
                    }
                    setLandedIn({})
                    // A card that stalled behind an owed S is still asked for after it.
                    setBehindS((n) => n + stallsBehind)
                    setStallsSpent(motionDiag?.stalled ?? 0)
                    setDeclined(0)
                    setCaughtUp(false)
                    // An S still owed was pressed in a section, and its lines send the person back there.
                    const from = sOwedIn(box) ? atS.from : NO_SPOT
                    setAtS({ all: 0, stalls: 0, stop: 0, refused: false, from })
                    setSectionNote((note) => (note?.before ? { ...note, before: 0 } : note))
                  }}
                >
                  Set aside
                </Button>
              </div>
            ) : null}
          </div>

          {/* The stage foot: the box the next photograph goes in, and how the run is doing. Its number is on the Box
              row, so the box's name has the width. */}
          <div className="capture-stage-foot">
            <span className="capture-foot-box">
              <Icon name="box" size={14} />
              <span className="capture-foot-box-name">{boxSentence}</span>
            </span>
            {/* ============ TUNING: the machine's readout and instruments, off the surface ============ */}
            {/* Manual has nothing to tune, so it draws the press only where a trace is there to save. */}
            {triggerMode === 'manual' && !traceHeld ? null : (
            <details className="capture-tuning">
              <summary>
                <Icon name="settings" size={14} />
                <span className="capture-tuning-word">Tuning</span>
                <span className="capture-tuning-sum">
                  {/* Nothing to read leaves the readout `:empty`, so it takes no gap. */}
                  {triggerMode === 'manual' && swallowedTotal === 0 ? null : (
                    <span className="capture-tuning-text">
                      {triggerMode === 'manual' ? null : motionDiag === null ? (
                        <>
                          <span className="capture-list-part">armed</span>
                          <span className="capture-list-part">no frames yet</span>
                        </>
                      ) : (
                        <>
                          <span className="capture-list-part">{motionDiag.phase}</span>
                          <span className="capture-list-part">{motionDiag.fires} fires</span>
                        </>
                      )}
                      {swallowedTotal > 0 ? (
                        <span className="capture-list-part">{swallowedTotal} dropped</span>
                      ) : null}
                    </span>
                  )}
                </span>
                <Icon name="chevronUp" size={13} className="capture-chev" />
              </summary>
              <div className="capture-tuning-body">
                {triggerMode === 'manual' ? null : motionDiag === null ? (
                  <p className="capture-quiet">
                    Motion is armed but no frame has reached it yet. Open a camera and the readout
                    appears here.
                  </p>
                ) : (
                  /* Every span is `name value` with one space — motion-live.spec.ts parses the row
                     by that shape, and every number here is one the machine actually decides on. */
                  <p className="capture-motion-hud">
                    <span>{motionDiag.phase}</span>
                    <span>d {motionDiag.d.toFixed(2)}</span>
                    <span>tlo {motionDiag.tLo.toFixed(2)}</span>
                    <span>thi {motionDiag.tHi.toFixed(2)}</span>
                    <span>typ {motionDiag.dTypical.toFixed(2)}</span>
                    <span>dbase {motionDiag.dBase.toFixed(2)}</span>
                    <span>floor {motionDiag.presenceFloor.toFixed(2)}</span>
                    {motionDiag.hasBaseline ? null : (
                      <span className="capture-refused">baseline pending</span>
                    )}
                    <span>fires {motionDiag.fires}</span>
                    <span>same {motionDiag.suppressedUnchanged}</span>
                    <span>empty {motionDiag.suppressedNoCard}</span>
                    <span>stall {motionDiag.stalled}</span>
                    {/* The rescue's own counter, beside the stall it is the other half of: an
                        episode that outlasts `rescueAfter` x `maxMoveMs` ends in one or the
                        other. A run reading high here is landing its cards badly even though
                        the photographs arrived, which is the cue to look at the feeder. */}
                    <span>rescue {motionDiag.rescued}</span>
                    {/* D131: how often the ratchet was overruled by the rest quantile. Non-zero
                        on a bright lamp is the machine working; non-zero on a dim one is worth a
                        trace. */}
                    <span>escape {motionDiag.escapes}</span>
                    {/* Settles refused as the stand at a NEW GAIN and adopted as the baseline —
                        the camera's exposure moved while armed. Zero on a body in Manual
                        Exposure, which §4 of the spec asks for; non-zero is the receipt that
                        it was not, and that the machine survived it. */}
                    <span>uniform {motionDiag.uniform}</span>
                    {swallowedTotal === 0 ? null : (
                      <span className="capture-refused">dropped {swallowedTotal}</span>
                    )}
                  </p>
                )}
                <div className="capture-tuning-actions">
                  {triggerMode !== 'manual' && motionDiag !== null ? (
                    <Button size="sm" icon="refresh" onClick={() => motionControls.current?.rebaseline()}>
                      <span className="capture-list-part">Re-baseline</span>
                      <span className="capture-list-part">stand must be empty</span>
                    </Button>
                  ) : null}
                  {traceHeld ? (
                    <Button
                      size="sm"
                      icon="download"
                      onClick={() => (traceRef.current ?? new MotionTrace(DEFAULT_PARAMS)).download(dealer.log())}
                    >
                      <span className="capture-list-part">Save trace</span>
                      <span className="capture-list-part">
                        {traceFrames > 0 ? `${traceFrames} frames` : 'dispenser log'}
                      </span>
                    </Button>
                  ) : null}
                </div>
              </div>
            </details>
            )}
          </div>
        </section>

        {/* ============ THE LAST CAPTURE: the bytes the Mac stored, and its receipt ============ */}
        <aside className="capture-last" aria-label="Last capture" data-has-last={last === undefined ? 'false' : 'true'}>
          <div className="capture-panel-head">
            <span className="bn-label">Last capture</span>
            {last === undefined ? null : last.card.created ? (
              <Pill key={last.card.key} tone="ok" icon="check" className="bn-anim-pop capture-written">
                Written
              </Pill>
            ) : (
              <Pill key={last.card.key} tone="warn" icon="history" className="bn-anim-pop capture-written">
                Already recorded
              </Pill>
            )}
          </div>
          <div className="capture-last-viewport">
          <div className="capture-frame capture-frame-last">
            {last === undefined ? (
              <div className="capture-frame-note capture-frame-note-last">
                <span className="capture-frame-glyph" aria-hidden="true">
                  <Icon name="image" size={24} />
                </span>
                <p className="capture-frame-title">Nothing captured yet.</p>
              </div>
            ) : lastPhoto === undefined || lastPhoto === brokenPhoto ? (
              <div className="capture-frame-note capture-frame-note-last">
                <span className="capture-frame-glyph" aria-hidden="true">
                  <Icon name="image" size={24} />
                </span>
                <p className="capture-frame-title">No photo to show.</p>
              </div>
            ) : (
              <img
                key={last.card.key}
                className="capture-media"
                src={lastPhoto}
                alt={last.unread === true ? 'Last capture' : `Capture at ${last.card.label}`}
                onError={() => setBrokenPhoto(lastPhoto)}
              />
            )}
          </div>
          {last === undefined ? null : (
            <div className="capture-said">
              <p className="capture-label">
                <PositionLabel label={lastPlace} />
              </p>
              <p className="capture-said-meta">
                <Pill icon="layers">{last.game.display}</Pill>
                {typeof last.setHint === 'string' && last.setHint !== '' ? (
                  <Pill mono>{last.setHint}</Pill>
                ) : (
                  <Pill>No set hint</Pill>
                )}
                <Pill>
                  {last.finish.length === 0
                    ? 'No claim'
                    : last.finish.map((f) => (
                        <span key={f} className="capture-list-part">
                          {finishLabel(f)}
                        </span>
                      ))}
                </Pill>
                {last.card.new_box ? (
                  <Pill tone="accent" className="capture-flag">
                    New box
                  </Pill>
                ) : null}
                {last.card.created ? null : (
                  <Pill tone="warn" className="capture-flag">
                    Already recorded
                  </Pill>
                )}
              </p>

              {/* The note on the last capture, after the fact — never before the shutter. Its
                  own form, so Enter saves and never reaches the shutter. */}
              <form
                className="capture-inline"
                onSubmit={(event) => {
                  event.preventDefault()
                  void saveNote(last, noteDraft)
                  blurActive()
                }}
              >
                <div className="bn-input-wrap capture-note-wrap">
                  <Icon name="list" size={14} />
                  <input
                    className="bn-input capture-text capture-note"
                    type="text"
                    name="capture-note"
                    placeholder={last.game.catalogued ? 'Add a note, like water damage…' : 'Card name, like Pikachu ex…'}
                    aria-label={last.unread === true ? 'Note on the last capture' : `Note on ${last.card.label}`}
                    value={noteDraft}
                    onChange={(event) => setNoteDraft(event.target.value)}
                  />
                  <IconButton
                    type="submit"
                    size="sm"
                    icon="check"
                    label="Save note"
                    className="capture-note-save"
                    disabled={noteBusy}
                  />
                </div>
              </form>
              {last.game.catalogued ? null : (
                <p className="capture-quiet">
                  This card gets no identification call, so this note is the only thing it can be
                  found by later. A name and a game is enough.
                </p>
              )}
              {noteSaved === null ? null : (
                <p className={noteSaved.done ? 'capture-quiet capture-note-ok' : 'capture-refused'}>
                  {noteSaved.done ? <Icon name="check" size={13} /> : <Icon name="alert" size={13} />}
                  {noteSaved.text}
                </p>
              )}
            </div>
          )}
          </div>
        </aside>

        {/* ============ THE RUN: the box, the shutter, the divider ============ */}
        {/* UX-080 (copy): this panel used to say "RUN", which is a pipeline job everywhere
            else on this screen and on #/runs, #/pricing and #/inventory. "Shooting" names
            what actually happens here — pick a box, fire the shutter, start a section. */}
        <section className="capture-card capture-card-run" aria-label="Shooting">
          <p className="bn-label capture-card-label">Shooting</p>

          {/* UX-069 (D313): the closed Row is now ALWAYS rendered, open or shut — only
              hidden visually (`visibility`, not removed) when the field opens. Its natural
              height is what reserves the slot, whatever the row's own content shape (one
              line empty, two lines picked) — a fixed number here was tried first and was
              8px short against the two-line state, because `min-height: 54px` is the empty
              row's own floor, not this one's. The OpenField overlay sits on top of it. */}
          <div className="capture-box-slot">
          <Row
            k="B"
            label="Box"
            icon="box"
            size="lg"
            className={openField === 'box' ? 'capture-row-covered' : undefined}
            right={
              box === null ? (
                <span className="capture-box-val is-empty">
                  <strong>None</strong>
                </span>
              ) : (
                /* THE NAME IS THE HEADLINE AND THE NUMBER IS GONE (D142).
                   It read `Box 3` over `RB Epics · next index 41`, which made the operator
                   read past the number to reach the word they think in. `captureBoxLabel`
                   falls back to `Box 3` for a drawer nobody has named, so an unnamed box is
                   still identifiable and no placeholder is invented (D56). */
                <span className="capture-box-val">
                  <strong>{captureBoxLabel(box, boxName)}</strong>
                  <span>{boxNextText}</span>
                </span>
              )
            }
            onToggle={() => toggleField('box')}
          />
          {openField !== 'box' ? null : (
            <OpenField
              k="B"
              label="Box"
              icon="box"
              size="lg"
              pin
              // TXT-32 (density): "4 boxes" counted what the list under it already shows.
              meta={null}
              onClose={closeField}
            >
              <div className="capture-entry">
                <div className="capture-entrybox bn-input-wrap">
                  <Icon name="search" size={14} />
                  <input name="capture-box-filter"
                    ref={boxEntryRef}
                    className="capture-filter bn-input"
                    type="text"
                    /* NAME FIRST, NUMBER SECOND, in both strings (D145). The rows below are
                       names now, so a placeholder leading with `Number` would offer the one
                       thing the list no longer shows and put the operator's own word second.
                       THE NUMBER IS NOT DROPPED FROM EITHER: searching by number still works
                       and must (D20 makes this one control over both), a drawer may have no
                       name at all, and a placeholder that stopped saying so would make a
                       working search undiscoverable. */
                    /* R2-search (owner, 2026-09-24: "move it onto the kit's search primitive
                       if that is small"). It is not: this is a combobox that picks a row by
                       key or creates a box by name (D20), not `SearchField`'s type-then-see-
                       results shape, and it has no server call to debounce. What the linter
                       actually read was this label's own wording — "Find" matched R2-search's
                       heuristic for a box it cannot tell apart from a real search field. The
                       control is unchanged; only the word that looked like one is gone. */
                    aria-label="Type a box's name or number, or type a new one"
                    placeholder="Box name or number, like 7…"
                    value={boxEntry}
                    disabled={boxBusy}
                    onChange={(event) => {
                      setBoxEntry(event.target.value)
                      setBoxNote(null)
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      void takeBoxEntry()
                    }}
                  />
                  <span className="capture-entrymeta">
                    {boxBusy ? 'Adding…' : boxEnter === undefined && boxOffer !== null ? 'New box' : ''}
                  </span>
                </div>
              </div>
              <div className="capture-opts">
                {boxRows.map((option) => (
                  <Opt
                    key={option.box}
                    on={option.box === box}
                    /* THE NAME IS THE ROW, AND THE NUMBER APPEARS ONLY AS THE ANSWER TO A TYPED
                       ONE (D145) — see `boxNumberShown` for the whole argument. At rest this is
                       a list of drawer names, which is the owner's instruction; the number comes
                       back the moment it is what somebody searched on, which is D142's reason
                       for keeping it, spent where it applies. An unnamed box has only its
                       number, so `captureBoxLabel` puts it in the name's place and the suffix
                       never doubles it. */
                    name={captureBoxLabel(option.box, option.name)}
                    sfx={boxNumberShown(option) ? ` Box ${option.box}` : null}
                    disabled={held}
                    onPick={() => chooseBox(option.box, option.bid)}
                  />
                ))}
                {boxOffer === null ? null : (
                  <Opt
                    on={false}
                    name={boxOffer.box === null ? (boxOffer.name ?? '') : boxTitle(boxOffer.name, boxOffer.box)}
                    trail="New"
                    trailWord
                    onPick={() => void createOfferedBox()}
                  />
                )}
              </div>
              {/* TXT-32 (density): the general-case sentence ("Enter takes the top row.
                  Anything new is created by name.") described what the list and the New row
                  already show. Kept only where the list is narrowed and the top row is not
                  the whole answer any more — that fact is not visible elsewhere. */}
              {boxMatchTotal > boxRows.length ? (
                <p className="capture-opennote">
                  {`${boxMatchTotal} boxes match; ${boxRows.length} shown. Narrow it${
                    boxEnter !== undefined
                      ? ', or press Enter to take the top row'
                      : boxOffer === null || boxOffer.box === null
                        ? ''
                        : `, or press Enter to make ${boxTitle(boxOffer.name, boxOffer.box)}`
                  }.`}
                </p>
              ) : null}
              {/* THE NAME NUDGE, AT THE MOMENT A BRAND-NEW BOX IS BEING OFFERED — the walkthrough's
                  gap: nothing told the operator, typing a name in a hurry, that this exact string
                  is what every other screen (Home, the rail, the Fulfiller's list) shows verbatim
                  forever. `boxOffer.name !== null` is the by-name creation branch only (D20's
                  amended rule — a bare number never creates one on its own); a name that already
                  matches an existing box takes the `boxExact` branch above and never reaches
                  `boxOffer` at all, so this never shows beside a box that already exists. */}
              {boxOffer === null || boxOffer.name === null ? null : (
                <p className="capture-opennote capture-box-name-nudge">
                  This is what every screen calls this box — match the label on the drawer.
                </p>
              )}
              {boxesFailed ? (
                <div className="capture-servernote capture-boxes-failed">
                  <p className="capture-refused">
                    Could not read the box list, so some boxes or their names may be missing.
                  </p>
                  <Button size="sm" icon="refresh" onClick={() => setBoxesAsk((n) => n + 1)}>
                    Ask again
                  </Button>
                </div>
              ) : null}
              {boxNote === null ? null : <p className="capture-refused">{boxNote}</p>}
              {restoreNote === null ? null : (
                <p className="capture-refused">
                  <Icon name="alert" size={13} /> {restoreNote}
                </p>
              )}
            </OpenField>
          )}
          </div>

          {/* THE SECTION ROW — a picked section fills like a sub-box
              (docs/specs/subbox-capture.md). ALWAYS DRAWN (D313), the same reason the Box row
              above it is: a pick, an S or the list opening must never move the shutter below
              it. `capture-section-slot` mirrors `capture-box-slot`'s own trick — the closed
              Row stays in flow and sizes the slot, the open field overlays it. */}
          <div className="capture-section-slot">
          <Row
            k={SECTION_STEP_KEYS}
            label="Section"
            size="lg"
            className={openField === 'section' ? 'capture-row-covered' : undefined}
            right={
              box === null ? (
                <span className="capture-section-val is-empty">
                  <strong>Locked</strong>
                  <span />
                </span>
              ) : pickUndrawn ? (
                // Drawn from what the pick itself holds: the list on screen cannot say which section it is.
                <span className="capture-section-val">
                  {aheadNow === null ? (
                    <strong>{STALE_PICK_NOTE.gone}</strong>
                  ) : (
                    <strong>
                      <span className="capture-list-part">
                        {aheadNow.div === null
                          ? 'Last section'
                          : aheadNow.section === null
                            ? 'Picked section'
                            : `Section ${aheadNow.section}`}
                      </span>
                      {aheadNow.name === null ? null : <span className="capture-list-part">{aheadNow.name}</span>}
                    </strong>
                  )}
                  {/* The word about a press that moved nothing comes first, so a failed read never looks as if the
                      press was not heard. Unread, the line says that and no more: Ask again narrows the row, and
                      the next card is on the Box row. */}
                  {sectionWarn ??
                    (boxUnread ? (
                      <span className="capture-section-unread">Box not read yet</span>
                    ) : (
                      <span>{aheadNow === null ? 'Choose a section' : `next card ${nextSaid}`}</span>
                    ))}
                </span>
              ) : pickedSection === null ? (
                <span className="capture-section-val is-default">
                  <strong>Section 1</strong>
                  {sectionWarn ?? <span />}
                </span>
              ) : (
                <span className="capture-section-val">
                  <strong>
                    <span className="capture-list-part">
                      {`Section ${pickedSection.section} of ${sectionsDetail.length}`}
                    </span>
                    {pickedSection.name === null ? null : (
                      <span className="capture-list-part">{pickedSection.name}</span>
                    )}
                  </strong>
                  {sectionWarn ?? (
                    <span>
                      <span className="capture-list-part">{`next card ${nextSaid}`}</span>
                      {behindSection === null ? null : (
                        // WHERE THE CARD PHYSICALLY GOES, when the pick is not the last section —
                        // cut from "behind the section N divider" (owner: "over verbiage"), which
                        // truncated at 390 and under a narrow Stack column. Same fact, fewer words.
                        <span className="capture-list-part">{`before section ${behindSection}`}</span>
                      )}
                    </span>
                  )}
                </span>
              )
            }
            onToggle={() => {
              if (box !== null) toggleField('section')
            }}
          />
          {/* Beside the row and not inside it: the row is itself a button. */}
          {boxUnread && openField !== 'section' ? (
            <Button
              size="sm"
              className="capture-section-again"
              busy={boxReads > 0}
              onClick={() => {
                if (boxReads === 0) void readBoxes()
              }}
            >
              Ask again
            </Button>
          ) : null}
          {openField !== 'section' ? null : (
            <OpenField k={SECTION_STEP_KEYS} label="Section" meta="Pick one" pin toPick onClose={closeField}>
              <div className="capture-opts">
                {sectionsDetail.map((span, position) => {
                  const isLast = span.section === sectionsDetail.length
                  const isFirst = span.section === 1
                  return (
                    <Opt
                      key={span.section}
                      k={OPTION_KEYS[position]}
                      on={!sectionAsked && pickedSection !== null && pickedSection.section === span.section}
                      name={`Section ${span.section} of ${sectionsDetail.length}`}
                      sfx={span.name === null ? null : ` ${span.name}`}
                      // MARK BACK AND FRONT PER D260: section 1 is the far back of the box,
                      // the last section is the near front — the physical ends a hand
                      // reaches for. A middle section's own count stands in their place.
                      trail={
                        isFirst && isLast
                          ? undefined
                          : isFirst
                            ? 'back'
                            : isLast
                              ? 'front'
                              : `${count(span.count, 'card')}`
                      }
                      trailWord={isFirst || isLast}
                      // The stop's answer is allowed while a photo is held: it re-aims that photo.
                      disabled={held && !sectionAsked}
                      onPick={() => {
                        pickFromList(isLast ? null : (span.div ?? null))
                        closeField()
                      }}
                    />
                  )
                })}
                {sectionsDetail.length === 0 ? (
                  <p className="capture-quiet">This box has no sections yet.</p>
                ) : null}
              </div>
            </OpenField>
          )}
          </div>

          <div className="capture-controls">
            <Button
              variant="primary"
              size="xl"
              block
              icon="camera"
              className="capture-shutter"
              onClick={() => {
                if (dealer.state === 'dealing' && !dealer.mayPhotograph(false)) {
                  setPressNote({ kind: 'dealer', text: 'The dispenser takes each photo. Stop it to take one by hand.' })
                  return
                }
                void doCapture(false) // a press is no signal from the camera
              }}
              disabled={shutterDisabled}
              aria-describedby={
                quietWhy !== null
                  ? 'capture-shutter-why'
                  : blockers.filter((blocker) => blocker.text !== null).map((blocker) => `capture-block-${blocker.key}`).join(' ') || undefined
              }
              busy={busy}
              /* In motion mode the C key is genuinely disarmed, so the keycap goes; the
                 button itself stays live in both modes as an override. */
              kbd={triggerMode === 'manual' ? CAPTURE_KEY_LABEL : undefined}
            >
              Capture
            </Button>

            <Button
              size="lg"
              block
              icon={dealer.state === 'dealing' ? 'pause' : 'play'}
              className="capture-dealer"
              /* A Start that waits for the stopped card says so here, and the same press takes it back. */
              busy={dealer.waiting ? 'waiting' : dealer.state === 'connecting'}
              disabled={
                !dealerSupported() ||
                (dealerIdle && dealerReason !== null) ||
                dealer.state === 'connecting'
              }
              onClick={() => {
                if (dealer.state === 'dealing' || dealer.waiting) return void dealer.stop()
                if (!dealerIdle) return void dealer.connect()
                setStandChanged(motionControls.current?.standTaken() === true)
                void dealer.start()
              }}
            >
              {dealer.state === 'dealing'
                ? 'Stop dispenser'
                : dealer.state === 'connecting'
                  ? 'Connecting'
                  : dealerIdle
                    ? 'Start dispenser'
                    : 'Connect Dispenser'}
            </Button>
            {/* A live region that arrives with its words may not be read out, so the line is always drawn. */}
            <Slot
              as="p"
              role="status"
              className={pressSaid === null ? 'capture-quiet capture-dealer-said' : 'capture-refused capture-dealer-said'}
            >
              {pressSaid === null ? (
                dealerSaid
              ) : (
                <>
                  <Icon name="alert" size={13} />
                  {pressSaid}
                </>
              )}
            </Slot>

            {/* FOLD INTO THE BUTTON (owner's ruling): when the camera is the ONLY thing
                missing, the box below is noise — the viewfinder already carries its own "Open
                the camera" button a few pixels up. One quiet line under the shutter is the
                whole story. The box comes back the moment anything else joins it (a box, the
                game list), because then there is a REASON list again and the fix buttons vary. */}
            {quietWhy !== null ? (
              // Owner, 2026-09-28: the disabled button and the camera state say it. The
              // reason stays as the button's accessible description, not as visible text.
              <span id="capture-shutter-why" className="bn-sr">
                {quietWhy}
              </span>
            ) : blockers.length === 0 ? null : (
              <div className="capture-block" role="group" aria-label="Setup">
                <span className="bn-label capture-block-word">Setup</span>
                <ul className="capture-block-list">
                  {blockers.filter((blocker) => blocker.text !== null || blocker.fix !== null).map((blocker) => (
                    <li key={blocker.key} className="capture-block-row" data-tone={blocker.tone}>
                      {/* One icon per row: the fix button carries it when there is no sentence. */}
                      {blocker.text === null ? null : (
                        <>
                          <Icon name={blocker.icon} size={14} />
                          <span id={`capture-block-${blocker.key}`} className="capture-block-say">{blocker.text}</span>
                        </>
                      )}
                      {blocker.fix === null ? null : (
                        <Button
                          size="lg"
                          block
                          icon={blocker.text === null ? blocker.fix.icon : undefined}
                          className="capture-block-fix"
                          onClick={blocker.fix.onPress}
                        >
                          {blocker.fix.label}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {replayed === null ? null : (
              <Notice tone="warn" className="capture-replayed">
                Already recorded at{' '}
                <span className="capture-inline-label">
                  <PositionLabel label={replayed} flow="run" />
                </span>
                . Move on.
              </Notice>
            )}
          </div>

          <div className="capture-section">
            <Button
              icon="divider"
              kbd={SECTION_KEY_LABEL}
              block
              onClick={() => void doSection()}
              disabled={box === null || sectionBusy || held}
              busy={sectionBusy}
            >
              Section
            </Button>
            {/* A photo that cannot be sent is already said once above, in Setup. */}
            {held && way === null ? <p className="capture-quiet">{blockerWord.unsaved}</p> : null}
            {/* ALWAYS DRAWN, two lines tall (D313): a note that lands after a box change must not
                push Review down. */}
            <div
              ref={sectionCellRef}
              className={askShown ? 'capture-section-cell is-asking' : 'capture-section-cell'}
              style={doneHeld === null ? undefined : { minBlockSize: doneHeld }}
            >
            <div className="capture-section-note" role="status" aria-live="polite">
              {keptFirst ? keptLine : null}
              {sectionNote === null ? null : (
                <p
                  className={
                    madeGone || (sectionNote.quiet && !sectionNote.done)
                      ? 'capture-quiet'
                      : sectionNote.done
                        ? 'capture-quiet capture-note-ok'
                        : 'capture-refused'
                  }
                >
                  {madeGone ? null : sectionNote.done ? <Icon name="check" size={13} /> : sectionNote.quiet ? null : <Icon name="alert" size={13} />}
                  {sectionNoteSaid(sectionNote)}
                  {made === null ? null : madeGone ? (
                    'The new section is gone.'
                  ) : madeNow === undefined ? (
                    'A section was started.'
                  ) : (
                    <>
                      {' '}
                      {/* TWO FACTS, NOT ONE JOINED STRING — the section number and the card it
                          starts at, with the separator drawn by CSS rather than typed (D218). A card
                          counts within its section (D260), so a section starts at its card 1. */}
                      <span className="capture-inline-label">
                        <span className="capture-list-part">Section {madeNow.section}</span>
                        <span className="capture-list-part">from card 1</span>
                      </span>
                    </>
                  )}
                  {closedNow === undefined || madeGone ? null : (
                    <>
                      {madeNow === undefined ? ' ' : '. '}
                      <span className="bn-plain">
                        Section {closedNow.section} has {count(closedNow.count, 'card')}.
                      </span>
                    </>
                  )}
                  {sectionNote.times === undefined ? null : ` Pressed ${sectionNote.times} times.`}
                  {sectionNote.removed === undefined ? null : (
                    <>
                      {' '}
                      <span className="capture-inline-label">
                        <span className="capture-list-part">Section {sectionNote.removed.section}</span>
                        <span className="capture-list-part" data-typed>{sectionNote.removed.box}</span>
                      </span>
                      .{' '}
                      {sectionNote.removed.back ? (
                        'Press Section there to put it back. '
                      ) : null}
                      Pull its divider.
                    </>
                  )}
                </p>
              )}
              {keptFirst ? null : keptLine}
            </div>
            {/* A save settles only a card picked back into its older section. The screen cannot tell any other saved
                card is one the step asks for, so the person ends it. Its row is under the ask's answers too, so a
                second press there lands on no other control. */}
            {keptSaid === null ? null : (
              <div className="capture-section-answers" style={{ gridArea: '2 / 1' }}>
                <Button
                  size="sm"
                  icon="check"
                  onClick={() => {
                    setDoneHeld(sectionCellRef.current?.getBoundingClientRect().height ?? null)
                    if (box !== null) setKept(box, () => null)
                  }}
                >
                  Done
                </Button>
              </div>
            )}
            {/* THE ASK, in the note line's own cell (D313): both layers keep their size, so the ask
                coming or going moves nothing. Its sentence has a live region of its own with no
                buttons in it, and the sentence is put in only while the ask shows. */}
            <div className="capture-section-ask">
              <p className="capture-section-say" role="status" aria-live="polite">
                {askShown && pickedSection !== null ? (
                  <>
                    <strong>Start a new section?</strong> Section {pickedSection.section} has {askCards} cards.
                  </>
                ) : null}
              </p>
              <div className="capture-section-answers">
                <Button size="sm" variant="tint" icon="divider" kbd={SECTION_KEY_LABEL} onClick={() => void doSection()} disabled={sectionBusy}>
                  New Section
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    if (box !== null && pickedSection !== null) setAskSnooze({ box, section: pickedSection.section, count: askCards })
                    // The line stays empty: the old receipt does not come back (notes item 5).
                    setSectionNote(null)
                  }}
                >
                  Not Now
                </Button>
              </div>
            </div>
            </div>
            {/* THE OWNER'S HAND WAS ON A MIDDLE SECTION (Q1) — every later section moved up
                one ordinal, and no card number in any of them changed. Told once, here, since
                every stored label those sections' own shots carry is stale the instant this
                answer lands (`refreshShotLabels` is what fixes the strip itself). */}
            {renumberedNow === null ? null : (
              <p className="capture-quiet">
                {renumberedNow.from === renumberedNow.to ? (
                  <>
                    Section {renumberedNow.from} is now {renumberedNow.from + 1}.
                  </>
                ) : (
                  <>
                    Sections {renumberedNow.from} to {renumberedNow.to} are now{' '}
                    {renumberedNow.from + 1} to {renumberedNow.to + 1}.
                  </>
                )}
              </p>
            )}
          </div>

          {/* The way onward: once the box holds cards, the run hands it to the pipeline. Runs
              reads `?box=` and opens the Identify sheet on this box (UX-030). */}
          {box !== null && !boxIsEmpty ? (
            <div className="capture-onward">
              <Button
                icon="zap"
                iconRight="arrowRight"
                block
                onClick={() => (window.location.hash = '#/review')}
              >
                Review
              </Button>
            </div>
          ) : null}
        </section>

        {/* ============ RECENT: what undo can reach, as a filmstrip ============ */}
        <footer className="capture-undo capture-film" aria-label="Recent captures" ref={recentRef}>
          <div className="capture-film-head">
            <p className="capture-field-name bn-label">
              Recent
              <Slot as="span" className="capture-undo-depth" show={undoStack.length > 1}>
                {undoStack.length} recent
              </Slot>
            </p>
            {undoStack.length === 0 ? null : (
              <p
                className="capture-film-hint"
                title="Newest first. A thumbnail undoes it and everything after."
              >
                <Kbd>{UNDO_KEY_LABEL}</Kbd> undoes the newest
              </p>
            )}
          </div>
          {/* THE LIMIT NOTE'S ROOM IS KEPT (D313): one line, always reserved, so the rail never moves. */}
          <Slot className="capture-film-paused" show={dealing && undoStack.length > DEALING_RAIL_TILES}>
            <p className="capture-quiet">Showing the newest {DEALING_RAIL_TILES} while the dispenser deals.</p>
          </Slot>

          {readFailed !== null ? (
            <div className="capture-quiet capture-film-empty">
              <p className="capture-refused">
                <Icon name="alert" size={13} />
                {readFailed}
              </p>
              <Button
                size="sm"
                icon="refresh"
                onClick={() => {
                  if (placesUnread) void refreshShotLabels()
                  // The sitting read adds cards to the strip, so it is asked only where it is what failed.
                  if (sittingFailed || headFailed !== null) {
                    setSittingAsk((n) => n + 1)
                    setHeadAsk((n) => n + 1)
                  }
                }}
              >
                Ask again
              </Button>
            </div>
          ) : undoStack.length === 0 ? (
            <p className="capture-quiet capture-film-empty">
              Your latest captures show up here, ready to undo.
            </p>
          ) : null}
          {undoStack.length === 0 ? null : railList}

          {/* THE NOTE'S ROOM IS KEPT (D313): an undo's answer lands in a slot that is already one
              line high, so the strip and what sits under it do not move. */}
          <Slot className="capture-undo-note" show={undoNote !== null}>
            {undoNote === null ? null : (
            <p
              ref={undoNoteRef}
              className={undoNote.done ? 'capture-quiet capture-note-ok' : 'capture-refused'}
              style={undoNote.held === undefined ? undefined : { minBlockSize: undoNote.held }}
            >
              {undoNote.done ? <Icon name="undo" size={13} /> : <Icon name="alert" size={13} />}
              {undoNote.did !== undoNote.want ? (
                <span className="capture-undo-partial">
                  Undid {undoNote.did} of {undoNote.want}.{' '}
                </span>
              ) : null}
              {undoNote.text}
              {undoNote.done && undoNote.did > 1 ? ` ${undoNote.did} captures, back to` : null}
              {undoNote.position === null ? null : (
                <>
                  {' '}
                  <span className="capture-inline-label">
                    <PositionLabel label={undoNote.position} flow="run" />
                  </span>
                </>
              )}
            </p>
            )}
          </Slot>
          {/* Undo Move stands first: where a refusal offers both, it is the press to make first. */}
          {/* Once pressed and answered, its place stays empty, so Open on Inventory does not come under the pointer. */}
          {undoNote === null || (undoNote.moveInTheWay == null && (undoNote.held === undefined || undoNote.builtOn == null)) ? null : (
            /* words="word-only-control" (rule 5): the refusal above names this press by its words. */
            <Button
              variant="ghost"
              size="sm"
              icon="undo"
              className="capture-undo-move"
              data-none={undoNote.moveInTheWay == null ? '' : undefined}
              busy={busy}
              disabled={busy || undoNote.moveInTheWay == null}
              onClick={() => {
                const aim = undoNote.moveInTheWay
                if (aim != null) void undoTheMove(aim, undoNote.builtOn)
              }}
              words="word-only-control"
            >
              Undo Move
            </Button>
          )}
          {/* UN-2's fix-after (undo.md 11.1's table row for Capture): once the sitting is
              built on, the strip cannot reach the card any more, so the way back is the
              other route that already reaches it. words="word-only-control" (rule 5): this
              is a link to another screen, not a mutating action here. */}
          {undoNote?.builtOn == null ? null : (
            <Button
              variant="ghost"
              size="sm"
              icon="box"
              iconRight="arrowRight"
              onClick={() => {
                const { box: at, cid } = undoNote.builtOn!
                window.location.hash = `#/inventory?box=${at}${cid === '' ? '' : `&card=${encodeURIComponent(cid)}`}`
              }}
              words="word-only-control"
            >
              Open on Inventory
            </Button>
          )}
        </footer>

        {removeConfirm === null ? null : (
          <Overlay
            kind="dialog"
            label="Remove just this card"
            onClose={() => (removeBusy ? undefined : setRemoveConfirm(null))}
          >
            <div className="inv-dialog-head">
              <span className="bn-eyebrow">{positionText(removeConfirm)}</span>
              <h2 className="inv-dialog-title">Remove just this card?</h2>
            </div>
            <div className="inv-dialog-body">
              {/* UN-3 (Q2, "keep the confirm here only"): the words are the reason the
                  confirm is kept at all — the removal below is permanent, and it deletes
                  the photograph along with the record. */}
              <p>
                This permanently deletes the record and its photograph, and{' '}
                <strong>every card behind it in its section moves down one place</strong>. Other
                sections keep their card numbers, and the sitting still holds everything after it.
              </p>
              <p className="bn-muted">
                Refused if a later card of this box was sold, retired or moved.
              </p>
            </div>
            <div className="inv-dialog-foot">
              <Button variant="ghost" onClick={() => setRemoveConfirm(null)} data-autofocus="">
                Cancel
              </Button>
              <Button
                variant="danger-solid"
                icon="trash"
                busy={removeBusy}
                onClick={() => void doRemoveOne(removeConfirm)}
              >
                Remove this card
              </Button>
            </div>
          </Overlay>
        )}

        {/* ============ THE STACK: claims set once per stack ============ */}
        <section className="capture-card capture-card-stack" aria-label="Stack claims">
          <p className="bn-label capture-card-label">Stack</p>

          {/* GAME MOVED HERE FROM THE RIG PANEL (owner's feedback, 2026-09-26): "at least game
              belongs in the stack section" — it is a per-card claim like the set hint (D21),
              never rig hardware like the camera or its rotation. The `G` key and its row in
              `SHORTCUTS` (App.tsx) are unchanged; only where the field itself is drawn moved. */}
          {openField === 'game' ? (
            <OpenField k="G" label="Game" icon="layers" meta="Pick one" onClose={closeField}>
              <div className="capture-opts">
                {(registry?.games ?? []).map((entry, position) => (
                  <Opt
                    key={entry.key}
                    k={OPTION_KEYS[position]}
                    on={entry.key === game}
                    name={entry.display}
                    onPick={() => {
                      pickGame(entry.key)
                      closeField()
                    }}
                  />
                ))}
                {registry === null ? (
                  <p className="capture-quiet">The server has not sent the game list yet.</p>
                ) : null}
              </div>
              {registryNote === null ? null : (
                <>
                  <p className="capture-refused">{registryNote.text}</p>
                  <Button size="sm" icon="refresh" onClick={() => void loadGames()}>
                    Ask again
                  </Button>
                </>
              )}
              {gameEntry === null ? null : gameEntry.unverified ? (
                <p className="capture-opennote">
                  No TCGplayer export exists for {gameEntry.display} — it cannot be identified,
                  priced, or listed. Captures are held until one is added.
                </p>
              ) : !gameEntry.catalogued ? (
                <p className="capture-opennote">
                  {gameEntry.display} is captured and located, but never identified, priced, or
                  listed.
                </p>
              ) : gameEntry.prompt === PROMPT_UNWRITTEN ? (
                <p className="capture-opennote">
                  {gameEntry.display} has no identification prompt yet — cards are captured and
                  positioned now, identified later.
                </p>
              ) : null}
            </OpenField>
          ) : (
            <Row
              k="G"
              label="Game"
              icon="layers"
              right={
                gameEntry === null ? (
                  <span className="capture-val is-default">{gameSentence}</span>
                ) : (
                  <span className="capture-val">{gameEntry.display}</span>
                )
              }
              onToggle={() => toggleField('game')}
            />
          )}

          {openField === 'set' ? (
            <OpenField
              k="H"
              label="Set Hint"
              icon="tag"
              /* THE FIELD'S OWN MODALITY, AND IT IS NOT ALWAYS "OPTIONAL". On a game whose
                 export cannot be fetched without one, this field is required in every sense
                 but the shutter's, and the head is where that belongs — the meta beside the
                 cursor reports what is TYPED, not what is asked for. */
              // TXT-33 (density): "Needed for this game" repeated "Needed", the same field's
              // own closed-row value a few pixels away.
              meta={needsHint ? 'Needed' : 'Optional'}
              onClose={closeField}
              /* The set list arrives after the field opens, and its note with it. */
              settled={hintVocabulary ?? (game !== null && setsFailed[game] === true)}
            >
              <form
                className="capture-entry"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (hintVerdict.state === 'matched' && !hintVerdict.exact) {
                    setSetHint(hintVerdict.set)
                  }
                  closeField()
                  blurActive()
                }}
              >
                <div className="capture-entrybox bn-input-wrap">
                  <Icon name="tag" size={14} />
                  <input name="set-hint"
                    ref={hintRef}
                    className="capture-filter bn-input"
                    type="text"
                    placeholder="sv09"
                    aria-label="Set Hint"
                    list="capture-set-names"
                    value={setHint}
                    onChange={(event) => setSetHint(event.target.value)}
                  />
                  <datalist id="capture-set-names">
                    {hintSuggestions.map((name: string) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                  <span
                    className={
                      hintAlert ? 'capture-entrymeta capture-entrymeta-alert' : 'capture-entrymeta'
                    }
                  >
                    {hintMetaText(hintVerdict, needsHint)}
                  </span>
                </div>
              </form>
              {hintVocabulary === undefined ? (
                game === null || setsFailed[game] !== true ? null : (
                  <div className="capture-servernote">
                    <p className="capture-refused">{hintReason('unreachable')}. The hint is stored exactly as typed.</p>
                    <Button size="sm" icon="refresh" onClick={() => loadSets(game)}>
                      Ask again
                    </Button>
                  </div>
                )
              ) : hintVocabulary.reason ? (
                <div className="capture-servernote">
                  <p className="capture-opennote">
                    {hintReason(hintVocabulary.reason, hintVocabulary.message)}. The hint is
                    stored exactly as typed.
                  </p>
                  {needsSignIn(hintVocabulary.reason) ? (
                    <>
                      <SignInPress signIn={hintSignIn} />
                      {hintSignIn.phase.kind === 'idle' ? null : <SignInNotice signIn={hintSignIn} compact={false} />}
                    </>
                  ) : (
                    <Button size="sm" icon="refresh" onClick={() => game !== null && loadSets(game, true)}>
                      Ask again
                    </Button>
                  )}
                </div>
              ) : (
                <p className={hintAlert ? 'capture-opennote capture-note-alert' : 'capture-opennote'}>
                  {hintNoteText(hintVerdict, gameEntry?.display ?? 'this game', needsHint)}
                </p>
              )}
            </OpenField>
          ) : (
            <Row
              k="H"
              label="Set Hint"
              icon="tag"
              right={
                setHint.trim() === '' ? (
                  /* THE RESTING ROW CARRIES IT TOO, because this is the state the screen sits
                     in for every card of a sitting nobody pressed H on: the field is shut and
                     `None` on its own reads as a choice that was made. On a game the export
                     cannot be fetched without one (D170), `None` beside a sub-line reading
                     "needed for this game" reads at a glance as "none needed" — the opposite
                     of what it means. The value says the requirement directly instead: no
                     `None`, no sub-line, just `Needed`. */
                  <span className={needsHint ? 'capture-val capture-val-alert' : 'capture-val is-default'}>
                    {needsHint ? 'Needed' : 'None'}
                  </span>
                ) : (
                  /* The sub-line is a SIBLING of the value, both direct children of
                     `.capture-right`, never nested inside `.capture-val` — that span is the
                     overflow-hidden ellipsis container, and a sub-line inside it clips the
                     instant the row is narrower than value + sub. `.capture-val-name` is the
                     only element that clips; `.capture-sub` sits beside it with `flex: none`
                     and never does. */
                  <>
                    <span className={hintAlert ? 'capture-val capture-val-alert' : 'capture-val'}>
                      <span className="bn-mono capture-val-name">{setHint.trim()}</span>
                    </span>
                    {hintAlert ? <em className="capture-sub">names no set</em> : null}
                  </>
                )
              }
              onToggle={() => toggleField('set')}
            />
          )}

          {gameEntry !== null && gameEntry.rarities.length > 1 ? (
            openField === 'rarity' ? (
              <OpenField
                k="R"
                label="Rarity"
                icon="sparkles"
                meta={`${rarityClaim.length} of ${gameEntry.rarities.length} claimed`}
                onClose={closeField}
              >
                <div className="capture-opts">
                  {visibleRarities.map((name, position) => {
                    const [stem, sfx] = rarityNameParts(name)
                    return (
                      <Opt
                        key={name}
                        k={OPTION_KEYS[position]}
                        on={rarityClaim.includes(name)}
                        name={stem}
                        sfx={sfx}
                        onPick={() => toggleRarity(name)}
                      />
                    )
                  })}
                </div>
              </OpenField>
            ) : (
              <Row
                k="R"
                label="Rarity"
                icon="sparkles"
                right={
                  rarityIsBlank ? (
                    <span className="capture-val is-default">{NO_CLAIM_LABEL}</span>
                  ) : (
                    <span className="capture-val">
                      {/* OWNER, 2026-09-28: the closed row shows the segment bars alone. The
                          names stay in the row's accessible name (screen-reader text); the OPEN
                          picker still lists every rarity by name. */}
                      <span className="bn-sr">
                        {rarityParts === null
                          ? rarityCountText
                          : rarityParts.map((name) => (
                              <span key={name} className="capture-list-part">
                                {name}
                              </span>
                            ))}
                      </span>
                      <span
                        className="capture-bits"
                        role="img"
                        aria-label={`${rarityClaim.length} of ${gameEntry.rarities.length} claimed`}
                      >
                        {gameEntry.rarities.map((name) => (
                          <span
                            key={name}
                            className={rarityClaim.includes(name) ? 'capture-bit on' : 'capture-bit'}
                          />
                        ))}
                      </span>
                    </span>
                  )
                }
                onToggle={() => toggleField('rarity')}
              />
            )
          ) : null}

          {gameEntry !== null && gameEntry.finishes.length > 1 ? (
            openField === 'finish' ? (
              <OpenField
                k="F"
                label="Finish"
                icon="sun"
                meta={`${finish.length} of ${gameEntry.finishes.length} claimed`}
                onClose={closeField}
              >
                <Track
                  label="Finish"
                  cells={gameEntry.finishes.map((member) => ({
                    text: finishLabel(member),
                    on: finish.includes(member),
                    disabled: offeredFinishes !== null && !offeredFinishes.has(member),
                    onPick: () => toggleFinish(member),
                  }))}
                />
                {offeredFinishes === null ||
                gameEntry.finishes.every((member) => offeredFinishes.has(member)) ? null : (
                  <p className="capture-opennote">
                    {gameEntry.finishes
                      .filter((member) => !offeredFinishes.has(member))
                      .map((member) => (
                        <span key={member} className="capture-list-part">
                          {finishLabel(member)}
                        </span>
                      ))}{' '}
                    — not stocked under the claimed rarities
                  </p>
                )}
              </OpenField>
            ) : (
              <Row
                k="F"
                label="Finish"
                icon="sun"
                right={
                  finish.length === 0 ? (
                    <span className="capture-val is-default">{NO_CLAIM_LABEL}</span>
                  ) : (
                    <span className="capture-val">
                      {finish.map((f) => (
                        <span key={f} className="capture-list-part">
                          {finishLabel(f)}
                        </span>
                      ))}
                    </span>
                  )
                }
                onToggle={() => toggleField('finish')}
              />
            )
          ) : null}

          {registry !== null && game === registry.product_game ? (
            openField === 'product' ? (
              <OpenField
                k="P"
                label="Product"
                icon="package"
                meta="Pick one"
                onClose={closeField}
              >
                <div className="capture-opts">
                  {registry.products.map((entry, nth) => (
                    <Opt
                      key={entry.key}
                      k={OPTION_KEYS[nth]}
                      on={product === entry.key}
                      onPick={() => {
                        setProduct((current) => (current === entry.key ? null : entry.key))
                        closeField()
                      }}
                      name={entry.display}
                      trail={entry.premium ? 'Premium' : undefined}
                      trailWord
                    />
                  ))}
                  <Opt
                    k={OPTION_KEYS[registry.products.length]}
                    on={product === null}
                    name={NO_CLAIM_LABEL}
                    onPick={() => {
                      setProduct(null)
                      closeField()
                    }}
                  />
                </div>
                <p className="capture-opennote">
                  The sealed product this stack came from. With None, a code is counted on the Codes
                  screen but cannot be listed for sale.
                </p>
              </OpenField>
            ) : (
              <Row
                k="P"
                label="Product"
                icon="package"
                right={
                  product === null ? (
                    <span className="capture-val is-default">{NO_CLAIM_LABEL}</span>
                  ) : (
                    <span className="capture-val">
                      {registry.products.find((e) => e.key === product)?.display ?? product}
                    </span>
                  )
                }
                onToggle={() => toggleField('product')}
              />
            )
          ) : null}

          {statusNote === null ? null : (
            <div className="capture-servernote">
              <p className="capture-refused">{statusNote.text}</p>
              <Button size="sm" icon="refresh" onClick={() => void loadStatus()}>
                Ask again
              </Button>
            </div>
          )}
        </section>

        {/* ============ THE RIG: set once when the rig is set up, then read ============ */}
        <section className="capture-card capture-card-rig" aria-label="Rig">
          {/* THE RIG'S OWN DISCLOSURE (see the state's own comment above). A field being
              edited always wins over the fold, so a keyboard shortcut fired while the panel
              reads closed still opens its picker rather than opening it into a hidden
              section. */}
          {(() => {
            const rigVisible = rigOpen || (openField !== null && RIG_FIELDS.has(openField))
            return (
              <button
                type="button"
                className="capture-rig-summary"
                aria-expanded={rigVisible}
                onClick={() => {
                  rigTouched.current = true
                  setRigOpen((was) => !was)
                }}
              >
                <span className="bn-label capture-card-label">Rig</span>
                {rigVisible ? null : (
                  <span className="capture-rig-summary-val">
                    <span className="capture-list-part">{camera.rotation}°</span>
                    <span className="capture-list-part">
                      {triggerMode === 'manual' ? 'Manual' : 'Motion'}
                    </span>
                  </span>
                )}
                <Icon
                  name={rigVisible ? 'chevronUp' : 'chevronDown'}
                  size={14}
                  className="capture-chev"
                />
              </button>
            )
          })()}

          {!(rigOpen || (openField !== null && RIG_FIELDS.has(openField))) ? null : (
            <>

          {openField === 'camera' ? (
            <OpenField
              k="V"
              label="Camera"
              icon="camera"
              meta={
                signal !== null ? (
                  <span className={underTarget ? 'capture-meta-alert' : undefined}>
                    {signal.width} × {signal.height}
                    {underTarget ? ', too low' : null}
                  </span>
                ) : !camera.started ? (
                  'Closed'
                ) : (
                  `${camera.devices.length} found`
                )
              }
              onClose={closeField}
            >
              {!camera.started ? (
                <>
                  {/* F5 verbiage cut, corrected: this button sits inside the "Camera" field it
                      opens (the row above already reads "Camera Closed"), so "Camera" here
                      collided with that row's own accessible name — same problem the reason
                      for row 65 argued away by icon alone, wrong for THIS one nested spot.
                      "Connect" names the action without repeating the field's own label. */}
                  <Button variant="primary" size="sm" icon="camera" onClick={camera.retry}>
                    Connect
                  </Button>
                </>
              ) : (
                <>
                  <div className="capture-opts">
                    {camera.devices.map((device, position) => (
                      <Opt
                        key={device.deviceId}
                        k={OPTION_KEYS[position]}
                        on={device.deviceId === camera.deviceId}
                        name={device.label === '' ? `Camera ${position + 1}` : device.label}
                        onPick={() => camera.selectDevice(device.deviceId)}
                      />
                    ))}
                    {camera.devices.length === 0 ? (
                      <p className="capture-quiet">No cameras found.</p>
                    ) : null}
                  </div>
                  {camera.missing ? (
                    <p className="capture-refused">
                      The remembered camera is not connected. Check the Cam Link, or pick one
                      above.
                    </p>
                  ) : null}
                  {camera.error === null ? null : <p className="capture-refused">{camera.error}</p>}
                  {underTarget ? (
                    <p className="capture-refused">
                      This stream is below {PIPELINE_LONG_EDGE}px. Check clean-HDMI output mode,
                      and that nothing else is holding the capture card.
                    </p>
                  ) : null}
                  {camera.missing || camera.error !== null || underTarget ? (
                    <Button size="sm" icon="refresh" onClick={camera.retry}>
                      Reopen the camera
                    </Button>
                  ) : null}
                </>
              )}
            </OpenField>
          ) : (
            <Row
              k="V"
              label="Camera"
              icon="camera"
              right={
                !camera.started ? (
                  <span className="capture-val is-default">Closed</span>
                ) : cameraFault ? (
                  <span className="capture-val capture-val-alert">
                    <Icon name="alert" size={12} />
                    Fault
                  </span>
                ) : camera.deviceId === null ? (
                  <span className="capture-val capture-val-alert">
                    <Icon name="camera" size={12} />
                    Pick one
                  </span>
                ) : !camera.ready ? (
                  <span className="capture-val is-default">Connecting…</span>
                ) : (
                  /* Sub-line is a sibling of the value inside `.capture-right`, not nested
                     inside `.capture-val` — see the same note on the Set hint row above. */
                  <>
                    <span className="capture-val">
                      <span className="capture-val-name">{cameraLabel ?? 'Camera'}</span>
                    </span>
                    {signal === null ? null : (
                      <em className={underTarget ? 'capture-sub capture-sub-alert' : 'capture-sub'}>
                        {signal.width}×{signal.height}
                        {underTarget ? ', too low' : null}
                      </em>
                    )}
                  </>
                )
              }
              onToggle={() => toggleField('camera')}
            />
          )}

          {openField === 'rotation' ? (
            <OpenField k="O" label="Rotation" icon="rotate" meta="Pick one" onClose={closeField}>
              <Track
                label="Rotation"
                cells={ROTATIONS.map((value) => ({
                  text: `${value}°`,
                  on: camera.rotation === value,
                  onPick: () => {
                    camera.setRotation(value)
                    closeField()
                  },
                }))}
              />
            </OpenField>
          ) : (
            <Row
              k="O"
              label="Rotation"
              icon="rotate"
              right={<span className="capture-val bn-tnum">{camera.rotation}°</span>}
              onToggle={() => toggleField('rotation')}
            />
          )}

          {openField === 'trigger' ? (
            <OpenField
              k="T"
              label="Trigger"
              icon={triggerIcon(triggerMode)}
              meta={
                <>
                  <span className="capture-list-part">
                    {triggerMode === 'motion' ? 'Motion' : 'Manual'}
                  </span>
                  <span className="capture-list-part">
                    {triggerMode === 'motion' ? 'the machine fires it' : `${CAPTURE_KEY_LABEL} fires it`}
                  </span>
                  {/* THE MACHINE STRING IS AN ATTRIBUTE, NEVER TEXT (D196): `motion-live.spec.ts`,
                      `capture-undo.spec.ts` and `capture-claims.spec.ts` tell manual from motion
                      apart by `data-trigger`, and nothing a person or a screen reader gets reads
                      "manual:c". The human label is "Manual"/"Motion" above. */}
                  <span className="capture-trigger" data-trigger={captureTrigger.name} hidden />
                </>
              }
              onClose={closeField}
            >
              <Track
                label="Trigger"
                cells={[
                  {
                    text: 'manual',
                    on: triggerMode === 'manual',
                    onPick: () => {
                      switchTrigger('manual')
                      closeField()
                    },
                  },
                  {
                    text: 'motion',
                    on: triggerMode === 'motion',
                    onPick: () => {
                      switchTrigger('motion')
                      closeField()
                    },
                  },
                ]}
              />
              <p className="capture-opennote">
                {triggerMode === 'motion'
                  ? 'Fires when a card settles at the lens — or, if it never quite does, on the best frame it gets. Arming does not survive a reload.'
                  : 'Motion fires by itself when a card settles.'}
              </p>
            </OpenField>
          ) : (
            <Row
              k="T"
              label="Trigger"
              icon={triggerIcon(triggerMode)}
              right={
                <span className={triggerMode === 'manual' ? 'capture-val' : 'capture-val is-armed'}>
                  {triggerMode === 'manual' ? 'Manual' : 'Motion'}
                  {/* Same as the open field's own marker above: an attribute, never text. */}
                  <span className="capture-trigger" data-trigger={captureTrigger.name} hidden />
                </span>
              }
              onToggle={() => toggleField('trigger')}
            />
          )}
          <SwitchRow
            label="Background Match"
            icon="image"
            on={sweepOn}
            busy={sweepBusy}
            down={sweepDown}
            title="Matches captured cards to their stock photos in the gaps between captures, and files the cards it matches. Free."
            onToggle={flipSweep}
          />
            </>
          )}

          {/* THE CLEAR, AT THE FOOT OF THE LAST PANEL IN THE RAIL (D142).
              It reaches all three panels — the box in Run, the five claims in Stack (Game
              among them since the owner's 2026-09-26 move), the camera, rotation and trigger
              here — so there is no panel it BELONGS to, and the foot of the column is where a
              control that ends a sitting reads as ending one. The head was the alternative and
              was refused: the kit's own head actions row is the odometer alone on a phone
              (Page wraps it full-width under the title), and a reset button would be crowding
              the one row that is already tight there.

              QUIET, NOT DANGER. It destroys nothing — `docs/DESIGN.md` reserves red for acts
              that do — and the sentence under it names the store explicitly, because this is
              the screen where cards are made and "clear" is a word that could be misread. */}
          <div className="capture-clear">
            <Button
              variant="quiet"
              size="sm"
              block
              icon="eraser"
              words="not-in-vocabulary"
              onClick={() => setClearOpen(true)}
              disabled={!setupChosen}
            >
              Clear Setup
            </Button>
            <ConfirmSheet
              open={clearOpen}
              tone="primary"
              title="Clear the setup?"
              confirmLabel="Clear"
              /* Enter confirms the clear; Escape is the sheet's own. */
              enterConfirms
              onClose={() => setClearOpen(false)}
              onConfirm={() => {
                setClearOpen(false)
                clearSetup()
              }}
            >
              <p>Resets the box, game, and claims. The camera, rotation, and store are untouched.</p>
            </ConfirmSheet>
          </div>
        </section>

      </div>
    </Page>
  )
}

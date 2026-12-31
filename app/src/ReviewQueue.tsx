import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { PositionLabel } from './PositionLabel'
import type {
  AnswerResult,
  CandidateRow,
  CatalogLookup,
  ClarifyFact,
  Place,
  PlaceNeighbor,
  QueueEntryWire,
  QueueName,
  QueueRead,
  QueueSnapshot,
  RetireReason,
  RetireResult,
  StandDownReason,
  StandDownResult,
  CardAim,
  MovedRun,
  RefreshAnswer,
} from './types'
import type { Failure } from './server'
import {
  ServerError,
  answerReview,
  answerReviewGroup,
  describeFailure,
  failureGotNoAnswer,
  getQueues,
  getRuns,
  getRecentStatus,
  getStatus,
  startRun,
  waitingCards,
  isDeparted,
  neighborWords,
  placeParts,
  photoUrl,
  type PhotoWidth,
  refreshQueues,
  retireCard,
  reviewCatalog,
  standDown,
  undoAnswer,
  undoRetire,
  undoStandDown,
  failureTone,
  refusalToast,
  cardAim,
  gotNoAnswer,
  unconfirmedWrite,
  unconfirmedLine,
  PRICES_LOST_CODE,
  PRICES_LOST_RETRY_LINE,
} from './server'
import {
  Button,
  CardLine,
  CheckTable,
  type CheckLine,
  EmptyFrame,
  EmptyState,
  FactFilter,
  FilterBar,
  FilterCount,
  type FilterFacet,
  Icon,
  IconButton,
  Kbd,
  Modal,
  Money,
  Notice,
  Page,
  Pill,
  QueuedNote,
  ReloadButton,
  Retry,
  Sheet,
  Skeleton,
  Slot,
  UNDO_KEY_LABEL,
  useOverlayLayer,
  useReturnFocus,
  useUndoHotkey,
  useScreenKeys,
  PHONE_WIDTH,
} from './kit'
import { dismissToast, toast, toastStands } from './kit/toast'
import { OfferedTakeOff, offerTakeOff, TakeOffSaid, takeOffsOf, useTakeOffAnswered } from './TakeOffLine'
import { isQueued, queueWrite, sayQueued, writeOut, writesInLine, type LineJob } from './writeLine'
import { saveHolder, type Save, type SaveEvent, type Unsaved } from './reviewSaves'
import { LogWell } from './RunsLog'
import { useRereadOnWrite } from './afterWrite'
import { usePoll } from './usePoll'
import { RunsContent, boxInHash, perCardRate, runInHash, stateInHash } from './Runs'
import { openingSelection, sendOfKeys } from './RunsComposer'
import { carriedScope, type CarriedScope } from './runHandoff'
import { usePhotoWidth } from './cardCrop'
import { useRead } from './useRead'
import { money, moneyGrouped } from './money'
import { FACT_FIELDS, factable, factOffers, factText, isRuledOut, liveRows } from './clarify'
import { count as nounCount } from './kit/dataRules'
import { sinceText } from './dates'
import { runTitle } from './RunsStage'
import { SearchField } from './SearchField'
import { ReviewBand } from './ReviewBand'
import './ReviewQueue.css'
import { isRetiredReason, reasonLabel } from './reasons'
import { collectorNumber as sharedCollectorNumber, displayName } from './cardNumber'
import { ABSENT_SENTENCE, AbsentPhotoNote, isMovedCid, noPhotoSentence } from './CardHero'

/* THE REVIEW QUEUE — the judgement screen. One card at a time: the photograph on a dark
 * stage, the question it poses, the evidence, and one row per answer with a keycap on it.
 * A press advances at once and its write goes out behind it, one at a time (`reviewSaves.ts`);
 * the newest answer stands beside the rows with its undo, and older ones in the session list.
 *
 *   GET  /queues                      both standing queues, in worked order
 *   POST /review/<box>/<index>/answer one candidate row, or {"undo": true} (D28)
 *   POST /review/group-answer         a homogeneous or clarified group answered in one write
 */

// ------------------------------------------------------------------------- the sentence

type Segment =
  | { kind: 'text'; text: string }
  /** A machine string: a collector number or a set hint. Mono (CLAUDE.md's three type
   *  roles). */
  | { kind: 'value'; text: string }
  /** A card's own name. Never mono (UX-270): a name is prose, not a machine string, and the
   *  three type roles reserve the mono face for SKUs, run names, reason codes, key caps and
   *  card numbers alone. */
  | { kind: 'name'; text: string }
  /** A claim is drawn as a word; the pipeline's own spelling rides in `raw` for the title. */
  | { kind: 'claim'; text: string; raw: string }

const say = (text: string): Segment => ({ kind: 'text', text })
const value = (text: string): Segment => ({ kind: 'value', text })
const cardName = (text: string): Segment => ({ kind: 'name', text })
const claim = (raw: string, word: string = humanize(raw)): Segment => ({ kind: 'claim', text: word, raw })

/** A trimmed field, or null. Every field of `read` is treated as absent-or-blank. */
function text(field: string | null | undefined): string | null {
  if (typeof field !== 'string') return null
  const trimmed = field.trim()
  return trimmed === '' ? null : trimmed
}

/** D3 rung 1's finish claim as its members, or null. A bare string reads as one member: a
 *  `review.json` written before the claim became a set is still a file this screen opens. */
function claimMembers(field: string | string[] | null | undefined): string[] | null {
  const members = (typeof field === 'string' ? [field] : Array.isArray(field) ? field : [])
    .filter((member): member is string => typeof member === 'string')
    .map((member) => member.trim())
    .filter((member) => member !== '')
  return members.length === 0 ? null : members
}

/* The raw pair, on purpose (D67): this screen judges the read that put the card in its box,
 * so it shows exactly what the model returned, set code and all. */
function collectorNumber(read: QueueRead): string | null {
  return sharedCollectorNumber({ number: read.number, printed_total: read.printed_total })
}

/* The rarities the CANDIDATE ROWS carry, deduplicated in the order they are drawn. Half of
 * what `rarity_claim_mismatch` means, and absent on every entry queued before 2026-09-11 —
 * which is an ordinary case, not a migration: a queue file outlives the run that wrote it,
 * and the sentence falls back to the wording it had. */
function candidateRarities(candidates: CandidateRow[]): string[] | null {
  const seen: string[] = []
  for (const row of candidates) {
    const rarity = text(row.rarity)
    if (rarity !== null && !seen.includes(rarity)) seen.push(rarity)
  }
  return seen.length === 0 ? null : seen
}

/* English for a short list, so a sentence can say "Rare or Epic" rather than printing an
 * array. A list of cards takes "and". A card name can hold a comma, so such a list is parted by semicolons. */
function orList(words: string[], last: 'or' | 'and' = 'or'): string {
  if (words.length <= 1) return words[0] ?? ''
  const head = words.slice(0, -1)
  const tail = words[words.length - 1]
  return words.some((word) => word.includes(',')) ? `${head.join('; ')}; ${last} ${tail}` : `${head.join(', ')} ${last} ${tail}`
}

function soleCondition(candidates: CandidateRow[]): string | null {
  const conditions = new Set(candidates.map((row) => row.condition))
  if (conditions.size !== 1) return null
  const [only] = [...conditions]
  return text(only)
}

function duplicatedCondition(candidates: CandidateRow[]): string | null {
  const seen = new Set<string>()
  for (const row of candidates) {
    if (seen.has(row.condition)) return text(row.condition)
    seen.add(row.condition)
  }
  return null
}

/* THE REASON THE SCREEN SHOWS. An entry written before the two second-look reasons existed
 * says `low_confidence` over a high read plus the free reader's pick, which is the readers
 * disagreeing. Said so rather than "Low confidence read" over a High chip. */
function shownReason(entry: QueueEntryWire): string {
  const pick = entry.read.matcher_pick
  if (entry.reason !== 'low_confidence' || text(entry.confidence) !== 'high' || !pick) return entry.reason
  /* An old entry whose pick names the very card the paid read named is unsure, not a disagreement
   * (a refresh frees it). */
  const key = (n: string | null | undefined) => (n ?? '').split('/')[0]!.trim().replace(/^0+(?=\d)/, '').toLowerCase()
  const same = key(pick.number) !== '' && key(pick.number) === key(entry.read.number) &&
    (text(pick.name) ?? '').toLowerCase() === (text(entry.read.name) ?? '').toLowerCase()
  return same ? 'second_look_unsure' : 'readers_disagree'
}

/* The listing a claim took off, after its colon. Rarity too: a search can offer the same one again. */
function listingNamed(off: NonNullable<QueueEntryWire['listing_off']>): Segment[] {
  return [
    say(': '),
    cardName(off.name),
    ...(off.number === '' ? [] : [say(' '), value(off.number)]),
    say(`, ${[off.set, off.rarity, off.condition].filter((part) => part !== '').join(', ')}. `),
  ]
}

/* One sentence per reason. A claim is drawn as a word; its pipeline spelling is kept on the
 * segment so the title still greps against the run report. */
function sentence(entry: QueueEntryWire): Segment[] {
  /* A code the product has stopped asking about, on a card queued before it stopped. Said
   * here rather than left to fall through to the default, which blames the pipeline for a
   * sentence this screen deleted on purpose. */
  if (isRetiredReason(entry.reason)) {
    return [
      say('This screen no longer asks this question — the answer was the same listing either way. The card was queued before it was dropped: the listings below are the ones that matched, and answering one lists it.'),
    ]
  }

  const number = collectorNumber(entry.read)
  const sortedMembers = claimMembers(entry.read.metadata_finish)
  const toggle = sortedMembers?.join(' or ') ?? null
  const toggleWord = sortedMembers?.map(humanize).join(' or ') ?? null
  const detected = text(entry.read.detected_finish)
  const hint = text(entry.read.set_hint)
  const name = text(entry.read.name)
  const claimed = claimMembers(entry.read.rarity_claim)
  const only = soleCondition(entry.candidates)

  switch (shownReason(entry)) {
    case 'no_catalog_row':
      return number === null
        ? [say('TCGplayer has no listing for this card.')]
        : [say('TCGplayer has no listing for '), value(number), say('.')]

    case 'number_unread_name_matched': {
      const head: Segment[] =
        number === null
          ? [say('No collector number could be read from this photograph. ')]
          : [say('The number read as '), value(number), say(', which is in no listing. ')]
      const matched: Segment[] =
        only === null
          ? [say(' matched one listing in this set by name.')]
          : [say(' matched one '), claim(only), say(' listing in this set by name.')]
      return name === null
        ? [...head, say('The name matched one listing in this set.')]
        : [...head, cardName(name), ...matched]
    }

    case 'metadata_not_stocked': {
      if (toggle === null || toggleWord === null) return [say('TCGplayer has no listing for the finish recorded on this stack.')]
      const head = [say('You sorted this stack as '), claim(toggle, toggleWord)]
      return only === null
        ? [...head, say(', and TCGplayer has no such listing for this number.')]
        : [...head, say(', and TCGplayer has only '), claim(only), say(' for this number.')]
    }

    case 'detected_finish_not_stocked': {
      const head = [say('The photograph reads as '), detected === null ? say('a finish this entry does not record') : claim(detected)]
      return only === null
        ? [...head, say(', and TCGplayer has no such listing for this number.')]
        : [...head, say(', and TCGplayer has only '), claim(only), say(' for this number.')]
    }

    case 'ambiguous_no_signal':
      return [say('No finish recorded, and the photograph didn\'t settle it — every listing below is possible.')]

    case 'duplicate_condition': {
      const duplicate = duplicatedCondition(entry.candidates)
      return duplicate === null
        ? [say('Two of TCGplayer\'s listings claim the same condition for this number — nothing can choose between them.')]
        : [say('Two of TCGplayer\'s listings claim '), claim(duplicate), say(' for this number — nothing can choose between them.')]
    }

    case 'low_confidence': {
      const head: Segment[] =
        name === null
          ? [say('The system read this photograph as a card it could not name')]
          : [say('The system read this photograph as '), cardName(name)]
      const middle: Segment[] = number === null ? [] : [say(' '), value(number)]
      const confidence = text(entry.confidence) ?? 'low'
      return [...head, ...middle, say(', with '), claim(confidence, confidence.replace(/[_-]+/g, ' ')), say(' confidence, which is not enough to list it on.')]
    }

    case 'readers_disagree': {
      const pick = entry.read.matcher_pick
      const pickName = pick ? text(pick.name) : null
      const pickNumber = pick ? text(pick.number) : null
      const key = (n: string | null | undefined) => (n ?? '').split('/')[0]!.trim().replace(/^0+(?=\d)/, '')
      const resolved = pickNumber !== null && entry.candidates.some((c) => key(c.number) === key(pickNumber))
      const paid: Segment[] = [
        say('The paid read says '),
        ...(name === null ? [say('a card it could not name')] : [cardName(name)]),
        ...(number === null ? [] : [say(' '), value(number)]),
      ]
      if (pickName === null && pickNumber === null) return [...paid, say(', and the free reader names no other card.')]
      const free: Segment[] = [
        say(', and the free reader says '),
        ...(pickName === null ? [] : [cardName(pickName)]),
        ...(pickNumber === null ? [] : [say(pickName === null ? '' : ' '), value(pickNumber)]),
      ]
      return [
        ...paid,
        ...free,
        say(resolved ? '. Pick the card that is right.' : '. The free reader\'s card is not in the catalog, so only the paid read is offered. Search to pick another.'),
      ]
    }

    case 'print_disagrees': {
      /* The printed card is the first one offered. Its set is named too: a reprint differs in nothing else.
       * The card about to be stored is the first one offered with another set or number. Where its number
       * is the printed one, only its set tells the two apart, so that set is named as well. */
      const printed = entry.candidates[0]
      const printedName = text(printed?.name)
      const printedNumber = text(printed?.number)
      const printedSet = text(printed?.set)
      const stored = entry.candidates.find((row) => row.set !== printed?.set || row.number !== printed?.number)
      const storedSet = stored?.number === printed?.number ? text(stored?.set) : null
      return [
        say('The card is printed as '),
        ...(printedName === null ? [say('another card')] : [cardName(displayName(printedName, printedNumber ?? ''))]),
        ...(printedNumber === null ? [] : [say(' '), value(printedNumber)]),
        ...(printedSet === null ? [] : [say(`, ${printedSet}`)]),
        say('. It was read as '),
        ...(name === null ? [say('a card with no name')] : [cardName(displayName(name, number ?? ''))]),
        ...(number === null ? [] : [say(' '), value(number)]),
        ...(storedSet === null ? [] : [say(`, ${storedSet}`)]),
        say('. Pick the card that is right.'),
      ]
    }

    case 'free_reader_disagrees': {
      /* The filed card is named too: its listing is one of the choices below, and pressing it confirms the filing. */
      const filedName = text(entry.filed?.name)
      const filedNumber = entry.filed == null ? null : sharedCollectorNumber({ number: entry.filed.number, printed_total: entry.filed.printed_total })
      return [
        say('The free reader sees '),
        ...(name === null ? [say('a card it could not name')] : [cardName(name)]),
        ...(number === null ? [] : [say(' '), value(number)]),
        say(' in this photograph, which is not the card it is filed as.'),
        ...(filedName === null
          ? []
          : [say(' It is filed as '), cardName(filedName), ...(filedNumber === null ? [] : [say(' '), value(filedNumber)]), say('.')]),
      ]
    }

    case 'second_look_unsure':
      return [say('The free reader could not settle this card, and the paid read is '), claim(text(entry.confidence) ?? 'low', humanize(text(entry.confidence) ?? 'low')), say(' confidence, so it is held for you.')]

    case 'no_position':
      return [say('This card has no box or index recorded — this screen can\'t say where it is.')]

    case 'claim_changed': {
      const off = entry.listing_off
      const head = say('A claim on this card changed, so its listing came off')
      if (off === undefined) return [head, say('. Pick the listing here.')]
      return [head, ...listingNamed(off), say('Pick the listing here.')]
    }

    case 'game_changed': {
      const off = entry.listing_off
      const head = say('The game on this card changed after it was read, so that answer is not used')
      if (off === undefined) return [head, say('. Search for its listing here.')]
      /* The game is this card's own question, so only another claim is said to have changed too. */
      const also = entry.claim_beside_game === true ? 'A claim on this card also changed. ' : ''
      return [head, say(' and its listing came off'), ...listingNamed(off), say(`${also}Search for its listing here.`)]
    }

    case 'identification_failed':
      return [say('Identification returned nothing at all for this photograph.')]

    case 'set_ambiguous': {
      const head: Segment[] = number === null ? [say('This collector number ')] : [value(number), say(' ')]
      const tail: Segment[] =
        hint === null
          ? [say('and no set hint was recorded to break the tie.')]
          : [say('and the set hint '), value(hint), say(' does not settle which one.')]
      return [...head, say('matches listings in more than one set, '), ...tail]
    }

    case 'card_not_detected':
      return [say('No card found in this photograph — no number corner to crop or read.')]

    case 'no_market_data':
      return [say('This listing carries no market price — a missing price is unknown, not low.')]

    /* D23's job (a): the only reason that can mean the rows themselves are the wrong card.
     *
     * IT NAMES BOTH WORDS SINCE 2026-09-11, AND IT NAMED NEITHER BEFORE. The one reason in
     * the vocabulary whose meaning is "A contradicts B" could not say what A or B were, so
     * 141 entries on the owner's screen said the claim matched no row and left them to work
     * out which word disagreed with which. The wire carries both now — `read.rarity_claim`
     * and each candidate's `rarity` — and when it does not, the old wording stands: an
     * entry queued before the fields existed is not an entry to guess about. */
    case 'rarity_claim_mismatch': {
      const rowWords = candidateRarities(entry.candidates)
      const head: Segment[] =
        claimed !== null && rowWords !== null
          ? [
              say('You claimed this stack holds '),
              claim(claimed.join(' or '), orList(claimed.map(humanize))),
              say(number === null ? ', and every listing below is ' : ', and every listing '),
              ...(number === null ? [] : [value(number), say(' found is ')]),
              claim(rowWords.join(' or '), orList(rowWords.map(humanize))),
              say('. '),
            ]
          : number === null
            ? [say('The rarities claimed at capture match none of the listings below. ')]
            : [say('The rarities claimed at capture match none of the listings '), value(number), say(' found. ')]
      return [
        ...head,
        say(
          entry.read.free_reader === true
            ? 'The free reader matched the picture to this listing. Check against the photograph before answering.'
            : 'A confident misread number can land on real listings for a different card. Check against the photograph before answering.',
        ),
      ]
    }

    /* The same cross-check run the other way, and the reason with the strongest claim on a
     * human's attention: the number found rows and the NAME read off the same photograph
     * matches none of them. `pipeline/routing.py:NAME_DISPUTED`. */
    case 'name_disputed': {
      /* THE NUMBER'S ROW IS FOUND BY PROVENANCE, NOT BY POSITION. It was `candidates[0]`
       * until 2026-09-12, when the name's own match moved to the head of the list — reading
       * the first row now would say *"reads as Deathgrip, but 162/221 is Deathgrip"*. An
       * entry written before `found_by` existed answers null here and takes the shorter
       * wording rather than naming a row on a guess. */
      const rowName = text(numberMatch(entry.candidates)?.name ?? entry.candidates[0]?.name)
      /* F5 verbiage cut, the owner's ruling on the one held row of the review: the two
       * names are data and stay; the words that used to carry them ("This photograph reads
       * as ... but the listing it matched is ...") are cut to "Mismatch: <read> / <listing>".
       * A card whose name matched no row at all still gets the read name alone, since there
       * is no second value to put after the slash. */
      return name === null
        ? [say('The name on this photograph could not be checked against the listing below. ')]
        : rowName === null
          ? [say('Mismatch: '), cardName(name)]
          : [say('Mismatch: '), cardName(name), say(' / '), value(rowName)]
    }

    default:
      return [say('No sentence written for this reason. The code below is what it said.')]
  }
}

/* The question each reason poses, as a headline. A NEW map rather than an edit to
 * `reasons.ts`: those labels are read by `#/inventory` too, and they name what happened;
 * these name what is being asked.
 *
 * A reason with no entry here is not asked about — a retired code draws the headline below
 * instead, and an unknown one draws its label. */
const QUESTIONS: Readonly<Record<string, string>> = {
  no_catalog_row: 'Which listing is this card?',
  metadata_not_stocked: 'Which finish is stocked?',
  rarity_claim_mismatch: 'Mismatch?',
  detected_finish_not_stocked: 'Which finish is this?',
  ambiguous_no_signal: 'Which finish is this?',
  duplicate_condition: 'Which of the two listings?',
  low_confidence: 'Is this the card?',
  no_position: 'Where is this card?',
  identification_failed: 'What is this card?',
  set_ambiguous: 'Which set is it from?',
  card_not_detected: 'What is in this photograph?',
  number_unread_name_matched: 'Is this the listing it matched?',
  name_disputed: 'Mismatch?',
  no_market_data: 'Is this the card?',
  /* `pipeline/routing.py:LISTING_DISPUTED` (identity-follows-sku.md §7.3, lane 2): a held
   * card from `cards identity --write` — the read disputes the SKU it is bound to, and
   * nobody has looked. `reasons.ts` carries the shorter sub-label under this headline. */
  listing_disputed: 'Is the listing the right card?',
  /* `pipeline/routing.py:FREE_READER_DISAGREES`: `match audit --write` found a confident free read of the photograph that names another card than the one it is filed as. */
  free_reader_disagrees: 'Is this the card it is filed as?',
  /* `pipeline/routing.py:READERS_DISAGREE` and `SECOND_LOOK_UNSURE`. */
  readers_disagree: 'Which reader is right?',
  second_look_unsure: 'Is this the card?',
  /* `pipeline/routing.py:PRINT_DISAGREES`. */
  print_disagrees: 'Which card is this?',
  /* `pipeline/routing.py:CLEARED_ANSWER_UNREADABLE`: a saved answer for this card cannot be used. */
  cleared_answer_unreadable: 'Which card is this?',
  /* `pipeline/routing.py:CLAIM_CHANGED`: a corrected claim took the card's listing off. */
  claim_changed: 'Which listing is this card?',
  /* `pipeline/routing.py:GAME_CHANGED`: its read was for another game, so it offers no row. */
  game_changed: 'What is this card?',
}

const RETIRED_HEADLINE = 'This question was retired.'

function questionFor(reason: string): string {
  const asked = QUESTIONS[reason]
  if (asked !== undefined) return asked
  return isRetiredReason(reason) ? RETIRED_HEADLINE : reasonLabel(reason)
}

// ------------------------------------------------------------------------- the evidence

/* A pipeline enum as a word. The sentence, the chips and the facts draw the word and carry
 * the raw spelling in their title, so the run report is still one hover away. */
const FINISH_WORDS: Readonly<Record<string, string>> = {
  reverse_holo: 'Reverse holo',
  reverse_holofoil: 'Reverse holo',
  holo: 'Holo',
  holofoil: 'Holo',
  foil: 'Foil',
  normal: 'Normal',
  non_holo: 'Normal',
}

function humanize(raw: string): string {
  const known = FINISH_WORDS[raw.toLowerCase()]
  if (known !== undefined) return known
  const spaced = raw.replace(/[_-]+/g, ' ').trim()
  return spaced === '' ? raw : spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** The claims in play for a card: what the stack was sorted as (Capture's Finish field),
 *  and what the photograph read. */
type Claims = { sorted: string[] | null; photo: string | null; hint: string | null }

function claimsOf(entry: QueueEntryWire): Claims {
  return {
    sorted: claimMembers(entry.read.metadata_finish),
    photo: text(entry.read.detected_finish),
    hint: text(entry.read.set_hint),
  }
}

/* The reasons whose claims are about the FINISH, and so can be placed on the rows. All
 * three are LIVE questions; a retired code is deliberately not among them, so the chips and
 * the row tags that were the apparatus of its question come down with it. What the stack was
 * sorted as and what the photograph read stay on the record either way — `Facts` draws both
 * for every card. */
const FINISH_REASONS: ReadonlySet<string> = new Set(['metadata_not_stocked', 'detected_finish_not_stocked', 'ambiguous_no_signal'])

/** Whether a pipeline finish spelling names an export condition string. FAILS CLOSED: an
 *  unrecognised spelling on either side tags nothing rather than mis-tagging. */
function finishMatches(finish: string, condition: string): boolean {
  const f = finish.toLowerCase().replace(/[_-]+/g, ' ').trim()
  const c = condition.toLowerCase()
  const reverse = c.includes('reverse')
  const holo = c.includes('holo')
  const foil = c.includes('foil')
  if (f === 'reverse holo' || f === 'reverse' || f === 'reverse holofoil' || f === 'reverse foil') return reverse
  if (f === 'holo' || f === 'holofoil') return holo && !reverse
  if (f === 'foil') return foil && !holo && !reverse
  if (f === 'normal' || f === 'non holo' || f === 'nonholo' || f === 'regular' || f === 'none') return !reverse && !holo && !foil
  return false
}

type Evidence = 'sorted' | 'photo' | 'name' | 'number'

const TAG_WORDS: Readonly<Record<Evidence, string>> = {
  sorted: 'sorted as',
  photo: 'photo',
  name: 'name',
  number: 'number',
}

const TAG_TITLES: Readonly<Record<Evidence, string>> = {
  sorted: 'The finish this stack was sorted as',
  photo: 'The finish the photograph read as',
  name: 'Found by the name read off this photograph',
  number: 'Found by the collector number read off this photograph',
}

/* WHICH SIGNAL ARGUED FOR THIS ROW, drawn only where the list holds more than one answer.
 *
 * `found_by` is on the wire wherever `cli/resolve.py:_candidate_rows` was handed a
 * non-empty `name_matched`, which was `name_disputed` alone until D253
 * (2026-09-23): a card already queued for a reason of its own — `ambiguous_no_signal`,
 * `rarity_claim_mismatch`, `set_ambiguous` — can now carry both readings too, under its
 * OWN reason. Reading the FIELD rather than the reason code is deliberate and is what
 * makes that extension free: the reason is the server's word for the question, and the
 * provenance is a property of the row — a later rung that offers two readings gets the
 * tags for free, and a queue entry written before the field existed draws none rather
 * than drawing a wrong one.
 *
 * THE TWO FAMILIES NEVER COLLIDE ON ONE ROW, but not because their reason codes are
 * disjoint any more — `rarity_claim_mismatch` is in `FINISH_REASONS` and can now carry
 * `found_by` too. The early return below is what keeps them apart: a row stamped
 * `found_by` never falls through to the sorted/photo finish check, whatever its entry's
 * reason is. */
function tagsFor(entry: QueueEntryWire, claims: Claims, candidate: CandidateRow): Evidence[] {
  if (candidate.found_by !== undefined) return [candidate.found_by]
  if (!FINISH_REASONS.has(entry.reason)) return []
  const tags: Evidence[] = []
  if (claims.sorted !== null && claims.sorted.some((member) => finishMatches(member, candidate.condition))) tags.push('sorted')
  if (claims.photo !== null && finishMatches(claims.photo, candidate.condition)) tags.push('photo')
  return tags
}

/** The row the NUMBER found, on an entry carrying both readings. Null when the wire does not
 *  say — an entry written before `found_by` existed, which must read as "unknown" rather than
 *  silently nominating `candidates[0]`, now that the first row is the NAME's. */
function numberMatch(candidates: CandidateRow[]): CandidateRow | null {
  return candidates.find((row) => row.found_by === 'number') ?? null
}

/** A condition's GRADE — the part of it the group offer may cluster on, with the finish
 *  folded away. `Near Mint` and `Near Mint Foil` are one grade and two finishes, and D137
 *  fixes the grade by rule, so splitting a group on the full string can only ever ask the
 *  operator to confirm the same thing twice.
 *
 *  FAILS TOWARDS NOT GROUPING, which is what makes a string test acceptable on this side.
 *  The authority is `server/capture_server.py:_condition_grade`, which reads the game's own
 *  `condition_by_finish` off the registry; the wire carries no game, so this recognises the
 *  spelling instead. A condition it does not recognise — a future game's, or `Unopened` —
 *  becomes its own grade and is grouped only with itself, so the worst this can do is offer
 *  one group fewer than the route would have accepted. It can never offer one the route
 *  refuses, which is the direction that matters. */
function gradeOf(condition: string): string {
  return /^near\s+mint\b/i.test(condition.trim()) ? 'near mint' : condition
}

/** The listing name without the row's own collector number, which TCGplayer adds where one set lists two cards of one
 *  name: ` - 032/159`, or ` (41)`. Any other word in the name stays. */
function bareName({ name, number }: CandidateRow): string {
  const tail = ` - ${number}`
  if (name.endsWith(tail)) return name.slice(0, -tail.length)
  const short = / \((\d+)\)$/.exec(name)
  const own = /\d+(?=$|\/)/.exec(number)
  return short !== null && own !== null && Number(short[1]) === Number(own[0]) ? name.slice(0, -short[0].length) : name
}

/** Which facts differ between answers that share a name. */
type Differs = { set: boolean; number: boolean; condition: boolean; rarity: boolean }

function differsAmong(rows: CandidateRow[]): Differs {
  const vary = (of: (row: CandidateRow) => string) => new Set(rows.map(of)).size > 1
  return {
    set: vary((row) => row.set),
    number: vary((row) => row.number),
    condition: vary((row) => row.condition),
    rarity: vary((row) => row.rarity ?? ''),
  }
}

/** True where no card fact tells the rows apart. */
function alike({ set, number, condition, rarity }: Differs): boolean {
  return !set && !number && !condition && !rarity
}

const priceDiffers = (rows: CandidateRow[]) => new Set(rows.map((row) => priceText(row.market))).size > 1

type SharedHead = {
  name: string
  set: string
  number: string
  condition: string
  differs: Differs
  /** Words for answers that no card fact tells apart. Null when one does. */
  note: string | null
}

/** When every candidate has one card name, the name and each shared fact are said once above the answers, and each
 *  answer carries only what differs. Null when the names differ. */
function sharedHead(candidates: CandidateRow[]): SharedHead | null {
  const first = candidates[0]
  if (first === undefined || candidates.length < 2) return null
  const name = bareName(first)
  if (candidates.some((row) => bareName(row) !== name)) return null
  const differs = differsAmong(candidates)
  const note = !alike(differs) ? null : priceDiffers(candidates) ? 'Only the price differs.' : 'Nothing on file tells these apart.'
  return { name, set: first.set, number: first.number, condition: first.condition, differs, note }
}

/** What one answer that shares a card name draws. */
type Shared = {
  differs: Differs
  /** True where the line above the answers says the name and each shared fact, so the answer does not. */
  said: boolean
  /** Words the answer itself carries when no card fact tells it apart. */
  note: string | null
}

/** An answer whose card name some of the other answers have, but not all. It leads with what differs among those, and
 *  says its name itself, because one line above the list cannot name two cards. Null where no other answer has the
 *  name. */
function namesake(candidates: CandidateRow[], row: CandidateRow): Shared | null {
  const name = bareName(row)
  const rows = candidates.filter((other) => bareName(other) === name)
  if (rows.length < 2) return null
  const differs = differsAmong(rows)
  const note = !alike(differs)
    ? null
    : priceDiffers(rows)
      ? `Only the price differs between the ${name} answers.`
      : `Nothing on file tells the ${name} answers apart.`
  return { differs, said: false, note }
}

// -------------------------------------------------------------------------------- money

/* A market price for COMPARISON ONLY. Blank and zero are unknown, never cheap (D9). */
function priceOf(market: string | null | undefined): number | null {
  if (typeof market !== 'string') return null
  const trimmed = market.trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  return parsed
}

/* R2-money: the `$` figure is `money()`'s (`app/src/money.ts`), never built by hand here. The
 * unpriced word stays exactly as it was -- `money()`'s own `—` is for a figure that failed to
 * parse, not for "we never had one," and this file's callers already say which case they are
 * in through `priceOf`. */
function priceText(market: string | null | undefined): string {
  const parsed = priceOf(market)
  return parsed === null ? 'no market price' : money(parsed)
}

/* D9's threshold — `pipeline/pricing.py:THRESHOLD`, and the cut between review and parked. */
const THRESHOLD = 0.4

type Band = 'top' | 'high' | 'mid' | 'low' | 'unpriced'

function bandOf(market: string | null | undefined): Band {
  const price = priceOf(market)
  if (price === null) return 'unpriced'
  if (price >= THRESHOLD * 25) return 'top'
  if (price >= THRESHOLD * 5) return 'high'
  if (price >= THRESHOLD) return 'mid'
  return 'low'
}

/** How long this card has been waiting — the server's arithmetic, never this file's. */
function seenText(entry: QueueEntryWire): ReactNode {
  const raw = text(entry.first_seen)
  const since = raw === null ? 'not recorded' : `since ${sinceText(raw)}`
  const age = entry.age_days
  if (typeof age !== 'number') return raw === null ? since : since
  return (
    <span className="review-fact-multi">
      <span>{age}d</span>
      <span>{since}</span>
    </span>
  )
}

function ageText(entry: QueueEntryWire): string | null {
  const age = entry.age_days
  if (typeof age !== 'number' || age < 1) return null
  return `${age}d`
}

function durationText(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes === 0) return `${seconds} s`
  return `${minutes} min ${seconds} s`
}

// -------------------------------------------------------------------------------- keys

const MAX_KEYED_CANDIDATES = 9
// HOW MANY MORE ROWS ONE "SHOW MORE" PRESS REVEALS, off rows `GET /review/<box>/<index>/
// catalog` already sent — never a second fetch. The owner's own words: "a 'show 10 more'
// etc." Rows past `MAX_KEYED_CANDIDATES` stay mouse-only either way (`CandidateButton`).
const CATALOG_REVEAL_STEP = 10
const SKIP_KEY = 's'
const SKIP_KEY_LABEL = 'S'
const CLEAR_KEY = 'c'
const CLEAR_KEY_LABEL = 'C'
const RELOAD_KEY = 'r'
const RELOAD_KEY_LABEL = 'R'
const CLOSE_KEY = 'x'
const CLOSE_KEY_LABEL = 'X'
const LOOKUP_KEY = 'l'
const LOOKUP_KEY_LABEL = 'L'
const GROUP_KEY = 'g'
const GROUP_KEY_LABEL = 'G'

/* Ten answers deep and no clock on the REVERSAL (D28, rebased to a count): the last ten
 * answers stay reversible until ten more push them out. NO CLOCK ON THE TRAY EITHER (UN-5,
 * finding #14, the Opus review round): the newest receipt stands beside the rows until a
 * newer one replaces it, never for a counted twenty seconds. */
const UNDO_DEPTH = 10

/* How long a card that came back under him takes no answer and no close. A save lands while he is cards ahead, so a
 * press already on its way was meant for the card the returned one replaced. */
const UNSEEN_MS = 700

type CloseChoice =
  | { kind: 'stand_down'; reason: StandDownReason }
  | { kind: 'retire'; reason: RetireReason }

/* D37. Delete is deliberately absent: it renumbers the box and has no undo, so it stays on
 * Inventory where the box being renumbered is the thing on screen. */
const CLOSE_CHOICES: { choice: CloseChoice; label: string; machine: string; note: string }[] = [
  { choice: { kind: 'stand_down', reason: 'wasted_position' }, label: 'Wasted position', machine: 'wasted_position', note: 'A double feed, a divider, a blank — nothing worth listing.' },
  { choice: { kind: 'stand_down', reason: 'cannot_settle' }, label: 'Cannot settle it', machine: 'cannot_settle', note: 'The photograph will not decide this, and it is not worth re-shooting.' },
  { choice: { kind: 'stand_down', reason: 'not_listing' }, label: 'Not listing it', machine: 'not_listing', note: 'A real card you have decided not to list. It keeps its slot.' },
  { choice: { kind: 'retire', reason: 'pulled' }, label: 'Pulled', machine: 'pulled', note: 'Taken out of the box by hand.' },
  { choice: { kind: 'retire', reason: 'damaged' }, label: 'Damaged', machine: 'damaged', note: 'Not sellable at the condition listed.' },
  { choice: { kind: 'retire', reason: 'lost' }, label: 'Lost', machine: 'lost', note: 'Gone, and not sold.' },
  { choice: { kind: 'retire', reason: 'given_away' }, label: 'Given away', machine: 'given_away', note: 'It left without a sale.' },
]

// ------------------------------------------------------------------------------ the rows

/** One entry with the queue it came from. Prefixed key: a position can be in both files. */
type Row = {
  key: string
  queue: QueueName
  entry: QueueEntryWire
  /** The OTHER queue holding this position open, when there is one. */
  shadow?: QueueName
  /** Its place in the read, so a card that comes back takes it again. */
  order: number
}

function rowsOf(snapshot: QueueSnapshot): Row[] {
  const open = (entries: QueueEntryWire[], queue: QueueName) =>
    entries.filter((entry) => !entry.cleared_by_human).map((entry) => ({ key: `${queue}:${entry.position}`, queue, entry }))
  return [...open(snapshot.review, 'review'), ...open(snapshot.parked, 'parked')].map((row, order) => ({ ...row, order }))
}

/** The card a link asks for, `#/review?position=7/2`: a notice that names a card lands on it. Null where the
 *  link names none. */
function placeInHash(): string | null {
  return new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('position')
}

/** One row per POSITION, review before parked — the row the answer route validates against. */
function oneCardPerPosition(rows: Row[]): Row[] {
  const at = new Map<string, number>()
  const merged: Row[] = []
  for (const row of rows) {
    const seen = at.get(row.entry.position)
    if (seen === undefined) {
      at.set(row.entry.position, merged.length)
      merged.push(row)
      continue
    }
    const kept = merged[seen]
    if (kept !== undefined) merged[seen] = { ...kept, shadow: row.queue }
  }
  return merged
}

/** Which queues the answer route says it cleared, or null when it did not say. */
function clearedQueues(result: unknown): ReadonlySet<QueueName> | null {
  if (typeof result !== 'object' || result === null) return null
  const body = result as { review_cleared?: unknown; parked_cleared?: unknown }
  if (typeof body.review_cleared !== 'boolean' && typeof body.parked_cleared !== 'boolean') return null
  const cleared = new Set<QueueName>()
  if (body.review_cleared === true) cleared.add('review')
  if (body.parked_cleared === true) cleared.add('parked')
  return cleared
}

/* The refusals that mean this screen is holding a queue the server has moved past. None is a
 * card to put back; every message ends by asking for a reload. */
const STALE_CODES: ReadonlySet<string> = new Set([
  'already_answered',
  'not_in_queue',
  'sku_not_a_candidate',
  'condition_mismatch',
  'group_entry_refused',
  'group_not_uniform',
  'card_changed',
  'card_departed',
  'card_not_found',
])

/** Whether a refusal's sentence says which card: the server's card place ends `Card <n>` (`pipeline/join.py`). */
function namesCardPlace(message: string): boolean {
  return /\bCard \d+/.test(message)
}

/* The closing words of the server's refusal for a card that is not the one the screen holds, which it names in
 * `data.remedy`. Its other screens reload the page; this one draws "Reload the Queue". */
function pageRemedy(failure: Failure): string | null {
  const remedy = (failure.data as { remedy?: unknown } | undefined)?.remedy
  return typeof remedy === 'string' && remedy !== '' && failure.message.includes(remedy) ? remedy : null
}

/** An Undo shows none of the cards it is taking back, so an aim refusal's words that point at the screen, which the
 *  server names in `data.on_screen`, read as "now" there. */
function saidOfUndo(failure: Failure, message: string): string {
  const words = (failure.data as { on_screen?: unknown } | undefined)?.on_screen
  return typeof words === 'string' && words !== '' ? message.replace(words, 'now') : message
}

/** A refused group says in `data.stale` whether a reload can help it: a listing that is not on file, or a copy still
 *  live, is no reason to. */
function saidStale(failure: Failure): { stale?: boolean } {
  const stale = (failure.data as { stale?: unknown } | undefined)?.stale
  return typeof stale === 'boolean' ? { stale } : {}
}

/** A refusal as this screen says it: its remedy names the button under it, and a sentence that names no card takes the
 *  card's place in front. The server's own sentence goes behind "What the server said". */
function saidHere(failure: Failure, label: string | null): Failure {
  const remedy = pageRemedy(failure)
  if (remedy === null) return failure
  const words = failure.message.replace(remedy, 'Reload the queue.')
  const placed = label !== null && namesCardPlace(label) && !namesCardPlace(words)
  return { ...failure, message: placed ? `${label}: ${words}` : words, detail: failure.message }
}

function isStale(err: unknown): boolean {
  return err instanceof ServerError && STALE_CODES.has(err.code)
}

/** Whether the answer just written can be taken back — the OBJECT, never its members. */
function canTakeBack(result: AnswerResult): boolean {
  const origin: unknown = result.restores_to
  return typeof origin === 'object' && origin !== null
}

/* The card at that place is another one, or none. An Undo goes past it and says what still stands. */
const LOST_CARD_CODES: ReadonlySet<string> = new Set(['card_changed', 'card_not_found'])

/* Refusals after which the undo control comes down, because pressing again answers identically. */
const FINAL_UNDO_CODES: ReadonlySet<string> = new Set(['not_answered', 'not_in_queue', 'undo_too_late', 'answer_origin_unknown', 'card_departed', ...LOST_CARD_CODES])

function isFinalRefusal(err: unknown): boolean {
  return err instanceof ServerError && FINAL_UNDO_CODES.has(err.code)
}

/** The screen's write line (`writeLine.ts`). */
const LINE = 'review'

/** What one press keeps until the store answers it. */
type Press = {
  /** The visit that counted it. A later visit takes no count back. */
  readonly sitting: object
  /** The queue rows the press takes off the screen. */
  readonly rows: Row[]
  /** The recent answer while it is on its way. */
  readonly receipt: Receipt
  /** The store has it: the recent answer as it stands then, or null for none, and the rows that are gone. */
  readonly landed: (result: unknown) => { receipt: Receipt | null; gone: readonly Row[] }
  /** The store refused it, or did not say: what to tell, and whether the cards come back. `away` is `unsavedRefusal`'s. */
  readonly refused: (outcome: Unsaved, away: boolean) => { refusal: Refusal; back: boolean }
  /** A refusal said on the card itself, and not over whichever card is up. */
  readonly onCard: boolean
  /** The copies a group press leaves out, which keep every listing once it is written. */
  readonly leftOut?: ReadonlySet<string>
  /** Which press of the visit this was (`presses`). */
  readonly pressed: number
}

/* A REFUSAL THAT CARRIES TAKE-OFFS is drawn by Review's notice with their presses, and no toast stands over it
   (D252). While Review cannot draw it (it is not up, or its queues are not read), one toast says why and holds the
   presses in the notice's place. `saveToasts` is the toast of a save that no screen heard. `leftUp` is each notice
   that a toast stands in for, with that toast. */
const TAKE_OFF_TITLE = 'The answer was not saved'
const saveToasts = new WeakMap<Press, number>()
const leftUp: { readonly notice: Refusal; readonly toast: number }[] = []

/** Whether a notice, or any notice joined into it, carries a take-off press. */
function carriesTakeOffs(notice: Refusal): boolean {
  return (notice.parts ?? [notice]).some((part) => takeOffsOf(part.failure).length > 0)
}

/** Hands each take-off notice to a toast, until the queues are read and it is drawn again. */
function standIn(notices: readonly Refusal[]): void {
  for (const notice of notices) {
    const stoodIn = offerTakeOff(notice.failure, TAKE_OFF_TITLE)
    if (stoodIn !== null) leftUp.push({ notice: { ...notice, sticky: true, answers: undefined }, toast: stoodIn })
  }
}

/* A screen that is not up is told in a toast that names the card, and the next visit says it again over the screen. */
const saves = saveHolder<Press>(LINE, (press, outcome) => {
  const { failure } = press.refused(outcome, true).refusal
  const offered = offerTakeOff(failure, TAKE_OFF_TITLE)
  if (offered !== null) saveToasts.set(press, offered)
  else toast({ kind: 'refusal', tone: failureTone(failure), title: failure.message, body: press.receipt.label, keep: true })
})

/** What a save that did not go through says. One with no answer may have written, so it never says that nothing was.
 *  `away` is for a person on another screen, where none of Review's presses is there to name. */
function unsavedRefusal(outcome: Unsaved, label: string | null, at: string, thing: string, again: string, away: boolean): Refusal {
  const failure = describeFailure(outcome.error)
  if (outcome.kind === 'refused') return { failure: saidHere(failure, label), at }
  /* A card that no longer waits does not come back. The server's own sentence then says that nothing was written, or
     names another device, and neither is known, so it is left out. */
  const settled = outcome.settled === true
  const next = settled
    ? `${label ?? 'The card'} is no longer waiting, so it did not come back. Check it in Inventory.`
    : away
      ? 'Open Review to see whether it saved.'
      : `Press Reload the Queue to see whether it saved, or ${again}.`
  const said = unconfirmedWrite(thing, next)
  return { failure: { ...failure, message: unconfirmedLine(said), detail: settled ? undefined : failure.message }, at, stale: true }
}

/** The next notice over the screen. One that is held as sticky has not been read, so its lines stay and the next one
 *  joins them. */
function joined(prev: Refusal | null, next: Refusal): Refusal {
  if (prev?.sticky !== true) return next
  const parts = [...(prev.parts ?? [prev]), { ...next, sticky: true }]
  const lines = parts.flatMap((part) => part.lines ?? [part.failure.message])
  return { ...next, sticky: true, stale: true, parts, lines, failure: { ...next.failure, message: lines.join(' ') } }
}

/** The held notice once the Undo of the recent answer `key` is pressed again. What that Undo said before goes, since
 *  this press says what became of it. Its lines on the cards this press will not try (`final`) stay, and so does every
 *  other line. */
function withoutUndo(prev: Refusal | null, key: string): Refusal | null {
  if (prev?.sticky !== true) return null
  const parts = prev.parts ?? [prev]
  if (parts.every((part) => part.undoOf !== key)) return prev
  const kept = parts.flatMap((part) => (part.undoOf !== key ? [part] : part.final === undefined ? [] : [part.final]))
  return kept.reduce<Refusal | null>(joined, null)
}

/** `name` is the name Inventory holds for the card, as the server sent it with the write, so its search finds
 *  it. Null where Inventory holds none: a notice then speaks by the place and sends nobody to search. */
type UndoTarget = CardAim & { position: string; label: string; name: string | null }

type Receipt = {
  key: string
  targets: UndoTarget[]
  label: string
  dropped: Row[]
  /** Set while the store does not have it yet. */
  save?: Save<Press>
  said: string
  /** UX-255: the one verb for the act ("Closed") is `said`. This is the ONE place the
   *  outcome still shows — "left in place" or "retired" — as a description, never as a
   *  second verb competing with `said`. Unset for an answer's own receipt. */
  outcome?: string
  /** Set on a group answer, whose Undo walks more than one card. */
  group?: boolean
  /** The copies left out of a clarified group, which its Undo puts back under the facts. */
  leftOut?: ReadonlySet<string>
  /** Set once an Undo has taken part of a group back and left the rest. */
  stopped?: boolean
  /** Which session counter this write moved, so an undo can move it back. */
  counts: 'answered' | 'closed'
  reverse: (at: CardAim) => Promise<unknown>
  /** UX-205: every write gets a receipt. Not every write is reversible — `canTakeBack`'s
   *  `restores_to` check is real, and a card the server cannot restore keeps its receipt
   *  with the Undo control simply left off it. */
  undoable: boolean
}

/* `stale` is set where one notice carries several refusals, so no single code says whether the queue has moved on.
 * `lines` is that notice's sentences, drawn one to a line. */
type Refusal = {
  failure: Failure
  at: string | null
  stale?: boolean
  lines?: readonly string[]
  /** A press does not take it off: one could take it off unread, or nothing else records it. */
  sticky?: boolean
  /** The recent answer whose Undo this says. */
  undoOf?: string
  /** What of this Undo's notice stays when that Undo is pressed again. */
  final?: Refusal
  /** Set where this answers a press and the card up is still that press's (`presses`). Only then, and until the next
   *  press, does the notice scroll itself into view. One that carries take-offs scrolls with or without it. */
  answers?: number
  /** The notices a held one was joined from. */
  parts?: readonly Refusal[]
  /** The queues did not load. */
  load?: boolean
}

type Tally = { answered: number; closed: number; skipped: number }

type AheadRows = { readonly asked: Promise<CatalogLookup>; got: CatalogLookup | null }

/** One card of a group press, and the listing it is answered with. */
type Member = { row: Row; listing: CandidateRow }
/** `facts` is empty for the ordinary group, whose cards offer one row each. `left` is the cards it does not answer. */
type GroupOffer = { members: Member[]; reason: string | null; left: number; facts: readonly ClarifyFact[] }

const NO_FACTS: readonly ClarifyFact[] = []
const NO_CARDS: ReadonlySet<string> = new Set()

/** Whether the viewport is a phone, for the one control that changes shape there. */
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

export function ReviewQueue() {
  const phone = usePhone()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  /* The take-off notices on screen now, for a toast to take over (`standIn`). */
  const takeOffNotices = useRef<readonly Refusal[]>([])
  const [reloads, setReloads] = useState(0)
  const [deferred, setDeferred] = useState<readonly string[]>([])
  const [reasonFilter, setReasonFilter] = useState<string | null>(null)
  const [linked] = useState(placeInHash)
  const [grouping, setGrouping] = useState(false)
  /* CLARIFY (D29), for this sitting only: none of this is stored on the device or on the server. */
  const [facts, setFacts] = useState(NO_FACTS)
  /* The cards that waited when a fact was stated. A card that comes later starts with none. */
  const [factScope, setFactScope] = useState(NO_CARDS)
  /* A copy left out of a written group keeps every listing it had. */
  const [factExempt, setFactExempt] = useState(NO_CARDS)
  const [leftOut, setLeftOut] = useState(NO_CARDS)
  const [closing, setClosing] = useState(false)
  /** The export rows on screen, and the card they are for. */
  const [found, setFound] = useState<{ readonly key: string; readonly answer: CatalogLookup } | null>(null)
  /** The export rows of the next cards, asked ahead of them. */
  const ahead = useRef(new Map<string, AheadRows>())
  const [lookupFailed, setLookupFailed] = useState<Failure | null>(null)
  /** The key of the card whose opening lookup has answered or failed. */
  const [lookupDone, setLookupDone] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [lookingAt, setLookingAt] = useState<string | null>(null)
  const [photoAbsent, setPhotoAbsent] = useState<string | null>(null)
  /* A visit that finds saves still out shows them as recent answers. */
  const [receipts, setReceipts] = useState<readonly Receipt[]>(() =>
    saves.pending().map((save) => ({ ...save.press.receipt, save })),
  )
  /* THE STANDING RECEIPTS, kept in step as they change rather than as the screen redraws: an Undo that waits in the write line
     reads them when its turn comes, which can be before the next draw. */
  const receiptsRef = useRef<readonly Receipt[]>(receipts)
  const commitReceipts = useCallback((next: (held: readonly Receipt[]) => readonly Receipt[]) => {
    receiptsRef.current = next(receiptsRef.current)
    setReceipts(receiptsRef.current)
  }, [])
  /* THE CARDS WHOSE SAVE IS STILL OUT (`reviewSaves.ts`). They are off the screen until the store answers. */
  const [holding, setHolding] = useState(saves.held)
  const [sitting] = useState(() => ({}))
  /** The cards that came back, at the front of what is left, newest first. */
  const [front, setFront] = useState<readonly string[]>([])
  /** Why a card came back, said on that card. */
  const [reasons, setReasons] = useState<ReadonlyMap<string, Refusal>>(new Map())
  /** The group check whose answer is on its way, drawn as it was pressed. */
  const [checking, setChecking] = useState<{ readonly offer: GroupOffer; readonly save: Save<Press> } | null>(null)
  /** What a reload waits for, while it waits. */
  const [reloadWaits, setReloadWaits] = useState<string | null>(null)
  const reloadWaiting = useRef(false)
  /** What a paid read waits for, while it waits. */
  const [paidWaits, setPaidWaits] = useState<string | null>(null)
  /* A waiting save that goes out changes what the screen says, so it is drawn again. */
  const [, setSent] = useState(0)
  /** A reversal is waiting or out. Its line is one at a time. */
  const [reversing, setReversing] = useState(false)
  /* The same, set at the press itself, so a key that lands before the next draw reads it. */
  const reversingRef = useRef(false)
  /** The U press waiting for the write ahead of it, held so a second press queues nothing. */
  const undoWaiting = useRef<LineJob | null>(null)
  const undoIsWaiting = useCallback(() => undoWaiting.current !== null && isQueued(undoWaiting.current), [])
  /** The receipt whose Undo is waiting, and the write it waits for, for its control to draw the queued state. */
  const [queued, setQueued] = useState<{ readonly key: string; readonly ahead: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const loadingRef = useRef(true)

  /* This session, counted on this device: what was answered, closed and skipped since the
   * screen was opened. Client-side only — the progress bar and the reward at zero read it. */
  const [tally, setTally] = useState<Tally>({ answered: 0, closed: 0, skipped: 0 })
  const startedAt = useRef(Date.now())
  const [queueOpen, setQueueOpen] = useState(false)
  const queueScrim = useRef<HTMLDivElement | null>(null)
  /** The store-wide re-check sheet. Closed on arrival: opening it takes a reading. */
  const [recheckOpen, setRecheckOpen] = useState(false)

  /* RUNS, FOLDED IN (D291). Open on arrival when the hash still carries
   * the intent a redirected `#/runs` link left behind — `?run=`, `?state=captured`,
   * `?box=`, or the bare `?runs=1` a link with none of those adds (`Runs.tsx:RunsRedirect`).
   * `RunsContent` itself reads the same three functions off the SAME hash to decide which
   * run opens or whether the composer does; this state is only whether the SHEET is up. */
  const [runsOpen, setRunsOpen] = useState(() => {
    const query = window.location.hash.split('?')[1] ?? ''
    return stateInHash() || runInHash() !== null || boxInHash() !== null || new URLSearchParams(query).get('runs') === '1'
  })

  /** True when the sheet was opened by the Identify strip, so it opens on the composer. */
  const [runsCompose, setRunsCompose] = useState(false)
  /** The run "Identify now" just started, opened in the sheet so its progress shows. */
  const [runsRun, setRunsRun] = useState<string | null>(null)
  /** The only cards the composer opens over, where a read holds some of the waiting ones. */
  const [runsKeys, setRunsKeys] = useState<readonly string[] | null>(null)
  const openRuns = useCallback((compose: boolean, run: string | null = null, keys: readonly string[] | null = null) => {
    setRunsCompose(compose)
    setRunsRun(run)
    setRunsKeys(keys)
    setRunsOpen(true)
  }, [])
  const closeRuns = useCallback(() => setRunsOpen(false), [])
  const openOneRun = useCallback((run: string) => openRuns(false, run), [openRuns])

  /* THE BAND'S LIST WHERE NO SITTING AND NO HANDOFF NAMES ONE (D291): `POST /pipeline/waiting` over
   * the composer's own opening selection (`openingSelection`): the ticked cards `#/inventory` handed
   * over, when there are any, and otherwise every card photographed and not identified. It takes the
   * cards a spend would buy AND the ones a live claim holds, so the band can say that cards are being
   * read or wait for a release. The band's press sends none of the held ones. `/status`'s `captured`
   * is only the cheap gate on whether to ask at all. Nothing here is the composer's preflight, which
   * decodes every waiting photograph and takes about a minute over five hundred cards. */
  /* The shell's last answer on a visit; a read after this screen's own write is fresh. A re-read that fails keeps the
     answer before it. */
  const statusRead = useRead(() => (reloads === 0 ? getRecentStatus() : getStatus()))
  const status = statusRead.data
  /** `/status` has answered, either way: a failed read must not hold the strip's frame forever. */
  const statusDone = !statusRead.loading
  const [split, setSplit] = useState<WaitingSplit>(NO_WAITING)
  const pending = useMemo(() => [...split.keys, ...split.held].sort(), [split])
  /* A REFUSAL TO COUNT IS SAID IN THE STRIP'S OWN PLACE, never a silent empty list. */
  const [pendingFailure, setPendingFailure] = useState<Failure | null>(null)
  /** The list above was asked for and answered. An empty `pending` before that is no count. */
  const [counted, setCounted] = useState(false)
  /** Try Again presses on the waiting list. */
  const [countTry, setCountTry] = useState(0)
  /* THE HANDOFF IS READ AGAIN EVERY TIME THE STRIP COULD HAVE GONE STALE, not only on a reload:
     `sessionStorage` fires no event inside its own tab, and the Runs sheet is where the handoff
     changes (picking another start drops it). So it is read on each reload, and again whenever
     the sheet opens or closes. Keyed by its keys, so an unchanged handoff asks nothing twice. */
  const handoffKey = useMemo(
    () => JSON.stringify(carriedScope()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the deps are WHEN to re-read storage
    [reloads, runsOpen],
  )
  const carried = useMemo(() => JSON.parse(handoffKey) as CarriedScope | null, [handoffKey])
  const ask = carried !== null || (status?.states.captured ?? 0) > 0
  useEffect(() => {
    if (!ask) {
      setSplit(NO_WAITING)
      setPendingFailure(null)
      setCounted(false)
      return
    }
    let live = true
    void waitingCards(openingSelection(carried))
      .then((answer) => {
        if (!live) return
        setSplit({ keys: answer.keys, held: answer.held ?? [] })
        setPendingFailure(null)
        setCounted(true)
      })
      .catch((err: unknown) => {
        if (!live) return
        setSplit(NO_WAITING)
        setPendingFailure(describeFailure(err))
        setCounted(true)
      })
    return () => {
      live = false
    }
  }, [ask, carried, reloads, statusDone, countTry])
  const captured = pending.length

  /* A READ STARTS AND ENDS WITH NO PRESS ON THIS SCREEN, so the list is asked again while the empty screen draws its count.
     A moved list brings the queues and the status with it, as one change, since a read that ends can leave a card in doubt.
     A write made elsewhere in the app asks at once. */
  const recount = usePoll({
    fn: async () => {
      const answer = await waitingCards(openingSelection(carried))
      const next: WaitingSplit = { keys: answer.keys, held: answer.held ?? [] }
      if (JSON.stringify(next) === JSON.stringify(split)) return null
      const queues = await getQueues()
      return { next, queues, status: await getStatus() }
    },
    onData: (moved) => {
      /* A write or a reload that is out reads for itself. This answer may be older than it. */
      if (moved === null || writesInLine(LINE) > 0 || loadingRef.current) return
      setSplit(moved.next)
      statusRead.put(moved.status)
      setRows((prev) => (prev === null || prev.length > 0 ? prev : rowsOf(moved.queues)))
    },
    liveMs: 3_000,
    idleMs: 20_000,
    isLive: (moved) => (moved?.next ?? split).held.length > 0,
    enabled: rows !== null && rows.length === 0 && ask && counted && pendingFailure === null,
    restartKey: handoffKey,
  })
  useRereadOnWrite(async () => recount.refresh())

  /* "IDENTIFY NOW" (the owner's ruling, 2026-09-25): the paid run at once, with no pre-check and
   * no confirm screen, over EXACTLY the keys the band names, sent as a `keys` selection (`sendOfKeys`,
   * D180). A card captured in another tab after the band read its list is not in it, so it cannot grow
   * the spend. The server's one spend route still takes `confirm: true` (D33), and D174's claim
   * is still written by the command inside the transaction that decides which cards it buys, so
   * a second tab can never buy the same cards twice. THIS REF IS THE DOUBLE-PRESS GUARD ON THE
   * SCREEN: a second press before the first answers sends nothing. The receipt's count is the
   * server's own `started[0].cards`, never the strip's N. A refusal is a toast, so it moves
   * nothing on the screen (D313). */
  const spending = useRef(false)
  const [spendBusy, setSpendBusy] = useState(false)
  const identifyNow = useCallback(async (scope: readonly string[]) => {
    /* The band names the keys it counted as waiting for a paid look; the spend is exactly those. */
    const keys = scope
    if (spending.current || keys.length === 0) return
    spending.current = true
    setSpendBusy(true)
    try {
      /* The paid read needs the store's newest word, so it goes after the saves pressed before it. */
      if (writesInLine(LINE) > 0) {
        setPaidWaits(writeOut(LINE) ?? 'answer')
        await saves.turn()
        setPaidWaits(null)
      }
      const answer = await startRun(sendOfKeys(keys))
      const first = answer.started[0]
      if (first !== undefined) {
        /* A toast and no sheet: the band's press opens nothing. Past runs holds the run. */
        toast({ kind: 'ok', title: 'Identify started', body: `${first.cards} ${first.cards === 1 ? 'card' : 'cards'} sent to be read.` })
      } else {
        const failed = answer.failed[0]
        toast({ kind: 'refusal', tone: failed === undefined ? 'warn' : failureTone(failed), title: 'Nothing was paid for', body: failed?.sentence ?? failed?.message ?? 'The run did not start.' })
      }
      setReloads((n) => n + 1)
    } catch (err) {
      if (gotNoAnswer(err)) {
        /* THE RUN MAY HAVE STARTED AND BE SPENDING. The toast stays until it is dismissed. */
        const said = unconfirmedWrite('start', 'The cards may have been sent and billed. Look in Past Runs before you press again.')
        toast({
          kind: 'refusal',
          title: said.title,
          body: said.body,
          keep: true,
          action: { label: 'Past Runs', onPress: () => openRuns(false) },
        })
      } else toast({ ...refusalToast(err, 'Nothing was paid for') })
      /* The band counts again whatever came back, so the waiting figure is true. */
      setReloads((n) => n + 1)
    } finally {
      spending.current = false
      setSpendBusy(false)
    }
  }, [openRuns])

  /* The run list is read only when there is a strip to price: a store with nothing waiting
     pays for no second read. A count that failed does not say that nothing waits, since a sitting
     or a handoff names its own cards. */
  const statusUnread = statusRead.failure !== null && status === null
  /* HOW MANY CARDS ARE STILL TO BE READ, for the header and the empty state: null while the count is on its way. Empty
     queues are not the end of the work while this is not zero. A handoff's list names its own cards only, so the store's
     own figure stands beside it. */
  const toRead: ToRead =
    statusUnread || pendingFailure !== null
      ? 'unread'
      : status === null || (ask && !counted)
        ? null
        : Math.max(captured, carried === null ? 0 : (status.states.captured ?? 0))
  const priced = captured > 0 || statusUnread || pendingFailure !== null
  const runsRead = useRead(getRuns, '', priced)
  /* The per-card rate. `undefined` until the run list answers, so the band prices nothing before then. A list that
     cannot be read gives no rate: the band then takes the free check's figure. */
  const rate = useMemo(
    () => (runsRead.data !== null ? perCardRate(runsRead.data) : runsRead.failure === null ? undefined : null),
    [runsRead.data, runsRead.failure],
  )
  const retryStatus = statusRead.retry
  const retryRuns = runsRead.retry
  useEffect(() => {
    if (reloads === 0) return
    retryStatus()
    retryRuns()
  }, [reloads, retryStatus, retryRuns])

  /* What this screen could not read for the band. The band says it, since only the band knows its scope. */
  const bandUnread = {
    count: statusUnread || pendingFailure !== null,
    cost: priced && runsRead.failure !== null && runsRead.data === null,
    queues: rows === null && refusal !== null,
    busy: statusRead.busy || runsRead.busy || (rows === null && refusal !== null && loading),
    onRetry: () => {
      if (statusRead.failure !== null) retryStatus()
      if (runsRead.failure !== null) retryRuns()
      if (pendingFailure !== null) setCountTry((n) => n + 1)
      if (rows === null && refusal !== null) setReloads((n) => n + 1)
    },
  }

  useEffect(() => {
    let live = true
    loadingRef.current = true
    setLoading(true)
    const mark = saves.mark()
    void getQueues()
      .then((snapshot) => {
        if (!live) return
        const since = saves.savedSince(mark)
        setRows(rowsOf(snapshot).filter((row) => !since.has(row.entry.position)))
        ahead.current.clear()
        setRefusal((prev) => (prev?.load === true ? null : prev))
        /* The notice can draw its presses again, so each toast that stood in for one goes. */
        for (const left of leftUp.splice(0)) {
          if (!toastStands(left.toast)) continue
          dismissToast(left.toast)
          setRefusal((prev) => joined(prev, left.notice))
        }
        setPhotoAbsent(null)
        setDeferred([])
        setFacts(NO_FACTS)
        setFactScope(NO_CARDS)
        setFactExempt(NO_CARDS)
      })
      .catch((err: unknown) => {
        if (!live) return
        /* The notice of a failed read takes no take-off press with it. */
        standIn(takeOffNotices.current)
        setRows(null)
        setRefusal({ failure: describeFailure(err), at: null, load: true })
      })
      .finally(() => {
        if (!live) return
        loadingRef.current = false
        setLoading(false)
      })
    return () => {
      live = false
    }
  }, [reloads])

  /* The rows on screen: a card whose save is out is not asked again. */
  const onScreen = useMemo(() => (rows === null ? null : rows.filter((row) => !holding.has(row.entry.position))), [rows, holding])

  /* The worklist: one row per position, skipped cards at the back in skip order, the
   * server's sort preserved inside the group that is left. `everyone` is the whole queue and
   * `worklist` is the lens over it. A card that came back stands before all of them. */
  const { everyone, worklist, allSkipped } = useMemo(() => {
    if (onScreen === null) return { everyone: [] as Row[], worklist: [] as Row[], allSkipped: false }
    const cards = oneCardPerPosition(onScreen)
    const skipped = new Set(deferred)
    const byKey = new Map(cards.map((row) => [row.key, row]))
    const back = front.flatMap((position) => cards.filter((row) => row.entry.position === position))
    const returned = new Set(back.map((row) => row.key))
    /* The card a link asked for stands first until it is answered or skipped. */
    const waiting = cards
      .filter((row) => !skipped.has(row.key) && !returned.has(row.key))
      .sort((a, b) => Number(b.entry.position === linked) - Number(a.entry.position === linked))
    const pushed = deferred.flatMap((key) => {
      const row = byKey.get(key)
      return row === undefined || returned.has(key) ? [] : [row]
    })
    const everyone = [...back, ...waiting, ...pushed]
    const worklist = everyone.filter((row) => reasonFilter === null || row.entry.reason === reasonFilter)
    return { everyone, worklist, allSkipped: worklist.length > 0 && worklist.every((row) => skipped.has(row.key)) }
  }, [onScreen, deferred, reasonFilter, linked, front])

  const current = worklist[0] ?? null

  /* The facts that apply to a card now. None where they would leave it no listing. */
  const factsOn = useCallback(
    (row: Row): readonly ClarifyFact[] => {
      const at = row.entry.position
      if (facts.length === 0 || !factScope.has(at) || factExempt.has(at) || !factable(row)) return NO_FACTS
      return liveRows(row, facts).length === 0 ? NO_FACTS : facts
    },
    [facts, factScope, factExempt],
  )

  /* THE GROUP OFFER: THE LARGEST CLUSTER THE CARD IN FRONT OF YOU BELONGS TO, not the whole
   * worklist (D29, amended 2026-09-11).
   *
   * IT WAS ALL-OR-NOTHING UNTIL THEN, AND THAT IS WHAT KILLED IT IN PRACTICE. One card in
   * the list offering two rows returned null for every other card in it. Measured on the
   * owner's store the day this changed: their parked queue held 101 `rarity_claim_mismatch`
   * entries, 99 of them offering exactly one row of one condition (`Near Mint Foil`) — and
   * TWO offering two. Those two suppressed the button for ninety-nine, and the ninety-nine
   * were answered by hand, one press each.
   *
   * ANCHORED ON `worklist[0]`, WHICH IS THE CARD ON SCREEN. The alternative — the largest
   * cluster anywhere in the list — would offer to answer a group the operator is not
   * looking at, which is D29's own eligibility argument turned inside out: the press is
   * safe because the photographs on the confirm panel are the ones being answered.
   *
   * A `name_disputed` ENTRY IS NEVER IN A GROUP, even a uniform one. That reason exists
   * because the two things read off one photograph disagree, so the card is exactly the one
   * D29's "a claim about a set of cards nobody is looking at individually" must not sweep
   * up. It is also why the anchor is checked first: an operator standing ON a disputed card
   * is offered no group at all.
   *
   * THE SERVER'S CHECK IS AUTHORITATIVE AND THIS STAYS A SUBSET OF IT. Both sides cluster
   * on one reason, one row each, and one condition GRADE; anything this offers, the route
   * accepts.
   *
   * IT CLUSTERED ON THE CONDITION STRING UNTIL 2026-09-12, AND THAT SPLIT EVERY REAL QUEUE.
   * `Near Mint` and `Near Mint Foil` are one grade and two finishes, so a queue whose grade
   * D137 had already fixed by rule still arrived as two groups. Measured that day on the
   * owner's store: of 52 entries, 40 offered exactly one row and every one was Near Mint —
   * 21 plain, 19 foil — so the split was pure cost. Their words: *"i also somehow had to
   * still claim items in bulk that they're near mint rather than it being default."*
   *
   * `gradeOf` IS A STRING TEST HERE AND A REGISTRY LOOKUP ON THE SERVER, and the asymmetry
   * is deliberate because of which way it fails. The wire carries no game, so the client
   * cannot read `condition_by_finish`; a spelling this test does not recognise becomes its
   * own grade and simply is not grouped, which NARROWS the offer. The server, which can read
   * the registry, is the one that decides — so the client being conservative costs a press
   * and can never propose a group the route would refuse. */
  const groupOffer = useMemo((): GroupOffer | null => {
    /* THE CARDS THE STATED FACTS DECIDE COME FIRST, wherever they sit and whatever their reason: the owner's facts are
     * what they share, and the check shows each one's photograph before the write. None is offered where the lens draws
     * no card: the check is drawn in the card's place, and no write goes without it. */
    const decided = (worklist.length === 0 ? [] : everyone).flatMap((row): Member[] => {
      const live = liveRows(row, factsOn(row))
      const listing = live[0]
      return row.entry.candidates.length > 1 && live.length === 1 && listing !== undefined ? [{ row, listing }] : []
    })
    const first = decided[0]
    if (first !== undefined) {
      const swept = decided.filter(({ listing }) => gradeOf(listing.condition) === gradeOf(first.listing.condition))
      if (swept.length >= 2) {
        const reasons = new Set(swept.map(({ row }) => row.entry.reason))
        return { members: swept, reason: reasons.size === 1 ? first.row.entry.reason : null, left: everyone.length - swept.length, facts }
      }
    }

    const anchor = worklist[0]
    if (anchor === undefined) return null
    /* Each of these questions a filed or matched card one photograph at a time, so it never groups. */
    if (anchor.entry.reason === 'name_disputed' || anchor.entry.reason === 'free_reader_disagrees') return null
    const only = anchor.entry.candidates[0]
    if (only === undefined || anchor.entry.candidates.length !== 1) return null
    const reason = anchor.entry.reason
    const grade = gradeOf(only.condition)
    const cluster = worklist.filter((row) => {
      if (row.entry.reason !== reason) return false
      const row_only = row.entry.candidates[0]
      return row_only !== undefined && row.entry.candidates.length === 1 && gradeOf(row_only.condition) === grade
    })
    if (cluster.length < 2) return null
    const members = cluster.flatMap((row): Member[] => {
      const listing = row.entry.candidates[0]
      return listing === undefined ? [] : [{ row, listing }]
    })
    return { members, reason, left: worklist.length - cluster.length, facts: NO_FACTS }
  }, [worklist, everyone, facts, factsOn])

  useEffect(() => {
    if (grouping && checking === null && groupOffer === null) setGrouping(false)
  }, [grouping, checking, groupOffer])

  /* A fact added or taken off changes what the check would write, so the check closes. */
  useEffect(() => {
    setGrouping(false)
    setChecking(null)
  }, [facts])

  const openGroup = useCallback(() => {
    /* No control outside the check keeps focus, so the check's Enter is the answer's. */
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setLeftOut(NO_CARDS)
    setChecking(null)
    setGrouping(true)
  }, [])

  /* Leaving the check leaves its answer on its way. */
  const leaveGroup = useCallback(() => {
    setGrouping(false)
    setChecking(null)
  }, [])

  const toggleLeftOut = useCallback((position: string) => {
    setLeftOut((held) => {
      const next = new Set(held)
      if (!next.delete(position)) next.add(position)
      return next
    })
  }, [])

  /* The choices and their reach, counted from the cards that wait. */
  const offered = useMemo(
    () => factOffers(everyone.filter((row) => !factExempt.has(row.entry.position)), factsOn),
    [everyone, factExempt, factsOn],
  )
  /* A tie waits: the filter bar stays drawn for Clarify. */
  const tie = everyone.length > 0 && (facts.length > 0 || offered.length > 0)
  const addFact = (fact: ClarifyFact) => {
    setFacts([...facts, fact])
    setFactScope(new Set([...factScope, ...everyone.map((row) => row.entry.position)]))
  }
  const removeFact = (fact: ClarifyFact) => {
    const next = facts.filter((held) => held !== fact)
    setFacts(next.length === 0 ? NO_FACTS : next)
  }

  /* The close panel never survives the card it was raised for. */
  const currentKey = current?.key ?? null
  useEffect(() => {
    setClosing(false)
  }, [currentKey])

  /* Rows the store gave back take their place again. */
  const putBack = useCallback((back: readonly Row[]) => {
    setRows((prev) => {
      const have = new Set((prev ?? []).map((row) => row.key))
      return [...(prev ?? []), ...back.filter((row) => !have.has(row.key))].sort((a, b) => a.order - b.order)
    })
  }, [])

  /* A card that comes back is the next one asked. `unasked` says it arrives with no press of his just before it, so for
     a moment it takes no press that writes (`unread`). */
  const unseen = useRef(new Map<string, number>())
  const bringBack = useCallback((positions: readonly string[], unasked: boolean) => {
    if (unasked) for (const position of positions) unseen.current.set(position, performance.now() + UNSEEN_MS)
    setFront((prev) => [...positions, ...prev.filter((position) => !positions.includes(position))])
  }, [])
  const unread = useCallback((position: string) => performance.now() < (unseen.current.get(position) ?? 0), [])
  /* While an Undo is waiting or out, the card up is not the one it brings back, so no press writes on it. */
  const undoHolds = useCallback(() => reversing || reversingRef.current, [reversing])
  /* The presses that moved the screen on, counted. A reversal compares it, to know whether he has pressed past it. */
  const presses = useRef(0)

  const remember = useCallback((receipt: Receipt) => {
    commitReceipts((held) => [receipt, ...held.filter((standing) => standing.key !== receipt.key)].slice(0, UNDO_DEPTH))
  }, [commitReceipts])

  const count = useCallback((field: 'answered' | 'closed' | 'skipped', by: number) => {
    setTally((prev) => ({ ...prev, [field]: Math.max(0, prev[field] + by) }))
  }, [])

  /* A PRESS IS TAKEN AT ONCE (D329). Its cards leave the screen, the count follows, and the write joins the line behind
     the ones pressed before it. */
  const takePress = useCallback(
    (kept: Omit<Press, 'sitting' | 'pressed'>, positions: readonly string[], what: 'answer' | 'retirement', send: () => Promise<unknown>, settledCode: string | null): Save<Press> => {
      presses.current += 1
      setRefusal((prev) => (prev?.sticky === true ? prev : null))
      setReasons((prev) => new Map([...prev].filter(([position]) => !positions.includes(position))))
      setFront((prev) => prev.filter((position) => !positions.includes(position)))
      const save = saves.hold({ ...kept, sitting, pressed: presses.current }, positions, what, send, settledCode)
      remember({ ...kept.receipt, save })
      count(kept.receipt.counts, positions.length)
      setHolding(saves.held())
      return save
    },
    [sitting, remember, count],
  )

  /* What the store made of a press. One whose screen has gone is told to the next visit. */
  const settle = (save: Save<Press>, event: SaveEvent) => {
    if (event.kind === 'sent') {
      setSent((n) => n + 1)
      return
    }
    const kept = save.press
    const { key, counts } = kept.receipt
    const counted = kept.sitting === sitting
    const standing = (next: Receipt | null) =>
      commitReceipts((held) => held.flatMap((receipt) => (receipt.key !== key ? [receipt] : next === null ? [] : [next])))
    const answered = (gone: readonly Row[]) => {
      const keys = new Set(gone.map((row) => row.key))
      setRows((prev) => (prev === null ? prev : prev.filter((row) => !keys.has(row.key))))
      setDeferred((prev) => (prev.some((at) => keys.has(at)) ? prev.filter((at) => !keys.has(at)) : prev))
    }
    const mine = checking?.save === save
    if (mine) setChecking(null)

    if (event.kind === 'saved') {
      const { receipt, gone } = kept.landed(event.result)
      answered(gone)
      standing(receipt)
      const short = save.positions.length - new Set(gone.map((row) => row.entry.position)).size
      if (counted && short > 0) count(counts, -short)
      const leftOut = kept.leftOut
      if (leftOut !== undefined && leftOut.size > 0) setFactExempt((held) => new Set([...held, ...leftOut]))
      if (mine) {
        setGrouping(false)
        setReasonFilter(null)
      }
    } else {
      const { refusal, back } = kept.refused(event, false)
      /* This notice now draws the presses, so the toast that stood in for it goes. Until the queues are read, that toast
         stays and `standIn` below takes it over. */
      const stoodIn = saveToasts.get(kept)
      if (stoodIn !== undefined && rows !== null) dismissToast(stoodIn)
      standing(null)
      if (counted) count(counts, -save.positions.length)
      /* A card the store has moved past is never put back. A group whose check still draws its cards shows them already. */
      if (back) bringBack(save.positions, !mine)
      else answered(kept.rows)
      /* No later card is up: the check still stands, or the queue has none, or it shows the card pressed on. */
      const stillUp = mine || current === null || save.positions.includes(current.entry.position)
      const answers = counted && stillUp ? kept.pressed : undefined
      const filteredOut = reasonFilter !== null && oneCardPerPosition(kept.rows)[0]?.entry.reason !== reasonFilter
      /* The queue of a later visit may not list the card, so an earlier visit's save is said over the screen. So is one
         whose card the reason filter hides. */
      if (back && kept.onCard && counted && !filteredOut) {
        setReasons((prev) => {
          const next = new Map(prev)
          for (const position of save.positions) next.set(position, { ...refusal, answers })
          return next
        })
      } else {
        /* A notice over the screen may stand beside another card, so one about a single card names it. */
        const unnamed = save.positions.length === 1 && !namesCardPlace(refusal.failure.message)
        const failure = unnamed ? { ...refusal.failure, message: `${kept.rows[0]?.entry.label}: ${refusal.failure.message}` } : refusal.failure
        /* Held until he dismisses it where a press could take it off unread, or where the card does not come back, so
           nothing else records it. A group whose check he has left is one he has pressed past. */
        /* Its take-off presses stand nowhere else. */
        const sticky = takeOffsOf(refusal.failure).length > 0 || !counted || !back || !mine || writesInLine(LINE) > 1
        const notice = { ...refusal, failure, sticky, answers }
        if (rows === null && takeOffsOf(failure).length > 0) standIn([notice])
        else setRefusal((prev) => joined(prev, notice))
      }
    }
    setHolding(saves.held())
  }
  const settleRef = useRef(settle)
  useLayoutEffect(() => {
    settleRef.current = settle
  })
  /* A layout effect, so no answer can land between the first draw and the first listen. */
  useLayoutEffect(() => saves.listen((save, event) => settleRef.current(save, event)), [])

  /* A visit that is left hands each take-off notice to a toast, and the next queue read takes back the ones still up. */
  useLayoutEffect(() => {
    takeOffNotices.current = [refusal, ...reasons.values()]
      .flatMap((notice) => (notice === null ? [] : (notice.parts ?? [notice])))
      .filter((part) => takeOffsOf(part.failure).length > 0)
  }, [refusal, reasons])
  useEffect(() => () => standIn(takeOffNotices.current), [])

  /* Close a card without answering it (D37 stand-down, D26 retirement). */
  const closeCard = useCallback(
    (row: Row, how: CloseChoice) => {
      const position = row.entry.position
      if (loadingRef.current || undoHolds() || saves.held().has(position) || unread(position)) return
      const dropped = rows === null ? [row] : rows.filter((held) => held.entry.position === position)
      const stoodDown = how.kind === 'stand_down'
      setClosing(false)
      const receipt: Receipt = {
        key: position,
        reverse: stoodDown ? undoStandDown : undoRetire,
        targets: [{ ...cardAim(row.entry), position, label: row.entry.label, name: null }],
        label: row.entry.label,
        dropped,
        said: 'Saving',
        counts: 'closed',
        undoable: true,
      }
      takePress(
        {
          rows: dropped,
          receipt,
          onCard: true,
          /* UX-205: the receipt is unconditional. Only the Undo control depends on whether it can be reversed: a
             stand-down always can; a retirement only when the server hands back a `restores_to`. */
          landed: (result) => {
            const body = result as Partial<StandDownResult> & Partial<RetireResult>
            return {
              gone: dropped,
              receipt: {
                ...receipt,
                targets: receipt.targets.map((target) => ({ ...target, name: body.name ?? null })),
                said: 'Closed',
                outcome: stoodDown ? 'left in place' : 'retired',
                undoable: stoodDown || (body as { restores_to?: unknown }).restores_to != null,
              },
            }
          },
          refused: (outcome, away) => ({
            back: !(outcome.kind === 'unconfirmed' && outcome.settled === true),
            refusal: unsavedRefusal(outcome, row.entry.label, row.entry.label, stoodDown ? 'close' : 'retirement', 'close the card again', away),
          }),
        },
        [position],
        stoodDown ? 'answer' : 'retirement',
        () => (how.kind === 'stand_down' ? standDown(cardAim(row.entry), how.reason) : retireCard(cardAim(row.entry), how.reason)),
        stoodDown ? 'already_cleared' : 'already_retired',
      )
    },
    [rows, takePress, unread, undoHolds],
  )

  /* Answer: advance at once, write behind, and bring the card back if the store does not take it, except for the stale
   * codes, which are never restored. */
  const answer = useCallback(
    (row: Row, candidate: CandidateRow, fromCatalog = false) => {
      const position = row.entry.position
      if (loadingRef.current || undoHolds() || saves.held().has(position) || unread(position)) return
      const dropped = rows === null ? [row] : rows.filter((held) => held.entry.position === position)
      const receipt: Receipt = {
        key: position,
        reverse: undoAnswer,
        targets: [{ ...cardAim(row.entry), position, label: row.entry.label, name: candidate.name }],
        label: row.entry.label,
        dropped,
        said: 'Saving',
        counts: 'answered',
        undoable: true,
      }
      takePress(
        {
          rows: dropped,
          receipt,
          onCard: true,
          /* UX-205: the receipt is unconditional, so the session list is never short of what the operator did. Only Undo
             depends on `canTakeBack`. */
          landed: (result) => {
            const cleared = clearedQueues(result)
            const stay = cleared === null ? [] : dropped.filter((held) => !cleared.has(held.queue))
            const written = result as AnswerResult
            return {
              gone: dropped.filter((held) => !stay.includes(held)),
              receipt:
                stay.length > 0
                  ? null
                  : {
                      ...receipt,
                      targets: receipt.targets.map((target) => ({ ...target, name: written.name ?? candidate.name })),
                      said: `Answered as ${candidate.condition}`,
                      undoable: canTakeBack(written),
                    },
            }
          },
          refused: (outcome, away) => ({
            back: outcome.kind === 'unconfirmed' ? outcome.settled !== true : !isStale(outcome.error),
            refusal: unsavedRefusal(outcome, row.entry.label, row.entry.label, 'answer', 'answer the card again', away),
          }),
        },
        [position],
        'answer',
        () => answerReview({ ...cardAim(row.entry), sku: candidate.sku, condition: candidate.condition, fromCatalog }),
        'already_answered',
      )
    },
    [rows, takePress, unread, undoHolds],
  )

  /* Take one answer back (D28). Waits for the server; walks a group one position at a time. */
  const undoNow = useCallback(
    (receipt: Receipt, unasked: () => boolean, mark: number): Promise<void> => {
      /* A notice not yet read stays: this reversal can run long after the press that asked for it. */
      setRefusal((prev) => withoutUndo(prev, receipt.key))
      /* The Undo's notice answers its press only where no card came back to take the place of the one up. */
      let answers: number | undefined
      /* This reversal can answer long after its press, so what it says is held: the next press could take it off unread,
         and nothing else records that the answer still stands. */
      const tell = (notice: Refusal, final?: Refusal) =>
        setRefusal((prev) =>
          joined(prev, { ...notice, answers, sticky: true, undoOf: receipt.key, final: final === undefined ? undefined : { ...final, sticky: true } }),
        )

      const walk = async () => {
        const reversed: string[] = []
        const finished: string[] = []
        const failures: { position: string; label: string; name: string | null; failure: Failure }[] = []
        for (const target of receipt.targets) {
          try {
            await receipt.reverse(cardAim(target))
            reversed.push(target.position)
          } catch (err: unknown) {
            failures.push({ position: target.position, label: target.label, name: target.name, failure: describeFailure(err) })
            if (isFinalRefusal(err)) {
              finished.push(target.position)
              continue
            }
            break
          }
        }
        return { reversed, finished, failures }
      }

      return walk()
        .then(({ reversed, finished, failures }) => {
          const done = new Set([...reversed, ...finished])
          const back = receipt.dropped.filter((row) => reversed.includes(row.entry.position))
          if (back.length > 0) {
            putBack(back)
            bringBack([...new Set(back.map((row) => row.entry.position))], unasked())
          }
          if (reversed.length > 0) count(receipt.counts, -new Set(reversed).size)
          const freed = receipt.leftOut
          if (reversed.length > 0 && freed !== undefined && freed.size > 0) {
            setFactExempt((held) => new Set([...held].filter((position) => !freed.has(position))))
          }

          commitReceipts((held) =>
            held.flatMap((standing) => {
              if (standing.key !== receipt.key) return [standing]
              const targets = standing.targets.filter((target) => !done.has(target.position))
              const first = targets[0]
              if (first === undefined) return []
              if (targets.length === standing.targets.length) return [standing]
              return [
                {
                  ...standing,
                  targets,
                  dropped: standing.dropped.filter((row) => !done.has(row.entry.position)),
                  said: 'Undo stopped',
                  stopped: true,
                  label: targets.length === 1 ? first.label : `${targets.length} cards`,
                },
              ]
            }),
          )

          /* A REFUSAL'S "NOTHING WAS WRITTEN" OR "NOTHING WAS CHANGED" IS ABOUT ITS OWN CARD. Where other answers in the
             group came back, the sentence says so first, and says whose nothing it was. */
          const undone = new Set(reversed).size
          const said = (message: string) => (undone === 0 ? message : message.replace(/Nothing was (written|changed)\./, 'Nothing was $1 for that card.'))
          const cameBack = undone === 0 ? [] : [`${undone} ${undone === 1 ? 'answer was' : 'answers were'} undone.`]
          /* A sentence that names a card's place names it as it is now. Any other sentence gets the row's own label. */
          const placed = (label: string, message: string) => (namesCardPlace(message) ? said(message) : `${label}: ${said(message)}`)
          const [first] = failures
          if (first === undefined) return
          if (reversed.length === 0) answers = mark
          const one = failures.length === 1
          /* The cards a second press of this Undo will not try. Their lines outlive it, where it has a card to try. */
          const refused = failures.filter(({ position }) => finished.includes(position))
          const outlives = refused.length > 0 && refused.length < failures.length
          if (failures.some(({ failure }) => LOST_CARD_CODES.has(failure.code))) {
            /* What still stands is every card this walk did not take back: the refused and the never tried. A request
               that got no answer may have written, so its card is in doubt and is said apart. */
            const doubtful = failures.filter(({ failure }) => failureGotNoAnswer(failure))
            const settled = new Set([...reversed, ...doubtful.map(({ position }) => position)])
            for (const { position, failure } of failures) if (failure.code === 'not_answered') settled.add(position)
            const still = receipt.targets.filter((target) => !settled.has(target.position))
            const retry = receipt.targets.filter((target) => !done.has(target.position))
            /* A card that has left the inventory takes no correction. */
            const departed = new Set(failures.filter(({ failure }) => failure.code === 'card_departed').map(({ position }) => position))
            const correctable = still.filter((target) => done.has(target.position) && !departed.has(target.position))
            const calledBy = (card: { readonly name: string | null; readonly label: string }) => card.name ?? card.label
            /* A name that several cards share is said once, with their count. */
            const namesOf = (targets: readonly UndoTarget[], last: 'or' | 'and' = 'and') => {
              const tally = new Map<string, number>()
              for (const target of targets) tally.set(calledBy(target), (tally.get(calledBy(target)) ?? 0) + 1)
              const shared = (n: number) => (last === 'or' ? `one of the ${n} cards named` : `${n} cards named`)
              return orList([...tally].map(([name, n]) => (n === 1 ? name : `${shared(n)} ${name}`)), last)
            }

            const stands = receipt.counts === 'answered' ? 'answered' : receipt.outcome === 'retired' ? 'retired' : 'closed'
            const several = correctable.length > 1
            /* "That answer" reads as the card last named. A card to press Undo for is named after the ones that
               stand, so beside one the answer is said by name. */
            const whose =
              correctable.length === still.length && retry.length === 0
                ? several ? 'one of those answers is' : 'that answer is'
                : `${several ? 'an' : 'the'} answer for ${namesOf(correctable, 'or')} is`
            /* Inventory's search finds a card by the name it holds. A card with none is found in its box. */
            const findIt = correctable.every((target) => target.name !== null) ? 'search for its name' : 'find it in its box'
            const pointer =
              stands === 'answered'
                ? `If ${whose} wrong and the card is still in Inventory, ${findIt} there and correct it.`
                : stands === 'retired'
                  ? `If the card should come back and is still in Inventory, turn off In stock only there, ${findIt}, and press Bring this card back under Actions.`
                  : `If the card should come back and is still in Inventory, ${findIt} there and press Bring Back to Review.`
            /* `lead` and `doubt` are about this press alone, and so is the offer to press Undo for `again`. */
            const notice = (about: typeof failures, lead: readonly string[], standing: readonly UndoTarget[], doubt: typeof doubtful, again: readonly UndoTarget[]): Refusal => {
              const remedies = [
                'Reload the queue.',
                ...(again.length === 0 ? [] : [`To undo ${namesOf(again)}, press Undo.`]),
                ...(correctable.length === 0 ? [] : [pointer]),
              ]
              const lines = [
                ...lead,
                /* Each line carries its card's name, which the lines below speak by. */
                ...about.map(({ label, name, failure }) => {
                  const remedy = pageRemedy(failure)
                  const message = remedy === null ? failure.message : failure.message.replace(` ${remedy}`, '')
                  const line = placed(label, saidOfUndo(failure, message))
                  return name === null || name === label ? line : `${name}: ${line}`
                }),
                /* A card can be gone from the store, so this says only that nothing took its act back. */
                ...(standing.length === 0 ? [] : [`Not undone: ${namesOf(standing)}.`]),
                ...doubt.map((card) => `${calledBy(card)} may still be ${stands}.`),
                remedies.join(' '),
              ]
              const [head] = about
              const alone = about.length === 1 ? head : undefined
              const detail = about.map(({ failure }) => failure.message).join(' ')
              return {
                failure: { ...first.failure, code: alone?.failure.code ?? 'group_undo_incomplete', message: lines.join(' '), detail },
                at: alone?.label ?? null,
                stale: true,
                lines,
              }
            }
            tell(
              notice(failures, cameBack, still, doubtful, retry),
              outlives ? notice(refused, [], still.filter((target) => finished.includes(target.position)), [], []) : undefined,
            )
          } else if (one) {
            const here = saidHere(first.failure, first.label)
            tell({ failure: { ...here, message: [...cameBack, said(here.message)].join(' ') }, at: first.label })
          } else {
            const notice = (about: typeof failures, lead: readonly string[]): Refusal => ({
              failure: {
                code: 'group_undo_incomplete',
                message: [...lead, ...about.map(({ label, failure }) => placed(label, saidHere(failure, label).message))].join(' '),
                detail: about.some(({ failure }) => pageRemedy(failure) !== null) ? about.map(({ failure }) => failure.message).join(' ') : undefined,
              },
              at: null,
              stale: about.some(({ failure }) => STALE_CODES.has(failure.code)),
            })
            tell(notice(failures, cameBack), outlives ? notice(refused, []) : undefined)
          }
        })
        .catch((err: unknown) => tell({ failure: describeFailure(err), at: receipt.label }))
    },
    [putBack, bringBack, count, commitReceipts],
  )

  /* A PRESS OF U. It targets the receipt standing when it is pressed. An answer still waiting to be sent is taken back
     there and then, and nothing is sent for it. Otherwise it waits behind the writes ahead of it and says so at once: on
     the receipt's own Undo while the tray draws it, else in a toast. A reversal already out or waiting takes a second press
     for nothing (`docs/specs/undo.md` section 10). The receipt is read again when its turn comes, and a press whose
     receipt is gone sends nothing. */
  const undo = useCallback(
    (receipt: Receipt) => {
      if (loadingRef.current) return
      const save = receipt.save
      if (save !== undefined && saves.takeBack(save)) {
        commitReceipts((held) => held.filter((standing) => standing.key !== receipt.key))
        if (save.press.sitting === sitting) count(receipt.counts, -save.positions.length)
        bringBack(save.positions, false)
        if (checking?.save === save) leaveGroup()
        setHolding(saves.held())
        return
      }
      if (writeOut(LINE) === 'undo' || undoIsWaiting()) return
      const ahead = writeOut(LINE) ?? (writesInLine(LINE) > 0 ? 'answer' : null)
      if (ahead !== null) {
        setQueued({ key: receipt.key, ahead })
        if (receiptsRef.current[0]?.key !== receipt.key) toast({ kind: 'status', icon: 'queued', title: sayQueued(ahead), body: receipt.label })
      }
      reversingRef.current = true
      setReversing(true)
      const mark = presses.current
      const job = queueWrite(
        async () => {
          undoWaiting.current = null
          setQueued(null)
          try {
            /* An answer the store refused has nothing to take back. One it did not confirm may stand, and its receipt is
               gone, so the dropped press is said. */
            if (save !== undefined && save.outcome !== null && save.outcome.kind !== 'saved') {
              if (save.outcome.kind === 'unconfirmed') {
                toast({ kind: 'refusal', tone: 'warn', title: 'The Undo was not sent', body: `If it saved, it still stands. Check ${receipt.label} in Inventory.`, keep: true })
              }
              return
            }
            const standing = receiptsRef.current.find((held) => held.key === receipt.key && held.undoable)
            /* The card comes back under him where this reversal waited its turn, or where he has pressed past it since. */
            if (standing !== undefined) await undoNow(standing, () => ahead !== null || presses.current !== mark, mark)
          } finally {
            reversingRef.current = false
            setReversing(false)
          }
        },
        { screen: LINE, what: 'undo' },
      )
      if (ahead !== null) undoWaiting.current = job
    },
    [undoNow, undoIsWaiting, sitting, checking, count, bringBack, leaveGroup, commitReceipts],
  )

  /* The group write: one route call, after the saves before it. Its cards leave the screen at the press, and the check
   * stays up, drawn as pressed, until the store answers or the person leaves it. */
  const answerGroup = useCallback(() => {
    if (loadingRef.current || undoHolds() || checking !== null) return
    const offer = groupOffer
    if (offer === null || rows === null) return
    const clarified = offer.facts.length > 0
    const sent = clarified ? offer.members.filter(({ row }) => !leftOut.has(row.entry.position)) : offer.members
    if (sent.length === 0 || sent.some(({ row }) => unread(row.entry.position))) return

    const positions = new Set(sent.map(({ row }) => row.entry.position))
    const labels = new Map(sent.map(({ row }) => [row.entry.position, row.entry.label]))
    const aims = new Map(sent.map(({ row }) => [row.entry.position, cardAim(row.entry)]))
    const names = new Map(sent.map(({ row, listing }) => [row.entry.position, listing.name]))
    const dropped = rows.filter((row) => positions.has(row.entry.position))
    const labelFor = (cards: number, reason: string | null) =>
      clarified ? `${nounCount(cards, 'card')}: ${offer.facts.map(factText).join(', ')}` : `${cards} cards: ${reasonLabel(reason ?? '')}`
    const receipt: Receipt = {
      key: [...positions].join('+'),
      reverse: undoAnswer,
      targets: sent.map(({ row }) => ({
        ...cardAim(row.entry),
        position: row.entry.position,
        label: row.entry.label,
        name: names.get(row.entry.position) ?? null,
      })),
      label: labelFor(positions.size, offer.reason),
      dropped,
      said: 'Saving',
      group: true,
      leftOut: clarified ? leftOut : undefined,
      counts: 'answered',
      undoable: true,
    }

    const save = takePress(
      {
        rows: dropped,
        receipt,
        onCard: false,
        leftOut: clarified ? leftOut : NO_CARDS,
        landed: (result) => {
          const written = result as Awaited<ReturnType<typeof answerReviewGroup>>
          const byPosition = new Map(written.results.map((member) => [member.position, member]))
          const gone = dropped.filter((row) => {
            const member = byPosition.get(row.entry.position)
            if (member === undefined) return false
            return row.queue === 'review' ? member.review_cleared : member.parked_cleared
          })
          if (gone.length === 0) return { gone, receipt: null }
          return {
            gone,
            /* UX-205: the receipt is unconditional, as it is for a single answer. Undo still needs EVERY member
               reversible: a partial undo would leave the group split between two states. */
            receipt: {
              ...receipt,
              targets: written.results.map((member) => ({
                ...cardAim({ box: member.box, index: member.index, cid: aims.get(member.position)?.cid }),
                position: member.position,
                label: labels.get(member.position) ?? member.position,
                name: member.name ?? names.get(member.position) ?? null,
              })),
              label: labelFor(written.count, written.reason),
              dropped: gone,
              said: written.count === 1 ? 'Answered 1 card' : `Answered all ${written.count} together`,
              undoable: written.results.every((member) => member.restores_to !== null),
            },
          }
        },
        /* A refused group wrote nothing, so every card stays. */
        refused: (outcome, away) => {
          const refusal = unsavedRefusal(outcome, null, `${positions.size} cards`, 'group answer', 'answer the cards again', away)
          return { back: true, refusal: { ...refusal, ...(outcome.kind === 'refused' ? saidStale(describeFailure(outcome.error)) : {}) } }
        },
      },
      [...positions],
      'answer',
      () =>
        answerReviewGroup(
          sent.map(({ row, listing }) => ({ ...cardAim(row.entry), sku: listing.sku, condition: listing.condition })),
          offer.facts,
        ),
      /* One refusal covers both a group already written and a card that never could be, so a lost one stays in doubt. */
      null,
    )
    setChecking({ offer, save })
  }, [groupOffer, leftOut, rows, checking, takePress, unread, undoHolds])

  const skip = useCallback(
    (row: Row) => {
      presses.current += 1
      setDeferred((prev) => [...prev.filter((key) => key !== row.key), row.key])
      setFront((prev) => prev.filter((position) => position !== row.entry.position))
      count('skipped', 1)
    },
    [count],
  )

  const clearSkips = useCallback(() => setDeferred([]), [])
  /* A RELOAD READS THE STORE'S NEWEST WORD, so it waits for the saves pressed before it and says so. */
  const reread = useCallback(() => {
    if (reloadWaiting.current) return
    if (writesInLine(LINE) === 0) {
      setReloads((n) => n + 1)
      return
    }
    reloadWaiting.current = true
    setReloadWaits(writeOut(LINE) ?? 'answer')
    void saves.turn().then(() => {
      reloadWaiting.current = false
      setReloadWaits(null)
      setReloads((n) => n + 1)
    })
  }, [])
  /* His own Reload also takes the notices off. A read that the screen asks for itself leaves them standing. */
  const reload = useCallback(() => {
    setRefusal((prev) => (prev?.load === true ? prev : null))
    setReasons(new Map())
    setFront([])
    reread()
  }, [reread])
  /* Stable, because the sheet re-previews whenever `open` goes true and a new identity for
     either prop would be a second reading of the store on the same opening. */
  const closeRecheck = useCallback(() => setRecheckOpen(false), [])

  /* D77: the export's rows, unasked for a zero-candidate card and on `L` for one with rows. */
  const looking = current !== null && lookingAt === current.key
  const showCatalog = current !== null && (current.entry.candidates.length === 0 || looking)
  const lookupFor = showCatalog ? current : null
  const lookupKey = lookupFor === null ? '' : lookupFor.key
  /* The rows on screen are the card's own, read here or ahead of it. */
  const lookup = found?.key === lookupKey ? found.answer : (ahead.current.get(lookupKey)?.got ?? null)
  useEffect(() => {
    setFound(null)
    setLookupFailed(null)
    setTyped('')
    setLookupDone(null)
    if (lookupFor === null) return
    let canceled = false
    const early = ahead.current.get(lookupKey)
    if (early?.got != null) {
      setFound({ key: lookupKey, answer: early.got })
      setLookupDone(lookupKey)
      return
    }
    void (early?.asked ?? reviewCatalog(lookupFor.entry.box, lookupFor.entry.index, ''))
      .then((answer) => {
        if (!canceled) setFound({ key: lookupKey, answer })
      })
      .catch((err: unknown) => {
        if (!canceled) setLookupFailed(describeFailure(err))
      })
      .finally(() => {
        if (!canceled) setLookupDone(lookupKey)
      })
    return () => {
      canceled = true
    }
    // `lookupKey` rather than the row object, which is rebuilt on every read; `looking` is
    // the second dependency because pressing L does not change the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupKey, looking])

  /* The export's rows for the next two cards that offer none, asked before he gets there. */
  useEffect(() => {
    const near = worklist.slice(0, 3)
    for (const key of ahead.current.keys()) if (!near.some((row) => row.key === key)) ahead.current.delete(key)
    for (const { key, entry } of near.slice(1)) {
      if (entry.candidates.length > 0 || entry.box < 1 || ahead.current.has(key)) continue
      const asked = reviewCatalog(entry.box, entry.index, '')
      const early: AheadRows = { asked, got: null }
      ahead.current.set(key, early)
      /* A read that failed is asked again, and said, when the card is up. */
      void asked
        .then((answer) => {
          early.got = answer
        })
        .catch(() => ahead.current.delete(key))
    }
  }, [worklist])

  const searchCatalog = useCallback(
    (query: string) => {
      if (current === null) return
      setLookupFailed(null)
      void reviewCatalog(current.entry.box, current.entry.index, query)
        .then((answer) => setFound({ key: current.key, answer }))
        .catch((err: unknown) => setLookupFailed(describeFailure(err)))
    },
    [current],
  )

  /* The well's width says which file the card is drawn from, for it and for the look-ahead. */
  const [well, setWell] = useState<HTMLDivElement | null>(null)
  const photoWidth = usePhotoWidth(well)

  /* The next two cards' photographs, fetched while this one is judged (D28), so a new card is drawn whole. By name when
     the entry carries one, exactly as `QueuePhoto` renders it, or the prefetch warms a URL nothing asks for. */
  const warm = useRef(new Map<string, HTMLImageElement>())
  useEffect(() => {
    if (photoWidth === null) return
    const [shown, ...next] = worklist.slice(0, 3).map(({ entry }) =>
      entry.box < 1 || entry.photo === null ? null : photoUrl(entry.box, entry.index, entry, null, photoWidth),
    )
    for (const [url, image] of warm.current) {
      if (url === shown || next.includes(url)) continue
      image.src = ''
      warm.current.delete(url)
    }
    for (const url of next) {
      if (url === null || warm.current.has(url)) continue
      const image = new Image()
      image.src = url
      warm.current.set(url, image)
    }
  }, [worklist, photoWidth])

  /* The key map. R and U are armed with no card on screen; the group state and the close
   * panel own the keyboard while they are up; the digits read whichever list is drawn. A screen
   * key, so it is silent under the Runs and re-check sheets and the queue drawer. */
  /* THE KEYBOARD, BUILT EVERY RENDER AND REGISTERED ONCE.
   *
   * It used to be built INSIDE an effect keyed on sixteen values, so every one of them
   * swapped the window listener — and between a state change and the effect that follows it,
   * the listener on the window still closed over the PREVIOUS values. A digit pressed in that
   * gap (measured: about one run in four, right after the catalog rows paint) read the old
   * candidate list, found nothing at that position, and returned. No answer, no refusal, no
   * mark on screen: the press was swallowed. On the screen the operator spends the most hours
   * in, answering one card per keystroke, a silently dropped answer is the worst failure this
   * component has.
   *
   * So the handler is an ordinary function created during render — it closes over this
   * render's values by construction — and `useScreenKeys` carries the newest one to a listener
   * that is registered exactly once. */
  const shownOffer = checking?.offer ?? groupOffer
  const onKeyDown = (event: KeyboardEvent) => {
    if (loadingRef.current) return

    const key = event.key.toLowerCase()

    /* The close panel is a layer of this screen's own, so only its own keys are heard under it. */
    if (closing && current !== null) {
      if (key === 'escape') {
        event.preventDefault()
        setClosing(false)
        return
      }
      const pick = Number(key)
      const chosen = CLOSE_CHOICES[pick - 1]
      if (Number.isInteger(pick) && chosen !== undefined) {
        event.preventDefault()
        /* A held key is one press. */
        if (!event.repeat) closeCard(current, chosen.choice)
      }
      return
    }

    if (key === RELOAD_KEY) {
      event.preventDefault()
      reload()
      return
    }

    if (grouping && shownOffer !== null) {
      if (key === 'enter') {
        /* A focused press that is not the answer does its own act, and a held key writes nothing: no press skips the
           check. */
        const press = event.target instanceof Element ? event.target.closest('button, a') : null
        if (press !== null && !press.classList.contains('review-group-confirm')) return
        event.preventDefault()
        if (!event.repeat) answerGroup()
        return
      }
      if (key === 'escape') {
        event.preventDefault()
        leaveGroup()
        return
      }
      return
    }

    if (key === GROUP_KEY && groupOffer !== null) {
      event.preventDefault()
      openGroup()
      return
    }

    if (current === null) return

    if (key === CLOSE_KEY) {
      event.preventDefault()
      /* The panel would cover the words that say why its choices wait. */
      setClosing(!undoHolds())
      return
    }

    if (key === LOOKUP_KEY && current.entry.candidates.length > 0) {
      event.preventDefault()
      setLookingAt(looking ? null : current.key)
      return
    }

    if (key === 'escape' && looking) {
      event.preventDefault()
      setLookingAt(null)
      return
    }

    if (key === SKIP_KEY) {
      event.preventDefault()
      skip(current)
      return
    }

    if (key === CLEAR_KEY && allSkipped) {
      event.preventDefault()
      clearSkips()
      return
    }

    const digit = Number(key)
    if (!Number.isInteger(digit) || digit < 1 || digit > MAX_KEYED_CANDIDATES) return
    /* A digit counts the listings left: a ruled-out one has no key. */
    const candidate = showCatalog ? (lookup?.rows ?? [])[digit - 1] : liveRows(current, factsOn(current))[digit - 1]
    if (candidate === undefined) return
    event.preventDefault()
    /* A held key is one press, or it would answer card after card unseen. */
    if (!event.repeat) answer(current, candidate, showCatalog)
  }


  useScreenKeys(onKeyDown, { ownLayer: '.review-close' })

  /* THE SHARED HOOK (`docs/specs/undo.md` §11.3, UN-10) — the newest receipt that IS undoable,
   * never merely the newest receipt (`receipts[0]` alone once let `U` try to reverse a receipt
   * whose own row draws no `Undo`, which is the "why did U do nothing" gap `#/inventory` and
   * `#/orders` already closed). A queue still loading takes `U` with it. */
  useUndoHotkey(() => {
    if (loadingRef.current) return null
    const newest = receiptsRef.current.find((receipt) => receipt.undoable)
    return newest === undefined ? null : () => undo(newest)
  }, '.review-rail') // The queue drawer is this screen's own layer for `U`: it draws the receipt `U` takes back.

  const counts = useMemo(() => {
    if (onScreen === null) return null
    return {
      review: onScreen.filter((row) => row.queue === 'review').length,
      parked: onScreen.filter((row) => row.queue === 'parked').length,
    }
  }, [onScreen])

  /* NO CLOCK (UN-5, `docs/specs/undo.md` §11.1 — the Opus review round, finding #14): the
   * tray used to drain the newest receipt off screen after twenty seconds, with a draining
   * bar drawn for the wait — the one remaining clock on this screen. The newest receipt now
   * stays exactly the way `Inventory.tsx` and `Orders.tsx` already keep theirs: until a
   * NEWER one replaces it, by rank, never by a timer. */
  const trayReceipt = receipts[0] ?? null

  /* The reason lens, in a FIXED order: by label, so a chip the operator reaches for by
   * position stays where it was after every answer. Only the count badge moves. */
  const shape = useMemo(() => {
    const tallies = new Map<string, number>()
    for (const row of everyone) tallies.set(row.entry.reason, (tallies.get(row.entry.reason) ?? 0) + 1)
    return [...tallies].sort((a, b) => reasonLabel(a[0]).localeCompare(reasonLabel(b[0])) || a[0].localeCompare(b[0]))
  }, [everyone])
  /* THE LENS KEEPS ITS ROOM (D313): once two reasons drew it, an answer that leaves one reason moves no row up. */
  const [lensStood, setLensStood] = useState(false)
  if ((shape.length > 1 || tie) && !lensStood) setLensStood(true)
  const lens = shape.length > 1 || reasonFilter !== null || tie || (lensStood && everyone.length > 0)
  /* The reason lens is the kit's one filter control (filters-are-one-kit-control): one facet, one pick. */
  const reasonFacets = useMemo<FilterFacet[]>(
    () => [{ key: 'reason', label: 'Reason', multiple: false, options: shape.map(([reason, n]) => ({ value: reason, label: reasonLabel(reason), text: reasonLabel(reason), count: n })) }],
    [shape],
  )

  /* How far the facts in force have got: cards left one listing, and cards left fewer but more than one. */
  const tied = everyone.filter((row) => factable(row) && row.entry.candidates.length > 1)
  const reach = tied.map((row) => ({ left: liveRows(row, factsOn(row)).length, of: row.entry.candidates.length }))
  const ready = reach.filter(({ left }) => left === 1).length
  const narrowed = reach.filter(({ left, of }) => left > 1 && left < of).length

  const done = tally.answered + tally.closed
  const total = everyone.length + done
  const progress = total === 0 ? 0 : Math.min(1, done / total)
  const disabled = loading
  const activity = loading ? 'Reading the queues…' : null
  /* What answers wait for while an Undo is waiting or out. */
  const undoWaits = reversing ? sayQueued(queued?.ahead ?? 'undo') : null
  /* The first read is out. A save's notice told on arrival waits for the queues, so it takes no place of the loading card. */
  const reading = loading && rows === null && refusal?.load !== true
  const shownRefusal = (current === null ? undefined : reasons.get(current.entry.position)) ?? refusal
  const dismissRefusal = () => {
    if (current !== null && reasons.has(current.entry.position)) {
      setReasons((prev) => new Map([...prev].filter(([position]) => position !== current.entry.position)))
    } else setRefusal(null)
  }
  const checkUp = grouping && shownOffer !== null && (current !== null || checking !== null)

  /* A REFUSAL IS SEEN WHERE THE PRESS WAS MADE. Below 900 the tray sits under every candidate row, so a refusal that
     answers the press just made, on the card still up (`answers`), is scrolled into view. So is one that carries
     take-offs, on any card and again when Review draws it anew: its answer was not saved, and its presses stand nowhere
     else (D252). Any other moves nothing: he is on a later card, and a scroll would take it from under his finger. It
     lies over what is under the tray, never over the controls above, so the notice is what is scrolled to and not the
     tray's own slot. The phone's tray is already stuck in view and stays as it is.
     A refused card comes back and its catalog is read again, so the rows land after the refusal and push the tray down:
     the scroll is made again when they have landed, and then no more for that refusal. */
  const catalogComing = showCatalog && lookupDone !== lookupKey
  const seenRefusals = useRef(new WeakSet<Refusal>())
  const trayRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const slot = trayRef.current
    if (shownRefusal === null || slot === null || seenRefusals.current.has(shownRefusal)) return
    if (!catalogComing) seenRefusals.current.add(shownRefusal)
    if (shownRefusal.answers !== presses.current && !carriesTakeOffs(shownRefusal)) return
    if (getComputedStyle(slot).position !== 'sticky') (slot.querySelector('.review-tray-over') ?? slot).scrollIntoView({ block: 'nearest' })
  }, [shownRefusal, catalogComing])

  const tray = (
    <Tray
      slot={trayRef}
      receipt={trayReceipt}
      refusal={shownRefusal}
      onUndo={undo}
      queued={queued}
      reversing={reversing}
      waiting={undoWaits ?? (checking === null ? groupWaits(trayReceipt) : null)}
      onReload={reload}
      onDismiss={dismissRefusal}
      allSkipped={allSkipped}
      onClearSkips={clearSkips}
      disabled={disabled}
    />
  )

  return (
    <Page
      className={['review', queueOpen ? 'is-queue-open' : '', lens ? 'review-pagehead has-lens' : 'review-pagehead'].filter(Boolean).join(' ')}
      icon="inbox"
      title="Review"
      /* NO HEADER DOOR (finding #10, the Opus review round, `docs/specs/undo.md` §11.12): the
         in-body Tray below already reserves its own row and moves nothing when it mounts
         (D313). A second, unreserved `PageUndo` here drew the same receipt twice and was the
         one pushing every row below it down 56px on the first answer of a session. Dropped. */
      lede={
        <span className="review-progress" aria-live="polite">
          <span className="review-progress-text bn-tnum">
            {reloadWaits !== null ? (
              <QueuedNote>{sayQueued(reloadWaits)}</QueuedNote>
            ) : rows === null ? (
              loading ? (
                'Reading the queues…'
              ) : (
                'The queues did not load.'
              )
            ) : total === 0 ? (
              toRead === null ? (
                'Counting the cards to read…'
              ) : toRead === 'unread' ? (
                'The cards to be read were not counted.'
              ) : toRead > 0 ? (
                stillToRead(toRead)
              ) : (
                'Nothing is waiting.'
              )
            ) : (
              /* UX-256: one count of the sitting. The total is what still waits (`everyone.length`, the Queue
                 button's own badge) plus what this sitting has answered or closed. */
              <>
                Progress <strong>{done}</strong> of <strong>{total}</strong>
              </>
            )}
            {counts !== null && counts.parked > 0 ? <span className="review-progress-parked">{counts.parked} parked</span> : null}
            {total > 0 && rows !== null && everyone.length === 0 && typeof toRead === 'number' && toRead > 0 ? (
              <span className="review-progress-parked">{toRead.toLocaleString('en-US')} to be read</span>
            ) : null}
          </span>
          {total === 0 ? null : (
            <span className="bn-progress review-progress-bar" aria-hidden="true">
              <span style={{ width: `${Math.round(progress * 100)}%` }} />
            </span>
          )}
        </span>
      }
      actions={
        <>
          {groupOffer === null || grouping ? null : (
            <Button icon="layers" kbd={GROUP_KEY_LABEL} onClick={openGroup} disabled={disabled}>
              Answer all {groupOffer.members.length} together
            </Button>
          )}
          {/* The header rule (owner, 2026-09-24): one worded primary. "Answer all N
              together" is it, when a group offer is on screen — the rest are icons. NOT
              THE RELOAD BESIDE IT: one re-fetches these two queues, this one asks the
              pipeline to look at every waiting card again. Same icon vocabulary word would
              make them read as one control, so the tooltip keeps the fuller sentence. */}
          <IconButton icon="wand" label="Re-Check Every Waiting Card" onClick={() => setRecheckOpen(true)} disabled={disabled} className="review-recheck-open" />
          {/* The kit's own reload control (D288), with its internal 'r' hotkey
              OFF: this screen wires RELOAD_KEY into the same switch every other key rides,
              because a second listener would fire the read twice. */}
          <ReloadButton onReload={reload} busy={reloadWaits !== null ? 'queued' : disabled} label="Reload the Queue" hotkey={false} className="review-reload" />
          {/* D291: past runs, and every other Runs capability, behind one link. */}
          <IconButton icon="history" label="Past Runs" onClick={() => openRuns(false)} className="review-runs-open" />
          {/* HELD WHILE THE QUEUES LOAD (D313): hidden at its own size, so the answer fills it and
              the buttons beside it stay put. */}
          {everyone.length === 0 && !(loading && rows === null) ? null : (
            <IconButton
              icon="list"
              label="Queue"
              /* The badge is aria-hidden (D313), so the count reaches a screen reader
                 through `name` only — the same pattern `kit/filters.tsx`'s own trigger
                 uses for its active-facet count. */
              name={`Queue, ${everyone.length}`}
              badge={everyone.length}
              onClick={() => setQueueOpen(true)}
              className="review-queue-toggle"
              style={loading && rows === null ? { visibility: 'hidden' } : undefined}
              inert={loading && rows === null}
              aria-expanded={queueOpen}
            />
          )}
        </>
      }
    >
      {/* THE SUMMARY BAND (D291, `docs/specs/identify-engine-pick.md` section 8): where the Identify strip stood. It holds its
          loaded size from the first paint, so nothing below it moves (D313). */}
      {pendingFailure === null ? null : (
        <Notice tone={failureTone(pendingFailure)} title={pendingFailure.message} code={pendingFailure.code} className="review-identify-refusal">
          The cards waiting to be read could not be counted, so the full list of them cannot be identified from here yet.
        </Notice>
      )}
      <ReviewBand
        waiting={pending}
        held={split.held}
        reviewKeys={onScreen === null ? null : onScreen.filter((row) => row.queue === 'review').map((row) => `${row.entry.box}/${row.entry.index}`)}
        rate={rate}
        unread={bandUnread}
        busy={spendBusy}
        waits={paidWaits}
        carried={carried === null ? null : carried.keys}
        onRead={identifyNow}
        onSetup={() => openRuns(true)}
        onOpenRuns={() => openRuns(false)}
      />

      {!lens ? null : (
        <div className="review-filters">
          <FilterBar
            label="Work one reason at a time"
            facets={reasonFacets}
            value={reasonFilter === null ? {} : { reason: [reasonFilter] }}
            onChange={(next) => setReasonFilter(next.reason?.[0] ?? null)}
            disabled={disabled}
            count={{ shown: worklist.length, total: everyone.length, noun: { one: 'card', many: 'cards' }, quietAtRest: true }}
            action={
              !tie ? undefined : (
                <FactFilter
                  label="Clarify"
                  ask="What do you know about the waiting cards?"
                  hint="Each choice rules out listings on cards that wait for review and whose readings agree. A card left with one listing is ready to answer. A card left with fewer, but still more than one, is narrowed. Nothing is written until you answer."
                  none="No choice would settle another card."
                  disabled={disabled}
                  groups={FACT_FIELDS.map(({ field, label }) => ({
                    label,
                    choices: offered
                      .filter((offer) => offer.field === field)
                      .map((offer) => ({
                        key: offer.value,
                        label: factText(offer),
                        note: <FactReach ready={offer.ready} narrowed={offer.narrowed} added={facts.length > 0} />,
                        onPick: () => addFact({ field: offer.field, value: offer.value }),
                      })),
                  })).filter((group) => group.choices.length > 0)}
                  facts={facts.map((fact) => ({
                    key: `${fact.field}:${fact.value}`,
                    lead: FACT_FIELDS.find(({ field }) => field === fact.field)?.label ?? '',
                    text: factText(fact),
                    onRemove: () => removeFact(fact),
                  }))}
                />
              )
            }
          />
          {ready === 0 && narrowed === 0 ? null : (
            <FilterCount
              shown={ready}
              total={tied.length}
              noun={{ one: 'card ready to answer', many: 'cards ready to answer' }}
              also={narrowed === 0 ? undefined : `${narrowed} narrowed`}
            />
          )}
        </div>
      )}

      {current === null && refusal !== null && !reading ? (
        <EmptyFrame className="review-lone">
          {/* With no queue read there is nothing to go back to, so the notice asks again and cannot be put away. */}
          <RefusalNotice refusal={refusal} onReload={reload} onDismiss={rows === null ? undefined : () => setRefusal(null)} disabled={disabled} />
        </EmptyFrame>
      ) : null}

      {rows === null && (refusal === null || reading) ? <LoadingCard /> : null}

      {rows !== null && worklist.length === 0 && !checkUp ? (
        everyone.length === 0 ? (
          <Done
            toRead={toRead}
            waiting={split}
            tally={tally}
            startedAt={startedAt.current}
            receipts={receipts}
            onUndo={undo}
            disabled={disabled}
            reversing={reversing}
            queued={queued}
            onRead={(keys) => openRuns(true, null, keys)}
            onOpenRuns={() => openRuns(false)}
          />
        ) : (
          <EmptyFrame as="section" className="review-lone bn-panel">
            <EmptyState
              icon="filter"
              title="Nothing waiting for this reason"
              body={`${everyone.length} other ${everyone.length === 1 ? 'card is' : 'cards are'} still queued behind the filter. Nothing was written to them.`}
              actions={
                <Button variant="primary" icon="x" onClick={() => setReasonFilter(null)} disabled={disabled}>
                  Show every reason
                </Button>
              }
            />
          </EmptyFrame>
        )
      ) : null}

      <div className="review-body">
        {checkUp && shownOffer !== null ? (
          <GroupConfirm
            offer={shownOffer}
            leftOut={leftOut}
            onLeaveOut={toggleLeftOut}
            activity={activity}
            sending={checking === null ? undoWaits : isQueued(checking.save.job) ? sayQueued(writeOut(LINE) ?? 'answer') : ''}
            onConfirm={answerGroup}
            onLeave={leaveGroup}
            tray={tray}
          />
        ) : current === null ? null : (
          <Card
            row={current}
            facts={factsOn(current)}
            next={worklist[1] ?? null}
            phone={phone}
            activity={activity}
            photoAbsent={photoAbsent === current.key}
            onPhotoAbsent={() => setPhotoAbsent(current.key)}
            wellRef={setWell}
            photoWidth={photoWidth}
            onChoose={(candidate) => answer(current, candidate)}
            onSkip={() => skip(current)}
            lookup={lookup}
            lookupFailed={lookupFailed}
            typed={typed}
            onTyped={setTyped}
            onSearch={() => searchCatalog(typed)}
            onChooseCatalog={(row) => answer(current, row, true)}
            showCatalog={showCatalog}
            looking={looking}
            onLookup={() => setLookingAt(looking ? null : current.key)}
            onClose={() => setClosing((up) => !up && !undoHolds())}
            closing={closing}
            onCloseChoice={(choice) => closeCard(current, choice)}
            tray={tray}
          />
        )}

        {everyone.length === 0 ? null : (
          <>
            {queueOpen ? <div ref={queueScrim} className="bn-scrim review-rail-scrim" onClick={() => setQueueOpen(false)} aria-hidden="true" /> : null}
            <Waiting
              open={queueOpen}
              scrim={queueScrim}
              rows={everyone}
              currentKey={current?.key ?? null}
              deferred={deferred}
              filter={reasonFilter}
              tally={tally}
              receipts={receipts}
              onUndo={undo}
              onClose={() => setQueueOpen(false)}
              disabled={disabled}
              reversing={reversing}
              queued={queued}
            />
          </>
        )}
      </div>

      <QueueRefresh open={recheckOpen} onClose={closeRecheck} onWrote={reread} onOpenRun={openOneRun} />

      {/* D291: every Runs capability, reachable from here. Mounted only
          while open (`Sheet`'s own `useLeave`), so its GET /boxes and GET /pipeline/runs
          reads happen only when the operator is looking at it. */}
      <Sheet open={runsOpen} onClose={closeRuns} title="Runs" icon="history" className="review-runs-sheet">
        <RunsContent compose={runsCompose} run={runsRun} keys={runsKeys} onLeave={closeRuns} />
      </Sheet>
    </Page>
  )
}

// ------------------------------------------------------------------------------ the tray

/* What just happened, drawn in a reserved slot under the actions so nothing above it moves:
 * the newest receipt with its undo, a refusal with its remedy, the end of the skip loop. */
function Tray({
  slot,
  receipt,
  refusal,
  onUndo,
  queued,
  reversing,
  waiting,
  onReload,
  onDismiss,
  allSkipped,
  onClearSkips,
  disabled,
}: {
  slot: RefObject<HTMLDivElement | null>
  receipt: Receipt | null
  refusal: Refusal | null
  onUndo: (receipt: Receipt) => void
  /** The Undo press waiting behind a write: its receipt's key, and what it waits for. */
  queued: { readonly key: string; readonly ahead: string } | null
  reversing: boolean
  /** The words of a press on this receipt that waits its turn. */
  waiting: string | null
  onReload: () => void
  onDismiss: () => void
  allSkipped: boolean
  onClearSkips: () => void
  disabled: boolean
}) {
  return (
    <div className="review-tray" ref={slot}>
      {refusal === null ? null : (
        <div className="review-tray-over">
          <RefusalNotice refusal={refusal} onReload={onReload} onDismiss={onDismiss} disabled={disabled} />
        </div>
      )}
      <div className="review-tray-held">
        {!allSkipped ? null : (
          <Notice tone="info" title="Every waiting card has been skipped" className="review-tray-notice">
            Skipping again only moves this one behind the rest.{' '}
            {/* words="word-only-control" (rule 5): a press inside a sentence. */}
            <Button size="sm" variant="quiet" kbd={CLEAR_KEY_LABEL} onClick={onClearSkips} disabled={disabled} words="word-only-control">
              Clear skips
            </Button>
          </Notice>
        )}
        {receipt === null ? null : (
          <div className={receipt.stopped === true ? 'bn-receipt review-note review-receipt is-stopped' : 'bn-receipt review-note review-receipt'} role="status" key={receipt.key}>
            {/* A STOPPED UNDO IS NOT A COMPLETED ACT, so it takes no check. */}
            <Icon name={receiptIcon(receipt)} size={16} className="review-receipt-icon" />
            <span className="review-receipt-text">
              <span className="review-receipt-said">{receipt.said}</span>
              <span className="review-receipt-label">{receipt.label}</span>
              {/* UX-255: the outcome, as a description beside the one act-verb — never a
                  second verb competing with "Closed". */}
              {receipt.outcome === undefined ? null : <span className="review-receipt-outcome">{receipt.outcome}</span>}
              {/* THE WORDS OF A QUEUED UNDO (D329), inside the text span that already takes the row's spare width: the Undo keeps its
                  place (D313), and the label gives way before the words do. */}
              {queued?.key === receipt.key && receipt.undoable ? (
                <QueuedNote id="review-queued-note">{sayQueued(queued.ahead)}</QueuedNote>
              ) : waiting === null ? null : (
                <QueuedNote>{waiting}</QueuedNote>
              )}
            </span>
            {/* NO CLOCK (UN-5): the drain bar is gone, because this row does not fade with a
                toast and there is no window left for it to count down. */}
            {!receipt.undoable ? null : (
              <IconButton
                icon="undo"
                label="Undo"
                size="sm"
                kbd={UNDO_KEY_LABEL}
                /* The older receipt draws its Undo in this place, so the second click of a double press takes nothing back. */
                onClick={(event) => {
                  if (event.detail <= 1) onUndo(receipt)
                }}
                busy={queued?.key === receipt.key ? 'queued' : false}
                disabled={queued?.key !== receipt.key && (disabled || (reversing && !unsent(receipt)))}
                aria-describedby={queued?.key === receipt.key ? 'review-queued-note' : undefined}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function RefusalNotice({ refusal, onReload, onDismiss, disabled }: { refusal: Refusal; onReload: () => void; onDismiss?: () => void; disabled: boolean }) {
  const stale = refusal.stale ?? STALE_CODES.has(refusal.failure.code)
  const answered = useTakeOffAnswered()
  const parts = refusal.parts ?? [refusal]
  /* One line for each listing, with the newest offer of it. */
  const offers = [...new Map(parts.flatMap((part) => takeOffsOf(part.failure)).map((offer) => [offer.sku, offer])).values()]
  const offersOf = (part: Refusal) => offers.filter((offer) => takeOffsOf(part.failure).some((own) => own.sku === offer.sku))
  const takenParts = parts.filter((part) => answered(offersOf(part)))
  const said = (message: string) => {
    const part = parts.find((held) => held.failure.message === message)
    const own = part === undefined ? [] : offersOf(part)
    /* One notice says the sentence that follows a press once, on the first line that a press took down. */
    return own.length === 0 ? message : <TakeOffSaid offers={own} silent={part !== takenParts[0]}>{message}</TakeOffSaid>
  }
  /* A sentence that a press took down stays with the server's words. */
  const taken = takenParts.map((part) => part.failure.message)
  const detail =
    taken.length === 0
      ? refusal.failure.detail
      : [...new Set([...taken, refusal.failure.detail])].map((words) => (words === undefined ? null : <div key={words}>{words}</div>))
  const title =
    refusal.lines === undefined ? (
      said(refusal.failure.message)
    ) : (
      <span className="review-refusal-lines">
        {refusal.lines.map((line, at) => (
          <Fragment key={at}>
            {at === 0 ? null : ' '}
            <span>{said(line)}</span>
          </Fragment>
        ))}
      </span>
    )
  return (
    <Notice tone={failureTone(refusal.failure)} title={title} detail={detail} code={`${refusal.failure.code}${refusal.at === null ? '' : ` ${refusal.at}`}`} className="review-refusal review-note">
      {offers.map((offer) => (
        <OfferedTakeOff key={offer.sku} offer={offer} inNotice />
      ))}
      <span className="review-refusal-actions">
        {/* ICON-MAP (review): words, not an icon — this is the notice's own recovery, the
            one primary action beside Dismiss. words="only-primary" (rule 4). */}
        {stale || onDismiss === undefined ? (
          <Button size="sm" icon="refresh" kbd={RELOAD_KEY_LABEL} onClick={onReload} disabled={disabled} words="only-primary">
            {onDismiss === undefined ? 'Try Again' : 'Reload the Queue'}
          </Button>
        ) : null}
        {onDismiss === undefined ? null : <IconButton icon="x" label="Dismiss" size="sm" onClick={onDismiss} />}
      </span>
    </Notice>
  )
}

/* The session's receipts as compact rows. The newest carries the key; older ones are pressed. */
function receiptIcon(receipt: Receipt) {
  if (receipt.save !== undefined) return 'queued'
  return receipt.stopped === true ? 'info' : 'check'
}

/** A press the store has not been sent yet: its Undo takes it back there and then. */
function unsent(receipt: Receipt): boolean {
  return receipt.save !== undefined && isQueued(receipt.save.job)
}

/** A group answer depends on the saves before it, and says so while it waits. */
function groupWaits(receipt: Receipt | null): string | null {
  return receipt !== null && receipt.group === true && unsent(receipt) ? sayQueued(writeOut(LINE) ?? 'answer') : null
}

function SessionList({
  receipts,
  onUndo,
  disabled,
  reversing,
  queued,
  limit,
}: {
  receipts: readonly Receipt[]
  onUndo: (receipt: Receipt) => void
  disabled: boolean
  reversing: boolean
  /** The Undo press waiting behind a write, as the tray takes it. */
  queued: { readonly key: string; readonly ahead: string } | null
  limit?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const shown = limit === undefined || expanded ? receipts : receipts.slice(0, limit)
  const hidden = receipts.length - shown.length
  if (receipts.length === 0) return null
  return (
    <ul className="review-session-list">
      {shown.map((receipt, at) => (
        <li key={receipt.key} className="review-session-row">
          <Icon name={receiptIcon(receipt)} size={14} className="review-session-icon" />
          <span className="review-session-text">
            {/* A queued Undo's words take the act's line, so the row keeps its height. */}
            {queued?.key === receipt.key && receipt.undoable ? (
              <QueuedNote id="review-queued-row">{sayQueued(queued.ahead)}</QueuedNote>
            ) : (
              <span className="review-session-said">{receipt.said}</span>
            )}
            <span className="review-session-label">{receipt.label}</span>
            {receipt.outcome === undefined ? null : <span className="review-session-outcome">{receipt.outcome}</span>}
          </span>
          {!receipt.undoable ? null : (
            <IconButton
              icon="undo"
              label="Undo"
              size="sm"
              kbd={at === 0 ? UNDO_KEY_LABEL : undefined}
              /* The next row moves up under the second click of a double press. */
              onClick={(event) => {
                if (event.detail <= 1) onUndo(receipt)
              }}
              busy={queued?.key === receipt.key ? 'queued' : false}
              disabled={queued?.key !== receipt.key && (disabled || (reversing && !unsent(receipt)))}
              aria-describedby={queued?.key === receipt.key ? 'review-queued-row' : undefined}
            />
          )}
        </li>
      ))}
      {hidden > 0 ? (
        <li>
          <button type="button" className="review-session-more" onClick={() => setExpanded(true)}>
            {hidden} more
          </button>
        </li>
      ) : null}
    </ul>
  )
}

// ------------------------------------------------------------------------- the empty state

/** The cards still to be read: a count, `unread` where it was not read, null while it is on its way. */
type ToRead = number | 'unread' | null

/** The waiting cards as the server splits them: `keys` are free to read, and a read holds `held`. */
type WaitingSplit = { readonly keys: readonly string[]; readonly held: readonly string[] }
const NO_WAITING: WaitingSplit = { keys: [], held: [] }

function stillToRead(cards: number): string {
  return `${nounCount(cards, 'card')} ${cards === 1 ? 'is' : 'are'} still to be read.`
}

/* EMPTY QUEUES ARE NOT THE END OF THE WORK. "All caught up." stands only when no card is still to be read. While some
 * are, the primary press opens the place that quotes the read, and buys nothing itself (D291). A card a read holds is
 * not quoted, since the start refuses it: the quote is over the free ones, and with none free the press opens the runs. */
function Done({
  toRead,
  waiting,
  tally,
  startedAt,
  receipts,
  onUndo,
  disabled,
  reversing,
  queued,
  onRead,
  onOpenRuns,
}: {
  toRead: ToRead
  waiting: WaitingSplit
  tally: Tally
  startedAt: number
  receipts: readonly Receipt[]
  onUndo: (receipt: Receipt) => void
  disabled: boolean
  reversing: boolean
  queued: { readonly key: string; readonly ahead: string } | null
  /** Opens the composer, over `keys` alone, or over its own opening cards when null. */
  onRead: (keys: readonly string[] | null) => void
  /** Opens the runs sheet. */
  onOpenRuns: () => void
}) {
  const done = tally.answered + tally.closed
  const clear = toRead === 0
  const waits = typeof toRead === 'number' && toRead > 0
  const tallied =
    done === 0 ? null : (
      <>
        {`You answered ${tally.answered} ${tally.answered === 1 ? 'card' : 'cards'} in ${durationText(Date.now() - startedAt)}`}
        {tally.closed > 0 ? <span className="review-done-tally">{tally.closed} closed</span> : null}
        {tally.skipped > 0 ? <span className="review-done-tally">{tally.skipped} skipped</span> : null}.
      </>
    )
  const held = waits ? waiting.held.length : 0
  const allHeld = held > 0 && waiting.keys.length === 0
  const holds =
    held === 0
      ? ''
      : `${allHeld ? (held === 1 ? 'It is' : 'They are') : `${held.toLocaleString('en-US')} of them ${held === 1 ? 'is' : 'are'}`} in a read that has not ended. Past Runs shows whether it is still reading or has stopped. `
  const said = waits
    ? `${holds}${allHeld ? '' : 'A card has no price until it is read. A paid read starts only when you press it.'}`.trim()
    : toRead === 'unread'
      ? 'The cards to be read were not counted, so some may be waiting.'
      : done === 0
        ? 'When a run leaves a card in doubt, it lands here for one answer.'
        : null
  return (
    <EmptyFrame as="section" className={['review-done bn-panel', clear ? '' : 'is-waiting', toRead === null ? 'is-counting' : ''].filter(Boolean).join(' ')}>
      <EmptyState
        icon={clear ? 'check' : allHeld ? 'history' : waits ? 'zap' : 'info'}
        className="review-done-empty"
        title={clear ? 'All caught up.' : waits ? stillToRead(toRead) : toRead === 'unread' ? 'No card needs your answer.' : 'Counting the cards to read…'}
        body={
          <>
            {tallied}
            {tallied === null || said === null ? null : ' '}
            {said}
          </>
        }
        actions={
          <>
            {!waits ? null : allHeld ? (
              <Button variant="primary" size="lg" icon="history" iconRight="arrowRight" onClick={onOpenRuns}>
                Past Runs
              </Button>
            ) : (
              <Button variant="primary" size="lg" icon="zap" iconRight="arrowRight" onClick={() => onRead(held > 0 ? waiting.keys : null)}>
                Check the Cost to Read
              </Button>
            )}
            <Button variant={clear ? 'primary' : 'default'} size="lg" icon="tag" iconRight="arrowRight" onClick={() => (window.location.hash = '#/pricing')}>
              Price the Answers
            </Button>
            {/* The card has one press to the runs sheet. While a read holds cards it is named as the body names it:
                the primary above when all are held, this one when some are. */}
            {!waits ? (
              <Button size="lg" icon="play" onClick={onOpenRuns}>
                Run Another Box
              </Button>
            ) : held > 0 && !allHeld ? (
              <Button size="lg" icon="history" onClick={onOpenRuns}>
                Past Runs
              </Button>
            ) : null}
          </>
        }
      />
      {receipts.length === 0 ? null : (
        <div className="review-done-session">
          <div className="bn-rule">This session</div>
          <SessionList receipts={receipts} onUndo={onUndo} disabled={disabled} reversing={reversing} queued={queued} limit={3} />
        </div>
      )}
    </EmptyFrame>
  )
}

function LoadingCard() {
  return (
    <div className="review-body">
      <section className="review-card is-loading" aria-busy="true">
        <div className="review-stage">
          <div className="review-frame review-well" />
        </div>
        <div className="review-verdict">
          <Skeleton height={26} width="52%" />
          <Skeleton height={14} width="34%" style={{ marginTop: 8 }} />
          <Skeleton height={22} width="60%" style={{ marginTop: 18 }} />
          {/* The line above the answers keeps its room, so they do not move when the card lands. */}
          <div className="review-shared" style={{ marginTop: 20 }}>
            <div className="review-shared-card">
              <Skeleton height="var(--bn-fs-xl)" width="40%" />
            </div>
          </div>
          <div className="review-candidates">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="review-candidate-skeleton" />
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}

// ------------------------------------------------------------------------------ the group

/* A ruled-out listing at or past this price marks its photograph and its line. */
const DEAR_LISTING = 1000

/* A listing with no market price is unknown, never cheap (D9), so it ranks above every price. */
const UNPRICED = Number.MAX_VALUE
const riskOf = ({ market }: CandidateRow): number => priceOf(market) ?? UNPRICED

/** The listings a member's answer gives up, the riskiest first. */
function givenUp({ row, listing }: Member): CandidateRow[] {
  return row.entry.candidates.filter((one) => one !== listing).sort((a, b) => riskOf(b) - riskOf(a))
}

/** The price of the dearest listing that has one, or null. `rows` come riskiest first. */
const dearestPriced = (rows: readonly CandidateRow[]) => priceOf(rows.find((one) => priceOf(one.market) !== null)?.market)

/** What a copy risks: its riskiest ruled-out listing. */
function priceGivenUp(member: Member): number {
  const top = givenUp(member)[0]
  return top === undefined ? 0 : riskOf(top)
}

/** The sums over the copies a press answers. */
function sumsOf(answered: readonly Member[]) {
  const ruled = answered.flatMap(givenUp)
  return {
    cards: answered.length,
    total: answered.reduce((sum, { listing }) => sum + (priceOf(listing.market) ?? 0), 0),
    ruled: ruled.length,
    dearest: ruled.reduce((most, row) => Math.max(most, priceOf(row.market) ?? 0), 0),
    unpriced: ruled.filter((row) => priceOf(row.market) === null).length,
  }
}

/** What the clarifications decide, one line for each distinct card. `members` come riskiest first, so the lines do. */
function GroupCheck({ members, isOut }: { members: readonly Member[]; isOut: (row: Row) => boolean }) {
  const cards = new Map<string, Member[]>()
  for (const member of members) cards.set(member.listing.sku, [...(cards.get(member.listing.sku) ?? []), member])
  const kept = sumsOf(members.filter(({ row }) => !isOut(row)))
  /* Every copy answered is the longest the sums get, so their room is that. */
  const all = sumsOf(members)
  const unpricedWords = (sums: typeof all) => (sums.unpriced === 0 ? '' : `, ${sums.unpriced} with no market price`)
  const dearestWords = (sums: typeof all) => `, the dearest${sums.unpriced === 0 ? '' : ' of the rest'} `

  const lines = [...cards].flatMap(([sku, copies]): CheckLine[] => {
    const first = copies[0]
    if (first === undefined) return []
    const { listing } = first
    const answered = copies.filter(({ row }) => !isOut(row)).length
    const lost = givenUp(first)
    const top = lost[0]
    /* Where an unpriced listing takes the line, the dearest priced one is still said. */
    const alsoPriced = top === undefined || priceOf(top.market) !== null ? null : dearestPriced(lost)
    return [
      {
        key: sku,
        flag: answered === 0 ? 'out' : priceGivenUp(first) >= DEAR_LISTING ? 'warn' : undefined,
        /* A copy left out keeps every listing it had, so its line claims none ruled out. */
        instead: answered === 0 ? ['Stays in the queue', null] : undefined,
        cells: [
          listing.name,
          answered === 0 ? 'Left out' : answered === copies.length ? nounCount(answered, 'card') : `${answered} of ${copies.length}`,
          <>
            <CardLine set={listing.set} number={listing.number} condition={listing.condition} />
            <Money value={priceOf(listing.market)} />
          </>,
          top === undefined ? null : (
            <span className="review-check-out">
              {/* The named listing and its price are one line, so neither figure reads as the other's. */}
              <span className="review-check-top">
                <CardLine name={bareName(top) === bareName(listing) ? undefined : bareName(top)} set={top.set} condition={top.condition} />
                {priceOf(top.market) === null ? <span>no market price</span> : <Money value={priceOf(top.market)} />}
              </span>
              {lost.length > 1 ? (
                <span>
                  and {lost.length - 1} more
                  {alsoPriced === null ? null : (
                    <>
                      , up to <Money value={alsoPriced} />
                    </>
                  )}
                </span>
              ) : null}
            </span>
          ),
        ],
      },
    ]
  })

  return (
    <CheckTable
      label="What each card is answered as"
      summary={
        kept.cards === 0
          ? ['No card is answered', null]
          : [
              <>
                <strong>{nounCount(kept.cards, 'card')}</strong> answered, <Money value={kept.total} /> at market
              </>,
              <>
                <strong>{nounCount(kept.ruled, 'listing')}</strong> ruled out
                {unpricedWords(kept)}
                {kept.dearest === 0 ? null : (
                  <>
                    {dearestWords(kept)}
                    <Money value={kept.dearest} />
                  </>
                )}
              </>,
            ]
      }
      room={[
        `${nounCount(all.cards, 'card')} answered, ${moneyGrouped(all.total)} at market`,
        `${nounCount(all.ruled, 'listing')} ruled out${unpricedWords(all)}${all.dearest === 0 ? '' : `${dearestWords(all)}${moneyGrouped(all.dearest)}`}`,
      ]}
      heads={['Card', 'Copies', 'Answered as', 'Dearest ruled out']}
      lines={lines}
    />
  )
}

/** What a choice of the Clarify list adds. */
function FactReach({ ready, narrowed, added }: { ready: number; narrowed: number; added: boolean }) {
  return (
    <>
      {ready === 0 ? null : (
        <>
          {added ? '+' : ''}
          <strong>{ready}</strong> ready
        </>
      )}
      {ready > 0 && narrowed > 0 ? ', ' : ''}
      {narrowed === 0 ? '' : `${narrowed} narrowed`}
    </>
  )
}

/** The listing a group press answers its card with: the one row `answerGroup` sends. */
function GroupListing({ listing }: { listing: CandidateRow | undefined }) {
  if (listing === undefined) return null
  return (
    <span className="review-group-listing">
      <span className="review-group-name">{listing.name}</span>
      <span className="review-group-facts">
        <span className="review-group-number">{listing.number}</span>
        <span>{listing.condition}</span>
      </span>
      <span>{listing.set}</span>
    </span>
  )
}

function GroupConfirm({
  offer,
  leftOut,
  onLeaveOut,
  activity,
  sending,
  onConfirm,
  onLeave,
  tray,
}: {
  offer: GroupOffer
  leftOut: ReadonlySet<string>
  onLeaveOut: (position: string) => void
  activity: string | null
  /** Null while the answer can be pressed. Else the words of its wait, or nothing while it is out. */
  sending: string | null
  onConfirm: () => void
  onLeave: () => void
  tray: ReactNode
}) {
  const busy = activity !== null
  const [absent, setAbsent] = useState<ReadonlySet<string>>(new Set())
  const clarified = offer.facts.length > 0
  const isOut = (row: Row) => clarified && leftOut.has(row.entry.position)
  const kept = offer.members.filter(({ row }) => !isOut(row))
  /* Riskiest first under clarifications: the copy that gives up the dearest listing leads. */
  const members = clarified ? [...offer.members].sort((a, b) => priceGivenUp(b) - priceGivenUp(a)) : offer.members
  const answerWords = kept.length === 1 ? 'Answer 1 card' : `Answer all ${kept.length} together`
  const none = kept.length === 0
  const left = offer.members.length - kept.length
  const leftId = useId()
  const grade = gradeOf(offer.members[0]?.listing.condition ?? '')

  const decided = (
    <>
      With the listings your clarifications rule out set aside, each card has one listing left
      {grade === 'near mint' ? (
        <>
          , all <span className="review-claim">Near Mint</span>
        </>
      ) : null}
      . One press answers each card with that listing. If a clarification is wrong for a card, it is listed as the wrong
      card, so look at the photographs first.
    </>
  )

  return (
    <section className="review-group bn-anim-in" data-bn-owns-keys="">
      <header className="review-group-head">
        <div className="review-question">
          {/* THE GRADE IS NOT WHAT IS BEING ASKED, AND THE HEADLINE SAID IT WAS UNTIL
              2026-09-12. `Answer all 27 as Near Mint Foil?` put a word D137 fixes by rule
              where the question should be, and the operator read it as a claim they were
              being made to enter by hand: *"i also somehow had to still claim items in bulk
              that they're near mint rather than it being default."* The question is whether
              these cards are each their own single row; the grade is a property of the
              catalogue, and it is stated below as context rather than asked here. */}
          <h2 className="review-question-title">{none ? 'Every Card Is Left Out' : `${answerWords}?`}</h2>
          {/* The pipeline's own reason code (`set_ambiguous` and the like) is a debugging
              fact, not something a person doing this work needs to read or find — the
              sentence already says it in plain English, and a `title` is unreliable for a
              screen reader and unreachable by touch besides. Gone means gone; a raw code
              wanted for debugging belongs in a log, not in this markup. */}
          {clarified ? (
            <div className="review-check-facts">
              {offer.facts.map((fact) => (
                <Pill key={`${fact.field}:${fact.value}`} tone="accent">
                  {factText(fact)}
                </Pill>
              ))}
            </div>
          ) : (
            <p className="review-question-sub">{reasonLabel(offer.reason ?? '')}</p>
          )}
        </div>
        {clarified ? (
          /* With no card to answer it claims nothing, and keeps its room: the last Leave Out moves nothing. */
          <Slot as="p" className="review-sentence" show={!none} ghost={decided}>
            {decided}
          </Slot>
        ) : (
          <p className="review-sentence">
            Each card offers one row, for the same reason. One press answers each with its own row — the finish it was sorted and photographed as, all <span className="review-claim">Near Mint</span>, the catalog's only grade.
          </p>
        )}
        {/* WHAT THE PRESS IS NOT ANSWERING FOR. The group is a cluster rather than the whole
            worklist, so the operator has to be told the rest is still theirs — an unstated
            remainder reads as "the queue is done" and is the one way this control can
            mislead. Silent when it answers everything. */}
        {offer.left === 0 ? null : clarified ? (
          <p className="review-sentence review-group-left">
            {offer.left} other {offer.left === 1 ? 'card stays' : 'cards stay'} in the queue. Nothing is written to{' '}
            {offer.left === 1 ? 'it' : 'them'}.
          </p>
        ) : (
          <p className="review-sentence review-group-left">
            {offer.left} more {offer.left === 1 ? 'card is' : 'cards are'} still in this list and will not be
            answered — {offer.left === 1 ? 'it offers' : 'they offer'} a different row, grade or reason.
          </p>
        )}
      </header>

      <div className={clarified ? 'review-check-pair' : 'review-check-plain'}>
        {clarified ? <GroupCheck members={members} isOut={isOut} /> : null}
        <ul className="review-group-grid bn-well-dark">
          {members.map(({ row, listing }, at) => {
            const out = isOut(row)
            const lost = priceGivenUp({ row, listing })
            const dear = clarified && lost >= DEAR_LISTING
            /* A dear figure that is known is shown, even where an unpriced listing ranks above it. */
            const priced = dearestPriced(givenUp({ row, listing }))
            const figure = priced !== null && priced >= DEAR_LISTING ? priced : null
            return (
              <li
                key={row.key}
                className={clarified ? 'review-group-cell bn-stagger-item bn-flagged' : 'review-group-cell bn-stagger-item'}
                data-flag={out ? 'out' : dear ? 'warn' : undefined}
                style={{ '--i': at } as CSSProperties}
              >
                {row.entry.box < 1 ||
                row.entry.photo === null ||
                photoUrl(row.entry.box, row.entry.index, row.entry) === null ||
                absent.has(row.key) ? (
                  <span className="review-group-absent">
                    <Icon name="image" size={18} />
                    {absent.has(row.key) ? 'photo did not load' : 'no photo'}
                  </span>
                ) : (
                  <img
                    className="review-group-photo"
                    /* By name (D172); the slot route only for an entry with no cid. */
                    src={photoUrl(row.entry.box, row.entry.index, row.entry, null, 480) ?? undefined}
                    alt={`The card photographed at ${row.entry.label}`}
                    loading="lazy"
                    onError={() =>
                      setAbsent((prev) => {
                        const next = new Set(prev)
                        next.add(row.key)
                        return next
                      })
                    }
                  />
                )}
                {/* Every cell of a check holds room for a pill of one line. A taller pill makes its own cell's room,
                    so a left-out copy keeps its pill unseen and nothing moves. */}
                {!clarified ? null : (
                  <span className="review-group-dear">
                    {!dear ? null : figure === null ? (
                      <Pill tone="warn" size="sm" icon="alert" className={out ? 'bn-unseen' : ''} title="A listing ruled out for this copy has no market price">
                        Ruled out, no price
                      </Pill>
                    ) : (
                      <Pill
                        tone="warn"
                        size="sm"
                        icon="alert"
                        className={out ? 'bn-unseen' : ''}
                        title={
                          lost === UNPRICED
                            ? 'The dearest priced listing ruled out for this copy. Another has no market price'
                            : 'The dearest listing ruled out for this copy'
                        }
                      >
                        Ruled out <Money value={figure} />
                      </Pill>
                    )}
                  </span>
                )}
                <GroupListing listing={listing} />
                <span className="review-group-pos">
                  <PositionLabel label={row.entry.label} flow="run" />
                </span>
                {!clarified ? null : (
                  <Button
                    size="sm"
                    aria-pressed={out}
                    onClick={(event) => {
                      /* A double press is one press: its second click would put the copy back. */
                      if (event.detail < 2) onLeaveOut(row.entry.position)
                      /* A pointer press leaves no focus here: the next Enter is the answer's, not a second press that
                         puts the copy back. A keyboard press keeps its place. */
                      if (event.detail > 0) event.currentTarget.blur()
                    }}
                    disabled={busy || sending !== null}
                  >
                    {out ? 'Left Out' : 'Leave Out'}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      </div>

      <div className="review-group-bar">
        <button
          className="bn-btn bn-btn-primary bn-btn-lg review-group-confirm"
          type="button"
          onClick={onConfirm}
          disabled={busy || sending !== null || none}
          aria-describedby={none ? leftId : undefined}
        >
          <Icon name="check" size={16} />
          {none ? 'No Card to Answer' : answerWords}
          <Kbd>↵</Kbd>
        </button>
        <Button variant="ghost" size="lg" icon="arrowLeft" kbd="Esc" onClick={onLeave} disabled={busy}>
          One at a time
        </Button>
        {/* The words stand beside the press, where their arrival moves no photograph and no button. */}
        {!clarified ? null : (
          <Slot as="p" className="review-sentence review-group-left review-group-said" show={left > 0}>
            <span id={leftId}>
              {none
                ? 'Every card stays in the queue, with every listing it had.'
                : `${left} left out ${left === 1 ? 'stays' : 'stay'} in the queue, with every listing ${left === 1 ? 'it' : 'they'} had.`}
            </span>
          </Slot>
        )}
        {sending !== null && sending !== '' ? (
          <QueuedNote>{sending}</QueuedNote>
        ) : sending !== null || activity !== null ? (
          <Busy activity={activity ?? 'Writing…'} />
        ) : null}
      </div>

      {tray}
    </section>
  )
}

function Busy({ activity }: { activity: string }) {
  return (
    <span className="review-busy" role="status">
      <span className="review-spinner" aria-hidden="true" />
      {activity}
    </span>
  )
}

// ------------------------------------------------------------------------------- the card

type CardProps = {
  row: Row
  /** The clarifications that apply to this card. */
  facts: readonly ClarifyFact[]
  next: Row | null
  phone: boolean
  activity: string | null
  photoAbsent: boolean
  onPhotoAbsent: () => void
  wellRef: (well: HTMLDivElement | null) => void
  photoWidth: PhotoWidth | undefined | null
  onChoose: (candidate: CandidateRow) => void
  onSkip: () => void
  lookup: CatalogLookup | null
  lookupFailed: Failure | null
  typed: string
  onTyped: (text: string) => void
  onSearch: () => void
  onChooseCatalog: (row: CandidateRow) => void
  showCatalog: boolean
  looking: boolean
  onLookup: () => void
  onClose: () => void
  closing: boolean
  onCloseChoice: (choice: CloseChoice) => void
  tray: ReactNode
}

function Card({
  row,
  facts,
  next,
  phone,
  activity,
  photoAbsent,
  onPhotoAbsent,
  wellRef,
  photoWidth,
  onChoose,
  onSkip,
  lookup,
  lookupFailed,
  typed,
  onTyped,
  onSearch,
  onChooseCatalog,
  showCatalog,
  looking,
  onLookup,
  onClose,
  closing,
  onCloseChoice,
  tray,
}: CardProps) {
  const { entry } = row
  /* A claim can take the listing off a card that already waits for another reason, and that question stays.
     The two questions a claim raises say it in their own sentence. */
  const parts =
    entry.listing_off !== undefined && entry.reason !== 'claim_changed' && entry.reason !== 'game_changed'
      ? [...sentence(entry), say(' A claim on this card also changed, so its listing came off.')]
      : sentence(entry)
  const busy = activity !== null
  const claims = claimsOf(entry)
  /* THE LOOKUP'S ROWS ARE A READ, AND THE CANDIDATES STAND UNTIL THEY LAND (D313, class B). `Search`
     opens the lookup at once, but its rows are asked for when it opens; drawing the empty panel in
     the candidates' place changed the stage's height for the whole read and again when the rows
     arrived, so the actions under it moved twice. A card with no candidates has nothing to stand
     on and draws the panel at once. */
  const lookupHeld = showCatalog && lookup === null && lookupFailed === null && entry.candidates.length > 0
  /* The listings the facts leave. A digit counts these alone. */
  const live = entry.candidates.filter((candidate) => !isRuledOut(candidate, facts))
  const catalogDrawn = showCatalog && !lookupHeld
  const head = catalogDrawn ? null : sharedHead(entry.candidates)
  /* The one reason whose chips restated its own sentence was the finish disagreement, and
   * the sentence was hidden under them. That reason is retired, so every card draws its
   * sentence and nothing is conditional on which one it is. */
  const retired = isRetiredReason(entry.reason)

  return (
    <section className="review-card">
      <div className="review-stage">
        <Photo row={row} absent={photoAbsent} onAbsent={onPhotoAbsent} wellRef={wellRef} width={photoWidth} />
        <p className="review-next" title={next === null ? undefined : `${text(next.entry.read.name) ?? 'not identified'} ${priceText(next.entry.market)} ${reasonLabel(next.entry.reason)}`}>
          {next === null ? (
            <span className="review-next-empty">Last</span>
          ) : (
            <>
              <span className="review-next-label">Next</span>
              <span className="review-next-name">{text(next.entry.read.name) ?? 'not identified'}</span>
              {/* A dollar figure is the kit's `Money` (D221, mono); "no market price" is words. */}
              {priceOf(next.entry.market) === null ? (
                <span className="review-next-price bn-live-count bn-live-count-start">{priceText(next.entry.market)}</span>
              ) : (
                <Money className="review-next-price bn-live-count bn-live-count-start" value={priceOf(next.entry.market)} />
              )}
            </>
          )}
        </p>
      </div>

      <div className="review-verdict review-choice" key={row.key}>
        <div className="review-question">
          <h2 className="review-question-title" data-retired={retired ? 'true' : undefined}>
            {retired ? <Icon name="history" size={20} className="review-question-mark" /> : null}
            {questionFor(shownReason(entry))}
          </h2>
          {/* F5 verbiage cut: `name_disputed` shares its headline with `rarity_claim_mismatch`
              ("Mismatch?"), and its own reason label ("The read name matches no listing") only
              restated it a second time with no new fact — the mismatch paragraph below (the
              owner's F5 ruling, the "middle option" for this cut: keep the two names as data,
              "Mismatch: <read> / <listing>") is the one place that says WHICH two reads
              disagree. Every other reason keeps its label here. */}
          {entry.reason === 'name_disputed' && row.shadow === undefined ? null : (
            <p className="review-question-sub">
              {entry.reason === 'name_disputed' ? null : reasonLabel(shownReason(entry))}
              {row.shadow === undefined ? null : <Pill tone="warn">also {row.shadow}</Pill>}
            </p>
          )}
        </div>

        <Claims entry={entry} claims={claims} />

        <p className="review-sentence" data-retired={retired ? 'true' : undefined}>
          {parts.map((part, at) => {
            if (part.kind === 'text') return <span key={at}>{part.text}</span>
            if (part.kind === 'claim') {
              return (
                <span key={at} className="review-claim" title={part.raw === part.text ? undefined : part.raw}>
                  {part.text}
                </span>
              )
            }
            if (part.kind === 'name') return <span key={at}>{part.text}</span>
            return (
              <span key={at} className="review-value">
                {part.text}
              </span>
            )
          })}
        </p>

        {catalogDrawn ? (
          <CatalogPanel lookup={lookup} failed={lookupFailed} typed={typed} onTyped={onTyped} onSearch={onSearch} onChoose={onChooseCatalog} overruling={looking} busy={busy} unoffered={entry.reason === 'claim_changed' || entry.reason === 'game_changed'} />
        ) : (
          <>
            {/* Drawn above every card's listed answers, empty where the names differ, so this room is the same on each
                (D313). */}
            <div className="review-shared">
              <div className="review-shared-card" id="review-shared-card">
                {head === null ? null : (
                  <>
                    <span className="review-shared-name">{head.name}</span>
                    <span className="review-shared-meta">
                      {head.differs.set ? null : <span>{head.set}</span>}
                      {head.differs.number ? null : <span>{head.number}</span>}
                      {head.differs.condition ? null : <span className="review-shared-word">{head.condition}</span>}
                      {head.note === null ? null : <span className="review-shared-note">{head.note}</span>}
                    </span>
                  </>
                )}
              </div>
              <span className="review-price-word">Market</span>
            </div>
            <ul
              className="review-candidates"
              aria-busy={lookupHeld ? 'true' : undefined}
              aria-describedby={head === null ? undefined : 'review-shared-card'}
              inert={lookupHeld}
            >
              {entry.candidates.map((candidate, at) => {
                const ruledOut = !live.includes(candidate)
                return (
                  <li
                    key={`${candidate.sku}:${at}`}
                    className="bn-stagger-item"
                    style={{ '--i': at } as CSSProperties}
                    title={ruledOut ? 'Remove the clarification to choose this listing.' : undefined}
                  >
                    <CandidateButton
                      candidate={candidate}
                      at={live.indexOf(candidate)}
                      shared={head === null ? namesake(entry.candidates, candidate) : { differs: head.differs, said: true, note: null }}
                      tags={tagsFor(entry, claims, candidate)}
                      onChoose={() => onChoose(candidate)}
                      disabled={busy}
                      ruledOut={ruledOut}
                    />
                  </li>
                )
              })}
            </ul>
          </>
        )}

        <div className="review-actions">
          <Button variant="quiet" icon="chevronRight" kbd={SKIP_KEY_LABEL} className="review-action" onClick={onSkip} disabled={busy}>
            Skip
          </Button>
          {entry.candidates.length === 0 ? null : (
            <Button
              variant="quiet"
              icon={looking ? 'undo' : 'search'}
              kbd={looking ? 'Esc' : LOOKUP_KEY_LABEL}
              className="review-action"
              onClick={onLookup}
              disabled={busy}
              aria-expanded={looking}
            >
              {looking ? 'Back to listings' : 'Search'}
            </Button>
          )}
          {/* ICON-MAP (review): words at every width, including the phone — dropped
              `iconOnly` on purpose. `words="not-in-vocabulary"`: this "Close" means "close
              this question without answering it" (D37's stand-down umbrella), not the
              vocabulary's generic dismiss-a-panel sense the rule is written for. */}
          <Button
            variant="quiet"
            icon="x"
            kbd={phone ? undefined : CLOSE_KEY_LABEL}
            className="review-action review-action-close"
            onClick={onClose}
            disabled={busy}
            aria-expanded={closing}
            words="not-in-vocabulary"
          >
            Close
          </Button>
          {activity === null ? null : <Busy activity={activity} />}

          <ClosePanel open={closing} onChoice={onCloseChoice} onClose={onClose} disabled={busy} />
        </div>

        <div className="review-under">
          {tray}

          <Facts row={row} />
        </div>
      </div>
    </section>
  )
}

/* The evidence, as chips: what the stack was sorted as (Capture's Finish field) and what
 * the photograph read, in the two tints the row tags reuse. Only reasons with a claim to
 * show draw any. */
function Claims({ entry, claims }: { entry: QueueEntryWire; claims: Claims }) {
  const chips: ReactNode[] = []
  if (FINISH_REASONS.has(entry.reason)) {
    if (claims.sorted !== null) {
      chips.push(
        <span key="sorted" className="review-chip review-chip-sorted" title={`Finish at capture: ${claims.sorted.join(' or ')}`}>
          <Icon name="hand" size={12} />
          <span className="review-chip-key">Sorted As</span>
          <span className="review-chip-value">{claims.sorted.map(humanize).join(' or ')}</span>
        </span>,
      )
    }
    if (claims.photo !== null) {
      chips.push(
        <span key="photo" className="review-chip review-chip-photo" title={`The photograph read as ${claims.photo}`}>
          <Icon name="camera" size={12} />
          <span className="review-chip-key">Photo</span>
          <span className="review-chip-value">{humanize(claims.photo)}</span>
        </span>,
      )
    }
  }
  if (entry.reason === 'set_ambiguous' && claims.hint !== null) {
    chips.push(
      <span key="hint" className="review-chip review-chip-sorted" title="The set hint recorded at capture">
        <Icon name="tag" size={12} />
        <span className="review-chip-key">Set Hint</span>
        <span className="review-chip-value review-chip-value-mono">{claims.hint}</span>
      </span>,
    )
  }
  if (['low_confidence', 'readers_disagree', 'second_look_unsure'].includes(entry.reason)) {
    const confidence = text(entry.confidence) ?? 'low'
    chips.push(
      <span key="conf" className="review-chip review-chip-warn" title={`Confidence: ${confidence}`}>
        <Icon name="eye" size={12} />
        <span className="review-chip-key">Confidence</span>
        <span className="review-chip-value">{humanize(confidence)}</span>
      </span>,
    )
  }
  {
    /* THE CLAIM ITSELF, BESIDE THE FINISH TOGGLE IT HAS ALWAYS SAT NEXT TO IN THE STORE.
     * Drawn for every reason and not only the contradiction: the claim narrowed the rows on
     * every card it was made for (D23 job (a) filters before any rung reads them), so it is
     * context for the whole queue rather than evidence for one entry. */
    const claimed = claimMembers(entry.read.rarity_claim)
    if (claimed !== null) {
      chips.push(
        <span key="claim" className="review-chip" title={`Rarity claimed at capture: ${claimed.join(', ')}`}>
          <Icon name="tag" size={12} />
          {/* "Claimed" alone did not say claimed WHAT — the walkthrough's "CLAIMED · Showcase"
              reads as a verdict rather than a fact about the rarity, unlike "Sorted as" and
              "Photo" beside it, which both name their subject. "Rarity" matches that pattern
              at the SAME word count (D284's ratchet forbids a route's words rising), and the
              `title` above still spells the whole sentence out for a hover. */}
          <span className="review-chip-key">Rarity</span>
          <span className="review-chip-value">
            {claimed.map((one, at) => (
              <span key={at}>{humanize(one)}</span>
            ))}
          </span>
        </span>,
      )
    }
  }
  /* UX-251/D28: always the reserved frame, chips or not, so a card with no evidence chips
   * does not pull the candidate rows below it up into the space a neighbouring card's chips
   * used. The frame's own min-height (ReviewQueue.css) does the actual reserving; an empty
   * `<div>` here is what lets it apply on a card with nothing to show. */
  return <div className="review-claims">{chips}</div>
}

/** The words of one answer. An answer that shares a card name leads with the set and number where they differ, and the
 *  finish and rarity follow. Where set and number are shared, the finish leads. Every other answer leads with its
 *  name. */
function AnswerWords({ candidate, shared }: { candidate: CandidateRow; shared: Shared | null }) {
  const differs = shared?.differs
  const said = shared?.said ?? false
  const placed = differs !== undefined && (differs.set || differs.number)
  const printing = [differs?.condition ? candidate.condition : '', differs?.rarity ? (candidate.rarity ?? '') : ''].filter((word) => word !== '')
  /* A row that only its missing rarity sets apart would have no words. It says what the file lacks: a blank cell does
     not say that the card has no rarity. */
  if (differs?.rarity && !placed && printing.length === 0) printing.push('No rarity on file')
  const first = placed ? undefined : printing.shift()
  if (differs === undefined || (!said && !placed && first === undefined)) {
    return (
      <>
        <span className="review-candidate-name">{candidate.name}</span>
        <span className="review-candidate-meta">
          <span className="review-candidate-condition">{candidate.condition}</span>
          <span>{candidate.set}</span>
          <span className="review-candidate-number">{candidate.number}</span>
        </span>
        {shared?.note ? <span className="review-candidate-meta">{shared.note}</span> : null}
      </>
    )
  }
  return (
    <>
      {placed || first !== undefined ? (
        <span className="review-candidate-name review-candidate-lead">
          {differs.set ? <span>{candidate.set}</span> : null}
          {differs.number ? <span className="review-candidate-number">{candidate.number}</span> : null}
          {first === undefined ? null : <span>{first}</span>}
        </span>
      ) : null}
      {said && printing.length === 0 ? null : (
        <span className="review-candidate-meta">
          {/* Not said above: the name follows what differs, with the facts it shares with its namesakes. */}
          {said ? null : <span>{bareName(candidate)}</span>}
          {printing.map((word) => (
            <span key={word}>{word}</span>
          ))}
          {said || differs.condition ? null : <span className="review-candidate-condition">{candidate.condition}</span>}
          {said || differs.set ? null : <span>{candidate.set}</span>}
          {said || differs.number ? null : <span className="review-candidate-number">{candidate.number}</span>}
        </span>
      )}
      {/* The card is named once above the rows; it stays in each row's accessible name. */}
      {said ? <span className="bn-sr"> {candidate.name}</span> : null}
    </>
  )
}

/** Exported for `CardHero.tsx`'s listing-correction control, which reuses this row rather
 *  than forking one (D252, on this file's own header: "if reusing the
 *  pane needs a component lifted out... do that — that is added to inventory... not a
 *  fork"). No behavior here changed to make that reuse possible. */
export function CandidateButton({
  candidate,
  at,
  shared,
  tags,
  onChoose,
  disabled,
  fromCatalog,
  ruledOut,
}: {
  /** A stated fact rules this listing out: in view, with no key and no press. */
  ruledOut?: boolean
  candidate: CandidateRow
  at: number
  /** Null where no other answer has this card's name. */
  shared: Shared | null
  tags: Evidence[]
  onChoose: () => void
  disabled: boolean
  fromCatalog?: boolean
}) {
  const unpriced = priceOf(candidate.market) === null
  const keyed = ruledOut !== true && at < MAX_KEYED_CANDIDATES
  return (
    <button
      type="button"
      className="review-candidate"
      onClick={(event) => {
        /* The next card draws at once, so the second click of a double press lands on a card he has not seen. */
        if (event.detail > 1) return
        onChoose()
      }}
      disabled={disabled || ruledOut === true}
      data-bn-ruled-out={ruledOut === true ? '' : undefined}
      title={`SKU ${candidate.sku}`}
      aria-keyshortcuts={keyed ? String(at + 1) : undefined}
      data-from={fromCatalog ? 'catalog' : undefined}
    >
      {keyed ? (
        <Kbd className="review-key bn-kbd-lg">{at + 1}</Kbd>
      ) : (
        <span className="review-key review-key-blank bn-kbd-lg" aria-hidden="true" title={ruledOut === true ? undefined : 'No key. Click this row.'}>
          –
        </span>
      )}
      <span className="review-candidate-main">
        <AnswerWords candidate={candidate} shared={shared} />
      </span>
      {tags.length === 0 && ruledOut !== true ? null : (
        <span className="review-candidate-tags">
          {ruledOut === true ? (
            <Pill size="sm" outline>
              Ruled out
            </Pill>
          ) : null}
          {tags.map((tag) => (
            <span key={tag} className={`review-tag review-tag-${tag}`} title={TAG_TITLES[tag]}>
              {TAG_WORDS[tag]}
            </span>
          ))}
        </span>
      )}
      <span className={unpriced ? 'review-candidate-price is-unpriced' : 'review-candidate-price'}>{priceText(candidate.market)}</span>
    </button>
  )
}

/* D37's panel — the kit's own Modal (R2-dialog, 2026-09-27): focus trap, first focus, return
 * focus and Escape all come from `Modal`/`OverlayFrame` now, instead of this file's own
 * `trapTab` and a focus-effect duplicating what the kit already does for every other dialog.
 * Digits 1–7 stay the container's, read off the document while the panel is open, same as
 * before. */
function ClosePanel({
  open,
  onChoice,
  onClose,
  disabled,
}: {
  open: boolean
  onChoice: (choice: CloseChoice) => void
  onClose: () => void
  disabled: boolean
}) {
  const group = (kind: CloseChoice['kind'], title: string, note: string) => (
    <div className="review-close-group">
      <div className="review-close-head">
        <span>{title}</span>
        <span className="review-close-note">{note}</span>
      </div>
      {CLOSE_CHOICES.map((option, at) =>
        option.choice.kind !== kind ? null : (
          <button key={option.machine} className="review-close-choice" type="button" onClick={() => onChoice(option.choice)} disabled={disabled}>
            <Kbd className="review-key bn-kbd-lg">{at + 1}</Kbd>
            <span className="review-close-text">
              <span className="review-close-label">{option.label}</span>
              <span className="review-close-why">{option.note}</span>
            </span>
            <span className="review-code">{option.machine}</span>
          </button>
        ),
      )}
    </div>
  )
  return (
    <Modal open={open} onClose={onClose} title="Close without answering" className="review-close">
      <p className="review-close-lede">Stops the queue asking about it. Can be undone.</p>
      {group('stand_down', 'Stand down', 'the card stays where it is')}
      {group('retire', 'Retire', 'the card leaves inventory, its slot stays empty')}
      <p className="review-close-foot">Delete the capture on Inventory — renumbers cards behind it, cannot be undone.</p>
    </Modal>
  )
}

// --------------------------------------------------------------------------- the catalog

export type CatalogPanelProps = {
  lookup: CatalogLookup | null
  failed: Failure | null
  typed: string
  onTyped: (text: string) => void
  onSearch: () => void
  onChoose: (row: CandidateRow) => void
  overruling: boolean
  busy: boolean
  /** The card came with no rows by design, so the panel does not say that none matched. */
  unoffered?: boolean
}

/* D77 — rows out of the export, drawn through the same row and answered on the same digits.
 * The search heads the list; the mode line says whose rows these are.
 *
 * EXPORTED FOR `CardHero.tsx`'s LISTING-CORRECTION CONTROL, this file's own header rule:
 * "added to inventory and both screens get it, not a fork." `overruling` reads oddly for
 * that caller — there is no candidate list to have looked away from — so it always passes
 * `true`, which draws the plain "Rows from the export, matched by name" copy. That caller
 * binds `Escape` on its own panel, so "Esc goes back" is true there too. */
export function CatalogPanel({ lookup, failed, typed, onTyped, onSearch, onChoose, overruling, busy, unoffered }: CatalogPanelProps): ReactNode {
  const rows = lookup?.rows ?? []
  // NO CUTOFF, THEN A KEYBOARD LIMIT (owner's ruling, 2026-09-24: "the search shouldn't
  // cut off i should see all rows that matched unless it's an egregious amount ... or a
  // 'show 10 more' etc"). The server sends every match up to its own egregious ceiling
  // (`CATALOG_EGREGIOUS_LIMIT`); `revealed` is how many of THOSE rows this press has
  // uncovered, never a second network round trip — D313: a press adds rows below and
  // moves nothing above it. Reset per search, so an earlier reveal never survives a typed
  // query it does not belong to.
  const [revealed, setRevealed] = useState(MAX_KEYED_CANDIDATES)
  useEffect(() => setRevealed(MAX_KEYED_CANDIDATES), [lookup?.query])
  const shown = rows.slice(0, revealed)
  const more = rows.length - shown.length
  const listed = failed === null && rows.length > 0
  return (
    <div className="review-catalog">
      <div className="review-catalog-head">
        {/* The line speaks of rows, so a card with none by design draws it only over rows, and keeps its room. */}
        <span className="review-catalog-mode" data-bare={unoffered && !overruling && !listed ? '' : undefined}>
          <Icon name="search" size={14} />
          {overruling ? (
            <>
              Rows from the export, matched by name. <Kbd>Esc</Kbd> goes back.
            </>
          ) : unoffered ? (
            'Export rows matched on what was read.'
          ) : lookup === null || listed ? (
            'No matching row. These are export rows matched on what was read.'
          ) : (
            'No matching row.'
          )}
        </span>
        {/* R2-search: the kit's own SearchField, not a hand-built input/icon/label. `onSubmit`
            covers both Enter and its own "Search" button (the form's two old ways in), and
            `busy` shows the spinner in place rather than locking the field -- the pattern
            this file's own `Money`/`priceOf` pair already uses elsewhere on this screen. */}
        <SearchField
          persona="owner"
          value={typed}
          onChange={onTyped}
          onSubmit={() => {
            if (!busy) onSearch()
          }}
          submitLabel="Search"
          label="Search This Export"
          placeholder="Name, collector number, or SKU…"
          busy={busy}
        />
      </div>

      {failed?.code === 'no_export_for_game' ? (
        /* Trying again cannot answer this one, and its sentence is the remedy, so it stands in plain view. */
        <Notice tone={failureTone(failed)}>{failed.message}</Notice>
      ) : failed !== null ? (
        <Retry title="The export rows did not load." detail={failed.message} onRetry={onSearch} busy={busy} />
      ) : lookup === null ? (
        /* AS MANY BARS AS THE LIST SHOWS BEFORE "Show more" (`MAX_KEYED_CANDIDATES`, the same
           constant `revealed` starts at), so the rows' first frame is the frame a full list
           takes and the actions under it move nothing (D313). A search
           that matches fewer shrinks the list: that case is named in the decision. */
        <div className="review-candidates" aria-busy="true">
          {Array.from({ length: MAX_KEYED_CANDIDATES }, (_, i) => (
            <Skeleton key={i} className="review-candidate-skeleton" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="review-catalog-empty">
          {/* "That export" only under the head line that speaks of its rows, which a press of Search draws. */}
          Nothing in {overruling ? 'that' : 'the'} export matches {lookup.query ? `“${lookup.query}”` : 'this card'}. Search by name, collector number or SKU, or close the card.
        </p>
      ) : (
        <ul className="review-candidates">
          {shown.map((row, at) => (
            <li key={`${row.sku}:${at}`} className="bn-stagger-item" style={{ '--i': at } as CSSProperties}>
              <CandidateButton candidate={row} at={at} shared={null} tags={[]} onChoose={() => onChoose(row)} disabled={busy} fromCatalog />
            </li>
          ))}
        </ul>
      )}

      {more > 0 ? (
        <Button variant="ghost" block onClick={() => setRevealed((n) => n + CATALOG_REVEAL_STEP)} disabled={busy}>
          Show {Math.min(more, CATALOG_REVEAL_STEP)} More
        </Button>
      ) : null}

      {lookup !== null && lookup.truncated ? (
        <p className="review-catalog-more">
          Only the first {rows.length} of {lookup.found} rows are shown. Narrow the search to see the rest.
        </p>
      ) : null}
    </div>
  )
}

// ------------------------------------------------------------------------------ the facts

function Facts({ row }: { row: Row }) {
  const { entry } = row
  const facts: { label: string; value: ReactNode; mono?: boolean }[] = [
    { label: 'Card', value: text(entry.read.name) ?? 'not identified' },
    { label: 'Number', value: collectorNumber(entry.read) ?? 'none', mono: true },
    { label: 'Market', value: priceText(entry.market), mono: true },
    { label: 'Confidence', value: humanize(text(entry.confidence) ?? 'none recorded') },
    { label: 'Set Hint', value: text(entry.read.set_hint) ?? 'none', mono: true },
    {
      label: 'Sorted As',
      value: (() => {
        const members = claimMembers(entry.read.metadata_finish)
        if (members === null) return 'no claim'
        return (
          <span className="review-fact-multi">
            {members.map((member, at) => (
              <span key={at}>{member}</span>
            ))}
          </span>
        )
      })(),
      mono: true,
    },
    { label: 'Photo Read', value: text(entry.read.detected_finish) ?? 'none', mono: true },
    ...(entry.read.matcher_pick
      ? [
          {
            label: 'Free reader',
            value: [entry.read.matcher_pick.name, entry.read.matcher_pick.number]
              .filter((part) => part)
              .join(' ') || 'no pick',
          },
        ]
      : []),
    {
      label: 'Queue',
      value:
        row.shadow === undefined ? (
          humanize(row.queue)
        ) : (
          <span className="review-fact-multi">
            <span>{humanize(row.queue)}</span>
            <span>also {humanize(row.shadow)}</span>
          </span>
        ),
    },
    { label: 'Waiting', value: seenText(entry) },
    // No `Position` fact: the photo caption already names the card's place, and the place
    // shows once on this screen.
  ]
  return (
    <details className="review-details">
      <summary className="review-details-summary">
        <Icon name="chevronRight" size={14} className="review-details-caret" />
        Details
      </summary>
      <dl className="review-facts">
        {facts.map((fact) => (
          <div className="review-fact" key={fact.label}>
            <dt>{fact.label}</dt>
            <dd className={fact.mono ? 'bn-mono' : undefined}>{fact.value}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

// ------------------------------------------------------------------------------ the photo

type PhotoProps = { row: Row; absent: boolean; onAbsent: () => void; width: PhotoWidth | undefined | null }

/* D4: the stored capture beside the rows; the card never leaves its box. Four states in one
 * reserved frame (D28) so the rows never move: loaded, loading, failed, never existed. */
function Photo({ wellRef, ...props }: PhotoProps & { wellRef: (well: HTMLDivElement | null) => void }) {
  const { entry } = props.row
  /* THE PLACE CHIP IS THE WELL'S SIBLING, NOT ITS CHILD: over the photograph on a desk, under it
     where the column is too narrow to spare the card's lower third (F4, `.review-photoblock`). */
  return (
    <div className="review-photoblock">
      <div ref={wellRef} className="review-frame review-well">
        <PhotoContent {...props} />
      </div>
      <PositionCaption label={entry.label} box={entry.box} cid={entry.cid} place={entry.place} />
    </div>
  )
}

function PhotoContent({ row, absent, onAbsent, width }: PhotoProps) {
  const { entry } = row
  const [aim, setAim] = useState<LoupeAim | null>(null)
  const [full, setFull] = useState<{ src: string; width: number; height: number } | null>(null)

  /* BY NAME WHEN THE ROUTE DECORATED THE ENTRY WITH ONE (D172): `_queue_row` adds `cid` for an
     addressable slot, so a revisit costs no request. An entry with none (box 0, no card at
     the slot) keeps the slot route, whose digest ETag stays honest while the box shifts.
     The card is drawn from a file of its size; the glass paints `whole`. */
  const whole = photoUrl(entry.box, entry.index, entry)
  const src = width === null ? null : photoUrl(entry.box, entry.index, entry, null, width)

  /* The glass shows the picture on screen at once, and the whole file in its place when that has
     come. That file is asked for once the pointer is on the card, and not before: a card nobody
     zooms loads no large file. One that does not load leaves the first picture in the glass, and
     the next hover asks again. */
  const aimed = aim !== null
  useEffect(() => {
    if (!aimed || whole === null) return
    const image = new Image()
    image.onload = () => setFull({ src: whole, width: image.naturalWidth, height: image.naturalHeight })
    image.src = whole
    return () => {
      image.onload = null
    }
  }, [aimed, whole])

  if (entry.box < 1) {
    return (
      <AbsentPhoto sentence="This card has no place in a box yet, so it has no photo." />
    )
  }

  if (entry.photo === null) {
    return <AbsentPhoto sentence={noPhotoSentence(entry.cid, undefined)} entry={entry} />
  }

  if (whole === null) {
    return (
      <AbsentPhoto sentence={noPhotoSentence(entry.cid, undefined)} entry={isMovedCid(entry.cid) ? undefined : entry} />
    )
  }

  if (absent) return <AbsentPhoto sentence={ABSENT_SENTENCE} icon="alert" entry={entry} />

  /* What the glass paints, at its natural size: the whole file once it is here. */
  const glass =
    aim === null || src === null ? null : full?.src === whole ? full : { src, width: aim.width, height: aim.height }

  return (
    <>
      <img
        key={row.key}
        className="review-photo"
        src={src ?? undefined}
        alt={`The card photographed at ${entry.label}`}
        onError={onAbsent}
        draggable={false}
        onPointerMove={(event) => setAim(loupeAim(event.currentTarget, event.clientX, event.clientY))}
        onPointerLeave={() => setAim(null)}
      />
      {aim === null || glass === null ? null : (
        <span
          className="review-inset"
          style={{
            backgroundImage: `url(${glass.src})`,
            backgroundPosition: `${LOUPE / 2 - aim.fx * glass.width}px ${LOUPE / 2 - aim.fy * glass.height}px`,
            left: `${aim.x + aim.ox - LOUPE / 2}px`,
            top: `${aim.y + aim.oy - LOUPE / 2}px`,
          }}
          aria-hidden="true"
        />
      )}
      <span className="review-stage-hint" aria-hidden="true">
        <Icon name="scan" size={12} />
        Zoomed
      </span>
    </>
  )
}

/* The shared panel (`CardHero.tsx:AbsentPhotoNote`) in the well's own frame. `entry` is the card
   to re-shoot; none means there is no card to point at. */
function AbsentPhoto({ sentence, icon, entry }: { sentence: string; icon?: 'image' | 'alert'; entry?: QueueEntryWire }) {
  return (
    <div className="review-absent">
      <AbsentPhotoNote sentence={sentence} icon={icon} at={entry === undefined ? null : { box: entry.box, cid: entry.cid }} />
    </div>
  )
}

/** A place with a neighbour on each side, drawn invisible by `Slot` where a card has none, so the
 *  caption keeps the height the real order line takes (D313). */
const GHOST_NEIGHBOR: PlaceNeighbor = { slot: 1, index: 1, name: 'x', unread: 0 }
const GHOST_PLACE: Place = {
  label: null, located: true, box: 0, index: 0, slot: null, section: null, card: null, box_name: null,
  section_start: 0, section_end: null, box_total: 0, fraction: null,
  neighbors: { prev: GHOST_NEIGHBOR, next: GHOST_NEIGHBOR },
}

/* The card's address, and the way back to it: this opens THE CARD on Inventory
 * (`#/inventory?box=<n>&card=<cid>`), not the box at its first card (LOC-12). The label names
 * the box by its name (D259), and its accessible name is the place as a
 * sentence (`Box 1, Section 3, Card 13`). A card with no box has no destination and draws the
 * plain caption; a card the server sent no name for opens its box.
 *
 * THE PILL SHOWS WHICH END IS THE BACK, AND ITS NEIGHBOURS (UX-228, LOC-26). The owner's ruling:
 * every position drawing shows the orientation, card 1 at the far back. Two thirty-character
 * names and a label do not fit a pill over the photograph, so the neighbours ride one compact
 * line under the label: `back`, the card toward the back, this card, the card toward the front,
 * `front`, with arrows drawn by the kit and never typed (D218). A screen reader hears the
 * same sentence the Fulfiller reads (`placeParts`), not the arrows. */
function CaptionOrder({ place }: { place?: Place }) {
  if (place === undefined || place.located === false) return null
  const parts = placeParts(place, isDeparted(place))
  const side = (which: 'back' | 'front') => {
    const neighbor = parts === null ? null : which === 'back' ? parts.prev : parts.next
    if (neighbor === null) return null
    return (
      <span className={`review-caption-nb${neighbor.name === null ? ' is-unread' : ''}`} data-side={which}>
        {neighborWords(neighbor)}
      </span>
    )
  }
  const back = side('back')
  const front = side('front')
  return (
    <>
      <span className="review-caption-order" aria-hidden="true">
        {/* AN END AND ITS NEIGHBOUR ARE ONE GROUP, so `front` never wraps onto a line alone (F3). */}
        <span className="review-caption-grp">
          <span className="review-caption-end">back</span>
          {back}
        </span>
        {back === null ? null : <Icon name="arrowRight" size={12} className="review-caption-arrow" />}
        <span className="review-caption-this">this card</span>
        {front === null ? null : <Icon name="arrowRight" size={12} className="review-caption-arrow" />}
        <span className="review-caption-grp">
          {front}
          <span className="review-caption-end">front</span>
        </span>
      </span>
      {parts === null ? null : <span className="bn-sr">{parts.said}</span>}
    </>
  )
}

function PositionCaption({ label, box, cid, place }: { label: string; box?: number; cid?: string | null; place?: Place }) {
  const inner = (
    <>
      <Icon name="pin" size={14} />
      <span className="review-caption-body">
        <PositionLabel label={label} flow="run" />
        {/* THE ORDER LINE'S ROOM IS KEPT: a card with no neighbours draws none, and the next card's
            arrival must not change the caption's height (D313). */}
        <Slot
          className="review-caption-slot"
          show={place !== undefined && place.located !== false}
          ghost={<CaptionOrder place={GHOST_PLACE} />}
        >
          <CaptionOrder place={place} />
        </Slot>
      </span>
    </>
  )
  if (box === undefined || box < 1) return <span className="review-caption review-position">{inner}</span>
  const card = cid === undefined || cid === null || cid === '' ? '' : `&card=${encodeURIComponent(cid)}`
  return (
    <a
      className="review-caption review-position review-caption-link"
      href={`#/inventory?box=${box}${card}`}
      title={card === '' ? 'Open this box on Inventory' : 'Open this card on Inventory'}
    >
      {inner}
      <Icon name="arrowRight" size={14} className="review-caption-go" />
    </a>
  )
}

/* The 1:1 loupe (owner, 2026-08-24): hidden at rest, aimed by the pointer, painting the
 * stored frame at natural size once the whole file has come. The <img> box IS the drawn image —
 * no object-fit — so the pointer's share of the box is its share of the frame, with no letterbox
 * arithmetic. */
const LOUPE = 220

/* `x`/`y` are the pointer inside the <img>; `ox`/`oy` are the image's offset inside the well
   it is centred in, so the glass is positioned in the well's frame and stays centred on the
   pointer. `fx`/`fy` are the pointer's share of the picture, 0 to 1, and `width`/`height` are the
   natural size of the file on screen. */
type LoupeAim = { x: number; y: number; ox: number; oy: number; fx: number; fy: number; width: number; height: number }

function loupeAim(img: HTMLImageElement, clientX: number, clientY: number): LoupeAim | null {
  const box = img.getBoundingClientRect()
  const x = clientX - box.left
  const y = clientY - box.top
  if (x < 0 || y < 0 || x > box.width || y > box.height) return null
  if (img.naturalWidth === 0 || img.naturalHeight === 0 || box.width === 0) return null
  return {
    x,
    y,
    ox: img.offsetLeft,
    oy: img.offsetTop,
    fx: x / box.width,
    fy: y / box.height,
    width: img.naturalWidth,
    height: img.naturalHeight,
  }
}

// ------------------------------------------------------------------------- what is waiting

/* The worklist, in the server's order: priced first and descending, unpriced last, parked
 * below. Display only — the way past a card is to answer it or skip it. */
function Waiting({
  open,
  scrim,
  rows,
  currentKey,
  deferred,
  filter,
  tally,
  receipts,
  onUndo,
  onClose,
  disabled,
  reversing,
  queued,
}: {
  /** Open as a drawer, over `scrim`. */
  open: boolean
  scrim: RefObject<HTMLDivElement | null>
  rows: Row[]
  currentKey: string | null
  deferred: readonly string[]
  filter: string | null
  tally: Tally
  receipts: readonly Receipt[]
  onUndo: (receipt: Receipt) => void
  onClose: () => void
  disabled: boolean
  reversing: boolean
  queued: { readonly key: string; readonly ahead: string } | null
}) {
  const listRef = useRef<HTMLUListElement | null>(null)
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[aria-current="true"]')
    el?.scrollIntoView({ block: 'nearest' })
  }, [currentKey])

  /* THE OPEN DRAWER IS A LAYER ON THE KIT'S ONE STACK, so no key of the screen acts behind its scrim, and the layer takes its
     Escape. It joins here so that a rail that unmounts leaves the stack. */
  const rail = useRef<HTMLElement | null>(null)
  useReturnFocus(open)
  useOverlayLayer(rail, { active: open, onEscape: onClose, scrim })
  /* The marker `useReturnFocus` reads: focus left inside a closing drawer goes back to the Queue button. */
  const wasDrawer = useRef(false)
  if (open) wasDrawer.current = true
  /* A window widened past the drawer's breakpoint draws the queue as a column and hides the scrim. The drawer is closed
     then, or a layer nobody sees would keep every key. */
  useLayoutEffect(() => {
    const el = scrim.current
    if (el === null) return
    const observer = new ResizeObserver(() => {
      if (el.getClientRects().length === 0) onClose()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [open, scrim, onClose])

  const done = tally.answered + tally.closed
  let parkedRuled = false

  return (
    <aside ref={rail} className="review-rail" aria-label="The queue" data-bn-overlay={wasDrawer.current ? 'drawer' : undefined}>
      <div className="review-rail-head">
        <span className="bn-section-title">
          <Icon name="list" size={16} />
          Up next
          <Pill>{rows.length}</Pill>
        </span>
        <IconButton icon="x" label="Close the Queue" size="sm" onClick={onClose} className="review-rail-close" />
      </div>

      {done === 0 && tally.skipped === 0 && receipts.length === 0 ? null : (
        <div className="review-session">
          <div className="review-session-head">
            <span className="bn-label">This session</span>
            <span className="review-session-tally bn-tnum">
              <span>{tally.answered} answered</span>
              {tally.closed > 0 ? <span>{tally.closed} closed</span> : null}
              {tally.skipped > 0 ? <span>{tally.skipped} skipped</span> : null}
            </span>
          </div>
          <SessionList receipts={receipts} onUndo={onUndo} disabled={disabled} reversing={reversing} queued={queued} limit={3} />
        </div>
      )}

      <ul className="review-waiting-list" ref={listRef}>
        {rows.map((row) => {
          const rule = row.queue === 'parked' && !parkedRuled
          if (rule) parkedRuled = true
          const skipped = deferred.includes(row.key)
          const age = ageText(row.entry)
          return (
            <li
              key={row.key}
              className="review-row"
              data-band={bandOf(row.entry.market)}
              data-parked={row.queue === 'parked' ? 'true' : undefined}
              data-filtered-out={filter !== null && row.entry.reason !== filter ? 'true' : undefined}
              data-rule={rule ? 'parked' : undefined}
              aria-current={row.key === currentKey ? 'true' : undefined}
            >
              {rule ? (
                <span className="review-row-parked-label">
                  <span>Parked</span>
                  <span>under the threshold</span>
                </span>
              ) : null}
              <span className="review-row-main">
                <span className="review-row-name" title={text(row.entry.read.name) ?? undefined}>
                  {text(row.entry.read.name) ?? 'not identified'}
                </span>
                {priceOf(row.entry.market) === null ? (
                  <span className="review-row-price">{priceText(row.entry.market)}</span>
                ) : (
                  <Money className="review-row-price" value={priceOf(row.entry.market)} />
                )}
              </span>
              <span className="review-row-sub">
                <span className="review-row-position">
                  <PositionLabel label={row.entry.label} flow="run" />
                </span>
                <span className="review-row-reason" title={row.entry.reason}>
                  {reasonLabel(shownReason(row.entry))}
                </span>
                {/* No `parked` pill: every row under the rule below is parked, and the rule
                    says so once rather than on each of them. */}
                {row.shadow === undefined ? null : <span className="review-row-pill">also {row.shadow}</span>}
                {skipped ? <span className="review-row-pill">skipped</span> : null}
                {age === null ? null : <span className="review-row-pill">{age}</span>}
              </span>
            </li>
          )
        })}
      </ul>
    </aside>
  )
}

// ------------------------------------------------------- the store-wide re-check (a sheet)

/* What the last written re-check moved out of Review: how many cards, and the runs that hold them. Held outside
   the sheet and the screen, so the links are still there on the next open, until the next re-check writes. */
let lastMoved: { readonly total: number; readonly runs: readonly MovedRun[] } = { total: 0, runs: [] }

/* One link for each run that holds cards a re-check counted. */
function RunLinks({ rows, onOpen }: { readonly rows: readonly MovedRun[]; readonly onOpen: (run: string) => void }) {
  /* The link stays a link, and a plain press opens the run over this sheet: following the address would draw Review
     again and lose the other runs' links. A modified press is the browser's own. */
  const openHere = (event: MouseEvent<HTMLAnchorElement>, run: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onOpen(run)
  }
  if (rows.length === 0) return null
  return (
    <ul>
      {rows.map((row) => (
        <li key={`${row.run}/${row.game_display ?? ''}`}>
          <a href={`#/runs?run=${encodeURIComponent(row.run)}`} onClick={(event) => openHere(event, row.run)}>
            <span>{runTitle(row, rows)}</span>{' '}
            <span className="review-recheck-runs-count">
              {row.game_display === undefined ? '' : `${row.game_display}, `}
              {nounCount(row.left, 'card')}
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

/* EVERY WAITING CARD, PUT BACK THROUGH THE LADDER — `POST /queues/refresh`, reachable from
 * this screen's header because this is the screen the waiting cards are on.
 *
 * TWO PRESSES, PREVIEW FIRST, AND THE SECOND CONTROL DOES NOT EXIST UNTIL THE FIRST HAS
 * ANSWERED. `LiveReconcile`'s shape (D87) and for its reason: this rewrites every open entry
 * in the store in one act, so what it would do is READ before it is done. The preview runs on
 * opening — there is nothing to ask for first, no file, no scope, no figure — and writes
 * nothing. `Apply the refresh` is rendered only once a preview has landed, absent rather than
 * disabled: a control that cannot be pressed yet still says the press is available.
 *
 * IT IS NOT THE `R` RELOAD. That re-fetches these two queues and asks the pipeline nothing.
 * This re-resolves each open entry against the export its run was joined against, which is
 * what a frozen entry needs — so a write can clear a card outright, and the queue list is
 * RE-READ afterwards through the screen's own `reload` rather than patched from here.
 *
 * AN ANSWERED CARD IS NEVER RE-QUEUED, AND THE SHEET SAYS SO. `store/queues.py:upsert`
 * refuses a cleared position and `release` refuses to drop one, so D28's undo stays the only
 * door back out of an answer. It is on screen because the operator is being asked for a
 * store-wide write over the work they have just been doing by hand.
 *
 * A NON-ZERO EXIT IS AN ANSWER, NOT A CRASH. Where the answer counts what it could not do (a lost
 * price file, no export for a game), the sheet says the count and the next step in its own words,
 * and the command's text stays behind "What the server said". Any other refusal draws the console
 * under a danger notice carrying the exit code. A request that never reached the command is a
 * `Failure`, and it gets the message and the code it came with. */
function QueueRefresh({
  open,
  onClose,
  onWrote,
  onOpenRun,
}: {
  readonly open: boolean
  readonly onClose: () => void
  /** The screen's own queue re-read, pressed once a write has landed. */
  readonly onWrote: () => void
  /** Opens one run over this sheet, which stays with the other runs on it. */
  readonly onOpenRun: (run: string) => void
}) {
  const [busy, setBusy] = useState(false)
  /** What the read or write waits for, while it waits for the saves before it. */
  const [waits, setWaits] = useState<string | null>(null)
  const [report, setReport] = useState<string | null>(null)
  const [wrote, setWrote] = useState(false)
  /** An Apply was answered without a refusal. It may have found nothing to write. */
  const [applied, setApplied] = useState(false)
  /** What the preview would change, as the command counted it. */
  const [counts, setCounts] = useState<RefreshAnswer['counts']>(null)
  const [moved, setMoved] = useState(lastMoved)
  /** The command's own exit code when it refused; null while it has not. */
  const [refused, setRefused] = useState<number | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  /** What the last answer could not do. */
  const [held, setHeld] = useState<Pick<RefreshAnswer, 'lost' | 'no_export'>>({})

  const send = useCallback(
    async (write: boolean) => {
      setBusy(true)
      setFailure(null)
      try {
        /* The re-check reads the answers, so it goes after the saves pressed before it. */
        if (writesInLine(LINE) > 0) {
          setWaits(writeOut(LINE) ?? 'answer')
          await saves.turn()
          setWaits(null)
        }
        const answer = await refreshQueues({ write })
        setHeld({ lost: answer.lost, no_export: answer.no_export })
        setReport(answer.console)
        setWrote(answer.ok && answer.wrote)
        setApplied(write && answer.ok)
        setCounts(answer.counts ?? null)
        setRefused(answer.ok ? null : answer.exit_code)
        if (answer.ok && answer.wrote) {
          lastMoved = { total: answer.left ?? 0, runs: answer.runs ?? [] }
          setMoved(lastMoved)
          toast({
            kind: 'ok',
            title: 'The queues were re-checked',
            body: answer.left === 0 ? 'No card moved out of Review.' : 'Every card that could be placed has left Review. Each now has its product.',
          })
          onWrote()
        }
      } catch (err) {
        setFailure(describeFailure(err))
      } finally {
        setBusy(false)
      }
    },
    [onWrote],
  )

  /* The preview, on opening, once. Reopening takes a FRESH reading rather than showing the
     last one — answers have usually been written in between, and a preview describing the
     queue as it was two minutes ago is the one thing a two-step gate may not show. The ref is
     what keeps StrictMode's second mount from sending it twice. */
  const asked = useRef(false)
  useEffect(() => {
    if (!open) {
      asked.current = false
      return
    }
    if (asked.current) return
    asked.current = true
    setReport(null)
    setWrote(false)
    setApplied(false)
    setCounts(null)
    setRefused(null)
    setFailure(null)
    setHeld({})
    void send(false)
  }, [open, send])

  /* The press that writes exists only while there is a preview to have read, it would change
     something, and it has not been pressed. A refusal takes it away too: the write would refuse
     identically, and the remedy is in the console rather than in a second press. */
  const applyable = report !== null && !wrote && !applied && refused === null && counts?.touched !== 0
  /* Cards of a count that no run holds, so no link reaches them. */
  const unlinked = (total: number, runs: readonly MovedRun[]) => {
    const rest = total - runs.reduce((sum, row) => sum + row.left, 0)
    if (rest <= 0) return ''
    return total === 1 ? ' It is in no run.' : ` ${rest} of them ${rest === 1 ? 'is' : 'are'} in no run.`
  }
  const openLinks = (runs: readonly MovedRun[]) => (runs.length === 1 ? 'open the run below' : `open each of the ${runs.length} runs below`)
  /* The cards with no export are said once the price file is back: fetching one is refused while it is lost. */
  const { lost } = held
  const unread = lost === undefined ? held.no_export : undefined
  const manyGames = new Set(unread?.games ?? unread?.runs.map((row) => row.game_display)).size > 1
  const unreadGames = unread?.total === 1 ? 'its game' : manyGames ? 'their games' : 'their game'
  /* A refusal that the notices below explain draws no console of its own. */
  const explained = lost !== undefined || unread?.stopped === true
  const tryAgain = () => void send(false)

  /* R2-dialog/R2-class (2026-09-27): this was a hand-rolled `<aside role="dialog">`, its own
     scrim and `useOverlayFocus`, duplicating the kit's own `Sheet` -- already imported in this
     file and already used for the Runs sheet a few hundred lines up. Focus trap, first focus,
     return focus, Escape and the scrim are all `Sheet`'s now. `dismissible={!busy}` is the one
     behavior `useOverlayFocus`'s old `busy` argument gave: Escape and the scrim do nothing
     while a read or a write is in flight. The "Store-wide / free" eyebrow moves from beside
     the old hand-rolled `<h2>` into the body's first line -- `Sheet`'s own header is one h2 and
     one Close, the same shape every other sheet in this product already has. */
  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title="Re-Check Every Waiting Card"
      className="review-recheck"
      footer={
        !applyable ? null : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Not now
            </Button>
            <Button variant="primary" icon="check" busy={busy} disabled={busy} onClick={() => void send(true)}>
              Apply the refresh
            </Button>
          </>
        )
      }
    >
      <div className="review-recheck-body">
        <span className="bn-eyebrow">
          <span>Store-wide</span>
          <span>free</span>
        </span>
        <p className="review-recheck-says">
          Re-resolves every waiting card against every saved Product List. A card it can place
          gets its product and leaves Review, unless something it needs is missing.{' '}
          {/* The line above the run links holds the steps once there are links to press. */}
          {moved.total === 0 ? 'To price it, open Runs, open its run, open its Match step and press Fetch from TCGplayer. ' : null}
          The rest stay, often with a better reason.{' '}
          <strong>Nothing is uploaded and nothing is identified</strong> — free, and safe to
          run again.
        </p>

        {/* WHAT IT WILL NOT DO, said before the press rather than in the receipt. The
            operator has just spent the session answering cards by hand, and a store-wide
            write over that work has to state what it cannot reach. */}
        <p className="review-recheck-safe">
          <Icon name="lock" size={14} />
          <span>
            An already-answered card never returns to the queue. Only <strong>Undo</strong>{' '}
            reverses an answer.
          </span>
        </p>

        {waits !== null ? (
          <QueuedNote>{sayQueued(waits)}</QueuedNote>
        ) : !busy ? null : (
          <p className="review-recheck-status" role="status">
            <span className="bn-dot bn-dot-accent" />
            {report === null ? 'Reading what would change…' : 'Re-checking every waiting card…'}
          </p>
        )}

        {/* THE SHAPE OF THE ANSWER WHILE IT IS COMING, in the idiom this screen already uses
            for the catalog rows. Only on the FIRST read: once there is a report, replacing it
            with bars would take away the thing the operator is deciding from, and the status
            line above already says a write is in flight. The bars are decoration for a
            sentence that is `role="status"`, so they are hidden from the reader. */}
        {busy && report === null ? (
          <div className="review-recheck-wait" aria-hidden="true">
            {[0, 1, 2].map((at) => (
              <Skeleton key={at} className="review-recheck-wait-line" />
            ))}
          </div>
        ) : null}

        {failure === null ? null : (
          /* The TITLE carries the reassurance, not the body. `describeFailure`'s own
             messages already end with one — `origin_blocked`'s says "Nothing was saved" —
             and appending a second read as two different claims about one refusal. */
          <Notice tone={failureTone(failure)} title="The re-check did not run, and nothing was written" code={failure.code}>
            {failure.message}
          </Notice>
        )}

        {report === null ? null : lost !== undefined ? (
          <Retry
            title={`${nounCount(lost.held, 'card')} could be settled and ${lost.held === 1 ? 'stays' : 'stay'} in Review`}
            code={PRICES_LOST_CODE}
            detail={lost.message}
            busy={busy}
            retryLabel="Try Again"
            onRetry={tryAgain}
          >
            {PRICES_LOST_RETRY_LINE}
          </Retry>
        ) : explained ? null : refused !== null ? (
          <Notice tone="danger" title="The re-check refused" code={`exit ${refused}`}>
            It stopped on its own. What the server said holds the reason.
          </Notice>
        ) : wrote ? (
          <Notice tone="ok" title="Re-checked">
            Queues written and re-read. Your answers are untouched.
          </Notice>
        ) : applied ? (
          <Notice tone="ok" title="Nothing to change">
            {/* A card with no Product List was not checked, so the sentence speaks of the others. */}
            {unread === undefined ? 'Every waiting card' : 'Every other waiting card'} already reads this way, so nothing was written.
          </Notice>
        ) : (
          <Notice tone="info" title="Preview — nothing written yet">
            {counts == null
              ? 'What the server said lists what would move. Apply it below.'
              : counts.touched === 0
                ? 'Nothing would change.'
                : `${nounCount(counts.refreshed, 'card')} would get a fresh question and ${nounCount(counts.resolved, 'card')} would leave the queue. Apply it below.`}
          </Notice>
        )}

        {report === null || unread === undefined ? null : (
          <div className="review-recheck-runs">
            <Notice
              tone="warn"
              title={`${nounCount(unread.total, 'card')} ${unread.total === 1 ? 'stays' : 'stay'} in Review with no Product List`}
              code={explained ? `exit ${refused}` : undefined}
              detail={explained ? report : undefined}
              action={
                explained ? (
                  <Button size="sm" icon="refresh" busy={busy} disabled={busy} onClick={tryAgain}>
                    Try Again
                  </Button>
                ) : undefined
              }
            >
              Banchi holds no TCGplayer Product List for {unreadGames}, so it
              could not check {unread.total === 1 ? 'it' : 'them'}. To get {unread.runs.length > 1 ? 'them' : 'one'},{' '}
              {unread.runs.length === 0 ? `open Runs, open a run of ${unreadGames}` : openLinks(unread.runs)}, open its
              Match step and press Fetch from TCGplayer.
              {unread.again === true ? ' Then re-check again, because some of these cards are in other runs.' : ''}
              {unlinked(unread.total, unread.runs)}
            </Notice>
            <RunLinks rows={unread.runs} onOpen={onOpenRun} />
          </div>
        )}

        {/* Held back for the first read only, so it arrives with the preview's notice. */}
        {moved.total === 0 || (busy && report === null) ? null : (
          <div className="review-recheck-runs">
            <p>
              The last re-check moved {nounCount(moved.total, 'card')} out of Review.
              {moved.runs.length === 0
                ? ''
                : ` To price ${moved.total === 1 ? 'it' : 'them'}, ${openLinks(moved.runs)}, open its Match step and press Fetch from TCGplayer.`}
              {unlinked(moved.total, moved.runs)}
            </p>
            <RunLinks rows={moved.runs} onOpen={onOpenRun} />
          </div>
        )}

        {report === null || explained ? null : (
          <LogWell
            text={report}
            label={wrote ? 'What the re-check printed' : 'What the preview printed'}
            className="review-recheck-console"
            maxHeight={360}
          />
        )}
      </div>
    </Sheet>
  )
}

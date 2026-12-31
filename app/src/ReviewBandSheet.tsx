import { useMemo, useState } from 'react'
import type { MatchSweepCard, MatchSweepDetail } from './types'
import { describeFailure, failureTone, fetchGameExport, needsSignIn, previewUrl, serverDidNotAnswer, type Failure } from './server'
import { titleCase } from './CardHero'
import { NO_REASON, NO_REASON_OFF, TURN_ON_READER, unreadGroup } from './reasons'
import { Button, EmptyState, Loading, Notice, Sheet, Slot } from './kit'
import { SignInNotice, useSignIn } from './SignIn'
import './ReviewBandSheet.css'

/* THE REVIEW BAND'S SHEETS (`docs/specs/identify-engine-pick.md`, section 10). One sheet per count: waiting for a paid look
 * (grouped by why the free reader stopped), not yet looked at (by box), matched free (by set), matched but not filed (by
 * set), the cards that need a set named (by box) and the set-aside cards (by whether each keeps a product). A sheet's ROWS are a SNAPSHOT taken at open (D313, D181): when the band's count later differs it says so in a held
 * line and offers "Show it again", and never rewrites its rows. Its TITLE COUNT is the one exception (D313): it follows the
 * band's live count. It points at the free fix the app already has, and builds one press of its own: the not-filed sheet
 * fetches a game's price list (`PriceLists`). A row press goes to the card's own place on Inventory, where the claim and
 * the set hint are corrected.
 *
 * A GROUP SHOWS ITS FIRST 50 ROWS, then "Show 50 more", so a 2,000-card group paints 50 photographs. */

export type BandSheetData = {
  readonly kind: MatchSweepDetail
  /** null while the one read is out. */
  readonly cards: readonly MatchSweepCard[] | null
  readonly failed: boolean
}

const PAGE = 50
const SETTLED_BY_CLAIM = new Set(['printing_settled_by_claim', 'narrowed_by_claim'])

export const SHEET_LABELS: Record<MatchSweepDetail, string> = {
  matched: 'matched free',
  paid: 'waiting for a paid look',
  unread: 'not looked at yet',
  unhinted: 'need a set named',
  unadopted: 'matched but not filed',
  aside: 'set aside',
}

/** The sheet's title and the count button's name: the count's own words with the number. */
export function sheetTitle(kind: MatchSweepDetail, n: number): string {
  return kind === 'unhinted' && n === 1 ? '1 needs a set named' : `${n} ${SHEET_LABELS[kind]}`
}

/** The sheet's HEADING: the words of `sheetTitle` in Title Case (`titleCase`, the one home). */
export function sheetHeading(kind: MatchSweepDetail, n: number): string {
  return titleCase(sheetTitle(kind, n), true)
}

/* The rows that carry the free reader's answer, filed or not yet. */
function namesCard(kind: MatchSweepDetail): boolean {
  return kind === 'matched' || kind === 'unadopted'
}

type Group = {
  readonly key: string
  readonly title: string
  readonly codes: readonly string[]
  readonly cards: readonly MatchSweepCard[]
  readonly fix: string | null
  readonly note: string | null
}

/* Largest first, ties in the order they first appear (the server sorts by box, then slot). */
function bySize(groups: Group[]): Group[] {
  return groups
    .map((group, at) => ({ group, at }))
    .sort((a, b) => b.group.cards.length - a.group.cards.length || a.at - b.at)
    .map((x) => x.group)
}

function gather(cards: readonly MatchSweepCard[], name: (card: MatchSweepCard) => { key: string; title: string; code?: string }): Group[] {
  const found = new Map<string, { title: string; codes: Set<string>; cards: MatchSweepCard[] }>()
  for (const card of cards) {
    const { key, title, code } = name(card)
    const group = found.get(key) ?? { title, codes: new Set<string>(), cards: [] }
    if (code !== undefined) group.codes.add(code)
    group.cards.push(card)
    found.set(key, group)
  }
  return [...found.entries()].map(([key, group]) => {
    const codes = [...group.codes]
    const said = codes.length > 0 ? unreadGroup(codes[0] === '' ? null : (codes[0] ?? null)) : null
    return { key, title: group.title, codes, cards: group.cards, fix: said?.fix ?? null, note: said?.note ?? null }
  })
}

/* A SET-ASIDE CARD EITHER HAS NO PRODUCT, so the free reader leaves it until it is shot again, or keeps its product and
   only left the run whose matching it stopped. */
const ASIDE_HELD = {
  title: 'Stopped the free reader',
  fix: 'Check what is recorded on the card, then shoot it again. The free reader leaves it until then.',
}
const ASIDE_KEPT = {
  title: 'Has a product, left its run',
  fix: 'Its details stopped that run from being matched again. Correct what is wrong on the card. The card then leaves this list, or moves to “Stopped the free reader” if the correction drops its product.',
}

function groupsOf(kind: MatchSweepDetail, cards: readonly MatchSweepCard[]): Group[] {
  if (kind === 'aside') {
    const said = (card: MatchSweepCard) => (card.has_product === true ? ASIDE_KEPT : ASIDE_HELD)
    return bySize(gather(cards, (card) => ({ key: said(card).title, title: said(card).title }))).map((group) => ({
      ...group,
      fix: group.title === ASIDE_KEPT.title ? ASIDE_KEPT.fix : ASIDE_HELD.fix,
    }))
  }
  if (kind === 'paid') {
    return bySize(
      gather(cards, (card) => {
        const said = unreadGroup(card.code ?? null)
        return { key: said.title, title: said.title, code: card.code ?? '' }
      }),
    )
  }
  /* A not-filed card waits on a run of its game, so its group names the game. */
  if (namesCard(kind)) {
    return bySize(
      gather(cards, (card) => {
        const set = card.set || 'No set'
        const title = card.game === undefined ? set : `${set} (${card.game})`
        return { key: title, title }
      }),
    )
  }
  return gather(cards, (card) => ({ key: String(card.box), title: card.box_name }))
}

/* The pattern is read from the rows and never guessed: most rows of a rarity group in one box, none naming a rarity. */
function pattern(group: Group): { box: number; name: string; n: number } | null {
  if (!group.codes.includes('margin_too_small') || group.cards.length < 3) return null
  const here = new Map<number, { name: string; n: number }>()
  for (const card of group.cards) {
    if ((card.rarity_claim ?? []).length > 0) continue
    const seen = here.get(card.box) ?? { name: card.box_name, n: 0 }
    seen.n += 1
    here.set(card.box, seen)
  }
  const top = [...here.entries()].sort((a, b) => b[1].n - a[1].n)[0]
  return top !== undefined && top[1].n * 2 > group.cards.length ? { box: top[0], name: top[1].name, n: top[1].n } : null
}

function Row({ card, kind }: { readonly card: MatchSweepCard; readonly kind: MatchSweepDetail }) {
  const href = `#/inventory?box=${card.box}${card.cid === '' ? '' : `&card=${encodeURIComponent(card.cid)}`}`
  /* The place as Inventory and Review say it. A pooled card has neither number, and one that left has no card number. */
  const place = [
    card.box_name,
    ...(card.section == null ? [] : [`Section ${card.section}`]),
    ...(card.card == null ? [] : [`Card ${card.card}`]),
  ].join(', ')
  return (
    <li className="rbs-row">
      <a className="rbs-row-link" href={href}>
        <span className="rbs-photo">
          <img loading="lazy" alt="" src={previewUrl(card.box, card.index, { cid: card.cid }, null, 480) ?? undefined} />
        </span>
        <span className="rbs-row-body">
          {namesCard(kind) ? (
            <>
              <span className="rbs-line">
                <span className="rbs-name">{card.name}</span> <span className="rbs-set">{card.set}</span> <span className="bn-mono">{card.number}</span>
              </span>
              <span className="rbs-place">{place}</span>{' '}
              {SETTLED_BY_CLAIM.has(card.accept ?? '') ? <span className="rbs-thin">Chosen by your rarity claim</span> : null}
            </>
          ) : (
            <>
              <span className="rbs-place rbs-place-lead">{place}</span>{' '}
              {kind === 'aside' && (card.name ?? '') !== '' ? (
                <span className="rbs-line">
                  <span className="rbs-name">{card.name}</span> <span className="rbs-set">{card.set}</span> <span className="bn-mono">{card.number}</span>
                </span>
              ) : null}
              {(card.candidates ?? []).map((cand, at) => (
                <span key={at} className="rbs-line">
                  <span className="rbs-name">{cand.name}</span> <span className="rbs-set">{cand.set}</span> <span className="bn-mono">{cand.number}</span>{' '}
                </span>
              ))}
            </>
          )}
        </span>
      </a>
      {/* The reader's own words for the cause, outside the row's link so each has its own press. */}
      {(card.cause ?? '') === '' ? null : (
        <details className="rbs-said bn-said">
          <summary>What the server said</summary>
          <p>{card.cause}</p>
        </details>
      )}
    </li>
  )
}

function GroupView({ group, kind, readerOn }: { readonly group: Group; readonly kind: MatchSweepDetail; readonly readerOn: boolean }) {
  const [shown, setShown] = useState(PAGE)
  const seen = group.cards.slice(0, shown)
  const found = pattern(group)
  /* "A free read will fill it in" is true only while the reader is on. */
  const line = group.title === NO_REASON.title && !readerOn ? NO_REASON_OFF : (group.fix ?? group.note)
  return (
    <section className="rbs-group" role="group" aria-label={group.title}>
      <div className="rbs-group-head">
        <h3 className="rbs-group-title">{group.title}</h3>
        <span className="rbs-group-count bn-mono">{group.cards.length}</span>
      </div>
      {line === null ? null : (
        <p className="rbs-pointer">
          {line}
          {found === null ? null : (
            <>
              {' '}
              {found.n} of {group.cards.length} are in <a href={`#/inventory?box=${found.box}`}>{found.name}</a> and name no rarity.
            </>
          )}
        </p>
      )}
      <ul className="rbs-list">
        {seen.map((card) => (
          <Row key={card.key} card={card} kind={kind} />
        ))}
      </ul>
      {seen.length < group.cards.length ? (
        <Button variant="ghost" size="sm" onClick={() => setShown(shown + PAGE)} className="rbs-more">
          Show {PAGE} More
        </Button>
      ) : null}
    </section>
  )
}

/* The price list presses, held by `BandSheet` and not by the sheet's content: closing the sheet unmounts the content,
   and a download still out, or its failure, is there when the sheet is opened again. */
function usePriceLists(onFetched: () => void) {
  const [busy, setBusy] = useState<string | null>(null)
  const [here, setHere] = useState<ReadonlySet<string>>(new Set())
  const [failed, setFailed] = useState<{ readonly name: string; readonly failure: Failure } | null>(null)
  const fetchList = async (game: string, name: string) => {
    setBusy(game)
    setFailed(null)
    try {
      await fetchGameExport(game)
      setHere((was) => new Set(was).add(game))
      onFetched()
    } catch (err) {
      setFailed({ name, failure: describeFailure(err) })
    } finally {
      setBusy(null)
    }
  }
  return { busy, here, failed, fetchList }
}

/* ONE PRESS PER GAME. A run's own fetch needs a run, and a game's first cards have none: a run over cards that hold a
   free answer has nothing to send, so none starts. The press fetches the game's list and the free reader files them. */
function PriceLists({ cards, lists }: { readonly cards: readonly MatchSweepCard[]; readonly lists: ReturnType<typeof usePriceLists> }) {
  const games = new Map(cards.flatMap((card) => (card.game_id === undefined ? [] : [[card.game_id, card.game ?? card.game_id] as const])))
  const { busy, failed, fetchList } = lists
  /* A list fetched before a reload is here too, as the server says on each row of its game. */
  const here = new Set([...lists.here, ...cards.flatMap((card) => (card.list_here === true ? [card.game_id] : []))])
  const failure = failed?.failure ?? null
  const expired = failure !== null && needsSignIn(failure.code) ? failure : null
  const signIn = useSignIn(expired, expired !== null)
  const answered = expired !== null && signIn.answeredElsewhere(expired)
  return (
    <div className="rbs-lists">
      {[...games].map(([game, name]) =>
        here.has(game) ? (
          <p key={game} className="rbs-list-here" role="status">
            The {name} price list is here.
          </p>
        ) : (
          <Button key={game} size="sm" icon="refresh" busy={busy === game} disabled={busy !== null} onClick={() => void fetchList(game, name)}>
            Fetch {name} Price List
          </Button>
        ),
      )}
      {failed === null || answered ? null : expired !== null ? (
        <SignInNotice
          signIn={signIn}
          compact={false}
          stopped={`the ${failed.name} price list was not fetched`}
          code={expired.code}
          detail={expired.message}
        />
      ) : (
        <Notice
          tone={failureTone(failed.failure)}
          title={
            serverDidNotAnswer(failed.failure)
              ? `The app got no answer about the ${failed.name} price list.`
              : `The ${failed.name} price list was not fetched.`
          }
          code={failed.failure.code}
          detail={failed.failure.message}
        >
          {failed.failure.code === 'tcg_export_too_large'
            ? 'It is larger than this app downloads, so pressing again will not help. The cards keep their free answer. To have the limit raised, open What the server said and pass that message on.'
            : `Press Fetch ${failed.name} Price List to try again.`}
        </Notice>
      )}
    </div>
  )
}

export function BandSheet({
  open,
  onClose,
  data,
  figure,
  moved,
  busy,
  readerOn,
  onAgain,
}: {
  readonly open: boolean
  readonly onClose: () => void
  /** null before the first press: nothing to draw while the leave beat runs. */
  readonly data: BandSheetData | null
  /** The band's own figure for this count. It titles the sheet and follows the count live; the rows do not. */
  readonly figure: number
  /** The band's count differs from the snapshot. */
  readonly moved: boolean
  /** "Show it again" is reading. */
  readonly busy: boolean
  /** The background reader is switched on. */
  readonly readerOn: boolean
  readonly onAgain: () => void
}) {
  const kind = data?.kind ?? 'paid'
  const cards = data?.cards ?? null
  const groups = useMemo(() => (cards === null ? [] : groupsOf(kind, cards)), [kind, cards])
  const lists = usePriceLists(onAgain)
  const back = () => {
    onClose()
    window.location.hash = '#/capture'
  }
  const again = (
    <Button variant="ghost" size="sm" onClick={onAgain} disabled={busy}>
      Show it again
    </Button>
  )
  const line = (
    <>
      <span>The count has moved</span>
      {again}
    </>
  )
  return (
    <Sheet open={open} onClose={onClose} title={sheetHeading(kind, figure)} icon="list" className="review-band-sheet">
      <div className="rbs-moved" aria-live="polite">
        <Slot show={moved} ghost={again} className="rbs-moved-slot">
          {line}
        </Slot>
      </div>
      {data?.failed === true && cards === null ? (
        <EmptyState icon="alert" title="The cards did not load." actions={<Button onClick={onAgain}>Try again</Button>} />
      ) : cards === null ? (
        <Loading rows={4} label="Loading the cards" />
      ) : cards.length === 0 ? (
        /* A sheet opened above zero whose count has since fallen to it: one sentence, and the way back. A zero count opens nothing (B14). */
        <EmptyState icon="inbox" title="Nothing is left in this count." actions={<Button onClick={back}>Back to Capture</Button>} />
      ) : (
        <>
          {kind === 'unhinted' ? <p className="rbs-pointer">Name the set on the card.</p> : null}
          {kind === 'unadopted' ? (
            <>
              <p className="rbs-pointer">
                Each needs a TCGplayer price list of its whole game{readerOn ? '' : ', and the free reader on'}. Fetch a
                game’s list below if it is not here yet.{' '}
                {readerOn ? 'The free reader then files each card by itself.' : `${TURN_ON_READER} to file each card.`} If the set named
                on a card is wrong, press its row to correct it.
              </p>
              <PriceLists cards={cards} lists={lists} />
            </>
          ) : null}
          {groups.map((group) => (
            <GroupView key={group.key} group={group} kind={kind} readerOn={readerOn} />
          ))}
        </>
      )}
    </Sheet>
  )
}

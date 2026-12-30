import { useCallback, useRef, useState } from 'react'

import { describeFailure, fetchLiveExport, LIVE_READ_CODES, needsSignIn, reconcileLive, type Failure, failureTone, unconfirmedWrite } from './server'
import { readUpload } from './csvUpload'
import { count } from './kit/dataRules'
import { Button, Icon, Notice, Sheet } from './kit'
import { toast } from './kit/toast'
import { DropZone } from './RunsDrop'
import { whenLabel } from './RunsStage'
import { LogWell } from './RunsLog'
import { SignInNotice, useSignIn } from './SignIn'
import './LiveReconcile.css'

/* A MATCH THE COMMAND STOPPED MAY HAVE WRITTEN before it stopped, so the screen never says it did not. */
const MATCH_UNCONFIRMED = unconfirmedWrite(
  'match',
  'Fetch your live listings again, and read the preview before you match the store.',
)

/** What a preview's match would move. With no quantity to move it speaks of the live quantities alone,
 *  since a match also records the check and what it learned about each listing. A sale the export already
 *  shows is still taken off here, so a match can raise what is for sale. */
function previewSaid(counts: NonNullable<Awaited<ReturnType<typeof reconcileLive>>['counts']> | null): string {
  const press = 'Press Match the store below to write it.'
  if (counts === null) return `What the server said lists what would change. ${press}`
  const would = [
    counts.copies > 0 ? `correct ${count(counts.copies, 'live copy', 'live copies')}` : '',
    counts.recorded > 0 ? `record ${count(counts.recorded, 'listing')} it has not seen` : '',
  ].filter(Boolean)
  const caughtUp = counts.caught_up
    ? `This export already shows ${count(counts.caught_up, 'sale')} that the store still takes off, so the copies for sale may go up.`
    : ''
  if (would.length === 0 && caughtUp === '') {
    return 'Nothing would change in the live quantities, and there is no new listing to record. Press Match the store below to record this check.'
  }
  const moved =
    would.length === 0
      ? 'No live copy would be corrected, and there is no new listing to record.'
      : `The store would ${would.join(' and ')}.`
  return [moved, caughtUp, press].filter(Boolean).join(' ')
}

/* THE FOURTH COMMAND, OVER THE WHOLE STORE (D87), as a sheet off the Runs header.
 *
 * Not run-scoped, and drawn apart from the runs because of it: it settles the live
 * quantities `pipeline/join.py`'s cap arithmetic reads, over every SKU at once, against one
 * live export — TCGplayer's My Pricing. Two presses, and the first writes nothing: the
 * preview is read, then the store is reconciled. The picked file is held so the second press
 * sends the same bytes the preview described. */
export function LiveReconcile({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<string | null>(null)
  const [wrote, setWrote] = useState(false)
  /** Set when the command stopped with an error (`ok` false): its report is a refusal, not a preview. */
  const [refused, setRefused] = useState<{ readonly exit: number; readonly write: boolean } | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)

  /* HOW OLD THE STORE'S `live` READING IS. A live figure drawn with no age reads as a fact
     about the marketplace when it is a fact about the last time the store looked, and this
     sheet is where that look happens — so it is where the age is said.
     THE STORE'S READING TIME COMES WITH AN ANSWER (`live_read_at`). Until one has landed it is unknown, which is
     not the same as an answer that says no time is on record. */
  const [readAt, setReadAt] = useState<string | null | undefined>(undefined)
  /** What a preview would change, or a match left as it was, as the command counted it. */
  const [counts, setCounts] = useState<NonNullable<Awaited<ReturnType<typeof reconcileLive>>['counts']> | null>(null)
  const held = useRef<Awaited<ReturnType<typeof readUpload>> | null>(null)
  /** The live export the SERVER holds, by name — the fetched counterpart to `held`'s bytes. */
  const fetchedName = useRef<string | null>(null)
  const [fetching, setFetching] = useState(false)

  const send = useCallback(async (write: boolean) => {
    const file = held.current
    const named = fetchedName.current
    /* ONE DOCUMENT, FROM WHICHEVER DOOR (D104) — the markdown sheet's rule, and the same
       reason: the preview the operator read and the write that follows must describe one
       reading, and a fetched file is the server's rather than this screen's. */
    if (file === null && named === null) return
    setBusy(true)
    setFailure(null)
    try {
      const answer = await reconcileLive(file, {
        write,
        ...(named === null ? {} : { fetched: named }),
      })
      setReport(answer.console)
      setWrote(answer.wrote)
      setRefused(answer.ok ? null : { exit: answer.exit_code, write })
      setCounts(answer.counts ?? null)
      if (answer.live_read_at !== undefined) setReadAt(answer.live_read_at)
      else if (answer.wrote) setReadAt(new Date().toISOString())
      if (answer.wrote) {
        const left = (answer.counts?.held ?? 0) + (answer.counts?.kept ?? 0)
        toast({
          kind: 'ok',
          title: 'Store reconciled',
          body: left === 0 ? 'Live quantities written for every SKU in the store.' : `${count(left, 'listing')} left as ${left === 1 ? 'it was' : 'they were'}.`,
        })
      }
    } catch (err) {
      setFailure(describeFailure(err))
    } finally {
      setBusy(false)
    }
  }, [])

  const take = useCallback(
    (files: File[]) => {
      const file = files[0]
      if (file === undefined) return
      setReport(null)
      setWrote(false)
      setFailure(null)
      setFileName(file.name)
      fetchedName.current = null
      void readUpload(file)
        .then((upload) => {
          held.current = upload
          return send(false)
        })
        .catch((err) => setFailure(describeFailure(err)))
    },
    [send],
  )

  const fetchLive = () => {
    void (async () => {
      setFetching(true)
      setFailure(null)
      try {
        const answer = await fetchLiveExport()
        held.current = null
        fetchedName.current = answer.fetched
        setFileName(answer.fetched)
        await send(false)
      } catch (err) {
        setFailure(describeFailure(err))
      } finally {
        setFetching(false)
      }
    })()
  }

  /* A fetch that a missing TCGplayer sign-in stopped is answered by the one press (`SignIn.tsx`). */
  const signedOut = failure !== null && needsSignIn(failure.code) ? failure : null
  const signIn = useSignIn(failure, signedOut !== null)
  /* The sheet stays mounted while shut: a refusal from before a save made elsewhere is not said again. */
  const answered = signedOut !== null && signIn.answeredElsewhere(signedOut)

  /* A match leaves some listings as they were, so the store does not match TCGplayer for those. */
  const heldBack = counts?.held ?? 0
  const keptNewer = counts?.kept ?? 0

  /* THE KIT'S OWN SHEET (D275): focus lands inside on open, stays inside under Tab, and
     returns to the opener on close. Nothing closes it while a read or a write is in flight —
     `busy` is the hold, and it covers both presses of the two-step gate. */
  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title="Check what is live"
      icon="refresh"
      className="livecheck"
      footer={
        report === null || wrote || refused !== null ? null : (
          /* Absent until the preview has answered: the control that settles does not exist
             before there is anything to read, or after a refusal. */
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Not now
            </Button>
            <Button variant="primary" icon="check" busy={busy} disabled={busy} onClick={() => void send(true)}>
              Match the store
            </Button>
          </>
        )
      }
    >
        <div className="livecheck-body">
          <p className="livecheck-says">
            Compares what TCGplayer holds with every card in the store. It is free, and it marks no card sold.
          </p>

          <p className="livecheck-age">
            <Icon name="clock" size={14} />
            <span>
              {readAt === undefined
                ? 'The time of the last check shows with the preview.'
                : readAt === null
                  ? 'No time is on record for the last check.'
                  : `Last checked ${whenLabel(readAt)}.`}
            </span>
          </p>

          {/* THE SAME DOCUMENT THE MARKDOWN SHEET FETCHES, AND THE SAME FILE (D104). An
              operator who marks down and then reconciles is acting on ONE reading rather than
              two downloads taken minutes apart — which matters here more than there, because
              this is the press that writes `live` for every SKU in the store. */}
          <div className="livecheck-fetch">
            <Button
              variant="primary"
              icon="refresh"
              busy={fetching}
              disabled={busy || fetching}
              onClick={fetchLive}
            >
              {/* THE PRESS KEEPS ITS WORDS WHILE IT RUNS (D313): the spinner, and a status line. */}
              Fetch your live listings
            </Button>
            <span className="bn-sr" role="status">
              {fetching ? 'Asking TCGplayer…' : ''}
            </span>
          </div>

          <div className="livecheck-pick">
            <DropZone
              title="Drop the “My Pricing” export here"
              hint="or click to choose the .csv"
              fileName={fileName}
              disabled={busy}
              onFiles={take}
            />
          </div>

          {busy && report === null ? (
            <p className="livecheck-status" role="status">
              <span className="bn-dot bn-dot-accent" /> Comparing the export with the store…
            </p>
          ) : null}

          {failure === null || answered ? null : signedOut !== null ? (
            <SignInNotice
              signIn={signIn}
              compact={false}
              stopped="your live listings were not fetched"
              code={signedOut.code}
              detail={signedOut.message}
              again={
                <Button size="sm" icon="refresh" disabled={busy || fetching} onClick={fetchLive}>
                  Try Again
                </Button>
              }
            />
          ) : (
            <Notice tone={failureTone(failure)} code={LIVE_READ_CODES.has(failure.code) ? undefined : failure.code}>
              {/* A failed read the server gave no words for still needs a sentence here: this notice has no title. */}
              {failure.message || 'The live listings could not be read.'}
            </Notice>
          )}

          {report === null ? null : (
            <>
              {refused !== null ? (
                <Notice
                  tone="danger"
                  title={refused.write ? MATCH_UNCONFIRMED.title : 'The check stopped, and nothing was written'}
                  code={`exit ${refused.exit}`}
                >
                  {refused.write
                    ? MATCH_UNCONFIRMED.body
                    : 'What the server said holds the reason. Then fetch your live listings again, or drop a new export.'}
                </Notice>
              ) : wrote && heldBack + keptNewer > 0 ? (
                <Notice tone="warn" title="Some listings were left as they were">
                  {heldBack > 0
                    ? `${count(heldBack, 'listing')} ${heldBack === 1 ? 'was' : 'were'} published too recently for this export to show ${heldBack === 1 ? 'it' : 'them'}. `
                    : null}
                  {keptNewer > 0 ? `${count(keptNewer, 'listing')} ${keptNewer === 1 ? 'is' : 'are'} newer in the store than in this export. ` : null}
                  Fetch your live listings again later, then match the store. Nothing was marked sold.
                </Notice>
              ) : wrote ? (
                <Notice tone="ok" title="The store now matches TCGplayer">
                  Nothing was marked sold.
                </Notice>
              ) : (
                <Notice tone="info" title="Preview — nothing written yet">
                  {previewSaid(counts)}
                </Notice>
              )}
              <LogWell
                text={report}
                label={refused !== null ? 'What the check printed' : wrote ? 'What changed' : 'What would change'}
                className="livecheck-console"
                maxHeight={420}
                /* A command that stopped prints its reason last, so that log opens at its end. */
                fromTop={refused === null}
              />
            </>
          )}
        </div>
    </Sheet>
  )
}

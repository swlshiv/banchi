/* The motion trace — D19's Tier-1 tuning instrument, built the day the rig session asked.
 *
 * One feeder pass with this recording answers every question the thresholds in motion.ts
 * were derived without: the feeder's true period and jitter, how much of each cycle the
 * card is MOVING versus SITTING STILL (the one number nobody has ever measured), and
 * whether the gates decided correctly at each settle. The file downloads from the HUD and
 * is small enough to hand to a session (~3 MB for a ten-minute run), which is the whole
 * point — tuning happens offline against the trace instead of costing another rig trip.
 *
 * WHAT IS RECORDED, AND WHY EXACTLY THIS:
 *
 *   frames     [t, d, dBase, luma] for every frame the machine saw. The full timing
 *              signal — period, jitter, t_move/t_still all fall out of it — at ~26 bytes a
 *              frame instead of the ~2 KB the grid itself would cost. `dBase` joined it on
 *              2026-08-31 (D81) because it is now the number the presence gate decides on,
 *              and a trace that cannot show why a card was refused cannot re-score that
 *              refusal. `luma` stays as evidence about the LIGHTING and gates nothing.
 *   events     every fire/suppression/stall, WITH the quantised watch-region pixels of
 *              the frame that triggered it. The novelty and luma gates decided on those
 *              exact pixels, so an offline re-run of the gates against different
 *              thresholds needs precisely these frames and no others.
 *   keyframes  the watch region roughly once a second, so background drift and a
 *              mis-aimed region are visible offline too.
 *
 * A `dispenser` block, when the dealer has one, carries its link log on the same clock
 * (docs/specs/dispenser.md).
 *
 * NOT recorded: continuous frames. That is Tier-2 video territory, and D19 keeps it a
 * rig-day debugging instrument at most. This file is a signal, not a tape.
 *
 * Lives beside motion.ts rather than inside it because the trigger must not grow a
 * recorder the seam never asked for: motion.ts exposes one optional per-frame callback,
 * and everything here is what the SCREEN chooses to do with it.
 */

import type { DealerLog } from './dealer'
import { GRID_H, GRID_W, ROI_X0, ROI_X1, ROI_Y0, ROI_Y1 } from './motion'

/* A forgotten armed session must not eat the tab. 200k frames is ~110 minutes at 30fps
 * and ~20 MB of rows; past it the trace marks itself truncated and stops growing. */
const MAX_FRAMES = 200_000

/* Base64 in chunks: String.fromCharCode(...whole) overflows the argument limit on a
 * frame worth of bytes, and byte-at-a-time concatenation is quadratic. */
function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 8192
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

function quantize(cells: Float32Array): Uint8Array {
  const out = new Uint8Array(cells.length)
  for (let i = 0; i < cells.length; i += 1) {
    const v = cells[i] as number
    out[i] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v)
  }
  return out
}

/** Which machine recorded this. ONE VALUE AGAIN AS OF 2026-09-11: the cadence trigger D144
 *  added is deleted and nothing writes `'cadence'` any more.
 *
 *  THE FIELD STAYS, AND SO DOES THE OTHER VALUE IN THE FILES. `harness/traces/` banks one
 *  session recorded under that machine and it is evidence about a rig, not about a trigger —
 *  `scripts/score-trace.py` still reads the field and still prints what it says, so a trace
 *  saved in September can never be silently re-attributed to a machine that did not record
 *  it. Narrowing the WRITER's type is what is correct here; narrowing the file format would
 *  be rewriting history. */
export type TraceTrigger = 'motion'

type TraceEvent = { t: number; event: string; frame: string }
type TraceKeyframe = { t: number; frame: string }
type TraceMark = { t: number; name: string; card: number }

export class MotionTrace {
  private readonly params: Record<string, unknown>
  private readonly trigger: TraceTrigger
  private frames: Array<[number, number, number, number]> = []
  private events: TraceEvent[] = []
  private keyframes: TraceKeyframe[] = []
  private marks: TraceMark[] = []
  private firstAt: number | null = null
  private lastKeyframeAt = -Infinity
  private truncated = false

  constructor(params: Record<string, unknown>, trigger: TraceTrigger = 'motion') {
    this.params = params
    this.trigger = trigger
  }

  get frameCount(): number {
    return this.frames.length
  }

  /** One frame, as the trigger's onFrame callback delivers it. `cells` is the sampler's
   *  REUSED buffer — anything kept is quantised into a fresh array here, the same copy
   *  rule the machine itself lives by. */
  record(
    tMs: number,
    d: number,
    dBase: number,
    luma: number,
    event: string | null,
    cells: Float32Array,
  ): void {
    if (this.truncated) return
    if (this.frames.length >= MAX_FRAMES) {
      this.truncated = true
      return
    }
    if (this.firstAt === null) this.firstAt = tMs
    const t = Math.round((tMs - this.firstAt) * 10) / 10
    this.frames.push([
      t,
      Math.round(d * 100) / 100,
      Math.round(dBase * 100) / 100,
      Math.round(luma * 10) / 10,
    ])
    if (event !== null) {
      this.events.push({ t, event, frame: toBase64(quantize(cells)) })
    } else if (t - this.lastKeyframeAt >= 1000) {
      this.lastKeyframeAt = t
      this.keyframes.push({ t, frame: toBase64(quantize(cells)) })
    }
  }

  /** A named moment outside the frame loop (the dispenser's photo taken, save answered, START
   *  sent), on the frame clock; `toJSON` writes it relative to the first frame (or first mark). */
  mark(name: string, card: number, tMs: number = performance.now()): void {
    this.marks.push({ t: tMs, name, card })
  }

  /** The file, self-describing: the thresholds that produced these events travel with
   *  the evidence, so a trace can never be scored against the wrong parameters. */
  toJSON(dispenser?: DealerLog): string {
    /* One zero for marks and dispenser entries: the first frame, else the first of either. A
       dispenser entry from before this recording was armed has a negative `t`. */
    const zero = this.firstAt ?? this.marks[0]?.t ?? dispenser?.entries[0]?.t ?? 0
    const since = (t: number) => Math.round((t - zero) * 10) / 10
    return JSON.stringify({
      /* 2 SINCE 2026-08-31 (D81), AND THE BUMP IS LOAD-BEARING: a v1 row is
         [t, d, luma] and a v2 row is [t, d, dBase, luma], so a scorer that read the third
         column as brightness would read a v2 trace as a rig with no light in it.
         `scripts/score-trace.py` branches on this field. */
      version: 2,
      kind: 'banchi-motion-trace',
      /* SINCE D144. Absent in every trace recorded before it, which the scorer reads as
         `motion` — the only machine there was. */
      // a dispenser-only file had no motion run, so it names no machine
      trigger: this.frames.length === 0 && dispenser !== undefined ? undefined : this.trigger,
      recorded_at: new Date().toISOString(),
      params: this.params,
      grid: { w: GRID_W, h: GRID_H, roi: [ROI_X0, ROI_Y0, ROI_X1, ROI_Y1] },
      truncated: this.truncated,
      frames: this.frames,
      events: this.events,
      keyframes: this.keyframes,
      marks: this.marks.map((m) => ({ ...m, t: since(m.t) })),
      ...(dispenser === undefined
        ? {}
        : {
            dispenser: {
              dropped: dispenser.dropped,
              entries: dispenser.entries.map((e) => ({ ...e, t: since(e.t), at: new Date(e.at).toISOString() })),
            },
          }),
    })
  }

  /** Hand the operator the file. A plain <a download> in the owner's own browser —
   *  nothing goes near the capture server, because the trace is a tuning artifact and
   *  the store holds inventory, not diagnostics. */
  download(dispenser?: DealerLog): void {
    const blob = new Blob([this.toJSON(dispenser)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `motion-trace-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
    anchor.click()
    URL.revokeObjectURL(url)
  }
}

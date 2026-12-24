import { useCallback, useEffect, useRef, useState } from 'react'

import { describeFailure, serverDidNotAnswer, type Failure } from './server'

/* ONE READ THAT SAYS WHY IT HAS NOTHING, AND CAN BE ASKED AGAIN. */

export type Read<T> = {
  /** The last answer for this key, or null before one and after a failure. */
  readonly data: T | null
  /** Why the last read of this key has no answer, as an owner-side screen draws it. */
  readonly failure: Failure | null
  /** No answer and no failure for this key yet. A second read of the same key is not `loading`. */
  readonly loading: boolean
  /** A `retry` is out: what is drawn is still the answer before it. */
  readonly busy: boolean
  /** Read again. What the screen drew stays until the new answer lands. */
  readonly retry: () => void
  /** Take an answer the caller read itself, as a poll does. */
  readonly put: (data: T) => void
}

/** `describeFailure` for a read. One that got no answer may pass on a second press, so it offers one: the code a
 *  dropped connection carries is a refusal for a change only. So may one with no error body (`http_error`), which
 *  something in front of the server wrote. */
export function describeReadFailure(err: unknown): Failure {
  const failure = describeFailure(err)
  return serverDidNotAnswer(failure) || failure.code === 'http_error' ? { ...failure, kind: 'retry' } : failure
}

/** Reads once for each `key`, and again on `retry`. `ready` holds the read back until it turns true. */
export function useRead<T>(read: () => Promise<T>, key: string | number = '', ready = true): Read<T> {
  /* `again` is the ask this answer is for, so a press reads busy on its own frame. */
  const [result, setResult] = useState<{ readonly key: string | number; readonly again: number; readonly data: T | null; readonly failure: Failure | null } | null>(null)
  const [again, setAgain] = useState(0)
  const latest = useRef(read)
  latest.current = read
  useEffect(() => {
    if (!ready) return
    let alive = true
    latest.current()
      .then((data) => {
        if (alive) setResult({ key, again, data, failure: null })
      })
      .catch((err: unknown) => {
        // A second read that fails keeps the last answer for this key beside the failure.
        if (alive) setResult((was) => ({ key, again, data: was?.key === key ? was.data : null, failure: describeReadFailure(err) }))
      })
    return () => {
      alive = false
    }
  }, [key, again, ready])
  const mine = result?.key === key ? result : null
  const retry = useCallback(() => setAgain((n) => n + 1), [])
  const current = useRef(key)
  current.current = key
  const asked = useRef(again)
  asked.current = again
  const put = useCallback((data: T) => setResult({ key: current.current, again: asked.current, data, failure: null }), [])
  return { data: mine?.data ?? null, failure: mine?.failure ?? null, loading: mine === null, busy: mine !== null && mine.again !== again, retry, put }
}

import { useCallback, useEffect, useRef, useState } from 'react'

import { describeFailure, type Failure } from './server'

/* ONE READ THAT SAYS WHY IT HAS NOTHING, AND CAN BE ASKED AGAIN. */

export type Read<T> = {
  /** The last answer for this key, or null before one and after a failure. */
  readonly data: T | null
  /** Why the last read of this key has no answer, as an owner-side screen draws it. */
  readonly failure: Failure | null
  /** No answer and no failure for this key yet. A second read of the same key is not `loading`. */
  readonly loading: boolean
  /** Read again. What the screen drew stays until the new answer lands. */
  readonly retry: () => void
  /** Take an answer the caller read itself, as a poll does. */
  readonly put: (data: T) => void
}

/** Reads once for each `key`, and again on `retry`. `ready` holds the read back until it turns true. */
export function useRead<T>(read: () => Promise<T>, key: string | number = '', ready = true): Read<T> {
  const [result, setResult] = useState<{ readonly key: string | number; readonly data: T | null; readonly failure: Failure | null } | null>(null)
  const [again, setAgain] = useState(0)
  const latest = useRef(read)
  latest.current = read
  useEffect(() => {
    if (!ready) return
    let alive = true
    latest.current()
      .then((data) => {
        if (alive) setResult({ key, data, failure: null })
      })
      .catch((err: unknown) => {
        // A second read that fails keeps the last answer for this key beside the failure.
        if (alive) setResult((was) => ({ key, data: was?.key === key ? was.data : null, failure: describeFailure(err) }))
      })
    return () => {
      alive = false
    }
  }, [key, again, ready])
  const mine = result?.key === key ? result : null
  const retry = useCallback(() => setAgain((n) => n + 1), [])
  const current = useRef(key)
  current.current = key
  const put = useCallback((data: T) => setResult({ key: current.current, data, failure: null }), [])
  return { data: mine?.data ?? null, failure: mine?.failure ?? null, loading: mine === null, retry, put }
}

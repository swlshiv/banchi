import { useEffect, useRef, useState } from 'react'
import { Icon, IconButton } from './kit'
import { toast } from './kit/toast'
import './Runs.css'

/* A COMMAND'S STDOUT, VERBATIM, in a well: a mono log that follows its tail, counts its
 * lines, folds, and copies. Nothing here summarises what a command said — the log is the
 * receipt, and being able to grep what you saw is the point of showing it.
 * A report the person reads before the next press passes `fromTop`: it opens at its first line, where its warnings are.
 * The log of a command that stopped does not: it opens at its end, where the reason stands. */
export function LogWell({
  text,
  label,
  className,
  defaultOpen = true,
  maxHeight,
  fromTop = false,
}: {
  readonly text: string
  readonly label: string
  readonly className?: string
  readonly defaultOpen?: boolean
  readonly maxHeight?: number
  readonly fromTop?: boolean
}) {
  const box = useRef<HTMLPreElement | null>(null)
  const [open, setOpen] = useState(defaultOpen)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (box.current !== null) box.current.scrollTop = fromTop ? 0 : box.current.scrollHeight
  }, [text, open, fromTop])

  if (text.trim() === '') return null
  const lines = text.replace(/\n$/, '').split('\n').length

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      /* A plain-http address has no clipboard and a browser may refuse it. A toast draws over a sheet. */
      toast({ kind: 'refusal', title: 'The text was not copied.', body: 'Select the text in the log and copy it by hand.' })
    }
  }

  return (
    <div className={`runslog${open ? '' : ' runslog-closed'}`}>
      <div className="runslog-head">
        <button type="button" className="runslog-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Icon name="chevronDown" size={14} className="runslog-chev" />
          <span className="runslog-label">{label}</span>
          <span className="runslog-lines">
            {lines} line{lines === 1 ? '' : 's'}
          </span>
        </button>
        <IconButton size="sm" icon={copied ? 'check' : 'copy'} label="Copy" name={`Copy ${label.toLowerCase()}`} onClick={() => void copy()} />
        <span className="bn-sr" role="status">
          {copied ? 'Copied' : ''}
        </span>
      </div>
      {open ? (
        <pre
          className={['run-console', className ?? ''].filter(Boolean).join(' ')}
          ref={box}
          aria-label={label}
          tabIndex={0}
          style={maxHeight === undefined ? undefined : { maxHeight }}
        >
          {text}
        </pre>
      ) : null}
    </div>
  )
}

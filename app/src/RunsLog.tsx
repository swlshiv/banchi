import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, IconButton, ServerSaid } from './kit'
import './Runs.css'

/* A COMMAND'S STDOUT, VERBATIM, in a well: a mono log that follows its tail, counts its
 * lines, folds, and copies. It stands behind the closed "What the server said" (D210, D269), so the
 * screen around it says in a plain sentence what happened.
 * A report the person reads before the next press passes `fromTop`: it opens at its first line, where its warnings are.
 * The log of a command that stopped does not: it opens at its end, where the reason stands.
 * `children` is more raw text that belongs with the log, such as a path. */
export function LogWell({
  text,
  label,
  className,
  maxHeight,
  fromTop = false,
  children,
}: {
  readonly text: string
  readonly label: string
  readonly className?: string
  readonly maxHeight?: number
  readonly fromTop?: boolean
  readonly children?: ReactNode
}) {
  const box = useRef<HTMLPreElement | null>(null)
  const [open, setOpen] = useState(true)
  /* A closed disclosure has no layout, so the log is scrolled once it is shown. */
  const [shown, setShown] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)

  useEffect(() => {
    if (box.current !== null) box.current.scrollTop = fromTop ? 0 : box.current.scrollHeight
  }, [text, open, shown, fromTop])

  if (text.trim() === '') return null
  const lines = text.replace(/\n$/, '').split('\n').length

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied('yes')
    } catch {
      /* Refused, or absent over plain http. The text is still selectable in the well. */
      setCopied('no')
    }
    window.setTimeout(() => setCopied(null), 1600)
  }

  return (
    <ServerSaid className="bn-said-alone" onToggle={setShown}>
      <div className={`runslog${open ? '' : ' runslog-closed'}`}>
        <div className="runslog-head">
          <button type="button" className="runslog-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <Icon name="chevronDown" size={14} className="runslog-chev" />
            <span className="runslog-label">{label}</span>
            <span className="runslog-lines">{copied === 'no' ? 'Not copied' : `${lines} line${lines === 1 ? '' : 's'}`}</span>
          </button>
          <IconButton size="sm" icon={copied === 'yes' ? 'check' : copied === 'no' ? 'alert' : 'copy'} label="Copy" name={`Copy ${label.toLowerCase()}`} onClick={() => void copy()} />
          <span className="bn-sr" role="status">
            {copied === 'yes' ? 'Copied' : copied === 'no' ? 'The clipboard refused. Select the text to copy it.' : ''}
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
      {children}
    </ServerSaid>
  )
}

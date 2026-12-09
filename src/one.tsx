import { useEffect, useId, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { WINDOW_SAYS, copySaid, whenSaid, whoSaid } from '@/said'

import { TITLE_MAX, sizeSaid } from '../limits.ts'
import type { PrototypeView, VersionView } from '../shapes.ts'
import type { DoAct } from './app.tsx'

/**
 * One prototype: a row that opens. Everything in it is text. Nothing here frames, links to, or is given a byte of
 * what was handed in.
 */
export function One({ one, open, busy, onOpen, act }: { one: PrototypeView; open: boolean; busy: boolean; onOpen: () => void; act: DoAct }) {
  const id = useId()
  const newest = one.versions[0]!
  const versions = one.versions.length === 1 ? `version ${newest.n}` : `version ${newest.n}, ${one.versions.length} kept`
  return (
    <li className="bg-card min-w-0 rounded-md border" data-prototype={one.id}>
      <h2 className="min-w-0 text-sm font-normal">
        <button type="button" aria-expanded={open} aria-controls={`${id}-more`} className="hover:bg-accent focus-visible:ring-ring flex w-full min-w-0 flex-col rounded-md p-2 text-left outline-none focus-visible:ring-2" onClick={onOpen}>
          <span className="max-w-full font-medium [overflow-wrap:anywhere]" title={one.title}>
            <span aria-hidden>{open ? '▾ ' : '▸ '}</span>
            {one.title}
            <span className="sr-only">, </span>
          </span>
          <span className="text-muted-foreground max-w-full text-xs [overflow-wrap:anywhere]">
            {versions} · {sizeSaid(newest.bytes)} · {whenSaid(newest.at)} · {whoSaid(newest)}
          </span>
        </button>
      </h2>
      <div id={`${id}-more`} hidden={!open} className="min-w-0 px-2 pb-2">
        {open ? <More one={one} newest={newest} busy={busy} act={act} /> : null}
      </div>
    </li>
  )
}

function More({ one, newest, busy, act }: { one: PrototypeView; newest: VersionView; busy: boolean; act: DoAct }) {
  const why = useId()
  const [naming, setNaming] = useState(false)
  const renameButton = useRef<HTMLButtonElement>(null)
  /* Set when naming ends, so the keyboard goes back to the button once it is drawn again. */
  const back = useRef(false)
  const done = () => {
    back.current = true
    setNaming(false)
  }
  useEffect(() => {
    if (naming || !back.current) return
    back.current = false
    renameButton.current?.focus()
  }, [naming])
  const remove = () =>
    act({ op: 'remove', id: one.id, newest: newest.n }, (did) => ({ text: `Removed “${one.title}”.`, ...(did.trash ? { undo: { op: 'put-back', trash: did.trash } } : {}) }))
  const removeOlder = () =>
    act({ op: 'remove-older', id: one.id, newest: newest.n }, (did) => ({
      text: `Removed the older versions of “${one.title}”.`,
      ...(did.trash ? { undo: { op: 'put-back', trash: did.trash } } : {}),
    }))

  return (
    <div className="flex min-w-0 flex-col gap-2 text-xs">
      {newest.note ? <p className="[overflow-wrap:anywhere]">{newest.note}</p> : null}
      {copySaid(newest) ? <p>{copySaid(newest)}</p> : null}

      <div className="flex min-w-0 flex-col gap-1">
        {/* Not `disabled`: it keeps its place in the tab order, so its reason can be reached and heard. */}
        <Button size="sm" variant="outline" aria-disabled="true" aria-describedby={why} className="h-auto min-h-8 max-w-full self-start py-1 whitespace-normal opacity-60" onClick={(event) => event.preventDefault()}>
          Show in its own window
        </Button>
        <p id={why} className="text-muted-foreground [overflow-wrap:anywhere]">
          {WINDOW_SAYS}
        </p>
      </div>

      <h3 className="font-medium">Versions</h3>
      <ol aria-label={`Versions of ${one.title}`} className="flex min-w-0 flex-col gap-1">
        {one.versions.map((version) => (
          <li key={version.n} className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-medium">{version.n}</span> · {sizeSaid(version.bytes)} · <time dateTime={version.at}>{whenSaid(version.at)}</time> · {whoSaid(version)}
            {version.from ? ` · copied from ${version.from}` : ''}
            {version.n !== newest.n && version.note ? ` · ${version.note}` : ''}
            {version.n !== newest.n && copySaid(version) ? ` · ${copySaid(version)}` : ''}
          </li>
        ))}
      </ol>

      {naming ? (
        <Rename one={one} busy={busy} act={act} onDone={done} />
      ) : (
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button ref={renameButton} size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => setNaming(true)}>
            Rename
          </Button>
          {one.versions.length > 1 ? (
            <Button size="sm" variant="outline" className="h-auto min-h-7 max-w-full py-1 whitespace-normal" disabled={busy} onClick={() => void removeOlder()}>
              Remove older versions
            </Button>
          ) : null}
          <Button size="sm" variant="outline" className="h-7" disabled={busy} aria-label={`Remove ${one.title}`} onClick={() => void remove()}>
            Remove
          </Button>
        </div>
      )}
    </div>
  )
}

function Rename({ one, busy, act, onDone }: { one: PrototypeView; busy: boolean; act: DoAct; onDone: () => void }) {
  const field = useId()
  /* The name as it was when the person began: the server refuses the change if it is another by then. */
  const [from] = useState(one.title)
  const [title, setTitle] = useState(one.title)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const save = async () => {
    const to = title.trim()
    if (!to) return
    if (to === from) return onDone()
    const ok = await act({ op: 'rename', id: one.id, from, to }, (did) => ({
      text: `Renamed to “${to}”.`,
      undo: { op: 'rename', id: one.id, from: to, to: did.was ?? from, undo: did.undo },
    }))
    if (ok) onDone()
  }
  return (
    <form
      className="flex min-w-0 flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <label htmlFor={field}>Name</label>
      <Input
        id={field}
        ref={input}
        className="h-8 min-w-0 text-xs"
        maxLength={TITLE_MAX}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          onDone()
        }}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" className="h-7" disabled={busy || !title.trim()}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-7" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

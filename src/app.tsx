import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { inSubtree, spaceIdsOf, type SpaceLike } from 'kehikot-module-protocol'
import { Cover, coverFor, useFocus, useServerStanding } from 'kehikot-module-protocol/client/react'

import { Button } from '@/components/ui/button'
import { One } from '@/one'
import { gitSaid, removedSaid, spaceSaid, whenSaid } from '@/said'
import { api as realApi, type Api } from '@/wire/api'
import { useKehikot, type Host } from '@/wire/use-kehikot'

import type { Ask, PrototypeView, ShelfView } from '../shapes.ts'

export function App() {
  return <Screen host={useKehikot()} />
}

/** Everything drawn, from a plain `Host`, so a test draws it with a made-up place. */
export function Screen({ host, api = realApi }: { host: Host; api?: Api }) {
  const server = useServerStanding()
  const [again, setAgain] = useState(0)
  const cover = coverFor({ ...host, server }, { project: true })
  return (
    <div className="flex h-screen min-w-0 flex-col text-sm">
      <main aria-label="Prototypes" className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
        {cover ? (
          <Cover state={cover} name="Prototypes" onRetry={() => setAgain((n) => n + 1)} />
        ) : (
          <Shelf key={`${host.projectPath}:${again}`} host={host} api={api} />
        )}
      </main>
    </div>
  )
}

/** What the person was told last, and how to take it back. */
interface Said {
  text: string
  failed?: boolean
  undo?: Ask
}

const where = (one: PrototypeView): string[] => (one.space ?? []).map((step) => step.id)

/** One space's prototypes in a view: the space, how deep it is under the viewed one, and its rows. */
interface Group {
  key: string
  space: PrototypeView['space']
  depth: number
  rows: PrototypeView[]
}

/**
 * The rows nested like the tree: one group per space, in the order the server sends them (the tree's), each as deep
 * under the viewed space as it is in the tree. The viewed space's own group is first and has no heading. Pure.
 */
export function groupsOf(rows: readonly PrototypeView[], view: SpaceLike | null): Group[] {
  const top = spaceIdsOf(view).length
  const groups = new Map<string, Group>()
  for (const one of rows) {
    const key = where(one).join('/')
    if (!groups.has(key)) groups.set(key, { key, space: one.space, depth: Math.max(0, where(one).length - top), rows: [] })
    groups.get(key)!.rows.push(one)
  }
  return [...groups.values()]
}

/** The prototypes of one project: the space the person stands in, and every space under it, nested like the tree. */
function Shelf({ host, api }: { host: Host; api: Api }) {
  const projectPath = host.projectPath!
  const [shelf, setShelf] = useState<ShelfView | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [said, setSaid] = useState<Said | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const undo = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  /* Answers are drawn in the order they were asked for: a slow read never draws over a newer one. */
  const asked = useRef(0)
  const live = useRef(true)

  const reread = useCallback(() => {
    const turn = ++asked.current
    api.read(projectPath).then(
      (read) => {
        if (!live.current || turn !== asked.current) return
        setShelf(read)
        setFailed(null)
      },
      (error: unknown) => live.current && turn === asked.current && setFailed(error instanceof Error ? error.message : String(error)),
    )
  }, [api, projectPath])

  useEffect(() => {
    live.current = true
    reread()
    const stop = api.watch(projectPath, reread)
    /* What changed outside this module (a pull, another copy of it) is seen on coming back. */
    const back = () => document.visibilityState !== 'hidden' && reread()
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      live.current = false
      stop()
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [api, projectPath, reread])

  /* Where the person went: what was open was about the place before. */
  const place = JSON.stringify([host.space?.path.map((step) => step.id) ?? null, host.space?.picked ?? [], host.epic, host.parts.filter((part) => part.picked).map((part) => part.id)])
  useEffect(() => {
    setOpen(null)
  }, [place])

  /** Do one thing. Resolves true when it was done; the sentence is said either way. */
  const act = useCallback(
    async (ask: Ask, done: (did: { trash?: string; was?: string; undo?: boolean }) => Said): Promise<boolean> => {
      setBusy(true)
      const turn = ++asked.current
      try {
        const answer = await api.act(projectPath, ask)
        if (!live.current) return true
        if (turn === asked.current) setShelf(answer.shelf)
        else reread()
        setSaid(done(answer.did))
        return true
      } catch (error) {
        if (!live.current) return false
        setSaid({ text: error instanceof Error ? error.message : String(error), failed: true })
        reread()
        return false
      } finally {
        if (live.current) setBusy(false)
      }
    },
    [api, projectPath, reread],
  )

  const takeBack = async () => {
    if (!said?.undo) return
    await act(said.undo, () => ({ text: 'Put back as it was.' }))
    /* The button that had the keyboard is gone. */
    heading.current?.focus()
  }

  const focus = useFocus(host)
  const all = useMemo(() => shelf?.prototypes ?? [], [shelf])
  /* Root (no space) is a space like any other: it holds every one. */
  const standing: SpaceLike | null = host.space ?? (host.epic ? [host.epic] : null)
  const under = all.filter((one) => inSubtree(standing, where(one)))
  /* An older host says parts and no space: the same list, narrowed by the protocol's one rule. */
  const { shown } = focus.narrow(under, (one) => ({ part: where(one)[1] ?? null }), { noun: 'prototype', keep: (one) => one.id === open })
  const elsewhere = all.length - shown.length
  const groups = groupsOf(shown, standing)

  /* A thing somebody removed elsewhere is not open any more. */
  useEffect(() => {
    if (open && shelf && !shelf.prototypes.some((one) => one.id === open)) setOpen(null)
  }, [open, shelf])

  /* What was removed takes its row with it: the keyboard goes to the way back. */
  const undoKey = said?.undo ? said.text : null
  useEffect(() => {
    if (undoKey && said?.undo && said.undo.op !== 'rename') undo.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undoKey])

  if (!shelf) {
    if (failed) return <Cover state="refused" name="Prototypes" detail={failed} onRetry={reread} />
    return <Cover state="loading" name="Prototypes" />
  }

  return (
    <>
      <h1 ref={heading} tabIndex={-1} className="min-w-0 text-sm font-medium break-words outline-none" data-testid="count">
        {countSaid(shown.length, elsewhere)}
      </h1>

      {/* Always there, so a screen reader hears what is put in it. */}
      <div role="status" aria-live="polite" data-testid="said" className={said ? 'bg-card flex min-w-0 flex-wrap items-center gap-2 rounded-md border p-2 text-xs' : 'sr-only'}>
        {said ? (
          <>
            <span className={`min-w-0 flex-1 basis-32 [overflow-wrap:anywhere] ${said.failed ? 'text-destructive' : ''}`}>{said.failed ? `Not done. ${said.text}` : said.text}</span>
            {said.undo ? (
              <Button ref={undo} size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => void takeBack()}>
                Undo
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              className="h-7"
              onClick={() => {
                setSaid(null)
                heading.current?.focus()
              }}
            >
              Dismiss
            </Button>
          </>
        ) : null}
      </div>
      {failed ? <p className="text-destructive text-xs [overflow-wrap:anywhere]">Shown as it was: {failed}</p> : null}

      {shown.length === 0 ? (
        <p className="text-muted-foreground text-xs" data-testid="empty">
          {all.length === 0
            ? 'Nothing handed in for this project yet. Ask an agent on this kehikko for a mock-up, a demo or a report as a web page, and it can hand it in here.'
            : 'Nothing handed in for this space yet. Agents whose conversation belongs here can hand in a page.'}
        </p>
      ) : (
        <div className="flex min-w-0 flex-col gap-3" data-testid="groups">
          {groups.map((group) => (
            /* Indented by how deep the space is under the one viewed: the tree's nesting, at every depth the same. */
            <section key={group.key} aria-label={group.depth ? spaceSaid(group.space) : 'This space'} className="flex min-w-0 flex-col gap-2" style={{ paddingLeft: `${Math.min(group.depth, 6) * 0.75}rem` }}>
              {group.depth ? (
                <h2 className="text-muted-foreground min-w-0 text-xs font-medium [overflow-wrap:anywhere]" data-testid="group">
                  {spaceSaid(group.space?.slice(group.space.length - group.depth) ?? null)}
                </h2>
              ) : null}
              <ul aria-label="Prototypes" className="flex min-w-0 flex-col gap-2">
                {group.rows.map((one) => (
                  <One key={one.id} one={one} open={open === one.id} busy={busy} onOpen={() => setOpen(open === one.id ? null : one.id)} act={act} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {shelf.unreadable ? (
        <p className="text-muted-foreground text-xs">{shelf.unreadable === 1 ? 'One entry' : `${shelf.unreadable} entries`} in .kehikot/prototypes could not be read, and nothing in them is changed.</p>
      ) : null}

      <Removed shelf={shelf} busy={busy} act={act} />
      <Git shelf={shelf} busy={busy} act={act} />
    </>
  )
}

function countSaid(shown: number, elsewhere: number): string {
  const here = shown === 0 ? 'None here' : `${shown} here`
  return elsewhere > 0 ? `${here} · ${elsewhere} elsewhere in the project` : here
}

export type DoAct = (ask: Ask, done: (did: { trash?: string; was?: string; undo?: boolean }) => Said) => Promise<boolean>

function Removed({ shelf, busy, act }: { shelf: ShelfView; busy: boolean; act: DoAct }) {
  const [sure, setSure] = useState<string | null>(null)
  if (!shelf.removed.length) return null
  return (
    <details className="min-w-0 border-t pt-2" data-testid="removed">
      <summary className="cursor-pointer text-xs">Removed ({shelf.removed.length}), kept for seven days</summary>
      <ul aria-label="Removed" className="mt-2 flex min-w-0 flex-col gap-2">
        {shelf.removed.map((one) => (
          <li key={one.id} className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 basis-32 [overflow-wrap:anywhere]">
              {removedSaid(one)} <span className="text-muted-foreground">{whenSaid(one.at)}</span>
            </span>
            <Button size="sm" variant="outline" className="h-7" disabled={busy} aria-label={`Put back ${removedSaid(one)}`} onClick={() => void act({ op: 'put-back', trash: one.id }, () => ({ text: `“${one.title}” is back.` }))}>
              Put back
            </Button>
            <Button
              size="sm"
              variant={sure === one.id ? 'destructive' : 'ghost'}
              className="h-7"
              disabled={busy}
              aria-label={sure === one.id ? `Remove ${removedSaid(one)} for good. This cannot be undone` : `Remove ${removedSaid(one)} for good`}
              onBlur={() => setSure(null)}
              onClick={() => {
                if (sure !== one.id) return setSure(one.id)
                setSure(null)
                void act({ op: 'forget', trash: one.id }, () => ({ text: `“${one.title}” is gone for good.` }))
              }}
            >
              {sure === one.id ? 'For good: press again' : 'For good'}
            </Button>
          </li>
        ))}
      </ul>
    </details>
  )
}

function Git({ shelf, busy, act }: { shelf: ShelfView; busy: boolean; act: DoAct }) {
  const git = gitSaid(shelf.git)
  const turn = () => {
    const want = shelf.git.wanted === 'in' ? 'out' : 'in'
    void act({ op: 'git', want, from: shelf.git.wanted }, () => ({
      text: want === 'in' ? 'Prototypes of this project are not kept out of its git any more.' : 'Prototypes of this project are kept out of its git.',
      undo: { op: 'git', want: want === 'in' ? 'out' : 'in', from: want },
    }))
  }
  return (
    <div className="mt-auto flex min-w-0 items-start gap-2 border-t pt-2 text-xs">
      <input id="git" type="checkbox" role="switch" className="mt-0.5 shrink-0" checked={git.on} disabled={busy || !git.can} aria-describedby="git-says" onChange={turn} />
      <div className="min-w-0">
        <label htmlFor="git">Keep in the project’s git</label>
        <p id="git-says" className="text-muted-foreground [overflow-wrap:anywhere]">
          {git.says}
        </p>
      </div>
    </div>
  )
}

import { afterEach, describe, expect, test } from 'bun:test'
import { act as settle, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { EpicPart, Space } from 'kehikot-module-protocol'
import { expectFollowsPlace } from 'kehikot-module-protocol/testing'

import { Screen } from '../src/app.tsx'
import { WINDOW_SAYS, gitSaid, whenSaid, whoSaid } from '../src/said.ts'
import type { Api } from '../src/wire/api.ts'
import type { Host } from '../src/wire/use-kehikot.ts'
import type { Act, Ask, GitView, PrototypeView, ShelfView, VersionView } from '../shapes.ts'

afterEach(cleanup)

const LOGIN = [{ id: 'auth', name: 'Auth' }, { id: 'login', name: 'Login' }]
const space = (...path: { id: string; name: string }[]): Space => ({ id: path.at(-1)!.id, path, picked: [] })
const part = (id: string, picked = false): EpicPart => ({ id, heading: id, refs: [], picked })

function host(over: Partial<Host> = {}): Host {
  return { where: 'hosted', project: 'Thesis', projectPath: '/work/thesis', epic: 'auth', parts: [part('login', true), part('errors')], space: space(...LOGIN), ...over }
}

const version = (over: Partial<VersionView> = {}): VersionView => ({ n: 1, title: 'Login mock', note: '', bytes: 12_000, at: '2026-11-30T10:00:00.000Z', agent: 'Ada', kehikko: 'Main', placed: true, from: null, copy: 'kept', ...over })
const proto = (id: string, title: string, over: Partial<PrototypeView> = {}): PrototypeView => ({ id, title, space: LOGIN, updatedAt: '2026-11-30T10:00:00.000Z', versions: [version()], ...over })
const shelfOf = (over: Partial<ShelfView> = {}): ShelfView => ({ prototypes: [proto('p-aaaaaaaaaa', 'Login mock')], unreadable: 0, removed: [], git: { wanted: 'out', really: 'out' }, ...over })

/** A server that keeps a shelf, for any number of pages. */
function server(first: ShelfView = shelfOf()) {
  const state = { shelf: first, asks: [] as Ask[], refuse: null as string | null, pages: new Set<() => void>(), reads: 0 }
  const did = (ask: Ask): Act => {
    if (ask.op === 'rename') {
      state.shelf = { ...state.shelf, prototypes: state.shelf.prototypes.map((one) => (one.id === ask.id ? { ...one, title: ask.to } : one)) }
      return { was: ask.from, undo: true }
    }
    if (ask.op === 'remove') {
      const gone = state.shelf.prototypes.find((one) => one.id === ask.id)!
      state.shelf = { ...state.shelf, prototypes: state.shelf.prototypes.filter((one) => one.id !== ask.id), removed: [{ id: 't-aaaaaaaaaa', kind: 'prototype', title: gone.title, at: gone.updatedAt, versions: 0 }] }
      gones.set('t-aaaaaaaaaa', gone)
      return { trash: 't-aaaaaaaaaa' }
    }
    if (ask.op === 'remove-older') return { trash: 't-bbbbbbbbbb' }
    if (ask.op === 'put-back') {
      const back = gones.get(ask.trash)
      state.shelf = { ...state.shelf, prototypes: back ? [...state.shelf.prototypes, back] : state.shelf.prototypes, removed: [] }
    }
    if (ask.op === 'forget') state.shelf = { ...state.shelf, removed: [] }
    if (ask.op === 'git') state.shelf = { ...state.shelf, git: { wanted: ask.want, really: ask.want } }
    return {}
  }
  const gones = new Map<string, PrototypeView>()
  const api: Api = {
    async read() {
      state.reads += 1
      return state.shelf
    },
    async act(_project, ask) {
      state.asks.push(ask)
      if (state.refuse) throw new Error(state.refuse)
      const answer = did(ask)
      for (const heard of state.pages) heard()
      return { did: answer, shelf: state.shelf }
    },
    watch(_project, heard) {
      state.pages.add(heard)
      return () => state.pages.delete(heard)
    },
  }
  return { state, api, changed: () => settle(async () => state.pages.forEach((heard) => heard())) }
}

const row = (name: RegExp | string) => screen.findByRole('button', { name, expanded: false })

describe('what is here', () => {
  test('each with its title, versions, size, when and who; opened, its note and every version', async () => {
    const versions = [version({ n: 2, note: 'Bigger button', bytes: 1_400_000 }), version({ n: 1, agent: null, kehikko: null, placed: false, from: 'mock/a.html' })]
    const { api } = server(shelfOf({ prototypes: [proto('p-aaaaaaaaaa', 'Login mock', { versions })] }))
    render(<Screen host={host()} api={api} />)
    const button = await row(/Login mock/)
    expect(button.textContent).toContain('version 2, 2 kept')
    expect(button.textContent).toContain('1.4 MB')
    expect(button.textContent).toContain('“Ada”, from the kehikko “Main”')
    expect(screen.getByTestId('count').textContent).toBe('1 here')
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(button.getAttribute('aria-controls')!)!.textContent).toContain('Bigger button')
    const list = screen.getByRole('list', { name: 'Versions of Login mock' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(list.textContent).toContain('an agent, with no place in Kehikot')
    expect(list.textContent).toContain('copied from mock/a.html')
  })

  test('the button that would show it says why it does not, where a screen reader and the keyboard reach it', async () => {
    const { api, state } = server()
    render(<Screen host={host()} api={api} />)
    fireEvent.click(await row(/Login mock/))
    const show = screen.getByRole('button', { name: 'Show in its own window' }) as HTMLButtonElement
    expect(show.getAttribute('aria-disabled')).toBe('true')
    expect(show.disabled).toBe(false)
    expect(show.tabIndex).toBe(0)
    expect(document.getElementById(show.getAttribute('aria-describedby')!)!.textContent).toBe(WINDOW_SAYS)
    fireEvent.click(show)
    expect(state.asks).toEqual([])
    expect(document.querySelector('iframe, object, embed, a')).toBeNull()
  })

  test('nothing handed in says what to do', async () => {
    const { api } = server(shelfOf({ prototypes: [] }))
    render(<Screen host={host()} api={api} />)
    expect((await screen.findByTestId('empty')).textContent).toContain('Ask an agent on this kehikko')
    expect(screen.getByTestId('count').textContent).toBe('None here')
  })

  test('a space shows its own and every space under it, nested like the tree; Root shows every one', async () => {
    const DEEP = [...LOGIN, { id: 'errors', name: 'Errors' }, { id: 'timeout', name: 'Timeout' }]
    /* As the server sends them: in the tree's order. */
    const { api } = server(
      shelfOf({
        prototypes: [
          proto('p-eeeeeeeeee', 'In the project', { space: null }),
          proto('p-cccccccccc', 'In auth', { space: LOGIN.slice(0, 1) }),
          proto('p-aaaaaaaaaa', 'In login'),
          proto('p-bbbbbbbbbb', 'Under login', { space: [...LOGIN, { id: 'errors', name: 'Errors' }] }),
          proto('p-ffffffffff', 'Deep under', { space: DEEP }),
          proto('p-dddddddddd', 'In billing', { space: [{ id: 'billing', name: 'Billing' }, { id: 'login', name: 'Login' }] }),
        ],
      }),
    )
    const drawn = render(<Screen host={host()} api={api} />)
    await row(/In login/)
    const titles = () => screen.getAllByRole('button').map((one) => one.textContent ?? '').filter((text) => /In |Under |Deep /.test(text)).map((text) => /(In the project|In \w+|Under \w+|Deep under)/.exec(text)![0])
    const headings = () => screen.queryAllByTestId('group').map((one) => [one.textContent, one.parentElement!.style.paddingLeft])
    /* Depth 2: its own first, with no heading, then each space under it, as deep as it is. */
    expect(titles()).toEqual(['In login', 'Under login', 'Deep under'])
    expect(headings()).toEqual([['Errors', '0.75rem'], ['Errors › Timeout', '1.5rem']])
    expect(screen.getByTestId('count').textContent).toBe('3 here · 3 elsewhere in the project')
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull()
    /* Depth 1: the same rule. */
    drawn.rerender(<Screen host={host({ space: space(LOGIN[0]!), parts: [part('login')] })} api={api} />)
    expect(titles()).toEqual(['In auth', 'In login', 'Under login', 'Deep under'])
    expect(headings().map(([name]) => name)).toEqual(['Login', 'Login › Errors', 'Login › Errors › Timeout'])
    /* Depth 3. */
    drawn.rerender(<Screen host={host({ space: space(...DEEP.slice(0, 3)), parts: [] })} api={api} />)
    expect(titles()).toEqual(['Under login', 'Deep under'])
    expect(headings()).toEqual([['Timeout', '0.75rem']])
    /* Root: every one, the project's own first, each space as deep as it is. */
    drawn.rerender(<Screen host={host({ space: null, epic: null, parts: [] })} api={api} />)
    expect(titles()).toEqual(['In the project', 'In auth', 'In login', 'Under login', 'Deep under', 'In billing'])
    expect(headings()).toEqual([['Auth', '0.75rem'], ['Auth › Login', '1.5rem'], ['Auth › Login › Errors', '2.25rem'], ['Auth › Login › Errors › Timeout', '3rem'], ['Billing › Login', '1.5rem']])
    expect(screen.getByTestId('count').textContent).toBe('6 here')
    /* A host that says an epic and parts and no space is Root too: one rule, no narrowing by parts. */
    drawn.rerender(<Screen host={host({ space: null, epic: 'auth', parts: [part('login', true), part('errors')] })} api={api} />)
    expect(titles()).toEqual(['In the project', 'In auth', 'In login', 'Under login', 'Deep under', 'In billing'])
    expect(screen.getByTestId('count').textContent).toBe('6 here')
    /* Picked children of a space are that space's rule (`inSubtree`), at any depth. */
    drawn.rerender(<Screen host={host({ space: { id: 'auth', path: [LOGIN[0]!], picked: ['login'] }, parts: [] })} api={api} />)
    expect(titles()).toEqual(['In login', 'Under login', 'Deep under'])
  })

  test('it follows the place: nothing of the one before is left behind', async () => {
    const { api } = server()
    await expectFollowsPlace<Host, ReturnType<typeof render>>({
      render: (place) => render(<Screen host={place} api={api} />),
      switchTo: (shown, place) => shown.rerender(<Screen host={place} api={api} />),
      text: () => document.body.textContent ?? '',
      filled: { place: host(), marker: 'Login mock' },
      empty: host({ space: space({ id: 'billing', name: 'Billing' }), epic: 'billing', parts: [] }),
      dispose: (shown) => shown.unmount(),
    })
  })

  test('another project is read again, and nothing of the first is drawn meanwhile', async () => {
    const { api } = server()
    const drawn = render(<Screen host={host()} api={api} />)
    await row(/Login mock/)
    drawn.rerender(<Screen host={host({ projectPath: '/work/other' })} api={{ ...api, read: () => new Promise(() => {}) }} />)
    expect(document.body.textContent).not.toContain('Login mock')
  })

  test('with no host, no project, or a server that says no: one sentence', async () => {
    const { api } = server()
    const drawn = render(<Screen host={host({ where: 'unhosted' })} api={api} />)
    expect(document.body.textContent).toContain('open Prototypes in Kehikot')
    drawn.rerender(<Screen host={host({ projectPath: null })} api={api} />)
    expect(document.body.textContent).toContain('No project is open')
    drawn.rerender(<Screen host={host()} api={{ ...api, read: () => Promise.reject(new Error('It is a link.')) }} />)
    expect(await screen.findByText('It is a link.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  test('what could not be read, and a copy that is gone or changed, are said', async () => {
    const { api } = server(shelfOf({ unreadable: 2, prototypes: [proto('p-aaaaaaaaaa', 'Gone', { versions: [version({ n: 2, copy: 'missing' }), version({ copy: 'changed' })] })] }))
    render(<Screen host={host()} api={api} />)
    fireEvent.click(await row(/Gone/))
    expect(document.body.textContent).toContain('The copy is not on this computer.')
    expect(document.body.textContent).toContain('The copy was changed on disk')
    expect(document.body.textContent).toContain('2 entries in .kehikot/prototypes could not be read')
  })
})

describe('words are text', () => {
  test('hostile titles, notes and names are drawn as they are written', async () => {
    const hostile = '</title><img src=x onerror="globalThis.ran=1"><script>globalThis.ran=1</script> javascript:alert(1) https://evil.example'
    const { api } = server(
      shelfOf({
        prototypes: [proto('p-aaaaaaaaaa', hostile, { space: [{ id: 'auth', name: hostile }], versions: [version({ n: 2, note: hostile, agent: hostile, kehikko: hostile, from: hostile }), version({ note: hostile })] })],
        removed: [{ id: 't-aaaaaaaaaa', kind: 'prototype', title: hostile, at: 'not a time', versions: 0 }],
      }),
    )
    render(<Screen host={host({ space: null, epic: null, parts: [] })} api={api} />)
    fireEvent.click(await row(/onerror/))
    expect(document.querySelectorAll('img, script, a, iframe, style[data-x]')).toHaveLength(0)
    expect(document.body.textContent!.split('<img src=x').length).toBeGreaterThan(5)
    expect((globalThis as { ran?: number }).ran).toBeUndefined()
    expect(document.body.textContent).toContain('at an unknown time')
  })

  test('a title with no place to break fits: every line that holds one may break anywhere, and nothing is a fixed width', () => {
    for (const file of ['app.tsx', 'one.tsx']) {
      const text = readFileSync(join(import.meta.dirname, '..', 'src', file), 'utf8')
      expect(text).not.toMatch(/\b(?:min-)?w-(?:\[|\d{2,})|truncate|whitespace-nowrap/)
      /* A row of buttons wraps. */
      for (const line of text.split('\n').filter((one) => /className="flex min-w-0[^"]*items-center/.test(one))) expect(line).toContain('flex-wrap')
      expect(text).toContain('[overflow-wrap:anywhere]')
    }
  })
})

describe('renaming', () => {
  test('by the keyboard: the name is selected, Enter saves, Escape leaves it, and the keyboard goes back', async () => {
    const { api, state } = server()
    render(<Screen host={host()} api={api} />)
    fireEvent.click(await row(/Login mock/))
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const field = screen.getByLabelText('Name') as HTMLInputElement
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: 'Other' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(state.asks).toEqual([])
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename' })))

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const again = screen.getByLabelText('Name') as HTMLInputElement
    expect(again.value).toBe('Login mock')
    fireEvent.change(again, { target: { value: '  Mine  ' } })
    fireEvent.submit(again.closest('form')!)
    expect(await screen.findByText('Renamed to “Mine”.')).toBeTruthy()
    expect(state.asks).toEqual([{ op: 'rename', id: 'p-aaaaaaaaaa', from: 'Login mock', to: 'Mine' }])
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(state.asks.at(-1)).toEqual({ op: 'rename', id: 'p-aaaaaaaaaa', from: 'Mine', to: 'Login mock', undo: true }))
    expect(await screen.findByText('Put back as it was.')).toBeTruthy()
  })

  test('an empty name is not saved, and an unchanged one asks nothing', async () => {
    const { api, state } = server()
    render(<Screen host={host()} api={api} />)
    fireEvent.click(await row(/Login mock/))
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const field = screen.getByLabelText('Name') as HTMLInputElement
    fireEvent.change(field, { target: { value: '   ' } })
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(field, { target: { value: 'Login mock' } })
    fireEvent.submit(field.closest('form')!)
    expect(state.asks).toEqual([])
  })

  test('refused: it is said, and what was typed is still there', async () => {
    const { api, state } = server()
    render(<Screen host={host()} api={api} />)
    fireEvent.click(await row(/Login mock/))
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const field = screen.getByLabelText('Name') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'Mine' } })
    state.refuse = 'It was renamed meanwhile.'
    fireEvent.submit(field.closest('form')!)
    expect((await screen.findByTestId('said')).getAttribute('role')).toBe('status')
    expect(await screen.findByText('Not done. It was renamed meanwhile.')).toBeTruthy()
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Mine')
  })
})

describe('removing', () => {
  test('is undone with one press, where the keyboard already is', async () => {
    const { api, state } = server()
    render(<Screen host={host()} api={api} />)
    fireEvent.click(await row(/Login mock/))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Login mock' }))
    const undo = await screen.findByRole('button', { name: 'Undo' })
    expect(state.asks).toEqual([{ op: 'remove', id: 'p-aaaaaaaaaa', newest: 1 }])
    expect(screen.getByTestId('said').textContent).toContain('Removed “Login mock”.')
    await waitFor(() => expect(document.activeElement).toBe(undo))
    expect(screen.getByTestId('empty')).toBeTruthy()
    fireEvent.click(undo)
    await row(/Login mock/)
    expect(state.asks.at(-1)).toEqual({ op: 'put-back', trash: 't-aaaaaaaaaa' })
    expect(document.activeElement).toBe(screen.getByTestId('count'))
  })

  test('older versions: only with some, and with the newest the person sees', async () => {
    const { api, state } = server(shelfOf({ prototypes: [proto('p-aaaaaaaaaa', 'One'), proto('p-bbbbbbbbbb', 'Two', { versions: [version({ n: 5 }), version({ n: 3 })] })] }))
    render(<Screen host={host()} api={api} />)
    fireEvent.click(await row(/One/))
    expect(screen.queryByRole('button', { name: 'Remove older versions' })).toBeNull()
    fireEvent.click(await row(/Two/))
    fireEvent.click(screen.getByRole('button', { name: 'Remove older versions' }))
    await screen.findByRole('button', { name: 'Undo' })
    expect(state.asks).toEqual([{ op: 'remove-older', id: 'p-bbbbbbbbbb', newest: 5 }])
  })

  test('what was removed can be put back, or gone for good on a second press', async () => {
    const { api, state } = server(shelfOf({ removed: [{ id: 't-aaaaaaaaaa', kind: 'versions', title: 'Old', at: '2026-11-30T10:00:00.000Z', versions: 2 }] }))
    render(<Screen host={host()} api={api} />)
    await row(/Login mock/)
    expect(screen.getByTestId('removed').textContent).toContain('Removed (1), kept for seven days')
    const good = screen.getByRole('button', { name: 'Remove Old: 2 older versions for good', hidden: true })
    fireEvent.click(good)
    expect(state.asks).toEqual([])
    fireEvent.blur(good)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Old: 2 older versions for good', hidden: true }))
    fireEvent.click(screen.getByRole('button', { name: /cannot be undone/, hidden: true }))
    await waitFor(() => expect(state.asks).toEqual([{ op: 'forget', trash: 't-aaaaaaaaaa' }]))
  })
})

describe('two windows', () => {
  test('what one does the other draws, and what it had open closes when it is gone', async () => {
    const { api, state, changed } = server(shelfOf({ prototypes: [proto('p-aaaaaaaaaa', 'One'), proto('p-bbbbbbbbbb', 'Two')] }))
    const first = render(<Screen host={host()} api={api} />)
    const second = render(<Screen host={host()} api={api} />)
    await waitFor(() => expect(second.container.textContent).toContain('Two'))
    fireEvent.click(within(second.container).getByRole('button', { name: /One/ }))
    fireEvent.click(within(first.container).getByRole('button', { name: /One/ }))
    fireEvent.click(within(first.container).getByRole('button', { name: 'Remove One' }))
    await waitFor(() => expect(second.container.textContent).toContain('Removed (1)'))
    expect(within(second.container).queryByRole('button', { name: /One/, expanded: true })).toBeNull()
    /* The second window says nothing about what the first did. */
    expect(within(second.container).getByTestId('said').textContent).toBe('')
    state.shelf = shelfOf({ prototypes: [proto('p-cccccccccc', 'Three')] })
    await changed()
    await waitFor(() => expect(first.container.textContent).toContain('Three'))
    expect(second.container.textContent).toContain('Three')
  })

  test('a slow read never draws over a newer one', async () => {
    const { api } = server()
    const waiting: ((shelf: ShelfView) => void)[] = []
    let heard = () => {}
    render(<Screen host={host()} api={{ ...api, read: () => new Promise((done) => waiting.push(done)), watch: (_p, on) => ((heard = on), () => {}) }} />)
    await settle(async () => heard())
    await settle(async () => waiting[1]!(shelfOf({ prototypes: [proto('p-bbbbbbbbbb', 'New')] })))
    await settle(async () => waiting[0]!(shelfOf({ prototypes: [proto('p-aaaaaaaaaa', 'Stale')] })))
    expect(document.body.textContent).toContain('New')
    expect(document.body.textContent).not.toContain('Stale')
  })

  test('it looks again when the person comes back', async () => {
    const { api, state } = server()
    render(<Screen host={host()} api={api} />)
    await row(/Login mock/)
    const before = state.reads
    await settle(async () => void window.dispatchEvent(new Event('focus')))
    expect(state.reads).toBe(before + 1)
  })
})

describe('git', () => {
  test('the switch says what is true, and is undone with one press', async () => {
    const { api, state } = server()
    render(<Screen host={host()} api={api} />)
    const control = (await screen.findByRole('switch', { name: 'Keep in the project’s git' })) as HTMLInputElement
    expect(control.checked).toBe(false)
    expect(document.getElementById(control.getAttribute('aria-describedby')!)!.textContent).toContain('stay on this computer')
    fireEvent.click(control)
    await waitFor(() => expect(state.asks).toEqual([{ op: 'git', want: 'in', from: 'out' }]))
    await waitFor(() => expect(control.checked).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(state.asks.at(-1)).toEqual({ op: 'git', want: 'out', from: 'in' }))
  })

  test('every state has its own words, and the switch cannot be turned where it would do nothing', () => {
    const states: GitView[] = (['out', 'in', 'own'] as const).flatMap((wanted) => (['out', 'in', 'none', 'unknown'] as const).map((really) => ({ wanted, really })))
    for (const one of states) expect(gitSaid(one).says.length).toBeGreaterThan(20)
    expect(gitSaid({ wanted: 'own', really: 'in' })).toMatchObject({ on: true, can: false })
    expect(gitSaid({ wanted: 'out', really: 'none' })).toMatchObject({ on: false, can: false })
    expect(gitSaid({ wanted: 'in', really: 'out' }).says).toContain('own ignore rules')
  })
})

describe('the sentences', () => {
  test('who and when', () => {
    expect(whoSaid(version({ agent: null }))).toBe('an agent, from the kehikko “Main”')
    expect(whoSaid(version({ kehikko: null }))).toBe('“Ada”')
    const now = new Date(2026, 10, 30, 12)
    expect(whenSaid(new Date(2026, 10, 30, 9, 5).toISOString(), now)).toBe('09:05')
    expect(whenSaid(new Date(2026, 9, 3, 9, 5).toISOString(), now)).toBe('3 Oct 09:05')
    expect(whenSaid(new Date(2025, 9, 3).toISOString(), now)).toBe('3 Oct 2025')
    expect(whenSaid('x', now)).toBe('at an unknown time')
  })
})

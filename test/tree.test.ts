import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { DoorPlace } from 'kehikot-module-protocol'

import { answer } from '../doors.ts'
import type { Result } from '../disk.ts'
import { IN, OUT, setGit } from '../git.ts'
import type { ShelfView } from '../shapes.ts'
import { NO_TREE, SPACE_GONE, type TreeAt } from '../shelves.ts'
import { add, found, list, putBack, remove, revise } from '../store.ts'
import { PAGE, at, given, hostOf, idIn, onTree, page, placeOf, scratch, spaceFolder, tool } from './shelf.ts'
import { TICKET } from '../doors.ts'

const here = scratch()
afterAll(() => here.end())

const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}
const error = (result: Result<unknown>): string => (result.ok ? '(done)' : result.error)

/* Root, Auth (depth 1), Login (2), Errors (3), Timeout (4); Billing (1). */
const AUTH = { id: 'auth', name: 'Auth' }
const LOGIN = { id: 'login', name: 'Login' }
const ERRORS = { id: 'errors', name: 'Errors' }
const TIMEOUT = { id: 'timeout', name: 'Timeout' }
const BILLING = { id: 'billing', name: 'Billing' }
const TREE: TreeAt = {
  tree: [
    { ...AUTH, children: [{ ...LOGIN, children: [{ ...ERRORS, children: [{ ...TIMEOUT, children: [] }] }] }] },
    { ...BILLING, children: [] },
  ],
  holds: [],
}
const SPACES = [['auth'], ['auth', 'login'], ['auth', 'login', 'errors'], ['auth', 'login', 'errors', 'timeout'], ['billing']]
const tree = (project: string, at: TreeAt = TREE) => ({ path: project, at })
const by = (n: number) => ({ agent: null, conversation: `conv-${n}`, kehikko: null })
const idsIn = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith('p-')).sort() : [])

describe('the flat folder moves into the tree once', () => {
  test('each prototype into the space its record names now, the rest to Root; the flat folder kept as it was', () => {
    const project = here.project()
    /* Kept flat, as an older host left it. */
    const atRoot = value(add(project, given({ title: 'Project wide', space: null, by: by(1) }))).id
    const deep = value(add(project, given({ title: 'Deep', space: [AUTH, LOGIN, ERRORS], by: by(2) }))).id
    const moved = value(add(project, given({ title: 'Billing', space: [BILLING], by: by(3) }))).id
    const gone = value(add(project, given({ title: 'Retired', space: [{ id: 'retired', name: 'Retired' }], by: by(4) }))).id
    const trashed = value(add(project, given({ title: 'Removed', space: [AUTH], by: by(5) }))).id
    const trash = value(remove(project, trashed, 1)).trash
    const flat = join(project, '.kehikot', 'prototypes')
    const before = readdirSync(flat, { recursive: true }).map(String).sort()

    /* The host moved the project, and Billing under Auth on the way: `holds` says so. */
    onTree(project, [['auth'], ['auth', 'login'], ['auth', 'login', 'errors'], ['auth', 'billing']])
    const now: TreeAt = {
      tree: [{ ...AUTH, children: [{ ...LOGIN, children: [{ ...ERRORS, children: [] }] }, { ...BILLING, children: [] }] }],
      holds: [{ epic: 'billing', path: ['auth', 'billing'] }],
    }
    const listed = value(list(tree(project, now)))
    /* The tree's order (Login before Billing under Auth), newest first in each space. */
    expect(listed.records.map((one) => [one.record.title, one.ids])).toEqual([
      ['Retired', []],
      ['Project wide', []],
      ['Deep', ['auth', 'login', 'errors']],
      ['Billing', ['auth', 'billing']],
    ])
    expect(idsIn(spaceFolder(project)).sort()).toEqual([atRoot, gone].sort())
    expect(idsIn(spaceFolder(project, 'auth', 'login', 'errors'))).toEqual([deep])
    expect(idsIn(spaceFolder(project, 'auth', 'billing'))).toEqual([moved])
    /* What was removed, and the `.gitignore`, in Root; the `.gitignore` in every space that took a prototype. */
    expect(existsSync(join(spaceFolder(project), '.trash', trash, trashed))).toBe(true)
    expect(readFileSync(join(spaceFolder(project), '.gitignore'), 'utf8')).toBe(OUT)
    expect(readFileSync(join(spaceFolder(project, 'auth', 'login', 'errors'), '.gitignore'), 'utf8')).toBe(OUT)
    expect(existsSync(join(spaceFolder(project), 'moved.json'))).toBe(true)
    /* The flat folder is as it was. */
    expect(readdirSync(flat, { recursive: true }).map(String).sort()).toEqual(before)
    /* A removal made before the move goes back to where its space is now. */
    value(putBack(tree(project, now), trash))
    expect(idsIn(spaceFolder(project, 'auth'))).toEqual([trashed])
  })

  test('without the tree from the host, nothing is read or moved', () => {
    const project = here.project()
    value(add(project, given()))
    onTree(project, SPACES)
    expect(error(list(project))).toBe(NO_TREE)
    expect(existsSync(spaceFolder(project))).toBe(false)
  })
})

describe('on the tree, the same at every depth', () => {
  let project = ''
  beforeEach(() => {
    project = onTree(here.project(), SPACES)
  })

  test('a prototype is kept in the folder of the space it was handed in from: Root, depth 1, depth 3', () => {
    const root = value(add(tree(project), given({ title: 'Root', space: null, by: by(1) }))).id
    const one = value(add(tree(project), given({ title: 'One', space: [AUTH], by: by(2) }))).id
    const three = value(add(tree(project), given({ title: 'Three', space: [AUTH, LOGIN, ERRORS], by: by(3) }))).id
    expect(idsIn(spaceFolder(project))).toEqual([root])
    expect(idsIn(spaceFolder(project, 'auth'))).toEqual([one])
    expect(idsIn(spaceFolder(project, 'auth', 'login', 'errors'))).toEqual([three])
    /* Each folder ignores itself as Root's does. */
    for (const ids of [[], ['auth'], ['auth', 'login', 'errors']]) expect(readFileSync(join(spaceFolder(project, ...ids), '.gitignore'), 'utf8')).toBe(OUT)
    /* Nothing is made for a space nothing was handed in from. */
    expect(existsSync(spaceFolder(project, 'billing'))).toBe(false)
    /* The list is in the tree's order, each said with the space its folder is. */
    expect(value(list(tree(project))).records.map((held) => [held.record.title, held.space?.map((step) => step.name) ?? null])).toEqual([
      ['Root', null],
      ['One', ['Auth']],
      ['Three', ['Auth', 'Login', 'Errors']],
    ])
    /* Found by its id wherever it is, and a version goes in its own folder. */
    expect(value(found(tree(project), three)).dir).toBe(spaceFolder(project, 'auth', 'login', 'errors'))
    expect(value(revise(tree(project), three, null, given({ bytes: page('<p>two'), by: by(3) }))).n).toBe(2)
    expect(readdirSync(join(spaceFolder(project, 'auth', 'login', 'errors'), three)).filter((name) => name.endsWith('.html.txt'))).toHaveLength(2)
  })

  test('removed from depth 3 and put back there; put back in Root once its space is gone', () => {
    const three = value(add(tree(project), given({ space: [AUTH, LOGIN, ERRORS] }))).id
    const trash = value(remove(tree(project), three, 1)).trash
    expect(idsIn(spaceFolder(project, 'auth', 'login', 'errors'))).toEqual([])
    expect(existsSync(join(spaceFolder(project), '.trash', trash, three))).toBe(true)
    value(putBack(tree(project), trash))
    expect(idsIn(spaceFolder(project, 'auth', 'login', 'errors'))).toEqual([three])
    const again = value(remove(tree(project), three, 1)).trash
    const without: TreeAt = { tree: [{ ...AUTH, children: [] }, { ...BILLING, children: [] }], holds: [] }
    value(putBack(tree(project, without), again))
    expect(idsIn(spaceFolder(project))).toEqual([three])
  })

  test('a space the tree does not have is refused, and no folder is made for it', () => {
    expect(error(add(tree(project), given({ space: [{ id: 'nowhere', name: 'Nowhere' }] })))).toBe(SPACE_GONE)
    expect(existsSync(join(project, '.kehikot', 'spaces', 'nowhere'))).toBe(false)
  })

  test('a space the host moves takes its prototypes along', () => {
    const three = value(add(tree(project), given({ space: [AUTH, LOGIN, ERRORS] }))).id
    /* The host moves Errors under Billing: one folder, renamed. */
    mkdirSync(join(project, '.kehikot', 'spaces', 'billing', 'spaces'), { recursive: true })
    renameSync(join(project, '.kehikot', 'spaces', 'auth', 'spaces', 'login', 'spaces', 'errors'), join(project, '.kehikot', 'spaces', 'billing', 'spaces', 'errors'))
    const after: TreeAt = { tree: [{ ...AUTH, children: [{ ...LOGIN, children: [] }] }, { ...BILLING, children: [{ ...ERRORS, children: [{ ...TIMEOUT, children: [] }] }] }], holds: [] }
    expect(value(list(tree(project, after))).records.map((held) => [held.record.id, held.ids])).toEqual([[three, ['billing', 'errors']]])
  })

  test('the git switch turns every folder of this module round, at every depth', () => {
    value(add(tree(project), given({ space: [AUTH, LOGIN, ERRORS] })))
    value(add(tree(project), given({ title: 'Root', space: null })))
    value(setGit(tree(project), 'in', 'out'))
    for (const ids of [[], ['auth', 'login', 'errors']]) expect(readFileSync(join(spaceFolder(project, ...ids), '.gitignore'), 'utf8')).toBe(IN)
  })
})

describe('the doors on the tree', () => {
  let project = ''
  let places: DoorPlace[] = []
  beforeEach(() => {
    project = onTree(here.project(), SPACES)
    places = [
      placeOf(project, 'root', { epic: null, parts: [], space: [] }),
      placeOf(project, 'one', { epic: 'auth', parts: [], space: [AUTH] }),
      placeOf(project, 'three', { epic: 'auth', parts: ['login'], space: [AUTH, LOGIN, ERRORS] }),
      placeOf(project, 'billing', { epic: 'billing', parts: [], space: [BILLING] }),
    ]
    hostOf(() => [project], () => places, () => TREE)
  })

  test('an agent hands in where its conversation is and lists its subtree: Root, depth 1, depth 3', async () => {
    for (const [name, title] of [['root', 'At root'], ['one', 'At one'], ['three', 'At three'], ['billing', 'At billing']] as const) {
      expect((await tool('add_prototype', { title, html: PAGE }, at(name))).refused).toBe(false)
    }
    const titles = async (name: string, args: Record<string, unknown> = {}) => [...(await tool('list_prototypes', args, at(name))).text.matchAll(/"(At \w+)"/g)].map((one) => one[1])
    expect(await titles('root')).toEqual(['At root', 'At one', 'At three', 'At billing'])
    expect(await titles('one')).toEqual(['At one', 'At three'])
    expect(await titles('three')).toEqual(['At three'])
    expect((await tool('list_prototypes', {}, at('three'))).text).toContain('3 in other spaces of the project')
    /* Another space, by its path, and Root by "/". */
    expect(await titles('three', { space: 'auth/login' })).toEqual(['At three'])
    expect(await titles('three', { space: 'billing' })).toEqual(['At billing'])
    expect(await titles('three', { space: '/' })).toEqual(['At root', 'At one', 'At three', 'At billing'])
    expect((await tool('list_prototypes', { space: 'auth/nowhere' }, at('three'))).refused).toBe(true)
    /* Read by id from anywhere, with the path of the copy in its space's folder. */
    const id = idIn((await tool('list_prototypes', {}, at('three'))).text)
    expect((await tool('read_prototype', { id }, at('root'))).text).toContain('.kehikot/spaces/auth/spaces/login/spaces/errors/modules/prototypes/')
  })

  test('the page is told every prototype in the tree’s order, each with the space its folder is', async () => {
    await tool('add_prototype', { title: 'At three', html: PAGE }, at('three'))
    await tool('add_prototype', { title: 'At root', html: PAGE }, at('root'))
    const reply = await answer('GET', '/api/prototypes', new URLSearchParams({ projectPath: project }), null, TICKET)
    const shelf = (reply!.body as { shelf: ShelfView }).shelf
    expect(shelf.prototypes.map((one) => [one.title, one.space?.map((step) => step.id) ?? null])).toEqual([
      ['At root', null],
      ['At three', ['auth', 'login', 'errors']],
    ])
  })

  test('a project on the tree with no host to say the tree reads nothing', async () => {
    hostOf(() => [project], () => places, () => null)
    expect((await tool('list_prototypes', {}, at('root'))).text).toContain(NO_TREE)
    writeFileSync(join(project, 'x.html'), PAGE)
    expect((await tool('add_prototype', { title: 'x', file: 'x.html' }, at('root'))).refused).toBe(true)
  })
})

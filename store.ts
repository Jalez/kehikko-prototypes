import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'

import type { SpaceStep } from 'kehikot-module-protocol'

import { Refused, diskSaid, isFolder, locked, look, no, put, randomId, take, yes, type Result } from './disk.ts'
import {
  AGENT_MAX,
  NOTE_MAX,
  PAGE_MAX,
  PROJECT_MAX,
  PROTOTYPES_MAX,
  RATE_CALLER,
  RATE_MS,
  RATE_PROJECT,
  RECORD_MAX,
  TITLE_MAX,
  TRASH_MAX,
  TRASH_MS,
  VERSIONS_MAX,
  sizeSaid,
} from './limits.ts'
import { COPY_SHAPE, ID_SHAPE, RECORD_FILE, TRASH_SHAPE, VERSIONS_KEPT, recordOf, trashSchema, type Record_, type Trash, type Version } from './record.ts'
import { ignoreLikeRoot, open, placeFor, spaceNow, type Place, type Shelf, type Where } from './shelves.ts'
import { lengthOf, oneLine } from './text.ts'

/**
 * The prototypes of a project, kept inside it: in each space's folder once the project is on the tree of spaces,
 * in `<project>/.kehikot/prototypes/` before (`shelves.ts` says which). A folder of this module holds:
 *
 *     .gitignore                         the folder ignores itself, until a person's switch says otherwise
 *     p-7k2mq9x4ta/record.json           what is known about one prototype
 *     p-7k2mq9x4ta/<sha256, 32>.html.txt the copies, each named by its bytes
 *
 * and Root's (the flat one) also `.trash/t-…/`, what a person removed, for seven days, and the one lock. Ids are
 * the project's: a prototype is found by walking the same tree a list reads, never by where a caller says it is.
 *
 * An agent adds and revises; nothing it can call removes, renames or makes room. A record that cannot be read
 * is kept as it is, counted, and never written over.
 */
export interface By {
  agent: string | null
  conversation: string | null
  kehikko: string | null
}

export interface HandIn {
  title: unknown
  note?: unknown
  bytes: Buffer
  from: string | null
  by: By
  space?: SpaceStep[] | null
}

export interface Removed {
  id: string
  kind: Trash['kind']
  title: string
  at: string
  versions: number
}

/** One prototype as found: its record, the folder it is in, and the space that folder is (or, flat, its record says). */
export interface Held {
  record: Record_
  dir: string
  space: SpaceStep[] | null
  /** The ids of the space whose folder holds it: `[]` for Root and the flat folder. */
  ids: string[]
}

export interface Listed {
  /** In the tree's order, newest first within a space; newest first in the flat folder. */
  records: Held[]
  /** Entries whose record cannot be read. Kept, never written over. */
  unreadable: string[]
  removed: Removed[]
}

export const NOT_THERE = 'That prototype is not here any more.'
export const UNREADABLE = 'That prototype’s record could not be read, so it was left as it is.'
const TRASH = '.trash'
const RECORD = RECORD_FILE
const ENTRY = 'entry.json'

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')
const copyName = (hash: string): string => `${hash.slice(0, 32)}.html.txt`
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`
const sizeOf = (path: string): number => {
  const stat = look(path)
  return stat?.isFile() ? stat.size : 0
}

/* ---------------------------------------------------------------- reading */

/** One record: `null` nothing there, `undefined` there and unreadable. */
function recordAt(dir: string, id: string): Record_ | null | undefined {
  const folder = join(dir, id)
  if (!look(folder)) return null
  if (!isFolder(folder)) return undefined
  return recordOf(take(join(folder, RECORD), RECORD_MAX), id) ?? undefined
}

const heldAt = (place: Place, record: Record_): Held => ({ record, dir: place.dir, space: place.space === undefined ? record.space : place.space, ids: place.ids })

/** A prototype wherever the project keeps it: `null` nowhere, `undefined` there and unreadable. */
function find(shelf: Shelf, id: string): Held | null | undefined {
  for (const place of shelf.places) {
    if (!isFolder(place.dir)) continue
    const record = recordAt(place.dir, id)
    if (record) return heldAt(place, record)
    if (record === undefined) return undefined
  }
  return null
}

const idsIn = (dir: string, shape: RegExp): string[] => {
  try {
    return readdirSync(dir).filter((name) => shape.test(name))
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return []
    throw error
  }
}

const newestFirst = (a: Held, b: Held): number => {
  const [x, y] = [a.record, b.record]
  return x.updatedAt < y.updatedAt ? 1 : x.updatedAt > y.updatedAt ? -1 : x.id < y.id ? -1 : 1
}

/** Every prototype of the project: each folder in the tree's order, newest first in each. */
function all(shelf: Shelf): { records: Held[]; unreadable: string[] } {
  const records: Held[] = []
  const unreadable: string[] = []
  for (const place of shelf.places) {
    /* A space nothing was handed in from has no folder; one that is a link is not read through. */
    if (!isFolder(place.dir)) continue
    const here: Held[] = []
    for (const id of idsIn(place.dir, ID_SHAPE)) {
      const record = recordAt(place.dir, id)
      if (record) here.push(heldAt(place, record))
      else if (record === undefined) unreadable.push(id)
    }
    records.push(...here.sort(newestFirst))
  }
  return { records, unreadable }
}

/** Everything kept for one project. */
export function list(where: Where, now = Date.now()): Result<Listed> {
  const at = open(where)
  if (!at.ok) return at
  try {
    return yes({ ...all(at.value), removed: removedIn(at.value.dir, now) })
  } catch (error) {
    return no(diskSaid(error))
  }
}

/** One prototype, wherever the project keeps it. */
export function found(where: Where, id: unknown): Result<Held> {
  const at = open(where)
  if (!at.ok) return at
  if (typeof id !== 'string' || !ID_SHAPE.test(id)) return no(NOT_THERE)
  const held = find(at.value, id)
  return held ? yes(held) : no(held === null ? NOT_THERE : UNREADABLE)
}

/** One prototype's record. */
export function read(where: Where, id: unknown): Result<Record_> {
  const held = found(where, id)
  return held.ok ? yes(held.value.record) : held
}

/** Where a copy is: `kept`, `missing` (a clone without it), or `changed` since it was handed in. */
export type CopyState = 'kept' | 'missing' | 'changed'

/** By its size alone: cheap, for a list. `held` says which folder it is in. */
export function copyState(held: Pick<Held, 'dir' | 'record'>, version: Version): CopyState {
  const folder = join(held.dir, held.record.id)
  const stat = isFolder(folder) ? look(join(folder, version.file)) : null
  if (!stat) return 'missing'
  return stat.isFile() && stat.size === version.bytes ? 'kept' : 'changed'
}

/** The bytes as handed in, or why not: held to the record's sha256. */
export function copy(held: Pick<Held, 'dir' | 'record'>, version: Version): { state: CopyState; bytes: Buffer | null } {
  const state = copyState(held, version)
  if (state !== 'kept') return { state, bytes: null }
  const bytes = take(join(held.dir, held.record.id, version.file), PAGE_MAX)
  if (!bytes) return { state: 'missing', bytes: null }
  return sha(bytes) === version.sha256 ? { state, bytes } : { state: 'changed', bytes: null }
}

/* ------------------------------------------------------- what an agent does */

const TITLE_SAYS = `Give it a title: one line, at most ${TITLE_MAX} characters.`
const NOTE_SAYS = `A note is at most ${NOTE_MAX} characters.`

/** Words from a caller: one line each, refused when too long. */
function wordsOf(given: { title?: unknown; note?: unknown; agent?: unknown }): Result<{ title: string; note: string; agent: string | null }> {
  for (const one of [given.title, given.note, given.agent]) {
    if (one !== undefined && one !== null && typeof one !== 'string') return no('A title, a note and a name are text.')
  }
  const title = oneLine(given.title)
  const note = oneLine(given.note)
  const agent = oneLine(given.agent)
  if (lengthOf(title) > TITLE_MAX) return no(TITLE_SAYS)
  if (lengthOf(note) > NOTE_MAX) return no(NOTE_SAYS)
  if (lengthOf(agent) > AGENT_MAX) return no(`A name is at most ${AGENT_MAX} characters.`)
  return yes({ title, note, agent: agent || null })
}

/** Bytes in the project's prototypes, every space's, as they are on disk. What was removed is bounded on its own. */
function weight(shelf: Shelf): number {
  let bytes = 0
  for (const { dir } of shelf.places) {
    if (!isFolder(dir)) continue
    for (const id of idsIn(dir, ID_SHAPE)) {
      if (!isFolder(join(dir, id))) continue
      for (const file of readdirSync(join(dir, id))) bytes += sizeOf(join(dir, id, file))
    }
  }
  return bytes
}

/** Why one more hand-in is too many just now, or null. Counted from the records, so a restart forgets nothing. */
function rateRefusal(held: readonly Held[], caller: string | null, now: number): string | null {
  const recent: { at: number; mine: boolean }[] = []
  for (const { record } of held) {
    for (const version of record.versions) {
      const at = Date.parse(version.at)
      /* A time from another clock, ahead of this one, is not recent: it would never stop being. */
      if (at > now - RATE_MS && at <= now) recent.push({ at, mine: version.by.conversation === caller })
    }
  }
  const mine = recent.filter((one) => one.mine)
  const over = mine.length >= RATE_CALLER ? mine : recent.length >= RATE_PROJECT ? recent : null
  if (!over) return null
  const limit = over === mine ? RATE_CALLER : RATE_PROJECT
  const free = over.map((one) => one.at).sort((a, b) => a - b)[over.length - limit]! + RATE_MS
  const minutes = Math.max(1, Math.ceil((free - now) / 60_000))
  return `That is enough for now: at most ${limit} pages in ${RATE_MS / 60_000} minutes ${over === mine ? (caller === null ? 'from callers with no place in Kehikot' : 'from one conversation') : 'in one project'}. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, with what the person should look at and not every draft.`
}

function roomRefusal(shelf: Shelf, bytes: number): string | null {
  if (weight(shelf) + bytes <= PROJECT_MAX) return null
  return `This project’s prototypes already weigh up to ${sizeSaid(PROJECT_MAX)}, the most. Only the person can make room: they can remove some in Prototypes.`
}

const versionOf = (n: number, given: HandIn, words: { title: string; note: string; agent: string | null }, at: string): Version => {
  const hash = sha(given.bytes)
  return {
    n,
    file: copyName(hash),
    sha256: hash,
    bytes: given.bytes.length,
    title: words.title,
    note: words.note,
    at,
    by: { agent: words.agent, conversation: given.by.conversation, kehikko: given.by.kehikko },
    from: given.from,
  }
}

/** Keep the bytes in `folder` under their own name. The same bytes already there are left; other bytes there are replaced. */
function keepCopy(folder: string, version: Version, bytes: Buffer): void {
  const there = take(join(folder, version.file), PAGE_MAX)
  if (there && there.equals(bytes)) return
  /* Something else by that name (a folder) is not written over. */
  if (look(join(folder, version.file))?.isDirectory()) throw new Refused(UNREADABLE)
  put(folder, version.file, bytes)
}

export interface Added {
  id: string
  n: number
  /** The secret that lets another conversation add a version. Null when nothing new was made. */
  token: string | null
  unchanged: boolean
}

/** A new prototype, in the folder of the space it was handed in from. */
export function add(where: Where, given: HandIn, now = Date.now()): Result<Added> {
  const words = wordsOf({ ...given, agent: given.by.agent })
  if (!words.ok) return words
  if (!words.value.title) return no(TITLE_SAYS)
  const at = open(where, true)
  if (!at.ok) return at
  const shelf = at.value
  return locked<Added>(shelf.dir, () => {
    ignoreLikeRoot(shelf.dir, shelf.dir)
    const { records: held, unreadable } = all(shelf)
    const records = held.map((one) => one.record)
    const stamp = new Date(now).toISOString()
    const version = versionOf(1, given, words.value, stamp)
    /* A call that was tried again: the same conversation, the same title and the same page is the one that is here. */
    const same = given.by.conversation === null ? undefined : records.find((one) => one.conversation === given.by.conversation && one.versions.at(-1)!.sha256 === version.sha256 && one.versions[0]!.title === words.value.title)
    if (same) return yes({ id: same.id, n: same.versions.at(-1)!.n, token: null, unchanged: true })
    if (records.length + unreadable.length >= PROTOTYPES_MAX) {
      return no(`This project already keeps ${PROTOTYPES_MAX} prototypes, the most. Add a version to one that is there (add_version), or ask the person to remove some.`)
    }
    const refused = rateRefusal(held, given.by.conversation, now) ?? roomRefusal(shelf, given.bytes.length)
    if (refused) return no(refused)
    const dir = placeFor(shelf, given.space ?? null)

    const id = randomId('p')
    const token = randomBytes(24).toString('base64url')
    const record: Record_ = {
      version: 1,
      id,
      title: words.value.title,
      renamed: false,
      space: given.space ?? null,
      createdAt: stamp,
      updatedAt: stamp,
      conversation: given.by.conversation,
      token: sha(token),
      versions: [version],
    }
    const folder = join(dir, id)
    mkdirSync(folder)
    try {
      keepCopy(folder, version, given.bytes)
      put(folder, RECORD, json(record))
    } catch (error) {
      /* Only the folder made a moment ago, with nothing in it anybody was told of. */
      rmSync(folder, { recursive: true, force: true })
      throw error
    }
    return yes({ id, n: 1, token, unchanged: false })
  })
}

const sameToken = (hash: string | null, token: unknown): boolean => {
  if (hash === null || typeof token !== 'string' || !token || token.length > 200) return false
  return timingSafeEqual(Buffer.from(sha(token), 'hex'), Buffer.from(hash, 'hex'))
}

export const NOT_YOURS =
  'Another conversation handed that prototype in. Pass the `token` add_prototype answered there, or add a prototype of your own.'

/** A newer version. The older ones stay. */
export function revise(where: Where, id: unknown, token: unknown, given: HandIn, now = Date.now()): Result<Added> {
  const words = wordsOf({ ...given, agent: given.by.agent })
  if (!words.ok) return words
  const first = read(where, id)
  if (!first.ok) return first
  const at = open(where, true)
  if (!at.ok) return at
  const shelf = at.value
  return locked<Added>(shelf.dir, () => {
    const held = find(shelf, first.value.id)
    if (!held) return no(held === null ? NOT_THERE : UNREADABLE)
    const { record, dir } = held
    const own = record.conversation !== null && record.conversation === given.by.conversation
    if (!own && !sameToken(record.token, token)) return no(NOT_YOURS)
    ignoreLikeRoot(shelf.dir, dir)
    const newest = record.versions.at(-1)!
    const stamp = new Date(now).toISOString()
    const version = versionOf(newest.n + 1, given, { ...words.value, title: words.value.title || newest.title }, stamp)
    if (version.sha256 === newest.sha256) {
      /* The same page, and its copy is put back if it had gone. */
      keepCopy(join(dir, record.id), version, given.bytes)
      return yes({ id: record.id, n: newest.n, token: null, unchanged: true })
    }
    if (record.versions.length >= VERSIONS_MAX) {
      return no(`That prototype already has ${VERSIONS_MAX} versions, the most, and none is dropped to make room. Add a new prototype, or ask the person to remove its older versions.`)
    }
    const refused = rateRefusal(all(shelf).records, given.by.conversation, now) ?? roomRefusal(shelf, given.bytes.length)
    if (refused) return no(refused)
    const folder = join(dir, record.id)
    const had = look(join(folder, version.file)) !== null
    try {
      keepCopy(folder, version, given.bytes)
      put(folder, RECORD, json({ ...record, title: record.renamed || !words.value.title ? record.title : words.value.title, updatedAt: stamp, versions: [...record.versions, version] }))
    } catch (error) {
      /* A copy no version names is not left behind. */
      if (!had) rmSync(join(folder, version.file), { force: true })
      throw error
    }
    return yes({ id: record.id, n: version.n, token: null, unchanged: false })
  })
}

/* ------------------------------------------------------ what a person does */

/** Change one record, as it is on disk now, wherever it is kept. */
function change<T>(where: Where, id: unknown, act: (shelf: Shelf, held: Held) => Result<T>): Result<T> {
  const at = open(where)
  if (!at.ok) return at
  const shelf = at.value
  if (typeof id !== 'string' || !ID_SHAPE.test(id) || !isFolder(shelf.dir)) return no(NOT_THERE)
  return locked(shelf.dir, () => {
    const held = find(shelf, id)
    return held ? act(shelf, held) : no(held === null ? NOT_THERE : UNREADABLE)
  })
}

/** A new name, if it still has the one the person saw. `undoing` gives the name back to the agents it came from. */
export function rename(where: Where, id: unknown, from: unknown, to: unknown, undoing = false): Result<{ was: string; wasRenamed: boolean }> {
  const title = oneLine(to)
  if (!title || lengthOf(title) > TITLE_MAX) return no(`A name is one line, at most ${TITLE_MAX} characters.`)
  return change(where, id, (_dir, { record, dir }) => {
    if (oneLine(record.title) !== oneLine(from)) return no('It was renamed meanwhile, so nothing was changed. It is shown with the name it has now.')
    put(join(dir, record.id), RECORD, json({ ...record, title, renamed: !undoing }))
    return yes({ was: record.title, wasRenamed: record.renamed })
  })
}

/** Into the trash, whole, if its newest version is still the one the person saw. */
export function remove(where: Where, id: unknown, newest: unknown, now = Date.now()): Result<{ trash: string }> {
  return change(where, id, (shelf, held) => {
    const { record } = held
    const { dir } = shelf
    if (record.versions.at(-1)!.n !== newest) return no('A newer version came in meanwhile, so nothing was removed. It is shown now.')
    const entry = intoTrash(dir, { version: 1, kind: 'prototype', id: record.id, title: record.title, at: new Date(now).toISOString(), versions: [], ...spaceOf(shelf, held) })
    renameSync(join(held.dir, record.id), join(dir, TRASH, entry, record.id))
    return yes({ trash: entry })
  })
}

/** Every version but the newest into the trash, if the newest is still the one the person saw. */
export function removeOlder(where: Where, id: unknown, newest: unknown, now = Date.now()): Result<{ trash: string }> {
  return change(where, id, (shelf, held) => {
    const { record } = held
    const { dir } = shelf
    const home = join(held.dir, record.id)
    const last = record.versions.at(-1)!
    if (last.n !== newest) return no('A newer version came in meanwhile, so nothing was removed. It is shown now.')
    const older = record.versions.slice(0, -1)
    if (!older.length) return no('It has no older versions.')
    const entry = intoTrash(dir, { version: 1, kind: 'versions', id: record.id, title: record.title, at: new Date(now).toISOString(), versions: older, ...spaceOf(shelf, held) })
    /* The record first: were this to stop here, the copies are still in the folder, where putting back finds them. */
    put(home, RECORD, json({ ...record, versions: [last] }))
    for (const file of new Set(older.map((one) => one.file))) {
      if (file !== last.file && look(join(home, file))) renameSync(join(home, file), join(dir, TRASH, entry, file))
    }
    return yes({ trash: entry })
  })
}

/** Where a removal came from, on the tree; nothing in the flat folder, where the record says. */
const spaceOf = (shelf: Shelf, held: Held): { space?: string[] } => (shelf.tree ? { space: held.ids } : {})

function trashDir(dir: string, make: boolean): string | null {
  const trash = join(dir, TRASH)
  if (!look(trash) && make) mkdirSync(trash)
  if (!look(trash)) return null
  if (!isFolder(trash)) throw new Refused('The folder for what was removed is not a folder, so nothing was changed.')
  return trash
}

function intoTrash(dir: string, entry: Trash): string {
  const trash = trashDir(dir, true)!
  const id = randomId('t')
  mkdirSync(join(trash, id))
  put(join(trash, id), ENTRY, json(entry))
  return id
}

function entryAt(trash: string, id: string): Trash | null {
  if (!isFolder(join(trash, id))) return null
  const bytes = take(join(trash, id, ENTRY), RECORD_MAX)
  if (!bytes) return null
  try {
    const parsed = trashSchema.safeParse(JSON.parse(bytes.toString('utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** What can be put back, newest first. One that lost its folder half-way is not offered. */
function removedIn(dir: string, now: number): Removed[] {
  if (!isFolder(dir)) return []
  const trash = trashDir(dir, false)
  if (!trash) return []
  const found: Removed[] = []
  for (const id of idsIn(trash, TRASH_SHAPE)) {
    const entry = entryAt(trash, id)
    if (!entry || now - Date.parse(entry.at) > TRASH_MS) continue
    if (entry.kind === 'prototype' && !isFolder(join(trash, id, entry.id))) continue
    found.push({ id, kind: entry.kind, title: entry.title, at: entry.at, versions: entry.versions.length })
  }
  return found.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1))
}

const GONE = 'That is not in what was removed any more.'

function inTrash<T>(where: Where, id: unknown, act: (shelf: Shelf, trash: string, id: string, entry: Trash) => Result<T>): Result<T> {
  const at = open(where)
  if (!at.ok) return at
  const shelf = at.value
  if (typeof id !== 'string' || !TRASH_SHAPE.test(id) || !isFolder(shelf.dir)) return no(GONE)
  return locked(shelf.dir, () => {
    const trash = trashDir(shelf.dir, false)
    const entry = trash ? entryAt(trash, id) : null
    return trash && entry ? act(shelf, trash, id, entry) : no(GONE)
  })
}

/**
 * Undo a removal: the prototype, or the versions, as they were. A newer version that came in since stays. A
 * prototype goes back to the space it was removed from, where that space is now (`spaceNow`).
 */
export function putBack(where: Where, trashId: unknown): Result<{ id: string }> {
  return inTrash(where, trashId, (shelf, trash, id, entry) => {
    if (entry.kind === 'prototype') {
      const kept = join(trash, id, entry.id)
      if (!isFolder(kept)) return no(GONE)
      if (find(shelf, entry.id) !== null) return no('It is already here.')
      const space = entry.space ?? recordAt(join(trash, id), entry.id)?.space?.map((step) => step.id) ?? []
      const dir = placeFor(shelf, shelf.tree ? spaceNow(shelf.tree, space) : [])
      renameSync(kept, join(dir, entry.id))
    } else {
      const held = find(shelf, entry.id)
      if (!held) return no(held === null ? 'The prototype those versions belong to is not here. Put it back first.' : UNREADABLE)
      const { record, dir } = held
      const have = new Set(record.versions.map((one) => one.n))
      const back = entry.versions.filter((one) => !have.has(one.n))
      if (back.length + record.versions.length > VERSIONS_KEPT) return no(`It would have more than ${VERSIONS_KEPT} versions. Remove some first.`)
      for (const file of new Set(back.map((one) => one.file))) {
        const from = join(trash, id, file)
        if (COPY_SHAPE.test(file) && look(from)?.isFile() && !look(join(dir, record.id, file))) renameSync(from, join(dir, record.id, file))
      }
      put(join(dir, record.id), RECORD, json({ ...record, versions: [...back, ...record.versions].sort((a, b) => a.n - b.n) }))
    }
    rmSync(join(trash, id), { recursive: true, force: true })
    return yes({ id: entry.id })
  })
}

/** Gone for good: one removal a person asked to forget. */
export function forget(where: Where, trashId: unknown): Result<null> {
  return inTrash(where, trashId, (_shelf, trash, id) => {
    rmSync(join(trash, id), { recursive: true, force: true })
    return yes(null)
  })
}

/** Removals past their seven days, and the oldest past the most kept, are gone. Run after a person removed something. */
export function sweep(where: Where, now = Date.now()): void {
  const at = open(where)
  if (!at.ok || !isFolder(at.value.dir)) return
  const { dir } = at.value
  locked(dir, () => {
    const trash = trashDir(dir, false)
    if (!trash) return yes(null)
    const dated = idsIn(trash, TRASH_SHAPE)
      .filter((id) => isFolder(join(trash, id)))
      .map((id) => ({ id, at: Date.parse(entryAt(trash, id)?.at ?? '') || look(join(trash, id))!.mtimeMs, bytes: heavy(join(trash, id)) }))
      .sort((a, b) => b.at - a.at)
    let bytes = 0
    dated.forEach((one, place) => {
      bytes += one.bytes
      /* The newest is never swept: it is the one whose Undo is on screen. */
      const past = now - one.at > TRASH_MS || place >= TRASH_MAX || bytes > PROJECT_MAX
      if (place > 0 ? past : now - one.at > TRASH_MS) rmSync(join(trash, one.id), { recursive: true, force: true })
    })
    return yes(null)
  })
}

/** What one removal weighs: its files, and those of the folder inside it. */
function heavy(folder: string): number {
  let bytes = 0
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    bytes += isFolder(path) ? readdirSync(path).reduce((sum, file) => sum + sizeOf(join(path, file)), 0) : sizeOf(path)
  }
  return bytes
}

/** A copy's path as an agent reads it, relative to the project: in the folder the prototype was found in. */
export const copyPath = (root: string, held: Pick<Held, 'dir' | 'record'>, version: Version): string => relative(root, join(held.dir, held.record.id, version.file))

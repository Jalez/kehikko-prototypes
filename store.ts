import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'

import { moduleDir, type SpaceStep } from 'kehikot-module-protocol'

import { Refused, diskSaid, isFolder, locked, look, no, put, randomId, shelf, take, yes, type Result } from './disk.ts'
import { ignoreItself } from './git.ts'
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
import { ID } from './manifest.ts'
import { COPY_SHAPE, ID_SHAPE, TRASH_SHAPE, VERSIONS_KEPT, recordSchema, trashSchema, type Record_, type Trash, type Version } from './record.ts'
import { lengthOf, oneLine } from './text.ts'

/**
 * The prototypes of a project, kept inside it: `<project>/.kehikot/prototypes/`.
 *
 *     .gitignore                         the folder ignores itself, until a person's switch says otherwise
 *     p-7k2mq9x4ta/record.json           what is known about one prototype
 *     p-7k2mq9x4ta/<sha256, 32>.html.txt the copies, each named by its bytes
 *     .trash/t-…/                        what a person removed, for seven days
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

export interface Listed {
  records: Record_[]
  /** Entries whose record cannot be read. Kept, never written over. */
  unreadable: string[]
  removed: Removed[]
}

export const NOT_THERE = 'That prototype is not here any more.'
export const UNREADABLE = 'That prototype’s record could not be read, so it was left as it is.'
const TRASH = '.trash'
const RECORD = 'record.json'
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
  const bytes = take(join(folder, RECORD), RECORD_MAX)
  if (!bytes) return undefined
  try {
    const parsed = recordSchema.safeParse(JSON.parse(bytes.toString('utf8')))
    return parsed.success && parsed.data.id === id ? parsed.data : undefined
  } catch {
    return undefined
  }
}

const idsIn = (dir: string, shape: RegExp): string[] => {
  try {
    return readdirSync(dir).filter((name) => shape.test(name))
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return []
    throw error
  }
}

function all(dir: string): { records: Record_[]; unreadable: string[] } {
  const records: Record_[] = []
  const unreadable: string[] = []
  for (const id of idsIn(dir, ID_SHAPE)) {
    const record = recordAt(dir, id)
    if (record) records.push(record)
    else if (record === undefined) unreadable.push(id)
  }
  records.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id < b.id ? -1 : 1))
  return { records, unreadable }
}

/** Everything kept for one project, newest first. */
export function list(projectPath: string | null | undefined, now = Date.now()): Result<Listed> {
  const at = shelf(projectPath)
  if (!at.ok) return at
  try {
    return yes({ ...all(at.value.dir), removed: removedIn(at.value.dir, now) })
  } catch (error) {
    return no(diskSaid(error))
  }
}

export function read(projectPath: string | null | undefined, id: unknown): Result<Record_> {
  const at = shelf(projectPath)
  if (!at.ok) return at
  if (typeof id !== 'string' || !ID_SHAPE.test(id)) return no(NOT_THERE)
  const record = recordAt(at.value.dir, id)
  return record ? yes(record) : no(record === null ? NOT_THERE : UNREADABLE)
}

/** Where a copy is: `kept`, `missing` (a clone without it), or `changed` since it was handed in. */
export type CopyState = 'kept' | 'missing' | 'changed'

/** By its size alone: cheap, for a list. */
export function copyState(projectPath: string, id: string, version: Version): CopyState {
  const at = shelf(projectPath)
  if (!at.ok) return 'missing'
  const stat = isFolder(join(at.value.dir, id)) ? look(join(at.value.dir, id, version.file)) : null
  if (!stat) return 'missing'
  return stat.isFile() && stat.size === version.bytes ? 'kept' : 'changed'
}

/** The bytes as handed in, or why not: held to the record's sha256. */
export function copy(projectPath: string, id: string, version: Version): { state: CopyState; bytes: Buffer | null } {
  const state = copyState(projectPath, id, version)
  if (state !== 'kept') return { state, bytes: null }
  const at = shelf(projectPath)
  const bytes = at.ok ? take(join(at.value.dir, id, version.file), PAGE_MAX) : null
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

/** Bytes in the project's prototypes, as they are on disk. What was removed is bounded on its own. */
function weight(dir: string): number {
  let bytes = 0
  for (const id of idsIn(dir, ID_SHAPE)) {
    if (!isFolder(join(dir, id))) continue
    for (const file of readdirSync(join(dir, id))) bytes += sizeOf(join(dir, id, file))
  }
  return bytes
}

/** Why one more hand-in is too many just now, or null. Counted from the records, so a restart forgets nothing. */
function rateRefusal(records: readonly Record_[], caller: string | null, now: number): string | null {
  const recent: { at: number; mine: boolean }[] = []
  for (const record of records) {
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

function roomRefusal(dir: string, bytes: number): string | null {
  if (weight(dir) + bytes <= PROJECT_MAX) return null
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

/** A new prototype. */
export function add(projectPath: string, given: HandIn, now = Date.now()): Result<Added> {
  const words = wordsOf({ ...given, agent: given.by.agent })
  if (!words.ok) return words
  if (!words.value.title) return no(TITLE_SAYS)
  const at = shelf(projectPath, true)
  if (!at.ok) return at
  const { dir } = at.value
  return locked<Added>(dir, () => {
    ignoreItself(dir)
    const { records, unreadable } = all(dir)
    const stamp = new Date(now).toISOString()
    const version = versionOf(1, given, words.value, stamp)
    /* A call that was tried again: the same conversation, the same title and the same page is the one that is here. */
    const same = given.by.conversation === null ? undefined : records.find((one) => one.conversation === given.by.conversation && one.versions.at(-1)!.sha256 === version.sha256 && one.versions[0]!.title === words.value.title)
    if (same) return yes({ id: same.id, n: same.versions.at(-1)!.n, token: null, unchanged: true })
    if (records.length + unreadable.length >= PROTOTYPES_MAX) {
      return no(`This project already keeps ${PROTOTYPES_MAX} prototypes, the most. Add a version to one that is there (add_version), or ask the person to remove some.`)
    }
    const refused = rateRefusal(records, given.by.conversation, now) ?? roomRefusal(dir, given.bytes.length)
    if (refused) return no(refused)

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
export function revise(projectPath: string, id: unknown, token: unknown, given: HandIn, now = Date.now()): Result<Added> {
  const words = wordsOf({ ...given, agent: given.by.agent })
  if (!words.ok) return words
  const first = read(projectPath, id)
  if (!first.ok) return first
  const at = shelf(projectPath, true)
  if (!at.ok) return at
  const { dir } = at.value
  return locked<Added>(dir, () => {
    const record = recordAt(dir, first.value.id)
    if (!record) return no(record === null ? NOT_THERE : UNREADABLE)
    const own = record.conversation !== null && record.conversation === given.by.conversation
    if (!own && !sameToken(record.token, token)) return no(NOT_YOURS)
    ignoreItself(dir)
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
    const refused = rateRefusal(all(dir).records, given.by.conversation, now) ?? roomRefusal(dir, given.bytes.length)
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

/** Change one record, as it is on disk now. */
function change<T>(projectPath: string, id: unknown, act: (dir: string, record: Record_) => Result<T>): Result<T> {
  const at = shelf(projectPath)
  if (!at.ok) return at
  const { dir } = at.value
  if (typeof id !== 'string' || !ID_SHAPE.test(id) || !isFolder(dir)) return no(NOT_THERE)
  return locked(dir, () => {
    const record = recordAt(dir, id)
    return record ? act(dir, record) : no(record === null ? NOT_THERE : UNREADABLE)
  })
}

/** A new name, if it still has the one the person saw. `undoing` gives the name back to the agents it came from. */
export function rename(projectPath: string, id: unknown, from: unknown, to: unknown, undoing = false): Result<{ was: string; wasRenamed: boolean }> {
  const title = oneLine(to)
  if (!title || lengthOf(title) > TITLE_MAX) return no(`A name is one line, at most ${TITLE_MAX} characters.`)
  return change(projectPath, id, (dir, record) => {
    if (oneLine(record.title) !== oneLine(from)) return no('It was renamed meanwhile, so nothing was changed. It is shown with the name it has now.')
    put(join(dir, record.id), RECORD, json({ ...record, title, renamed: !undoing }))
    return yes({ was: record.title, wasRenamed: record.renamed })
  })
}

/** Into the trash, whole, if its newest version is still the one the person saw. */
export function remove(projectPath: string, id: unknown, newest: unknown, now = Date.now()): Result<{ trash: string }> {
  return change(projectPath, id, (dir, record) => {
    if (record.versions.at(-1)!.n !== newest) return no('A newer version came in meanwhile, so nothing was removed. It is shown now.')
    const entry = intoTrash(dir, { version: 1, kind: 'prototype', id: record.id, title: record.title, at: new Date(now).toISOString(), versions: [] })
    renameSync(join(dir, record.id), join(dir, TRASH, entry, record.id))
    return yes({ trash: entry })
  })
}

/** Every version but the newest into the trash, if the newest is still the one the person saw. */
export function removeOlder(projectPath: string, id: unknown, newest: unknown, now = Date.now()): Result<{ trash: string }> {
  return change(projectPath, id, (dir, record) => {
    const last = record.versions.at(-1)!
    if (last.n !== newest) return no('A newer version came in meanwhile, so nothing was removed. It is shown now.')
    const older = record.versions.slice(0, -1)
    if (!older.length) return no('It has no older versions.')
    const entry = intoTrash(dir, { version: 1, kind: 'versions', id: record.id, title: record.title, at: new Date(now).toISOString(), versions: older })
    /* The record first: were this to stop here, the copies are still in the folder, where putting back finds them. */
    put(join(dir, record.id), RECORD, json({ ...record, versions: [last] }))
    for (const file of new Set(older.map((one) => one.file))) {
      if (file !== last.file && look(join(dir, record.id, file))) renameSync(join(dir, record.id, file), join(dir, TRASH, entry, file))
    }
    return yes({ trash: entry })
  })
}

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

function inTrash<T>(projectPath: string, id: unknown, act: (dir: string, trash: string, id: string, entry: Trash) => Result<T>): Result<T> {
  const at = shelf(projectPath)
  if (!at.ok) return at
  const { dir } = at.value
  if (typeof id !== 'string' || !TRASH_SHAPE.test(id) || !isFolder(dir)) return no(GONE)
  return locked(dir, () => {
    const trash = trashDir(dir, false)
    const entry = trash ? entryAt(trash, id) : null
    return trash && entry ? act(dir, trash, id, entry) : no(GONE)
  })
}

/** Undo a removal: the prototype, or the versions, as they were. A newer version that came in since stays. */
export function putBack(projectPath: string, trashId: unknown): Result<{ id: string }> {
  return inTrash(projectPath, trashId, (dir, trash, id, entry) => {
    if (entry.kind === 'prototype') {
      const kept = join(trash, id, entry.id)
      if (!isFolder(kept)) return no(GONE)
      if (look(join(dir, entry.id))) return no('It is already here.')
      renameSync(kept, join(dir, entry.id))
    } else {
      const record = recordAt(dir, entry.id)
      if (!record) return no(record === null ? 'The prototype those versions belong to is not here. Put it back first.' : UNREADABLE)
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
export function forget(projectPath: string, trashId: unknown): Result<null> {
  return inTrash(projectPath, trashId, (_dir, trash, id) => {
    rmSync(join(trash, id), { recursive: true, force: true })
    return yes(null)
  })
}

/** Removals past their seven days, and the oldest past the most kept, are gone. Run after a person removed something. */
export function sweep(projectPath: string, now = Date.now()): void {
  const at = shelf(projectPath)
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

/** A copy's path as an agent reads it, relative to the project: built by the protocol's own rule. */
export const copyPath = (root: string, id: string, version: Version): string => relative(root, join(moduleDir(root, ID)!, id, version.file))

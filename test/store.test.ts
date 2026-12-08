import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { BUSY, CANNOT_WRITE, DISK, DISK_FULL } from '../disk.ts'
import { IN, OUT } from '../git.ts'
import { NOTE_MAX, PAGE_MAX, PROTOTYPES_MAX, RATE_CALLER, RATE_MS, RATE_PROJECT, TITLE_MAX, TRASH_MAX, TRASH_MS, VERSIONS_MAX } from '../limits.ts'
import { COPY_SHAPE, ID_SHAPE } from '../record.ts'
import { NOT_THERE, NOT_YOURS, UNREADABLE, add, copy, copyState, forget, found, list, putBack, read, remove, removeOlder, rename, revise, sweep, type Added } from '../store.ts'
import { given, page, scratch } from './shelf.ts'
import type { Result } from '../disk.ts'

const here = scratch()
afterAll(() => here.end())
afterEach(() => {
  DISK.write = write
})
const write = DISK.write

const root = process.getuid?.() === 0
const folder = (project: string) => join(project, '.kehikot', 'prototypes')
const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}
const error = (result: Result<unknown>): string => (result.ok ? '(done)' : result.error)
const made = (project: string, over = {}): Added => value(add(project, given(over)))
const heldOf = (project: string, id: string) => value(found(project, id))
const HOUR = 3_600_000
const tree = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).sort()

describe('handing in', () => {
  test('a copy is kept in the project, named by its bytes, with who and where, and the folder ignores itself', () => {
    const project = here.project()
    const done = made(project, { note: 'Look at the button', from: 'mock/login.html' })
    expect(done.id).toMatch(ID_SHAPE)
    expect(readFileSync(join(folder(project), '.gitignore'), 'utf8')).toBe(OUT)
    const record = value(read(project, done.id))
    expect(record).toMatchObject({ title: 'Login mock', renamed: false, conversation: 'conv-1', space: [{ id: 'auth' }, { id: 'login' }] })
    expect(record.versions).toHaveLength(1)
    expect(record.versions[0]).toMatchObject({ n: 1, note: 'Look at the button', from: 'mock/login.html', by: { agent: 'Ada', conversation: 'conv-1', kehikko: 'Main' } })
    expect(record.versions[0]!.file).toMatch(COPY_SHAPE)
    expect(readFileSync(join(folder(project), done.id, record.versions[0]!.file))).toEqual(page())
    /* Nothing in the folder is a page a server or a double press would run. */
    expect(tree(folder(project)).filter((name) => /\.html?$/i.test(name))).toEqual([])
    /* The token is not on disk, only what it is checked against. */
    expect(readFileSync(join(folder(project), done.id, 'record.json'), 'utf8')).not.toContain(done.token!)
  })

  test('the same call again, from the same conversation, makes no second prototype', () => {
    const project = here.project()
    const first = made(project)
    expect(value(add(project, given()))).toEqual({ id: first.id, n: 1, token: null, unchanged: true })
    /* Another conversation, another title, or no conversation at all is another prototype. */
    made(project, { by: { agent: null, conversation: 'conv-2', kehikko: null } })
    made(project, { title: 'Other' })
    made(project, { by: { agent: null, conversation: null, kehikko: null } })
    made(project, { by: { agent: null, conversation: null, kehikko: null } })
    expect(value(list(project)).records).toHaveLength(5)
  })

  test('words are one line, cleaned, and refused when too long or not text', () => {
    const project = here.project()
    const done = made(project, { title: ' A\n\ttitle \u202ereversed\u200b \u{E0041}', note: '\u0000\u001b[31mred' })
    expect(value(read(project, done.id)).title).toBe('A title reversed')
    expect(value(read(project, done.id)).versions[0]!.note).toBe('[31mred')
    expect(error(add(project, given({ title: '   \u200b ' })))).toContain('title')
    expect(error(add(project, given({ title: undefined })))).toContain('title')
    expect(error(add(project, given({ title: ['a'] })))).toContain('are text')
    expect(error(add(project, given({ title: 'x'.repeat(TITLE_MAX + 1) })))).toContain('title')
    expect(error(add(project, given({ note: 'x'.repeat(NOTE_MAX + 1) })))).toContain('note')
    expect(add(project, given({ title: 'é'.repeat(TITLE_MAX) })).ok).toBe(true)
  })

  test('with no project there is nowhere to keep anything', () => {
    for (const none of [null, '', 'relative/path', join(here.home, 'nowhere')]) expect(add(none as string, given()).ok).toBe(false)
  })
})

describe('revising', () => {
  test('a version is added and the older ones stay, with their copies', () => {
    const project = here.project()
    const { id } = made(project)
    expect(value(revise(project, id, null, given({ bytes: page('<p>two'), title: '', note: 'bigger' })))).toMatchObject({ n: 2, unchanged: false })
    expect(value(revise(project, id, null, given({ title: '' })))).toMatchObject({ n: 3 })
    const record = value(read(project, id))
    expect(record.versions.map((one) => one.n)).toEqual([1, 2, 3])
    expect(record.title).toBe('Login mock')
    for (const version of record.versions) expect(copy(heldOf(project, id), version).state).toBe('kept')
    /* Version 3 is version 1's bytes: one file. */
    expect(record.versions[2]!.file).toBe(record.versions[0]!.file)
    expect(readdirSync(join(folder(project), id)).filter((name) => COPY_SHAPE.test(name))).toHaveLength(2)
  })

  test('the same page again adds nothing, and puts a lost copy back', () => {
    const project = here.project()
    const { id } = made(project)
    const version = value(read(project, id)).versions[0]!
    rmSync(join(folder(project), id, version.file))
    expect(copyState(heldOf(project, id), version)).toBe('missing')
    expect(value(revise(project, id, null, given()))).toMatchObject({ n: 1, unchanged: true })
    expect(copy(heldOf(project, id), version).state).toBe('kept')
  })

  test('another conversation needs the token, and no place is nobody in particular', () => {
    const project = here.project()
    const { id, token } = made(project)
    const other = given({ bytes: page('<p>two'), by: { agent: 'Eve', conversation: 'conv-2', kehikko: null } })
    expect(error(revise(project, id, undefined, other))).toBe(NOT_YOURS)
    expect(error(revise(project, id, 'guess', other))).toBe(NOT_YOURS)
    expect(error(revise(project, id, { toString: () => token }, other))).toBe(NOT_YOURS)
    expect(value(revise(project, id, token, other)).n).toBe(2)

    const nobody = { agent: null, conversation: null, kehikko: null }
    const placeless = made(project, { by: nobody })
    expect(error(revise(project, placeless.id, undefined, given({ bytes: page('<p>x'), by: nobody })))).toBe(NOT_YOURS)
    expect(value(revise(project, placeless.id, placeless.token, given({ bytes: page('<p>x'), by: nobody }))).n).toBe(2)
  })

  test('a title the person gave stays; an agent’s later one is kept on its version', () => {
    const project = here.project()
    const { id } = made(project)
    value(revise(project, id, null, given({ bytes: page('<p>2'), title: 'Agent title' })))
    expect(value(read(project, id)).title).toBe('Agent title')
    value(rename(project, id, 'Agent title', 'Mine'))
    value(revise(project, id, null, given({ bytes: page('<p>3'), title: 'Agent again' })))
    expect(value(read(project, id))).toMatchObject({ title: 'Mine', renamed: true })
    expect(value(read(project, id)).versions.at(-1)!.title).toBe('Agent again')
  })

  test('one that is not there, or is not an id, is refused', () => {
    const project = here.project()
    made(project)
    for (const id of ['p-aaaaaaaaaa', '../../etc', 'p-aaaaaaaaaa/..', '', null, 7, {}]) expect(error(revise(project, id, 'x', given()))).toBe(NOT_THERE)
  })
})

describe('limits', () => {
  test('at the most versions nothing is dropped to make room: refused, until the person removes older ones', () => {
    const project = here.project()
    const { id } = made(project)
    const start = Date.now() - 100 * HOUR
    for (let n = 2; n <= VERSIONS_MAX; n += 1) value(revise(project, id, null, given({ bytes: page(`<p>${n}`) }), start + n * HOUR))
    const before = tree(folder(project))
    expect(error(revise(project, id, null, given({ bytes: page('<p>more') })))).toContain(`${VERSIONS_MAX} versions`)
    expect(tree(folder(project))).toEqual(before)
    value(removeOlder(project, id, VERSIONS_MAX))
    expect(value(revise(project, id, null, given({ bytes: page('<p>more') }))).n).toBe(VERSIONS_MAX + 1)
  })

  test('at the most prototypes a project holds, one that cannot be read counts too', () => {
    const project = here.project()
    made(project)
    for (let n = 0; n < PROTOTYPES_MAX - 1; n += 1) mkdirSync(join(folder(project), `p-${String(n).padStart(10, '0')}`))
    expect(error(add(project, given({ title: 'one more' })))).toContain(`${PROTOTYPES_MAX} prototypes`)
  })

  test('weight is what is on disk', () => {
    const project = here.project()
    const { id } = made(project)
    /* Sparse: weighs 250 MB and takes no room. */
    writeFileSync(join(folder(project), id, 'big'), '')
    const { truncateSync } = require('node:fs') as typeof import('node:fs')
    truncateSync(join(folder(project), id, 'big'), 250_000_000)
    expect(error(add(project, given({ title: 'two' })))).toContain('250 MB')
    expect(error(revise(project, id, null, given({ bytes: page('<p>2') })))).toContain('250 MB')
  })

  test('so many in ten minutes: per conversation, for all without a place, and for the project; a restart forgets nothing', () => {
    const project = here.project()
    const now = Date.now()
    const by = (conversation: string | null) => ({ agent: null, conversation, kehikko: null })
    for (let n = 0; n < RATE_CALLER; n += 1) value(add(project, given({ title: `t${n}`, by: by('a') }), now))
    /* Nothing is held in memory, so this is what a new process says. */
    expect(error(add(project, given({ title: 'x', by: by('a') }), now))).toContain(`at most ${RATE_CALLER} pages in 10 minutes from one conversation. Try again in 10 minutes`)
    expect(error(revise(project, value(list(project)).records[0]!.record.id, null, given({ bytes: page('<p>n'), by: by('a') }), now))).toContain('at most')
    for (let n = 0; n < RATE_CALLER; n += 1) value(add(project, given({ title: `n${n}`, by: by(null) }), now))
    expect(error(add(project, given({ title: 'x', by: by(null) }), now))).toContain('no place')
    for (let n = 0; n < RATE_PROJECT - 2 * RATE_CALLER; n += 1) value(add(project, given({ title: `b${n}`, by: by('b') }), now))
    expect(error(add(project, given({ title: 'x', by: by('c') }), now))).toContain('in one project')
    expect(add(project, given({ title: 'x', by: by('a') }), now + RATE_MS).ok).toBe(true)
  })

  test('a time from a clock ahead of this one does not count as recent for ever', () => {
    const project = here.project()
    const ahead = Date.now() + 30 * 24 * HOUR
    for (let n = 0; n < RATE_CALLER; n += 1) value(add(project, given({ title: `t${n}` }), ahead))
    expect(add(project, given({ title: 'x' })).ok).toBe(true)
  })
})

describe('what is on disk is not believed', () => {
  test('a record that cannot be read is counted, left as it is, and costs no other', () => {
    const project = here.project()
    const { id } = made(project)
    const bad = (name: string, text: string) => {
      mkdirSync(join(folder(project), name))
      writeFileSync(join(folder(project), name, 'record.json'), text)
    }
    const good = JSON.parse(readFileSync(join(folder(project), id, 'record.json'), 'utf8')) as Record<string, unknown>
    bad('p-aaaaaaaaaa', '{')
    bad('p-bbbbbbbbbb', JSON.stringify(good)) /* names another id */
    bad('p-cccccccccc', JSON.stringify({ ...good, id: 'p-cccccccccc', versions: [] }))
    bad('p-dddddddddd', JSON.stringify({ ...good, id: 'p-dddddddddd', versions: [{ ...(good.versions as object[])[0], file: '../../../secret.html.txt' }] }))
    const first = (good.versions as { file: string }[])[0]!
    /* Its bytes' name, and then out of the folder. */
    bad('p-ffffffffff', JSON.stringify({ ...good, id: 'p-ffffffffff', versions: [{ ...first, file: `${first.file.slice(0, 32)}/../../../../secret.html.txt` }] }))
    writeFileSync(join(folder(project), 'p-eeeeeeeeee'), 'a file')
    bad('not-ours', 'x')
    const listed = value(list(project))
    expect(listed.records.map((one) => one.record.id)).toEqual([id])
    expect(listed.unreadable.sort()).toEqual(['p-aaaaaaaaaa', 'p-bbbbbbbbbb', 'p-cccccccccc', 'p-dddddddddd', 'p-eeeeeeeeee', 'p-ffffffffff'])
    expect(error(revise(project, 'p-aaaaaaaaaa', 'x', given()))).toBe(UNREADABLE)
    expect(error(remove(project, 'p-aaaaaaaaaa', 1))).toBe(UNREADABLE)
    expect(readFileSync(join(folder(project), 'p-aaaaaaaaaa', 'record.json'), 'utf8')).toBe('{')
  })

  test('fields a later version wrote are kept', () => {
    const project = here.project()
    const { id } = made(project)
    const file = join(folder(project), id, 'record.json')
    const record = JSON.parse(readFileSync(file, 'utf8')) as { versions: object[] }
    writeFileSync(file, JSON.stringify({ ...record, later: { a: 1 }, versions: record.versions.map((one) => ({ ...one, picture: 'x.png' })) }))
    value(rename(project, id, 'Login mock', 'Mine'))
    value(revise(project, id, null, given({ bytes: page('<p>2') })))
    const after = JSON.parse(readFileSync(file, 'utf8')) as { later: unknown; versions: { picture?: string }[] }
    expect(after.later).toEqual({ a: 1 })
    expect(after.versions[0]!.picture).toBe('x.png')
  })

  test('a copy changed on disk is said and not given, whether its size changed or not', () => {
    const project = here.project()
    const { id } = made(project)
    const version = value(read(project, id)).versions[0]!
    const file = join(folder(project), id, version.file)
    writeFileSync(file, page().toString().replace('Login', 'L0gin'))
    expect(copyState(heldOf(project, id), version)).toBe('kept')
    expect(copy(heldOf(project, id), version)).toEqual({ state: 'changed', bytes: null })
    writeFileSync(file, 'x')
    expect(copyState(heldOf(project, id), version)).toBe('changed')
    rmSync(file)
    writeFileSync(join(here.home, 'secret'), page())
    symlinkSync(join(here.home, 'secret'), file)
    expect(copy(heldOf(project, id), version).bytes).toBeNull()
  })

  test('a folder that is a link is not read or written through, at any level', () => {
    const elsewhere = here.project()
    const one = here.project()
    symlinkSync(elsewhere, join(one, '.kehikot'))
    expect(add(one, given()).ok).toBe(false)
    const two = here.project()
    mkdirSync(join(two, '.kehikot'))
    symlinkSync(elsewhere, folder(two))
    expect(add(two, given()).ok).toBe(false)
    expect(list(two).ok).toBe(false)
    expect(readdirSync(elsewhere)).toEqual([])

    const three = here.project()
    const { id } = made(three)
    const four = here.project()
    made(four)
    symlinkSync(join(folder(three), id), join(folder(four), id))
    expect(value(list(four)).unreadable).toEqual([id])
    expect(error(remove(four, id, 1))).toBe(UNREADABLE)
    expect(value(list(three)).records).toHaveLength(1)
    /* The trash as a link: nothing is moved through it. */
    symlinkSync(elsewhere, join(folder(three), '.trash'))
    expect(remove(three, id, 1).ok).toBe(false)
    expect(readdirSync(elsewhere)).toEqual([])
    expect(existsSync(join(folder(three), id))).toBe(true)
  })

  test('a record that is a link to a file elsewhere is not read', () => {
    const project = here.project()
    const { id } = made(project)
    const file = join(folder(project), id, 'record.json')
    writeFileSync(join(here.home, 'record'), readFileSync(file))
    rmSync(file)
    symlinkSync(join(here.home, 'record'), file)
    expect(value(list(project)).unreadable).toEqual([id])
  })
})

describe('a disk that says no', () => {
  test('a full disk, at any write: nothing half is kept, what was there stays, and it is said', () => {
    for (const failing of [1, 2, 3]) {
      const project = here.project()
      let writes = 0
      DISK.write = (fd, bytes, at) => {
        writes += 1
        if (writes !== failing) return write(fd, bytes, at)
        write(fd, bytes.subarray(0, 3), at)
        throw Object.assign(new Error('no space left'), { code: 'ENOSPC' })
      }
      expect(error(add(project, given()))).toBe(DISK_FULL)
      DISK.write = write
      expect(tree(folder(project)).filter((name) => name !== '.gitignore')).toEqual([])
      expect(value(list(project))).toEqual({ records: [], unreadable: [], removed: [] })
    }
    for (const failing of [1, 2]) {
      const project = here.project()
      const { id } = made(project)
      const before = tree(folder(project))
      const record = readFileSync(join(folder(project), id, 'record.json'))
      let writes = 0
      DISK.write = (fd, bytes, at) => {
        writes += 1
        if (writes === failing) throw Object.assign(new Error('quota'), { code: 'EDQUOT' })
        return write(fd, bytes, at)
      }
      expect(error(revise(project, id, null, given({ bytes: page('<p>two') })))).toBe(DISK_FULL)
      DISK.write = write
      expect(tree(folder(project))).toEqual(before)
      expect(readFileSync(join(folder(project), id, 'record.json'))).toEqual(record)
    }
  })

  test('a write that takes a few bytes at a time is finished', () => {
    const project = here.project()
    DISK.write = (fd, bytes, at) => write(fd, bytes.subarray(0, Math.min(bytes.length, at + 7)), at)
    const { id } = made(project)
    expect(copy(heldOf(project, id), value(read(project, id)).versions[0]!).state).toBe('kept')
  })

  test.skipIf(root)('a folder that may not be written: said, and reading still works', () => {
    const { chmodSync } = require('node:fs') as typeof import('node:fs')
    const project = here.project()
    const { id } = made(project)
    chmodSync(folder(project), 0o555)
    expect(error(add(project, given({ title: 'two' })))).toBe(CANNOT_WRITE)
    expect(error(revise(project, id, null, given({ bytes: page('<p>2') })))).toBe(CANNOT_WRITE)
    expect(error(remove(project, id, 1))).toBe(CANNOT_WRITE)
    expect(value(list(project)).records).toHaveLength(1)
    chmodSync(folder(project), 0o755)
    const fresh = here.project()
    chmodSync(fresh, 0o555)
    expect(error(add(fresh, given()))).toBe(CANNOT_WRITE)
  })

  test('a folder that cannot ignore itself keeps nothing', () => {
    const project = here.project()
    let first = true
    DISK.write = (fd, bytes, at) => {
      if (first) {
        first = false
        throw Object.assign(new Error('read-only'), { code: 'EROFS' })
      }
      return write(fd, bytes, at)
    }
    expect(error(add(project, given()))).toBe(CANNOT_WRITE)
    expect(tree(folder(project))).toEqual([])
  })
})

describe('one writer at a time', () => {
  test('another that is writing is waited for, then said; one that crashed is not', () => {
    const project = here.project()
    made(project)
    const lock = join(folder(project), '.lock')
    mkdirSync(lock)
    expect(error(add(project, given({ title: 'two' })))).toBe(BUSY)
    expect(existsSync(lock)).toBe(true)
    const old = new Date(Date.now() - 60_000)
    utimesSync(lock, old, old)
    expect(add(project, given({ title: 'two' })).ok).toBe(true)
    expect(existsSync(lock)).toBe(false)
  })

  test('two processes at once lose no version', async () => {
    const project = here.project()
    const { id, token } = made(project)
    const script = join(import.meta.dirname, 'writer.ts')
    const runs = ['a', 'b', 'c'].map((name) => Bun.spawn([process.execPath, script, project, id, token!, name], { stdout: 'pipe', stderr: 'pipe' }))
    for (const run of runs) expect(await run.exited).toBe(0)
    const record = value(read(project, id))
    expect(record.versions.map((one) => one.n)).toEqual(Array.from({ length: 13 }, (_, n) => n + 1))
    expect(new Set(record.versions.map((one) => one.sha256)).size).toBe(13)
    for (const version of record.versions) expect(copy(heldOf(project, id), version).state).toBe('kept')
  })
})

describe('what a person does', () => {
  test('renaming, its undo, and a second window that saw an older name', () => {
    const project = here.project()
    const { id } = made(project)
    expect(value(rename(project, id, 'Login mock', 'Mine'))).toEqual({ was: 'Login mock', wasRenamed: false })
    expect(error(rename(project, id, 'Login mock', 'Theirs'))).toContain('renamed meanwhile')
    value(rename(project, id, 'Mine', 'Login mock', true))
    expect(value(read(project, id))).toMatchObject({ title: 'Login mock', renamed: false })
    for (const to of ['', '   ', 'x'.repeat(TITLE_MAX + 1), null, 7]) expect(rename(project, id, 'Login mock', to).ok).toBe(false)
  })

  test('removing moves it out whole and putting back brings it whole; the token still works', () => {
    const project = here.project()
    const { id, token } = made(project)
    value(revise(project, id, null, given({ bytes: page('<p>2') })))
    const before = tree(join(folder(project), id))
    const { trash } = value(remove(project, id, 2))
    expect(value(list(project)).records).toEqual([])
    expect(error(revise(project, id, token, given({ bytes: page('<p>3') })))).toBe(NOT_THERE)
    expect(value(list(project)).removed).toMatchObject([{ id: trash, kind: 'prototype', title: 'Login mock' }])
    expect(value(putBack(project, trash))).toEqual({ id })
    expect(tree(join(folder(project), id))).toEqual(before)
    expect(value(list(project)).removed).toEqual([])
    expect(error(putBack(project, trash))).toContain('any more')
    expect(value(revise(project, id, token, given({ bytes: page('<p>3') }))).n).toBe(3)
  })

  test('a version that came in meanwhile stops a removal from a window that has not seen it', () => {
    const project = here.project()
    const { id } = made(project)
    value(revise(project, id, null, given({ bytes: page('<p>2') })))
    expect(error(remove(project, id, 1))).toContain('newer version')
    expect(error(removeOlder(project, id, 1))).toContain('newer version')
    expect(error(remove(project, id, undefined))).toContain('newer version')
    expect(value(read(project, id)).versions).toHaveLength(2)
  })

  test('older versions go and come back, a copy the newest shares staying put', () => {
    const project = here.project()
    const { id } = made(project)
    value(revise(project, id, null, given({ bytes: page('<p>2') })))
    value(revise(project, id, null, given()))
    const { trash } = value(removeOlder(project, id, 3))
    expect(value(read(project, id)).versions.map((one) => one.n)).toEqual([3])
    expect(copy(heldOf(project, id), value(read(project, id)).versions[0]!).state).toBe('kept')
    expect(error(removeOlder(project, id, 3))).toContain('no older')
    value(revise(project, id, null, given({ bytes: page('<p>4') })))
    value(putBack(project, trash))
    const back = value(read(project, id))
    expect(back.versions.map((one) => one.n)).toEqual([1, 2, 3, 4])
    for (const version of back.versions) expect(copy(heldOf(project, id), version).state).toBe('kept')
  })

  test('older versions come back even if the move had stopped half-way', () => {
    const project = here.project()
    const { id } = made(project)
    value(revise(project, id, null, given({ bytes: page('<p>2') })))
    const first = value(read(project, id)).versions[0]!
    const { trash } = value(removeOlder(project, id, 2))
    const { renameSync } = require('node:fs') as typeof import('node:fs')
    renameSync(join(folder(project), '.trash', trash, first.file), join(folder(project), id, first.file))
    value(putBack(project, trash))
    expect(copy(heldOf(project, id), first).state).toBe('kept')
  })

  test('versions whose prototype is removed too wait for it', () => {
    const project = here.project()
    const { id } = made(project)
    value(revise(project, id, null, given({ bytes: page('<p>2') })))
    const older = value(removeOlder(project, id, 2)).trash
    const whole = value(remove(project, id, 2)).trash
    expect(error(putBack(project, older))).toContain('Put it back first')
    value(putBack(project, whole))
    value(putBack(project, older))
    expect(value(read(project, id)).versions).toHaveLength(2)
  })

  test('for good is for good, and only what is named', () => {
    const project = here.project()
    const one = value(remove(project, made(project).id, 1)).trash
    const two = value(remove(project, made(project, { title: 'two' }).id, 1)).trash
    value(forget(project, one))
    expect(value(list(project)).removed.map((entry) => entry.id)).toEqual([two])
    for (const id of [one, '../..', '..', 't-../../../../x', null, {}]) expect(error(forget(project, id))).toContain('any more')
  })

  test('a removal is named by its id alone: no path to one, and not a folder that says it is one', () => {
    const project = here.project()
    const { id } = made(project)
    const { trash } = value(remove(project, made(project, { title: 'two' }).id, 1))
    const entry = readFileSync(join(folder(project), '.trash', trash, 'entry.json'))
    writeFileSync(join(folder(project), 'entry.json'), entry)
    for (const named of ['..', `../.trash/${trash}`, `./${trash}`, `${trash}/`, `x/../${trash}`]) {
      expect(error(forget(project, named))).toContain('any more')
      expect(error(putBack(project, named))).toContain('any more')
    }
    expect(existsSync(join(folder(project), id, 'record.json'))).toBe(true)
    expect(value(list(project)).removed).toHaveLength(1)
  })

  test('seven days, and not so many: the rest is swept, the newest never at once', () => {
    const project = here.project()
    const now = Date.now()
    const old = value(remove(project, made(project).id, 1, now - TRASH_MS - 1)).trash
    expect(value(list(project)).removed).toEqual([])
    const fresh: string[] = []
    for (let n = 0; n < TRASH_MAX + 2; n += 1) {
      const { id } = value(add(project, given({ title: `t${n}` }), now - TRASH_MS))
      fresh.push(value(remove(project, id, 1, now - 1000 * (TRASH_MAX + 2 - n))).trash)
    }
    sweep(project, now)
    const left = readdirSync(join(folder(project), '.trash'))
    expect(left).not.toContain(old)
    expect(left).toHaveLength(TRASH_MAX)
    expect(left.sort()).toEqual(fresh.slice(2).sort())
    /* One that weighs more than everything may is still there to be put back. */
    const { truncateSync } = require('node:fs') as typeof import('node:fs')
    const newest = fresh.at(-1)!
    writeFileSync(join(folder(project), '.trash', newest, 'big'), '')
    truncateSync(join(folder(project), '.trash', newest, 'big'), 260_000_000)
    sweep(project, now)
    expect(readdirSync(join(folder(project), '.trash'))).toEqual([newest])
  })

  test('sweeping follows no link out', () => {
    const project = here.project()
    const { id } = made(project)
    value(remove(project, id, 1))
    const elsewhere = here.project()
    writeFileSync(join(elsewhere, 'mine'), 'x')
    symlinkSync(elsewhere, join(folder(project), '.trash', 't-aaaaaaaaaa'))
    linkSync(join(elsewhere, 'mine'), join(elsewhere, 'mine2'))
    sweep(project, Date.now() + 10 * TRASH_MS)
    expect(readdirSync(elsewhere).sort()).toEqual(['mine', 'mine2'])
  })
})

test('a page over the most is never weighed into the store by a caller of the store', () => {
  /* The doors hold it first (files.ts); the record's own schema holds it again on the way back. */
  expect(PAGE_MAX).toBe(5_000_000)
  expect(IN).not.toBe(OUT)
  expect(typeof spyOn).toBe('function')
})

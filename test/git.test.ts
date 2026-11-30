import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { IN, OUT, gitState, setGit } from '../git.ts'
import { add, remove } from '../store.ts'
import { given, scratch } from './shelf.ts'

const here = scratch()
afterAll(() => here.end())

const git = (dir: string, ...args: string[]): string => execFileSync('git', ['-c', 'init.defaultBranch=main', ...args], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: here.home, GIT_CONFIG_NOSYSTEM: '1' } })
/** What git would offer to commit, every file named. */
const offered = (dir: string): string[] => git(dir, 'status', '--porcelain', '-uall').split('\n').filter(Boolean).map((line) => line.slice(3)).sort()
const ignoreFile = (dir: string) => join(dir, '.kehikot', 'prototypes', '.gitignore')
const state = async (dir: string) => {
  const read = await gitState(dir)
  if (!read.ok) throw new Error(read.error)
  return read.value
}
const made = (dir: string, title = 'Login mock'): string => {
  const done = add(dir, given({ title }))
  if (!done.ok) throw new Error(done.error)
  return done.value.id
}

describe('git', () => {
  test('out by default, even in a project that shares its Kehikot data: git offers nothing', async () => {
    const dir = here.project()
    git(dir, 'init', '-q')
    made(dir)
    expect(offered(dir)).toEqual([])
    expect(await state(dir)).toEqual({ wanted: 'out', really: 'out' })
  })

  test('the switch puts the records and copies in, never what was removed, and takes them out again', async () => {
    const dir = here.project()
    git(dir, 'init', '-q')
    const gone = made(dir, 'gone')
    const id = made(dir)
    expect(remove(dir, gone, 1).ok).toBe(true)
    expect(setGit(dir, 'in', 'out')).toEqual({ ok: true, value: null })
    expect(await state(dir)).toEqual({ wanted: 'in', really: 'in' })
    const files = offered(dir)
    expect(files).toHaveLength(3)
    expect(files[0]).toBe('.kehikot/prototypes/.gitignore')
    expect(files.slice(1).every((file) => file.startsWith(`.kehikot/prototypes/${id}/`))).toBe(true)
    /* It writes one file and stages nothing. */
    expect(git(dir, 'diff', '--cached', '--name-only')).toBe('')
    /* Another page handed in does not turn it back. */
    made(dir, 'another')
    expect(readFileSync(ignoreFile(dir), 'utf8')).toBe(IN)
    expect(setGit(dir, 'out', 'in').ok).toBe(true)
    expect(offered(dir)).toEqual([])
  })

  test('a project that ignores .kehikot whole says so, and its own ignore file is not touched', async () => {
    const dir = here.project()
    git(dir, 'init', '-q')
    writeFileSync(join(dir, '.gitignore'), '.kehikot/\n')
    made(dir)
    expect(setGit(dir, 'in', 'out').ok).toBe(true)
    expect(await state(dir)).toEqual({ wanted: 'in', really: 'out' })
    expect(offered(dir)).toEqual(['.gitignore'])
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('.kehikot/\n')
  })

  test('one somebody wrote is left as it is, and a link is not written through', async () => {
    const dir = here.project()
    git(dir, 'init', '-q')
    made(dir)
    writeFileSync(ignoreFile(dir), '*.png\n')
    expect((await state(dir)).wanted).toBe('own')
    expect(setGit(dir, 'out', 'own').ok).toBe(false)
    made(dir, 'another')
    expect(readFileSync(ignoreFile(dir), 'utf8')).toBe('*.png\n')

    rmSync(ignoreFile(dir))
    writeFileSync(join(here.home, 'mine'), OUT)
    symlinkSync(join(here.home, 'mine'), ignoreFile(dir))
    expect((await state(dir)).wanted).toBe('own')
    expect(setGit(dir, 'in', 'out').ok).toBe(false)
    expect(readFileSync(join(here.home, 'mine'), 'utf8')).toBe(OUT)
  })

  test('a second window that saw the other setting changes nothing', async () => {
    const dir = here.project()
    expect(setGit(dir, 'in', 'out').ok).toBe(true)
    expect(setGit(dir, 'in', 'out').ok).toBe(false)
    expect((await state(dir)).wanted).toBe('in')
  })

  test('a repository’s own settings run nothing when it is asked', async () => {
    const dir = here.project()
    git(dir, 'init', '-q')
    const ran = join(here.home, 'ran')
    const hook = join(here.home, 'hook.sh')
    writeFileSync(hook, `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 })
    git(dir, 'config', 'core.fsmonitor', hook)
    made(dir)
    await state(dir)
    expect(() => readFileSync(ran)).toThrow()
  })

  test('a folder that is no repository, and no folder at all', async () => {
    const dir = here.project()
    expect(await state(dir)).toEqual({ wanted: 'out', really: 'none' })
    mkdirSync(join(dir, '.git'))
    expect((await state(dir)).wanted).toBe('out')
    expect((await gitState(join(here.home, 'nowhere'))).ok).toBe(false)
  })
})

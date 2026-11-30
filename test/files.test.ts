import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { linkSync, mkdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { A_LINK, HIDDEN, NOT_A_PAGE, NOT_HERE, TOO_LARGE, pageRefusal, readPage } from '../files.ts'
import { PAGE_MAX } from '../limits.ts'
import { PAGE, page, scratch } from './shelf.ts'

const here = scratch()
afterAll(() => here.end())

const fresh = () => {
  const project = here.project()
  writeFileSync(join(project, 'login.html'), PAGE)
  const outside = here.project()
  writeFileSync(join(outside, 'secret.html'), '<p>secret')
  return { project, outside, secret: join(outside, 'secret.html') }
}
const said = (project: string, asked: unknown, between?: () => void): string => {
  const read = readPage(project, asked, between)
  return read.ok ? read.value.bytes.toString() : read.error
}

describe('a file inside the project', () => {
  test('is read, by a path relative to the project or an absolute one, however the project is spelled', () => {
    const { project } = fresh()
    mkdirSync(join(project, 'mock'))
    writeFileSync(join(project, 'mock', 'a.HTM'), '<p>a')
    expect(readPage(project, 'login.html')).toEqual({ ok: true, value: { bytes: page(), from: 'login.html' } })
    expect(readPage(project, join(project, 'mock', 'a.HTM'))).toMatchObject({ ok: true, value: { from: 'mock/a.HTM' } })
    expect(said(project, 'mock/../login.html')).toBe(PAGE)
    const spelled = join(here.home, 'spelled')
    symlinkSync(project, spelled)
    expect(said(spelled, join(spelled, 'login.html'))).toBe(PAGE)
    expect(said(project, join(spelled, 'login.html'))).toBe(PAGE)
  })

  test('a link on the way that stays inside is where it ends', () => {
    const { project } = fresh()
    mkdirSync(join(project, 'real'))
    writeFileSync(join(project, 'real', 'a.html'), '<p>a')
    symlinkSync(join(project, 'real'), join(project, 'way'))
    expect(readPage(project, 'way/a.html')).toMatchObject({ ok: true, value: { from: 'real/a.html' } })
  })
})

describe('everything else is refused', () => {
  test('outside, whether it is there or not, in the same words', () => {
    const { project, outside, secret } = fresh()
    const asks = [secret, join(outside, 'nothing.html'), relative(project, secret), '../../../../../../etc/hosts', '/etc/hosts', `${project}-evil/a.html`, '~/a.html', 'nothing.html', '', '   ', '.', '..', '/', project, 'a\0.html', 'x'.repeat(5000), null, undefined, 7, {}, ['login.html']]
    for (const asked of asks) expect([asked, said(project, asked)]).toEqual([asked, NOT_HERE])
    /* A sibling whose name starts with the project's. */
    const evil = here.project('evil-project')
    const project2 = here.project('evil')
    writeFileSync(join(evil, 'a.html'), '<p>x')
    expect(said(project2, join(evil, 'a.html'))).toBe(NOT_HERE)
  })

  test('a link, as the file or as a folder on the way out', () => {
    const { project, outside, secret } = fresh()
    symlinkSync(secret, join(project, 'a.html'))
    expect(said(project, 'a.html')).toBe(A_LINK)
    symlinkSync(outside, join(project, 'way'))
    expect(said(project, 'way/secret.html')).toBe(NOT_HERE)
    expect(said(project, join(project, 'way', 'secret.html'))).toBe(NOT_HERE)
    symlinkSync(join(project, 'loop.html'), join(project, 'loop.html'))
    expect(said(project, 'loop.html')).toBe(A_LINK)
  })

  test('a file that is also somewhere else', () => {
    const { project, secret } = fresh()
    linkSync(secret, join(project, 'hard.html'))
    expect(said(project, 'hard.html')).toBe(A_LINK)
  })

  test('hidden folders and files, at any depth, the module’s own copies among them', () => {
    const { project } = fresh()
    for (const dir of ['.git', '.kehikot/prototypes/p-aaaaaaaaaa', '.kehikot/notes', 'a/.b/c']) {
      mkdirSync(join(project, dir), { recursive: true })
      writeFileSync(join(project, dir, 'x.html'), '<p>x')
      expect(said(project, `${dir}/x.html`)).toBe(HIDDEN)
    }
    writeFileSync(join(project, '.x.html'), '<p>x')
    expect(said(project, '.x.html')).toBe(HIDDEN)
  })

  test('a folder, a pipe, another kind of file', () => {
    const { project } = fresh()
    mkdirSync(join(project, 'dir.html'))
    expect(said(project, 'dir.html')).toBe(NOT_A_PAGE)
    execFileSync('mkfifo', [join(project, 'pipe.html')])
    expect(said(project, 'pipe.html')).toBe(NOT_A_PAGE)
    for (const name of ['a.svg', 'a.pdf', 'a.html.txt', 'html', 'a.xhtml']) {
      writeFileSync(join(project, name), PAGE)
      expect(said(project, name)).toBe(NOT_A_PAGE)
    }
  })

  test('one put in its place between the check and the read: a link, a pipe, another file, a folder swapped out', () => {
    const swap = (put: (file: string, secret: string) => void): string => {
      const { project, secret } = fresh()
      const file = join(project, 'login.html')
      return said(project, 'login.html', () => {
        rmSync(file)
        put(file, secret)
      })
    }
    expect(swap((file, secret) => symlinkSync(secret, file))).toBe(NOT_HERE)
    expect(swap((file) => execFileSync('mkfifo', [file]))).toBe(NOT_A_PAGE)
    expect(swap((file, secret) => renameSync(secret, file))).toBe(NOT_HERE)
    const { project, outside } = fresh()
    mkdirSync(join(project, 'mock'))
    writeFileSync(join(project, 'mock', 'secret.html'), PAGE)
    const swapped = said(project, 'mock/secret.html', () => {
      renameSync(join(project, 'mock'), join(project, 'was'))
      symlinkSync(outside, join(project, 'mock'))
    })
    expect(swapped).toBe(NOT_HERE)
  })

  test('the same file, whose folder became a link out, is refused too', () => {
    const { project, outside } = fresh()
    mkdirSync(join(project, 'mock'))
    writeFileSync(join(project, 'mock', 'a.html'), PAGE)
    /* The very inode that was checked, now reached through a link to a folder outside. */
    const swapped = said(project, 'mock/a.html', () => {
      renameSync(join(project, 'mock', 'a.html'), join(outside, 'a.html'))
      renameSync(join(project, 'mock'), join(project, 'was'))
      symlinkSync(outside, join(project, 'mock'))
    })
    expect(swapped).toBe(NOT_HERE)
  })

  test('too large, and exactly the most', () => {
    const { project } = fresh()
    const file = join(project, 'big.html')
    writeFileSync(file, '<p>')
    truncateSync(file, PAGE_MAX + 1)
    expect(said(project, 'big.html')).toBe(TOO_LARGE)
    writeFileSync(file, `<p>${'x'.repeat(PAGE_MAX - 3)}`)
    expect(said(project, 'big.html')).toHaveLength(PAGE_MAX)
  })

  test('bytes that are not one page of text', () => {
    expect(pageRefusal(Buffer.from([0x3c, 0xff, 0xfe]))).toContain('UTF-8')
    expect(pageRefusal(page('<p>\0'))).toContain('no text has')
    for (const text of ['', '   ', 'hello', '{"a":1}', '%PDF-1.7']) expect(pageRefusal(page(text))).toContain('HTML page')
    expect(pageRefusal(Buffer.alloc(PAGE_MAX + 1, '<'))).toBe(TOO_LARGE)
    for (const text of ['\ufeff<!doctype html>', '\n  <p>fragment', '<!-- a --><svg></svg>']) expect(pageRefusal(page(text))).toBeNull()
  })
})

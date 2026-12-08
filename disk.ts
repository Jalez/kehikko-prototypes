import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'

import { kehikotDir, within } from 'kehikot-module-protocol'

/**
 * The folder this module writes and how a file gets into it. Nothing here knows what a prototype is.
 *
 * - No link is followed: not the folder, not a file in it.
 * - A file is written beside its place and renamed into it, so a full disk or a crash leaves the old file.
 * - One writer at a time (`locked`): two windows, or two copies of this module, never both add version 4.
 */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string }
export const no = (error: string): { ok: false; error: string } => ({ ok: false, error })
export const yes = <T>(value: T): { ok: true; value: T } => ({ ok: true, value })

/** A refusal thrown from inside a write, said as it is. */
export class Refused extends Error {}

export const NO_PROJECT = 'Nothing has said which project this is, so there is nowhere to keep anything. Open a project in Kehikot.'
export const DISK_FULL = 'The disk is full, so nothing was kept. Free some space and try again.'
export const CANNOT_WRITE = 'Kehikot may not write in this project’s .kehikot/prototypes folder, so nothing was kept. Check the folder’s permissions.'
export const BUSY = 'Another copy of Prototypes is writing in this project. Nothing was changed; try again.'

/** What went wrong on disk, as a sentence. */
export function diskSaid(error: unknown): string {
  if (error instanceof Refused) return error.message
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'ENOSPC' || code === 'EDQUOT') return DISK_FULL
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return CANNOT_WRITE
  return 'The project’s .kehikot/prototypes folder could not be read or written. Nothing was changed.'
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789'
/** Ten letters and digits nobody chose. */
export function randomId(prefix: 'p' | 't'): string {
  let id = ''
  while (id.length < 10) for (const byte of randomBytes(16)) if (byte < 252 && id.length < 10) id += LETTERS[byte % 36]
  return `${prefix}-${id}`
}

/** `lstat`, or null for nothing there. */
export function look(path: string) {
  return lstatSync(path, { throwIfNoEntry: false }) ?? null
}

/** A folder that is really there, and not a link to one. */
export const isFolder = (path: string): boolean => look(path)?.isDirectory() === true

/** The project's real path, checked to be a folder named by its absolute path. */
export function projectRoot(projectPath: string | null | undefined): Result<string> {
  const raw = typeof projectPath === 'string' ? projectPath.trim() : ''
  if (!raw) return no(NO_PROJECT)
  if (!isAbsolute(raw)) return no('The project has to be named by its absolute folder.')
  try {
    const root = realpathSync(raw)
    return statSync(root).isDirectory() ? yes(root) : no('That project is not a folder.')
  } catch {
    return no('That project’s folder is not on this computer.')
  }
}

/**
 * A folder of this module's, checked to be inside the project at every level from `.kehikot` down, none a link;
 * `make` creates what is missing, one level at a time. Not there and not made is fine: nothing is kept yet.
 */
export function folderIn(root: string, dir: string, make = false): Result<null> {
  const base = kehikotDir(root)!
  const rest = relative(base, dir)
  if (rest.startsWith('..') || isAbsolute(rest)) return no('This module’s folder is not inside the project’s .kehikot. Nothing is read or written through it.')
  const levels = [base, ...rest.split(sep).filter(Boolean).map((_, at, all) => join(base, ...all.slice(0, at + 1)))]
  try {
    for (const level of levels) {
      let there = look(level)
      if (!there && !make) return yes(null)
      if (!there) {
        mkdirSync(level)
        there = look(level)
      }
      if (!there?.isDirectory() || !within(root, realpathSync(level))) {
        return no('This project’s .kehikot/prototypes is not a folder inside the project (it may be a link). Nothing is read or written through it.')
      }
    }
  } catch (error) {
    return no(diskSaid(error))
  }
  return yes(null)
}

/** The one call that puts bytes on disk, so a test can fill the disk. */
export const DISK = {
  write(fd: number, bytes: Uint8Array, at: number): number {
    return writeSync(fd, bytes, at, bytes.length - at)
  },
}

/** Write a file whole: beside its place, flushed, renamed into it. A failure leaves what was there. */
export function put(dir: string, name: string, bytes: Uint8Array | string): void {
  const data = typeof bytes === 'string' ? Buffer.from(bytes) : bytes
  const temporary = join(dir, `.${randomId('t')}.tmp`)
  const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644)
  let open = true
  try {
    for (let at = 0; at < data.length; ) at += DISK.write(fd, data, at)
    fsyncSync(fd)
    closeSync(fd)
    open = false
    renameSync(temporary, join(dir, name))
  } catch (error) {
    if (open) closeSync(fd)
    try {
      unlinkSync(temporary)
    } catch {
      /* Already gone, or the folder is: nothing is left that anything reads. */
    }
    throw error
  }
}

/** A file's bytes, at most `max`, from an ordinary file that is not a link. Null for anything else. */
export function take(path: string, max: number): Buffer | null {
  let fd: number
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch {
    return null
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > max) return null
    return drain(fd, max)
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}

/** What an open file holds, or null once it turns out to be more than `max`: it may grow while it is read. */
export function drain(fd: number, max: number): Buffer | null {
  const chunks: Buffer[] = []
  let size = 0
  for (;;) {
    const chunk = Buffer.allocUnsafe(65_536)
    const got = readSync(fd, chunk, 0, chunk.length, null)
    if (got === 0) return Buffer.concat(chunks, size)
    size += got
    if (size > max) return null
    chunks.push(chunk.subarray(0, got))
  }
}

const LOCK = '.lock'
/** Long past any write here: the one who held it crashed. */
const LOCK_STALE_MS = 10_000
const LOCK_WAIT_MS = 1_500
const pause = new Int32Array(new SharedArrayBuffer(4))

/** Run one change alone. A throw inside becomes the sentence it means. */
export function locked<T>(dir: string, change: () => Result<T>): Result<T> {
  const lock = join(dir, LOCK)
  const until = Date.now() + LOCK_WAIT_MS
  try {
    for (;;) {
      try {
        mkdirSync(lock)
        break
      } catch (error) {
        if ((error as { code?: unknown }).code !== 'EEXIST') throw error
        const held = look(lock)
        if (held && Date.now() - held.mtimeMs > LOCK_STALE_MS) {
          /* Moved aside first: of two that see it stale, one rename wins and the other looks again. */
          const aside = join(dir, `.${randomId('t')}.tmp`)
          try {
            renameSync(lock, aside)
            rmSync(aside, { recursive: true, force: true })
          } catch {
            /* The other one took it. */
          }
          continue
        }
        if (Date.now() > until) return no(BUSY)
        Atomics.wait(pause, 0, 0, 20)
      }
    }
  } catch (error) {
    return no(diskSaid(error))
  }
  try {
    return change()
  } catch (error) {
    return no(diskSaid(error))
  } finally {
    try {
      rmdirSync(lock)
    } catch {
      /* Taken over as stale, or the folder is gone. */
    }
  }
}

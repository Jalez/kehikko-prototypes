import { closeSync, constants, fstatSync, openSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { drain, look, no, yes, type Result } from './disk.ts'
import { PAGE_MAX, sizeSaid } from './limits.ts'

/**
 * The page an agent names, read once: a file INSIDE the project, or the text itself. What asks is any program
 * that found this door, so a path outside the project is refused whatever is there, and in one sentence whether
 * or not anything is there: a door that read any path for any caller would read private files for strangers.
 */
export const NOT_HERE =
  'There is no file there inside this project. Give a path inside the project, or send the page itself as `html` (that is the way for a scratch folder or another checkout).'
export const HIDDEN = 'Files in hidden folders (.git, .kehikot and any name starting with a dot) are not taken. Send the page itself as `html`.'
export const NOT_A_PAGE = 'That is not one HTML page: only a single .html or .htm file is taken. Put a picture or another file inside one.'
export const A_LINK = 'That file is a link, or is linked from somewhere else too. Give the file itself, or send the page as `html`.'
export const TOO_LARGE = `A page is at most ${sizeSaid(PAGE_MAX)}. Make it smaller: smaller pictures, or fewer.`

export interface Page {
  bytes: Buffer
  /** Where it came from, relative to the project; null for text. */
  from: string | null
}

const inside = (root: string, path: string): boolean => path.startsWith(root.endsWith(sep) ? root : root + sep)

/** `between` runs after the checks and before the file is opened. Tests only: it is where a race would be. */
export function readPage(project: string, asked: unknown, between: () => void = () => {}): Result<Page> {
  if (typeof asked !== 'string' || !asked.trim() || asked.length > 4096 || asked.includes('\0')) return no(NOT_HERE)
  let root: string
  let real: string
  try {
    root = realpathSync(project)
    const spelled = isAbsolute(asked) ? resolve(asked) : resolve(root, asked)
    /* A relative path that climbs out is refused before the disk is asked anything about it. */
    if (!isAbsolute(asked) && !inside(root, spelled)) return no(NOT_HERE)
    /* Links on the way are resolved, and what counts is where they end; the file itself may not be one. */
    real = join(realpathSync(dirname(spelled)), basename(spelled))
  } catch {
    return no(NOT_HERE)
  }
  if (!inside(root, real)) return no(NOT_HERE)
  const from = relative(root, real)
  if (from.split(sep).some((part) => part.startsWith('.'))) return no(HIDDEN)
  const before = look(real)
  if (!before) return no(NOT_HERE)
  if (before.isSymbolicLink()) return no(A_LINK)
  if (!before.isFile() || !/\.html?$/i.test(real)) return no(NOT_A_PAGE)

  between()
  let fd: number
  try {
    /* NONBLOCK: a pipe put there in the meantime is answered, not waited for. */
    fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch {
    return no(NOT_HERE)
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) return no(NOT_A_PAGE)
    if (stat.nlink !== 1) return no(A_LINK)
    if (stat.size > PAGE_MAX) return no(TOO_LARGE)
    /* What was opened is what was checked: the same file, still at that real path inside the project. */
    if (stat.dev !== before.dev || stat.ino !== before.ino || realpathSync(real) !== real) return no(NOT_HERE)
    const bytes = drain(fd, PAGE_MAX)
    if (!bytes) return no(TOO_LARGE)
    const wrong = pageRefusal(bytes)
    return wrong ? no(wrong) : yes({ bytes, from })
  } catch {
    return no(NOT_HERE)
  } finally {
    closeSync(fd)
  }
}

/** Why these bytes are not a page that can be kept, or null. Nothing in them is run or read for meaning. */
export function pageRefusal(bytes: Uint8Array): string | null {
  if (bytes.length > PAGE_MAX) return TOO_LARGE
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return 'That page is not UTF-8 text. Save it as UTF-8.'
  }
  if (text.includes('\0')) return 'That page holds a byte no text has. Give the page as text.'
  if (!text.trimStart().startsWith('<')) return 'That does not read as an HTML page: it should start with a tag (<!doctype html>).'
  return null
}

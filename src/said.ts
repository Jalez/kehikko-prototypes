import type { GitView, PrototypeView, RemovedView, VersionView } from '../shapes.ts'

/** Every sentence the page works out from what is kept. Pure. */

/** Who handed a version in: the caller's own word in quotes, or "an agent", and the kehikko it came from. */
export function whoSaid(version: VersionView): string {
  const who = version.agent ? `“${version.agent}”` : 'an agent'
  if (version.kehikko) return `${who}, from the kehikko “${version.kehikko}”`
  return version.placed ? who : `${who}, with no place in Kehikot`
}

export const spaceSaid = (space: PrototypeView['space']): string => (space ? space.map((step) => step.name).join(' › ') : 'The project')

const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false }

/** `14:05` today, `3 Oct 14:05` this year, `3 Oct 2025` before. */
export function whenSaid(at: string, now = new Date()): string {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return 'at an unknown time'
  const time = date.toLocaleTimeString('en-GB', TIME)
  if (date.toDateString() === now.toDateString()) return time
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
  return date.getFullYear() === now.getFullYear() ? `${day} ${time}` : day
}

/** Why a version has no copy, or null. */
export function copySaid(version: VersionView): string | null {
  if (version.copy === 'missing') return 'The copy is not on this computer.'
  if (version.copy === 'changed') return 'The copy was changed on disk since it was handed in.'
  return null
}

export const removedSaid = (one: RemovedView): string => (one.kind === 'prototype' ? one.title : `${one.title}: ${one.versions} older ${one.versions === 1 ? 'version' : 'versions'}`)

/** What is true about git now, and whether the switch can be turned. */
export function gitSaid(git: GitView): { on: boolean; can: boolean; says: string } {
  if (git.wanted === 'own') return { on: git.really === 'in', can: false, says: 'The .gitignore in .kehikot/prototypes was changed by hand, so it decides. Change it there.' }
  if (git.wanted === 'out') {
    if (git.really === 'none') return { on: false, can: false, says: 'This project is not in git. The copies stay on this computer.' }
    return { on: false, can: true, says: 'Off: titles, notes and copies stay on this computer. Anything committed earlier stays in git.' }
  }
  if (git.really === 'out') return { on: true, can: true, says: 'On, but this project’s own ignore rules keep Kehikot’s data out of git, so these stay out too. Share the data in Projects first.' }
  if (git.really === 'none') return { on: true, can: true, says: 'On, but this project is not in git now.' }
  return { on: true, can: true, says: 'On: titles, notes, who handed them in, and copies go in the project’s git when you commit them. Nothing is committed for you.' }
}

/** Why the button for showing one does nothing yet. */
export const WINDOW_SAYS = 'Not yet: nothing of a prototype runs inside Kehikot, and Kehikot cannot open a window of its own for one so far.'

/**
 * Every bound this module holds an agent to, in one place, with nothing imported: the page, the door's tool
 * texts and the store all say the same numbers.
 */
const MB = 1_000_000

/** One page, as a file. */
export const PAGE_MAX = 5 * MB
/** One page, as text in a tool call. */
export const INLINE_MAX = 1.5 * MB
/** What a whole request may be: `INLINE_MAX` as JSON, where a quote or a line break is two characters. */
export const BODY_MAX = 4 * MB
/** Versions of one prototype. A version is never dropped to make room: only a person removes one. */
export const VERSIONS_MAX = 30
/** Prototypes in one project, and everything they weigh together. */
export const PROTOTYPES_MAX = 300
export const PROJECT_MAX = 250 * MB
/** Hand-ins in `RATE_MS`: of one conversation (or of every caller with no place, together), and of the whole project. */
export const RATE_MS = 10 * 60_000
export const RATE_CALLER = 20
export const RATE_PROJECT = 60
/** Words. Refused when longer, never cut. */
export const TITLE_MAX = 120
export const NOTE_MAX = 400
export const AGENT_MAX = 60
/** One record on disk. Anything larger was not written here. */
export const RECORD_MAX = 2 * MB
/** How long what a person removed can be put back, and how many removals are kept at most. */
export const TRASH_MS = 7 * 24 * 60 * 60_000
export const TRASH_MAX = 50
/** What one answer of the door holds. */
export const LIST_MAX = 50
export const TEXT_SLICE = 50_000

/** A size as a person reads it: `900 bytes`, `12 KB`, `1.4 MB`. */
export function sizeSaid(bytes: number): string {
  if (bytes < 1000) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`
  if (bytes < MB) return `${Math.round(bytes / 1000)} KB`
  const mb = bytes / MB
  return `${mb < 10 ? mb.toFixed(1).replace(/\.0$/, '') : Math.round(mb)} MB`
}

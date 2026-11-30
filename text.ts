/**
 * Words that came from somebody else (an agent, a record another program wrote, a shared project), made one
 * line of plain text before they are kept, drawn or said. Control, direction, zero-width, tag and private-use
 * characters go, so a title cannot turn a line around, hide words in it or start a new one.
 */
/* Cc control, Cf format (bidi, zero-width, tags, soft hyphen), Co private use, Cs lone surrogates, Zl and Zp line breaks. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]+/gu
/* Letters take a few marks each; a pile of them climbs over the lines above and below. */
const PILED = /(\p{M}{3})\p{M}+/gu

export function oneLine(text: unknown): string {
  if (typeof text !== 'string') return ''
  return text.replace(UNSAFE, ' ').replace(PILED, '$1').replace(/\s+/gu, ' ').trim()
}

/** The same, cut to fit: for words already on disk, which nobody is there to be asked again about. */
export function cut(text: unknown, max: number): string {
  const line = oneLine(text)
  const letters = [...line]
  return letters.length <= max ? line : `${letters.slice(0, max - 1).join('')}…`
}

export const lengthOf = (text: string): number => [...text].length

/** Words in an answer to an agent: quoted, one line, so they read as data. */
export const quoted = (text: string): string => JSON.stringify(oneLine(text))

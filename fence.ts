import type { Before } from 'kehikot-module-protocol/serve'

/**
 * Asked before every other door, on Vite and on the built page alike: nothing kept under a `.kehikot` folder is
 * a file of this server. The dev server serves files under its root, and a person may keep this module's own
 * checkout as a project, so a copy could otherwise be one address away from being run as a page on this origin.
 */
export const notAFile: Before = (_request, { url }) => {
  let path = url.pathname + url.search
  /* Decoded until it stops changing, so no spelling of the name gets by. */
  for (let turn = 0; turn < 5; turn++) {
    let next: string
    try {
      next = decodeURIComponent(path)
    } catch {
      break
    }
    if (next === path) break
    path = next
  }
  if (!/\.kehikot/i.test(path) || url.pathname.startsWith('/api/') || url.pathname === '/mcp') return undefined
  return new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

/** In the page's head: this page frames nothing, embeds nothing, and posts no form. */
export const PAGE_HEAD = '<meta http-equiv="content-security-policy" content="frame-src \'none\'; child-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">'

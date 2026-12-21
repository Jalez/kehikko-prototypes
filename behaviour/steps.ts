import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { ASK, TICKET, answer } from '../doors.ts'
import type { ShelfView } from '../shapes.ts'
import { at, hostOf, idIn, placeOf, scratch, tokenIn, tool } from '../test/shelf.ts'

export class World {
  before = ASK.options
  here = scratch()
  project = this.here.project()
  receipt = ''
  revision!: Awaited<ReturnType<typeof tool>>

  async versions() {
    const query = new URLSearchParams({ projectPath: this.project })
    const reply = await answer('GET', '/api/prototypes', query, null, TICKET)
    expect(reply?.status).toBe(200)
    const { prototypes } = (reply!.body as { shelf: ShelfView }).shelf
    expect(prototypes).toHaveLength(1)
    expect(prototypes[0]!.id).toBe(idIn(this.receipt))
    return prototypes[0]!.versions
  }

  async end() {
    ASK.options = this.before
    this.here.end()
  }
}

export const steps = defineSteps<World>(define => {
  define('a conversation handed in a login page', async w => {
    hostOf(() => [w.project], () => ['a', 'b'].map(name => placeOf(w.project, name)))
    const result = await tool('add_prototype', { title: 'Login', html: '<p>Sign in</p>', note: 'Original' }, at('a'))
    expect(result.refused).toBe(false)
    w.receipt = result.text
  })
  define('another conversation submits a revision {word} the token', async (w, mode) => {
    expect(['with', 'without']).toContain(String(mode))
    w.revision = await tool('add_version', {
      id: idIn(w.receipt), html: '<p>Welcome back</p>', note: 'Revised',
      ...(mode === 'with' ? { token: tokenIn(w.receipt) } : {}),
    }, at('b'))
  })
  define('I see the revised version above the original', async w => {
    expect(w.revision.refused).toBe(false)
    expect(await w.versions()).toMatchObject([{ n: 2, note: 'Revised' }, { n: 1, note: 'Original' }])
  })
  define('the revision is refused and I see only the original', async w => {
    expect(w.revision.refused).toBe(true)
    expect(await w.versions()).toMatchObject([{ n: 1, note: 'Original' }])
  })
})

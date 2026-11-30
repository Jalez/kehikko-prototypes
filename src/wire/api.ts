import { answered, ask, subscribe } from 'kehikot-module-protocol/client'

import type { Act, Ask, ShelfView } from '../../shapes.ts'

/**
 * This module's own `/api`, as the page calls it. `ask` carries the ticket, on reads too, and turns every failure
 * into one sentence.
 */
export interface Api {
  read(projectPath: string): Promise<ShelfView>
  act(projectPath: string, act: Ask): Promise<{ did: Act; shelf: ShelfView }>
  /** Hear that something changed in the project: an agent handed one in, another window removed one. */
  watch(projectPath: string, heard: () => void): () => void
}

export const api: Api = {
  async read(projectPath) {
    return answered(await ask<{ shelf: ShelfView }>('./api/prototypes', { query: { projectPath }, ticket: true })).shelf
  },
  async act(projectPath, act) {
    return answered(await ask<{ did: Act; shelf: ShelfView }>('./api/prototypes', { body: { projectPath, ...act } }))
  },
  watch(projectPath, heard) {
    return subscribe('./api/events', heard, { query: { projectPath }, probe: true })
  },
}

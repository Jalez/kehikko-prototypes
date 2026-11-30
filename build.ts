#!/usr/bin/env bun
import { buildModule } from 'kehikot-module-protocol/build'

import { PAGE_HEAD } from './fence.ts'

/**
 * The page, compiled ahead of time for `serve.ts`, and stamped with the commit (`dist/.kehikot-built`). Stamped
 * only after a build that succeeded from a checkout with no changes to tracked files; `run.sh` keeps Vite otherwise.
 */
const built = await buildModule({ dir: import.meta.dirname, page: { title: 'Prototypes', head: PAGE_HEAD } })
if (!built.stamped) process.exitCode = 2

#!/usr/bin/env bun
import { run } from 'kehikot-module-protocol/run'

import { BUILD, MANIFEST, TICKET, answer, stream } from './doors.ts'
import { notAFile } from './fence.ts'
import { BODY_MAX } from './limits.ts'
import { ID, PREFERRED_PORT } from './manifest.ts'

/**
 * This module over its BUILT page (`bun run build`), on the same doors and the same port as Vite's. `run`
 * refuses a `Host` that is not this machine (a name somebody pointed here), serves only the files of `dist/`,
 * and answers a build that is not this checkout's with a 503.
 */
await run({
  id: ID,
  prefer: PREFERRED_PORT,
  dir: import.meta.dirname,
  manifest: MANIFEST,
  answer,
  stream,
  build: BUILD,
  ticket: TICKET,
  before: notAFile,
  maxBodyBytes: BODY_MAX,
})

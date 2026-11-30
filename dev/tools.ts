#!/usr/bin/env bun
/** The door's tools as they are listed: `bun dev/tools.ts > notes/tools.json`, the snapshot `check:notes` compares releases by. */
import { tools } from '../doors.ts'

export const snapshot = (): string =>
  `${JSON.stringify(tools().map(({ name, description, inputSchema }) => ({ name, description, inputSchema })).sort((a, b) => a.name.localeCompare(b.name)), null, 2)}\n`

if (import.meta.main) process.stdout.write(snapshot())

import { spacePathSchema, spaceRefSchema } from 'kehikot-module-protocol'
import { z } from 'zod'

import { PAGE_MAX } from './limits.ts'

/**
 * What is kept about one prototype: `<project>/.kehikot/prototypes/<id>/record.json`. One folder each and no
 * index, so a broken record costs one entry and two people's records never conflict. Fields this version does
 * not know are kept (`passthrough`) and written back.
 */

/** `p-` and ten random letters and digits: never made from a title or a path. */
export const ID_SHAPE = /^p-[a-z0-9]{10}$/
export const TRASH_SHAPE = /^t-[a-z0-9]{10}$/
/**
 * A copy is named by its own bytes. `.html.txt`, not `.html`: nothing on the computer (a server that serves
 * the folder, a double press in Finder) runs it as a page by accident.
 */
export const COPY_SHAPE = /^[0-9a-f]{32}\.html\.txt$/

/** More than an agent may add (`VERSIONS_MAX`), because a person may put removed ones back. */
export const VERSIONS_KEPT = 200

const words = z.string().max(4000)

export const versionSchema = z
  .object({
    n: z.number().int().min(1).max(1_000_000),
    file: z.string().regex(COPY_SHAPE),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: z.number().int().min(0).max(PAGE_MAX),
    title: words.default(''),
    note: words.default(''),
    at: z.string().datetime(),
    by: z
      .object({
        /** What the caller called itself. Its own word: drawn in quotes, never believed. */
        agent: words.nullable().default(null),
        /** The conversation the host says the call came from. Not the caller's word. */
        conversation: z.string().max(128).nullable().default(null),
        kehikko: words.nullable().default(null),
      })
      .passthrough(),
    /** The file it was copied from, inside the project. */
    from: words.nullable().default(null),
  })
  .passthrough()
  .refine((version) => version.file.startsWith(version.sha256.slice(0, 32)), { message: 'a copy is named by its bytes' })
export type Version = z.infer<typeof versionSchema>

export const recordSchema = z
  .object({
    version: z.literal(1),
    id: z.string().regex(ID_SHAPE),
    title: words,
    /** A person named it: an agent's later title is kept on its version and not shown instead. */
    renamed: z.boolean().default(false),
    /** The space it was handed in from, root first with names. Null is the project. */
    space: spacePathSchema.nullable().default(null),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    /** Who may add a version: the conversation that handed it in, and whoever holds the token this is the sha256 of. */
    conversation: z.string().max(128).nullable().default(null),
    token: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable()
      .default(null),
    versions: z.array(versionSchema).min(1).max(VERSIONS_KEPT),
  })
  .passthrough()
  .refine((record) => record.versions.every((one, at) => at === 0 || one.n > record.versions[at - 1]!.n), { message: 'versions count up' })
export type Record_ = z.infer<typeof recordSchema>

/** The name of a prototype's record in its folder. */
export const RECORD_FILE = 'record.json'

/** A record out of its bytes, if it is one and is the one its folder is named for; null for anything else. */
export function recordOf(bytes: Buffer | null, id: string): Record_ | null {
  if (!bytes) return null
  try {
    const parsed = recordSchema.safeParse(JSON.parse(bytes.toString('utf8')))
    return parsed.success && parsed.data.id === id ? parsed.data : null
  } catch {
    return null
  }
}

/** What was removed, beside the bytes: enough to put it back. */
export const trashSchema = z
  .object({
    version: z.literal(1),
    kind: z.enum(['prototype', 'versions']),
    id: z.string().regex(ID_SHAPE),
    title: words,
    at: z.string().datetime(),
    versions: z.array(versionSchema).max(VERSIONS_KEPT).default([]),
    /**
     * The ids of the space whose folder it was removed from, `[]` for Root (and the flat folder). Absent in what was
     * removed before this was written: the removed record's own `space` says.
     */
    space: spaceRefSchema.optional(),
  })
  .passthrough()
export type Trash = z.infer<typeof trashSchema>

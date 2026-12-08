import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { flatten, moduleDir, nodeOf, rooted, spaceIdsOf, spaceOfHeld, type SpaceHold, type SpaceLike, type SpaceNode, type SpaceStep } from 'kehikot-module-protocol'
import { copyIntoTree, ensureModuleDir, movedIntoTree, projectOnTree, rootModuleSpace, type TreeCopy } from 'kehikot-module-protocol/serve'

import { Refused, diskSaid, folderIn, isFolder, locked, look, no, projectRoot, put, take, yes, type Result } from './disk.ts'
import { RECORD_MAX } from './limits.ts'
import { ID } from './manifest.ts'
import { ID_SHAPE, RECORD_FILE, recordOf } from './record.ts'

/**
 * Where a project's prototypes are, at every depth the same way.
 *
 * Before the host moves a project's `.kehikot` to the tree of spaces, and in a project an older host keeps, it is
 * the one flat folder `<project>/.kehikot/prototypes/`, and a record's own `space` says where it was handed in.
 * Once the project is on the tree (`projectOnTree`), each space keeps its prototypes in its own
 * `<space>/modules/prototypes/` (Root's is `.kehikot/modules/prototypes/`), the folder saying which space holds
 * them, so a moved space takes its prototypes along. Root's folder also keeps what belongs to the whole project:
 * the lock, what was removed (`.trash/`) and the `.gitignore` every space's folder copies.
 *
 * The spaces come from the host's tree (`spaces.tree`) through the protocol's one walk (`rooted`, `flatten`):
 * never a walk of the folders, never a branch for Root or for any depth. The flat folder moves in once, on the
 * first read on the tree (`moveIntoTree`), and is kept as it was for the person to remove.
 */

/** The project's tree of spaces as the host answers `spaces.tree`: its `holds` say which space holds an epic and part now. */
export interface TreeAt {
  tree: readonly SpaceNode[]
  holds: readonly SpaceHold[]
}

/** A project, and the host's tree when it has one: what every call of the store is given. A bare path is a project with no tree. */
export type Where = string | null | undefined | { path: string | null | undefined; at: TreeAt | null }

/** One folder prototypes are kept in. `space` is the space whose folder it is; `undefined` in the flat folder, where each record says. */
export interface Place {
  dir: string
  space: SpaceStep[] | null | undefined
  /** The space's ids: `[]` for Root and the flat folder. */
  ids: string[]
}

export interface Shelf {
  /** The project's real path. */
  root: string
  /** Root's folder (the flat one before the tree): the lock, `.trash/` and the `.gitignore`. It may not be there yet. */
  dir: string
  /** Every folder prototypes are kept in, in the tree's order, Root's first. */
  places: Place[]
  /** The tree, once the project is on it; null for the flat folder. */
  tree: TreeAt | null
}

export const NO_TREE =
  'This project keeps its data in its tree of spaces, and no Kehikot host said what that tree is, so nothing was read or written. Open the project in Kehikot.'
export const SPACE_GONE = 'That space is not in the tree of spaces any more, so nothing was kept. Read where you are again and hand it in there.'

const pathOf = (where: Where): string | null | undefined => (where !== null && typeof where === 'object' ? where.path : where)
const treeOf = (where: Where): TreeAt | null => (where !== null && typeof where === 'object' ? where.at : null)

/** A space as the store says it: its steps, or null for the project itself (Root). */
const spaceSaid = (path: SpaceStep[]): SpaceStep[] | null => (path.length ? path : null)

/** The project's shelf: on the tree, the flat folder moved in first. `make` makes Root's folder. */
export function open(where: Where, make = false): Result<Shelf> {
  const root = projectRoot(pathOf(where))
  if (!root.ok) return root
  const at = treeOf(where)
  if (projectOnTree(root.value)) {
    if (!at) return no(NO_TREE)
    const moved = moveIntoTree(root.value, at)
    if (!moved.ok) return moved
  }
  /* Root's folder: the flat one before the tree, `modules/prototypes/` of Root's space once on it. */
  const home = rootModuleSpace(root.value, ID)
  if (home === null) return no('That project’s folder is not on this computer.')
  if ('refused' in home) return no(home.refused)
  const made = folderIn(root.value, home.dir, make)
  if (!made.ok) return made
  if (home.space === undefined) return yes({ root: root.value, dir: home.dir, places: [{ dir: home.dir, space: undefined, ids: [] }], tree: null })
  /* `at` is there: on the tree it was asked for above. */
  const places = flatten(rooted(at!.tree)).map(({ node }) => ({ dir: moduleDir(root.value, ID, node.ids)!, space: spaceSaid(node.path), ids: node.ids }))
  return yes({ root: root.value, dir: home.dir, places, tree: at })
}

/**
 * The folder a page handed in from `space` is kept in, made when it is not there yet, with Root's `.gitignore`
 * beside it. In the flat folder, the flat folder. On the tree, that space's own folder: only this module's folder is
 * made, never the space's, so a space that moved or was removed is refused in words.
 */
export function placeFor(shelf: Shelf, space: SpaceLike | null): string {
  if (!shelf.tree) return shelf.dir
  const ids = spaceIdsOf(space)
  if (!nodeOf(shelf.tree.tree, ids)) throw new Refused(SPACE_GONE)
  let dir: string
  try {
    dir = ensureModuleDir(shelf.root, ID, ids)!
  } catch {
    throw new Refused(SPACE_GONE)
  }
  ignoreLikeRoot(shelf.dir, dir)
  return dir
}

/** The `.gitignore` every folder of this module has: Root's, copied where there is none. */
export const IGNORE_FILE = '.gitignore'
export const OUT = `# Kehikot Prototypes: kept on this computer. The switch in Prototypes changes this file.\n*\n`

/** Before anything is kept: Root's folder ignores itself, and a space's folder takes Root's file. A file that is there is left alone. */
export function ignoreLikeRoot(rootDir: string, dir: string): void {
  if (!look(join(rootDir, IGNORE_FILE))) put(rootDir, IGNORE_FILE, OUT)
  if (dir === rootDir || look(join(dir, IGNORE_FILE))) return
  const text = take(join(rootDir, IGNORE_FILE), 64_000)
  put(dir, IGNORE_FILE, text ?? OUT)
}

/**
 * Where something filed under `ids` belongs now: that space while the tree has it; else the space that holds its
 * epic and part now (`spaceOfHeld`, how older data names a space); else Root. The same rule for every record,
 * whatever its depth.
 */
export function spaceNow(at: TreeAt, ids: readonly string[]): string[] {
  if (nodeOf(at.tree, [...ids])) return [...ids]
  const held = ids.length ? spaceOfHeld(at.holds, ids[0]!, ids[1] ?? null) : null
  return held && nodeOf(at.tree, held) ? held : []
}

/** What moves with the flat folder besides the prototypes: Root's own files. The lock and half-written files stay. */
const ROOT_FILES = ['.trash', IGNORE_FILE]

/**
 * The flat folder moved into the tree, once: each prototype's folder into the space its record names now
 * (`spaceNow`), one that cannot be read into Root; what was removed and the `.gitignore` into Root, and the
 * `.gitignore` into every space that takes a prototype. Through the protocol's one move (staged, read back,
 * switched by `moved.json` last), under the flat folder's lock; the flat folder is kept as it was.
 */
export function moveIntoTree(root: string, at: TreeAt): Result<null> {
  if (movedIntoTree(root, ID)) return yes(null)
  const flat = moduleDir(root, ID)!
  const move = (): Result<null> => {
    if (movedIntoTree(root, ID)) return yes(null)
    const pieces: TreeCopy[] = []
    const spaces = new Map<string, string[]>()
    for (const name of namesIn(flat)) {
      if (!ID_SHAPE.test(name) || !isFolder(join(flat, name))) continue
      const record = recordOf(take(join(flat, name, RECORD_FILE), RECORD_MAX), name)
      const ids = record?.space ? spaceNow(at, record.space.map((step) => step.id)) : []
      spaces.set(ids.join('/'), ids)
      pieces.push({ from: name, to: { space: ids, path: name } })
    }
    for (const name of ROOT_FILES) pieces.push({ from: name, to: { space: [], path: name } })
    for (const ids of spaces.values()) if (ids.length) pieces.push({ from: IGNORE_FILE, to: { space: ids, path: IGNORE_FILE } })
    const done = copyIntoTree(root, ID, pieces)
    return done.outcome === 'refused' ? no(done.why) : yes(null)
  }
  if (!isFolder(flat)) return move()
  return locked(flat, move)
}

const namesIn = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort()
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return []
    throw new Refused(diskSaid(error))
  }
}

import { execFile } from 'node:child_process'
import { join, relative } from 'node:path'

import { isFolder, look, put, shelf, take, yes, no, locked, type Result } from './disk.ts'

/**
 * Whether what is kept here goes in the project's git. Out by default: the folder ignores itself, so a project
 * that shares its Kehikot data does not take these along. A person turns that round for the whole project with
 * one switch, which writes this one file and runs no `git add`. The project's own ignore file is never touched.
 */
export const IGNORE_FILE = '.gitignore'
export const OUT = `# Kehikot Prototypes: kept on this computer. The switch in Prototypes changes this file.\n*\n`
export const IN = `# Kehikot Prototypes: kept in this project's git. Only what was removed and half-written files stay out.\n# The switch in Prototypes changes this file.\n/.trash/\n/.lock/\n.*.tmp\n`

/** `out`, `in`, or `own`: somebody wrote the file themselves, and it is left as it is. */
export type Wanted = 'out' | 'in' | 'own'
export interface GitState {
  wanted: Wanted
  /** What git itself says: ignored, not ignored, no repository here, or no answer. */
  really: 'out' | 'in' | 'none' | 'unknown'
}

export function wantedIn(dir: string): Wanted {
  const file = join(dir, IGNORE_FILE)
  /* Not there yet is out: it is written before anything is kept. */
  if (!look(file)) return 'out'
  const text = take(file, 64_000)?.toString('utf8')
  return text === OUT ? 'out' : text === IN ? 'in' : 'own'
}

/** Before anything is kept: the folder ignores itself. A file that is there already is left alone. */
export function ignoreItself(dir: string): void {
  if (!look(join(dir, IGNORE_FILE))) put(dir, IGNORE_FILE, OUT)
}

export async function gitState(projectPath: string): Promise<Result<GitState>> {
  const at = shelf(projectPath)
  if (!at.ok) return at
  const wanted = wantedIn(at.value.dir)
  return yes({ wanted, really: await ignored(at.value.root, at.value.dir) })
}

/** Turn it round, if it still is as the person saw it. */
export function setGit(projectPath: string, want: 'in' | 'out', from: Wanted): Result<null> {
  const at = shelf(projectPath, true)
  if (!at.ok) return at
  const { dir } = at.value
  return locked(dir, () => {
    const now = wantedIn(dir)
    if (now === 'own') return no('The .gitignore in .kehikot/prototypes was changed by hand, so it is left as it is. Change it there.')
    if (now !== from) return no('Another window changed this meanwhile. It is shown as it is now.')
    put(dir, IGNORE_FILE, want === 'in' ? IN : OUT)
    return yes(null)
  })
}

/** Git's own answer about a record in the folder. Reads ignore rules only: no index, no hooks, no watcher. */
function ignored(root: string, dir: string): Promise<GitState['really']> {
  if (!isFolder(root)) return Promise.resolve('unknown')
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  const record = relative(root, join(dir, 'p-0000000000', 'record.json'))
  return new Promise((done) => {
    execFile(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', 'check-ignore', '--no-index', '-q', '--', record],
      { cwd: root, env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }, timeout: 3000 },
      (error, _out, said) => {
        if (!error) return done('out')
        if (error.code === 1) return done('in')
        done(/not a git repository/i.test(String(said)) ? 'none' : 'unknown')
      },
    )
  })
}

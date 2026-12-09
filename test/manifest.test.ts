import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { CAPABILITY_NAMES, MODULE_ID, helpOf, manifestSchema, moduleFolder } from 'kehikot-module-protocol'

import { snapshot } from '../dev/tools.ts'
import { ID, MANIFEST, PREFERRED_PORT, VERSION } from '../manifest.ts'
import pkg from '../package.json'

const ROOT = join(import.meta.dirname, '..')

describe('the manifest', () => {
  test('is one a host accepts', () => {
    expect(manifestSchema.safeParse(MANIFEST).success).toBe(true)
    expect(MANIFEST.agentSays).toBeDefined()
    expect(MANIFEST.absentSays).toBeDefined()
    expect(helpOf(MANIFEST)).not.toBeNull()
  })

  test('reads its version from package.json', () => {
    expect(VERSION).toBe(pkg.version)
  })

  test('names the module by an id that keeps its data in a folder of its own', () => {
    expect(MODULE_ID.test(ID)).toBe(true)
    expect(moduleFolder(ID)).toBe('prototypes')
  })

  test('uses only capabilities the protocol has, and points at doors it answers', () => {
    for (const one of MANIFEST.declares.uses) expect(CAPABILITY_NAMES).toContain(one as (typeof CAPABILITY_NAMES)[number])
    expect([MANIFEST.entry, MANIFEST.health, MANIFEST.mcp?.url]).toEqual(['/app', '/healthz', '/mcp'])
  })

  test('prefers a port on the ten-apart grid', () => {
    expect(PREFERRED_PORT % 10).toBe(0)
  })

  test('the snapshot of the door’s tools is the door’s', () => {
    expect(readFileSync(join(ROOT, 'notes', 'tools.json'), 'utf8')).toBe(snapshot())
  })
})

/** The protocol's own checks, run as CI and a host run them. */
describe('the module conformance kit', () => {
  for (const check of ['check-door', 'check-parts', 'check-addresses', 'check-serving', 'check-notes', 'check-door-config', 'check-agent', 'check-rows']) {
    test(check, () => {
      const run = Bun.spawnSync([process.execPath, join(ROOT, 'node_modules/kehikot-module-protocol/bin', `${check}.ts`), ROOT], { cwd: ROOT })
      const said = run.stdout.toString() + run.stderr.toString()
      expect({ code: run.exitCode, said }).toMatchObject({ code: 0 })
    })
  }
})

describe('what nothing here does', () => {
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (['node_modules', '.git', 'dist', 'docs', 'test', 'dev'].includes(name)) return []
      return statSync(path).isDirectory() ? sources(path) : /\.(tsx?|css)$/.test(name) ? [path] : []
    })
  const code = (path: string): string =>
    readFileSync(path, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
  const said = [join(ROOT, 'README.md'), join(ROOT, 'notes', `${VERSION}.md`)]

  test('the page frames, embeds, links to or runs nothing it was given', () => {
    const never = /<iframe|<object|<embed|<webview|srcdoc|dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|createObjectURL|window\.open|openAddress|\bhref=/i
    const found = sources(join(ROOT, 'src')).filter((path) => never.test(code(path))).map((path) => relative(ROOT, path))
    expect(found).toEqual([])
  })

  test('nothing says a kept page has no network', () => {
    for (const path of [...sources(ROOT), ...said]) expect([relative(ROOT, path), /no network/i.test(readFileSync(path, 'utf8'))]).toEqual([relative(ROOT, path), false])
  })

  test('nothing of the template is left', () => {
    const left = /kehik(?:ot|ko)[.-]example\b|\bExample\b|list_notes/
    for (const path of [...sources(ROOT), ...said, join(ROOT, 'CLAUDE.md'), join(ROOT, 'package.json'), join(ROOT, 'bun.lock')]) {
      expect([relative(ROOT, path), left.test(readFileSync(path, 'utf8'))]).toEqual([relative(ROOT, path), false])
    }
  })
})

describe('releasing', () => {
  test('a merge to main is released when its version is new and its notes are there', () => {
    const on = /^on:\n([\s\S]*?)^permissions:/m.exec(readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8'))![1]!
    expect(on).toContain('branches: [main]')
    expect(on).toContain('tags:')
    expect(on).toContain('workflow_dispatch')
  })
})

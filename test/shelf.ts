import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DoorPlace } from 'kehikot-module-protocol'

import { ASK, answer } from '../doors.ts'
import type { HandIn } from '../store.ts'

/** A scratch folder, gone at the end. */
export function scratch() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-prototypes-')))
  let n = 0
  return {
    home,
    project(name = `project-${(n += 1)}`): string {
      const dir = join(home, name)
      mkdirSync(dir, { recursive: true })
      return dir
    },
    /* A folder a test made unwritable is made writable first, so nothing is left behind. */
    end(): void {
      execFileSync('chmod', ['-R', 'u+rwx', home])
      rmSync(home, { recursive: true, force: true })
    },
  }
}

export const PAGE = '<!doctype html><title>Login</title><h1>Login</h1>'
export const page = (text = PAGE) => Buffer.from(text)

export const given = (over: Partial<HandIn> = {}): HandIn => ({
  title: 'Login mock',
  bytes: page(),
  from: null,
  by: { agent: 'Ada', conversation: 'conv-1', kehikko: 'Main' },
  space: [{ id: 'auth', name: 'Auth' }, { id: 'login', name: 'Login' }],
  ...over,
})

export const tokenOf = (name: string): string => `place-${name}-`.padEnd(32, 'x')

export function placeOf(project: string, name: string, over: Partial<DoorPlace> = {}): DoorPlace {
  return {
    token: tokenOf(name),
    conversation: `conv-${name}`,
    projectId: 'prj-0123456789ab',
    project,
    epic: 'auth',
    parts: ['login'],
    kehikko: { key: 'kehikko-1', name: 'Main' },
    space: [{ id: 'auth', name: 'Auth' }, { id: 'login', name: 'Login' }],
    ...over,
  }
}

/** A host that holds these projects and knows these places. The door asks it, never a real one. */
export function hostOf(projects: () => readonly string[], places: () => readonly DoorPlace[] = () => []): void {
  ASK.options = {
    env: { KEHIKOT_ORIGINS: 'http://127.0.0.1:1' },
    keepMs: 0,
    fetch: (async (input: string | URL | Request) => {
      const url = new URL(String(input))
      if (url.pathname === '/host/is-project') {
        const path = url.searchParams.get('path')
        return Response.json(projects().includes(path ?? '') ? { ok: true, project: true, path } : { ok: true, project: false })
      }
      const token = url.searchParams.get('kehikot-place')
      return Response.json({ ok: true, place: places().find((one) => one.token === token) ?? null })
    }) as typeof fetch,
  }
}

export const at = (name?: string): URLSearchParams => new URLSearchParams(name ? { 'kehikot-place': tokenOf(name) } : {})

/** Call a tool as an agent's client does. */
export async function tool(name: string, args: Record<string, unknown>, query = at()): Promise<{ text: string; parts: string[]; refused: boolean }> {
  const reply = await answer('POST', '/mcp', query, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, null)
  const result = (reply!.body as { result: { content: { text: string }[]; isError?: boolean } }).result
  return { text: result.content.map((one) => one.text).join('\n'), parts: result.content.map((one) => one.text), refused: result.isError === true }
}

export const idIn = (text: string): string => /p-[a-z0-9]{10}/.exec(text)![0]
export const tokenIn = (text: string): string => /token: (\S+)/.exec(text)![1]!

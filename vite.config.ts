import { resolve } from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { beforeDoors, doors, serves } from 'kehikot-module-protocol/serve'
import { defineConfig } from 'vite'

import { BUILD, MANIFEST, TICKET, answer, stream } from './doors.ts'
import { PAGE_HEAD, notAFile } from './fence.ts'
import { BODY_MAX } from './limits.ts'
import { ID, PREFERRED_PORT } from './manifest.ts'

/**
 * - `serves()` first: it claims the port from PREFERRED_PORT (or $PORT from a host) and keeps the registration
 *   true. So no `server.port` here.
 * - `beforeDoors(notAFile)`, then `doors()`: the manifest, the page at `/app` with the write ticket printed into
 *   it, and `/healthz`, `/mcp` and `/api/*` through `answer` in doors.ts. A module is ONE ORIGIN.
 * - `host: '127.0.0.1'` and `cors: false`: nothing off this machine reaches it, and no other origin reads the
 *   ticket. `fs.deny` keeps every `.kehikot` folder from being served as files, besides `notAFile`.
 */
export default defineConfig({
  base: './',
  plugins: [
    serves({ id: ID, prefer: PREFERRED_PORT }),
    beforeDoors(notAFile),
    doors({ manifest: MANIFEST, answer, stream, build: BUILD, page: { title: 'Prototypes', ticket: TICKET, head: PAGE_HEAD }, maxBodyBytes: BODY_MAX }),
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src') } },
  server: { host: '127.0.0.1', cors: false, fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.kehikot/**'] } },
})

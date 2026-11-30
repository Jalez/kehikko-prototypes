/** One of several processes adding versions at once (test/store.test.ts). */
import { revise } from '../store.ts'

const [project, id, token, name] = process.argv.slice(2) as [string, string, string, string]
for (let n = 0; n < 4; n += 1) {
  const done = revise(project, id, token, { title: '', bytes: Buffer.from(`<p>${name}${n}`), from: null, by: { agent: name, conversation: `conv-${name}`, kehikko: null } })
  if (!done.ok) {
    console.error(done.error)
    process.exit(1)
  }
}

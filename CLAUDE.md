# Prototypes — notes for agents

A Kehikot module: a program with its own server, page and MCP door that a
Kehikot host frames in a container. The whole guide is
[Building a module](https://github.com/Jalez/kehikko-protocol/blob/main/docs/building-a-module.md);
what follows is how THIS repository is built, and the rules a change here keeps.

## Where things are

| | |
|---|---|
| `manifest.ts` | Who the module is. The version is package.json's. |
| `doors.ts` | Every door but the page: `/healthz`, `/mcp`, `/api/*`. Pure `answer()`; tests call it directly. |
| `store.ts` | What an agent may do (add, revise, read) and what a person may (rename, remove, put back). |
| `disk.ts` | The project's folder, the lock, and how a file gets into it whole. |
| `shelves.ts` | Which folders a project's prototypes are in: the flat one, or each space's on the tree, and the move between. The only place a module folder's path is built. |
| `files.ts` | Reading the one file an agent names: inside the project, no link followed. |
| `git.ts` | The folder's own `.gitignore`, and what git says about it. |
| `record.ts`, `limits.ts`, `text.ts`, `shapes.ts` | The record's schema, every bound, words made safe, what the page is told. |
| `fence.ts` | Nothing under a `.kehikot` folder is a file of this server; the page frames nothing. |
| `src/` | The page. `Screen` renders from a plain `Host`, so tests need no host. |

## The rules

- **No prototype is shown in the app.** Nothing of a copy is framed, embedded,
  rendered or linked, with scripts off or on, before a press or after one
  (`docs/step-0-measurements.md`). Showing one is a window of its own, the host's.
- **No route answers a copy.** Its bytes leave only as JSON text in
  `read_prototype`. The page is never given them. Never `text/html`.
- **Never "no network".** The words for what a shown page can do are in
  `docs/step-0-measurements.md`.
- **Agents never delete.** No tool removes, renames, moves or makes room. At a
  limit an agent is refused in words; only the person makes room.
- **Every agent program, the same way.** The MCP door alone: no hook, no file
  format and no tool schema that only one program reads.
- **What is on disk is not believed.** A record another program wrote is parsed,
  bounded and cleaned; one that cannot be read is kept as it is and counted.
- **Words are text.** One line, no control or direction characters, quoted in an
  answer to an agent, drawn as text in the page.
- **A person's act says what they saw** (`from`, `newest`), so a second window's
  older view changes nothing.
- **Storage.** Only this module's folders under `<project>/.kehikot/`, built with the
  protocol's helpers. `test/storage-boundary.test.ts` and Kehikot's `check:storage`
  both fail on anything else.
- **The tree of spaces** (`shelves.ts`). Once the host has moved a project to the
  tree (`projectOnTree`), each space keeps its prototypes in its own
  `<space>/modules/prototypes/` (Root's: `.kehikot/modules/prototypes/`, which also
  keeps the lock, `.trash/` and the `.gitignore` every folder copies). The spaces
  are the host's `spaces.tree` walked by the protocol's subtree core (`rooted`,
  `flatten`), never the folders; a prototype is found by its id along that walk.
  A space shows its own and its whole subtree's, nested like the tree, at every
  depth; Root shows all. No branch for Root or any depth. The flat
  `.kehikot/prototypes/` moves in once (`moveIntoTree`, `copyIntoTree`), switched by
  `moved.json`, the old folder kept.

## Working on it

```
bun test && bun run typecheck   # before every commit
bun run check:door && bun run check:parts && bun run check:addresses
bun dev/tools.ts > notes/tools.json   # when a tool changed
```

Starting `./run.sh` or `bun run dev` from a checkout registers that checkout with
Kehikot on this computer when nothing else is registered under the id; `bun run
stub` never does.

## Releasing

Kehikot installs and updates this module from its GitHub releases, not from `main`.
A merge to `main` releases nothing until the owner asks for the first release:
`.github/workflows/release.yml` runs on a `v*` tag or by hand (Actions › release ›
Run workflow on `main`), which tags `package.json`'s version when it is newer than
the latest tag and `notes/<version>.md` is there, then checks, builds and publishes
"Prototypes <version>". The release that the owner asks for puts `branches: [main]`
back, and from then on merging a version bump with its notes is the release.

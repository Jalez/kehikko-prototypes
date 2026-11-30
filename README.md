# Prototypes — a Kehikot module

The pages your agents make for you to look at (mock-ups, demos, reports), kept in
the project with every version, and listed for the space you are in.

- **Any agent can hand one in.** An agent on the kehikko hands in one HTML page
  with `add_prototype`, from a file inside the project or as text. It is filed in
  the space its conversation belongs to.
- **Every version stays.** A changed page is a new version of the same prototype.
  No version is dropped to make room for another.
- **Agents add and read; you decide.** Only you rename and remove, in the page, and
  each can be undone. What you remove can be put back for seven days.
- **Nothing of a prototype runs inside Kehikot.** You see its title, note, size, who
  handed it in and when. Showing one in a window of its own comes later
  ([why](docs/step-0-measurements.md)).
- **Out of git unless you say so.** One switch for the project.

## Limits

5 MB a page (1.5 MB as text), 30 versions of one prototype, 300 prototypes and
250 MB a project, 20 pages in 10 minutes for one conversation and 60 for the
project. Past one, the agent is told so in words.

## Data

- `<project>/.kehikot/prototypes/p-…/record.json` — one prototype: its title, its
  space, and its versions with who handed each in and when.
- `<project>/.kehikot/prototypes/p-…/<sha256>.html.txt` — the copies, each named by
  its own bytes, and named so that nothing runs one as a page by accident.
- `<project>/.kehikot/prototypes/.trash/` — what you removed, for seven days.
- `<project>/.kehikot/prototypes/.gitignore` — the folder ignores itself until you
  turn the switch. The project's own ignore rules are never changed.

## Development

```
bun test
bun run typecheck
bun run build          # the page serve.ts serves
bun run stub           # look at it, framed, without Kehikot
```

How it is built and released, and the rules a change keeps: [CLAUDE.md](CLAUDE.md).

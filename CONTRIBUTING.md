# Contributing

Thank you for helping. A few things about how this repository works.

**This repository is a mirror.** The player is developed in Rupamotion's private monorepo, and a script copies it here
on every change (`sync: <commit>`). A pull request cannot be merged here: the maintainers carry its change into the
monorepo, the mirror brings it back, and the pull request is closed with a reference to the commit. Your authorship is
kept in the commit message of the carried change.

Issues are welcome here, with the browser and version, the markup and the data or file that shows the problem.

## Before you open a pull request

```sh
pnpm install   # Node 22 or later
pnpm test           # the unit tests and the Chromium tests, with the 100 % coverage gate
pnpm test:parity    # Chromium, Firefox and WebKit (run `pnpm exec playwright install` once)
pnpm build          # dist/, with the type declarations
pnpm size           # the size limits of every entry
pnpm bench          # for a change to /file or to mounting: the install time of large files (docs: https://player.rupamotion.com/guides/large-animations/)
```

- The tests are the specification: a change to the behaviour comes with a test, and the coverage stays at 100 % of lines
  and branches.
- Every function the platform calls (an event listener, a timer, an observer, a promise continuation, a lifecycle
  callback) goes through `guard`: the player never throws into the page. `src/fence.test.ts` fails otherwise.
- The size limits (`.size-limit.json`) are not raised to make a change fit.
- `src/snippet.ts` is generated: after a change to the core, run `pnpm build:snippet`.
- The player sends no telemetry and makes no request but the ones a page asks for.

## Security

Please report a vulnerability privately (GitHub's "Report a vulnerability" on the Security tab), not in an issue.

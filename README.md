# @rupamotion/player

**Your CSS animation, now with a remote control.**

A 3.6 KB player for the animations [Rupamotion](https://rupamotion.com) exports. States, hover, click and in-view
triggers, play, pause, seek, speed and events, on plain CSS that already runs without JavaScript.

[![npm](https://img.shields.io/npm/v/@rupamotion/player)](https://www.npmjs.com/package/@rupamotion/player)
[![size](https://img.shields.io/bundlephobia/minzip/@rupamotion/player)](https://bundlephobia.com/package/@rupamotion/player)
[![license](https://img.shields.io/npm/l/@rupamotion/player)](LICENSE)

```sh
npm i @rupamotion/player
```

A `.rupaplay` file and one element, with nothing else to build
([Quick start](https://player.rupamotion.com/start/quick-start/)):

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@rupamotion/player@0.1.0-rc.2/dist/element.js"></script>

<rupa-player src="/hero.rupaplay" cloak></rupa-player>

<script>
	const el = document.querySelector("rupa-player");
	el.addEventListener("rupaready", () => el.player.play());
</script>
```

## Three ways to use it

- [Your own markup](https://player.rupamotion.com/guides/your-markup/): your `h1` and `p` stay in the page, and a
  `.rupaplay` file adds the design and the animation.
- [The full snippet](https://player.rupamotion.com/guides/full-snippet/): the export's markup, CSS and table, with the
  player from npm or the CDN.
- [The file alone](https://player.rupamotion.com/guides/file-alone/): `<rupa-player src="...">` loads and mounts it.

In React, [`<RupaPlayer>`](https://player.rupamotion.com/frameworks/react/) takes the same file.

## Numbers

Gzipped (level 9), checked in CI with `size-limit`. The measured column is the build this README was written from.

| Entry | Limit | Measured at 0.1.0-rc.2 |
| --- | --- | --- |
| Core, the copy inlined in a snippet | ≤ 3.36 KB (3440 B) | 3425 B |
| `@rupamotion/player` (`dist/index.js`, with the full table check) | ≤ 3.7 KB (3728 B) | 3704 B |
| `/file`, beyond the core | ≤ 4.6 KB (4720 B) | 4720 B |
| `/element`, beyond the core and `/file` | ≤ 1 KB (1024 B) | 1023 B |
| `/react`, beyond the core and `/file` | ≤ 1 KB (1232 B) | 1218 B |

How long the page is blocked, once, while a large file installs:

<!-- bench-table -->
Measured in Chromium on GitHub's runner at every release: the table of each version, with the browser, the runner, the commit and the date, is in the README on [its npm page](https://www.npmjs.com/package/@rupamotion/player).
<!-- /bench-table -->

## Links

- [Docs](https://player.rupamotion.com)
- [API](https://player.rupamotion.com/reference/api/)
- [Changelog](https://player.rupamotion.com/reference/changelog/)
- [Security](SECURITY.md)
- [Contributing](CONTRIBUTING.md)

[MIT](LICENSE) (c) 2026 Rupamotion

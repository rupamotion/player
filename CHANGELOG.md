# Changelog

All notable changes to `@rupamotion/player` are written here. The project follows [semantic versioning](https://semver.org/).
`PlayerData.v` and `RupaFile.version` change only with a change of format; the player reads every older version.

## 0.1.0

The first release.

- `@rupamotion/player`: `mount(root, data?)` and `root.rupa`, the player of a Rupamotion export (states, triggers,
  run back, loop, pose, play, pause, seek, speed, events).
- `@rupamotion/player/file`: `loadFile` and `mountFile` for `.rupaplay` files (sanitised markup and CSS, `integrity`,
  size limits).
- `@rupamotion/player/element`: the `<rupa-player>` element, and every snippet root of the page mounted.
- `@rupamotion/player/react`: `RupaPlayer` and `useRupaPlayer` (`"use client"`).

## 0.1.0-rc.2

The second release candidate of 0.1.0, under the `next` tag: the same code as 0.1.0-rc.1, the first version this
repository's release workflow publishes (with provenance).

## 0.1.0-rc.1

The release candidate of 0.1.0, published under the `next` tag, with the features listed under 0.1.0.

/**
 * `@rupamotion/player/react`: `<RupaPlayer>` (a `.rupaplay` file mounted into a `div`) and `useRupaPlayer(ref, data)`
 * (the player on markup written in JSX). React >= 18 is an optional peer dependency.
 *
 * @module @rupamotion/player/react
 */

// The build starts with `"use client"` and imports the core and `/file` from `./index.js` and `./file.js`.

export { RupaPlayer, usePlayerState, useRupaPlayer } from "./react/player";
export type { PlayerSource, PlayerView, RupaPlayerProps } from "./react/player";

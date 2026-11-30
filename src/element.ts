/**
 * `@rupamotion/player/element`: imported, it defines `<rupa-player src markup integrity cloak>` (if no other copy of
 * the player did) and mounts every snippet root of the page that has a table, now and after `DOMContentLoaded`. In
 * Node or on a server it does nothing.
 *
 * @module @rupamotion/player/element
 */

// The export's CDN line loads its build (`dist/element.js`), which imports the core and `/file` from `./index.js` and
// `./file.js`, next to it.

import { start } from "./element/define";

export type { RupaPlayerElement } from "./element/define";

start();

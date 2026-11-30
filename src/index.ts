/**
 * `@rupamotion/player`: the core, `mount` and its types. The other entries (`/file`, `/element`, `/react`) are their
 * own modules, each importing this one, and are never re-exported from here: a page that needs the core loads the core
 * alone.
 *
 * @module @rupamotion/player
 */

export { mount } from "./core/mount";
export type { MountOptions, Player, PlayerEvent, PlayerEventType } from "./core/mount";
export type { PlayerData, PlayerDataInput, PlayerLoop, PlayerPose, PlayerState, PlayerTrigger } from "./data";

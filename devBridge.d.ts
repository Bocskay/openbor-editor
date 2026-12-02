/**
 * Dev-only stand-in for the Rust commands, so the UI can be opened in a plain
 * browser at http://localhost:1420 (for quick UI testing without the Tauri
 * window). Only active under `vite dev`; never part of a build.
 */
import type { Plugin } from "vite";
export declare function devBridge(): Plugin;

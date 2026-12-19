# Changelog

## 0.2.0 – 2026-12-19

- Find a topic in the mind map: matches highlight, other topics dim, and folded branches open so the match is visible. Enter / Shift+Enter or n / N steps through hits.
- Show 1, 2 or 3 levels of the map, plus keyboard shortcuts for zoom, fit, find, fold and moving the selection. Commands are in the palette so you can bind your own hotkeys.
- A folded branch now shows how many topics sit under it, not only its direct children.
- Without Pro, XMind / OPML / FreeMind export and import show a local preview (topic counts, notes, tasks and a short file snippet) and write nothing. Saving those files still needs Pro. SVG and PNG export stay free.

## 0.1.1 – 2026-12-17

- Directory review fixes; no feature changes.
- Opening the mind map uses `revealLeaf` only on Obsidian 1.7.2 or later, and `setActiveLeaf` on 1.5.7–1.7.1.
- SVG nodes and the PNG export canvas are created with Obsidian's `createSvg` / `createEl` helpers.
- The device code for the license activation label is kept in Obsidian's local storage, or in this plugin's `data.json` on Obsidian before 1.8.7; the plugin no longer touches `window.localStorage`.
- Removed `!important` from the view style.

## 0.1.0 – 2026-12-17

- First release: mind map view of the current note that follows edits and jumps to the line on click; fold branches; pan, zoom and fit; SVG and PNG export; `mapwise` code block.
- Code blocks, math blocks, comments, tables and frontmatter no longer turn into topics; tags can be hidden; tasks show as ☐ / ☑.
- Pro: import XMind, OPML and FreeMind/Freeplane maps as notes; export notes to those formats.

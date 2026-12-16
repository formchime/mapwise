# Changelog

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

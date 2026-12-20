# Mapwise

See any Obsidian note as a mind map built from its headings and lists. The map sits beside the note, follows what you type, and jumps to the line when you click a topic. Export it as an SVG or PNG image, draw maps inside notes with a `mapwise` code block, and, with the optional Pro upgrade, move maps in and out of XMind, OPML and FreeMind/Freeplane. Everything runs on your device: no account and no upload.

**Optional payments.** The mind map view, the `mapwise` code block and SVG/PNG export are free, with no time limit. An optional one-time Pro upgrade adds import of XMind (.xmind), OPML and FreeMind/Freeplane (.mm) files as notes, and export of any note to those three formats. See [Pro](#pro) below.

## Install

In Obsidian, open **Settings → Community plugins → Browse**, search for **Mapwise**, then choose **Install** and **Enable**.

To install by hand, download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/formchime/mapwise/releases/latest), put them in `.obsidian/plugins/mapwise/` inside your vault, then enable Mapwise under **Settings → Community plugins**.

## How to use it

**See a note as a map**

1. Open a note and run **Mapwise: Open mind map of the current note** from the command palette, or click the ribbon icon. You can also right-click a note and choose **Open as mind map**.
2. The map opens beside the note. A single `# Heading 1` becomes the centre; otherwise the note name does. Headings become branches, list items become topics under them, and checkboxes show as ☐ / ☑.
3. Keep writing: the map updates as you type. Click a topic to jump to that line. Click the small circle on a topic to fold or unfold its branch; a folded circle shows how many topics sit under it. Drag to pan, use the mouse wheel or **−** / **+** to zoom, **Fit** to see the whole map.
4. Type in **Find topic** to highlight matches (Enter / Shift+Enter, or **n** / **N**, to step through them). **1** / **2** / **3** show that many levels; **Collapse** and **Expand** still fold or open the whole map. With the map focused: arrows move the selection, Space folds, Enter opens the line, **/** finds, **0** fits.

**Export an image**

Press **SVG** or **PNG** in the map toolbar, or run **Mapwise: Export the current note as an SVG mind map** (or PNG). The image is saved next to the note as `<note> mind map.svg` / `.png`, with every branch unfolded. Choose light or dark export colours in settings. An existing file is never overwritten; a taken name gets a number.

**Draw a map inside a note**

```
```mapwise
# This week
## Wins
- Shipped the pricing page
## Next
- [ ] Draft launch email
```
```

The block shows as a mind map in Reading view and Live Preview.

## What is handled

| In the note | In the map | Free | Pro |
| --- | --- | :-: | :-: |
| Headings `#`–`######` and nested lists (`-`, `*`, `+`, `1.`) | Branches and topics, nested by level and indentation | ✓ | ✓ |
| Code blocks, `$$` math blocks, `%%` comments, tables, embeds, frontmatter | Left out, so they never break the map | ✓ | ✓ |
| `#tags` | Hidden by default (setting) | ✓ | ✓ |
| `- [ ]` / `- [x]` tasks | ☐ / ☑, done tasks dimmed | ✓ | ✓ |
| Links, bold, highlights, inline code | Plain readable text | ✓ | ✓ |
| Paragraphs and quotes | Optional topics (setting) | ✓ | ✓ |
| The whole map | SVG or PNG file next to the note | ✓ | ✓ |
| A `mapwise` code block | A map drawn in the note | ✓ | ✓ |
| An XMind (2020 and later, and XMind 8), OPML, or FreeMind/Freeplane file | A new note with a nested list, topic notes and tasks kept; each XMind sheet becomes its own note | | ✓ |
| The current note | An .xmind, .opml or .mm file next to it, ready for XMind, MindNode, iThoughts, Freeplane or an outliner | | ✓ |

Not supported: editing the map by dragging topics (edit the note instead), images inside topics, XMind floating topics, relationships, boundaries and styles.

## Pro

Mapwise Pro is a one-time purchase of US$12 (plus tax where it applies), with no subscription. Details and the buy button are on the [Mapwise page](https://formchime.com/mapwise/#pro). It adds the Pro rows in the table above. The free features will stay free.

When you use an XMind, OPML or FreeMind command without Pro, Mapwise shows a local preview of the topics, notes and file snippet, writes nothing, and offers the settings page where Pro is explained.

Pro will not be sold in Japan. After you buy, Polar emails you a license key; paste it into the plugin's settings and press **Activate**. One key works on up to 5 devices.

## Network use

- The map view, the code block, image export, and XMind/OPML/FreeMind import and export never use the network. Files are read and written on your device and never uploaded. A file picked from your device is read once and is not copied into your vault.
- Pro license (only after you enter a key and press **Activate**): the key, the FormChime Polar organization ID, an activation ID and a device label such as `Obsidian – macOS – a1b2` are sent to Polar (`api.polar.sh`) to activate and validate the key, then at most once a day. **Remove** sends the key and activation ID to Polar to free the device slot. A key is accepted only if Polar reports the Mapwise Pro license benefit (`benefit_id` check), so keys for other FormChime products do not unlock Pro. Pro keeps working offline for 7 days after the last successful check.
- Opening the settings tab without an active key calls `https://formchime.com/api/region` to decide whether to show Buy Pro (it is not sold in Japan). The server sees only your IP address and stores nothing.
- No telemetry, analytics or ads. Note contents, map contents, file names and vault names are never sent anywhere.

## Accounts

No account is needed to use the plugin. Buying Pro happens on Polar's checkout page (Polar is the merchant of record), which asks for an email address for the receipt and license key.

## More from Smallbench Labs

The settings tab has a **More from Smallbench Labs** section with plain links to our other plugins (Sheetwise, Importwise, Docxwise, Binderwise, Passagewise and Streakwise). It is static text inside the plugin's own settings: nothing is loaded from the internet and nothing is tracked.

## Privacy

- License key: kept in Obsidian's Keychain (Obsidian 1.11.4 or later), otherwise in this plugin's `data.json`.
- Settings: kept in this plugin's `data.json` in your vault's `.obsidian` folder.
- Exported images and maps, and imported notes, are ordinary files in your vault.

## Known limits

- Tested with automated tests and in Obsidian 1.15 on Linux desktop (light and dark themes). Not yet checked on a phone, on macOS or on Windows, or with files saved by the XMind, MindNode or Freeplane apps themselves (the import reads their published file formats; our test files were generated to those formats).
- Up to 20,000 topics per imported map.

## Support

Email support@formchime.com.

## Development

```sh
npm install
npm run build   # type check + bundle main.js
npm run lint
npm test        # outline parsing, layout, SVG, search, fold depth, keyboard navigation, Pro previews, XMind/OPML/FreeMind round trips, license rules, plugin smoke test
```

## License

MIT. Copyright (c) 2026 Smallbench Labs. See [LICENSE](LICENSE).

XMind is a trademark of XMind Ltd. Mapwise is not affiliated with or endorsed by XMind, MindNode, iThoughts, FreeMind or Freeplane.

## Other FormChime plugins

Step by step, with screenshots: [How to turn an Obsidian note into a mind map](https://formchime.com/obsidian-mind-map/).

Other plugins from FormChime, each with a free version:

- [Importwise](https://formchime.com/importwise/): imports Word `.docx` files (including Google Docs downloads) as clean Markdown notes. [Guide](https://formchime.com/import-word-to-obsidian/)
- [Docxwise](https://formchime.com/docxwise/): exports an Obsidian note, a folder or linked notes to a clean `.docx` file. [Guide](https://formchime.com/obsidian-to-word/)
- [Passagewise](https://formchime.com/passagewise/): imports Kindle, Kobo, KOReader and Moon+ Reader highlights into one note per book. [Guide](https://formchime.com/kobo-highlights-to-obsidian/)
- [Streakwise](https://formchime.com/streakwise/): turns the habits in your daily notes into a heatmap and streak tracker. [Guide](https://formchime.com/obsidian-writing-streak/)
- [Binderwise](https://formchime.com/binderwise/): imports a Scrivener 3 or 2 zip backup as folders and notes in binder order. [Guide](https://formchime.com/scrivener-to-obsidian/)
- [Sheetwise](https://formchime.com/sheetwise/): imports an Excel or CSV file as a Markdown table and exports a Markdown table to `.xlsx`. [Guide](https://formchime.com/excel-to-obsidian/)

Using more than one? The [Obsidian Pro bundle](https://formchime.com/obsidian-bundle/) unlocks Streakwise, Docxwise, Passagewise and Importwise Pro for US$39 once instead of US$55.

See how all seven plugins fit together in order (01–07): [FormChime Obsidian Workflow](https://formchime.com/obsidian-workflow/).

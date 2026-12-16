import { unzipSync, strFromU8 } from 'fflate';
import { DOMParser as XDOMParser } from '@xmldom/xmldom';
import { App, TFile, notices } from './obsidian-mock';
import MapwisePlugin, { VIEW_TYPE } from '../src/main';

function fail(m: string): never { console.error('FAIL ' + m); process.exit(1); }
function assert(c: unknown, m: string): asserts c { if (!c) fail(m); }
(globalThis as unknown as { DOMParser: unknown }).DOMParser = class { parseFromString(s: string, t: string) { return new XDOMParser().parseFromString(s, t as 'application/xml'); } };
(globalThis as unknown as { window: unknown }).window = { setTimeout, open: () => {} };
(globalThis as unknown as { activeDocument: unknown }).activeDocument = {};

const NOTE = '# Launch plan\n\n## Build #work\n- [x] Parser\n- [ ] Layout\n\t- SVG export\n\n## Ship\n- Release notes\n' + '\x60\x60\x60\n- not a topic\n\x60\x60\x60\n';

void (async () => {
	const app = new App();
	const plugin = new MapwisePlugin(app as never, { id: 'mapwise' } as never);
	await plugin.onload();
	const ids = plugin.commands.map((c) => c.id).join(',');
	assert(ids === 'open-map,export-svg,export-png,export-xmind,export-opml,export-freemind,import-map,open-pro-settings', 'commands ' + ids);
	assert(plugin.commands.every((c) => !c.id.includes('mapwise')), 'command ids must not contain the plugin id');
	const p = plugin as unknown as { views: string[]; blocks: string[] };
	assert(p.views.join() === VIEW_TYPE && p.blocks.join() === 'mapwise', 'view + code block registered');
	assert(!plugin.isPro(), 'free by default');

	await app.vault.createFolder('Projects');
	const note = await app.vault.create('Projects/Launch.md', NOTE);

	// Free: SVG export next to the note, never overwriting.
	const svg = await plugin.exportImage(note, 'svg');
	assert(svg instanceof TFile && svg.path === 'Projects/Launch mind map.svg', 'svg path ' + svg?.path);
	const s = svg.data as string;
	assert(s.startsWith('<?xml') && s.includes('Launch plan') && s.includes('SVG export') && !s.includes('#work') && !s.includes('not a topic'), 'svg content');
	assert(new XDOMParser().parseFromString(s, 'application/xml').documentElement.localName === 'svg', 'svg parses');
	const svg2 = await plugin.exportImage(note, 'svg');
	assert(svg2?.path === 'Projects/Launch mind map 1.svg' && svg.data === s, 'no overwrite');

	// Pro formats refuse without Pro and write nothing.
	const before = app.vault.files.size;
	assert(await plugin.exportFormat(note, 'xmind') === null && app.vault.files.size === before, 'xmind refused');
	assert(notices[notices.length - 1].includes('Mapwise Pro (US$12 once)'), 'pro notice ' + notices[notices.length - 1]);
	assert((await plugin.importBytes('m.opml', new Uint8Array([60]))).length === 0 && app.vault.files.size === before, 'import refused');

	// Pro (stubbed): export all three formats, then import them back.
	plugin.isPro = () => true;
	plugin.openMap = async () => {};
	const xm = await plugin.exportFormat(note, 'xmind');
	assert(xm?.path === 'Projects/Launch.xmind', 'xmind path');
	const parts = unzipSync(new Uint8Array(xm.data as ArrayBuffer));
	const json = JSON.parse(strFromU8(parts['content.json'])) as Array<{ rootTopic: { title: string } }>;
	assert(json[0].rootTopic.title === 'Launch plan', 'xmind root');
	const op = await plugin.exportFormat(note, 'opml');
	const mm = await plugin.exportFormat(note, 'mm');
	assert(op?.path === 'Projects/Launch.opml' && mm?.path === 'Projects/Launch.mm', 'opml/mm');
	for (const f of [xm, op, mm]) {
		const bytes = typeof f.data === 'string' ? new TextEncoder().encode(f.data) : new Uint8Array(f.data);
		const out = await plugin.importBytes(f.name, bytes);
		assert(out.length === 1 && out[0].path.startsWith('Mind maps/Launch plan'), 'imported ' + f.name + ' -> ' + out.map((o) => o.path).join());
		const md = out[0].data as string;
		assert(md.startsWith('# Launch plan') && md.includes('- Build') && md.includes('\t- SVG export'), 'markdown ' + md);
		if (f !== mm) assert(md.includes('- [x] Parser') && md.includes('- [ ] Layout'), 'tasks kept ' + f.name);
	}
	assert(app.vault.getAbstractFileByPath('Mind maps/Launch plan 2.md'), 'three imports, no overwrite');

	// Damaged file: friendly message, nothing written.
	const n = app.vault.files.size;
	assert((await plugin.importBytes('broken.xmind', new Uint8Array([80, 75, 3, 4, 0]))).length === 0 && app.vault.files.size === n, 'broken refused');
	assert(/Could not import “broken.xmind”/.test(notices[notices.length - 1]), 'broken notice');
	console.log('plugin smoke test passed');
})();

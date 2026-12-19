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
	assert(ids === 'open-map,search-topics,fit-map,zoom-in-map,zoom-out-map,collapse-level-1,collapse-level-2,collapse-level-3,collapse-all,expand-all,export-svg,export-png,export-xmind,export-opml,export-freemind,import-map,open-pro-settings', 'commands ' + ids);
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

	// Pro formats preview without Pro and write nothing.
	const before = app.vault.files.size;
	assert(await plugin.exportFormat(note, 'xmind') === null && app.vault.files.size === before, 'xmind refused');
	assert(notices[notices.length - 1].includes('Mapwise Pro (US$12 once)'), 'pro notice ' + notices[notices.length - 1]);
	assert(notices[notices.length - 1].includes('Preview of Pro export'), 'export preview notice');
	assert((await plugin.importBytes('m.opml', new Uint8Array([60]))).length === 0 && app.vault.files.size === before, 'import refused');
	const { writeOpml } = await import('../src/formats');
	const previewBytes = new TextEncoder().encode(writeOpml(plugin.outline(NOTE, 'Launch')));
	assert((await plugin.importBytes('preview.opml', previewBytes)).length === 0 && app.vault.files.size === before, 'import preview writes nothing');
	assert(notices[notices.length - 1].includes('Preview of “preview.opml”') && notices[notices.length - 1].includes('Nothing was imported'), 'import preview notice ' + notices[notices.length - 1]);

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

	// 0.1.1: Obsidian without app.loadLocalStorage -> device code kept in data.json, stable across reloads.
	const saved = plugin as unknown as { data: Record<string, unknown> | null };
	const dc = (saved.data ?? {}).deviceCode;
	assert(typeof dc === 'string' && /^[0-9a-z]{4}$/.test(dc), 'device code in data.json ' + JSON.stringify(dc));
	assert(plugin.deviceCode === dc, 'plugin uses stored device code');
	const again = new MapwisePlugin(app as never, { id: 'mapwise' } as never);
	(again as unknown as { data: unknown }).data = saved.data; // same data.json
	await again.onload();
	assert(again.deviceCode === dc, 'device code stable after reload');
	const local = new Map<string, unknown>();
	const app2 = new App() as unknown as { loadLocalStorage: (k: string) => unknown; saveLocalStorage: (k: string, v: string) => void; data?: unknown };
	app2.loadLocalStorage = (k) => local.get(k) ?? null; app2.saveLocalStorage = (k, v) => { local.set(k, v); };
	const p2 = new MapwisePlugin(app2 as never, { id: 'mapwise' } as never);
	await p2.onload();
	assert(local.get('mapwise-device-code') === p2.deviceCode, 'device code in app local storage');
	assert(!((app2 as { data?: Record<string, unknown> }).data ?? {}).deviceCode, 'data.json untouched when app local storage exists');

	// License unlock path: a granted key for this benefit unlocks Pro; a key for another benefit does not.
	{
		const { LicenseManager, DEFAULT_LICENSE_CONFIG } = await import('../src/license/licenseManager');
		const { EMPTY_LICENSE } = await import('../src/license/types');
		const ok = { id: 'a1', status: 'granted', organization_id: DEFAULT_LICENSE_CONFIG.organizationId, benefit_id: DEFAULT_LICENSE_CONFIG.benefitId, customer_id: 'c', usage: 1, limit_activations: 5, expires_at: null };
		let state = { ...EMPTY_LICENSE };
		const lm = new LicenseManager({ ...EMPTY_LICENSE }, DEFAULT_LICENSE_CONFIG, async () => ({ status: 200, json: ok }), () => 1e12, async (c) => { state = c; });
		lm.setDeviceLabel(plugin.deviceLabel);
		await lm.activate('KEY-OK', plugin.deviceLabel);
		assert(lm.isPro() && state.status === 'valid', 'granted key unlocks Pro: ' + JSON.stringify(state));
		const lm2 = new LicenseManager({ ...EMPTY_LICENSE }, DEFAULT_LICENSE_CONFIG, async () => ({ status: 200, json: { ...ok, benefit_id: 'dbc1bdc5-7a1f-471d-90b6-e1367dd58e58' } }), () => 1e12, async () => {});
		await lm2.activate('KEY-OTHER', plugin.deviceLabel);
		assert(!lm2.isPro(), 'other product key stays locked');
	}
	console.log('plugin smoke test passed');
})();

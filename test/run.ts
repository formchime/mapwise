import { strToU8, zipSync, unzipSync } from 'fflate';
import { DOMParser } from '@xmldom/xmldom';
import { parseOutline, plainText, toMarkdown, countNodes, MapNode } from '../src/outline';
import { layout, svgTree, svgString, wrap, LIGHT, DEFAULT_LAYOUT } from '../src/layout';
import {
	actionFromKey, ancestorPaths, collapsedForDepth, countNotes, countTasks, cycleIndex, descendantCount,
	expandAncestors, findTopicMatches, navigatePath, nodeAt, previewExport, previewExports, previewImport, previewSnippet,
} from '../src/mapOps';
import { readXmind, writeXmind, readOpml, writeOpml, readFreeMind, writeFreeMind, readMap } from '../src/formats';
import { MapOpenError } from '../src/zip';
import { LicenseManager, DEFAULT_LICENSE_CONFIG } from '../src/license/licenseManager';
import { EMPTY_LICENSE } from '../src/license/types';
import { CHECKOUT_READY, CHECKOUT_URL } from '../src/license/checkout';
import { PRICE_LABEL, TERMS_URL } from '../src/license/consent';
import { makePolarPost, POLAR_VERSION } from '../src/license/polarHttp';
import { appLocalStore, dataJsonDeviceStore, getDeviceCode, DEVICE_CODE_KEY } from '../src/license/deviceLabel';

let passed = 0;
const failures: string[] = [];
const jobs: Promise<void>[] = [];
function test(name: string, fn: () => void | Promise<void>) { jobs.push((async () => { try { await fn(); passed++; } catch (e) { failures.push(name + ': ' + (e instanceof Error ? e.message : String(e))); } })()); }
function assert(c: unknown, m: string): asserts c { if (!c) throw new Error(m); }
function eq<T>(a: T, b: T, m = '') { if (a !== b) throw new Error(m + ' expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)); }
function has(s: string, sub: string, m = '') { if (!s.includes(sub)) throw new Error((m ? m + ': ' : '') + 'missing ' + JSON.stringify(sub) + ' in\n' + s.slice(0, 1200)); }
function lacks(s: string, sub: string, m = '') { if (s.includes(sub)) throw new Error((m ? m + ': ' : '') + 'unexpected ' + JSON.stringify(sub)); }
const xml = { parse: (s: string) => new DOMParser().parseFromString(s, 'application/xml') as unknown as Document };
const shape = (n: MapNode): string => n.text + (n.task ? '[' + n.task + ']' : '') + (n.children.length ? '(' + n.children.map(shape).join(',') + ')' : '');
const O = { hideTags: true, includeParagraphs: false, title: 'Note' };
const F = '\x60\x60\x60';

const NOTE = [
	'---', 'tags: [x]', 'title: ignored', '---',
	'# Trip plan',
	'Intro paragraph.',
	'## Before #todo',
	'- [ ] Book **flights** [[Airlines|airline]]',
	'- [x] Passport',
	'  - Check expiry date',
	'    continuation line',
	F + 'js', '- not a node', '# not a heading', 'const a = 1;', F,
	'## During',
	'1. Day one with $E=mc^2$ math',
	'2. Day two: [museum](https://example.org) ==highlight== \x60code\x60',
	'$$', '- not a node either', '$$',
	'| table | row |', '|---|---|', '| - | x |',
	'%%', '- hidden comment', '%%',
	'### 日本語の見出し',
	'* nested star',
	'\t* tab child',
].join('\n');

test('headings and lists become topics; frontmatter, code, math blocks, tables and comments do not (fixes #76, #32)', () => {
	const t = parseOutline(NOTE, O);
	eq(shape(t), 'Trip plan(Before(Book flights airline[todo],Passport[done](Check expiry date)),During(Day one with $E=mc^2$ math,Day two: museum highlight code,日本語の見出し(nested star(tab child))))');
	eq(t.line, 4, 'single H1 becomes the root');
	eq(t.children[0].line, 6);
});
test('tags hidden by default, kept when asked (#54); checkboxes shown as tasks (#36); inline math kept (#49)', () => {
	eq(plainText('Plan #todo for #work/deep now', true), 'Plan for now');
	eq(plainText('Plan #todo', false), 'Plan #todo');
	eq(plainText('Price is 5 # not a tag', true), 'Price is 5 # not a tag');
	const t = parseOutline('- [ ] a\n- [x] b\n- [/] c', O);
	eq(t.children.map((c) => c.task).join(','), 'todo,done,done');
	eq(plainText('$x^2$ and ![[pic.png]] and ![a](b.png) %%c%% and [[Note#Head]]', true), '$x^2$ and and and Note › Head');
});
test('no H1 or several H1s: the note name is the root; paragraphs optional', () => {
	eq(shape(parseOutline('# A\n# B\n- x', O)), 'Note(A,B(x))');
	eq(shape(parseOutline('Just text\n\n- item', O)), 'Note(item)');
	eq(shape(parseOutline('## H\nA paragraph.\n> quote', { ...O, includeParagraphs: true })), 'Note(H(A paragraph.,quote))');
	eq(countNodes(parseOutline('', O)), 1);
});
test('layout: children to the right, no overlaps, collapse hides children', () => {
	const t = parseOutline(NOTE, O);
	const l = layout(t, DEFAULT_LAYOUT);
	eq(l.boxes.length, countNodes(t));
	for (const b of l.boxes) if (b.parent) assert(b.x >= b.parent.x + b.parent.w, 'child right of parent');
	for (const a of l.boxes) for (const b of l.boxes) if (a !== b && Math.abs(a.x - b.x) < 1) assert(a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01, 'overlap ' + a.node.text + ' / ' + b.node.text);
	const c = layout(t, { ...DEFAULT_LAYOUT, collapsed: new Set(['0/0']) });
	eq(c.boxes.length, countNodes(t) - 3);
	assert(c.boxes.find((b) => b.path === '0/0')!.collapsed, 'marked collapsed');
	assert(wrap('a very long label that needs to wrap over several lines for sure', 120, 14).length > 1, 'wraps');
	assert(wrap('很長的中文標題需要換行顯示才能看清楚內容很長的中文標題', 120, 14).length > 1, 'wraps CJK');
});
test('SVG export is valid XML with every label and escapes text (#16, #82)', () => {
	const t = parseOutline('# R & D\n- <b>bold?</b> "quotes"\n- 中文', O);
	const s = svgString(svgTree(layout(t), LIGHT, 14, false));
	eq(xml.parse(s).documentElement.localName, 'svg');
	has(s, 'R &amp; D'); has(s, '中文'); has(s, '&quot;quotes&quot;'); lacks(s, '<b>');
	const inter = svgString(svgTree(layout(t), LIGHT, 14, true));
	has(inter, 'class="mapwise-node"'); has(inter, 'data-line="1"');
});
test('XMind: write then read keeps titles, notes and tasks; content.json and XMind 8 content.xml', () => {
	const t: MapNode = { text: 'Root', line: -1, children: [{ text: 'A & B', line: -1, note: 'note line', children: [{ text: 'a1', line: -1, children: [], task: 'done' }] }, { text: '中', line: -1, children: [] }] };
	const bytes = writeXmind(t);
	const files = unzipSync(bytes);
	assert(files['content.json'] && files['content.xml'] && files['manifest.json'] && files['metadata.json'], 'parts');
	const back = readXmind(bytes, xml)[0];
	eq(shape(back), 'Root(A & B(a1[done]),中)'); eq(back.children[0].note, 'note line');
	eq(shape(readXmind(zipSync({ 'content.xml': files['content.xml'] }), xml)[0]), 'Root(A & B(a1),中)', 'XMind 8 content.xml');
});
test('XMind: several sheets, detached topics ignored, damaged files get messages', () => {
	const content = [{ title: 'S1', rootTopic: { title: 'One', children: { attached: [{ title: 'x' }], detached: [{ title: 'floating' }] } } }, { title: 'S2', rootTopic: { title: 'Two' } }];
	eq(readXmind(zipSync({ 'content.json': strToU8(JSON.stringify(content)) }), xml).map(shape).join('|'), 'One(x)|Two');
	for (const [b, re] of [[zipSync({ 'content.json': strToU8('{bad') }), /damaged/], [zipSync({ 'x.txt': strToU8('x') }), /not an XMind/], [strToU8('PK no'), /damaged|not an XMind/], [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]), /old XMind/]] as Array<[Uint8Array, RegExp]>) {
		try { readXmind(b, xml); throw new Error('no error'); } catch (e) { assert(e instanceof MapOpenError && re.test(e.message), 'message ' + String(e)); }
	}
});
test('OPML and FreeMind round trips; Freeplane rich text nodes', () => {
	const t: MapNode = { text: 'Root "q"', line: -1, children: [{ text: 'A', line: -1, note: 'n1\nn2', children: [{ text: 'a1', line: -1, children: [], task: 'todo' }] }] };
	const o = readOpml(writeOpml(t), xml);
	eq(shape(o), 'Root "q"(A(a1[todo]))'); eq(o.children[0].note, 'n1\nn2');
	const opml2 = '<opml version="2.0"><head><title>Doc</title></head><body><outline text="x"/><outline title="y"><outline text="z" _note="hi"/></outline></body></opml>';
	eq(shape(readOpml(opml2, xml)), 'Doc(x,y(z))');
	const m = readFreeMind(writeFreeMind(t), xml);
	eq(shape(m), 'Root "q"(A(a1))'); eq(m.children[0].note, 'n1\nn2');
	const fp = '<map version="freeplane 1.9.0"><node TEXT="Center"><node><richcontent TYPE="NODE"><html><body><p>Rich <b>label</b></p></body></html></richcontent></node></node></map>';
	eq(shape(readFreeMind(fp, xml)), 'Center(Rich label)');
	eq(shape(readMap('a.opml', strToU8(opml2), xml)[0]), 'Doc(x,y(z))');
	try { readMap('a.txt', strToU8('x'), xml); throw new Error('no'); } catch (e) { assert(e instanceof MapOpenError, 'ext'); }
});
test('Markdown from a map parses back to the same tree', () => {
	const t: MapNode = { text: 'Root', line: -1, children: [{ text: '# not heading', line: -1, note: 'a note', children: [{ text: 'leaf', line: -1, children: [], task: 'done' }] }, { text: 'B', line: -1, children: [] }] };
	const md = '# Root\n\n' + toMarkdown(t);
	eq(shape(parseOutline(md, O)), 'Root(# not heading(leaf[done]),B)');
	has(md, '\ta note');
});
test('license: Polar ids baked in; checkout open; price US$12; empty benefitId locks Pro', async () => {
	eq(CHECKOUT_READY, true); has(CHECKOUT_URL, 'product=mapwise-pro'); eq(PRICE_LABEL, 'US$12'); has(TERMS_URL, '/mapwise/terms'); eq(DEFAULT_LICENSE_CONFIG.productId, 'f2516d17-924b-4c79-8bb9-98e99357b8be'); eq(DEFAULT_LICENSE_CONFIG.benefitId, 'f52b112a-940e-4eee-9c3a-8035a6120780');
	let calls = 0; let saved = { ...EMPTY_LICENSE };
	const lm = new LicenseManager({ ...EMPTY_LICENSE }, { ...DEFAULT_LICENSE_CONFIG, benefitId: '' }, async () => { calls++; return { status: 200, json: {} }; }, () => 1e12, async (c) => { saved = c; });
	await lm.activate('K', 'd'); eq(lm.isPro(), false); eq(calls, 0); has(saved.message, 'Mapwise Pro is not on sale yet');
});
test('every Polar request carries Polar-Version: 2026-10', async () => {
	eq(POLAR_VERSION, '2026-10');
	const seen: Array<{ url: string; headers: Record<string, string> }> = [];
	const post = makePolarPost(async (req) => { seen.push(req); return { status: 200, json: { id: 'a', status: 'granted', benefit_id: 'b' } }; });
	const lm = new LicenseManager({ ...EMPTY_LICENSE }, { ...DEFAULT_LICENSE_CONFIG, benefitId: '00000000-0000-4000-8000-000000000001' }, post, () => 1e12, async () => {});
	await lm.activate('KEY-1', 'dev'); await lm.clear();
	assert(seen.length >= 2, 'requests ' + seen.length);
	for (const s of seen) { has(s.url, 'api.polar.sh'); eq(s.headers['Polar-Version'], '2026-10'); }
});

test('search finds topics case-insensitively and lists ancestor paths', () => {
	const t = parseOutline(NOTE, O);
	eq(findTopicMatches(t, '').length, 0);
	eq(findTopicMatches(t, '   ').length, 0);
	const hits = findTopicMatches(t, 'DAY');
	eq(hits.length, 2);
	eq(hits[0].text, 'Day one with $E=mc^2$ math');
	eq(hits[1].text, 'Day two: museum highlight code');
	assert(hits[0].path.startsWith('0/'), 'path under root');
	eq(findTopicMatches(t, '日本語').length, 1);
	eq(findTopicMatches(t, 'no-such-topic').length, 0);
	eq(ancestorPaths('0').join(','), '');
	eq(ancestorPaths('0/1/2').join(','), '0,0/1');
	eq(nodeAt(t, '0')!.text, 'Trip plan');
	eq(nodeAt(t, '0/0')!.text, 'Before');
	eq(nodeAt(t, '9/0'), null);
	eq(nodeAt(t, '0/99'), null);
});
test('search expands collapsed ancestors so a buried match becomes visible', () => {
	const t = parseOutline('# Root\n## Hidden branch\n- secret topic\n## Other\n- visible', O);
	const collapsed = collapsedForDepth(t, 1);
	assert(collapsed.has('0/0'), 'level 1 folds the branch');
	const hits = findTopicMatches(t, 'secret');
	eq(hits.length, 1);
	expandAncestors(collapsed, hits.map((h) => h.path));
	assert(!collapsed.has('0/0'), 'ancestor unfolded');
	const laid = layout(t, { ...DEFAULT_LAYOUT, collapsed });
	assert(laid.boxes.some((b) => b.node.text === 'secret topic'), 'match is laid out');
});
test('collapse to depth keeps the root open and folds deeper branches', () => {
	const t = parseOutline(NOTE, O);
	const d1 = collapsedForDepth(t, 1);
	assert(!d1.has('0'), 'root stays open');
	assert(d1.has('0/0') && d1.has('0/1'), 'first-level branches fold');
	const l1 = layout(t, { ...DEFAULT_LAYOUT, collapsed: d1 });
	eq(l1.boxes.length, 1 + t.children.length);
	const d2 = collapsedForDepth(t, 2);
	assert(!d2.has('0/0'), 'level 2 keeps first-level branches open');
	assert([...d2].every((p) => p.split('/').length - 1 >= 2), 'only depth 2+ folded');
	eq(collapsedForDepth(t, 0).size, collapsedForDepth(t, 1).size, 'levels below 1 treated as 1');
	eq(collapsedForDepth(t, 99).size, 0, 'deep enough shows everything');
});
test('keyboard navigation walks parent, child and siblings and unfolds on the way in', () => {
	const t = parseOutline('# Root\n## A\n- a1\n- a2\n## B\n- b1', O);
	const collapsed = new Set(['0/0']);
	eq(navigatePath(t, '0', 'child', collapsed), '0/0');
	eq(navigatePath(t, '0/0', 'child', collapsed), '0/0/0');
	assert(!collapsed.has('0/0'), 'moving to a child unfolds');
	eq(navigatePath(t, '0/0/0', 'next', collapsed), '0/0/1');
	eq(navigatePath(t, '0/0/1', 'next', collapsed), '0/0/1', 'stops at last sibling');
	eq(navigatePath(t, '0/0/0', 'prev', collapsed), '0/0/0', 'stops at first sibling');
	eq(navigatePath(t, '0/0/1', 'parent', collapsed), '0/0');
	eq(navigatePath(t, '0', 'parent', collapsed), '0');
	eq(navigatePath(t, '0/1', 'child', collapsed), '0/1/0');
	eq(cycleIndex(0, 3, 1), 1);
	eq(cycleIndex(2, 3, 1), 0);
	eq(cycleIndex(0, 3, -1), 2);
	eq(cycleIndex(0, 0, 1), -1);
});
test('map shortcuts ignore modifier chords and map the documented keys', () => {
	const k = (key: string, extra: Partial<{ shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) =>
		actionFromKey({ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...extra });
	eq(k('+', {})!.type, 'zoom');
	eq((k('=') as { factor: number }).factor, 1.2);
	eq((k('-') as { factor: number }).factor, 1 / 1.2);
	eq(k('0')!.type, 'fit');
	eq(k('/')!.type, 'search');
	eq((k('2') as { levels: number }).levels, 2);
	eq(k('e')!.type, 'expand');
	eq(k('c')!.type, 'collapse');
	eq((k('ArrowRight') as { dir: string }).dir, 'child');
	eq(k(' ')!.type, 'toggle');
	eq(k('Enter')!.type, 'open');
	eq(k('n')!.type, 'nextMatch');
	eq(k('n', { shiftKey: true })!.type, 'prevMatch');
	eq(k('Escape')!.type, 'clearSearch');
	eq(k('n', { ctrlKey: true }), null);
	eq(k('s', { metaKey: true }), null);
	eq(k('x'), null);
});
test('collapsed badge counts every hidden topic, not only direct children', () => {
	const t = parseOutline('# Root\n## Branch\n- one\n  - nested\n- two', O);
	eq(descendantCount(t), countNodes(t) - 1);
	eq(descendantCount(t.children[0]), 3);
	const laid = layout(t, { ...DEFAULT_LAYOUT, collapsed: new Set(['0/0']) });
	const svg = svgString(svgTree(laid, LIGHT, 14, true));
	has(svg, '>3</text>');
	lacks(svg, '>2</text>');
});
test('search paint marks hits, dims the rest, and leaves export SVG unchanged', () => {
	const t = parseOutline('# Root\n## Alpha\n- Beta match\n## Gamma', O);
	const laid = layout(t, DEFAULT_LAYOUT);
	const hit = laid.boxes.find((b) => b.node.text === 'Beta match')!;
	const painted = svgString(svgTree(laid, LIGHT, 14, true, { matches: new Set([hit.path]), current: hit.path, selected: '0', dimUnmatched: true }));
	has(painted, 'mapwise-hit'); has(painted, 'mapwise-current'); has(painted, 'mapwise-selected'); has(painted, 'mapwise-dim');
	const plain = svgString(svgTree(laid, LIGHT, 14, false));
	lacks(plain, 'mapwise-hit'); lacks(plain, 'mapwise-dim');
});
test('Pro export preview summarises formats and truncates the snippet', () => {
	const t: MapNode = { text: 'Root', line: -1, children: [{ text: 'A', line: -1, note: 'n', task: 'todo', children: [{ text: 'a1', line: -1, children: [] }] }, { text: 'B', line: -1, children: [] }] };
	eq(countNotes(t), 1); eq(countTasks(t), 1);
	const rows = previewExports(t);
	eq(rows.length, 3);
	eq(rows[0].format, 'xmind'); eq(rows[0].topics, 4); eq(rows[0].notes, 1); eq(rows[0].tasks, 1);
	has(rows[0].snippet, 'XMind sheet: Root'); has(rows[0].snippet, 'A');
	has(rows[1].snippet, '<opml'); has(rows[1].hint, 'outliners');
	has(rows[2].snippet, '<map'); has(rows[2].label, 'FreeMind');
	const long = Array.from({ length: 40 }, (_, i) => 'line ' + i).join('\n');
	const snip = previewSnippet(long, 12, 800);
	eq(snip.split('\n').length, 13);
	has(snip, '…');
	lacks(snip, 'line 20');
	eq(previewSnippet('short'), 'short');
	has(previewExport(t, 'opml').snippet, 'text="Root"');
});
test('Pro import preview lists sheets, samples and counts without writing notes', () => {
	const maps: MapNode[] = [
		{ text: 'One', line: -1, note: 'hello', children: [{ text: 'x', line: -1, task: 'done', children: [{ text: 'x1', line: -1, children: [] }] }] },
		{ text: 'Two', line: -1, children: [] },
	];
	const p = previewImport('deck.xmind', maps);
	eq(p.fileName, 'deck.xmind');
	eq(p.maps.length, 2);
	eq(p.totalTopics, countNodes(maps[0]) + countNodes(maps[1]));
	eq(p.maps[0].notes, 1); eq(p.maps[0].tasks, 1);
	eq(p.maps[0].sample.join('|'), 'x|  x1');
	eq(p.maps[1].sample.length, 0);
});

test('device code: app.loadLocalStorage when available; data.json fallback otherwise; never window.localStorage', () => {
	const mem = new Map<string, unknown>();
	const app = { loadLocalStorage: (k: string) => mem.get(k) ?? null, saveLocalStorage: (k: string, v: string) => { mem.set(k, v); } };
	const st = appLocalStore(app);
	assert(st, 'app store');
	const c1 = getDeviceCode(st, () => 0.5);
	eq(mem.get(DEVICE_CODE_KEY), c1); eq(getDeviceCode(st), c1, 'stable');
	eq(appLocalStore({}), null, 'old Obsidian -> null');
	const settings: { deviceCode?: string } = {};
	const fb = dataJsonDeviceStore(settings);
	const c2 = getDeviceCode(fb, () => 0.25);
	eq(settings.deviceCode, c2, 'stored in settings'); eq(fb.needsSave, true, 'needs save');
	const fb2 = dataJsonDeviceStore(settings);
	eq(getDeviceCode(fb2), c2, 'reloaded from data.json'); assert(!fb2.needsSave, 'no rewrite');
	settings.deviceCode = 'BAD!';
	const c3 = getDeviceCode(dataJsonDeviceStore(settings), () => 0.75);
	assert(/^[0-9a-z]{4}$/.test(c3) && settings.deviceCode === c3, 'invalid code replaced');
});

void Promise.all(jobs).then(() => { for (const f of failures) console.error('FAIL ' + f); console.log(passed + ' passed, ' + failures.length + ' failed'); if (failures.length) process.exit(1); });

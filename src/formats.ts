/**
 * Mind-map file formats: XMind (2020+ content.json and XMind 8 content.xml), OPML 2.0 and FreeMind/Freeplane (.mm).
 * Pure: XML goes through an injected parser; zip via fflate. No obsidian import.
 */
import { strToU8, zipSync } from 'fflate';
import { MapNode } from './outline';
import { attr, child, kids, local, XmlParser } from './xml';
import { decodeUtf8, MapOpenError, openZip } from './zip';

export type MapFormat = 'xmind' | 'opml' | 'mm';
export const MAX_TOPICS = 20000;

function guard(count: { n: number }) { if (++count.n > MAX_TOPICS) throw new MapOpenError('This mind map has more than ' + MAX_TOPICS + ' topics.'); }
const clean = (s: unknown) => (typeof s === 'string' ? s : '').replace(/\r\n?/g, '\n').trim();

/* ---------- XMind ---------- */
interface XTopic { title?: unknown; children?: { attached?: XTopic[] }; notes?: { plain?: { content?: unknown } }; markers?: Array<{ markerId?: string }>; }

export function readXmind(bytes: Uint8Array, xml: XmlParser): MapNode[] {
	const files = openZip(bytes, (n) => n === 'content.json' || n === 'content.xml');
	const count = { n: 0 };
	if (files['content.json']) {
		let sheets: unknown;
		try { sheets = JSON.parse(decodeUtf8(files['content.json'])); } catch { throw new MapOpenError('The XMind file is damaged (content.json).'); }
		if (!Array.isArray(sheets)) throw new MapOpenError('The XMind file is damaged (no sheets).');
		const conv = (t: XTopic, depth: number): MapNode => {
			guard(count);
			if (depth > 200) throw new MapOpenError('This mind map is nested too deeply.');
			const n: MapNode = { text: clean(t.title).replace(/\n/g, ' ') || '(untitled)', line: -1, children: [] };
			const note = clean(t.notes?.plain?.content);
			if (note) n.note = note;
			const m = (t.markers ?? []).map((x) => x.markerId ?? '').find((x) => /^task-/.test(x));
			if (m) n.task = m === 'task-done' ? 'done' : 'todo';
			n.children = (t.children?.attached ?? []).map((c) => conv(c, depth + 1));
			return n;
		};
		return sheets.map((s: { title?: unknown; rootTopic?: XTopic }) => {
			const root = conv(s.rootTopic ?? {}, 0);
			return root;
		});
	}
	if (files['content.xml']) {
		const doc = xml.parse(decodeUtf8(files['content.xml'])).documentElement;
		const conv = (t: Element, depth: number): MapNode => {
			guard(count);
			if (depth > 200) throw new MapOpenError('This mind map is nested too deeply.');
			const n: MapNode = { text: clean(child(t, 'title')?.textContent).replace(/\n/g, ' ') || '(untitled)', line: -1, children: [] };
			const note = clean(child(child(t, 'notes'), 'plain')?.textContent);
			if (note) n.note = note;
			const chs = child(t, 'children');
			for (const topics of chs ? kids(chs) : []) {
				if (local(topics) !== 'topics' || (attr(topics, 'type') ?? 'attached') !== 'attached') continue;
				for (const c of kids(topics)) if (local(c) === 'topic') n.children.push(conv(c, depth + 1));
			}
			return n;
		};
		const out: MapNode[] = [];
		for (const s of kids(doc)) { if (local(s) !== 'sheet') continue; const t = child(s, 'topic'); if (t) out.push(conv(t, 0)); }
		if (out.length) return out;
	}
	throw new MapOpenError('This file is not an XMind mind map.');
}

let idSeq = 0;
const xid = () => 'mw' + (++idSeq).toString(36) + Math.random().toString(36).slice(2, 10);

export function writeXmind(root: MapNode): Uint8Array {
	const topic = (n: MapNode): Record<string, unknown> => {
		const t: Record<string, unknown> = { id: xid(), class: 'topic', title: n.text };
		if (n.note) t.notes = { plain: { content: n.note } };
		if (n.task) t.markers = [{ markerId: n.task === 'done' ? 'task-done' : 'task-start' }];
		if (n.children.length) t.children = { attached: n.children.map(topic) };
		return t;
	};
	const content = [{ id: xid(), class: 'sheet', title: root.text, rootTopic: { ...topic(root), structureClass: 'org.xmind.ui.logic.right' } }];
	const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
	const xtopic = (n: MapNode): string => '<topic id="' + xid() + '"><title>' + esc(n.text) + '</title>' + (n.note ? '<notes><plain>' + esc(n.note) + '</plain></notes>' : '')
		+ (n.children.length ? '<children><topics type="attached">' + n.children.map(xtopic).join('') + '</topics></children>' : '') + '</topic>';
	const legacy = '<?xml version="1.0" encoding="UTF-8" standalone="no"?><xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" version="2.0"><sheet id="' + xid() + '">' + xtopic(root) + '<title>' + esc(root.text) + '</title></sheet></xmap-content>';
	return zipSync({
		'content.json': strToU8(JSON.stringify(content)),
		'metadata.json': strToU8(JSON.stringify({ creator: { name: 'Mapwise', version: '0.2.0' } })),
		'manifest.json': strToU8(JSON.stringify({ 'file-entries': { 'content.json': {}, 'metadata.json': {} } })),
		'content.xml': strToU8(legacy),
		'META-INF/manifest.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="no"?><manifest xmlns="urn:xmind:xmap:xmlns:manifest:1.0"><file-entry full-path="content.xml" media-type="text/xml"/><file-entry full-path="META-INF/" media-type=""/><file-entry full-path="META-INF/manifest.xml" media-type="text/xml"/></manifest>'),
	}, { level: 6 });
}

/* ---------- OPML ---------- */
export function readOpml(text: string, xml: XmlParser): MapNode {
	const doc = xml.parse(text).documentElement;
	if (!doc || local(doc) !== 'opml') throw new MapOpenError('This file is not an OPML outline.');
	const body = child(doc, 'body');
	const title = clean(child(child(doc, 'head'), 'title')?.textContent);
	const count = { n: 0 };
	const conv = (o: Element, depth: number): MapNode => {
		guard(count);
		if (depth > 200) throw new MapOpenError('This outline is nested too deeply.');
		const n: MapNode = { text: clean(attr(o, 'text') ?? attr(o, 'title')).replace(/\n/g, ' ') || '(untitled)', line: -1, children: [] };
		const note = clean(attr(o, '_note'));
		if (note) n.note = note;
		const done = attr(o, '_complete') ?? attr(o, 'complete');
		if (done !== null) n.task = /^(true|1)$/i.test(done) ? 'done' : 'todo';
		n.children = kids(o).filter((c) => local(c) === 'outline').map((c) => conv(c, depth + 1));
		return n;
	};
	const tops = body ? kids(body).filter((c) => local(c) === 'outline').map((c) => conv(c, 0)) : [];
	if (tops.length === 1 && (!title || title === tops[0].text)) return tops[0];
	return { text: title || 'Outline', line: -1, children: tops };
}

export function writeOpml(root: MapNode): string {
	const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
	const o = (n: MapNode, ind: string): string => {
		const a = ' text="' + esc(n.text) + '"' + (n.note ? ' _note="' + esc(n.note) + '"' : '') + (n.task ? ' _complete="' + (n.task === 'done') + '"' : '');
		return n.children.length ? ind + '<outline' + a + '>\n' + n.children.map((c) => o(c, ind + '  ')).join('') + ind + '</outline>\n' : ind + '<outline' + a + '/>\n';
	};
	return '<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n<head><title>' + esc(root.text) + '</title></head>\n<body>\n' + o(root, '  ') + '</body>\n</opml>\n';
}

/* ---------- FreeMind / Freeplane ---------- */
export function readFreeMind(text: string, xml: XmlParser): MapNode {
	const doc = xml.parse(text).documentElement;
	if (!doc || local(doc) !== 'map') throw new MapOpenError('This file is not a FreeMind or Freeplane mind map.');
	const first = kids(doc).find((c) => local(c) === 'node');
	if (!first) throw new MapOpenError('This mind map is empty.');
	const count = { n: 0 };
	const rich = (n: Element, type: string) => {
		const rc = kids(n).find((c) => local(c) === 'richcontent' && (attr(c, 'TYPE') ?? '').toUpperCase() === type);
		return rc ? clean((rc.textContent ?? '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n')) : '';
	};
	const conv = (e: Element, depth: number): MapNode => {
		guard(count);
		if (depth > 200) throw new MapOpenError('This mind map is nested too deeply.');
		const text = clean(attr(e, 'TEXT')) || rich(e, 'NODE');
		const n: MapNode = { text: text.replace(/\n/g, ' ') || '(untitled)', line: -1, children: [] };
		const note = rich(e, 'NOTE');
		if (note) n.note = note;
		n.children = kids(e).filter((c) => local(c) === 'node').map((c) => conv(c, depth + 1));
		return n;
	};
	return conv(first, 0);
}

export function writeFreeMind(root: MapNode): string {
	const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
	const n = (m: MapNode, ind: string): string => {
		const note = m.note ? ind + '  <richcontent TYPE="NOTE"><html><head></head><body><p>' + esc(m.note) + '</p></body></html></richcontent>\n' : '';
		const inner = note + m.children.map((c) => n(c, ind + '  ')).join('');
		return inner ? ind + '<node TEXT="' + esc(m.text) + '">\n' + inner + ind + '</node>\n' : ind + '<node TEXT="' + esc(m.text) + '"/>\n';
	};
	return '<map version="1.0.1">\n' + n(root, '') + '</map>\n';
}

export function formatOf(name: string): MapFormat | null {
	const ext = (name.split('.').pop() ?? '').toLowerCase();
	return ext === 'xmind' ? 'xmind' : ext === 'opml' ? 'opml' : ext === 'mm' ? 'mm' : null;
}

/** Reads any supported file. XMind files can hold several sheets; the others always give one map. */
export function readMap(name: string, bytes: Uint8Array, xml: XmlParser): MapNode[] {
	const f = formatOf(name);
	if (f === 'xmind') return readXmind(bytes, xml);
	const text = decodeUtf8(bytes);
	if (f === 'opml') return [readOpml(text, xml)];
	if (f === 'mm') return [readFreeMind(text, xml)];
	throw new MapOpenError('Choose an .xmind, .opml or .mm file.');
}

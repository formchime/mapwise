/**
 * Pure helpers for mind-map search, heading-depth fold, keyboard navigation and Pro previews.
 * No obsidian import, so the unit tests can drive them in Node.
 */
import { countNodes, MapNode } from './outline';
import { MapFormat, writeFreeMind, writeOpml } from './formats';

export interface TopicHit {
	path: string;
	text: string;
	line: number;
	depth: number;
}

export function walkTopics(root: MapNode, fn: (n: MapNode, path: string, depth: number) => void): void {
	const walk = (n: MapNode, path: string, depth: number) => {
		fn(n, path, depth);
		n.children.forEach((c, i) => walk(c, path + '/' + i, depth + 1));
	};
	walk(root, '0', 0);
}

/** Topics hidden under a node, including nested children. */
export function descendantCount(n: MapNode): number {
	return n.children.reduce((a, c) => a + 1 + descendantCount(c), 0);
}

export function nodeAt(root: MapNode, path: string): MapNode | null {
	const parts = path.split('/');
	if (parts[0] !== '0') return null;
	let n: MapNode = root;
	for (let i = 1; i < parts.length; i++) {
		const idx = Number(parts[i]);
		if (!Number.isInteger(idx) || idx < 0 || idx >= n.children.length) return null;
		n = n.children[idx];
	}
	return n;
}

export function parentPath(path: string): string | null {
	const i = path.lastIndexOf('/');
	return i < 0 ? null : path.slice(0, i);
}

/** Ancestor paths of `path`, excluding the node itself. "0/1/2" -> ["0", "0/1"]. */
export function ancestorPaths(path: string): string[] {
	const parts = path.split('/');
	const out: string[] = [];
	for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
	return out;
}

/** Case-insensitive substring match on topic labels. Empty query returns no hits. */
export function findTopicMatches(root: MapNode, query: string): TopicHit[] {
	const q = query.trim().toLowerCase();
	if (!q) return [];
	const out: TopicHit[] = [];
	walkTopics(root, (n, path, depth) => {
		if (n.text.toLowerCase().includes(q)) out.push({ path, text: n.text, line: n.line, depth });
	});
	return out;
}

/** Unfold every collapsed ancestor of the given paths so those topics become visible. */
export function expandAncestors(collapsed: Set<string>, paths: Iterable<string>): void {
	for (const p of paths) for (const a of ancestorPaths(p)) collapsed.delete(a);
}

/**
 * Fold so only `levels` of topics under the root stay open.
 * levels = 1 shows the root and its children; deeper branches fold.
 * The root itself is never folded. levels below 1 is treated as 1.
 */
export function collapsedForDepth(root: MapNode, levels: number): Set<string> {
	const max = Math.max(1, Math.floor(levels));
	const collapsed = new Set<string>();
	walkTopics(root, (n, path, depth) => {
		if (depth >= max && n.children.length) collapsed.add(path);
	});
	return collapsed;
}

export function siblingPaths(root: MapNode, path: string): string[] {
	if (path === '0') return ['0'];
	const parent = parentPath(path);
	if (!parent) return [path];
	const node = nodeAt(root, parent);
	if (!node) return [path];
	return node.children.map((_, i) => parent + '/' + i);
}

export type NavDir = 'parent' | 'child' | 'prev' | 'next';

/** Move the selection. Moving to a child unfolds that branch so the child is on the map. */
export function navigatePath(root: MapNode, path: string, dir: NavDir, collapsed: Set<string>): string {
	if (dir === 'parent') return parentPath(path) ?? path;
	if (dir === 'child') {
		const n = nodeAt(root, path);
		if (!n || !n.children.length) return path;
		collapsed.delete(path);
		return path + '/0';
	}
	const sibs = siblingPaths(root, path);
	const i = sibs.indexOf(path);
	if (i < 0) return path;
	if (dir === 'prev') return sibs[Math.max(0, i - 1)];
	return sibs[Math.min(sibs.length - 1, i + 1)];
}

export function cycleIndex(current: number, total: number, delta: number): number {
	if (total <= 0) return -1;
	return ((current + delta) % total + total) % total;
}

export type MapAction =
	| { type: 'zoom'; factor: number }
	| { type: 'fit' }
	| { type: 'search' }
	| { type: 'depth'; levels: number }
	| { type: 'expand' }
	| { type: 'collapse' }
	| { type: 'nav'; dir: NavDir }
	| { type: 'toggle' }
	| { type: 'open' }
	| { type: 'nextMatch' }
	| { type: 'prevMatch' }
	| { type: 'clearSearch' };

export interface KeyLike { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; }

/** Shortcuts while the map (not the find field) has focus. Modifier chords are left to Obsidian. */
export function actionFromKey(e: KeyLike): MapAction | null {
	if (e.ctrlKey || e.metaKey || e.altKey) return null;
	const k = e.key;
	if (k === '+' || k === '=') return { type: 'zoom', factor: 1.2 };
	if (k === '-' || k === '_') return { type: 'zoom', factor: 1 / 1.2 };
	if (k === '0') return { type: 'fit' };
	if (k === '/') return { type: 'search' };
	if (k === '1' || k === '2' || k === '3') return { type: 'depth', levels: Number(k) };
	if (k === 'e' || k === 'E') return { type: 'expand' };
	if (k === 'c' || k === 'C') return { type: 'collapse' };
	if (k === 'ArrowLeft') return { type: 'nav', dir: 'parent' };
	if (k === 'ArrowRight') return { type: 'nav', dir: 'child' };
	if (k === 'ArrowUp') return { type: 'nav', dir: 'prev' };
	if (k === 'ArrowDown') return { type: 'nav', dir: 'next' };
	if (k === ' ' || k === 'Spacebar') return { type: 'toggle' };
	if (k === 'Enter') return { type: 'open' };
	if (k === 'n' && !e.shiftKey) return { type: 'nextMatch' };
	if (k === 'N' || (k === 'n' && e.shiftKey)) return { type: 'prevMatch' };
	if (k === 'Escape') return { type: 'clearSearch' };
	return null;
}

export function countNotes(n: MapNode): number {
	return (n.note ? 1 : 0) + n.children.reduce((a, c) => a + countNotes(c), 0);
}
export function countTasks(n: MapNode): number {
	return (n.task ? 1 : 0) + n.children.reduce((a, c) => a + countTasks(c), 0);
}

/** First lines of a text export, cut so a preview cannot stand in for the saved file. */
export function previewSnippet(text: string, maxLines = 12, maxChars = 800): string {
	const lines = text.replace(/\r\n/g, '\n').split('\n');
	let out = lines.slice(0, maxLines).join('\n');
	if (out.length > maxChars) out = out.slice(0, maxChars);
	if (lines.length > maxLines || text.length > out.length) out += (out.endsWith('\n') ? '' : '\n') + '…';
	return out;
}

export interface ExportPreview {
	format: MapFormat;
	label: string;
	topics: number;
	notes: number;
	tasks: number;
	hint: string;
	snippet: string;
}

const EXPORT_HINT: Record<MapFormat, string> = {
	xmind: 'Opens in XMind 2020 and later, and in XMind 8. Keeps titles, topic notes and tasks.',
	opml: 'Opens in outliners and in many mind-map apps. Keeps titles, topic notes and tasks.',
	mm: 'Opens in FreeMind and Freeplane. Keeps titles and topic notes.',
};
const EXPORT_LABEL: Record<MapFormat, string> = {
	xmind: 'XMind (.xmind)',
	opml: 'OPML (.opml)',
	mm: 'FreeMind / Freeplane (.mm)',
};

export function previewExport(root: MapNode, format: MapFormat): ExportPreview {
	const topics = countNodes(root);
	const notes = countNotes(root);
	const tasks = countTasks(root);
	let snippet: string;
	if (format === 'xmind') {
		const sample: string[] = [];
		walkTopics(root, (n, _p, depth) => {
			if (sample.length >= 8) return;
			sample.push('  '.repeat(depth) + n.text + (n.task ? (n.task === 'done' ? ' ☑' : ' ☐') : ''));
		});
		snippet = previewSnippet(['XMind sheet: ' + root.text, ...sample].join('\n'));
	} else if (format === 'opml') snippet = previewSnippet(writeOpml(root));
	else snippet = previewSnippet(writeFreeMind(root));
	return { format, label: EXPORT_LABEL[format], topics, notes, tasks, hint: EXPORT_HINT[format], snippet };
}

export function previewExports(root: MapNode): ExportPreview[] {
	return [previewExport(root, 'xmind'), previewExport(root, 'opml'), previewExport(root, 'mm')];
}

export interface ImportMapPreview {
	title: string;
	topics: number;
	notes: number;
	tasks: number;
	sample: string[];
}
export interface ImportPreview {
	fileName: string;
	maps: ImportMapPreview[];
	totalTopics: number;
}

function sampleTopics(root: MapNode, limit: number): string[] {
	const out: string[] = [];
	walkTopics(root, (n, _p, depth) => {
		if (depth === 0 || out.length >= limit) return;
		out.push('  '.repeat(Math.max(0, depth - 1)) + n.text);
	});
	return out;
}

export function previewImport(fileName: string, maps: MapNode[]): ImportPreview {
	const rows = maps.map((m) => ({
		title: m.text,
		topics: countNodes(m),
		notes: countNotes(m),
		tasks: countTasks(m),
		sample: sampleTopics(m, 8),
	}));
	return { fileName, maps: rows, totalTopics: rows.reduce((a, m) => a + m.topics, 0) };
}

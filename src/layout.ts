/**
 * Tidy horizontal tree layout and SVG output. Pure: works on a light element tree that is serialised to a
 * string (export) or turned into DOM nodes by the view. No obsidian import.
 */
import { MapNode } from './outline';
import { descendantCount } from './mapOps';

export interface Theme { background: string; text: string; muted: string; rootFill: string; rootText: string; nodeFill: string; branches: string[]; font: string; }
export const LIGHT: Theme = { background: '#ffffff', text: '#1f2328', muted: '#6e7781', rootFill: '#2b2d42', rootText: '#ffffff', nodeFill: '#f6f8fa', branches: ['#e4572e', '#17bebb', '#ffc914', '#76b041', '#7b5ea7', '#2e86ab', '#f18f01', '#c73e1d'], font: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans CJK TC", sans-serif' };
export const DARK: Theme = { ...LIGHT, background: '#1e1e1e', text: '#dcddde', muted: '#999999', rootFill: '#dcddde', rootText: '#1e1e1e', nodeFill: '#2a2a2a' };

export interface Box {
	node: MapNode; path: string; depth: number; branch: number;
	x: number; y: number; w: number; h: number; lines: string[];
	parent: Box | null; collapsed: boolean; hasChildren: boolean;
}
export interface Layout { boxes: Box[]; width: number; height: number; }
export interface LayoutOptions { maxWidth: number; fontSize: number; hGap: number; vGap: number; collapsed: Set<string>; }
export const DEFAULT_LAYOUT: LayoutOptions = { maxWidth: 260, fontSize: 14, hGap: 48, vGap: 10, collapsed: new Set() };

/** Approximate text width: CJK and full-width characters count double. Deterministic (no canvas), so export = view. */
export function textWidth(s: string, size: number): number {
	let w = 0;
	for (const ch of s) {
		const c = ch.codePointAt(0) ?? 0;
		w += c > 0x2e80 && !(c >= 0xff61 && c <= 0xffdc) ? 1.0 : /[A-Z@#%&mwMW]/.test(ch) ? 0.68 : /[iljtf.,:;'|!]/.test(ch) ? 0.3 : 0.55;
	}
	return w * size;
}

export function wrap(text: string, maxWidth: number, size: number): string[] {
	const out: string[] = [];
	let cur = '';
	const tokens = text.match(/[\u2e80-\uffff]|[^\s\u2e80-\uffff]+|\s+/g) ?? [''];
	for (const t of tokens) {
		const next = cur + t;
		if (cur && textWidth(next.trimEnd(), size) > maxWidth) { out.push(cur.trimEnd()); cur = t.trimStart(); }
		else cur = next;
		while (textWidth(cur, size) > maxWidth && cur.length > 1) {
			let k = cur.length - 1;
			while (k > 1 && textWidth(cur.slice(0, k), size) > maxWidth) k--;
			out.push(cur.slice(0, k)); cur = cur.slice(k);
		}
	}
	if (cur.trim() || !out.length) out.push(cur.trim());
	return out.slice(0, 8);
}

export function layout(root: MapNode, o: LayoutOptions = DEFAULT_LAYOUT): Layout {
	const boxes: Box[] = [];
	const lineH = o.fontSize * 1.35;
	const make = (n: MapNode, path: string, depth: number, branch: number, parent: Box | null): Box => {
		const size = depth === 0 ? o.fontSize * 1.25 : o.fontSize;
		const label = (n.task ? (n.task === 'done' ? '☑ ' : '☐ ') : '') + n.text;
		const lines = wrap(label || ' ', o.maxWidth, size);
		const w = Math.max(...lines.map((l) => textWidth(l, size))) + (depth === 0 ? 32 : 20);
		const h = lines.length * (depth === 0 ? size * 1.35 : lineH) + (depth === 0 ? 20 : 12);
		const b: Box = { node: n, path, depth, branch, x: 0, y: 0, w, h, lines, parent, collapsed: o.collapsed.has(path) && n.children.length > 0, hasChildren: n.children.length > 0 };
		boxes.push(b);
		return b;
	};
	const kids = new Map<Box, Box[]>();
	const build = (n: MapNode, path: string, depth: number, branch: number, parent: Box | null): Box => {
		const b = make(n, path, depth, branch, parent);
		const ch = b.collapsed ? [] : n.children.map((c, i) => build(c, path + '/' + i, depth + 1, depth === 0 ? i : branch, b));
		kids.set(b, ch);
		return b;
	};
	const rootBox = build(root, '0', 0, 0, null);
	const height = (b: Box): number => {
		const ch = kids.get(b) ?? [];
		const sum = ch.reduce((a, c) => a + height(c), 0) + Math.max(0, ch.length - 1) * o.vGap;
		return Math.max(b.h, sum);
	};
	const memo = new Map<Box, number>();
	const H = (b: Box) => { let v = memo.get(b); if (v === undefined) { v = height(b); memo.set(b, v); } return v; };
	const place = (b: Box, x: number, top: number) => {
		b.x = x;
		b.y = top + (H(b) - b.h) / 2;
		const ch = kids.get(b) ?? [];
		const sum = ch.reduce((a, c) => a + H(c), 0) + Math.max(0, ch.length - 1) * o.vGap;
		let y = top + (H(b) - sum) / 2;
		for (const c of ch) { place(c, x + b.w + o.hGap, y); y += H(c) + o.vGap; }
	};
	place(rootBox, 20, 20);
	const width = Math.max(...boxes.map((b) => b.x + b.w)) + 40;
	return { boxes, width, height: H(rootBox) + 40 };
}

/* ---------- light SVG element tree ---------- */
export interface El { tag: string; attrs: Record<string, string | number>; children: Array<El | string>; }
const el = (tag: string, attrs: Record<string, string | number>, ...children: Array<El | string>): El => ({ tag, attrs, children });

/** Optional paint for the interactive view: search hits, the current hit, and the keyboard selection. */
export interface SvgPaint {
	matches?: Set<string>;
	current?: string | null;
	selected?: string | null;
	dimUnmatched?: boolean;
}

export function svgTree(l: Layout, t: Theme, fontSize: number, interactive: boolean, paint?: SvgPaint): El {
	const items: El[] = [el('rect', { x: 0, y: 0, width: l.width, height: l.height, fill: t.background })];
	for (const b of l.boxes) {
		if (!b.parent) continue;
		const p = b.parent;
		const x1 = p.x + p.w, y1 = p.y + p.h / 2, x2 = b.x, y2 = b.y + b.h / 2, mx = (x1 + x2) / 2;
		items.push(el('path', { d: 'M' + r(x1) + ' ' + r(y1) + ' C' + r(mx) + ' ' + r(y1) + ' ' + r(mx) + ' ' + r(y2) + ' ' + r(x2) + ' ' + r(y2), fill: 'none', stroke: t.branches[b.branch % t.branches.length], 'stroke-width': b.depth === 1 ? 2.5 : 1.6, 'stroke-linecap': 'round' }));
	}
	for (const b of l.boxes) {
		const color = t.branches[b.branch % t.branches.length];
		const size = b.depth === 0 ? fontSize * 1.25 : fontSize;
		const cls = ['mapwise-node'];
		if (paint?.matches?.has(b.path)) cls.push('mapwise-hit');
		if (paint?.current === b.path) cls.push('mapwise-current');
		if (paint?.selected === b.path) cls.push('mapwise-selected');
		if (paint?.dimUnmatched && paint.matches && paint.matches.size && !paint.matches.has(b.path)) cls.push('mapwise-dim');
		const g: El = el('g', interactive ? { class: cls.join(' '), 'data-path': b.path, 'data-line': b.node.line } : {});
		if (b.depth === 0) g.children.push(el('rect', { x: r(b.x), y: r(b.y), width: r(b.w), height: r(b.h), rx: 10, fill: t.rootFill }));
		else g.children.push(el('rect', { x: r(b.x), y: r(b.y), width: r(b.w), height: r(b.h), rx: 6, fill: t.nodeFill, stroke: color, 'stroke-width': b.depth === 1 ? 1.5 : 0.8 }));
		const lh = size * 1.35;
		const top = b.y + (b.h - b.lines.length * lh) / 2 + size * 1.02;
		const text = el('text', { x: r(b.x + (b.depth === 0 ? 16 : 10)), y: r(top), 'font-size': r(size), 'font-family': t.font, fill: b.depth === 0 ? t.rootText : b.node.task === 'done' ? t.muted : t.text, 'font-weight': b.depth <= 1 ? 600 : 400 });
		b.lines.forEach((line, i) => text.children.push(el('tspan', { x: r(b.x + (b.depth === 0 ? 16 : 10)), dy: i === 0 ? 0 : r(lh) }, line)));
		g.children.push(text);
		if (b.hasChildren && b.depth > 0) {
			const cx = b.x + b.w + 7, cy = b.y + b.h / 2;
			const hidden = descendantCount(b.node);
			const badge = hidden > 99 ? '99+' : String(hidden);
			const dot = el('g', interactive ? { class: 'mapwise-toggle', 'data-path': b.path } : {},
				el('circle', { cx: r(cx), cy: r(cy), r: hidden > 9 && b.collapsed ? 8 : 6, fill: t.background, stroke: color, 'stroke-width': 1.5 }));
			if (b.collapsed) dot.children.push(el('text', { x: r(cx), y: r(cy + 3.5), 'font-size': hidden > 9 ? 8 : 9, 'text-anchor': 'middle', fill: color, 'font-family': t.font }, badge));
			g.children.push(dot);
		}
		items.push(g);
	}
	return el('svg', { xmlns: 'http://www.w3.org/2000/svg', width: r(l.width), height: r(l.height), viewBox: '0 0 ' + r(l.width) + ' ' + r(l.height) }, ...items);
}
const r = (n: number) => Math.round(n * 10) / 10;

const escXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function svgString(e: El): string {
	const a = Object.entries(e.attrs).map(([k, v]) => ' ' + k + '="' + escXml(String(v)) + '"').join('');
	if (!e.children.length) return '<' + e.tag + a + '/>';
	return '<' + e.tag + a + '>' + e.children.map((c) => (typeof c === 'string' ? escXml(c) : svgString(c))).join('') + '</' + e.tag + '>';
}

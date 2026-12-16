/**
 * Markdown note -> mind-map tree. Headings and list items become nodes; code blocks, math blocks, tables,
 * frontmatter, comments and embeds never become nodes. Pure: no obsidian import.
 */
export interface MapNode {
	text: string;
	/** 0-based line in the note, -1 for the root when it is not a heading. */
	line: number;
	children: MapNode[];
	task?: 'todo' | 'done';
	note?: string;
}
export interface OutlineOptions { hideTags: boolean; includeParagraphs: boolean; title: string; }
export const DEFAULT_OUTLINE: OutlineOptions = { hideTags: true, includeParagraphs: false, title: 'Untitled' };

/** Inline Markdown to plain text for a node label. */
export function plainText(s: string, hideTags: boolean): string {
	let t = s;
	t = t.replace(/!\[\[[^\]]*\]\]/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '');
	t = t.replace(/\[\[([^\]|#]*)(#[^\]|]*)?\|([^\]]+)\]\]/g, '$3').replace(/\[\[([^\]]+)\]\]/g, (_m, a: string) => a.replace(/#\^?/, ' › '));
	t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
	t = t.replace(/<!--.*?-->/g, '').replace(/%%.*?%%/g, '');
	t = t.replace(/\x60([^\x60]*)\x60/g, '$1');
	t = t.replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, '$1$2').replace(/(^|\W)_([^_\s][^_]*?)_(?=\W|$)/g, '$1$2');
	t = t.replace(/~~(.+?)~~/g, '$1').replace(/==(.+?)==/g, '$1');
	t = t.replace(/<[^>]+>/g, '');
	t = t.replace(/\s\^[\w-]+$/, '');
	if (hideTags) t = t.replace(/(^|\s)#[^\s#.,;:!?()[\]{}"']+/gu, '$1');
	return t.replace(/\\([\\\x60*_{}[\]()#+\-.!|~=$])/g, '$1').replace(/\s+/g, ' ').trim();
}

const FENCE = /^\s*(\x60{3,}|~{3,})/;

export function parseOutline(md: string, o: OutlineOptions = DEFAULT_OUTLINE): MapNode {
	const lines = md.split(/\r?\n/);
	let i = 0;
	if (lines[0]?.trim() === '---') { for (i = 1; i < lines.length && lines[i].trim() !== '---'; i++); i++; }
	const root: MapNode = { text: o.title, line: -1, children: [] };
	// stack of headings: level -> node
	const heads: Array<{ level: number; node: MapNode }> = [{ level: 0, node: root }];
	let list: Array<{ indent: number; node: MapNode }> = [];
	let fence: string | null = null;
	let math = false;
	let comment = false;
	let h1Count = 0;
	{
		let fz: string | null = null;
		for (let k = i; k < lines.length; k++) {
			const m = FENCE.exec(lines[k]);
			if (m) { if (!fz) fz = m[1][0]; else if (m[1][0] === fz) fz = null; continue; }
			if (!fz && /^#\s/.test(lines[k])) h1Count++;
		}
	}
	let rootFromH1 = false;
	for (; i < lines.length; i++) {
		const raw = lines[i];
		const f = FENCE.exec(raw);
		if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
		if (fence) continue;
		if (/^\s*\$\$/.test(raw)) { if (!(raw.trim().length > 2 && raw.trim().endsWith('$$') && raw.trim() !== '$$')) math = !math; continue; }
		if (math) continue;
		if (comment) { if (raw.includes('%%')) comment = false; continue; }
		if (/^\s*%%/.test(raw) && !/%%.*%%/.test(raw.trim().slice(2))) { comment = true; continue; }
		const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(raw);
		if (h) {
			const level = h[1].length;
			const text = plainText(h[2], o.hideTags);
			list = [];
			if (level === 1 && h1Count === 1 && root.children.length === 0 && !rootFromH1) { root.text = text || root.text; root.line = i; rootFromH1 = true; heads.length = 1; heads[0] = { level: 1, node: root }; continue; }
			while (heads.length > 1 && heads[heads.length - 1].level >= level) heads.pop();
			const node: MapNode = { text, line: i, children: [] };
			heads[heads.length - 1].node.children.push(node);
			heads.push({ level, node });
			continue;
		}
		const li = /^(\s*)([-*+]|\d+[.)])\s+(\[(.)\]\s+)?(.*)$/.exec(raw);
		if (li) {
			const indent = li[1].replace(/\t/g, '    ').length;
			const node: MapNode = { text: plainText(li[5], o.hideTags), line: i, children: [] };
			if (li[3]) node.task = li[4] === ' ' ? 'todo' : 'done';
			while (list.length && list[list.length - 1].indent >= indent) list.pop();
			const parent = list.length ? list[list.length - 1].node : heads[heads.length - 1].node;
			parent.children.push(node);
			list.push({ indent, node });
			continue;
		}
		if (!raw.trim()) continue;
		if (/^\s*\|/.test(raw) || /^\s*>/.test(raw) && !o.includeParagraphs) continue;
		if (/^(\t| {2,})\s*\S/.test(raw) && list.length) continue; // continuation of a list item
		if (/^\s*(---|\*\*\*|___)\s*$/.test(raw) || /^\s*!\[\[/.test(raw)) continue;
		list = [];
		if (o.includeParagraphs) {
			const text = plainText(raw.replace(/^\s*>\s?(\[!\w+\][+-]?\s*)?/, ''), o.hideTags);
			if (text) heads[heads.length - 1].node.children.push({ text: text.length > 120 ? text.slice(0, 117) + '…' : text, line: i, children: [] });
		}
	}
	prune(root);
	return root;
}

/** Removes empty-label leaves (e.g. a list item that only held an image). */
function prune(n: MapNode) {
	n.children = n.children.filter((c) => { prune(c); return c.text !== '' || c.children.length > 0; });
}

export function countNodes(n: MapNode): number { return 1 + n.children.reduce((a, c) => a + countNodes(c), 0); }

/** Tree -> Markdown note body: a nested list under the title; notes as indented lines. */
export function toMarkdown(root: MapNode): string {
	const esc = (s: string) => s.replace(/^([#>+-]|\d+[.)])(\s)/, '\\$1$2').replace(/\r?\n/g, ' ');
	const out: string[] = [];
	const walk = (n: MapNode, depth: number) => {
		const ind = '\t'.repeat(depth);
		const box = n.task ? (n.task === 'done' ? '[x] ' : '[ ] ') : '';
		out.push(ind + '- ' + box + esc(n.text));
		if (n.note) for (const l of n.note.split(/\r?\n/)) if (l.trim()) out.push(ind + '\t' + l.trim());
		for (const c of n.children) walk(c, depth + 1);
	};
	for (const c of root.children) walk(c, 0);
	return (root.note ? root.note.trim() + '\n\n' : '') + out.join('\n') + '\n';
}

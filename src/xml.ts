/**
 * Small, namespace-tolerant helpers over a DOM `Element`. Pure: works with the browser DOMParser
 * (Obsidian desktop and mobile) and with @xmldom/xmldom in unit tests. No `obsidian` import.
 */
export interface XmlParser {
	parse(xml: string): Document;
}

export function local(n: Node): string {
	const el = n as Element;
	return el.localName || (el.nodeName || '').replace(/^.*:/, '');
}

export function isEl(n: Node | null | undefined): n is Element {
	return !!n && n.nodeType === 1;
}

/** Element children, in order. */
export function kids(el: Element): Element[] {
	const out: Element[] = [];
	for (let n = el.firstChild; n; n = n.nextSibling) if (isEl(n)) out.push(n);
	return out;
}

/** First child element with this local name. */
export function child(el: Element | null | undefined, name: string): Element | null {
	if (!el) return null;
	for (let n = el.firstChild; n; n = n.nextSibling) if (isEl(n) && local(n) === name) return n;
	return null;
}

/** All descendant elements with this local name (document order). */
export function descendants(el: Element, name: string): Element[] {
	const out: Element[] = [];
	const walk = (e: Element) => {
		for (let n = e.firstChild; n; n = n.nextSibling) {
			if (!isEl(n)) continue;
			if (local(n) === name) out.push(n);
			walk(n);
		}
	};
	walk(el);
	return out;
}

/** Attribute by local name, preferring the given prefix (e.g. `r:id` over `w:id`). */
export function attr(el: Element | null | undefined, name: string, prefix?: string): string | null {
	if (!el || !el.attributes) return null;
	let fallback: string | null = null;
	for (let i = 0; i < el.attributes.length; i++) {
		const a = el.attributes[i];
		if (!a) continue;
		const ln = a.localName || a.name.replace(/^.*:/, '');
		if (ln !== name) continue;
		const pf = a.prefix || (a.name.includes(':') ? a.name.split(':')[0] : '');
		if (!prefix || pf === prefix) return a.value;
		if (fallback === null) fallback = a.value;
	}
	return prefix ? fallback : null;
}

/** OOXML on/off property: <w:b/>, <w:b w:val="true|1|on"/> are on; "false|0|off|none" are off. */
export function flag(el: Element | null | undefined): boolean {
	if (!el) return false;
	const v = attr(el, 'val');
	return v === null || !/^(false|0|off|none)$/i.test(v);
}

export function textOf(el: Element): string {
	return el.textContent ?? '';
}

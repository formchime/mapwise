import {
	App, FuzzyMatch, FuzzySuggestModal, ItemView, MarkdownView, Menu, Modal, Notice, Platform, Plugin, PluginSettingTab, Setting,
	SettingDefinitionGroup, SettingDefinitionItem, TAbstractFile, TFile, TFolder, WorkspaceLeaf, debounce, normalizePath, requestUrl, requireApiVersion,
} from 'obsidian';
import { countNodes, MapNode, parseOutline, toMarkdown } from './outline';
import { DARK, El, Layout, LIGHT, layout, svgString, svgTree, Theme } from './layout';
import { formatOf, MapFormat, readMap, writeFreeMind, writeOpml, writeXmind } from './formats';
import {
	actionFromKey, collapsedForDepth, cycleIndex, expandAncestors, findTopicMatches, MapAction,
	navigatePath, nodeAt, previewExports, previewImport, TopicHit,
} from './mapOps';
import { MapOpenError } from './zip';
import { XmlParser } from './xml';
import { LicenseManager, DEFAULT_LICENSE_CONFIG } from './license/licenseManager';
import { EMPTY_LICENSE, HttpPost, LicenseCache } from './license/types';
import { makePolarPost } from './license/polarHttp';
import { KeyStore, selectKeyStore } from './license/keyStore';
import { BuyGate } from './license/buyGate';
import { CHECKOUT_READY, CHECKOUT_URL } from './license/checkout';
import { ConsentState, openCheckoutIfConsented, PRICE_LABEL } from './license/consent';
import { buildConsentBlock } from './license/consentUi';
import { obsidianHttpGetJson } from './license/obsidianHttp';
import { appLocalStore, buildDeviceLabel, dataJsonDeviceStore, getDeviceCode } from './license/deviceLabel';

export const VIEW_TYPE = 'mapwise-map';

interface Settings {
	hideTags: boolean;
	includeParagraphs: boolean;
	maxWidth: number;
	fontSize: number;
	exportTheme: 'light' | 'dark';
	importFolder: string;
	license: LicenseCache;
	/** Device code, only written on Obsidian versions without app.loadLocalStorage (before 1.8.7). */
	deviceCode?: string;
}
const DEFAULTS: Settings = { hideTags: true, includeParagraphs: false, maxWidth: 260, fontSize: 14, exportTheme: 'light', importFolder: 'Mind maps', license: { ...EMPTY_LICENSE } };

const MORE_PLUGINS = [
	{ id: 'sheetwise', name: 'Sheetwise', desc: 'Import Excel and CSV files as Markdown tables or notes with properties.' },
	{ id: 'importwise', name: 'Importwise', desc: 'Import Word .docx files as clean Markdown notes.' },
	{ id: 'docxwise', name: 'Docxwise', desc: 'Export notes to clean .docx files without Pandoc.' },
	{ id: 'binderwise', name: 'Binderwise', desc: 'Import Scrivener projects as folders and notes in binder order.' },
	{ id: 'passagewise', name: 'Passagewise', desc: 'Import ebook highlights into one note per book, without duplicates.' },
	{ id: 'streakwise', name: 'Streakwise', desc: 'A habit heatmap and streak tracker for your daily notes.' },
];
export const PRO_SUMMARY = 'import of XMind (.xmind), OPML and FreeMind/Freeplane (.mm) maps as notes, and export of any note to those three formats, so maps open in XMind, MindNode, iThoughts, Freeplane and outliners';

const httpPost: HttpPost = makePolarPost(async (req) => {
	const res = await requestUrl(req);
	let json: unknown = null;
	try { json = res.json; } catch { json = null; }
	return { status: res.status, json };
});
const browserXml: XmlParser = {
	parse: (s) => {
		const doc = new DOMParser().parseFromString(s, 'application/xml');
		if (doc.getElementsByTagName('parsererror').length) throw new MapOpenError('This file is damaged and could not be read.');
		return doc;
	},
};
const MAP_EXT = ['xmind', 'opml', 'mm'];
const toBuffer = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const safeFileName = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Mind map';

/**
 * Builds real SVG DOM nodes from the light element tree (no innerHTML).
 * Uses Obsidian's createSvg on a detached fragment, so nodes are created (not attached anywhere) in the
 * same document as `doc`, the way document.createElementNS did.
 */
export function toDom(e: El, doc: Document): SVGElement {
	const n = createFragment().createSvg(e.tag as keyof SVGElementTagNameMap);
	n.detach();
	for (const [k, v] of Object.entries(e.attrs)) if (k !== 'xmlns') n.setAttribute(k, String(v));
	for (const c of e.children) n.appendChild(typeof c === 'string' ? doc.createTextNode(c) : toDom(c, doc));
	return n;
}

class MapView extends ItemView {
	file: TFile | null = null;
	collapsed = new Set<string>();
	private scale = 1;
	private tx = 0;
	private ty = 0;
	private stage!: HTMLElement;
	private canvas!: HTMLElement;
	private info!: HTMLElement;
	private searchEl!: HTMLInputElement;
	private query = '';
	private hits: TopicHit[] = [];
	private hitIndex = -1;
	private selected = '0';
	private lastLayout: Layout | null = null;
	private pendingCenter: string | null = null;
	lastSvg = '';
	constructor(leaf: WorkspaceLeaf, private plugin: MapwisePlugin) { super(leaf); }
	getViewType(): string { return VIEW_TYPE; }
	getDisplayText(): string { return this.file ? 'Mind map: ' + this.file.basename : 'Mind map'; }
	getIcon(): string { return 'git-fork'; }

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass('mapwise-view');
		root.tabIndex = 0;
		const bar = root.createDiv({ cls: 'mapwise-bar' });
		this.info = bar.createSpan({ cls: 'mapwise-info' });
		this.searchEl = bar.createEl('input', { cls: 'mapwise-search', attr: { type: 'search', placeholder: 'Find topic', 'aria-label': 'Find topic' } });
		this.searchEl.addEventListener('input', () => { this.setQuery(this.searchEl.value); });
		this.searchEl.addEventListener('keydown', (e: KeyboardEvent) => {
			if (e.key === 'Enter') { e.preventDefault(); this.stepMatch(e.shiftKey ? -1 : 1); }
			if (e.key === 'Escape') { e.preventDefault(); this.clearSearch(); this.stage.focus(); }
		});
		const btn = (label: string, icon: string, fn: () => void) => { const b = bar.createEl('button', { cls: 'clickable-icon mapwise-btn', attr: { 'aria-label': label } }); b.setText(icon); b.addEventListener('click', fn); return b; };
		btn('Zoom out', '−', () => this.zoom(1 / 1.2));
		btn('Zoom in', '+', () => this.zoom(1.2));
		btn('Fit', 'Fit', () => this.fit(2));
		btn('Show 1 level', '1', () => this.collapseToDepth(1));
		btn('Show 2 levels', '2', () => this.collapseToDepth(2));
		btn('Show 3 levels', '3', () => this.collapseToDepth(3));
		btn('Collapse all', 'Collapse', () => { this.collapseAll(); });
		btn('Expand all', 'Expand', () => { this.collapsed.clear(); this.render(); });
		btn('Export SVG', 'SVG', () => { void this.plugin.exportImage(this.file, 'svg'); });
		btn('Export PNG', 'PNG', () => { void this.plugin.exportImage(this.file, 'png'); });
		btn('Export as XMind, OPML or FreeMind (Pro)', 'XMind…', () => { this.plugin.exportMenu(this.file); });
		this.stage = root.createDiv({ cls: 'mapwise-stage', attr: { tabindex: '0', 'aria-label': 'Mind map' } });
		this.canvas = this.stage.createDiv({ cls: 'mapwise-canvas' });
		this.registerDomEvent(this.stage, 'wheel', (e: WheelEvent) => { e.preventDefault(); if (e.ctrlKey || e.metaKey) this.zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1); else { this.tx -= e.deltaX; this.ty -= e.deltaY; this.apply(); } }, { passive: false });
		let drag: { x: number; y: number; tx: number; ty: number } | null = null;
		this.registerDomEvent(this.stage, 'pointerdown', (e: PointerEvent) => { if ((e.target as Element).closest('.mapwise-node')) return; drag = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty }; this.stage.setPointerCapture(e.pointerId); });
		this.registerDomEvent(this.stage, 'pointermove', (e: PointerEvent) => { if (!drag) return; this.tx = drag.tx + e.clientX - drag.x; this.ty = drag.ty + e.clientY - drag.y; this.apply(); });
		this.registerDomEvent(this.stage, 'pointerup', () => { drag = null; });
		this.registerDomEvent(this.canvas, 'click', (e: MouseEvent) => {
			const t = e.target as Element;
			const toggle = t.closest('.mapwise-toggle');
			if (toggle) { const p = toggle.getAttribute('data-path') ?? ''; if (this.collapsed.has(p)) this.collapsed.delete(p); else this.collapsed.add(p); this.selected = p; this.render(); return; }
			const node = t.closest('.mapwise-node');
			if (node) { this.selected = node.getAttribute('data-path') ?? this.selected; void this.plugin.jumpTo(this.file, parseInt(node.getAttribute('data-line') ?? '-1', 10)); }
		});
		this.registerDomEvent(root, 'keydown', (e: KeyboardEvent) => this.onKey(e));
		this.follow(this.app.workspace.getActiveFile());
	}

	follow(file: TFile | null) {
		if (!file || file.extension !== 'md') return;
		if (this.file?.path !== file.path) {
			this.collapsed.clear(); this.file = file; this.tx = 0; this.ty = 0; this.scale = 1; this.needsFit = true;
			this.query = ''; this.hits = []; this.hitIndex = -1; this.selected = '0';
			if (this.searchEl) this.searchEl.value = '';
		}
		void this.refresh();
	}

	async refresh(text?: string) {
		if (!this.file) { this.info?.setText('Open a note to see its mind map.'); return; }
		const md = text ?? await this.app.vault.cachedRead(this.file);
		this.tree = this.plugin.outline(md, this.file.basename);
		this.render();
	}
	tree: MapNode | null = null;

	render() {
		if (!this.tree || !this.canvas) return;
		this.hits = findTopicMatches(this.tree, this.query);
		if (this.hits.length) {
			if (this.hitIndex < 0 || this.hitIndex >= this.hits.length) this.hitIndex = 0;
			expandAncestors(this.collapsed, this.hits.map((h) => h.path));
		} else this.hitIndex = -1;
		if (!nodeAt(this.tree, this.selected)) this.selected = '0';
		const s = this.plugin.settings;
		const l = layout(this.tree, { maxWidth: s.maxWidth, fontSize: s.fontSize, hGap: 48, vGap: 10, collapsed: this.collapsed });
		this.lastLayout = l;
		const current = this.hitIndex >= 0 ? this.hits[this.hitIndex].path : null;
		const tree = svgTree(l, themeFromCss(this.contentEl), s.fontSize, true, {
			matches: new Set(this.hits.map((h) => h.path)),
			current,
			selected: this.selected,
			dimUnmatched: this.hits.length > 0,
		});
		this.canvas.empty();
		this.canvas.appendChild(toDom(tree, this.contentEl.doc));
		this.lastSvg = svgString(tree);
		this.info.setText(this.infoText());
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.apply();
		if (this.needsFit) { this.needsFit = false; window.requestAnimationFrame(() => this.fit(1)); }
		else if (this.pendingCenter) { const p = this.pendingCenter; this.pendingCenter = null; this.centerOn(p); }
	}
	private needsFit = true;

	private infoText(): string {
		const topics = this.tree ? countNodes(this.tree) - 1 : 0;
		let s = (this.file?.basename ?? '') + ' · ' + topics + ' topics';
		if (this.query.trim()) s += this.hits.length ? ' · ' + (this.hitIndex + 1) + '/' + this.hits.length + ' matches' : ' · no matches';
		return s;
	}

	collapseAll() { this.collapseToDepth(1); }
	collapseToDepth(levels: number) {
		if (!this.tree) return;
		this.collapsed = collapsedForDepth(this.tree, levels);
		this.render();
	}
	focusSearch() { this.searchEl?.focus(); this.searchEl?.select(); }
	zoomBy(f: number) { this.zoom(f); }
	fitMap() { this.fit(2); }
	expandAll() { this.collapsed.clear(); this.render(); }

	setQuery(q: string) {
		this.query = q;
		this.hitIndex = 0;
		this.render();
		if (this.hits[0]) this.centerOn(this.hits[0].path);
	}
	clearSearch() {
		this.query = ''; this.hits = []; this.hitIndex = -1;
		if (this.searchEl) this.searchEl.value = '';
		this.render();
	}
	stepMatch(delta: number) {
		if (!this.hits.length) return;
		this.hitIndex = cycleIndex(this.hitIndex < 0 ? 0 : this.hitIndex, this.hits.length, delta);
		this.selected = this.hits[this.hitIndex].path;
		this.pendingCenter = this.selected;
		this.render();
	}

	private onKey(e: KeyboardEvent) {
		const t = e.target as HTMLElement;
		if (t === this.searchEl || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
		const action = actionFromKey(e);
		if (!action) return;
		e.preventDefault();
		this.runAction(action);
	}
	private runAction(action: MapAction) {
		if (action.type === 'zoom') this.zoom(action.factor);
		else if (action.type === 'fit') this.fit(2);
		else if (action.type === 'search') this.focusSearch();
		else if (action.type === 'depth') this.collapseToDepth(action.levels);
		else if (action.type === 'expand') this.expandAll();
		else if (action.type === 'collapse') this.collapseAll();
		else if (action.type === 'nav' && this.tree) { this.selected = navigatePath(this.tree, this.selected, action.dir, this.collapsed); this.pendingCenter = this.selected; this.render(); }
		else if (action.type === 'toggle' && this.tree) {
			const n = nodeAt(this.tree, this.selected);
			if (n?.children.length) { if (this.collapsed.has(this.selected)) this.collapsed.delete(this.selected); else this.collapsed.add(this.selected); this.render(); }
		}
		else if (action.type === 'open' && this.tree) {
			const n = nodeAt(this.tree, this.selected);
			if (n) void this.plugin.jumpTo(this.file, n.line);
		}
		else if (action.type === 'nextMatch') this.stepMatch(1);
		else if (action.type === 'prevMatch') this.stepMatch(-1);
		else if (action.type === 'clearSearch') this.clearSearch();
	}

	private zoom(f: number) { this.scale = Math.min(4, Math.max(0.2, this.scale * f)); this.apply(); }
	private fit(maxScale = 2) {
		const svg = this.canvas.querySelector('svg');
		if (!svg) return;
		const w = parseFloat(svg.getAttribute('width') ?? '1'), h = parseFloat(svg.getAttribute('height') ?? '1');
		const r = this.stage.getBoundingClientRect();
		if (r.width < 10 || r.height < 10) return;
		this.scale = Math.min(maxScale, Math.max(0.2, Math.min((r.width - 24) / w, (r.height - 24) / h)));
		this.tx = (r.width - w * this.scale) / 2; this.ty = (r.height - h * this.scale) / 2;
		this.apply();
	}
	private centerOn(path: string) {
		const b = this.lastLayout?.boxes.find((x) => x.path === path);
		if (!b || !this.stage) return;
		const r = this.stage.getBoundingClientRect();
		if (r.width < 10 || r.height < 10) return;
		this.tx = r.width / 2 - (b.x + b.w / 2) * this.scale;
		this.ty = r.height / 2 - (b.y + b.h / 2) * this.scale;
		this.apply();
	}
	private apply() { this.canvas.style.transform = 'translate(' + this.tx + 'px,' + this.ty + 'px) scale(' + this.scale + ')'; }
}

class ProPreviewModal extends Modal {
	constructor(app: App, private plugin: MapwisePlugin, private heading: string, private lines: string[], private snippets: Array<{ title: string; body: string }>) { super(app); }
	onOpen(): void {
		this.titleEl.setText(this.heading);
		const el = this.contentEl;
		el.empty();
		el.addClass('mapwise-preview');
		for (const line of this.lines) el.createEl('p', { text: line });
		for (const s of this.snippets) {
			el.createEl('h3', { text: s.title });
			el.createEl('pre', { cls: 'mapwise-preview-snippet', text: s.body });
		}
		const row = el.createDiv({ cls: 'mapwise-preview-actions' });
		row.createEl('button', { cls: 'mod-cta', text: 'Open Pro settings' }).addEventListener('click', () => { this.close(); this.plugin.openProSettings(); });
		row.createEl('button', { text: 'Close' }).addEventListener('click', () => this.close());
	}
	onClose(): void { this.contentEl.empty(); }
}

/** Uses the current Obsidian theme colours in the view; exports use a fixed light or dark theme. */
function themeFromCss(el: HTMLElement): Theme {
	const cs = getComputedStyle(el);
	const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
	const dark = el.doc.body.hasClass('theme-dark');
	const base = dark ? DARK : LIGHT;
	return { ...base, background: v('--background-primary', base.background), text: v('--text-normal', base.text), muted: v('--text-faint', base.muted), nodeFill: v('--background-secondary', base.nodeFill), rootFill: v('--text-normal', base.rootFill), rootText: v('--background-primary', base.rootText) };
}

type PickItem = { kind: 'vault'; file: TFile } | { kind: 'device' };
class MapPickerModal extends FuzzySuggestModal<PickItem> {
	constructor(app: App, private files: TFile[], private choose: (i: PickItem) => void) { super(app); this.setPlaceholder('Choose a mind map in your vault, or a file on this device'); }
	getItems(): PickItem[] { return [{ kind: 'device' }, ...this.files.map((file) => ({ kind: 'vault' as const, file }))]; }
	getItemText(i: PickItem): string { return i.kind === 'device' ? 'Choose a file on this device… (.xmind, .opml, .mm)' : i.file.path; }
	onChooseItem(i: PickItem): void { this.choose(i); }
	renderSuggestion(m: FuzzyMatch<PickItem>, el: HTMLElement): void { el.setText(this.getItemText(m.item)); }
}

export default class MapwisePlugin extends Plugin {
	settings!: Settings;
	license!: LicenseManager;
	keyStore!: KeyStore;
	deviceCode = '';
	deviceLabel = '';

	async onload() {
		await this.loadSettings();
		// Device-local storage when Obsidian has it; otherwise this plugin's data.json (never window.localStorage).
		const store = appLocalStore(this.app) ?? dataJsonDeviceStore(this.settings);
		this.deviceCode = getDeviceCode(store);
		// Written straight to data.json: views are not registered yet, and the key itself stays out of data.json when Keychain holds it.
		if (store.needsSave) await this.saveData({ ...this.settings, license: { ...this.settings.license, key: this.keyStore.keyForDataJson(this.settings.license.key) } });
		this.deviceLabel = buildDeviceLabel(Platform, this.deviceCode);
		this.license = new LicenseManager(this.settings.license, DEFAULT_LICENSE_CONFIG, httpPost, () => Date.now(), async (cache) => {
			this.keyStore.save(cache.key);
			this.settings.license = cache;
			await this.saveSettings();
		}, () => performance.now(), (ms) => new Promise((r) => window.setTimeout(r, ms)));
		this.license.setDeviceLabel(this.deviceLabel);

		this.registerView(VIEW_TYPE, (leaf) => new MapView(leaf, this));
		this.addRibbonIcon('git-fork', 'Open mind map of the current note', () => { void this.openMap(); });
		this.addCommand({ id: 'open-map', name: 'Open mind map of the current note', callback: () => { void this.openMap(); } });
		this.addCommand({ id: 'search-topics', name: 'Find a topic in the mind map', callback: () => { void this.withMap((v) => v.focusSearch()); } });
		this.addCommand({ id: 'fit-map', name: 'Fit the mind map to the view', callback: () => { void this.withMap((v) => v.fitMap()); } });
		this.addCommand({ id: 'zoom-in-map', name: 'Zoom the mind map in', callback: () => { void this.withMap((v) => v.zoomBy(1.2)); } });
		this.addCommand({ id: 'zoom-out-map', name: 'Zoom the mind map out', callback: () => { void this.withMap((v) => v.zoomBy(1 / 1.2)); } });
		this.addCommand({ id: 'collapse-level-1', name: 'Show 1 level of the mind map', callback: () => { void this.withMap((v) => v.collapseToDepth(1)); } });
		this.addCommand({ id: 'collapse-level-2', name: 'Show 2 levels of the mind map', callback: () => { void this.withMap((v) => v.collapseToDepth(2)); } });
		this.addCommand({ id: 'collapse-level-3', name: 'Show 3 levels of the mind map', callback: () => { void this.withMap((v) => v.collapseToDepth(3)); } });
		this.addCommand({ id: 'collapse-all', name: 'Collapse every branch of the mind map', callback: () => { void this.withMap((v) => v.collapseAll()); } });
		this.addCommand({ id: 'expand-all', name: 'Expand every branch of the mind map', callback: () => { void this.withMap((v) => v.expandAll()); } });
		this.addCommand({ id: 'export-svg', name: 'Export the current note as an SVG mind map', checkCallback: (c) => this.withNote(c, (f) => this.exportImage(f, 'svg')) });
		this.addCommand({ id: 'export-png', name: 'Export the current note as a PNG mind map', checkCallback: (c) => this.withNote(c, (f) => this.exportImage(f, 'png')) });
		this.addCommand({ id: 'export-xmind', name: 'Export the current note to XMind (Pro)', checkCallback: (c) => this.withNote(c, (f) => this.exportFormat(f, 'xmind')) });
		this.addCommand({ id: 'export-opml', name: 'Export the current note to OPML (Pro)', checkCallback: (c) => this.withNote(c, (f) => this.exportFormat(f, 'opml')) });
		this.addCommand({ id: 'export-freemind', name: 'Export the current note to FreeMind (Pro)', checkCallback: (c) => this.withNote(c, (f) => this.exportFormat(f, 'mm')) });
		this.addCommand({ id: 'import-map', name: 'Import an XMind, OPML or FreeMind map (Pro)', callback: () => this.openPicker() });
		this.addCommand({ id: 'open-pro-settings', name: 'Upgrade to Pro or enter license key', callback: () => this.openProSettings() });

		this.registerMarkdownCodeBlockProcessor('mapwise', (source, el) => {
			const tree = this.outline(source, 'Map');
			const root = tree.children.length === 1 && tree.line === -1 ? tree.children[0] : tree;
			const svg = svgTree(layout(root, { maxWidth: this.settings.maxWidth, fontSize: this.settings.fontSize, hGap: 48, vGap: 10, collapsed: new Set() }), themeFromCss(el), this.settings.fontSize, false);
			el.addClass('mapwise-block');
			el.appendChild(toDom(svg, el.doc));
		});
		this.registerEvent(this.app.workspace.on('file-menu', (menu: Menu, file: TAbstractFile) => {
			if (file instanceof TFile && MAP_EXT.includes(file.extension.toLowerCase())) menu.addItem((i) => i.setTitle('Import with Mapwise').setIcon('git-fork').onClick(() => { void this.importVaultFile(file); }));
			if (file instanceof TFile && file.extension === 'md') menu.addItem((i) => i.setTitle('Open as mind map').setIcon('git-fork').onClick(() => { void this.openMap(file); }));
		}));
		const live = debounce((text: string, file: TFile) => { for (const v of this.views()) if (v.file?.path === file.path) void v.refresh(text); }, 300, true);
		this.registerEvent(this.app.workspace.on('editor-change', (editor, info) => { const f = (info as { file?: TFile | null }).file; if (f) live(editor.getValue(), f); }));
		this.registerEvent(this.app.workspace.on('file-open', (f) => { for (const v of this.views()) v.follow(f); }));
		this.registerEvent(this.app.vault.on('modify', (f) => { if (f instanceof TFile) for (const v of this.views()) if (v.file?.path === f.path) void v.refresh(); }));
		this.addSettingTab(new MapwiseSettingTab(this.app, this));
		if (this.settings.license.key) this.app.workspace.onLayoutReady(() => { void this.license.onLoad(); });
	}

	isPro(): boolean { return this.license.isPro(); }
	openProSettings() {
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		if (setting) { setting.open(); setting.openTabById(this.manifest.id); } else new Notice('Open Settings → Mapwise to get Pro or enter a license key.');
	}
	private withNote(checking: boolean, fn: (f: TFile) => unknown): boolean {
		const f = this.app.workspace.getActiveFile();
		if (!f || f.extension !== 'md') return false;
		if (!checking) void fn(f);
		return true;
	}
	views(): MapView[] { return this.app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view).filter((v): v is MapView => v instanceof MapView); }

	outline(md: string, title: string): MapNode {
		return parseOutline(md, { hideTags: this.settings.hideTags, includeParagraphs: this.settings.includeParagraphs, title });
	}

	async openMap(file: TFile | null = this.app.workspace.getActiveFile()) {
		let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (!leaf) { leaf = this.app.workspace.getLeaf('split', 'vertical'); await leaf.setViewState({ type: VIEW_TYPE, active: false }); }
		const v = leaf.view;
		if (v instanceof MapView && file) v.follow(file);
		// revealLeaf returns a Promise since 1.7.2; on 1.5.7–1.7.1 bring the leaf forward with setActiveLeaf.
		if (requireApiVersion('1.7.2')) void this.app.workspace.revealLeaf(leaf);
		else this.app.workspace.setActiveLeaf(leaf, { focus: false });
	}

	private async withMap(fn: (v: MapView) => void) {
		await this.openMap();
		const v = this.views()[0];
		if (v) fn(v);
	}

	async jumpTo(file: TFile | null, line: number) {
		if (!file || line < 0) return;
		const leaf = this.app.workspace.getLeavesOfType('markdown').find((l) => (l.view as MarkdownView).file?.path === file.path) ?? this.app.workspace.getLeaf(false);
		if ((leaf.view as MarkdownView).file?.path !== file.path) await leaf.openFile(file);
		const view = leaf.view as MarkdownView;
		this.app.workspace.setActiveLeaf(leaf, { focus: true });
		view.editor?.setCursor({ line, ch: 0 });
		view.editor?.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
	}

	/** SVG string of a note's full map (nothing collapsed) in the export theme. */
	async svgFor(file: TFile): Promise<{ svg: string; width: number; height: number }> {
		const tree = this.outline(await this.app.vault.cachedRead(file), file.basename);
		const l = layout(tree, { maxWidth: this.settings.maxWidth, fontSize: this.settings.fontSize, hGap: 48, vGap: 10, collapsed: new Set() });
		return { svg: '<?xml version="1.0" encoding="UTF-8"?>\n' + svgString(svgTree(l, this.settings.exportTheme === 'dark' ? DARK : LIGHT, this.settings.fontSize, false)), width: l.width, height: l.height };
	}

	async exportImage(file: TFile | null, kind: 'svg' | 'png'): Promise<TFile | null> {
		if (!file) { new Notice('Open a note first.'); return null; }
		const { svg, width, height } = await this.svgFor(file);
		const dir = parentOf(file.path);
		if (kind === 'svg') return this.save(dir, file.basename + ' mind map.svg', svg);
		const png = await svgToPng(svg, width, height, 2);
		return this.save(dir, file.basename + ' mind map.png', png);
	}

	exportMenu(file: TFile | null) {
		if (!file) { new Notice('Open a note first.'); return; }
		if (!this.isPro()) { void this.showExportPreview(file); return; }
		const m = new Menu();
		m.addItem((i) => i.setTitle('XMind (.xmind)').onClick(() => { void this.exportFormat(file, 'xmind'); }));
		m.addItem((i) => i.setTitle('OPML (.opml)').onClick(() => { void this.exportFormat(file, 'opml'); }));
		m.addItem((i) => i.setTitle('FreeMind / Freeplane (.mm)').onClick(() => { void this.exportFormat(file, 'mm'); }));
		m.showAtMouseEvent(new MouseEvent('click', { clientX: 200, clientY: 80 }));
	}

	async exportFormat(file: TFile, f: MapFormat): Promise<TFile | null> {
		if (!this.isPro()) { await this.showExportPreview(file); return null; }
		const tree = this.outline(await this.app.vault.cachedRead(file), file.basename);
		const dir = parentOf(file.path);
		if (f === 'xmind') return this.save(dir, file.basename + '.xmind', writeXmind(tree));
		if (f === 'opml') return this.save(dir, file.basename + '.opml', writeOpml(tree));
		return this.save(dir, file.basename + '.mm', writeFreeMind(tree));
	}

	/** Free users can inspect what Pro export would write. Nothing is saved. */
	async showExportPreview(file: TFile): Promise<void> {
		const tree = this.outline(await this.app.vault.cachedRead(file), file.basename);
		const rows = previewExports(tree);
		const topics = countNodes(tree);
		new Notice('Preview of Pro export: ' + topics + ' topics. Saving XMind, OPML and FreeMind files is part of Mapwise Pro (' + PRICE_LABEL + ' once). SVG and PNG export are free.');
		new ProPreviewModal(this.app, this, 'Pro export preview', [
			'This note has ' + topics + ' topics, ' + rows[0].notes + ' topic notes and ' + rows[0].tasks + ' tasks.',
			'Saving these files is part of Mapwise Pro (' + PRICE_LABEL + ' once). SVG and PNG export stay free. Nothing was written.',
		], rows.map((r) => ({ title: r.label, body: r.hint + '\n\n' + r.snippet }))).open();
	}

	openPicker() {
		const files = this.app.vault.getFiles().filter((f) => MAP_EXT.includes(f.extension.toLowerCase()));
		new MapPickerModal(this.app, files, (i) => { if (i.kind === 'vault') void this.importVaultFile(i.file); else this.pickDevice(); }).open();
	}
	pickDevice() {
		activeDocument.querySelectorAll('input.mapwise-file-input').forEach((el) => el.remove());
		const input = activeDocument.body.createEl('input', { type: 'file', attr: { accept: '.xmind,.opml,.mm' }, cls: 'mapwise-file-input' });
		const cleanup = () => input.remove();
		input.addEventListener('change', () => { const f = input.files?.[0]; cleanup(); if (f) void f.arrayBuffer().then((b) => this.importBytes(f.name, new Uint8Array(b))); }, { once: true });
		input.addEventListener('cancel', cleanup, { once: true });
		input.click();
	}
	async importVaultFile(file: TFile) { return this.importBytes(file.name, new Uint8Array(await this.app.vault.readBinary(file))); }

	/** Pro: one note per map (XMind sheets each become a note). Never overwrites. Free users get a local preview. */
	async importBytes(name: string, bytes: Uint8Array): Promise<TFile[]> {
		if (!formatOf(name)) { new Notice('Choose an .xmind, .opml or .mm file.'); return []; }
		try {
			const maps = readMap(name, bytes, browserXml);
			if (!this.isPro()) { this.showImportPreview(name, maps); return []; }
			const out: TFile[] = [];
			for (const m of maps) {
				const title = safeFileName(m.text || name.replace(/\.[^.]+$/, ''));
				out.push(await this.save(this.settings.importFolder, title + '.md', '# ' + m.text + '\n\n' + toMarkdown(m)));
			}
			new Notice('Imported ' + maps.reduce((a, m) => a + countNodes(m) - 1, 0) + ' topics into ' + out.length + (out.length === 1 ? ' note.' : ' notes.'));
			if (out[0]) { await this.app.workspace.getLeaf(false).openFile(out[0]); void this.openMap(out[0]); }
			return out;
		} catch (e) {
			if (e instanceof MapOpenError) new Notice('Could not import “' + name + '”. ' + e.message, 10000);
			else { console.error('Mapwise: import failed', e); new Notice('Could not import “' + name + '”: ' + ((e as Error).message || String(e)), 10000); }
			return [];
		}
	}

	/** Reads the file on this device and shows titles and counts. No note is created. */
	showImportPreview(name: string, maps: MapNode[]): void {
		const p = previewImport(name, maps);
		new Notice('Preview of “' + name + '”: ' + p.totalTopics + ' topics in ' + p.maps.length + (p.maps.length === 1 ? ' map' : ' maps') + '. Importing is part of Mapwise Pro (' + PRICE_LABEL + ' once). Nothing was imported.');
		new ProPreviewModal(this.app, this, 'Pro import preview', [
			'“' + name + '” holds ' + p.totalTopics + ' topics in ' + p.maps.length + (p.maps.length === 1 ? ' map.' : ' maps.'),
			'Importing into notes is part of Mapwise Pro (' + PRICE_LABEL + ' once). Nothing was imported.',
		], p.maps.map((m) => ({
			title: m.title + ' · ' + m.topics + ' topics',
			body: (m.sample.length ? m.sample.join('\n') : '(no child topics)') + (m.notes || m.tasks ? '\n\n' + m.notes + ' notes, ' + m.tasks + ' tasks' : ''),
		}))).open();
	}

	async save(dir: string, name: string, data: string | Uint8Array): Promise<TFile> {
		if (dir) await this.ensureFolder(dir);
		const base = normalizePath((dir ? dir + '/' : '') + name);
		let path = base;
		const dot = base.lastIndexOf('.');
		for (let i = 1; this.app.vault.getAbstractFileByPath(path); i++) path = base.slice(0, dot) + ' ' + i + base.slice(dot);
		const f = typeof data === 'string' ? await this.app.vault.create(path, data) : await this.app.vault.createBinary(path, toBuffer(data));
		new Notice('Saved “' + path + '”.');
		return f;
	}
	async ensureFolder(path: string) {
		let current = '';
		for (const part of normalizePath(path).split('/')) {
			current = current ? current + '/' + part : part;
			const existing = this.app.vault.getAbstractFileByPath(current);
			if (!existing) await this.app.vault.createFolder(current);
			else if (!(existing instanceof TFolder)) throw new Error('“' + current + '” is a file, so it can\'t be used as a folder.');
		}
	}
	async loadSettings() {
		const raw = ((await this.loadData()) ?? {}) as Partial<Settings>;
		this.settings = { ...DEFAULTS, ...raw, license: { ...EMPTY_LICENSE, ...(raw.license ?? {}) } };
		this.keyStore = selectKeyStore(this.app);
		this.settings.license.key = this.keyStore.load(this.settings.license.key);
	}
	async saveSettings() {
		await this.saveData({ ...this.settings, license: { ...this.settings.license, key: this.keyStore.keyForDataJson(this.settings.license.key) } });
		for (const v of this.views()) void v.refresh();
	}
}

/** Renders SVG to PNG with the browser canvas (desktop and mobile). */
async function svgToPng(svg: string, w: number, h: number, scale: number): Promise<Uint8Array> {
	const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
	try {
		const img = new Image();
		await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Could not draw the map.')); img.src = url; });
		const c = createFragment().createEl('canvas'); // detached canvas, drawn off-screen
		const s = Math.min(scale, 16000 / Math.max(w, h));
		c.width = Math.ceil(w * s); c.height = Math.ceil(h * s);
		const ctx = c.getContext('2d');
		if (!ctx) throw new Error('Could not draw the map.');
		ctx.scale(s, s); ctx.drawImage(img, 0, 0);
		const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
		if (!blob) throw new Error('Could not draw the map.');
		return new Uint8Array(await blob.arrayBuffer());
	} finally { URL.revokeObjectURL(url); }
}

interface Row { name: string; desc?: string; visible?: () => boolean; build?: (st: Setting) => unknown }
interface Section { heading?: string; rows: Row[] }

class MapwiseSettingTab extends PluginSettingTab {
	private buyGate: BuyGate | null = null;
	private consent: ConsentState | null = null;
	private keyDraft = '';
	constructor(app: App, private plugin: MapwisePlugin) { super(app, plugin); }
	hide(): void { this.buyGate = null; this.consent = null; }
	private refresh(): void { if (requireApiVersion('1.13.0')) this.update(); else this.renderLegacy(); }

	private proRows(): Row[] {
		const lic = this.plugin.license;
		const pro = lic.isPro();
		const rows: Row[] = [];
		const status = pro ? 'Pro is active. Works offline for ' + lic.graceDaysLeft() + ' more day' + (lic.graceDaysLeft() === 1 ? '' : 's') + '.'
			: lic.state.status === 'invalid' ? 'Pro is locked: this key isn\'t active.' : 'You\'re on the free version. The mind map view, the mapwise code block and SVG/PNG export are free.';
		rows.push({ name: 'Status', desc: lic.state.message ? status + ' ' + lic.state.message : status,
			build: () => { if (!CHECKOUT_READY || pro) return; const gate = this.buyGate ?? (this.buyGate = new BuyGate(obsidianHttpGetJson)); void gate.ensure(() => this.refresh()); } });
		const gateState = () => this.buyGate?.current ?? 'unknown';
		const buyRows: Row[] = [
			{ name: 'Mapwise Pro', desc: 'Adds ' + PRO_SUMMARY + '. ' + PRICE_LABEL + ' once. Not on sale yet.', visible: () => !pro && !CHECKOUT_READY },
			{ name: 'Checking region…', visible: () => CHECKOUT_READY && !pro && gateState() === 'unknown' },
			{ name: 'Mapwise Pro', desc: 'Couldn\'t check your region. Reopen settings later to try again.', visible: () => CHECKOUT_READY && !pro && gateState() === 'error' },
			{ name: 'Get Mapwise Pro', desc: 'Adds ' + PRO_SUMMARY + '. ' + PRICE_LABEL + ' once (plus tax), all future updates, 5 devices, 14-day refund; not sold in Japan.',
				visible: () => CHECKOUT_READY && !pro && gateState() === 'show',
				build: (st) => {
					st.infoEl.querySelectorAll('.iw-consent-block').forEach((e) => e.remove());
					const consent = this.consent = new ConsentState();
					const { block } = buildConsentBlock(st.infoEl, consent, () => openCheckoutIfConsented(consent, CHECKOUT_URL, (u) => { if (!CHECKOUT_READY) { new Notice('Mapwise Pro is not on sale yet.'); return; } window.open(u); }), (u) => { window.open(u); });
					return () => block.remove();
				} },
		];
		const keyFirst = !!lic.state.key;
		if (!keyFirst) rows.push(...buyRows);
		rows.push({ name: 'This device', visible: () => !!lic.state.key, desc: 'Device code ' + this.plugin.deviceCode + '. In the Polar customer portal this device is listed as "' + this.plugin.deviceLabel + '".' });
		this.keyDraft = lic.state.key;
		rows.push({ name: 'License key',
			desc: (this.plugin.keyStore.kind === 'keychain' ? 'Kept in Obsidian Keychain, not in your vault. ' : 'Your Obsidian version has no Keychain, so the key is kept in plain text in this plugin\'s data.json. Update Obsidian to 1.11.4 or later to keep it in Keychain. ')
				+ 'Sent only to Polar (api.polar.sh) when you press Activate, then at most once a day.',
			build: (st) => st
				.addText((t) => { t.inputEl.type = 'password'; t.setPlaceholder('License key').setValue(this.keyDraft).onChange((v) => { this.keyDraft = v.trim(); }); })
				.addButton((b) => b.setButtonText('Activate').setCta().onClick(async () => { if (!this.keyDraft) { new Notice('Paste your license key first.'); return; } b.setDisabled(true); await lic.activate(this.keyDraft, this.plugin.deviceLabel); this.refresh(); }))
				.addButton((b) => b.setButtonText('Remove').onClick(async () => { await lic.clear(); this.refresh(); })) });
		if (keyFirst) rows.push(...buyRows);
		return rows;
	}

	private sections(): Section[] {
		const s = this.plugin.settings;
		const save = () => this.plugin.saveSettings();
		const general: Row[] = [
			{ name: 'Open the mind map', desc: 'Shows the current note as a mind map beside it. It follows the note you are editing.', build: (st) => st.addButton((b) => b.setButtonText('Open').onClick(() => { void this.plugin.openMap(); })) },
			{ name: 'Hide tags', desc: 'Removes #tags from topic labels.', build: (st) => st.addToggle((t) => t.setValue(s.hideTags).onChange(async (v) => { s.hideTags = v; await save(); })) },
			{ name: 'Show paragraphs', desc: 'Off: only headings and list items become topics. On: plain paragraphs and quotes too (shortened).', build: (st) => st.addToggle((t) => t.setValue(s.includeParagraphs).onChange(async (v) => { s.includeParagraphs = v; await save(); })) },
			{ name: 'Topic width', desc: 'Longer labels wrap at this width, in pixels.', build: (st) => st.addSlider((sl) => sl.setLimits(140, 480, 20).setValue(s.maxWidth).onChange(async (v) => { s.maxWidth = v; await save(); })) },
			{ name: 'Text size', build: (st) => st.addSlider((sl) => sl.setLimits(11, 20, 1).setValue(s.fontSize).onChange(async (v) => { s.fontSize = v; await save(); })) },
			{ name: 'Image export colours', build: (st) => st.addDropdown((d) => d.addOption('light', 'Light').addOption('dark', 'Dark').setValue(s.exportTheme).onChange(async (v) => { s.exportTheme = v as 'light' | 'dark'; await save(); })) },
			{ name: 'Folder for imported maps', desc: 'Pro imports create notes here.', build: (st) => st.addText((t) => t.setValue(s.importFolder).onChange(async (v) => { s.importFolder = v.trim(); await save(); })) },
		];
		const more: Row[] = MORE_PLUGINS.map((p) => ({ name: p.name, desc: p.desc, build: (st: Setting) => st.addButton((b) => b.setButtonText('View').onClick(() => { window.open('obsidian://show-plugin?id=' + p.id); })) }));
		return [{ rows: general }, { heading: 'Pro', rows: this.proRows() }, { heading: 'More from Smallbench Labs', rows: more }];
	}
	private static fill(st: Setting, r: Row): void | (() => void) { st.setName(r.name); if (r.desc) st.setDesc(r.desc); const c = r.build?.(st); return typeof c === 'function' ? c as () => void : undefined; }
	getSettingDefinitions(): SettingDefinitionItem[] {
		return this.sections().map((sec): SettingDefinitionGroup => ({ type: 'group', heading: sec.heading, items: sec.rows.map((r) => ({ name: r.name, desc: r.desc, visible: r.visible, render: (st: Setting) => MapwiseSettingTab.fill(st, r) })) }));
	}
	display(): void { this.renderLegacy(); }
	private renderLegacy(): void {
		const { containerEl: el } = this;
		el.empty(); el.addClass('mapwise-settings');
		for (const sec of this.sections()) { if (sec.heading) new Setting(el).setName(sec.heading).setHeading(); for (const r of sec.rows) if (!r.visible || r.visible()) MapwiseSettingTab.fill(new Setting(el), r); }
	}
}

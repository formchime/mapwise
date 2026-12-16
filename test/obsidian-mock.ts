/* Minimal stand-in for the obsidian module, enough to drive MapwisePlugin in Node. */
export class TAbstractFile { path = ''; name = ''; parent: TFolder | null = null; }
export class TFile extends TAbstractFile {
	basename = ''; extension = ''; stat = { mtime: 0, ctime: 0, size: 0 };
	data: string | ArrayBuffer = '';
}
export class TFolder extends TAbstractFile { children: TAbstractFile[] = []; isRoot() { return this.path === '/' || this.path === ''; } }
const split = (p: string) => { const n = p.split('/').pop() ?? p; const i = n.lastIndexOf('.'); return { name: n, base: i > 0 ? n.slice(0, i) : n, ext: i > 0 ? n.slice(i + 1) : '' }; };
const parentPath = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export class Vault {
	files = new Map<string, TAbstractFile>();
	root = Object.assign(new TFolder(), { path: '/', name: '' });
	getName() { return 'TestVault'; }
	getAbstractFileByPath(p: string) { return this.files.get(p) ?? null; }
	getFiles() { return [...this.files.values()].filter((f): f is TFile => f instanceof TFile); }
	private attach(f: TAbstractFile) {
		const pp = parentPath(f.path);
		const parent = pp ? this.files.get(pp) : this.root;
		if (parent instanceof TFolder) { parent.children.push(f); f.parent = parent; }
	}
	private add(p: string, data: string | ArrayBuffer) {
		if (this.files.has(p)) throw new Error('File already exists: ' + p);
		const pp = parentPath(p);
		if (pp && !(this.files.get(pp) instanceof TFolder)) throw new Error('Parent folder missing: ' + p);
		const f = new TFile(); const s = split(p);
		f.path = p; f.name = s.name; f.basename = s.base; f.extension = s.ext; f.data = data; this.files.set(p, f); this.attach(f); return f;
	}
	async create(p: string, data: string) { return this.add(p, data); }
	async createBinary(p: string, data: ArrayBuffer) { return this.add(p, data); }
	async createFolder(p: string) { if (this.files.has(p)) throw new Error('Folder exists: ' + p); const f = new TFolder(); f.path = p; f.name = split(p).name; this.files.set(p, f); this.attach(f); }
	async readBinary(f: TFile) { return f.data as ArrayBuffer; }
	async cachedRead(f: TFile) { return f.data as string; }
	async modify(f: TFile, data: string) { f.data = data; }
	on() { return {}; }
}
/* Tiny YAML for flat frontmatter as written by Sheetwise (scalars only). */
export function parseFm(text: string): { fm: Record<string, unknown>; body: string } {
	const m = /^---\n([\s\S]*?)\n?---\n?/.exec(text);
	if (!m) return { fm: {}, body: text };
	const fm: Record<string, unknown> = {};
	for (const line of m[1].split('\n')) {
		if (!line.trim()) continue;
		const mm = /^("(?:[^"\\]|\\.)*"|[^:]+):\s?(.*)$/.exec(line);
		if (!mm) throw new Error('bad yaml line ' + line);
		const k = mm[1].startsWith('"') ? JSON.parse(mm[1]) as string : mm[1].trim();
		const v = mm[2].trim();
		fm[k] = v === '' ? null : v.startsWith('"') ? JSON.parse(v) as string : v === 'true' ? true : v === 'false' ? false : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
	}
	return { fm, body: text.slice(m[0].length) };
}
function dumpFm(fm: Record<string, unknown>): string {
	return '---\n' + Object.entries(fm).map(([k, v]) => (/^[\w -]+$/.test(k) ? k : JSON.stringify(k)) + ':' + (v === null || v === undefined ? '' : ' ' + (typeof v === 'string' && !/^\d{4}-\d\d-\d\d/.test(v) ? JSON.stringify(v) : String(v as string)))).join('\n') + '\n---\n';
}
export class MetadataCache {
	constructor(private vault: Vault) {}
	getFileCache(f: TFile) { if (typeof f.data !== 'string') return null; const { fm } = parseFm(f.data); return { frontmatter: Object.keys(fm).length ? fm : undefined }; }
}
export class FileManager {
	constructor(private vault: Vault) {}
	async processFrontMatter(f: TFile, fn: (fm: Record<string, unknown>) => void) {
		const { fm, body } = parseFm(f.data as string);
		fn(fm);
		f.data = dumpFm(fm) + body;
	}
}
export class MarkdownView { editor: unknown; file: TFile | null = null; }
export class App {
	vault = new Vault(); fileManager = new FileManager(this.vault); metadataCache = new MetadataCache(this.vault);
	opened: string[] = [];
	activeView: MarkdownView | null = null;
	activeFile: TFile | null = null;
	setting = { opened: 0, open: () => { this.setting.opened++; }, openTabById: () => {} };
	workspace = { on: () => ({}), onLayoutReady: () => {}, getActiveFile: () => this.activeFile, getActiveViewOfType: () => this.activeView, getLeavesOfType: () => [] as unknown[], revealLeaf: async () => {}, setActiveLeaf: () => {}, getLeaf: () => ({ setViewState: async () => {}, view: null, openFile: async (f: TFile) => { this.opened.push(f.path); } }) };
}
export class Plugin {
	commands: Array<{ id: string; name: string }> = [];
	events: unknown[] = [];
	data: unknown = null;
	manifest = { id: 'mapwise' };
	views: string[] = []; blocks: string[] = [];
	registerView(t: string) { this.views.push(t); }
	registerMarkdownCodeBlockProcessor(l: string) { this.blocks.push(l); }
	constructor(public app: App, manifest?: unknown) { if (manifest) this.manifest = manifest as { id: string }; }
	addRibbonIcon() { return {}; }
	addCommand(c: { id: string; name: string }) { this.commands.push(c); return c; }
	registerEvent(e: unknown) { this.events.push(e); }
	addSettingTab() {}
	async loadData() { return this.data; }
	async saveData(d: unknown) { this.data = d; }
}
export const notices: string[] = [];
export class Notice { constructor(m: string) { notices.push(m); } setMessage(m: string) { notices.push(m); return this; } hide() {} }
export class Modal { contentEl = {}; get doc() { return {}; } constructor(public app: App) {} open() {} close() {} setTitle(_t: string) { return this; } }
export class FuzzySuggestModal<T> extends Modal { setPlaceholder() {} setInstructions() {} renderSuggestion(_m: T, _e: unknown) {} }
export class PluginSettingTab { containerEl = {}; constructor(public app: App, public plugin: unknown) {} update() {} }
export class Setting {}
export class ButtonComponent {}
export class Menu {}
export class ItemView { containerEl = {}; constructor(public leaf: unknown) {} }
export class WorkspaceLeaf {}
export function debounce<T extends unknown[]>(fn: (...a: T) => void) { return fn; }
export type Editor = unknown;
export const Platform = { isMobile: false, isDesktop: true, isMacOS: false, isWin: false, isLinux: true, isIosApp: false, isAndroidApp: false };
export function normalizePath(p: string) { return p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '') || '/'; }
export async function requestUrl() { throw new Error('network is not allowed in tests'); }
export function requireApiVersion() { return true; }
export type FuzzyMatch<T> = { item: T };
export type SettingDefinitionGroup = unknown;
export type SettingDefinitionItem = unknown;

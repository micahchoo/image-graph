import {TextFileView, TFile, TFolder, getLinkpath, type App, type EventRef} from 'obsidian';
import type {ImageRecord} from './types';
import {idsByPath} from './catalog';
import {readBoard, type Board} from './board';

export const isBoard = (file: unknown): file is TFile => file instanceof TFile && file.extension.toLowerCase() === 'canvas';

/** One Canvas while a window asks about it. It is read again when it changes, and nothing here writes. */
export class BoardReading {
 /** The last state that could be read. */ board: Board | null = null;
 trouble: 'gone' | 'broken' | null = null;
 private text: string | null = null; private of: readonly ImageRecord[] | null = null;
 private turn = 0;
 private readonly events: EventRef[];
 constructor(private readonly app: App, public path: string, private readonly images: () => readonly ImageRecord[], private readonly heard: () => void) {
  const {vault} = app;
  this.events = [
   vault.on('modify', file => { if (file.path === this.path) void this.read(false); }),
   vault.on('create', file => { if (file.path === this.path) void this.read(false); }),
   vault.on('delete', file => { if (file.path === this.path || file instanceof TFolder && this.path.startsWith(`${file.path}/`)) { this.turn++; this.trouble = 'gone'; this.heard(); } }),
   vault.on('rename', (file, old) => { if (this.path === old || this.path.startsWith(`${old}/`)) { this.path = file.path + this.path.slice(old.length); this.heard(); } }),
  ];
  void this.read(true);
 }
 close(): void { this.turn++; for (const event of this.events) this.app.vault.offref(event); }
 /** Images came, went or got another name. */
 look(): void { if (this.text !== null && this.images() !== this.of) this.parse(); }

 /** Obsidian writes a Canvas some seconds after the last change, so an open one is asked first. */
 private live(): string | null {
  for (const {view} of this.app.workspace.getLeavesOfType('canvas')) if (view instanceof TextFileView && view.file?.path === this.path) { const text = view.getViewData(); if (/"nodes"\s*:\s*\[\s*\{/.test(text)) return text; }
  return null;
 }
 private async read(first: boolean): Promise<void> {
  const turn = ++this.turn, file = this.app.vault.getAbstractFileByPath(this.path);
  if (!(file instanceof TFile)) { this.trouble = 'gone'; this.heard(); return; }
  let text: string; try { text = first && this.live() || await this.app.vault.read(file); } catch { text = '{'; }
  if (turn !== this.turn) return;
  // Many programs empty a file before they write it. What the window shows stays until the text comes.
  if (this.text && !text.trim()) return;
  this.text = text; this.parse(); this.heard();
 }
 private parse(): void {
  const {vault, metadataCache} = this.app, images = this.images(), here = images.filter(({missing}) => !missing), byPath = idsByPath(here), known = new Set(here.map(({id}) => id)); this.of = images;
  const image = (path: string): string | undefined => {
   const id = byPath.get(path); if (id !== undefined) return id;
   const file = vault.getAbstractFileByPath(path), about: unknown = file instanceof TFile && file.extension === 'md' ? metadataCache.getFileCache(file)?.frontmatter?.image_graph_id : undefined;
   return typeof about === 'string' && known.has(about) ? about : undefined;
  };
  const leads = (link: string): string | undefined => { let path = link; try { path = decodeURI(link); } catch { /* It is no address, so it is a name. */ } return metadataCache.getFirstLinkpathDest(getLinkpath(path), this.path)?.path; };
  try { this.board = readBoard(this.text ?? '', {image, leads, there: path => vault.getAbstractFileByPath(path) instanceof TFile}); this.trouble = null; } catch { this.trouble = 'broken'; }
 }
}

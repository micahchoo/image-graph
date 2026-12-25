import {Modal, type App} from 'obsidian';
import type {GraphHost, ImageRecord} from './types';
import {baseName} from './links';
import {reasonOf, say} from './say';
import {pairKey} from './suggestions';
import {drawThumb} from './thumb';
import {ignoreHeld} from './dom';
import type {TwinGroup} from './twin-groups';

type Host = Pick<GraphHost, 'getSnapshot' | 'thumbnail' | 'imageFacts' | 'openImage' | 'twins'>;
const MOST = 6, PIXELS = 1024;
const sizeText = (bytes: number): string => bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3)).toLocaleString()} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
const count = (n: number, one: string): string => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

/** Copies of one picture side by side, large, with what a person needs to choose between them. It only shows. */
export class CompareModal extends Modal {
 constructor(app: App, private readonly host: Host, private readonly group: TwinGroup, private readonly closed: () => void, private readonly left: () => void) { super(app); }
 onOpen(): void {
  const {contentEl, host, group} = this, snapshot = host.getSnapshot(), images = group.images.slice(0, MOST).flatMap(id => snapshot.images.find(image => image.id === id) ?? []);
  this.modalEl.addClass('image-graph-compare'); ignoreHeld(this.modalEl); this.titleEl.setText('Compare');
  const sheet = contentEl.createDiv({cls: 'image-graph-compare-sheet'});
  for (const image of images) this.show(sheet, image, snapshot.edges.filter(({source, target}) => source.imageId === image.id || target.imageId === image.id).length);
  if (group.images.length > MOST) contentEl.createEl('p', {cls: 'image-graph-name-hint', text: `The first ${MOST} of ${group.images.length.toLocaleString()} are here.`});
  if (images.some(image => this.framesOn(image.id).length)) contentEl.createEl('p', {cls: 'image-graph-name-hint', text: 'A frame shows where a part is in the larger image.'});
  const buttons = contentEl.createDiv({cls: 'image-graph-suggest-buttons'}), open = buttons.createEl('button', {text: images.length === 2 ? 'Open both' : `Open all ${images.length}`, cls: 'mod-cta'});
  open.onclick = () => { open.disabled = true; this.close(); this.left(); void (async () => { for (const image of images) await host.openImage(image.id); })().catch((error: unknown) => say(`Image Graph: ${reasonOf(error)}`)); };
  buttons.createEl('button', {text: 'Back'}).onclick = () => this.close();
 }
 onClose(): void { this.contentEl.empty(); this.closed(); }
 private framesOn(id: string): Array<{x: number; y: number; width: number; height: number}> {
  const key = new Set(this.group.links.map(({a, b}) => pairKey(a, b)));
  return this.host.twins.twins().flatMap(({a, b, verdict}) => verdict.kind === 'part' && (verdict.inner === 'a' ? b : a) === id && key.has(pairKey(a, b)) ? [verdict.frame] : []);
 }
 private show(sheet: HTMLElement, image: ImageRecord, lines: number): void {
  const el = sheet.createDiv({cls: 'image-graph-compare-one'}), facts = this.host.imageFacts(image), frames = this.framesOn(image.id), side = String(PIXELS), canvas = el.createEl('canvas', {attr: {width: side, height: side, 'aria-hidden': 'true'}});
  drawThumb(canvas, ready => this.host.thumbnail(image, ready, PIXELS), (context, x, y, width, height) => {
   if (!frames.length) return;
   context.lineWidth = PIXELS / 128; context.strokeStyle = canvas.win.getComputedStyle(canvas).getPropertyValue('color'); for (const frame of frames) context.strokeRect(x + frame.x * width, y + frame.y * height, frame.width * width, frame.height * height);
  });
  el.createDiv({cls: 'image-graph-suggest-title', text: baseName(image.path)});
  const list = el.createEl('dl', {cls: 'image-graph-compare-facts'}), row = (name: string, text: string) => { list.createEl('dt', {text: name}); list.createEl('dd', {text}); };
  row('Folder', image.path.includes('/') ? image.path.slice(0, image.path.lastIndexOf('/')) : 'top of the vault');
  if (facts) { const {pixels, bytes, changed, notes} = facts; row('Pixels', pixels ? `${pixels.width} × ${pixels.height}` : 'not known'); row('File', `${image.path.split('.').pop()?.toUpperCase() ?? ''}, ${sizeText(bytes)}`); row('Changed', new Date(changed).toLocaleDateString()); row('Used', `${count(notes, 'note')}, ${count(lines, 'connection')}`); }
 }
}

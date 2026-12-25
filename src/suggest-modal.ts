import {Menu, Modal, setIcon, type App} from 'obsidian';
import type {GraphHost, ImageRecord, PairWish} from './types';
import {baseName} from './links';
import {relationNames} from './traversal';
import {reasonOf, say} from './say';
import {answer, folderOf, largeText, placeText, suggest, type Pair, type Place} from './suggestions';
import {drawThumb} from './thumb';

/** As many as a person can look at before they decide. */
const PAGE = 12;
/** What a line is called when nobody says it better. */
export const SAME_NOTE = 'same note';
/** New rows come under a still pointer. A second click of a double click must not decide about them. */
const STILL_MS = 600;
const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : more}`;
const folderName = (folder: string): string => folder ? `the folder “${folder}”` : 'the notes in no folder';

type Host = Pick<GraphHost, 'getSnapshot' | 'subscribe' | 'thumbnail' | 'noteImages' | 'refusals' | 'connectPairs' | 'undo' | 'nextStep' | 'damagedFiles'>;
interface Row {place: Place; el: HTMLElement; tick: HTMLInputElement; out: Set<string>}

/** Places in notes that show images together, a page at a time. A tick is a yes, and nothing is written before a button is pressed. */
export class SuggestModal extends Modal {
 private view: 'open' | 'refused' = 'open';
 private rows: Row[] = [];
 private drawn = '';
 private images = new Map<string, ImageRecord>();
 private busy = false;
 /** The refusals of every device were read. Before that, a place could be shown that somebody refused. */
 private told = false;
 private still: number | undefined;
 private stops: Array<() => void> = [];
 private lead!: HTMLElement; private list!: HTMLElement; private field!: HTMLElement; private relation!: HTMLInputElement; private known!: HTMLElement;
 private problem!: HTMLElement; private yes!: HTMLButtonElement; private no!: HTMLButtonElement; private other!: HTMLButtonElement; private large!: HTMLElement;
 constructor(app: App, private readonly host: Host, private readonly closed: () => void) { super(app); }

 onOpen(): void {
  const {contentEl, host} = this; this.modalEl.addClass('image-graph-suggest'); this.titleEl.setText('Suggested connections');
  this.lead = contentEl.createEl('p', {cls: 'image-graph-suggest-lead', attr: {role: 'status'}});
  this.list = contentEl.createDiv({cls: 'image-graph-suggest-list', attr: {role: 'list'}});
  const foot = contentEl.createDiv({cls: 'image-graph-suggest-foot'});
  this.field = foot.createEl('label', {cls: 'image-graph-many-field'}); this.field.createSpan({text: 'Relation'});
  this.relation = this.field.createEl('input', {type: 'text', attr: {autocomplete: 'off', enterkeyhint: 'done', list: 'image-graph-suggest-relations', placeholder: SAME_NOTE}});
  this.known = foot.createEl('datalist', {attr: {id: 'image-graph-suggest-relations'}});
  this.problem = foot.createDiv({cls: 'image-graph-name-problem', attr: {role: 'alert'}});
  const buttons = foot.createDiv({cls: 'image-graph-suggest-buttons'});
  this.yes = buttons.createEl('button', {cls: 'mod-cta'}); this.no = buttons.createEl('button'); this.other = buttons.createEl('button', {cls: 'image-graph-suggest-other'});
  this.large = foot.createEl('p', {cls: 'image-graph-name-hint'});
  this.yes.onclick = event => this.press(event, () => this.view === 'open' ? this.connect() : this.askAgain());
  this.no.onclick = event => this.press(event, () => this.refuse());
  this.other.onclick = () => { this.view = this.view === 'open' ? 'refused' : 'open'; this.rows = []; this.paint(); this.settle(); };
  // The Enter that ends a word in an input method is not an answer, and neither is a key that is held.
  this.relation.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing && !event.repeat) { event.preventDefault(); this.yes.click(); } };
  this.relation.oninput = () => this.words();
  this.stops = [host.noteImages.use(() => this.paint()), host.subscribe(() => this.paint()), host.refusals.subscribe(() => this.paint())];
  this.paint(); void host.refusals.load().finally(() => { this.told = true; this.paint(); });
 }
 onClose(): void { for (const stop of this.stops) stop(); this.stops = []; this.contentEl.win.clearTimeout(this.still); this.contentEl.empty(); this.closed(); }

 /** What there is to decide, or what was refused, from the graph as it is at this moment. */
 private places(): Place[] {
  const {refusals, noteImages} = this.host, found = this.told ? noteImages.now?.places ?? [] : [];
  return suggest(found, this.host.getSnapshot().edges, this.view === 'open' ? refusals.refused : (a, b) => !refusals.refused(a, b), refusals.leftOut);
 }
 /** Rows that a person is looking at stay where they are. Others come behind them when there is room. */
 paint(): void {
  if (!this.stops.length && this.drawn) return;
  const snapshot = this.host.getSnapshot(), places = this.places(), byKey = new Map(places.map(place => [place.key, place])), held = new Map(this.rows.map(row => [row.place.key, row]));
  this.images = new Map(snapshot.images.map(image => [image.id, image]));
  const page = this.rows.flatMap(({place}) => byKey.get(place.key) ?? []);
  for (const place of places) { if (page.length >= PAGE) break; if (!held.has(place.key)) page.push(place); }
  const folders = this.view === 'refused' ? this.host.refusals.folders() : [], drawn = JSON.stringify([this.view, page, folders]);
  if (drawn !== this.drawn) {
   const active = !this.rows.length || this.list.contains(this.list.doc.activeElement); this.drawn = drawn; this.list.empty();
   for (const folder of folders) this.folderRow(folder);
   this.rows = page.map(place => this.row(place, held.get(place.key)));
   if (active) this.focusRows();
  }
  this.known.empty(); for (const name of new Set([SAME_NOTE, ...relationNames(snapshot)])) this.known.createEl('option', {attr: {value: name}});
  this.tell(places); this.words();
 }
 private tell(places: readonly Place[]): void {
  const {noteImages, refusals} = this.host, notes = new Set(places.map(place => place.note)).size, refused = refusals.pairs(), left = refusals.folders().length;
  const late = noteImages.late ? ' Obsidian is still reading your notes, so more can come.' : '', damaged = this.host.damagedFiles().length ? ' A data file of the graph is damaged, so a connection in it can be asked about again.' : '';
  this.lead.setText(!noteImages.now || !this.told ? 'Reading your notes…'
   : this.view === 'refused' ? places.length ? `You refused ${many(places.length, 'place')}. Tick the ones to ask about again.` : left ? 'No single place is refused.' : 'Nothing is refused.'
   : places.length ? `${many(places.length, 'place')} in ${many(notes, 'note')} ${places.length === 1 ? 'shows' : 'show'} images together that no line connects. Tick the ones that belong together.${late}${damaged}`
   : `Nothing is left to decide. A place comes here when a note shows two to four images together that are not connected.${late}`);
  if (this.view === 'open' && places.length > 1) this.lead.createSpan({cls: 'image-graph-suggest-order', text: ' Images that stand side by side come first, then the notes you changed last.'});
  const hint = this.view === 'open' ? largeText(noteImages.now?.large ?? []) : ''; this.large.setText(hint); this.large.toggleClass('is-hidden', !hint);
  this.other.setText(this.view === 'open' ? 'See refused' : 'Back to the suggestions'); this.other.toggleClass('is-hidden', this.view === 'open' && !refused && !left);
 }

 private row(place: Place, held?: Row): Row {
  const el = this.list.createDiv({cls: 'image-graph-suggest-row', attr: {role: 'listitem'}}), label = el.createEl('label', {cls: 'image-graph-suggest-tick'});
  const tick = label.createEl('input', {type: 'checkbox'}), pictures = el.createDiv({cls: 'image-graph-suggest-pictures'}), row: Row = {place, el, tick, out: new Set([...held?.out ?? []].filter(id => place.images.includes(id)))};
  const single = this.view === 'open' && place.images.length > 2, title = place.heading ? `${baseName(place.note)} › ${place.heading}` : baseName(place.note), names = place.images.map(id => this.name(id));
  tick.checked = held?.tick.checked ?? false; tick.setAttribute('aria-label', `${title}: ${names.join(', ')}`); tick.onchange = () => { el.toggleClass('is-ticked', tick.checked); this.words(); };
  for (const id of place.images) {
   const image = this.images.get(id), picture = pictures.createEl(single ? 'button' : 'div', {cls: 'image-graph-suggest-picture'}), canvas = picture.createEl('canvas', {attr: {width: '144', height: '144', 'aria-hidden': 'true'}});
   if (image) drawThumb(canvas, ready => this.host.thumbnail(image, ready, 144));
   if (!single) { picture.onclick = () => tick.click(); continue; }
   const show = () => { const out = row.out.has(id); picture.toggleClass('is-out', out); picture.setAttribute('aria-pressed', String(!out)); picture.setAttribute('aria-label', out ? `Put “${this.name(id)}” back` : `Take “${this.name(id)}” out`); };
   picture.onclick = () => { if (!row.out.delete(id)) row.out.add(id); show(); this.words(); }; show();
  }
  const text = el.createDiv({cls: 'image-graph-suggest-text'}); text.onclick = () => tick.click();
  text.createDiv({cls: 'image-graph-suggest-title', text: title}); text.createDiv({cls: 'image-graph-suggest-sub', text: `${placeText(place)} · ${names.join(', ')}`});
  const more = el.createEl('button', {cls: 'clickable-icon image-graph-suggest-more', attr: {'aria-label': 'Actions for this note', 'aria-haspopup': 'menu'}}); setIcon(more, 'more-vertical');
  more.onclick = () => { const at = more.getBoundingClientRect(); this.menu(place, at); };
  el.toggleClass('is-ticked', tick.checked);
  return row;
 }
 private menu(place: Place, at: DOMRect): void {
  const menu = new Menu(), folder = folderOf(place.note);
  menu.addItem(item => item.setTitle(`Open the note “${baseName(place.note)}”`).setIcon('file-text').onClick(() => { this.close(); void this.app.workspace.openLinkText(place.note, '', true); }));
  if (this.view === 'open') menu.addItem(item => item.setTitle(`Leave out ${folderName(folder)}`).setIcon('folder-x').onClick(() => { void this.work(async () => {
   await this.host.refusals.leaveOut(folder); say(`${folderName(folder).replace(/^t/, 'T')} ${folder ? 'is' : 'are'} left out.`, {label: 'Put back', action: () => this.host.refusals.leaveOut(folder, false)});
  }); }));
  menu.showAtPosition({x: at.left, y: at.bottom}, this.contentEl.doc);
 }
 private folderRow(folder: string): void {
  const el = this.list.createDiv({cls: 'image-graph-suggest-row', attr: {role: 'listitem'}}); el.createDiv({cls: 'image-graph-suggest-text', text: `${folderName(folder).replace(/^t/, 'T')} ${folder ? 'is' : 'are'} left out.`});
  const back = el.createEl('button', {text: 'Ask again'}); back.onclick = event => this.press(event, () => this.host.refusals.leaveOut(folder, false));
 }
 private name(id: string): string { return baseName(this.images.get(id)?.path ?? 'unknown image'); }

 /** The ticked rows with what they would do. A row of which only one image stays makes no line. */
 private ticked(): Array<{row: Row; connect: Pair[]; refuse: Pair[]}> { return this.rows.filter(row => row.tick.checked).map(row => ({row, ...answer(row.place, row.out)})).filter(({connect}) => connect.length); }
 private get relationText(): string { return this.relation.value.trim() || SAME_NOTE; }
 /** The buttons say what they do now, with the number and the word. */
 private words(): void {
  const chosen = this.ticked(), rest = this.rows.length - chosen.length, lines = chosen.reduce((sum, {connect}) => sum + connect.length, 0), open = this.view === 'open', word = this.relationText;
  this.yes.setText(!open ? chosen.length ? `Ask again about ${many(chosen.length, 'place')}` : 'Ask again' : chosen.length ? `Connect ${many(chosen.length, 'place')} as “${word.length > 28 ? `${word.slice(0, 27)}…` : word}” (${many(lines, 'line')})` : 'Connect');
  this.no.setText(chosen.length ? `Refuse the other ${rest}` : rest === 1 ? 'Refuse this one' : `Refuse these ${rest}`);
  const wait = this.busy || this.still !== undefined; this.yes.disabled = wait || !chosen.length; this.no.disabled = wait || !rest;
  this.field.toggleClass('is-hidden', !open || !this.rows.length); this.no.toggleClass('is-hidden', !open || !rest); this.yes.toggleClass('is-hidden', !this.rows.length);
 }

 private press(event: MouseEvent, action: () => Promise<void>): void { if (event.detail > 1 || this.still !== undefined) return; void this.work(action); }
 private async work(action: () => Promise<void>): Promise<void> {
  if (this.busy) return;
  this.busy = true; this.problem.empty(); this.words();
  try { await action(); } catch (error) { this.problem.setText(reasonOf(error)); }
  finally { this.busy = false; if (this.stops.length) { this.settle(); this.paint(); } }
 }
 private settle(): void { this.contentEl.win.clearTimeout(this.still); this.still = this.contentEl.win.setTimeout(() => { this.still = undefined; this.words(); }, STILL_MS); this.words(); }
 private focusRows(): void { (this.rows[0]?.tick ?? this.other).focus({preventScroll: true}); }
 /** The rows that are decided go, and the list begins at its top again. */
 private decided(rows: readonly Row[]): void { this.rows = this.rows.filter(row => !rows.includes(row)); this.paint(); this.list.scrollTop = 0; this.focusRows(); }

 private async connect(): Promise<void> {
  const chosen = this.ticked(), {host} = this; if (!chosen.length) return;
  const relation = this.relationText, refuse = chosen.flatMap(item => item.refuse);
  const wishes: PairWish[] = chosen.flatMap(({row: {place}, connect}) => connect.map(pair => ({pair, properties: {relation, note: `[[${place.note.replace(/\.md$/, '')}]]`}})));
  this.yes.setText('Connecting…');
  const {made, had, gone} = await host.connectPairs(wishes), step = made ? host.nextStep('undo') : null;
  if (refuse.length) await host.refusals.refuse(refuse);
  this.decided(chosen.map(({row}) => row));
  say([made ? `Connected ${many(chosen.length, 'place')} with ${many(made, 'line')}.` : 'No line was made.', had ? `${many(had, 'pair')} had a line by then.` : '', gone ? `${many(gone, 'pair')} had an image that is not in the vault now.` : ''].filter(Boolean).join(' '),
   step ? {label: 'Undo', action: async () => { await host.undo(step.id); if (refuse.length) await host.refusals.refuse(refuse, false); }} : {});
 }
 private async refuse(): Promise<void> {
  const chosen = new Set(this.ticked().map(({row}) => row)), rows = this.rows.filter(row => !chosen.has(row)), pairs = rows.flatMap(({place}) => place.pairs), {refusals} = this.host; if (!rows.length) return;
  await refusals.refuse(pairs); this.decided(rows);
  say(`Refused ${many(rows.length, 'place')}.`, {label: 'Put back', action: () => refusals.refuse(pairs, false)});
 }
 private async askAgain(): Promise<void> { const chosen = this.ticked(); await this.host.refusals.refuse(chosen.flatMap(({connect}) => connect), false); this.decided(chosen.map(({row}) => row)); }
}

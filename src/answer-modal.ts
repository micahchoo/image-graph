import {Modal, setIcon, type App} from 'obsidian';
import type {GraphHost, ImageRecord, PairWish} from './types';
import {Lines} from './board';
import {baseName} from './links';
import {relationNames} from './traversal';
import {reasonOf, say} from './say';
import type {Pair} from './suggestions';
import {drawThumb} from './thumb';
import {ignoreHeld} from './dom';

/** As many as a person can look at before they decide. */
const PAGE = 12;
/** A row has room for so many pictures. The words name the others. */
const SHOWN = 6;
/** New rows come under a still pointer. A second click of a double click must not decide about them. */
const STILL_MS = 600;
export const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : more}`;

export const folderIn = (path: string): string => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : 'top of the vault';

export type AnswerHost = Pick<GraphHost, 'getSnapshot' | 'subscribe' | 'thumbnail' | 'refusals' | 'connectPairs' | 'undo' | 'nextStep'>;
/** Images that perhaps belong together. */
export interface Question {readonly key: string; readonly images: readonly string[]}
interface Row<Q> {item: Q; el: HTMLElement; tick: HTMLInputElement; out: Set<string>; /** It came with a tick. */ given: boolean; /** Why a tick makes fewer lines than the row has. */ note: HTMLElement}
interface Words {heading: string; /** What one row is called. */ row: string; /** Stands in the field when nobody has written a relation. */ relation: string;
 /** Stands there instead, when the word alone does not say what the field is for. */ hint?: string; /** How many rows stand at once. */ page?: number}
/** What an answer to a row does: lines, and refusals. */
export interface Answer<L> {connect: L[]; refuse: L[]}

/**
 * A list of questions, a page at a time: do these images belong together? A tick is a yes, a picture
 * can be taken out of a row, and nothing is written before a button is pressed. What is asked, and
 * what an answer writes, is for the window that extends this one. `L` is one line that a row can make.
 */
export abstract class AnswerModal<Q extends Question, H extends AnswerHost = AnswerHost, L = Pair> extends Modal {
 protected view: 'open' | 'refused' = 'open';
 private rows: Row<Q>[] = [];
 /** The rows as they were when the person went to look at the refused ones. */
 private left = new Map<string, Row<Q>>();
 private drawn = '';
 private names = '';
 private images = new Map<string, ImageRecord>();
 private busy = false;
 /** The refusals of every device were read. Before that, something could be shown that somebody refused. */
 protected told = false;
 private still: number | undefined;
 private stops: Array<() => void> = [];
 protected lead!: HTMLElement; protected list!: HTMLElement; private field!: HTMLElement; private relation!: HTMLInputElement; private known!: HTMLElement;
 private problem!: HTMLElement; private yes!: HTMLButtonElement; private no!: HTMLButtonElement; protected other!: HTMLButtonElement; protected hint!: HTMLElement;
 constructor(app: App, protected readonly host: H, private readonly words: Words, private readonly closed: () => void) { super(app); }

 /** What there is to decide now, or what was refused. */
 protected abstract questions(): Q[];
 /** Say in `lead`, `hint` and `other` how things are. */
 protected abstract tell(questions: readonly Q[]): void;
 protected abstract titleOf(question: Q): string;
 protected abstract textOf(question: Q): string;
 /** The buttons at the end of a row. */
 protected abstract doors(question: Q, el: HTMLElement): void;
 /** The lines and the refusals that a yes writes, when these images were taken out. */
 protected abstract answered(question: Q, out: ReadonlySet<string>): Answer<L>;
 protected abstract wish(question: Q, line: L, relation: string): PairWish;
 /** The word that the lines get, when it is one for all of them. `typed` is what the person wrote. */
 protected abstract word(questions: readonly Q[], typed: string): string;
 /** Whether a word in the field changes the lines of this row. */
 protected wantsWord(_question: Q): boolean { return true; }
 /** Whether the person has said yes already, so that the row comes with a tick. Never for a row that comes while they look. */
 protected sure(_question: Q): boolean { return false; }
 /** Lines were made of these, or taken back at once. */
 protected made(_lines: readonly L[], _yes: boolean): Promise<void> { return Promise.resolve(); }
 /** Whether a question is an earlier one that has got more images, so that its tick stays. */
 protected follows(_now: Q, _before: Q): boolean { return false; }
 protected abstract refuse(lines: readonly L[], no?: boolean): Promise<void>;
 /** What else to listen to. */
 protected abstract listen(): Array<() => void>;
 /** Rows that are not questions, above the others. */
 protected before(): string[] { return []; }
 protected beforeRow(_text: string): void { /* None. */ }
 /** And below them. The answer changes when they have to be drawn again. */
 protected after(): string[] { return []; }
 protected afterRow(_n: number): void { /* None. */ }

 onOpen(): void {
  const {contentEl, host, words} = this; this.modalEl.addClass('image-graph-suggest'); ignoreHeld(this.modalEl); this.titleEl.setText(words.heading);
  this.lead = contentEl.createEl('p', {cls: 'image-graph-suggest-lead', attr: {role: 'status'}});
  this.list = contentEl.createDiv({cls: 'image-graph-suggest-list', attr: {role: 'list'}});
  // What comes and goes stands here. The end of the list gives the room, so no row and no button moves under a pointer.
  this.hint = contentEl.createEl('p', {cls: 'image-graph-name-hint'});
  const foot = contentEl.createDiv({cls: 'image-graph-suggest-foot'});
  this.problem = foot.createDiv({cls: 'image-graph-name-problem', attr: {role: 'alert'}});
  this.field = foot.createEl('label', {cls: 'image-graph-many-field'}); this.field.createSpan({text: 'Relation'});
  this.relation = this.field.createEl('input', {type: 'text', attr: {autocomplete: 'off', enterkeyhint: 'done', list: 'image-graph-suggest-relations', placeholder: words.hint ?? words.relation}});
  this.known = foot.createEl('datalist', {attr: {id: 'image-graph-suggest-relations'}});
  const buttons = foot.createDiv({cls: 'image-graph-suggest-buttons'});
  this.yes = buttons.createEl('button', {cls: 'mod-cta'}); this.no = buttons.createEl('button'); this.other = buttons.createEl('button', {cls: 'image-graph-suggest-other'});
  this.yes.onclick = event => this.press(event, () => this.view === 'open' ? this.connectTicked() : this.askAgain());
  this.no.onclick = event => this.press(event, () => this.refuseOthers());
  this.other.onclick = () => { const open = this.view === 'open'; if (open) this.left = new Map(this.rows.map(row => [row.item.key, row])); this.view = open ? 'refused' : 'open'; this.rows = []; this.paint(); this.settle(); };
  // The Enter that ends a word in an input method is not an answer, and neither is a key that is held.
  this.relation.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing && !event.repeat) { event.preventDefault(); this.yes.click(); } };
  this.relation.oninput = () => this.label();
  this.stops = [host.subscribe(() => this.paint()), host.refusals.subscribe(() => this.paint()), ...this.listen()];
  this.paint(); void host.refusals.load().finally(() => { this.told = true; this.paint(); });
 }
 onClose(): void { for (const stop of this.stops) stop(); this.stops = []; this.contentEl.win.clearTimeout(this.still); this.contentEl.empty(); this.closed(); }

 /** Rows that a person is looking at stay where they are. Others come behind them when there is room. */
 protected paint(): void {
  if (!this.stops.length) return;
  const snapshot = this.host.getSnapshot(); this.images = new Map(snapshot.images.map(image => [image.id, image]));
  const questions = this.told ? this.questions() : [], byKey = new Map(questions.map(question => [question.key, question])), held = new Map<string, Row<Q>>();
  const page = this.rows.flatMap(row => { const now = byKey.get(row.item.key) ?? questions.find(question => !held.has(question.key) && this.follows(question, row.item)); if (!now || held.has(now.key)) return []; held.set(now.key, row); return [now]; });
  for (const question of questions) { if (page.length >= (this.words.page ?? PAGE)) break; if (!held.has(question.key)) page.push(question); }
  const before = this.before(), after = this.after(), drawn = JSON.stringify([this.view, before, after, page.map(item => [item.key, this.titleOf(item), this.textOf(item)])]);
  if (drawn !== this.drawn) {
   const back = this.place(held), first = !this.rows.length; this.drawn = drawn; this.list.empty();
   for (const text of before) this.beforeRow(text);
   this.rows = page.map(item => this.row(item, held.get(item.key) ?? (this.view === 'open' ? this.left.get(item.key) : undefined), first && this.view === 'open')); if (this.view === 'open') this.left.clear(); if (this.rows.length) this.modalEl.addClass('has-rows'); for (const n of after.keys()) this.afterRow(n);
   if (first && this.rows.some(({tick}) => tick.checked)) this.settle();
   if (back) back(); else if (first && this.contentEl.doc.activeElement !== this.relation) this.focusRows();
  } else for (const [n, item] of page.entries()) this.rows[n].item = item;
  const names = JSON.stringify([...new Set([this.words.relation, ...relationNames(snapshot)])]);
  if (names !== this.names) { this.names = names; this.known.empty(); for (const name of JSON.parse(names) as string[]) this.known.createEl('option', {attr: {value: name}}); }
  this.tell(questions); this.label();
 }
 /** Where the person is in the list. A sync can draw the rows again at any moment, and the answer puts them back. Null when they are not in it. */
 private place(held: ReadonlyMap<string, Row<Q>>): (() => void) | null {
  const {scrollTop} = this.list, active = this.list.doc.activeElement; if (!active || !this.list.contains(active)) return this.rows.length ? () => { this.list.scrollTop = scrollTop; } : null;
  const controls = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('input, button')], at = this.rows.findIndex(({el}) => el.contains(active)), was = this.rows[at], key = [...held].find(([, row]) => row === was)?.[0], which = at < 0 ? 0 : controls(this.rows[at].el).findIndex(control => control === active);
  // A row without a question has no key. Its words are the same after a redraw, or it is another row.
  const plain = () => [...this.list.querySelectorAll<HTMLElement>('.image-graph-suggest-plain')], words = at < 0 ? plain().find(el => el.contains(active))?.textContent : undefined;
  return () => {
   const row = this.rows.find(({item}) => item.key === key) ?? this.rows[Math.min(Math.max(at, 0), this.rows.length - 1)]; this.list.scrollTop = scrollTop;
   const same = words && plain().find(el => el.textContent === words)?.querySelector('button'); if (same) { same.focus({preventScroll: true}); return; }
   if (row) (row.item.key === key && controls(row.el)[which] || row.tick).focus({preventScroll: true}); else this.other.focus({preventScroll: true});
  };
 }

 private row(item: Q, held: Row<Q> | undefined, fresh: boolean): Row<Q> {
  const el = this.list.createDiv({cls: 'image-graph-suggest-row', attr: {role: 'listitem'}}), label = el.createEl('label', {cls: 'image-graph-suggest-tick'});
  const tick = label.createEl('input', {type: 'checkbox'}), pictures = el.createDiv({cls: 'image-graph-suggest-pictures'}), row: Row<Q> = {item, el, tick, out: new Set([...held?.out ?? []].filter(id => item.images.includes(id))), given: held?.given ?? (fresh && this.sure(item)), note: el.createSpan()};
  const single = this.view === 'open' && item.images.length > 2, title = this.titleOf(item);
  tick.checked = held?.tick.checked ?? row.given; tick.setAttribute('aria-label', `${title}: ${this.textOf(item)}`); tick.onchange = () => { el.toggleClass('is-ticked', tick.checked); this.label(); };
  for (const id of item.images.slice(0, SHOWN)) {
   const image = this.images.get(id), picture = pictures.createEl(single ? 'button' : 'div', {cls: 'image-graph-suggest-picture'}), canvas = picture.createEl('canvas', {attr: {width: '144', height: '144', 'aria-hidden': 'true'}});
   if (image) drawThumb(canvas, ready => this.host.thumbnail(image, ready, 144));
   if (!single) { picture.onclick = () => tick.click(); continue; }
   const show = () => { const out = row.out.has(id); picture.toggleClass('is-out', out); picture.setAttribute('aria-pressed', String(!out)); picture.setAttribute('aria-label', out ? `Put “${this.name(id)}” back` : `Take “${this.name(id)}” out`); };
   picture.onclick = () => { if (!row.out.delete(id)) row.out.add(id); show(); this.label(); }; show();
  }
  const text = el.createDiv({cls: 'image-graph-suggest-text'}); text.onclick = () => tick.click();
  text.createDiv({cls: 'image-graph-suggest-title', text: title}); text.createDiv({cls: 'image-graph-suggest-sub', text: this.textOf(item)}).append(row.note);
  this.doors(item, el); el.toggleClass('is-ticked', tick.checked);
  return row;
 }
 /** A button with a picture at the end of a row. */
 protected door(el: HTMLElement, icon: string, label: string, press: (at: DOMRect) => void, menu = false): void {
  const button = el.createEl('button', {cls: 'clickable-icon image-graph-suggest-more', attr: {'aria-label': label, ...(menu ? {'aria-haspopup': 'menu'} : {})}}); setIcon(button, icon); button.onclick = () => press(button.getBoundingClientRect());
 }
 protected image(id: string): ImageRecord | undefined { return this.images.get(id); }
 protected name(id: string): string { return baseName(this.images.get(id)?.path ?? 'unknown image'); }
 /** The names of images that stand together. Two with the same name get their folders. */
 protected namesOf(ids: readonly string[]): (id: string) => string { return id => { const name = this.name(id), path = this.images.get(id)?.path; return path !== undefined && ids.some(other => other !== id && this.name(other) === name) ? `${name} (${folderIn(path)})` : name; }; }
 /** Whether each row that a person has said yes to already came with a tick. */
 protected get given(): boolean { const sure = this.rows.filter(({item}) => this.sure(item)); return sure.length > 0 && sure.every(({given}) => given); }

 /** The ticked rows with what they would do. A row of which only one image stays makes no line. */
 private ticked(): Array<{row: Row<Q>} & Answer<L>> { return this.rows.filter(row => row.tick.checked).map(row => ({row, ...this.answered(row.item, row.out)})).filter(({connect}) => connect.length); }
 /** The lines that come of these rows, counted as the store will make them. A line that a row above makes already is not made twice. */
 private planned(chosen: ReadonlyArray<{row: Row<Q>} & Answer<L>>): Array<{row: Row<Q>; all: number; wishes: PairWish[]}> {
  const typed = this.relation.value.trim(), rows = chosen.map(({row, connect}) => ({row, wishes: connect.map(line => this.wish(row.item, line, typed))})), ends = new Set(rows.flatMap(({wishes}) => wishes.flatMap(({pair}) => pair)));
  const lines = new Lines(this.host.getSnapshot().edges.filter(({source, target}) => ends.has(source.imageId) && ends.has(target.imageId))); return rows.map(({row, wishes}) => ({row, all: wishes.length, wishes: wishes.filter(wish => lines.take(wish))}));
 }
 /** The buttons say what they do now, with the number and the word. */
 private label(): void {
  const chosen = this.ticked(), rest = this.rows.length - chosen.length, open = this.view === 'open', planned = open ? this.planned(chosen) : [], lines = planned.reduce((sum, {wishes}) => sum + wishes.length, 0), word = this.word(chosen.map(({row}) => row.item), this.relation.value.trim()), as = word ? ` as “${word.length > 28 ? `${word.slice(0, 27)}…` : word}”` : '';
  this.yes.setText(!open ? chosen.length ? `Ask again about ${many(chosen.length, this.words.row)}` : 'Ask again' : chosen.length ? `Connect ${many(chosen.length, this.words.row)}${as} (${many(lines, 'line')})` : 'Connect');
  this.no.setText(chosen.length ? `Refuse the other ${rest}` : rest === 1 ? 'Refuse this one' : `Refuse these ${rest}`);
  for (const row of this.rows) { const plan = planned.find(item => item.row === row), less = plan ? plan.all - plan.wishes.length : 0, text = !plan || !less ? '' : ` · ${plan.all === 1 ? 'A row above makes this line' : `Rows above make ${less === plan.all ? 'all' : less} of these ${plan.all} lines`}`; if (row.note.textContent !== text) row.note.setText(text); }
  const wait = this.busy || this.still !== undefined; this.yes.disabled = wait || !chosen.length; this.no.disabled = wait || !rest;
  this.field.toggleClass('is-hidden', !open || !this.rows.some(({item}) => this.wantsWord(item))); this.no.toggleClass('is-hidden', !open || !rest); this.yes.toggleClass('is-hidden', !this.rows.length);
 }

 protected press(event: MouseEvent, action: () => Promise<void>): void { if (event.detail > 1 || this.still !== undefined) return; void this.work(action); }
 protected async work(action: () => Promise<void>): Promise<void> {
  if (this.busy) return;
  this.busy = true; this.problem.empty(); this.label();
  try { await action(); } catch (error) { this.problem.setText(reasonOf(error)); }
  finally { this.busy = false; if (this.stops.length) { this.settle(); this.paint(); } }
 }
 private settle(): void { this.contentEl.win.clearTimeout(this.still); this.still = this.contentEl.win.setTimeout(() => { this.still = undefined; this.label(); }, STILL_MS); this.label(); }
 private focusRows(): void { (this.rows[0]?.tick ?? this.other).focus({preventScroll: true}); }
 /** The rows that are decided go, and the list begins at its top again. */
 private decided(rows: readonly Row<Q>[]): void { if (!this.stops.length) return; this.rows = this.rows.filter(row => !rows.some(({item}) => item.key === row.item.key)); this.paint(); this.list.scrollTop = 0; this.focusRows(); }

 private async connectTicked(): Promise<void> {
  const chosen = this.ticked(), {host} = this; if (!chosen.length) return;
  const refuse = chosen.flatMap(item => item.refuse), wishes = this.planned(chosen).flatMap(item => item.wishes), lines = chosen.flatMap(({connect}) => connect);
  this.yes.setText('Connecting…');
  const {made, had, gone} = await host.connectPairs(wishes), step = made ? host.nextStep('undo') : null;
  if (refuse.length) await this.refuse(refuse);
  await this.made(lines, true);
  this.decided(chosen.map(({row}) => row));
  say([made ? `Connected ${many(chosen.length, this.words.row)} with ${many(made, 'line')}.` : 'No line was made.', had ? `${many(had, 'line')} ${had === 1 ? 'was' : 'were'} made by something else in the meantime.` : '', gone ? `${many(gone, 'pair')} had an image that is not in the vault now.` : ''].filter(Boolean).join(' '),
   step ? {label: 'Undo', action: async () => { await host.undo(step.id); if (refuse.length) await this.refuse(refuse, false); await this.made(lines, false); }} : {});
 }
 private async refuseOthers(): Promise<void> {
  const chosen = new Set(this.ticked().map(({row}) => row)), rows = this.rows.filter(row => !chosen.has(row)); if (!rows.length) return;
  const pairs = rows.flatMap(({item}) => { const {connect, refuse} = this.answered(item, new Set(item.images)); return [...connect, ...refuse]; });
  await this.refuse(pairs); this.decided(rows);
  say(`Refused ${many(rows.length, this.words.row)}.`, {label: 'Put back', action: () => this.refuse(pairs, false)});
 }
 private async askAgain(): Promise<void> { const chosen = this.ticked(); await this.refuse(chosen.flatMap(({row: {item}}) => { const {connect, refuse} = this.answered(item, new Set(item.images)); return [...connect, ...refuse]; }), false); this.decided(chosen.map(({row}) => row)); }
}

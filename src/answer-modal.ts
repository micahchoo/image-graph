import {Modal, setIcon, type App} from 'obsidian';
import type {GraphHost, ImageRecord, PairWish} from './types';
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

export type AnswerHost = Pick<GraphHost, 'getSnapshot' | 'subscribe' | 'thumbnail' | 'refusals' | 'connectPairs' | 'undo' | 'nextStep'>;
/** Images that perhaps belong together. */
export interface Question {readonly key: string; readonly images: readonly string[]}
interface Row<Q> {item: Q; el: HTMLElement; tick: HTMLInputElement; out: Set<string>}
interface Words {heading: string; /** What one row is called. */ row: string; /** Stands in the field when nobody has written a relation. */ relation: string}

/**
 * A list of questions, a page at a time: do these images belong together? A tick is a yes, a picture
 * can be taken out of a row, and nothing is written before a button is pressed. What is asked, and
 * what an answer writes, is for the window that extends this one.
 */
export abstract class AnswerModal<Q extends Question, H extends AnswerHost = AnswerHost> extends Modal {
 protected view: 'open' | 'refused' = 'open';
 private rows: Row<Q>[] = [];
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
 protected abstract answered(question: Q, out: ReadonlySet<string>): {connect: Pair[]; refuse: Pair[]};
 protected abstract wish(question: Q, pair: Pair, relation: string): PairWish;
 /** The word that the lines get, when it is one for all of them. */
 protected abstract word(questions: readonly Q[]): string;
 /** Whether a question is an earlier one that has got more images, so that its tick stays. */
 protected follows(_now: Q, _before: Q): boolean { return false; }
 protected abstract refuse(pairs: readonly Pair[], no?: boolean): Promise<void>;
 /** What else to listen to. */
 protected abstract listen(): Array<() => void>;
 /** Rows that are not questions, above the others. */
 protected before(): string[] { return []; }
 protected beforeRow(_text: string): void { /* None. */ }

 onOpen(): void {
  const {contentEl, host, words} = this; this.modalEl.addClass('image-graph-suggest'); ignoreHeld(this.modalEl); this.titleEl.setText(words.heading);
  this.lead = contentEl.createEl('p', {cls: 'image-graph-suggest-lead', attr: {role: 'status'}});
  this.list = contentEl.createDiv({cls: 'image-graph-suggest-list', attr: {role: 'list'}});
  const foot = contentEl.createDiv({cls: 'image-graph-suggest-foot'});
  this.field = foot.createEl('label', {cls: 'image-graph-many-field'}); this.field.createSpan({text: 'Relation'});
  this.relation = this.field.createEl('input', {type: 'text', attr: {autocomplete: 'off', enterkeyhint: 'done', list: 'image-graph-suggest-relations', placeholder: words.relation}});
  this.known = foot.createEl('datalist', {attr: {id: 'image-graph-suggest-relations'}});
  this.problem = foot.createDiv({cls: 'image-graph-name-problem', attr: {role: 'alert'}});
  const buttons = foot.createDiv({cls: 'image-graph-suggest-buttons'});
  this.yes = buttons.createEl('button', {cls: 'mod-cta'}); this.no = buttons.createEl('button'); this.other = buttons.createEl('button', {cls: 'image-graph-suggest-other'});
  this.hint = foot.createEl('p', {cls: 'image-graph-name-hint'});
  this.yes.onclick = event => this.press(event, () => this.view === 'open' ? this.connectTicked() : this.askAgain());
  this.no.onclick = event => this.press(event, () => this.refuseOthers());
  this.other.onclick = () => { this.view = this.view === 'open' ? 'refused' : 'open'; this.rows = []; this.paint(); this.settle(); };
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
  for (const question of questions) { if (page.length >= PAGE) break; if (!held.has(question.key)) page.push(question); }
  const before = this.before(), drawn = JSON.stringify([this.view, before, page.map(item => [item.key, this.titleOf(item), this.textOf(item)])]);
  if (drawn !== this.drawn) {
   const back = this.place(held), first = !this.rows.length; this.drawn = drawn; this.list.empty();
   for (const text of before) this.beforeRow(text);
   this.rows = page.map(item => this.row(item, held.get(item.key)));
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
  return () => {
   const row = this.rows.find(({item}) => item.key === key) ?? this.rows[Math.min(Math.max(at, 0), this.rows.length - 1)]; this.list.scrollTop = scrollTop;
   if (row) (row.item.key === key && controls(row.el)[which] || row.tick).focus({preventScroll: true}); else this.other.focus({preventScroll: true});
  };
 }

 private row(item: Q, held?: Row<Q>): Row<Q> {
  const el = this.list.createDiv({cls: 'image-graph-suggest-row', attr: {role: 'listitem'}}), label = el.createEl('label', {cls: 'image-graph-suggest-tick'});
  const tick = label.createEl('input', {type: 'checkbox'}), pictures = el.createDiv({cls: 'image-graph-suggest-pictures'}), row: Row<Q> = {item, el, tick, out: new Set([...held?.out ?? []].filter(id => item.images.includes(id)))};
  const single = this.view === 'open' && item.images.length > 2, title = this.titleOf(item);
  tick.checked = held?.tick.checked ?? false; tick.setAttribute('aria-label', `${title}: ${this.textOf(item)}`); tick.onchange = () => { el.toggleClass('is-ticked', tick.checked); this.label(); };
  for (const id of item.images.slice(0, SHOWN)) {
   const image = this.images.get(id), picture = pictures.createEl(single ? 'button' : 'div', {cls: 'image-graph-suggest-picture'}), canvas = picture.createEl('canvas', {attr: {width: '144', height: '144', 'aria-hidden': 'true'}});
   if (image) drawThumb(canvas, ready => this.host.thumbnail(image, ready, 144));
   if (!single) { picture.onclick = () => tick.click(); continue; }
   const show = () => { const out = row.out.has(id); picture.toggleClass('is-out', out); picture.setAttribute('aria-pressed', String(!out)); picture.setAttribute('aria-label', out ? `Put “${this.name(id)}” back` : `Take “${this.name(id)}” out`); };
   picture.onclick = () => { if (!row.out.delete(id)) row.out.add(id); show(); this.label(); }; show();
  }
  const text = el.createDiv({cls: 'image-graph-suggest-text'}); text.onclick = () => tick.click();
  text.createDiv({cls: 'image-graph-suggest-title', text: title}); text.createDiv({cls: 'image-graph-suggest-sub', text: this.textOf(item)});
  this.doors(item, el); el.toggleClass('is-ticked', tick.checked);
  return row;
 }
 /** A button with a picture at the end of a row. */
 protected door(el: HTMLElement, icon: string, label: string, press: (at: DOMRect) => void, menu = false): void {
  const button = el.createEl('button', {cls: 'clickable-icon image-graph-suggest-more', attr: {'aria-label': label, ...(menu ? {'aria-haspopup': 'menu'} : {})}}); setIcon(button, icon); button.onclick = () => press(button.getBoundingClientRect());
 }
 protected image(id: string): ImageRecord | undefined { return this.images.get(id); }
 protected name(id: string): string { return baseName(this.images.get(id)?.path ?? 'unknown image'); }

 /** The ticked rows with what they would do. A row of which only one image stays makes no line. */
 private ticked(): Array<{row: Row<Q>; connect: Pair[]; refuse: Pair[]}> { return this.rows.filter(row => row.tick.checked).map(row => ({row, ...this.answered(row.item, row.out)})).filter(({connect}) => connect.length); }
 /** The buttons say what they do now, with the number and the word. */
 private label(): void {
  const chosen = this.ticked(), rest = this.rows.length - chosen.length, lines = chosen.reduce((sum, {connect}) => sum + connect.length, 0), open = this.view === 'open', word = this.relation.value.trim() || this.word(chosen.map(({row}) => row.item)), as = word ? ` as “${word.length > 28 ? `${word.slice(0, 27)}…` : word}”` : '';
  this.yes.setText(!open ? chosen.length ? `Ask again about ${many(chosen.length, this.words.row)}` : 'Ask again' : chosen.length ? `Connect ${many(chosen.length, this.words.row)}${as} (${many(lines, 'line')})` : 'Connect');
  this.no.setText(chosen.length ? `Refuse the other ${rest}` : rest === 1 ? 'Refuse this one' : `Refuse these ${rest}`);
  const wait = this.busy || this.still !== undefined; this.yes.disabled = wait || !chosen.length; this.no.disabled = wait || !rest;
  this.field.toggleClass('is-hidden', !open || !this.rows.length); this.no.toggleClass('is-hidden', !open || !rest); this.yes.toggleClass('is-hidden', !this.rows.length);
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
  const relation = this.relation.value.trim(), refuse = chosen.flatMap(item => item.refuse), wishes = chosen.flatMap(({row: {item}, connect}) => connect.map(pair => this.wish(item, pair, relation)));
  this.yes.setText('Connecting…');
  const {made, had, gone} = await host.connectPairs(wishes), step = made ? host.nextStep('undo') : null;
  if (refuse.length) await this.refuse(refuse);
  this.decided(chosen.map(({row}) => row));
  say([made ? `Connected ${many(chosen.length, this.words.row)} with ${many(made, 'line')}.` : 'No line was made.', had ? `${many(had, 'pair')} had a line by then.` : '', gone ? `${many(gone, 'pair')} had an image that is not in the vault now.` : ''].filter(Boolean).join(' '),
   step ? {label: 'Undo', action: async () => { await host.undo(step.id); if (refuse.length) await this.refuse(refuse, false); }} : {});
 }
 private async refuseOthers(): Promise<void> {
  const chosen = new Set(this.ticked().map(({row}) => row)), rows = this.rows.filter(row => !chosen.has(row)); if (!rows.length) return;
  const pairs = rows.flatMap(({item}) => { const {connect, refuse} = this.answered(item, new Set(item.images)); return [...connect, ...refuse]; });
  await this.refuse(pairs); this.decided(rows);
  say(`Refused ${many(rows.length, this.words.row)}.`, {label: 'Put back', action: () => this.refuse(pairs, false)});
 }
 private async askAgain(): Promise<void> { const chosen = this.ticked(); await this.refuse(chosen.flatMap(({row: {item}}) => { const {connect, refuse} = this.answered(item, new Set(item.images)); return [...connect, ...refuse]; }), false); this.decided(chosen.map(({row}) => row)); }
}

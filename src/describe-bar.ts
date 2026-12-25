import {setIcon} from 'obsidian';
import {canonical, checkNewKey, propertyMessage} from './properties';
import {commonOf, heldIn, nextBare, offersOf, planOf, sentenceOf, staysWith, survey, textOf, usualKind, withOffer, type Common, type Held, type Kind, type Known, type Plan} from './describing';
import type {Draft, Drafts, Row} from './drafts';
import {listNames} from './explorations';
import {baseName} from './links';
import {images} from './question';
import {say} from './say';
import type {NoteFront, PropertyChange, PropertyChanged} from './types';
import {keyOf, plain} from './words';

export interface DescribeHooks {
 noteFront(id: string): NoteFront;
 /** The notes of the whole vault, for the offers. */
 fronts(): Iterable<NoteFront>;
 /** The images on screen, as they are read. */
 order(): readonly string[];
 selected(): readonly string[];
 /** Take these images in hand, and bring them into view. */
 select(ids: readonly string[]): void;
 /** The name of an image as no other image has it, and its path. Null when it is not in the graph any more. */
 image(id: string): {name: string; path: string} | null;
 /** The texts that are in no note yet. All tabs show the same ones. */
 readonly drafts: Drafts;
 /** Say in a message how many wait, for a person who does not see the list. */
 tellDrafts(): void;
 change(label: string, changes: readonly PropertyChange[], progress: (done: number, total: number) => void, stop: () => boolean): Promise<PropertyChanged>;
 /** Take back the last change, or make it again. */
 travel(direction: 'undo' | 'redo'): void;
 undoLast(): (() => unknown) | null;
 redraw(): void; closed(): void;
}
/** What an image shows on itself. `was` is the value that goes. */
export interface Plate {text: string; tone: 'has' | 'bare' | 'new' | 'unread' | 'cannot'; was?: string}
/** More notes than this take long enough to show how far it is, and to offer a stop. */
const LONG = 20;
/** Obsidian reads a note again a moment after it was written. Until then the bar knows better, but not for longer than this. */
const BEHIND_MS = 3000;
const short = (text: string, length = 40): string => text.length > length ? `${text.slice(0, length - 1)}…` : text;
/** After a row moved, a press can be meant for the one that stood there. */
const DEAD_MS = 500;
/** How old the offers can be. */
const SURVEY_MS = 5000;

/**
 * One property, written on the images themselves.
 *
 * The images show their value, and what is typed shows on the images in hand while it is typed.
 * Everything on screen and every write comes from one plan (`describing.ts`). What is kept here is
 * the property, the text that a person typed and did not write yet, and the images it is about.
 */
export class DescribeBar {
 readonly el: HTMLElement;
 private name = ''; private naming = '';
 /** Null is a field that shows what is there. */
 private typed: string | null = null; private typedFor: readonly string[] = [];
 private unwatch: (() => void) | null = null; private holding = false; private deadUntil = 0;
 private hand: readonly string[] = [];
 /** The images to go through, or null for all on screen. */
 private run: ReadonlySet<string> | null = null;
 private isOpen = false; private isSeveral = false; private busy: {done: number; total: number; stop: boolean} | null = null;
 private readonly helds = new Map<string, Held>();
 private readonly written = new Map<string, {id: string; name: string; held: Held; until: number}>();
 private known: Map<string, Known> | null = null; private knownAt = 0;
 private readonly recent = new Map<string, string[]>();
 private plan: Plan = planOf(null, [], '', null); private common: Common = commonOf([]); private planned = new Map<string, PropertyChange>();
 /** The offers that the arrow keys walk through, and the text they started from. */
 private walk: {from: string | null; offers: string[]; at: number} | null = null;
 private heardTimer: number | undefined; private lateTimer: number | undefined; private aloudTimer: number | undefined; private pointer = false;
 private readonly nameInput: HTMLInputElement; private readonly input: HTMLInputElement; private readonly writeButton: HTMLButtonElement; private readonly stopButton: HTMLButtonElement;
 private readonly valueName: HTMLElement; private readonly about: HTMLElement; private readonly sentence: HTMLElement; private readonly offers: HTMLElement; private readonly allButton: HTMLButtonElement; private readonly severalButton: HTMLButtonElement; private readonly aloud: HTMLElement;
 private readonly unwritten: HTMLElement;
 private offered = ''; private listed = ''; private rowsOf: ReadonlyArray<{row: Row; plan: Plan}> = [];

 constructor(parent: HTMLElement, private readonly hooks: DescribeHooks) {
  const id = `image-graph-describe-${Math.random().toString(36).slice(2, 9)}`;
  this.el = parent.createDiv({cls: 'image-graph-describe is-hidden', attr: {role: 'group', 'aria-label': 'Describe images', 'data-ignore-swipe': 'true'}});
  const top = this.el.createDiv({cls: 'image-graph-describe-line'}), line = this.el.createDiv({cls: 'image-graph-describe-line'});
  // Obsidian shows an aria-label as a tooltip, and that one would lie over the next field.
  const named = (part: string, text = '') => this.el.createSpan({cls: 'image-graph-sr-only', text, attr: {id: `${id}-${part}`}});
  const field = (into: HTMLElement, cls: string, attr: Record<string, string>) => into.createEl('input', {cls, type: 'text', attr: {autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': `${id}-tells`, ...attr}});
  const icon = (into: HTMLElement, label: string, name: string, action: () => void) => { const button = into.createEl('button', {cls: 'image-graph-icon-button', attr: {'aria-label': label}}); setIcon(button, name); button.onclick = action; return button; };
  this.nameInput = field(top, 'image-graph-describe-name', {'aria-labelledby': `${id}-name`, placeholder: 'Property, such as artist', enterkeyhint: 'next'});
  icon(top, 'Previous image (Page Up)', 'chevron-left', () => this.step(-1)); icon(top, 'Next image (Page Down)', 'chevron-right', () => this.step(1)); icon(top, 'Close describe (Escape)', 'x', () => this.close());
  this.input = field(line, 'image-graph-describe-value', {'aria-labelledby': `${id}-value`, enterkeyhint: 'done'}); named('name', 'Property to write'); this.valueName = named('value');
  this.writeButton = line.createEl('button', {cls: 'mod-cta image-graph-describe-write', text: 'Write'});
  // A second click that was meant for this image must not fall on the next one.
  this.writeButton.onclick = event => { if (event.detail < 2) this.write(); };
  this.sentence = this.el.createDiv({cls: 'image-graph-describe-tells', attr: {id: `${id}-tells`}});
  this.offers = this.el.createDiv({cls: 'image-graph-describe-offers', attr: {role: 'group', 'aria-label': 'Offers'}});
  const foot = this.el.createDiv({cls: 'image-graph-describe-line image-graph-describe-foot'});
  this.about = foot.createSpan({cls: 'image-graph-describe-about'});
  this.stopButton = foot.createEl('button', {cls: 'is-hidden', text: 'Stop'}); this.stopButton.onclick = () => { if (this.busy) this.busy.stop = true; };
  this.severalButton = foot.createEl('button', {text: 'Select several', attr: {'aria-pressed': 'false'}}); this.severalButton.onclick = () => { this.isSeveral = !this.isSeveral; this.show(); };
  this.allButton = foot.createEl('button'); this.allButton.onclick = () => { this.hooks.select(this.order()); this.follow(); this.focus(); };
  this.unwritten = this.el.createDiv({cls: 'image-graph-describe-drafts is-hidden', attr: {role: 'group', 'aria-label': 'Not written yet'}});
  this.unwritten.onpointerenter = () => this.hold(true); this.unwritten.onpointerleave = () => this.hold(false);
  this.aloud = this.el.createDiv({cls: 'image-graph-sr-only', attr: {role: 'status', 'aria-live': 'polite'}});
  this.nameInput.oninput = () => { this.naming = this.nameInput.value; this.walk = null; this.show(); };
  this.nameInput.onfocus = this.input.onfocus = () => { this.walk = null; this.show(); };
  this.nameInput.onblur = () => { if (this.isOpen) this.takeName(false); };
  this.input.oninput = () => { this.walk = null; this.type(this.input.value); };
  // A press on a button must not take the keyboard of a phone away from the field.
  this.el.onpointerdown = event => { this.pointer = event.pointerType === 'mouse'; if (event.target instanceof this.win.HTMLElement && event.target.closest('button')) event.preventDefault(); };
  this.el.onkeydown = event => this.key(event);
 }
 private get win(): Window & {HTMLElement: typeof HTMLElement} { return this.el.ownerDocument.defaultView ?? window; }
 get open(): boolean { return this.isOpen; }
 get several(): boolean { return this.isOpen && this.isSeveral; }
 /** A person typed another name, and it is not taken yet. */
 private get renaming(): boolean { return !!this.name && keyOf(this.nameInput.value.trim()) !== keyOf(this.name); }
 get focused(): boolean { return this.isOpen && this.el.contains(this.el.ownerDocument.activeElement); }
 /** The images that take part, or null for all of them. */
 get taking(): ReadonlySet<string> | null { return this.isOpen && this.run && this.order().some(id => this.run!.has(id)) ? this.run : null; }

 /** `ids` are the images to go through. None means all on screen. */
 start(ids: readonly string[] | null, keyboard = true): void {
  this.isOpen = true; this.unwatch ??= this.hooks.drafts.watch(() => this.show()); this.run = ids && new Set(ids); this.typed = null; this.isSeveral = false; this.el.removeClass('is-hidden'); this.known = null; this.helds.clear(); this.settled();
  if (!this.name) { const [first] = this.names(); if (first) this.name = first; }
  this.naming = this.nameInput.value = this.name; this.hand = this.hooks.selected();
  const order = this.order(), one = this.hand.length === 1 && order.includes(this.hand[0]) ? this.hand[0] : this.name ? nextBare(order, undefined, id => this.heldOf(id)) ?? order[0] : order[0];
  if (one) this.hooks.select([one]); this.follow(true);
  if (keyboard) (this.name ? this.input : this.nameInput).focus();
  // Obsidian can have read a note while no bar was open, and then a text waits for nothing.
  this.reread();
 }
 focus(): void { if (!this.isOpen) return; const field = this.name ? this.input : this.nameInput; field.focus(); if (this.typed === null) field.select(); }
 close(): void {
  if (!this.isOpen) return;
  // A long work goes on: only Stop stops it.
  this.putAway(); this.isOpen = false; this.run = null; this.hand = []; this.win.clearTimeout(this.heardTimer); this.win.clearTimeout(this.lateTimer); this.heardTimer = undefined; this.win.clearTimeout(this.aloudTimer); this.el.addClass('is-hidden'); this.known = null; this.helds.clear(); this.hold(false); this.unwatch?.(); this.unwatch = null; this.hooks.closed(); this.tellUnseen();
 }

 // ---- what is there ------------------------------------------------------------------------

 private order(): readonly string[] { const all = this.hooks.order(); if (!this.run) return all; const some = all.filter(id => this.run!.has(id)); return some.length ? some : all; }
 /** The key of one property of one image. */
 private at(id: string, name = this.name): string { return `${id} ${keyOf(name)}`; }
 private heldOf(id: string, name = this.name): Held {
  const own = this.written.get(this.at(id, name)); if (own) return own.held;
  if (name !== this.name) return heldIn(this.hooks.noteFront(id), name);
  let held = this.helds.get(id); if (!held) this.helds.set(id, held = heldIn(this.hooks.noteFront(id), this.name));
  return held;
 }
 private vault(): Map<string, Known> { if (!this.known) { this.known = survey(this.hooks.fronts()); this.knownAt = Date.now(); } return this.known; }
 private names(): string[] { return [...this.vault().values()].sort((a, b) => b.count - a.count).map(known => known.name); }
 private get usual(): Kind | null { return usualKind(this.name, this.vault().get(keyOf(this.name))); }
 private get listing(): boolean { return this.usual === 'list' || this.hand.length > 0 && this.hand.every(id => { const held = this.heldOf(id); return held.state === 'has' && Array.isArray(held.value); }); }
 /** A note changed, by this plugin or by anyone. Many can come at once. */
 heard(): void { if (this.isOpen) this.heardTimer ??= this.win.setTimeout(() => { this.heardTimer = undefined; this.reread(); }, 60); }
 private reread(): void {
  const now = Date.now(); let late = 0; this.helds.clear();
  // Every note of the vault is read for the offers, and what was written here stands before them anyway.
  if (now - this.knownAt > SURVEY_MS) this.known = null;
  for (const [at, own] of this.written) {
   const there = heldIn(this.hooks.noteFront(own.id), own.name);
   if (there.state === own.held.state && canonical('value' in there ? there.value : null) === canonical('value' in own.held ? own.held.value : null) || now >= own.until) { if (own.until < Infinity) this.written.delete(at); } else if (own.until < Infinity) late = Math.max(late, own.until - now);
  }
  if (late) { this.win.clearTimeout(this.lateTimer); this.lateTimer = this.win.setTimeout(() => this.heard(), late + 10); }
  // The press stands, but not when the note turns out to have a value: over that one goes nothing that was not shown.
  for (const row of this.hooks.drafts.rows) if (row.state === 'waits') {
   const plan = this.planFor(row); if (plan.unread) continue;
   if (plan.changes.length && !plan.over.length && !plan.grown && !plan.cannot) this.send(row, plan, row); else this.hooks.drafts.set(row, 'left');
  }
  this.show();
 }
 /** Forget what was written long enough ago for Obsidian to know it. */
 private settled(): void { for (const [at, own] of this.written) if (own.until < Infinity) this.written.delete(at); }
 /** Other images are on screen, as when a person leaves an exploration. */
 refresh(): void { if (this.isOpen) { this.follow(); this.show(); } }
 plate(id: string): Plate | null {
  if (!this.isOpen || !this.name || this.taking && !this.run!.has(id) && !this.hand.includes(id)) return null;
  const held = this.heldOf(id), change = this.planned.get(id), was = held.state === 'has' ? textOf(held.value) : undefined;
  // What is on its way must not look as if it is in the note.
  if (!change && this.written.get(this.at(id))?.until === Infinity) return {text: `${was ?? `no ${this.name}`} · saving`, tone: 'new'};
  if (change) return {text: change.after === undefined ? `no ${this.name}` : textOf(change.after), tone: change.after === undefined ? 'bare' : 'new', ...(was === undefined ? {} : {was})};
  return held.state === 'has' ? {text: was!, tone: 'has'} : held.state === 'bare' ? {text: `no ${this.name}`, tone: 'bare'} : held.state === 'unread' ? {text: 'not read yet', tone: 'unread'} : {text: 'cannot be read', tone: 'cannot'};
 }

 // ---- what a person does -------------------------------------------------------------------

 private type(text: string): void { this.typedFor = this.hand; this.typed = this.common.text !== null && text === this.common.text || this.common.text === null && !text ? null : text; this.show(); }
 private takeName(go: boolean): void {
  const name = this.nameInput.value.trim();
  if (keyOf(name) !== keyOf(this.name)) {
   // The field must never show another property than the one that is written. So a name that cannot be used stays only while a person is in it.
   try { checkNewKey(name); } catch (error) { if (go) { this.sentence.setText(propertyMessage(error)); return; } this.naming = this.nameInput.value = this.name; this.show(); return; }
   this.putAway(); this.name = this.vault().get(keyOf(name))?.name ?? name; this.helds.clear();
  }
  this.naming = this.nameInput.value = this.name; this.walk = null;
  if (go && this.name) this.input.focus();
  this.follow(true);
 }
 /** The selection changed. Text that is not written stays while one of its images is still in hand. */
 follow(fresh = false): void {
  if (!this.isOpen) return;
  const hand = this.hooks.selected(), held = new Set(this.hand); if (!fresh && hand.length === this.hand.length && hand.every(id => held.has(id))) return;
  if (this.typed !== null && !staysWith(this.typedFor, this.hand, hand)) this.putAway();
  this.hand = hand; this.walk = null; this.show(); this.tell();
  this.mark();
 }
 /** What was typed and not written goes to the list, with the images and the property that it was typed for. */
 private putAway(): void {
  const {name, typed, plan, hand: ids} = this; this.typed = null; this.walk = null; this.planned.clear();
  // Nothing to keep when the notes say it already.
  if (typed !== null && ids.length && (plan.changes.length || plan.problem || typed.trim() && (plan.unread || plan.cannot))) this.hooks.drafts.put(this.draft(name, typed.trim(), ids));
  this.hooks.drafts.typing(this, null);
 }
 private draft(name: string, text: string, ids: readonly string[]): Draft { return {name, text, ids: [...ids], paths: ids.map(id => this.hooks.image(id)?.path ?? '')}; }
 private nameOf(id: string): string { return this.hooks.image(id)?.name ?? 'Image'; }
 /** An image that is gone takes no part, and has the name it had. */
 private planFor({name, text, ids}: Draft): Plan { return planOf(text, ids.filter(id => this.hooks.image(id)).map(id => [id, this.heldOf(id, name)] as const), name, usualKind(name, this.vault().get(keyOf(name)))); }
 private called({name, text, ids, paths}: Draft, whole: boolean): string { return `${text ? `“${whole ? text : short(text, 80)}” for “${name}”` : `Take “${name}” out`} · ${listNames(ids.map((id, n) => this.hooks.image(id)?.name ?? baseName(paths[n] || 'an image')))}`; }
 /** Put a text back in the field, with its property and its images. */
 private resume(row: Row): void {
  this.putAway(); if (!this.hooks.drafts.take(row)) return;
  this.name = this.naming = this.nameInput.value = row.name; this.helds.clear();
  this.hooks.select(row.ids); this.follow(true); this.type(row.text); this.input.focus(); this.input.setSelectionRange(row.text.length, row.text.length);
 }
 private tellUnseen(): void { if (!this.isOpen && this.hooks.drafts.count) this.hooks.tellDrafts(); }
 private hold(on: boolean): void { if (on !== this.holding) { this.holding = on; this.hooks.drafts.hold(on); } }
 private key(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const inName = event.target === this.nameInput, inValue = event.target === this.input, done = () => { event.preventDefault(); event.stopPropagation(); };
  if (event.key === 'Escape') { done(); if (event.repeat) return; if (inName && this.nameInput.value !== this.name) { this.naming = this.nameInput.value = this.name; this.show(); } else if (this.typed !== null) { this.typed = null; this.walk = null; this.show(); this.input.select(); } else this.close(); return; }
  if (event.key === 'PageDown' || event.key === 'PageUp') { done(); this.step(event.key === 'PageDown' ? 1 : -1); return; }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && /^[zy]$/i.test(event.key) && this.typed === null && !inName) {
   done(); if (event.repeat) return;
   const redo = event.shiftKey || event.key.toLowerCase() === 'y';
   // The last thing a person did comes back first, and a drop is not in the undo history.
   if (redo || !this.hooks.drafts.putBack()) { this.settled(); this.hooks.travel(redo ? 'redo' : 'undo'); }
   return;
  }
  // The focus goes on to the next row, and a key that is held must not press there too.
  if (event.repeat && (event.key === 'Enter' || event.key === ' ') && !inName && !inValue) { done(); return; }
  if (!inName && !inValue) return;
  // A key that is held must not write on image after image.
  if (event.key === 'Enter') { done(); if (event.repeat) return; if (inName) this.takeName(true); else this.write(); return; }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { done(); this.roll(event.key === 'ArrowDown' ? 1 : -1, inName); }
 }
 /** The arrow keys put one offer after another into the field, and then again what was typed. Nothing is written by that. */
 private roll(by: number, inName: boolean): void {
  this.walk ??= {from: inName ? this.naming : this.typed, offers: this.offersNow(inName), at: -1};
  const {from, offers} = this.walk, count = offers.length + 1, at = this.walk.at = (this.walk.at + 1 + by + count) % count - 1, offer = offers[at], walk = this.walk;
  if (inName) { this.nameInput.value = offer ?? from ?? ''; this.show(); } else { this.type(offer === undefined ? from ?? this.common.text ?? '' : withOffer(from, offer, this.listing)); this.input.setSelectionRange(this.input.value.length, this.input.value.length); }
  this.walk = walk;
 }
 /** One image on or back, whether it has a value or not. */
 private step(by: number): void {
  const order = this.order(); if (!order.length) return;
  const at = order.indexOf(this.hand.at(by > 0 ? -1 : 0) ?? ''), next = at < 0 ? by > 0 ? 0 : order.length - 1 : (at + by + order.length) % order.length;
  this.hooks.select([order[next]]); this.follow();
 }
 private goOn(): void {
  const next = nextBare(this.order(), this.hand.at(-1), id => this.heldOf(id));
  if (next) { this.hooks.select([next]); this.follow(); } else { this.mark(); this.tell(); }
 }
 private write(): void {
  // The name on screen comes first: the words were typed for the one before it, and are kept for that one.
  if (this.renaming) { this.takeName(true); return; }
  if (!this.name || !this.hand.length) return;
  const {changes, problem, unread, same} = this.plan, {name, typed} = this, text = typed?.trim() ?? '';
  if (problem || typed !== null && !changes.length && !same && !(text && unread)) return;
  const draft = this.draft(name, text, this.hand), plan = this.plan; this.typed = null; this.walk = null; this.send(draft, plan);
  // A long work stays where it is: when it ends, a person can be busy with something else.
  if (changes.length <= LONG) this.goOn();
 }
 /** Write what can be written now. Where Obsidian has not read the note, the words wait for that. `row` is where they stand in the list. */
 private send(draft: Draft, {changes, stuck}: Plan, row?: Row): void {
  // A row gets fewer images when its write starts, so all parts are taken from what it was before.
  const {drafts} = this.hooks, {name, text, ids: all, paths} = draft, change = new Set(changes.map(({id}) => id)), part = (ids: readonly string[]) => ({name, text, ids, paths: ids.map(id => paths[all.indexOf(id)] ?? '')});
  const unknown = text ? draft.ids.filter(id => this.heldOf(id, name).state === 'unread' && this.hooks.image(id)) : [], refused = draft.ids.filter(id => stuck.includes(id) || !this.hooks.image(id)), now = draft.ids.filter(id => change.has(id));
  let work: Row | null = null;
  if (now.length) { if (row) { drafts.set(row, 'writing', now); work = row; } else work = drafts.put(part(now), 'writing'); }
  if (unknown.length) { if (row && !work) drafts.set(row, 'waits', unknown); else drafts.put(part(unknown), 'waits'); }
  if (refused.length && (work || unknown.length)) drafts.put(part(refused));
  if (work) void this.commit(work, changes); else this.show();
 }
 private async commit(row: Row, changes: readonly PropertyChange[]): Promise<void> {
  const {name} = row, many = changes.length > LONG, out = !row.text;
  const texts = [...new Set(changes.flatMap(({after}) => after === undefined ? [] : Array.isArray(after) ? [after].flat().map(item => textOf([item])) : [textOf(after)]))].slice(-6);
  this.recent.set(name, [...texts, ...(this.recent.get(name) ?? []).filter(text => !texts.includes(text))].slice(0, 6));
  const mine = new Map<string, Held>();
  for (const {id, key, after} of changes) { const held: Held = after === undefined ? {state: 'bare'} : {state: 'has', key, value: after}; mine.set(this.at(id, name), held); this.written.set(this.at(id, name), {id, name, held, until: Infinity}); }
  const busy = many && !this.busy ? this.busy = {done: 0, total: changes.length, stop: false} : null; this.show();
  let result: PropertyChanged | null = null, why = '';
  try { result = await this.hooks.change(`${out ? 'take out' : 'write'} “${name}”`, changes, (done, total) => { if (busy && (done % 20 === 0 || done === total)) { busy.done = done; this.show(); } }, () => !!busy?.stop); }
  catch (error) { why = propertyMessage(error); }
  if (busy) this.busy = null;
  const done = new Set(result?.done.map(id => this.at(id, name)));
  for (const [at, held] of mine) if (this.written.get(at)?.held === held) { if (done.has(at)) this.written.get(at)!.until = Date.now() + BEHIND_MS; else this.written.delete(at); }
  this.helds.clear();
  // It leaves the list only for the notes that have it now.
  const has = new Set(result?.done), rest = row.ids.filter(id => !has.has(id));
  if (result) why = [result.moved.length ? 'The note said something else than you saw.' : '', result.cannot.length ? 'The note cannot be read or changed for certain.' : '', result.stopped ? 'The work was stopped before this.' : ''].filter(Boolean).join(' ');
  this.hooks.drafts.end(row, rest, why);
  if (result) this.report(result, name, changes, out);
  if (this.isOpen) { this.heard(); this.show(); } else if (rest.length) this.tellUnseen();
 }
 /** Only what a person cannot see on the images. */
 private report({done, stopped}: PropertyChanged, name: string, changes: readonly PropertyChange[], out: boolean): void {
  const back = done.length ? this.hooks.undoLast() : null, said: string[] = [];
  if (changes.length > 1 || stopped) said.push(`${stopped ? 'Stopped. ' : ''}${done.length ? `${out ? `“${name}” is out of` : `“${name}” is written on`} ${images(done.length)}${stopped ? `, and not ${out ? 'out of' : 'on'} the other ${stopped.toLocaleString()}` : ''}.` : 'No note was changed.'}`);
  if (said.length) say(said.join(' '), {ms: 6000, ...(back ? {label: 'Undo', action: back} : {})});
 }

 // ---- on screen ----------------------------------------------------------------------------

 private offersNow(inName: boolean): string[] {
  if (inName) { const wanted = this.naming === this.name ? '' : plain(this.naming); return this.names().filter(name => plain(name).includes(wanted)).slice(0, 8); }
  return this.name ? offersOf(this.typed, this.vault().get(keyOf(this.name))?.values, this.recent.get(this.name) ?? [], this.listing) : [];
 }
 private show(): void {
  if (!this.isOpen) return;
  const {name, hand, busy} = this, inName = this.el.ownerDocument.activeElement === this.nameInput || !name, helds = hand.map(id => [id, this.heldOf(id)] as const);
  this.common = commonOf(helds.map(([, held]) => held)); this.plan = name ? planOf(this.typed, helds, name, this.typed === null ? null : this.usual) : planOf(null, [], '', null);
  this.planned = new Map(this.plan.changes.map(change => [change.id, change]));
  const value = this.typed ?? this.common.text ?? ''; if (this.input.value !== value) { this.input.value = value; this.mark(); }
  this.input.disabled = !name; this.input.readOnly = !hand.length; this.put(this.valueName, hand.length === 1 ? `${name} of ${this.nameOf(hand[0])}` : `${name || 'Value'} of ${images(hand.length)}`);
  this.input.placeholder = !name ? 'Choose a property first' : !hand.length ? 'Choose an image first' : this.common.text === null ? 'They differ. Type to write on all of them' : this.listing ? 'Items, with commas between them' : `Type the ${name}`;
  this.input.setAttribute('aria-invalid', String(!!this.plan.problem));
  const {renaming} = this, saving = hand.filter(id => this.written.get(this.at(id))?.until === Infinity).length; this.writeButton.disabled = !renaming && !this.plan.changes.length && !(this.typed?.trim() && this.plan.unread);
  // In a low window the list is below what is seen of the bar, so the sentence counts it.
  this.drawDrafts(); const waiting = this.hooks.drafts.count, below = waiting ? ` Not written yet, see below: ${waiting.toLocaleString()}.` : '';
  this.hooks.drafts.typing(this, this.typed === null || !name || !hand.length ? null : this.draft(name, this.typed.trim(), hand));
  this.put(this.sentence, (renaming ? `${this.nameInput.value.trim() ? `Enter or Write goes to “${this.nameInput.value.trim()}” first.` : 'Type the name of a property.'}${this.typed?.trim() && hand.length ? ` “${short(this.typed.trim())}” was typed for “${name}”, and is kept for that.` : ''}` : name ? saving && this.typed === null ? `Not saved yet: ${saving === 1 ? '1 note is' : `${saving.toLocaleString()} notes are`} being written.` : sentenceOf(this.plan, this.common, hand.length, name, this.typed) : 'Which property do you want to write on the images?') + below);
  this.sentence.toggleClass('is-problem', !!this.plan.problem && !renaming);
  const order = this.order(), counts = {has: 0, unread: 0, saving: 0}; if (name) for (const id of order) { const {state} = this.heldOf(id); if (this.written.get(this.at(id))?.until === Infinity) counts.saving++; else if (state === 'has') counts.has++; else if (state === 'unread') counts.unread++; }
  this.put(this.about, busy ? `Writing… ${busy.done.toLocaleString()} of ${busy.total.toLocaleString()} notes.` : name ? `${counts.has.toLocaleString()} of ${order.length.toLocaleString()} have “${name}”${counts.saving ? `, ${counts.saving.toLocaleString()} not saved yet` : ''}${counts.unread ? `, ${counts.unread.toLocaleString()} not read yet` : ''}` : images(order.length));
  this.stopButton.toggleClass('is-hidden', !busy); this.put(this.allButton, `Select all ${order.length.toLocaleString()}`);
  this.severalButton.setAttribute('aria-pressed', String(this.isSeveral)); this.severalButton.toggleClass('is-active', this.isSeveral);
  this.drawOffers(this.walk?.offers ?? this.offersNow(inName), inName); this.hooks.redraw();
 }
 /** What nobody typed is marked, so that the next word replaces it and is not written behind it. */
 private mark(): void { if (this.typed === null && this.el.ownerDocument.activeElement === this.input) this.input.select(); }
 private put(el: HTMLElement, text: string): void { if (el.textContent !== text) el.setText(text); }
 private drawOffers(offers: readonly string[], inName: boolean): void {
  const key = JSON.stringify([inName, offers]); if (key === this.offered) return; this.offered = key;
  this.offers.empty(); this.offers.setAttribute('aria-label', inName ? 'Properties in your notes' : 'Values in your notes');
  for (const text of offers) {
   const button = this.offers.createEl('button', {text});
   // It fills the field and writes nothing: the sentence first says over what it would go.
   button.onclick = () => { if (inName) { this.nameInput.value = text; this.takeName(true); return; } this.type(withOffer(this.typed, text, this.listing)); if (this.pointer) this.input.focus(); };
  }
 }
 private drawDrafts(): void {
  const {drafts} = this.hooks, onScreen = new Set(this.hooks.order());
  // The notes say it already, by a sync or another act. Such a row needs nobody any more.
  const rows = drafts.rows.map(row => ({row, plan: this.planFor(row)})), there = rows.filter(({row, plan}) => row.state === 'left' && plan.same === row.ids.length);
  if (there.length) { for (const {row} of there) drafts.done(row); return; }
  const said = rows.map(({row, plan}) => {
   const live = row.state === 'left', here = row.ids.filter(id => this.hooks.image(id)), gone = row.ids.length - here.length, shows = live && !gone && row.ids.every(id => onScreen.has(id));
   const state = row.state === 'waits' ? 'Is written when Obsidian has read the note.' : row.state === 'writing' ? 'Is being saved.' : row.state === 'written' ? 'The note says it now.' : row.state === 'dropped' ? 'Dropped. Put back, or Ctrl+Z before the next write, brings it back.'
    : [row.why, gone ? `${gone === 1 ? 'The image is' : `${images(gone)} are`} not in the graph any more.` : '', here.length && (plan.over.length || plan.grown || plan.problem || !plan.changes.length) ? sentenceOf(plan, commonOf(here.map(id => this.heldOf(id, row.name))), here.length, row.name, row.text) : ''].filter(Boolean).join(' ');
   // Where the field cannot show it, the row is the only place to read and copy the whole text.
   return {row, plan, what: this.called(row, live && !shows), state, can: live && !plan.problem && plan.changes.length + plan.unread > 0, shows, stand: row.state};
  });
  const note = drafts.trouble ? 'This device cannot keep them now: they last until Obsidian closes.' : 'Kept on this device until they are written or dropped.';
  const key = JSON.stringify([drafts.count, note, said.map(({what, state, can, shows, stand}) => [what, state, can, shows, stand])]), was = this.rowsOf; this.unwritten.toggleClass('is-hidden', !said.length); this.rowsOf = said;
  // The buttons write what their row says, so they are made anew whenever one of them says something else.
  if (key === this.listed && said.every(({row}, n) => row === was[n]?.row)) return;
  const places = new Map([...this.unwritten.querySelectorAll<HTMLElement>('[data-row]')].map((el, n) => [was[n]?.row, el.offsetTop - this.unwritten.offsetTop])), focus = this.el.ownerDocument.activeElement, scroll = this.unwritten.scrollTop;
  const held = [...this.unwritten.querySelectorAll<HTMLElement>('[data-row]')].findIndex(el => el.contains(focus)), label = held < 0 ? this.unwritten.contains(focus) ? '' : null : focus!.textContent;
  this.listed = key; this.unwritten.empty(); if (!said.length) { this.hold(false); if (label !== null) this.input.focus(); return; }
  const title = this.unwritten.createDiv({cls: 'image-graph-describe-title'}), heading = title.createDiv({cls: 'image-graph-describe-words'}); heading.createDiv({text: `Not written yet: ${drafts.count.toLocaleString()}`}); heading.createDiv({cls: 'image-graph-describe-why', text: note});
  // Always there, so that a second text does not move the first. It is also the way to leave nothing on the device.
  const all = title.createEl('button', {text: 'Drop all'}); all.disabled = !drafts.count;
  all.onclick = event => { if (this.live(event)) for (const {row} of this.rowsOf) if (row.state === 'left' || row.state === 'waits') drafts.drop(row); };
  for (const [n, {row, what, state, can, shows}] of said.entries()) {
   const over = row.state === 'dropped' || row.state === 'written' || row.state === 'writing', line = this.unwritten.createDiv({cls: over ? 'image-graph-describe-over' : 'image-graph-describe-draft', attr: {'data-row': ''}}), words = line.createDiv({cls: 'image-graph-describe-words'}); words.createDiv({text: what}); if (state) words.createDiv({cls: 'image-graph-describe-why', text: state});
   const button = (text: string, aria: string, action: () => void) => { line.createEl('button', {text, attr: {'aria-label': `${aria}: ${what}`}}).onclick = event => { if (this.live(event)) action(); }; };
   if (row.state === 'dropped') button('Put back', 'Put back', () => drafts.putBack(row));
   // Another tab can have taken the row in the same moment.
   if (can) button('Write', 'Write', () => { if (row.state === 'left') this.send(row, this.rowsOf[n].plan, row); });
   if (shows) button('Edit', 'Edit', () => this.resume(row));
   if (!over) button('Drop', 'Do not write', () => drafts.drop(row));
  }
  this.unwritten.scrollTop = scroll;
  const lines = [...this.unwritten.querySelectorAll<HTMLElement>('[data-row]')];
  if (said.some(({row}, n) => places.has(row) && places.get(row) !== lines[n].offsetTop - this.unwritten.offsetTop)) this.deadUntil = Date.now() + DEAD_MS;
  if (label === null) return;
  // A person who works with keys stays where they were: the same button, or the nearest one.
  const at = Math.max(0, said.findIndex(({row}) => row === was[held]?.row)), buttons = (line: HTMLElement | undefined) => [...line?.querySelectorAll('button') ?? []];
  (buttons(lines[at]).find(one => one.textContent === label) ?? [...lines.slice(at), ...lines.slice(0, at).reverse()].flatMap(buttons)[0] ?? this.input).focus({preventScroll: true});
 }
 /** A second click, or one that was meant for a row that has just moved, does nothing. A key goes to the button that has the focus. */
 private live(event: MouseEvent): boolean { return event.detail === 0 || event.detail < 2 && Date.now() >= this.deadUntil; }
 /** For a person who does not see the images: which one is in hand, what it says, and when none is left. */
 private tell(): void {
  this.win.clearTimeout(this.aloudTimer);
  this.aloudTimer = this.win.setTimeout(() => {
   if (!this.isOpen || !this.name) return;
   const {hand} = this, order = this.order(), left = order.filter(id => this.heldOf(id).state === 'bare').length;
   this.put(this.aloud, `${this.hooks.drafts.count ? `Not written yet: ${this.hooks.drafts.count.toLocaleString()}. ` : ''}${hand.length === 1 ? `${this.nameOf(hand[0])}: ${this.plate(hand[0])?.text ?? ''}` : `${images(hand.length)} selected`}. ${left ? `${left.toLocaleString()} without “${this.name}”` : `Each image here has “${this.name}”`}.`);
  }, 250);
 }
}

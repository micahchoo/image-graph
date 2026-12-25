import {FuzzySuggestModal, Modal, type App, type FuzzyMatch} from 'obsidian';
import type {GraphHost, ImageRecord} from './types';
import {folderIn} from './answer-modal';
import {ignoreHeld} from './dom';
import {baseName} from './links';
import {openNote} from './open-note';
import {reasonOf, say} from './say';
import {drawThumb} from './thumb';
import {Net, bearing, cluesOf, type Clue, type Step, type Way} from './ways';
import {ARROWS, clueText, clueWord, copyText, headText, leadText, lineText, originOf, pastText, saidBy, wordOf} from './ways-text';

type Host = Pick<GraphHost, 'getSnapshot' | 'subscribe' | 'thumbnail' | 'refusals' | 'connectPairs' | 'undo' | 'nextStep' | 'noteImages' | 'findIndex' | 'damagedFiles'>;
export interface WaysDoors {/** Show these images and their lines, one row for each way. */ show(ways: readonly Way[]): void; look(id: string): void; copy(text: string): Promise<void>; link(id: string): string; closed(): void}
/** What a sync brings can put another row under a still pointer. A press so soon after it was meant for the row before. */
const STILL_MS = 600;
/** Rows of one way. A longer one is no answer that a person reads. */
const ROWS = 300;

class ImagePicker extends FuzzySuggestModal<ImageRecord> {
 constructor(app: App, private readonly host: Host, private readonly images: ImageRecord[], heading: string, private readonly chosen: (id: string) => void) { super(app); this.setPlaceholder(heading); this.modalEl.addClass('image-graph-picker'); this.limit = 60; }
 getItems(): ImageRecord[] { return this.images; }
 getItemText({path}: ImageRecord): string { return path; }
 renderSuggestion({item}: FuzzyMatch<ImageRecord>, el: HTMLElement): void {
  el.addClass('image-graph-ways-offer'); const canvas = el.createEl('canvas', {attr: {width: '96', height: '96', 'aria-hidden': 'true'}}); drawThumb(canvas, ready => this.host.thumbnail(item, ready, 96));
  const text = el.createDiv(); text.createDiv({cls: 'image-graph-picker-name', text: baseName(item.path)}); text.createDiv({cls: 'image-graph-picker-sub', text: folderIn(item.path)});
 }
 onChooseItem({id}: ImageRecord): void { this.chosen(id); }
}

/** What was here before the list was drawn again. An image can be in another way now, and is the same image for the person. */
function visible(list: HTMLElement, is = ''): HTMLElement | undefined {
 const all = [...list.querySelectorAll<HTMLElement>('[data-is]')].filter(el => el.checkVisibility()), image = is.startsWith('image ') ? is.split(' ').at(-1) : undefined;
 return all.find(el => el.dataset.is === is) ?? (image === undefined ? undefined : all.find(el => el.dataset.is?.startsWith('image ') && el.dataset.is.split(' ').at(-1) === image));
}

/** How two images belong together: the ways between them by lines, and apart from those what their notes and properties share. It reads, and only the button of a guess makes a line. */
export class WaysModal extends Modal {
 private readonly pair: [string | null, string | null];
 private stops: Array<() => void> = []; private seen: IntersectionObserver | null = null;
 private net: Net | null = null; private of: unknown = null;
 private images = new Map<string, ImageRecord>(); private regions = new Map<string, string>();
 private ways: readonly Way[] = []; private guesses: readonly Way[] = []; private shared: readonly Clue[] = [];
 private readonly draws = new Map<Element, () => void>();
 private slots: HTMLButtonElement[] = []; private lead!: HTMLElement; private list!: HTMLElement; private problem!: HTMLElement; private go!: HTMLButtonElement; private take!: HTMLButtonElement;
 private drawn = ''; private asked = ''; private busy = false; private until = 0;
 constructor(app: App, private readonly host: Host, [a, b]: readonly [string | null, string | null], private readonly out: WaysDoors) { super(app); this.pair = [a, b]; }

 onOpen(): void {
  const {contentEl, host} = this; this.modalEl.addClass('image-graph-suggest', 'image-graph-ways'); ignoreHeld(this.modalEl); this.titleEl.setText('How they connect');
  const pair = contentEl.createDiv({cls: 'image-graph-ways-pair'});
  this.slots = [0, 1].map(n => { const slot = pair.createEl('button'); slot.onclick = event => { if (event.detail < 2) this.choose(n); }; return slot; });
  this.lead = contentEl.createEl('p', {cls: 'image-graph-suggest-lead', attr: {role: 'status'}});
  this.list = contentEl.createDiv({cls: 'image-graph-suggest-list'});
  const foot = contentEl.createDiv({cls: 'image-graph-suggest-foot'}); this.problem = foot.createDiv({cls: 'image-graph-name-problem', attr: {role: 'alert'}});
  const buttons = foot.createDiv({cls: 'image-graph-suggest-buttons'}); this.go = buttons.createEl('button', {cls: 'mod-cta', text: 'Show in the graph'}); this.take = buttons.createEl('button', {text: 'Copy as text'});
  this.go.onclick = event => { if (event.detail < 2 && this.ways.length) { const {ways} = this; this.close(); this.out.show(ways); } };
  this.take.onclick = event => { if (event.detail < 2) void this.work(async () => { await this.out.copy(this.text()); }); };
  this.seen = new IntersectionObserver(entries => { for (const {isIntersecting, target} of entries) if (isIntersecting) { this.draws.get(target)?.(); this.draws.delete(target); this.seen?.unobserve(target); } }, {root: this.list, rootMargin: '200px'});
  const heard = () => this.paint(); this.stops = [host.subscribe(heard), host.refusals.subscribe(() => { this.refusal++; heard(); }), host.noteImages.use(heard), host.findIndex.use(heard)];
  this.paint(); void host.refusals.load().finally(heard);
  const empty = this.pair.indexOf(null); if (empty >= 0) this.choose(empty); else contentEl.win.setTimeout(() => this.list.querySelector('summary')?.focus(), 0);
 }
 onClose(): void { for (const stop of this.stops) stop(); this.stops = []; this.seen?.disconnect(); this.draws.clear(); this.contentEl.empty(); this.out.closed(); }

 private choose(n: number): void {
  const other = this.pair[1 - n], images = [...this.images.values()].filter(({id, missing}) => !missing && id !== other).sort((a, b) => a.path.localeCompare(b.path));
  new ImagePicker(this.app, this.host, images, n ? 'Which is the second image?' : 'Which is the first image?', id => {
   if (!this.stops.length) return; this.pair[n] = id; this.paint();
   // Obsidian gives the focus back to what had it, so the answer gets it after that.
   const next = this.pair.indexOf(null); if (next >= 0) this.choose(next); else this.contentEl.win.setTimeout(() => { (this.list.querySelector<HTMLElement>('summary') ?? this.slots[n]).focus(); }, 0);
  }).open();
 }

 private readonly name = (id: string): string => {
  const image = this.images.get(id); if (!image) return 'unknown image';
  const own = baseName(image.path); return (this.twice.get(own) ?? 0) > 1 ? `${image.path.split('/').pop()} (${folderIn(image.path)})` : own;
 };
 /** How many images have each name. */
 private twice = new Map<string, number>();
 private readonly region = (id: string): string | undefined => this.regions.get(id);

 private read(): void {
  const {host} = this, snapshot = host.getSnapshot(); if (snapshot === this.of) return;
  this.of = snapshot; this.net = new Net(snapshot); this.images = new Map(snapshot.images.map(image => [image.id, image])); this.regions = new Map(snapshot.regions.map(({id, label}) => [id, label])); this.twice = new Map();
  for (const {path, missing} of snapshot.images) if (!missing) { const own = baseName(path); this.twice.set(own, (this.twice.get(own) ?? 0) + 1); }
 }
 /** What the clues were read from. Many images have many, and a key or a refusal is no reason to read them again. */
 private clues: {from: readonly unknown[]; list: Clue[]} = {from: [], list: []};
 /** What the last answer was made from, and how often a refusal was heard. */
 private answered: readonly unknown[] = []; private refusal = 0;
 private readClues(): Clue[] {
  const {noteImages, findIndex, refusals} = this.host, from = [noteImages.now, findIndex.facts, refusals.folders().join('\n')];
  if (from.some((part, n) => part !== this.clues.from[n])) this.clues = {from, list: cluesOf(noteImages.now, findIndex.facts, refusals.leftOut)};
  return this.clues.list;
 }

 private paint(): void {
  if (!this.stops.length) return;
  this.read(); const {host, net, slots} = this, [a, b] = this.pair, known = (id: string | null): id is string => id !== null && this.images.has(id);
  for (const [n, id] of this.pair.entries()) this.slot(slots[n], n, id);
  if (!known(a) || !known(b)) { this.answered = []; this.ways = this.guesses = this.shared = []; this.put(known(a) || known(b) ? 'Choose the other image.' : 'Choose two images.', '', () => {}); return; }
  const damaged = host.damagedFiles().length > 0, reading = !host.noteImages.now || !host.findIndex.facts, {refused} = host.refusals, clues = this.readClues();
  // The readers of the notes speak often while they read. In a large vault an answer takes a part of a second, so it is worked out again only when it can be another one.
  const from = [net, clues, a, b, damaged, reading, host.noteImages.late, host.findIndex.late, this.refusal]; if (from.every((part, n) => part === this.answered[n])) return; this.answered = from;
  const {ways, more} = net!.ways(a, b);
  this.ways = ways; const direct = ways.find(({steps}) => steps.length === 1)?.steps[0].lines ?? []; this.shared = ways.length ? net!.shared(a, b, clues, refused).filter(clue => !saidBy(clue, direct)) : []; this.guesses = ways.length ? [] : net!.guesses(a, b, clues, refused);
  const lead = leadText({ways, more, damaged, lines: net!.size, reach: ways.length ? [0, 0] : [net!.reach(a), net!.reach(b)], names: [this.name(a), this.name(b)]});
  const late = host.noteImages.late || host.findIndex.late ? ' Obsidian is still reading your notes, so more can come.' : '';
  const about = reading ? 'Reading what your notes and properties say…' : ways.length ? this.shared.length ? `Nobody drew this: what the two share.${late}` : late.trim()
   : (this.guesses.length ? 'Nobody drew these. Your notes and properties say that these images share something, and that is only a guess at how they belong together.' : 'Your notes and properties give no guess either.') + late;
  const shows = (steps: readonly Step[]) => steps.map(({from, to, lines, clues: found}) => [from, to, this.name(to), this.images.get(to)?.missing, lines.map(line => [line.id, wordOf(line), lineText(line, from, this.name, this.region), originOf(line)?.link]), found.map(clueText)]);
  this.put(lead, JSON.stringify([a, b, this.name(a), about, ways.map(way => shows(way.steps)), this.shared.map(clueText), this.guesses.map(way => shows(way.steps))]), () => {
   for (const [n, way] of ways.entries()) this.way(way, n, ways.length);
   if (about) this.list.createEl('p', {cls: 'image-graph-ways-about', text: about});
   if (this.shared.length) { const box = this.list.createDiv({cls: 'image-graph-ways-steps is-guess'}), joined = ways[0].steps.length === 1; for (const clue of this.shared) this.clue(box, clue, a, b, !joined); }
   for (const [n, way] of this.guesses.entries()) this.way(way, n, this.guesses.length);
  });
 }
 private slot(slot: HTMLButtonElement, n: number, id: string | null): void {
  const image = id === null ? undefined : this.images.get(id), says = JSON.stringify([id, image?.path, image?.missing]); if (slot.dataset.says === says) return; slot.dataset.says = says; slot.empty();
  const name = image ? this.name(image.id) : n ? 'Choose the second image' : 'Choose the first image';
  if (image) { const canvas = slot.createEl('canvas', {attr: {width: '144', height: '144', 'aria-hidden': 'true'}}); drawThumb(canvas, ready => this.host.thumbnail(image, ready, 144)); slot.setAttribute('aria-label', `Choose another image than “${name}”`); }
  slot.createSpan({text: name});
 }
 /** Draw the list again only when it says something else, and leave the person where they were in it. */
 private put(lead: string, says: string, draw: () => void): void {
  if (this.lead.textContent !== lead) this.lead.setText(lead);
  if (says !== this.drawn || !says) {
   const {list} = this, asked = this.pair.join(' '), same = asked === this.asked, active = list.doc.activeElement, held = same && active && list.contains(active) ? active.closest<HTMLElement>('[data-is]')?.dataset.is : undefined, top = same ? list.scrollTop : 0, find = (is: string | undefined) => visible(list, is), over = same ? list.querySelector<HTMLElement>('button[data-is]:hover') : null, stood = over?.getBoundingClientRect().top ?? 0;
   const boxed = same && !!list.querySelector('details'), open = new Set([...list.querySelectorAll<HTMLElement>('details[open]')].map(el => el.dataset.is)), inList = held !== undefined || !!active && list.contains(active);
   if (this.drawn && same) this.until = Date.now() + STILL_MS;
   this.drawn = says; this.asked = asked; this.seen?.disconnect(); this.draws.clear(); list.empty(); draw();
   const boxes = [...list.querySelectorAll('details')]; for (const box of boxes) box.open = boxed && open.has(box.dataset.is);
   // The way that was open can be gone. Only a person who closed all of them wants none open.
   if (boxes.length && !boxes.some(box => box.open)) boxes[0].open = !boxed || open.size > 0;
   list.scrollTop = top; const still = over && find(over.dataset.is); if (still) list.scrollTop += still.getBoundingClientRect().top - stood;
   if (inList) { const at = held === undefined ? undefined : find(held); (at?.matches('details') ? at.querySelector('summary') : at ?? list.querySelector('summary') ?? this.slots[0])?.focus({preventScroll: true}); }
   list.toggleClass('is-hidden', !says);
  }
  this.go.disabled = !this.ways.length; this.take.disabled = !this.ways.length && !this.guesses.length;
 }

 private way(way: Way, n: number, of: number): void {
  const {steps} = way, key = `way ${steps.map(({to}) => to).join(' ')}`, box = this.list.createEl('details', {cls: 'image-graph-ways-way', attr: {'data-is': key}}), head = box.createEl('summary');
  head.createSpan({cls: 'image-graph-suggest-title', text: headText(way, n + 1, of)}); const past = pastText(way, this.name); if (past) head.createSpan({cls: 'image-graph-suggest-sub', text: past});
  const list = box.createDiv({cls: 'image-graph-ways-steps', attr: {role: 'list'}}); this.picture(list, steps[0].from, key);
  for (const step of steps.slice(0, ROWS)) {
   const row = list.createDiv({cls: `image-graph-ways-step${step.lines.length ? '' : ' is-guess'}`, attr: {role: 'listitem'}});
   for (const line of step.lines) {
    const el = row.createDiv({cls: 'image-graph-ways-line'}), more = lineText(line, step.from, this.name, this.region), origin = originOf(line);
    el.createSpan({cls: 'image-graph-ways-sign', text: {'→': '↓', '←': '↑', '↔': '↕', '–': '|'}[ARROWS[bearing(line, step.from)]], attr: {'aria-hidden': 'true'}});
    const text = el.createDiv(); text.createDiv({cls: 'image-graph-ways-word', text: wordOf(line)}); if (more) text.createDiv({cls: 'image-graph-suggest-sub', text: more});
    if (origin) { const door = text.createEl('button', {cls: 'image-graph-ways-origin', text: `${origin.kind} “${origin.name}”`, attr: {'data-is': `origin ${key} ${line.id}`}}); door.onclick = () => { if (Date.now() >= this.until) this.visit(origin.link); }; }
   }
   for (const clue of step.clues) this.clue(row, clue, step.from, step.to, true);
   this.picture(list, step.to, key);
  }
  if (steps.length > ROWS) list.createEl('p', {cls: 'image-graph-suggest-sub', text: `The other ${(steps.length - ROWS).toLocaleString()} steps are not listed here.`});
 }
 /** The window stays when there is nothing to go to. */
 private visit(link: string): void { void this.work(async () => { if (await openNote(this.app, link)) this.close(); }); }
 private picture(list: HTMLElement, id: string, way: string): void {
  const image = this.images.get(id), row = list.createDiv({cls: 'image-graph-ways-image', attr: {role: 'listitem'}}), button = row.createEl('button', {attr: {'aria-label': `Show “${this.name(id)}” in the graph`, 'data-is': `image ${way} ${id}`}}), canvas = button.createEl('canvas', {attr: {width: '96', height: '96', 'aria-hidden': 'true'}});
  if (image && !image.missing) { this.draws.set(button, () => drawThumb(canvas, ready => this.host.thumbnail(image, ready, 96))); this.seen?.observe(button); }
  button.createSpan({text: this.name(id)}); if (image?.missing) row.createSpan({cls: 'image-graph-suggest-sub', text: 'Not in the vault now'});
  button.onclick = event => { if (event.detail > 1 || Date.now() < this.until) return; this.close(); this.out.look(id); };
 }
 private clue(row: HTMLElement, clue: Clue, from: string, to: string, offer: boolean): void {
  const el = row.createDiv({cls: 'image-graph-ways-line is-guess'}), key = `clue ${from} ${to} ${clueText(clue)}`; el.createSpan({cls: 'image-graph-ways-sign', text: '?', attr: {'aria-hidden': 'true'}});
  const text = el.createDiv(); text.createDiv({text: clueText(clue)});
  if (clue.kind === 'note') { const door = text.createEl('button', {cls: 'image-graph-ways-origin', text: 'Open the note', attr: {'data-is': `open ${key}`}}); door.onclick = () => { if (Date.now() >= this.until) this.visit(clue.note); }; }
  if (!offer) return;
  const word = clueWord(clue), button = text.createEl('button', {cls: 'image-graph-ways-origin', text: `Draw a line “${word}”`, attr: {'aria-label': `Draw a line “${word}” from “${this.name(from)}” to “${this.name(to)}”`, 'data-is': key}});
  button.onclick = event => { if (event.detail < 2 && Date.now() >= this.until) void this.work(() => this.draw(clue, from, to)); };
 }
 private async draw(clue: Clue, from: string, to: string): Promise<void> {
  const {host} = this, relation = clueWord(clue), {made, gone} = await host.connectPairs([{pair: [from, to], properties: {relation, ...(clue.kind === 'note' ? {note: `[[${clue.note.replace(/\.md$/, '')}]]`} : {})}}]), step = made ? host.nextStep('undo') : null;
  say(made ? `“${this.name(from)}” and “${this.name(to)}” have a line “${relation}” now.` : gone ? 'No line was made: one of the images is not in the vault now.' : 'No line was made: the two have one already.', step ? {label: 'Undo', action: () => host.undo(step.id)} : {});
 }
 private text(): string { const [a, b] = this.pair as [string, string]; return copyText(this.ways.length ? this.ways : this.guesses, [this.name(a), this.name(b)], id => this.out.link(id), this.name, this.region); }
 private async work(action: () => Promise<void>): Promise<void> {
  if (this.busy) return; this.busy = true; this.problem.empty();
  try { await action(); } catch (error) { this.problem.setText(reasonOf(error)); } finally { this.busy = false; }
 }
}

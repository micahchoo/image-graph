import {setIcon} from 'obsidian';
import type {ImageRecord} from './types';
import type {Facts} from './facts';
import type {FindIndex} from './find-index';
import {choosing, countWords, dropping, editing, empty, entering, finished, look, remarkWords, saying, starting, taking, testing, ticking, typedIn, typing, wordless, type EditorLook, type FindLook, type FindState, type Row, type ValueLine} from './find-state';
import {NO_QUESTION, asks, fieldName, images, sentence, shown, type How, type Question, type Reason, type Test} from './question';
import {baseName} from './links';

/** What the panel needs of the workspace around it. */
export interface FindHooks {
 readonly index: FindIndex;
 readonly touch: () => boolean;
 thumbnail(image: ImageRecord, ready: () => void): CanvasImageSource | null;
 /** The images on screen can be fewer than the vault has, in an exploration. */
 onScreen(id: string): boolean;
 readonly exploring: () => boolean;
 selected(id: string): boolean;
 damaged(): number;
 /** The name of the note that a save writes over, or nothing when a save makes a new one. */
 note(): string | undefined;
 /** What to say of this question and this answer, asked each time they are shown. */
 news(now: {asked: Question; ids: readonly string[]}): {text: string; label?: string; action?: () => void} | null;
 /** Another question or another answer. */
 answered(): void;
 go(id: string): void; toggle(id: string): void;
 select(ids: readonly string[]): void; explore(ids: readonly string[]): void; save(): void;
 menu(at: {clientX: number; clientY: number}): void;
 closed(): void;
}

const ROW = 36, TOUCH_ROW = 46;
/** Rows drawn above and below the part in view, so that a scroll finds them there. */
const MARGIN = 6;

/**
 * One field to type in, the conditions as buttons, the number, and the images.
 *
 * Focus stays in the field while the list is walked, so a person can always type on. Whatever is
 * typed is a search already; the first lines offer what the words can mean here, each with the
 * number of images it gives, and never one that gives none.
 *
 * Every key and click is an act of `find-state.ts`, and everything on screen comes from one `look`
 * at the state and the facts. What is kept here besides is only where a person stands in the list.
 */
export class FindPanel {
 readonly el: HTMLElement;
 private state: FindState = starting(NO_QUESTION); private facts: Facts | null = null; private seen: FindLook = look(null, this.state);
 private readonly input: HTMLInputElement; private readonly chips: HTMLElement; private readonly count: HTMLElement; private readonly aloud: HTMLElement;
 private readonly selectButton: HTMLButtonElement; private readonly exploreButton: HTMLButtonElement; private readonly saveButton: HTMLButtonElement; private readonly moreButton: HTMLButtonElement;
 private readonly remarks: HTMLElement; private readonly newsLine: HTMLElement; private readonly editor: HTMLElement; private readonly list: HTMLElement; private readonly sheet: HTMLElement;
 private drawn = new Map<number, HTMLElement>(); private active = -1;
 private release: (() => void) | null = null; private aloudTimer: number | undefined; /** The key that opened the panel can still be down. */ private keyHeld = false; private readonly id = `image-graph-find-${Math.random().toString(36).slice(2, 9)}`;
 private readonly sizes: ResizeObserver;
 /** For each line, how many lines that can be chosen stand up to it. */
 private places: number[] = [];
 /** The editor on screen, by the condition it is for. A key in it changes its parts and never the field that is typed in. */
 private editorParts: {of: string; tell: (editor: EditorLook) => void} | null = null;

 constructor(parent: HTMLElement, private readonly hooks: FindHooks) {
  this.el = parent.createDiv({cls: 'image-graph-find is-hidden', attr: {role: 'search', 'aria-label': 'Find images', 'data-ignore-swipe': 'true'}});
  const top = this.el.createDiv({cls: 'image-graph-find-top'});
  this.input = top.createEl('input', {type: 'text', attr: {role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'true', 'aria-controls': `${this.id}-list`, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search'}});
  const close = top.createEl('button', {cls: 'image-graph-icon-button', attr: {'aria-label': 'Close find'}}); setIcon(close, 'x'); close.onclick = () => this.close();
  this.chips = this.el.createDiv({cls: 'image-graph-find-chips', attr: {role: 'group', 'aria-label': 'Conditions'}});
  const summary = this.el.createDiv({cls: 'image-graph-find-summary'});
  this.count = summary.createSpan({cls: 'image-graph-find-count'});
  const act = (label: string, action: () => void) => { const button = summary.createEl('button', {text: label}); button.onclick = action; return button; };
  this.selectButton = act('Select', () => hooks.select(this.here())); this.exploreButton = act('Explore', () => hooks.explore(this.ids)); this.saveButton = act('Save…', () => hooks.save()); this.saveButton.addClass('image-graph-find-save');
  this.moreButton = summary.createEl('button', {cls: 'image-graph-icon-button', attr: {'aria-label': 'More for the images found', 'aria-haspopup': 'menu'}}); setIcon(this.moreButton, 'more-horizontal');
  this.moreButton.onclick = () => { const at = this.moreButton.getBoundingClientRect(); hooks.menu({clientX: at.left, clientY: at.bottom}); };
  this.newsLine = this.el.createDiv({cls: 'image-graph-find-news is-hidden', attr: {role: 'status'}});
  this.remarks = this.el.createDiv({cls: 'image-graph-find-remarks'});
  this.editor = this.el.createDiv({cls: 'image-graph-find-editor is-hidden'});
  this.list = this.el.createDiv({cls: 'image-graph-find-list'}); this.sheet = this.list.createDiv({attr: {role: 'listbox', id: `${this.id}-list`, 'aria-label': 'Suggestions and images'}});
  this.aloud = this.el.createDiv({cls: 'image-graph-sr-only', attr: {role: 'status', 'aria-live': 'polite'}});
  this.input.oninput = () => { this.active = -1; this.act(typing(this.state, this.input.value)); };
  this.el.onkeydown = event => this.key(event);
  this.list.onscroll = () => this.paint();
  this.sizes = new ResizeObserver(() => this.paint()); this.sizes.observe(this.list);
 }

 get open(): boolean { return this.release !== null; }
 /** Whether `ids` answers the question. It does not until the facts have been read once. */
 get ready(): boolean { return this.facts !== null; }
 /** What is asked now, with the condition in the editor when it says something. */
 get question(): Question { return this.seen.asked; }
 /** The answer, in the order of the vault. The same list for as long as it says the same. */
 get ids(): readonly string[] { return this.seen.ids; }
 /** Nothing is asked and nothing is being changed. */
 get empty(): boolean { return empty(this.state); }
 private get rows(): readonly Row[] { return this.seen.rows; }
 private get win(): Window { return this.el.ownerDocument.defaultView ?? window; }
 private here(): string[] { return this.ids.filter(id => this.hooks.onScreen(id)); }

 show(focus = true): void {
  if (!this.release) { this.el.removeClass('is-hidden'); this.release = this.hooks.index.use(() => this.heard()); this.facts = this.hooks.index.facts; this.update(); }
  if (focus) { this.keyHeld = true; this.input.focus(); this.input.select(); }
 }
 /** The question stays, so that opening it again goes on from there. */
 close(): void { if (!this.release) return; this.dispose(); this.el.addClass('is-hidden'); this.act(finished(this.state)); this.hooks.closed(); }
 destroy(): void { this.dispose(); this.sizes.disconnect(); }
 private dispose(): void { this.release?.(); this.release = null; this.facts = null; this.win.clearTimeout(this.aloudTimer); }
 /** Put a question from somewhere else on screen. */
 start(question: Question): void { this.top(); this.act(starting(question)); }
 /** Something around the panel changed: what is selected, which images are on screen, or what was saved. */
 refresh(): void { if (this.open) { this.summary(); this.paint(true); } }

 private heard(): void {
  const at = this.rows[this.active], image = at?.kind === 'image' ? at.image.id : null;
  this.facts = this.hooks.index.facts; this.update();
  // The list can have grown above the image a person stands on.
  if (image) this.active = this.rows.findIndex(row => row.kind === 'image' && row.image.id === image);
  this.paint(true);
 }
 private act(next: FindState): void { this.state = next; this.update(); }
 private top(): void { this.active = -1; this.list.scrollTop = 0; }
 /** An act that begins at the top of a list, with the focus in the field. */
 private go(next: FindState): void { this.top(); this.act(next); this.input.focus(); }
 private back(): void { this.go(finished(this.state)); }
 private update(): void {
  const before = this.seen.ids; this.seen = look(this.facts, this.state);
  const {ids} = this.seen; if (ids.length === before.length && ids.every((id, n) => id === before[n])) this.seen = {...this.seen, ids: before};
  const typed = typedIn(this.state); if (this.input.value !== typed) this.input.value = typed;
  this.drawChips(); this.fill(); this.summary(); this.hooks.answered();
 }

 private drawChips(): void {
  const {chips, words, asked: question} = this.seen, held = this.chips.contains(this.el.ownerDocument.activeElement);
  this.chips.empty();
  const chip = (text: string, active: boolean, change: () => void, drop: () => void) => {
   const el = this.chips.createDiv({cls: 'image-graph-find-chip'}); el.toggleClass('is-active', active);
   el.createEl('button', {text, attr: {'aria-label': `Change: ${text}`}}).onclick = change;
   el.createEl('button', {cls: 'image-graph-find-drop', text: '×', attr: {'aria-label': `Remove: ${text}`}}).onclick = drop;
  };
  for (const [at, {words: text, active}] of chips.entries()) chip(text, active, () => this.go(editing(this.state, at)), () => this.go(dropping(this.state, at)));
  // The field shows the words, but not while it is used to look for a property or a value.
  if (words) chip(words, false, () => this.back(), () => this.go(wordless(this.state)));
  if (!this.state.editing && !this.state.choosing && asks(question)) this.chips.createEl('button', {cls: 'image-graph-find-add', text: '+ Condition', attr: {'aria-label': 'Add a condition'}}).onclick = () => this.go(choosing(this.state));
  this.chips.toggleClass('is-hidden', !this.chips.childElementCount);
  if (held) this.input.focus();
 }

 private summary(): void {
  const {facts, seen} = this, on = asks(seen.asked), n = this.ids.length, here = this.hooks.exploring() ? this.here().length : n, words = countWords(facts, seen, here), note = this.hooks.note(), {late} = this.hooks.index;
  if (this.count.textContent !== words) {
   this.count.setText(words); this.win.clearTimeout(this.aloudTimer);
   // Said once the person pauses. Each letter gives another number.
   this.aloudTimer = this.win.setTimeout(() => this.aloud.setText(words), 700);
  }
  const button = (el: HTMLButtonElement, text: string, usable: boolean) => { if (el.textContent !== text) el.setText(text); el.toggleClass('is-hidden', !on); el.disabled = !usable; };
  button(this.selectButton, here < n ? `Select ${here.toLocaleString()} here` : `Select ${n.toLocaleString()}`, here > 0); button(this.exploreButton, 'Explore', n > 0); button(this.saveButton, note === undefined ? 'Save…' : `Save to “${note}”`, !!facts);
  this.moreButton.toggleClass('is-hidden', !on);
  // What a note was before is not news.
  const news = facts && on && !late ? this.hooks.news(seen) : null; this.newsLine.toggleClass('is-hidden', !news);
  if (this.newsLine.textContent !== (news?.text ?? '') + (news?.label ?? '')) { this.newsLine.empty(); if (news) { this.newsLine.createSpan({text: news.text}); if (news.label) this.newsLine.createEl('button', {text: news.label}); } }
  const act = this.newsLine.querySelector('button'); if (act) act.onclick = () => news?.action?.();
  const remarks = remarkWords(facts, {late, damaged: this.hooks.damaged()}); if (this.remarks.textContent !== remarks) this.remarks.setText(remarks);
 }

 // ---- the list ---------------------------------------------------------------------------

 private fill(): void {
  const {state, seen: {asked: question, reasons, editor, rows}} = this, clause = state.editing?.clause;
  this.input.placeholder = clause ? 'Look for a value' : state.choosing ? 'Look for a property' : question.clauses.length ? 'Narrow it with a word' : 'Turner, sea, before 1910, no region…';
  this.input.setAttribute('aria-label', clause ? `Look for a value of ${fieldName(clause.field, clause.name)}` : state.choosing ? 'Look for a property' : 'Find images by a word, a property, a tag or a relation');
  this.el.toggleClass('is-editing', !!editor); this.editor.toggleClass('is-hidden', !editor && !reasons.length); this.editor.toggleClass('is-why', !editor);
  if (editor) this.drawEditor(editor); else { this.editorParts = null; this.drawReasons(reasons); }
  let place = 0; this.places = rows.map(row => row.kind === 'head' ? place : ++place);
  if (this.active >= rows.length) this.active = -1;
  this.paint(true);
 }
 /** Why nothing is found, and the ways on. */
 private drawReasons(reasons: readonly Reason[]): void {
  this.editor.empty();
  for (const {text, label, question} of reasons) {
   if (text) this.editor.createEl('p', {text});
   if (label && question) this.editor.createEl('button', {text: label}).onclick = () => this.go(starting(question));
  }
 }
 private get rowHeight(): number { return this.hooks.touch() ? TOUCH_ROW : ROW; }
 /** Only the rows in view are in the page. */
 private paint(again = false): void {
  if (!this.open) return;
  const height = this.rowHeight, {rows} = this, from = Math.max(0, Math.floor(this.list.scrollTop / height) - MARGIN), to = Math.min(rows.length, Math.ceil((this.list.scrollTop + this.list.clientHeight) / height) + MARGIN);
  this.sheet.style.height = `${rows.length * height}px`; this.list.style.height = `${rows.length * height}px`; this.list.toggleClass('is-hidden', !rows.length);
  for (const [at, el] of this.drawn) if (again || at < from || at >= to) { el.remove(); this.drawn.delete(at); }
  let after: HTMLElement | null = null;
  for (let at = from; at < to; at++) {
   let el = this.drawn.get(at);
   if (!el) { el = this.row(rows[at], at); el.style.transform = `translateY(${at * height}px)`; el.style.height = `${height}px`; this.drawn.set(at, el); if (after) after.after(el); else this.sheet.prepend(el); }
   el.toggleClass('is-active', at === this.active); after = el;
  }
  const active = this.active >= 0 && this.drawn.has(this.active) ? `${this.id}-${this.active}` : null;
  if (active) this.input.setAttribute('aria-activedescendant', active); else this.input.removeAttribute('aria-activedescendant');
 }
 private row(row: Row, at: number): HTMLElement {
  const el = this.sheet.createDiv({cls: `image-graph-find-row is-${row.kind}`});
  if (row.kind === 'head') { el.setAttribute('role', 'presentation'); el.setText(row.text); return el; }
  for (const [name, value] of Object.entries({id: `${this.id}-${at}`, role: 'option', 'aria-setsize': this.places.at(-1) ?? 0, 'aria-posinset': this.places[at], 'aria-selected': row.kind === 'image' && this.hooks.selected(row.image.id)})) el.setAttribute(name, String(value));
  if (row.kind === 'image') {
   const canvas = el.createEl('canvas', {attr: {'aria-hidden': 'true', width: '64', height: '64'}}); this.picture(canvas, row.image);
   const text = el.createDiv({cls: 'image-graph-find-text'}), folder = row.image.path.split('/').slice(0, -1).join('/');
   text.createDiv({text: baseName(row.image.path)}); if (folder) text.createDiv({cls: 'image-graph-find-sub', text: folder});
   el.toggleClass('is-selected', this.hooks.selected(row.image.id));
  } else {
   const icon = el.createSpan({cls: 'image-graph-find-icon'}); setIcon(icon, row.kind === 'field' ? 'list' : 'filter'); const n = row.kind === 'field' ? row.field.count : row.count;
   el.createSpan({cls: 'image-graph-find-text', text: rowWords(row)});
   el.createSpan({cls: 'image-graph-find-number', text: n.toLocaleString(), attr: {'aria-label': images(n)}});
  }
  // The press must not take the focus out of the field.
  el.onmousedown = event => event.preventDefault();
  el.onclick = event => this.take(at, event.shiftKey || event.ctrlKey || event.metaKey);
  return el;
 }
 private picture(canvas: HTMLCanvasElement, image: ImageRecord): void {
  const draw = () => {
   if (!canvas.isConnected) return;
   const source = this.hooks.thumbnail(image, draw), context = canvas.getContext('2d');
   if (!source || !context) return;
   const {width, height} = source as {width: number; height: number}, scale = 64 / Math.max(width, height, 1);
   context.clearRect(0, 0, 64, 64); context.drawImage(source, (64 - width * scale) / 2, (64 - height * scale) / 2, width * scale, height * scale);
  };
  draw();
 }
 private take(at: number, more: boolean): void {
  const row = this.rows[at]; if (!row || row.kind === 'head') return;
  if (row.kind !== 'image') { this.go(taking(this.state, row, this.facts)); return; }
  this.active = at; if (more) this.hooks.toggle(row.image.id); else this.hooks.go(row.image.id); this.paint(true);
  // The next arrow goes on from here. On a phone the keyboard would cover the image.
  if (!this.hooks.touch()) this.input.focus();
 }

 private key(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (this.keyHeld && event.repeat) { event.preventDefault(); event.stopPropagation(); return; }
  this.keyHeld = false;
  const {state} = this;
  // Letters here are never commands of the canvas or of Obsidian.
  if (!event.ctrlKey && !event.metaKey && !event.altKey) event.stopPropagation();
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (state.editing || state.choosing) this.back(); else if (this.input.value) this.go(wordless(state)); else this.close(); return; }
  if (event.target !== this.input) return;
  if (state.editing) { if (event.key === 'ArrowDown') { const first = this.editor.querySelector<HTMLElement>('input[type=checkbox]'); if (first) { event.preventDefault(); first.focus(); } } else if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat && this.facts) this.go(entering(state, this.seen)); } return; }
  const page = Math.max(1, Math.floor(this.list.clientHeight / this.rowHeight) - 1), step = ({ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page} as Record<string, number>)[event.key];
  if (step) { event.preventDefault(); this.walk(step); return; }
  if (event.key === 'Enter') {
   event.preventDefault(); if (event.repeat) return;
   // With no line chosen, Enter goes to the first image, as in every search, or takes the first meaning when there is no image.
   const at = this.active >= 0 ? this.active : state.choosing ? -1 : this.ids.length ? this.rows.findIndex(row => row.kind === 'image') : this.seen.offering && asks(this.question) ? 0 : -1;
   if (at >= 0) this.take(at, event.shiftKey);
  } else if (event.key === 'Backspace' && !this.input.value && !state.choosing && this.question.clauses.length && !event.repeat) { event.preventDefault(); this.go(dropping(state, this.question.clauses.length - 1)); }
 }
 private walk(step: number): void {
  const {rows} = this, one = Math.sign(step); if (!rows.some(row => row.kind !== 'head')) return;
  let at = Math.max(-1, Math.min(rows.length - 1, this.active + step));
  while (at >= 0 && at < rows.length && rows[at].kind === 'head') at += one;
  if (at >= rows.length) return;
  this.active = at;
  const height = this.rowHeight, top = Math.max(0, at) * height;
  if (top < this.list.scrollTop + height) this.list.scrollTop = at > 0 && rows[at - 1].kind === 'head' ? top - height : top; else if (top + height > this.list.scrollTop + this.list.clientHeight) this.list.scrollTop = top + height - this.list.clientHeight;
  this.paint();
 }

 // ---- one condition ----------------------------------------------------------------------

 /** The fields of the editor stay while a person types in them. Everything that says something of the images is told again. */
 private drawEditor(now: EditorLook): void {
  const {clause: {field, test}} = now, of = [this.state.editing?.at, field, test.how].join(' ');
  if (this.editorParts?.of !== of) this.editorParts = {of, tell: this.buildEditor(now)};
  this.editorParts.tell(now);
 }
 private buildEditor({clause: {test}, scope, called}: EditorLook): (now: EditorLook) => void {
  const {editor} = this, say = (next: Test) => this.act(saying(this.state, next)); editor.empty();
  const head = editor.createDiv({cls: 'image-graph-find-line'}), back = head.createEl('button', {cls: 'image-graph-icon-button', attr: {'aria-label': 'Back to the images'}}); setIcon(back, 'arrow-left'); back.onclick = () => this.back();
  head.createSpan({cls: 'image-graph-find-name', text: scope === 'image' ? called : `${scope === 'region' ? 'Region' : 'Connection'}: ${called}`});
  const how = head.createEl('select', {cls: 'dropdown', attr: {'aria-label': `Condition for ${called}`}}); how.onchange = () => { this.act(testing(this.state, how.value as How)); this.editor.querySelector('select')?.focus(); };
  const fields: Array<{input: HTMLInputElement; value: (test: Test) => string}> = [];
  const text = (caption: string, value: (test: Test) => string) => {
   const line = editor.createEl('label', {cls: 'image-graph-find-line'}); line.createSpan({text: caption});
   const input = line.createEl('input', {type: 'text', attr: {autocomplete: 'off'}}); fields.push({input, value});
   input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); this.back(); } }; return input;
  };
  if (test.how === 'contains' || test.how === 'lacks' || test.how === 'before' || test.how === 'after') { const {how: kind} = test, input = text(kind === 'before' ? 'Before' : kind === 'after' ? 'After' : 'Words', now => 'value' in now ? now.value : ''); input.oninput = () => say({how: kind, value: input.value}); }
  else if (test.how === 'from') { const from = text('From', now => now.how === 'from' ? now.from : ''), to = text('To', now => now.how === 'from' ? now.to : ''); from.oninput = to.oninput = () => say({how: 'from', from: from.value, to: to.value}); }
  const box = test.how === 'is' || test.how === 'is-not' ? editor.createDiv({cls: 'image-graph-find-values', attr: {role: 'group', 'aria-label': `Values of ${called}`}}) : null;
  const hint = editor.createEl('p', {cls: 'image-graph-find-hint', attr: {role: 'status'}}), done = editor.createEl('button', {cls: 'mod-cta image-graph-find-done'}); done.onclick = () => this.back();
  let order: string[] = [], typed: string | null = null;
  return now => {
   const hows = now.hows.map(item => item.how).join(); if ([...how.options].map(option => option.value).join() !== hows) { how.empty(); for (const {how: value, text: words} of now.hows) how.createEl('option', {text: words, attr: {value}}); }
   how.value = now.clause.test.how;
   for (const {input, value} of fields) { const next = value(now.clause.test); if (input.value !== next) input.value = next; }
   if (hint.textContent !== now.hint) hint.setText(now.hint); hint.toggleClass('is-hidden', !now.hint); if (done.textContent !== now.done) done.setText(now.done);
   if (!box || !now.values) return;
   // A line stays where it is while a person ticks. Other words, or the way back here, sort them again.
   if (typed !== this.state.typed) { order = []; typed = this.state.typed; }
   const place = new Map(order.map((key, n) => [key, n])), lines = [...now.values.lines].sort((a, b) => (place.get(a.key) ?? Infinity) - (place.get(b.key) ?? Infinity) || 0); order = lines.map(line => line.key);
   this.drawValues(box, now, lines);
  };
 }
 private drawValues(box: HTMLElement, {clause: {field}, values}: EditorLook, lines: readonly ValueLine[]): void {
  const at = box.contains(this.el.ownerDocument.activeElement) ? (this.el.ownerDocument.activeElement as HTMLElement).dataset.key : undefined, {scrollTop} = box; box.empty();
  let held: HTMLElement | null = null;
  for (const {text, key, count, all, on} of lines) {
   const line = box.createEl('label', {cls: 'image-graph-find-value'}), input = line.createEl('input', {type: 'checkbox'}); input.checked = on; input.dataset.key = key; if (key === at) held = input;
   line.createSpan({cls: 'image-graph-find-text', text: shown(field, text)}); line.createSpan({cls: 'image-graph-find-number', text: count.toLocaleString(), attr: {title: count < all ? `${images(all)} without the other conditions` : ''}});
   input.onchange = () => this.act(ticking(this.state, text, input.checked));
   input.onkeydown = event => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step) { event.preventDefault(); const every = [...box.querySelectorAll<HTMLElement>('input')], next = every.indexOf(input) + step; (next < 0 ? this.input : every[next])?.focus(); } else if (event.key === 'Enter') { event.preventDefault(); this.back(); }
   };
  }
  if (values?.remark) box.createEl('p', {text: values.remark});
  box.scrollTop = scrollTop; if (at !== undefined) (held ?? this.input).focus();
 }
}

const rowWords = (row: Row): string => row.kind === 'clause' ? sentence(row.clause) : row.kind === 'sentence' ? row.words : row.kind === 'field' ? `${fieldName(row.field.field, row.field.name)}…` : '';

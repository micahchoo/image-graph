import {FuzzySuggestModal, Modal} from 'obsidian';
import type {App, FuzzyMatch} from 'obsidian';
import type {ExplorationItem} from './explorations';
import type {Kept} from './exploration-session';
import {describeWhen} from './history';
import type {Group} from './groups';

/** Saved explorations by name, or by the images they start from, the last saved first. */
export class ExplorationPicker extends FuzzySuggestModal<ExplorationItem> {
 constructor(app: App, private readonly items: ExplorationItem[], private readonly chosen: (item: ExplorationItem) => void) {
  super(app); this.setPlaceholder('Open an exploration by its name or its first image'); this.modalEl.addClass('image-graph-picker'); this.limit = 200;
 }
 getItems(): ExplorationItem[] { return this.items; }
 getItemText(item: ExplorationItem): string { return item.about ? `${item.name} — ${item.about}` : item.name; }
 renderSuggestion({item}: FuzzyMatch<ExplorationItem>, el: HTMLElement): void {
  el.createDiv({cls: 'image-graph-picker-name', text: item.name});
  el.createDiv({cls: 'image-graph-picker-sub', text: item.readable ? `${item.about ? `${item.about} · ` : ''}${describeWhen(item.when, Date.now())}` : 'This note cannot be read as an exploration'});
 }
 onChooseItem(item: ExplorationItem): void { this.chosen(item); }
}

/** Explorations that were left without a save. */
export class LeftPicker extends FuzzySuggestModal<{name: string; about: string; kept: Kept}> {
 constructor(app: App, private readonly items: Array<{name: string; about: string; kept: Kept}>, private readonly chosen: (kept: Kept) => void) { super(app); this.setPlaceholder('Go back to an exploration you left'); this.modalEl.addClass('image-graph-picker'); }
 getItems() { return this.items; }
 getItemText(item: {name: string; about: string}): string { return `${item.name} — ${item.about}`; }
 renderSuggestion({item}: FuzzyMatch<{name: string; about: string}>, el: HTMLElement): void { el.createDiv({cls: 'image-graph-picker-name', text: item.name}); el.createDiv({cls: 'image-graph-picker-sub', text: item.about}); }
 onChooseItem(item: {kept: Kept}): void { this.chosen(item.kept); }
}

/** The groups on screen by their titles: the way to one of them without a pointer, and for a title that is too small to read. */
export class GroupPicker extends FuzzySuggestModal<{title: string; group: Group}> {
 constructor(app: App, private readonly items: Array<{title: string; group: Group}>, private readonly chosen: (group: Group) => void) { super(app); this.setPlaceholder('Select the images of a group'); this.modalEl.addClass('image-graph-picker'); /* Every group: this list is the way to the ones without a title. */ this.limit = Math.max(1, items.length); }
 getItems() { return this.items; }
 getItemText(item: {title: string}): string { return item.title; }
 onChooseItem(item: {group: Group}): void { this.chosen(item.group); }
}

/** One question: what is it called. A name that cannot be used is explained here, and nothing is closed or lost. */
export class NameModal extends Modal {
 private busy = false;
 private done = false;
 /** `use` does the work and rejects with words for the person. */
 constructor(app: App, private readonly heading: string, private readonly action: string, private readonly name: string, private readonly hint: string,
  private readonly use: (name: string) => Promise<void>, private readonly closed: () => void = () => {}) { super(app); }
 onOpen(): void {
  const {contentEl} = this;
  this.titleEl.setText(this.heading); this.modalEl.addClass('image-graph-name-modal');
  const input = contentEl.createEl('input', {type: 'text', attr: {'aria-label': 'Name', enterkeyhint: 'done', autocomplete: 'off'}}); input.value = this.name;
  const problem = contentEl.createDiv({cls: 'image-graph-name-problem', attr: {role: 'alert'}});
  if (this.hint) contentEl.createEl('p', {cls: 'image-graph-name-hint', text: this.hint});
  const buttons = contentEl.createDiv({cls: 'modal-button-container'}), go = buttons.createEl('button', {cls: 'mod-cta', text: this.action}), cancel = buttons.createEl('button', {text: 'Cancel'});
  const submit = async () => {
   if (this.busy || this.done) return;
   this.busy = true; go.disabled = true; problem.empty();
   try { await this.use(input.value); this.done = true; this.close(); }
   catch (error) { problem.setText(error instanceof Error ? error.message : String(error)); input.focus(); }
   finally { this.busy = false; go.disabled = false; }
  };
  go.onclick = () => void submit(); cancel.onclick = () => this.close();
  input.oninput = () => problem.empty();
  // The Enter that ends a word in an input method is not an answer.
  // The key that opened this can still be down, and its repeats are not a name.
  let held = true; input.onkeyup = () => { held = false; };
  input.onkeydown = event => { if (event.repeat && held) { event.preventDefault(); return; } if (!event.repeat) held = false; if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void submit(); } };
  input.focus(); input.select();
 }
 onClose(): void { this.contentEl.empty(); this.closed(); }
}

export type Choice = 'both' | 'over' | null;
/** The saved version is not the one that was opened here. Keeping both comes first, because it loses nothing. */
export class DifferentModal extends Modal {
 private choice: Choice = null;
 constructor(app: App, private readonly name: string, private readonly free: string, private readonly again: boolean, private readonly answer: (choice: Choice) => void) { super(app); }
 onOpen(): void {
  const {contentEl} = this; this.titleEl.setText('There is a different version'); this.modalEl.addClass('image-graph-name-modal');
  contentEl.createEl('p', {text: this.again ? `“${this.name}” was changed once more while this question was open. Nothing is replaced yet.` : `“${this.name}” was changed after you opened or saved it here. Another device, another tab, an edit of the note or a version that you put back can do that.`});
  const buttons = contentEl.createDiv({cls: 'modal-button-container'});
  const both = buttons.createEl('button', {cls: 'mod-cta', text: `Keep both, save mine as “${this.free}”`}), over = buttons.createEl('button', {cls: 'mod-warning', text: 'Replace the other version'}), cancel = buttons.createEl('button', {text: 'Cancel'});
  both.onclick = () => { this.choice = 'both'; this.close(); };
  over.onclick = () => { this.choice = 'over'; this.close(); };
  cancel.onclick = () => this.close();
  both.focus();
 }
 onClose(): void { this.contentEl.empty(); this.answer(this.choice); }
}

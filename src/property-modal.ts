import {Modal, type App} from 'obsidian';
import type {PropertyPlan, PropertyValue} from './types';
import {checkNewKey, propertyMessage, readNumber} from './properties';
import {images} from './question';
import {say} from './say';

type Kind = 'text' | 'number' | 'list' | 'yes' | 'no';
const KINDS: Array<[Kind, string]> = [['text', 'Text'], ['number', 'Number'], ['list', 'List'], ['yes', 'Yes'], ['no', 'No']];

/** What a plan does, in words that hold for exactly this name and these images. */
export function planText(name: string, {add, has, noNote, cannot}: PropertyPlan): string {
 const one = add.length === 1;
 return [
  add.length ? `${images(add.length)} ${one ? 'gets' : 'get'} “${name}”.` : 'No image gets it.',
  noNote ? `${noNote === 1 ? '1 of them has' : `${noNote.toLocaleString()} of them have`} no note yet, and ${noNote === 1 ? 'a note is' : 'notes are'} made.` : '',
  has ? `${images(has)} ${has === 1 ? 'has it already and keeps its value' : 'have it already and keep their values'}.` : '',
  cannot ? `${cannot === 1 ? '1 note' : `${cannot.toLocaleString()} notes`} cannot be read or found now, and ${cannot === 1 ? 'is' : 'are'} not changed.` : '',
 ].filter(Boolean).join(' ');
}

/** One property for many images. It says first how many notes change, and it only adds. To close it is to stop. */
export class PropertyModal extends Modal {
 private busy = false; private stopped = false;
 constructor(app: App, private readonly total: number, private readonly names: readonly string[], private readonly plan: (key: string) => PropertyPlan,
  private readonly add: (ids: readonly string[], key: string, value: PropertyValue, progress: (done: number, total: number) => void, stop: () => boolean) => Promise<void>, private readonly closed: () => void) { super(app); }
 onOpen(): void {
  const {contentEl} = this; this.titleEl.setText(`Add a property to ${images(this.total)}`); this.modalEl.addClass('image-graph-name-modal');
  const field = (caption: string) => { const line = contentEl.createEl('label', {cls: 'image-graph-many-field'}); line.createSpan({text: caption}); return line; };
  const name = field('Property').createEl('input', {type: 'text', attr: {autocomplete: 'off', list: 'image-graph-property-names', placeholder: 'status'}});
  const known = contentEl.createEl('datalist', {attr: {id: 'image-graph-property-names'}}); for (const text of this.names) known.createEl('option', {attr: {value: text}});
  const kind = field('Type').createEl('select', {cls: 'dropdown'}); for (const [value, text] of KINDS) kind.createEl('option', {text, attr: {value}});
  const valueField = field('Value'), value = valueField.createEl('input', {type: 'text', attr: {autocomplete: 'off'}});
  const tells = contentEl.createEl('p', {cls: 'image-graph-name-hint', attr: {role: 'status'}}), problem = contentEl.createDiv({cls: 'image-graph-name-problem', attr: {role: 'alert'}});
  const buttons = contentEl.createDiv({cls: 'modal-button-container'}), go = buttons.createEl('button', {cls: 'mod-cta'}), cancel = buttons.createEl('button', {text: 'Cancel'}); cancel.onclick = () => this.close();
  let plan: PropertyPlan | null = null;
  const look = () => {
   const typed = name.value.trim(); problem.empty(); plan = null;
   if (typed) try { checkNewKey(typed); plan = this.plan(typed); } catch (error) { problem.setText(propertyMessage(error)); }
   tells.setText(plan ? planText(typed, plan) : 'Images that have the property already keep their value. One undo takes the new property out again.');
   go.setText(plan?.add.length ? `Add to ${images(plan.add.length)}` : 'Add'); go.disabled = !plan?.add.length;
   valueField.toggleClass('is-hidden', kind.value === 'yes' || kind.value === 'no'); value.placeholder = kind.value === 'list' ? 'Items, with commas between them' : '';
  };
  const read = (): PropertyValue => {
   const text = value.value.trim();
   if (kind.value === 'yes' || kind.value === 'no') return kind.value === 'yes';
   if (!text) throw new Error('Type a value.');
   if (kind.value === 'number') return readNumber(text);
   if (kind.value === 'list') { const items = text.split(',').map(item => item.trim()).filter(Boolean); if (!items.length) throw new Error('Type a value.'); return items; }
   return text;
  };
  const submit = async () => {
   if (this.busy || !plan?.add.length) return;
   let given; try { given = read(); } catch (error) { problem.setText(propertyMessage(error)); value.focus(); return; }
   this.busy = true; go.disabled = true; problem.empty();
   try { await this.add(plan.add, name.value.trim(), given, (done, total) => { if (done % 20 === 0) go.setText(`Adding… ${done.toLocaleString()} of ${total.toLocaleString()}`); }, () => this.stopped); this.close(); }
   catch (error) { if (this.stopped) { say(propertyMessage(error)); return; } this.busy = false; look(); problem.setText(propertyMessage(error)); }
  };
  name.oninput = look; kind.onchange = look; value.oninput = () => problem.empty(); go.onclick = () => void submit();
  for (const input of [name, value]) input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing && !event.repeat) { event.preventDefault(); if (input === name && kind.value !== 'yes' && kind.value !== 'no') value.focus(); else void submit(); } };
  look(); name.focus();
 }
 onClose(): void { this.stopped = true; this.contentEl.empty(); this.closed(); }
}

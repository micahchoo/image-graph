import {Modal} from 'obsidian';
import type {App} from 'obsidian';
import type {Direction, StepView} from './history';

/** The question before a step the person can have forgotten: what it was, on what, and when. */
export class UndoModal extends Modal {
 private yes = false;
 constructor(app: App, private readonly step: StepView, private readonly direction: Direction, private readonly answer: (yes: boolean) => void) { super(app); }
 onOpen(): void {
  const {contentEl, step} = this, undo = this.direction === 'undo';
  this.titleEl.setText(undo ? 'Undo this change?' : 'Redo this change?'); this.modalEl.addClass('image-graph-undo-modal');
  contentEl.createEl('p', {cls: 'image-graph-undo-label', text: `${step.label[0].toUpperCase()}${step.label.slice(1)}`});
  contentEl.createEl('p', {text: step.what});
  contentEl.createEl('p', {cls: 'image-graph-undo-when', text: `${undo ? 'You made it' : 'You undid it'} ${step.when}.`});
  const buttons = contentEl.createDiv({cls: 'modal-button-container'});
  const go = buttons.createEl('button', {cls: 'mod-cta', text: undo ? 'Undo' : 'Redo'}), cancel = buttons.createEl('button', {text: 'Cancel'});
  go.onclick = () => { this.yes = true; this.close(); };
  cancel.onclick = () => this.close();
  go.focus();
 }
 onClose(): void { this.contentEl.empty(); this.answer(this.yes); }
}

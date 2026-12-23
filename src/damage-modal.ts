import {Modal} from 'obsidian';
import {say} from './say';
import type {App} from 'obsidian';
import {count, type DamagedFileReport} from './damage';
import {DAMAGED_ROOT, DATA_ROOT} from './folders';
import type {GraphData, GraphRepair} from './types';

/** Past this many, the files are one closed list, so that the way out is not below forty cards. */
const OPEN_CARDS = 4;

/**
 * Which data files are damaged, what is missing because of each, and the two ways back: restore
 * the file, or go on with what can be read. Restoring is named first because it loses nothing.
 * It follows the graph while it is open, so a restore is seen here without a button.
 */
export class DamageModal extends Modal {
 private ticket = 0;
 private shown = '';
 private busy = false;
 private stop: (() => void) | undefined;
 constructor(app: App, private readonly host: GraphRepair & GraphData) { super(app); }
 onOpen(): void {
  this.titleEl.setText('Damaged data files'); this.modalEl.addClass('image-graph-damage-modal');
  this.stop = this.host.subscribe(() => { if (!this.busy && this.host.damageSignature() !== this.shown) void this.render(this.host.damagedFiles().length ? 'The files changed, so this list is new.' : undefined); });
  void this.render();
 }
 onClose(): void { this.stop?.(); this.ticket++; this.contentEl.empty(); }

 private async render(...done: Array<string | undefined>): Promise<void> {
  const ticket = ++this.ticket; this.shown = this.host.damageSignature();
  const report = await this.host.damageReport();
  if (ticket !== this.ticket) return;
  const {contentEl} = this, {files} = report;
  contentEl.empty();
  const said = done.filter((line): line is string => !!line);
  if (said.length) { const box = contentEl.createDiv({cls: 'image-graph-damage-done', attr: {role: 'status'}}); for (const line of said) box.createDiv({text: line}); }
  if (!files.length) {
   contentEl.createEl('p', {text: said.length ? 'Every data file can be read.' : 'Every data file can be read. Nothing is missing from the graph.'});
   const close = contentEl.createDiv({cls: 'modal-button-container'}).createEl('button', {cls: 'mod-cta', text: 'Close'});
   close.onclick = () => this.close(); close.focus();
   return;
  }
  const one = files.length === 1;
  contentEl.createEl('p', {text: `Your pictures and notes are safe. Image Graph keeps your regions, connections and image positions in small files of its own, and it cannot read ${one ? 'one' : files.length.toLocaleString()} of them.`});
  contentEl.createEl('p', {text: `${one ? 'The file is' : 'The files are'} in the folder ${DATA_ROOT} of this vault. Restore ${one ? 'it' : 'them'} from your sync history or a backup. The graph then reads ${one ? 'it' : 'them'} again by itself.`});
  const fixable = files.filter(file => file.repairable);
  if (fixable.length > 1) this.offer(contentEl.createDiv({cls: 'image-graph-damage-all'}), `Continue without a backup, all ${fixable.length.toLocaleString()} files…`,
   `Image Graph copies each damaged file to ${DAMAGED_ROOT} and checks the copy. Then it makes each file again with what the graph shows now. What cannot be read stays only in the copies.`, 'Copy all and continue', fixable.map(file => file.path));
  let list = contentEl;
  if (files.length > OPEN_CARDS) { const more = contentEl.createEl('details', {cls: 'image-graph-damage-lost'}); more.createEl('summary', {text: `The ${files.length.toLocaleString()} files, one by one`}); list = more.createDiv(); }
  for (const file of files) this.fileCard(list, file);
  for (const line of report.hidden) contentEl.createEl('p', {cls: 'image-graph-damage-line', text: line});
  if (report.lostConnections.length) {
   const lost = contentEl.createEl('details', {cls: 'image-graph-damage-lost'});
   lost.createEl('summary', {text: `At least ${count(report.lostConnections.length, 'connection')} that image notes name and the graph cannot read`});
   lost.createEl('p', {cls: 'image-graph-damage-line', text: 'Two connections with the same images, direction and relation are one line here, because an image note names them once.'});
   const names = lost.createEl('ul');
   for (const line of report.lostConnections.slice(0, 200)) names.createEl('li', {text: line});
   if (report.lostConnections.length > 200) names.createEl('li', {text: `And ${(report.lostConnections.length - 200).toLocaleString()} more.`});
  }
  const again = contentEl.createDiv({cls: 'modal-button-container'}).createEl('button', {text: 'Check again'});
  again.onclick = () => void this.act(again, async () => { await this.host.rereadData(); return this.host.damagedFiles().length ? ['Checked again. The damage is still there.'] : []; });
 }

 private fileCard(parent: HTMLElement, file: DamagedFileReport): void {
  const card = parent.createDiv({cls: 'image-graph-damage-file'});
  card.createDiv({cls: 'image-graph-damage-path', text: file.path.split('/').pop()});
  card.createDiv({text: file.problem});
  card.createDiv({cls: 'image-graph-damage-line', text: file.missing});
  if (file.names.length) card.createDiv({cls: 'image-graph-damage-line', text: `Concerns: ${file.names.slice(0, 8).join(', ')}${file.names.length > 8 ? `, and ${(file.names.length - 8).toLocaleString()} more` : ''}.`});
  if (file.repairable) this.offer(card, 'Continue without a backup…', `Image Graph ${file.repair}.`, file.repair.startsWith('copies') ? 'Copy and continue' : 'Make the file again', [file.path]);
 }

 /** A button that says the consequence in full where it was pressed, before anything is written. */
 private offer(parent: HTMLElement, label: string, consequence: string, confirm: string, paths: readonly string[]): void {
  const actions = parent.createDiv({cls: 'image-graph-damage-actions'}), start = actions.createEl('button', {text: label});
  start.onclick = () => {
   actions.empty();
   actions.createEl('p', {text: consequence});
   const cancel = actions.createEl('button', {text: 'Cancel'}), go = actions.createEl('button', {cls: 'mod-warning', text: confirm});
   cancel.onclick = () => void this.render();
   go.onclick = () => void this.act(go, () => this.repair(paths));
   cancel.focus();
  };
 }

 private async repair(paths: readonly string[]): Promise<string[]> {
  const {done, failed, list} = await this.host.repairFiles(paths), kept = done.reduce((sum, file) => sum + file.kept, 0), copies = done.flatMap(file => file.copy ? [file.copy] : []);
  return [
   done.length ? `${done.length === 1 ? `${done[0].path.split('/').pop()} is` : `${done.length.toLocaleString()} files are`} in use again with ${count(kept, 'record')}.` : '',
   copies.length === 1 ? `The damaged file is saved as ${copies[0]}.` : copies.length ? `The ${copies.length.toLocaleString()} damaged files are saved in ${DAMAGED_ROOT}.` : '',
   list ? `The connections that were lost are listed in ${list}.` : '',
   ...failed.map(file => `Not changed: ${file.why}`),
  ];
 }

 private async act(button: HTMLButtonElement, action: () => Promise<string[]>): Promise<void> {
  button.disabled = true; this.busy = true;
  let said: string[] = [];
  try { said = await action(); }
  catch (error) { say(`Image Graph: ${error instanceof Error ? error.message : String(error)}`,{ms:10000}); }
  finally { this.busy = false; }
  await this.render(...said);
 }
}

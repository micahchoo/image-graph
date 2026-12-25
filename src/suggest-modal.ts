import {Menu, type App} from 'obsidian';
import type {GraphHost, PairWish} from './types';
import {openNote} from './open-note';
import {AnswerModal, many, type AnswerHost} from './answer-modal';
import {baseName} from './links';
import {say} from './say';
import {answer, folderOf, largeText, placeText, suggest, type Pair, type Place} from './suggestions';

/** What a line is called when nobody says it better. */
export const SAME_NOTE = 'same note';
const folderName = (folder: string): string => folder ? `the folder “${folder}”` : 'the notes in no folder';
type Host = AnswerHost & Pick<GraphHost, 'noteImages' | 'damagedFiles'>;

/** Places in notes that show images together. */
export class SuggestModal extends AnswerModal<Place, Host> {
 constructor(app: App, host: Host, closed: () => void) { super(app, host, {heading: 'Suggested connections', row: 'place', relation: SAME_NOTE}, closed); }
 protected listen(): Array<() => void> { return [this.host.noteImages.use(() => this.paint())]; }
 protected questions(): Place[] {
  const {refusals, noteImages} = this.host;
  return suggest(noteImages.now?.places ?? [], this.host.getSnapshot().edges, this.view === 'open' ? refusals.refused : (a, b) => !refusals.refused(a, b), refusals.leftOut);
 }
 protected tell(places: readonly Place[]): void {
  const {noteImages, refusals} = this.host, notes = new Set(places.map(place => place.note)).size, refused = refusals.pairs(), left = refusals.folders().length;
  const late = noteImages.late ? ' Obsidian is still reading your notes, so more can come.' : '', damaged = this.host.damagedFiles().length ? ' A data file of the graph is damaged, so a connection in it can be asked about again.' : '';
  this.lead.setText(!noteImages.now || !this.told ? 'Reading your notes…'
   : this.view === 'refused' ? places.length ? `You refused ${many(places.length, 'place')}. Tick the ones to ask about again.` : left ? 'No single place is refused.' : 'Nothing is refused.'
   : places.length ? `${many(places.length, 'place')} in ${many(notes, 'note')} ${places.length === 1 ? 'shows' : 'show'} images together that no line connects. Tick the ones that belong together.${late}${damaged}`
   : `Nothing is left to decide. A place comes here when a note shows two to four images together that are not connected.${late}`);
  if (this.view === 'open' && places.length > 1) this.lead.createSpan({cls: 'image-graph-suggest-order', text: ' Images that stand side by side come first, then the notes you changed last.'});
  const hint = this.view === 'open' ? largeText(noteImages.now?.large ?? []) : ''; this.hint.setText(hint); this.hint.toggleClass('is-hidden', !hint);
  this.other.setText(this.view === 'open' ? 'See refused' : 'Back to the suggestions'); this.other.toggleClass('is-hidden', this.view === 'open' && !refused && !left);
 }
 protected titleOf({note, heading}: Place): string { return heading ? `${baseName(note)} › ${heading}` : baseName(note); }
 protected textOf(place: Place): string { return `${placeText(place)} · ${place.images.map(this.namesOf(place.images)).join(', ')}`; }
 protected doors(place: Place, el: HTMLElement): void { this.door(el, 'more-vertical', 'Actions for this note', at => this.menu(place, at), true); }
 private menu(place: Place, at: DOMRect): void {
  const menu = new Menu(), folder = folderOf(place.note);
  menu.addItem(item => item.setTitle(`Open the note “${baseName(place.note)}”`).setIcon('file-text').onClick(() => { this.close(); void openNote(this.app, place.note); }));
  if (this.view === 'open') menu.addItem(item => item.setTitle(`Leave out ${folderName(folder)}`).setIcon('folder-x').onClick(() => { void this.work(async () => {
   await this.host.refusals.leaveOut(folder); say(`${folderName(folder).replace(/^t/, 'T')} ${folder ? 'is' : 'are'} left out.`, {label: 'Put back', action: () => this.host.refusals.leaveOut(folder, false)});
  }); }));
  menu.showAtPosition({x: at.left, y: at.bottom}, this.contentEl.doc);
 }
 protected before(): string[] { return this.view === 'refused' ? this.host.refusals.folders() : []; }
 protected beforeRow(folder: string): void {
  const el = this.list.createDiv({cls: 'image-graph-suggest-row image-graph-suggest-plain', attr: {role: 'listitem'}}); el.createDiv({cls: 'image-graph-suggest-text', text: `${folderName(folder).replace(/^t/, 'T')} ${folder ? 'is' : 'are'} left out.`});
  const back = el.createEl('button', {text: 'Ask again'}); back.onclick = event => this.press(event, () => this.host.refusals.leaveOut(folder, false));
 }
 protected answered(place: Place, out: ReadonlySet<string>): {connect: Pair[]; refuse: Pair[]} { return answer(place, out); }
 protected word(_places: readonly Place[], typed: string): string { return typed || SAME_NOTE; }
 protected wish({note}: Place, pair: Pair, relation: string): PairWish { return {pair, properties: {relation: relation || SAME_NOTE, note: `[[${note.replace(/\.md$/, '')}]]`}}; }
 protected refuse(pairs: readonly Pair[], no?: boolean): Promise<void> { return this.host.refusals.refuse(pairs, no); }
}

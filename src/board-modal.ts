import type {App} from 'obsidian';
import type {GraphHost, PairWish} from './types';
import {openNote} from './open-note';
import {AnswerModal, many, type Answer, type AnswerHost} from './answer-modal';
import {Lines, NO_WORDS, askAbout, statementKey, wishOf, withoutText, type Answers, type Asked, type Statement} from './board';
import type {BoardReading} from './board-source';
import {baseName} from './links';
import {relationOf} from './properties';

type Host = AnswerHost & Pick<GraphHost, 'readBoard'>;
/** How many rows stand at once. */
const PAGE = 40;
const SIGNS = {forward: '→', both: '↔', none: '–'} as const;
/** So many collections are named, and the rest is a number. */
const LARGE = 3;
const nameOf = (path: string): string => baseName(path).replace(/\.canvas$/i, '');
const quoted = (name: string): string => `“${name.length > 60 ? `${name.slice(0, 59)}…` : name}”`;

/** The arrows of one Canvas that a person drew between images, and what its cards and groups say, to make lines of. */
export class BoardModal extends AnswerModal<Asked, Host, Statement> {
 private reading!: BoardReading;
 constructor(app: App, host: Host, private readonly path: string, private readonly property: (ids: readonly string[]) => void, closed: () => void) {
  super(app, host, {heading: `Canvas ${quoted(nameOf(path))}`, row: 'row', relation: NO_WORDS, hint: `${NO_WORDS} (if no words)`, page: PAGE}, closed);
 }
 protected listen(): Array<() => void> {
  this.reading = this.host.readBoard(this.path, () => this.paint()); return [() => this.reading.close(), this.host.subscribe(() => { this.reading.look(); this.paint(); })];
 }
 private asked(refused: boolean): Asked[] {
  const {board} = this.reading, {refusals} = this.host, answers: Answers = {refused: refusals.unsaid, made: refusals.made, apart: refusals.refused};
  return board && this.reading.trouble !== 'gone' ? askAbout(board, new Lines(this.host.getSnapshot().edges), answers, refused) : [];
 }
 protected questions(): Asked[] { return this.asked(this.view === 'refused'); }
 protected tell(rows: readonly Asked[]): void {
  const {board, trouble} = this.reading, open = this.view === 'open', arrows = rows.filter(({said}) => said === 'arrow').length, sure = rows.filter(row => row.sure).length;
  const lead = trouble === 'gone' ? 'This canvas is not in the vault any more.' : !board ? trouble ? 'This canvas cannot be read. Open it in Obsidian to see what is wrong.' : 'Reading the canvas…' : !this.told ? 'Reading the canvas…'
   : !open ? rows.length ? 'You refused these. Tick what to ask about again.' : 'Nothing of this canvas is refused.'
   : rows.length ? `${many(rows.length, 'row')}, ${arrows ? `${arrows === rows.length ? 'each' : `${arrows.toLocaleString()} of them`} from an arrow between two images` : 'none from an arrow between two images'}. ${rows.length > PAGE ? ` They come ${PAGE} at a time.` : ''}${this.given ? ' The new arrows came with a tick.' : ''}${rows.length > sure || !this.given ? ` Tick the ${this.given ? 'others' : 'rows'} that you want${this.given ? ' too' : ''}.` : ''}`
   : board.images < 2 ? `This canvas shows ${board.images ? 'only one image' : 'no image'} of your vault.` : board.rows.length ? 'Nothing is left to ask. The images that this canvas joins have their lines, or you refused them.' : 'No arrow, card or group of this canvas joins two images.';
  const text = `${lead.replace(/ {2,}/g, ' ')}${board && trouble === 'broken' ? ' The canvas cannot be read now, so this is what it said before.' : ''}`; this.lead.setText(text.trim());
  if (open && rows.length) this.lead.createSpan({cls: 'image-graph-suggest-order', text: ' Nothing is written before you select a button, and the canvas does not change.'});
  const hint = open && board && !trouble ? withoutText(board.without) : ''; this.hint.setText(hint); this.hint.toggleClass('is-hidden', !hint);
  this.other.setText(open ? 'See refused' : 'Back to the canvas'); this.other.toggleClass('is-hidden', open && !this.asked(true).length);
 }
 protected titleOf({said, images, says}: Asked): string {
  const [{direction}] = says, name = this.namesOf(images);
  const names = (ids: readonly string[]) => [...new Set(ids)].map(name).join(', ');
  // A group and a card in the middle have no first and no last image.
  return said === 'group' || said === 'card' && direction !== 'forward' ? names(images) : `${names(says.map(({a}) => a))} ${SIGNS[direction]} ${names(says.map(({b}) => b))}`;
 }
 protected textOf({said, name, says, had, lines}: Asked): string {
  const [{words, direction}] = says, called = name ? ` ${quoted(name)}` : ' without a name', middle = said === 'card' && direction === 'forward' ? 'Written on a card between them' : `Arrows join them to${called}`;
  return [!words ? said === 'group' ? '' : 'No words' : words === name && !(said === 'card' && direction === 'forward') ? '' : quoted(words), {arrow: '', card: middle, into: `An arrow joins the image and the group${called}`, group: `Together in the group${called}`}[said],
   lines.length ? `They have the line ${lines.map(quoted).join(' and ')} already` : '', had ? 'There was a line for this before' : ''].filter(Boolean).join(' · ');
 }
 protected doors(): void { /* All rows are of one Canvas, and the last one leads to it. */ }
 protected answered({says}: Asked, out: ReadonlySet<string>): Answer<Statement> { const stays = ({a, b}: Statement) => !out.has(a) && !out.has(b); return {connect: says.filter(stays), refuse: says.filter(item => !stays(item))}; }
 protected wantsWord({says}: Asked): boolean { return says.some(({words}) => !words); }
 protected sure({sure}: Asked): boolean { return sure; }
 protected word(rows: readonly Asked[], typed: string): string { const words = new Set(rows.flatMap(row => row.says.map(item => relationOf(this.wish(row, item, typed).properties) ?? NO_WORDS))); return words.size === 1 ? [...words][0] : ''; }
 protected wish(row: Asked, says: Statement, typed: string): PairWish { return wishOf(row, says, typed, this.reading.path); }
 protected refuse(says: readonly Statement[], no?: boolean): Promise<void> { return this.host.refusals.refuseSaid(says.map(statementKey), no); }
 protected made(says: readonly Statement[], yes: boolean): Promise<void> { return this.host.refusals.keepMade(says.map(statementKey), yes); }

 private get large() { return this.view === 'open' && this.reading.trouble !== 'gone' ? this.reading.board?.large ?? [] : []; }
 protected after(): string[] {
  // Not before the rows above them, or the focus starts here.
  if (!this.told || !this.reading.board && !this.reading.trouble) return [];
  const {large} = this, rows = large.slice(0, LARGE).map(({said, name, images}) => `${said === 'group' ? 'The group' : 'The card'}${name ? ` ${quoted(name)}` : ' without a name'} has ${many(images.length, 'image')}. Lines between all of them say little.`);
  return [...rows, ...(large.length > LARGE ? [`${many(large.length - LARGE, 'more group or card', 'more groups or cards')} with many images.`] : []), ...(this.reading.trouble === 'gone' ? [] : [`The canvas ${quoted(nameOf(this.reading.path))} itself.`])];
 }
 protected afterRow(n: number): void {
  const rows = this.after(), last = n === rows.length - 1, group = this.large[n], el = this.list.createDiv({cls: 'image-graph-suggest-row image-graph-suggest-plain', attr: {role: 'listitem'}}), {path} = this.reading;
  el.createDiv({cls: 'image-graph-suggest-text', text: rows[n]});
  if (last) el.createEl('button', {text: 'Open the canvas'}).onclick = () => { this.close(); void openNote(this.app, path); };
  else if (n < LARGE && group) el.createEl('button', {text: 'Give them a property…'}).onclick = () => { this.close(); this.property(group.images); };
 }
}

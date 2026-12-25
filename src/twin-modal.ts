import type {App} from 'obsidian';
import type {GraphHost, PairWish} from './types';
import {AnswerModal, many, type AnswerHost} from './answer-modal';
import {CompareModal} from './compare-modal';
import {baseName} from './links';
import type {Pair} from './suggestions';
import {WORDS, groupTwins, linesOf, refusalsOf, twinsOf, type Bond, type TwinGroup} from './twin-groups';

type Host = AnswerHost & Pick<GraphHost, 'twins' | 'imageFacts' | 'pixelsOf' | 'openImage' | 'resumeJobs'>;
const TEXT: Record<Bond, string> = {same: 'Looks the same', part: 'A part of it', whole: 'A larger picture with it inside', alike: 'Alike'};
const folderIn = (path: string): string => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : 'top of the vault';

/** Images that are one picture: of the whole vault in groups, or the twins of one image. */
export class TwinModal extends AnswerModal<TwinGroup, Host> {
 private bar: HTMLElement | null = null;
 private comparing: CompareModal | null = null;
 constructor(app: App, host: Host, private readonly asked: string | null, closed: () => void) {
  super(app, host, {heading: asked === null ? 'Twins in your vault' : `Twins of “${baseName(host.getSnapshot().images.find(({id}) => id === asked)?.path ?? 'unknown image')}”`, row: asked === null ? 'row' : 'image', relation: asked === null ? WORDS.same.relation : [...new Set(Object.values(WORDS).map(({relation}) => relation))].join(', ')}, closed);
 }
 protected listen(): Array<() => void> {
  this.bar = this.contentEl.createEl('p', {cls: 'image-graph-suggest-lead'}); this.lead.after(this.bar);
  // Who asks wants the work done, also when they stopped the work in the background before.
  this.host.resumeJobs(); return [this.host.twins.search(this.asked, () => this.paint()), () => this.comparing?.close()];
 }
 private get connected(): string[] { return this.asked === null ? [] : twinsOf(this.asked, this.host.twins.twins(), [], this.host.getSnapshot().edges, this.host.refusals.notTwins).connected; }
 protected questions(): TwinGroup[] {
  const {twins, refusals} = this.host, {edges} = this.host.getSnapshot(), found = twins.twins(), open = this.view === 'open';
  if (this.asked !== null) return twinsOf(this.asked, found, twins.alike(), open ? edges : [], open ? refusals.notTwins : (a, b) => !refusals.notTwins(a, b)).rows;
  const pixels = (id: string) => { const image = this.image(id); return image ? this.host.pixelsOf(image) : 0; };
  return open ? groupTwins(found, pixels, edges, refusals.notTwins, (a, b) => twins.unlike(a, b)) : groupTwins(found.filter(({a, b}) => refusals.notTwins(a, b)), pixels, [], () => false, (a, b) => twins.unlike(a, b));
 }
 protected tell(groups: readonly TwinGroup[]): void {
  const {twins, refusals} = this.host, {step, done, total, unread, asked} = twins.state, open = this.view === 'open', one = this.asked !== null, busy = step === 'tiles' || step === 'nearest' || step === 'compare', real = groups.filter(({links}) => !links.some(({bond}) => bond === 'alike')).length;
  const share = total ? ` ${Math.floor(done / total * 100)}%` : '';
  this.bar?.setText(!busy ? '' : step === 'tiles' ? `Reading small pictures…${share}` : step === 'nearest' ? `Looking for pictures that are alike…${share}` : `Comparing them closely… ${done.toLocaleString()} of ${total.toLocaleString()}`); this.bar?.toggleClass('is-hidden', !busy);
  const linked = this.connected.length, already = linked ? ` ${many(linked, 'twin')} ${linked === 1 ? 'has' : 'have'} a line already.` : '';
  const lead = !open ? groups.length ? 'You refused these. Tick what to ask about again.' : 'Nothing is refused.'
   : one && asked ? asked === 'plain' ? 'This picture is almost one plain surface, so nothing can be said about its twins.' : 'This picture cannot be read, so it cannot be compared.'
   : groups.length ? one ? `${real ? `${many(real, 'image')} ${real === 1 ? 'looks the same, is cut out of it, or has it inside' : 'look the same, are cut out of it, or have it inside'}.` : 'No twin was found.'}${groups.length > real ? ' The nearest others are below.' : ''}${already}` : `${many(groups.length, 'row')} of images that look the same, or that are cut out of each other. The largest one comes first.`
   : busy || !this.told ? 'The rows come as they are found.' : one ? `No ${linked ? 'other ' : ''}twin was found.${already}` : 'Nothing is left to decide. No other two images were found that look the same.';
  const trouble = step === 'failed' ? ' The search ended with an error, so there can be more. Close this window and open it again.' : step === 'stopped' ? ' You stopped the search, so there can be more.' : '';
  if (this.lead.textContent !== lead + trouble) this.lead.setText(lead + trouble);
  const hint = !open || one && !groups.length ? '' : `${one ? '' : 'For cuts and screenshots, ask about one image. '}No image is deleted or changed. Screens, charts and pages that differ in one small place can look the same here, so compare them first.${unread && !busy ? ` ${many(unread, 'image')} cannot be read and ${unread === 1 ? 'was' : 'were'} not compared.` : ''}`;
  this.hint.setText(hint); this.hint.toggleClass('is-hidden', !hint);
  const refused = twins.twins().some(({a, b}) => refusals.notTwins(a, b)) || one && twins.alike().some(id => refusals.notTwins(id, this.asked!));
  this.other.setText(open ? 'See refused' : 'Back to the twins'); this.other.toggleClass('is-hidden', open && !refused);
 }
 private sizeOf(id: string): string { const image = this.image(id), size = image && this.host.imageFacts(image)?.pixels; return size ? `${size.width} × ${size.height}` : ''; }
 private placed(id: string): string { const size = this.sizeOf(id); return `${this.name(id)} (${[size, folderIn(this.image(id)?.path ?? '')].filter(Boolean).join(', ')})`; }
 protected titleOf({kind, images, links}: TwinGroup): string {
  if (kind === 'one') return `${TEXT[links[0].bond]}: ${this.name(images[1])}`;
  return kind === 'copies' ? `${this.name(images[0])}: ${many(images.length, 'image')} that look the same` : `${this.name(images[0])}: ${images.length === 2 ? `${this.name(images[1])} is a part of it` : `${images.length - 1} images are parts of it`}`;
 }
 protected textOf({images}: TwinGroup): string { return (this.asked === null ? images : images.slice(1)).map(id => this.placed(id)).join(' · '); }
 protected doors(group: TwinGroup, el: HTMLElement): void {
  this.door(el, 'columns-2', 'Compare them side by side', () => { this.comparing = new CompareModal(this.app, this.host, group, () => { this.comparing = null; }, () => this.close()); this.comparing.open(); });
 }
 /** A copy that came by a sync makes another row of the same question. */
 protected follows(now: TwinGroup, before: TwinGroup): boolean { return now.kind === before.kind && before.images.every(id => now.images.includes(id)); }
 protected answered(group: TwinGroup, out: ReadonlySet<string>): {connect: Pair[]; refuse: Pair[]} { return {connect: linesOf(group, out).map(({a, b}) => [a, b] as const), refuse: refusalsOf(group, out)}; }
 protected word(groups: readonly TwinGroup[]): string { const words = new Set(groups.flatMap(group => linesOf(group).map(({bond}) => WORDS[bond].relation))); return words.size === 1 ? [...words][0] : ''; }
 protected wish({links}: TwinGroup, pair: Pair, relation: string): PairWish {
  const link = links.find(({a, b}) => a === pair[0] && b === pair[1]); if (!link) throw new Error('These two images were not compared.');
  const {relation: own, direction} = WORDS[link.bond]; return {pair, properties: {relation: relation || own}, direction: relation && relation !== own ? 'none' : direction};
 }
 protected refuse(pairs: readonly Pair[], no?: boolean): Promise<void> { return this.host.refusals.refuseTwins(pairs, no); }
}

import {describe, expect, it} from 'vitest';
import {EXPLORE_LIMIT, Exploration} from '../src/exploration';
import {neighborhoodFrom, relationNeighborhood} from '../src/traversal';
import {readBlock, writeBlock, type SavedExploration} from '../src/saved-exploration';
import {imageSelection, NOTHING} from '../src/selection';
import type {EdgeRecord, GraphSnapshot, ImageRecord} from '../src/types';

const image = (id: string, more: Partial<ImageRecord> = {}): ImageRecord => ({id, path: `Coast/${id}.png`, x: 0, y: 0, width: 240, height: 240, ...more});
const edge = (a: string, b: string, relation = 'near'): EdgeRecord => ({id: `edge-${a}-${b}`, source: {imageId: a}, target: {imageId: b}, direction: 'none', properties: {relation}});
const graph = (names: string, edges: string[], relation?: string): GraphSnapshot => ({images: [...names].map(id => image(id)), regions: [], edges: edges.map(([a, b]) => edge(a, b, relation))});
const VIEW = {x: -100, y: -80, width: 900, height: 700}, HOME = {x: 1, y: 2, scale: .3};
const NONE = {added: 0, changed: 0, removed: 0}, QUIET = {images: [], connections: NONE, regions: NONE, apart: [], away: []};
const chain = graph('abcde', ['ab', 'bc', 'cd', 'de']);
/** Through the text, as a restart does it. */
const reopen = (saved: SavedExploration, snapshot: GraphSnapshot) => Exploration.fromSaved(snapshot, readBlock(writeBlock(saved)).saved, HOME);
const arranged = () => {
 const ex = Exploration.fromImages(chain, ['a'], HOME)!;
 ex.setDepth(2); ex.expand('c'); ex.rebuild(chain); ex.filter = 'near';
 ex.positions.set('b', {...ex.positions.get('b')!, x: 1234.5, y: -9}); ex.pin('b');
 return ex;
};
const places = (ex: Exploration) => Object.fromEntries([...ex.positions].map(([id, {x, y}]) => [id, [Math.round(x), Math.round(y)]]));

describe('an exploration that is reopened', () => {
 it('is as the person left it', () => {
  const ex = arranged(), saved = ex.toSaved(chain, imageSelection(['d']), VIEW), back = reopen(saved, chain)!;
  expect(back.graph.ids).toEqual(ex.graph.ids); expect(back.roots).toEqual(['a']);
  expect([back.depth, back.filter, [...back.expanded], [...back.pinned]]).toEqual([2, 'near', ['c'], ['b']]);
  expect(places(back)).toEqual(places(ex));
  expect(back.selectionIn(chain, saved)).toEqual(imageSelection(['d']));
  expect(back.pathTo('d')).toEqual(ex.pathTo('d'));
  expect(back.savedCamera).toEqual(HOME);
  expect(back.toSaved(chain, imageSelection(['d']), VIEW)).toEqual(readBlock(writeBlock(saved)).saved);
  expect(back.news(chain, saved)).toEqual(QUIET);
 });
 it('comes back for a relation too', () => {
  const ex = Exploration.fromRelation(chain, 'near', HOME)!; ex.rebuild(chain); ex.pin('a');
  const back = reopen(ex.toSaved(chain, NOTHING, null), chain)!;
  expect(back.relation).toBe('near'); expect(places(back)).toEqual(places(ex)); expect([...back.pinned]).toEqual(['a']);
 });
 it('follows an image that was renamed, and finds one whose id is not known by its path', () => {
  const saved = arranged().toSaved(chain, NOTHING, VIEW);
  const moved = {...chain, images: chain.images.map(item => item.id === 'b' ? {...item, path: 'Elsewhere/new.png'} : item)};
  expect(reopen(saved, moved)!.positions.get('b')).toMatchObject({x: 1234.5});
  expect(reopen(saved, moved)!.toSaved(moved, NOTHING, VIEW).places.find(place => place.id === 'b')?.path).toBe('Elsewhere/new.png');
  const typed = readBlock('exploration: 1\nstart: [[Coast/a.png]]').saved;
  expect(Exploration.fromSaved(chain, typed, HOME)!.graph.ids).toEqual(['a', 'b']);
 });
 it('shows the graph as it is now, and says what is different', () => {
  const ex = arranged(), saved = ex.toSaved(chain, NOTHING, VIEW), now = graph('abcdex', ['ab', 'bc', 'ax']), back = reopen(saved, now)!;
  expect([...back.graph.ids].sort()).toEqual(['a', 'b', 'c', 'x']);
  for (const id of ['a', 'b', 'c']) expect(places(back)[id]).toEqual(places(ex)[id]);
  expect(back.news(now, saved)).toEqual({...QUIET, images: ['x'], connections: {added: 1, changed: 0, removed: 1}, apart: ['d']});
  // Seen and saved again, d is not news any more, but its place is not forgotten.
  const again = back.toSaved(now, NOTHING, VIEW); expect(again.places.find(place => place.id === 'd')).toMatchObject({kept: true});
  expect(reopen(again, now)!.news(now, again)).toEqual(QUIET);
 });
 it('claims nothing new for a block that a person typed', () => {
  const typed = readBlock('exploration: 1\nstart: [[Coast/a.png]]').saved;
  expect(Exploration.fromSaved(chain, typed, HOME)!.news(chain, typed)).toEqual(QUIET);
 });
});

it('compares what a person arranged, not where they looked or what the graph added', () => {
 const ex = arranged(), saved = ex.toSaved(chain, NOTHING, VIEW), more = graph('abcdex', ['ab', 'bc', 'cd', 'de', 'ax']), back = reopen(saved, more)!;
 expect(back.arrangement()).toBe(ex.arrangement());
 const was = back.arrangement(), differs = (change: () => void) => {change(); expect(back.arrangement()).not.toBe(was);};
 back.positions.set('a', {...back.positions.get('a')!, x: 5}); expect(back.arrangement()).toBe(was);
 differs(() => back.togglePin('c')); back.togglePin('c'); expect(back.arrangement()).toBe(was);
 differs(() => {back.filter = '';}); back.filter = 'near';
 differs(() => back.positions.set('b', {...back.positions.get('b')!, x: 5}));
 differs(() => back.setDepth(3));
});

describe('an image that is away', () => {
 const saved = (() => { const ex = Exploration.fromImages(chain, ['a', 'c'], HOME)!; ex.rebuild(chain); ex.pin('c'); return ex.toSaved(chain, NOTHING, VIEW); })();
 const without = {...chain, images: chain.images.filter(item => item.id !== 'c')};
 it('is named, and is not forgotten by a save', () => {
  const back = reopen(saved, without)!, again = back.toSaved(without, NOTHING, VIEW);
  expect(back.roots).toEqual(['a']); expect(back.news(without, saved).away.map(ref => ref.path)).toEqual(['Coast/c.png']);
  expect(again.starts.map(ref => ref.id)).toEqual(['a', 'c']); expect(again.places.find(place => place.id === 'c')).toEqual({...readBlock(writeBlock(saved)).saved.places.find(place => place.id === 'c')!, kept: true});
  // It was said, and the save has heard it.
  expect(reopen(again, without)!.news(without, again).away).toEqual([]);
  expect(reopen(again, chain)!.roots).toEqual(['a', 'c']);
 });
 it('takes its place when it arrives while the exploration is open', () => {
  const back = reopen(saved, without)!; back.rebuild(chain);
  expect([...back.roots].sort()).toEqual(['a', 'c']); expect(places(back).c).toEqual([Math.round(saved.places.find(place => place.id === 'c')!.x), Math.round(saved.places.find(place => place.id === 'c')!.y)]);
  expect(back.pinned.has('c')).toBe(true);
 });
 it('gets its place back when its connection arrives after the image', () => {
  const ex = arranged(), whole = ex.toSaved(chain, NOTHING, VIEW), late = {...chain, edges: chain.edges.slice(1)}, back = reopen(whole, late)!;
  expect(back.graph.ids).toEqual(['a']); back.rebuild(chain); expect(places(back)).toEqual(places(ex));
 });
 it('goes when the person says so, and does not come back', () => {
  const lost = {...chain, edges: [edge('a', 'b')], images: chain.images.map(item => item.id === 'c' ? {...item, missing: true} : item)};
  for (const now of [without, lost]) {
   const back = reopen(saved, now)!, before = back.arrangement(); expect(back.gone(now).map(ref => ref.path)).toEqual(['Coast/c.png']);
   back.forgetGone(now); expect(back.gone(now)).toEqual([]); expect(back.arrangement()).not.toBe(before); expect(back.roots).toEqual(['a']);
   const again = back.toSaved(now, NOTHING, VIEW); expect(JSON.stringify([again.starts, again.places, again.expanded])).not.toContain('Coast/c.png');
  }
  const only = Exploration.fromImages(lost, ['c'], HOME)!; only.forgetGone(lost); expect(only.roots).toEqual(['c']); expect(only.gone(lost)).toEqual([]);
 });
 it('goes also when a connection still draws it, and is not new at the next opening', () => {
  const lost = {...chain, images: chain.images.map(item => item.id === 'b' ? {...item, missing: true} : item)}, ex = arranged(), whole = ex.toSaved(chain, NOTHING, VIEW);
  const back = reopen(whole, lost)!; expect(back.graph.ids).toContain('b'); expect(back.toSaved(lost, NOTHING, VIEW).places.find(place => place.id === 'b')).toMatchObject({x: 1234.5, pinned: true, kept: true});
  expect(back.gone(lost).map(ref => ref.path)).toEqual(['Coast/b.png']); back.forgetGone(lost); expect(back.graph.ids).toContain('b'); expect(back.gone(lost)).toEqual([]);
  let block = back.toSaved(lost, NOTHING, VIEW); for (let n = 0; n < 2; n++) { expect(block.places.map(place => place.id)).not.toContain('b'); const again = reopen(block, lost)!; expect(again.news(lost, block)).toEqual(QUIET); expect(again.gone(lost)).toEqual([]); block = again.toSaved(lost, NOTHING, VIEW); }
 });
 it('leaves nothing to show when every start is away', () => { expect(reopen(saved, {images: [image('z')], regions: [], edges: []})).toBeNull(); });
 it('counts one that is on record and not on the disk', () => {
  const lost = {...chain, images: chain.images.map(item => item.id === 'c' ? {...item, missing: true} : item)};
  expect(reopen(saved, lost)!.news(lost, saved).away.map(ref => ref.path)).toEqual(['Coast/c.png']);
 });
 it('is not dropped while part of the graph cannot be read', () => {
  const ex = arranged(), whole = ex.toSaved(chain, NOTHING, VIEW), torn = graph('abcde', ['ab', 'bc']), back = reopen(whole, torn)!;
  const kept = back.toSaved(torn, NOTHING, VIEW, false);
  expect(kept.places.map(place => place.id).sort()).toEqual(whole.places.map(place => place.id).sort()); expect([...kept.seen!].sort()).toEqual([...whole.seen!].sort());
  expect(back.arrangement()).toBe(ex.arrangement());
 });
});

describe('the same graph', () => {
 const wide = {images: Array.from({length: 400}, (_, n) => image(`i${n}`)), regions: [], edges: Array.from({length: 399}, (_, n) => edge('i0', `i${n + 1}`)).concat(edge('i1', 'i399'), edge('i2', 'i399'))};
 const other = {...wide, edges: [...wide.edges].reverse()};
 it('gives the same images and the same path in whatever order its files are read', () => {
  const a = neighborhoodFrom(wide, ['i1'], 3, new Set(), EXPLORE_LIMIT), b = neighborhoodFrom(other, ['i1'], 3, new Set(), EXPLORE_LIMIT);
  expect(b.ids).toEqual(a.ids); expect([...b.parents]).toEqual([...a.parents]);
  expect(relationNeighborhood(other, 'near', EXPLORE_LIMIT).ids).toEqual(relationNeighborhood(wide, 'near', EXPLORE_LIMIT).ids);
 });
 it('keeps 1 image and as many as can be shown of 400', () => {
  for (const ids of [['i1'], wide.images.map(item => item.id)]) {
   const ex = Exploration.fromImages(wide, ids, HOME)!; ex.setArrange('web'); ex.rebuild(wide);
   const back = reopen(ex.toSaved(wide, NOTHING, VIEW), other)!;
   expect(back.graph.ids).toEqual(ex.graph.ids); for (const [id, at] of ex.positions) expect(Math.hypot(back.positions.get(id)!.x - at.x, back.positions.get(id)!.y - at.y)).toBeLessThan(.01); expect(back.graph.ids.length).toBeLessThanOrEqual(EXPLORE_LIMIT);
  }
 });
});

describe('a place that a person gave', () => {
 const move = (ex: Exploration, id: string, x: number, y: number) => {ex.positions.set(id, {...ex.positions.get(id)!, x, y}); ex.pin(id);};
 const reached = () => {const ex = reopen(arranged().toSaved(chain, NOTHING, VIEW), chain)!; move(ex, 'b', 5, 6); move(ex, 'c', 70, 80); return ex;};
 it('is the last one, also when the image was out of sight in between', () => {
  const ex = reached(); ex.setDepth(1); ex.rebuild(chain); expect(ex.graph.ids).not.toContain('c'); ex.setDepth(2); ex.rebuild(chain);
  expect(ex.positions.get('c')).toMatchObject({x: 70, y: 80}); expect(ex.positions.get('b')).toMatchObject({x: 5, y: 6});
  const gone = {...chain, edges: chain.edges.slice(1)}; ex.rebuild(gone); ex.rebuild(chain); expect(ex.positions.get('b')).toMatchObject({x: 5, y: 6});
 });
 it('stays in the note while nothing leads to the image, and comes back with it', () => {
  const ex = reached(), late = {...chain, edges: []}, early = reopen(ex.toSaved(chain, NOTHING, VIEW), late)!, again = early.toSaved(late, NOTHING, VIEW);
  expect(again.places.filter(place => place.kept).map(place => place.id).sort()).toEqual(['b', 'c', 'd']);
  const back = reopen(again, chain)!; expect(places(back)).toEqual(places(ex)); expect([...back.pinned].sort()).toEqual(['b', 'c']);
 });
 it('stays when the image leaves the graph for good while it is open, under the path it had', () => {
  const ex = reached(), without = {...chain, images: chain.images.filter(item => item.id !== 'b')}; ex.rebuild(without);
  expect(ex.toSaved(without, NOTHING, VIEW).places.find(place => place.id === 'b')).toMatchObject({path: 'Coast/b.png', x: 5, y: 6, pinned: true});
 });
 it('is not the one that the limit leaves out', () => {
  const images = Array.from({length: 200}, (_, n) => image(`i${n}`)), star = (from: number, count: number) => Array.from({length: count}, (_, n) => ({...edge('i0', `i${n + from}`), id: `edge-${String(n + from).padStart(3, '0')}`}));
  const now = {images, regions: [], edges: star(20, 149)}, ex = Exploration.fromImages(now, ['i0'], HOME)!; ex.setArrange('web'); ex.rebuild(now); move(ex, 'i168', 2222, 1);
  const more = {...now, edges: star(1, 168)}, back = reopen(ex.toSaved(now, NOTHING, VIEW), more)!;
  expect(back.graph.ids.length).toBe(EXPLORE_LIMIT); expect(places(back)).toEqual(places(ex)); expect(back.graph.beyond).toBe(19);
  // The person asks another question: only what they placed stays, and the rest is the nearest.
  back.setDepth(1); back.rebuild(more); expect(back.graph.ids).toContain('i168'); expect(back.graph.ids).toContain('i1');
  const line = {images, regions: [], edges: Array.from({length: 199}, (_, n) => ({...edge(`i${n}`, `i${n + 1}`), id: `edge-${n}`}))};
  const far = neighborhoodFrom(line, ['i0'], 300, new Set(), 10, ['i9', 'i150']); expect(far.ids).toEqual(['i0', 'i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7', 'i8', 'i9']);
  expect(relationNeighborhood(more, 'near', 5, ['i168']).ids).toContain('i168');
 });
});

describe('what changed since', () => {
 const region = (id: string, imageId: string, label = id) => ({id, imageId, label, shape: {type: 'rect' as const, x: 0, y: 0, width: .5, height: .5}, properties: {}});
 it('names connections and regions that are new, changed or gone', () => {
  const was = {...chain, regions: [region('r1', 'a'), region('r2', 'a'), region('far', 'e')]}, ex = Exploration.fromImages(was, ['a'], HOME)!; ex.setDepth(2); ex.rebuild(was);
  const saved = ex.toSaved(was, NOTHING, VIEW), now = {...was, regions: [region('r1', 'a', 'Other'), region('r3', 'b')], edges: was.edges.map(item => item.id === 'edge-a-b' ? {...item, properties: {relation: 'copy of'}} : item)};
  expect(reopen(saved, was)!.news(was, saved)).toEqual(QUIET);
  expect(reopen(saved, now)!.news(now, saved)).toEqual({...QUIET, connections: {added: 0, changed: 1, removed: 0}, regions: {added: 1, changed: 1, removed: 1}});
 });
 it('does not call an image new when a part of the note is missing', () => {
  const saved = arranged().toSaved(chain, NOTHING, VIEW), part = {...saved, places: saved.places.slice(0, 2)};
  expect(reopen(part, chain)!.news(chain, part, false).images).toEqual([]);
 });
 it('opens a relation that has another name everywhere now', () => {
  const ex = Exploration.fromRelation(chain, 'near', HOME)!; ex.rebuild(chain); const saved = ex.toSaved(chain, NOTHING, VIEW), now = {...chain, edges: chain.edges.map(item => ({...item, properties: {relation: 'beside'}}))};
  const back = reopen(saved, now)!; expect(places(back)).toEqual(places(ex)); expect(back.renamedRelation).toBe(true); expect(back.relation).toBe('near'); expect(back.news(now, saved).connections).toEqual({added: 0, changed: 4, removed: 0});
  expect(reopen(back.toSaved(now, NOTHING, VIEW), now)!.graph.ids).toEqual(back.graph.ids); expect(reopen(saved, {...chain, edges: []})).toBeNull();
 });
});
it('counts the starting images that the limit of a web left out', () => {
 const many = graph('', []); many.images = Array.from({length: 500}, (_, n) => image(`i${n}`));
 const ex = Exploration.fromImages(many, many.images.map(item => item.id), HOME)!; expect(ex.graph.beyond).toBe(0); ex.setArrange('web'); ex.rebuild(many); expect(ex.graph.beyond).toBe(350);
});

import {describe, expect, it} from 'vitest';
import {EXPLORE_LIMIT, Exploration, GROUPS_FROM} from '../src/exploration';
import {groupTitle, sheetText, tiesOf, tiesText} from '../src/groups';
import {readBlock, writeBlock} from '../src/saved-exploration';
import {NOTHING, imageSelection} from '../src/selection';
import {GraphScene} from '../src/scene';
import type {EdgeRecord, GraphSnapshot, ImageRecord} from '../src/types';

const image = (id: string): ImageRecord => ({id, path: `Pics/${id}.png`, x: 0, y: 0, width: 320, height: 240});
let n = 0;
const edge = (a: string, b: string, relation = 'same ship'): EdgeRecord => ({id: `e${n++}`, source: {imageId: a}, target: {imageId: b}, direction: 'none', properties: {relation}});
const graph = (ids: string[], edges: EdgeRecord[]): GraphSnapshot => ({images: ids.map(image), regions: [], edges});
const name = (id: string) => id;
const titles = (ex: Exploration) => ex.sheet!.groups.map(group => groupTitle(group, name)[0]);
/** `a0` to `a59` around a0, `b0` to `b9` in a chain, and two pairs. */
const ships = (): GraphSnapshot => {
 const a = Array.from({length: 60}, (_, i) => `a${i}`), b = Array.from({length: 10}, (_, i) => `b${i}`);
 return graph([...a, ...b, 'p', 'q', 'r', 's', 'alone'], [...a.slice(1).map(id => edge('a0', id)), ...b.slice(1).map((id, i) => edge(b[i], id)), edge('p', 'q'), edge('r', 's'), edge('a5', 'b5', 'same painter')]);
};

describe('a large exploration in groups', () => {
 it('opens as a web of any size for a person who chose the web', () => {
  const data = ships(); expect(Exploration.fromRelation(data, 'same ship', null, 'web')!.arrange).toBe('web'); expect(Exploration.fromImages(data, ['a0'], null, 'web')!.arrange).toBe('web'); expect(Exploration.fromImages(data, ['a0'], null, 'groups')!.arrange).toBe('groups');
  // Groups are for what is large, also for a person who chose them.
  expect(Exploration.fromImages(data, ['p'], null, 'groups')!.arrange).toBe('web');
 });
 it('opens in groups from a size on, and small ones stay as they were', () => {
  expect(Exploration.fromRelation(ships(), 'same ship', null)!.arrange).toBe('groups');
  const small = graph(['a', 'b', 'c'], [edge('a', 'b'), edge('b', 'c')]), ex = Exploration.fromRelation(small, 'same ship', null)!;
  expect([ex.arrange, ex.sheet]).toEqual(['web', null]);
  expect(GROUPS_FROM).toBeLessThan(EXPLORE_LIMIT);
 });

 it('puts together what a chain of connections joins, and nothing else', () => {
  const ex = Exploration.fromRelation(ships(), 'same ship', null)!; ex.rebuild(ships());
  expect(titles(ex)).toEqual(['60 images · a0 is connected with 59 of them by “same ship”', '10 images', '2 pairs, each connected only with each other by “same ship”']);
  expect(new Set(ex.sheet!.groups[1].images)).toEqual(new Set(Array.from({length: 10}, (_, i) => `b${i}`)));
  expect(ex.graph.ids).not.toContain('alone');
 });

 it('leaves out no image, however many there are', () => {
  const ids = Array.from({length: 900}, (_, i) => `i${i}`), wide = graph(ids, ids.slice(1).map((id, i) => edge(ids[i % 7 ? i : 0], id)));
  const ex = Exploration.fromRelation(wide, 'same ship', null)!; ex.rebuild(wide);
  expect([ex.graph.ids.length, ex.positions.size, ex.graph.beyond]).toEqual([900, 900, 0]);
  const all = Exploration.fromImages(wide, ids, null)!; all.rebuild(wide); expect([all.roots.length, all.positions.size]).toEqual([900, 900]);
 });

 it('sorts the images around one by the reason, and a second reason makes another group', () => {
  const ids = Array.from({length: 50}, (_, i) => `i${i}`), data = graph(['hub', ...ids, 'far'], [...ids.slice(0, 40).map(id => edge(id, 'hub', 'shown on')), ...ids.slice(38).map(id => edge('hub', id, 'sold with')), edge('i3', 'far', 'copied from')]);
  const ex = Exploration.fromImages(data, ['hub'], null)!; ex.rebuild(data);
  expect(titles(ex)).toEqual(['hub · connected with 50 images', 'shown on · 38 images', 'sold with · 10 images', 'shown on and sold with · 2 images']);
  ex.setDepth(2); ex.rebuild(data); expect(titles(ex).at(-1)).toBe('2 hops, copied from · 1 image');
 });

 it('names the images that are connected with none of the others', () => {
  const data = ships(), ex = Exploration.fromImages(data, data.images.map(item => item.id), null)!; ex.rebuild(data);
  expect(titles(ex).at(-1)).toBe('1 image · no connection with another image');
  // The two ships are joined by the other relation here, because no relation was asked for.
  expect(titles(ex)[0]).toBe('70 images · a0 is connected with 59 of them');
 });

 it('lets no image lie over another one or over a title', () => {
  const data = ships(), ex = Exploration.fromRelation(data, 'same ship', null)!; ex.rebuild(data);
  const boxes = [...ex.positions.values(), ...ex.sheet!.groups.map(group => ({...group.box, height: ex.sheet!.strip}))];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const a = boxes[i], b = boxes[j]; expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false); }
 });

 it('gives the web back as the person arranged it', () => {
  const data = graph(['a', 'b', 'c'], [edge('a', 'b'), edge('b', 'c')]), ex = Exploration.fromImages(data, ['a'], null)!; ex.rebuild(data);
  ex.positions.set('b', {...ex.positions.get('b')!, x: 777, y: -5}); ex.pin('b'); const before = JSON.stringify([...ex.positions]), said = ex.arrangement();
  ex.setArrange('groups'); ex.rebuild(data); expect(ex.arrangement()).not.toBe(said); expect(JSON.stringify([...ex.positions])).not.toBe(before);
  ex.setArrange('web'); ex.rebuild(data); expect(JSON.stringify([...ex.positions])).toBe(before); expect(ex.arrangement()).toBe(said);
 });

 it('is kept by a save, together with the places in the web', () => {
  const data = ships(), ex = Exploration.fromImages(data, ['b0'], null)!; ex.rebuild(data); ex.positions.set('b1', {...ex.positions.get('b1')!, x: 777, y: -5}); ex.pin('b1');
  ex.setArrange('groups'); ex.rebuild(data);
  const block = writeBlock(ex.toSaved(data, NOTHING, null)); expect(block).toContain('\narrange: groups\n');
  const {saved, unread} = readBlock(block), back = Exploration.fromSaved(data, saved, null)!;
  expect([unread, back.arrange, back.sheet !== null]).toEqual([[], 'groups', true]); expect(back.news(data, saved).images).toEqual([]);
  back.setArrange('web'); back.rebuild(data); expect(back.positions.get('b1')).toMatchObject({x: 777, y: -5}); expect(back.pinned.has('b1')).toBe(true);
  expect(writeBlock(Exploration.fromRelation(graph(['a', 'b'], [edge('a', 'b')]), 'same ship', null)!.toSaved(data, NOTHING, null))).not.toContain('arrange');
 });

 it('says how an image is connected, once for each image and reason', () => {
  const edges = [edge('a', 'b', 'near'), edge('b', 'a', 'near'), edge('a', 'b', 'copy of'), edge('c', 'a', 'near'), edge('a', 'a', 'near')];
  expect(tiesOf(edges, 'a')).toEqual({ids: new Set(['b', 'c']), by: [['near', 2], ['copy of', 1]]});
 });
});

describe('the words about groups', () => {
 it('count groups, pairs and the images in none', () => {
  const data = ships(), ex = Exploration.fromRelation(data, 'same ship', null)!; ex.rebuild(data); const HINT = 'Select a title to take its images, or an image to see how it is connected.';
  expect(sheetText(ex.sheet!.groups, {images: 74, relation: 'same ship'})).toBe(`Every connection labelled “same ship” · 74 images in 4 groups. No connection shown here leads from one group to another. ${HINT}`);
  const all = Exploration.fromImages(data, data.images.map(item => item.id), null)!; all.rebuild(data);
  expect(sheetText(all.sheet!.groups, {images: 75})).toBe(`75 images in 3 groups, and 1 of them in none. No connection shown here leads from one group to another. ${HINT}`);
 });
 const some = (n: number) => new Set(Array.from({length: n}, (_, i) => `i${i}`));
 it('say why, how many, and what is not drawn', () => {
  expect(tiesText('Sea', {ids: some(0), by: []}, {unlined: 0, filter: '', bright: new Set(['sea'])})).toBe('“Sea” is connected with 0 images here.');
  expect(tiesText('Sea', {ids: some(1), by: [['near', 1]]}, {unlined: 0, filter: '', bright: some(1)})).toBe('“Sea” is connected with 1 image here: near 1. The connected images stay bright.');
  expect(tiesText('Sea', {ids: some(1200), by: Array.from({length: 10}, (_, n) => [`r${n}`, 120] as [string, number])}, {unlined: 1200, filter: '', bright: some(1200)})).toContain('r7 120 and 2 more labels. These are 1,200 connections, too many to draw as lines.');
 });
 it('say that images stay bright only of those that do', () => {
  const ties = {ids: some(30), by: [['near', 28], ['copy of', 2]] as Array<[string, number]>}, start = '“Sea” is connected with 30 images here: near 28, copy of 2.';
  expect(tiesText('Sea', ties, {unlined: 0, filter: 'copy of', bright: some(2)})).toBe(`${start} The 2 images by “copy of” stay bright.`);
  expect(tiesText('Sea', ties, {unlined: 0, filter: 'far', bright: some(0)})).toBe(`${start} None of them is connected by “far”.`);
  // Find or Describe chose what is bright.
  expect(tiesText('Sea', ties, {unlined: 0, filter: '', bright: null})).toBe(start);
 });
 it('name the label when the groups are of one label, because the images can have other connections', () => {
  const data = graph(['a', 'b', 'c', 'd', 'e', 'f', 'g'], [edge('a', 'b', 'near'), edge('b', 'c', 'near'), edge('d', 'e', 'near'), edge('e', 'f', 'copy of'), edge('f', 'f', 'near'), edge('f', 'g', 'copy of')]);
  const one = Exploration.fromRelation(data, 'near', null)!; one.setArrange('groups'); one.rebuild(data);
  expect(titles(one)).toEqual(['3 images · b is connected with 2 of them by “near”', '1 pair, connected only with each other by “near”', '1 image · no connection with another image by “near”']);
  // The far end of a pair can lead on, out of what is shown.
  const all = Exploration.fromImages(data, ['a', 'd'], null)!; all.setArrange('groups'); all.rebuild(data); expect(titles(all)).toEqual(['2 pairs, each connected only with each other here']);
 });

});

describe('the scene of groups', () => {
 const open = (data: GraphSnapshot) => { const scene = new GraphScene({getSnapshot: () => data}); scene.refresh(); scene.exploration = Exploration.fromRelation(data, 'same ship', null); scene.rebuildExploration(); return scene; };
 it('draws no line until something is selected, and then only its own', () => {
  const scene = open(ships()); expect(scene.lines()).toEqual([]); expect(scene.bright()).toBeNull();
  scene.setSelection(imageSelection(['b4']));
  expect(scene.lines().map(item => [item.source.imageId, item.target.imageId])).toEqual([['b3', 'b4'], ['b4', 'b5']]); expect(scene.bright()).toEqual(new Set(['b3', 'b4', 'b5'])); expect(scene.bright()).toBe(scene.bright());
  scene.setSelection(imageSelection(['a0'])); expect(scene.lines()).toEqual([]); expect(scene.bright()!.size).toBe(60);
 });
 it('answers for a line only when it is drawn', () => {
  const scene = open(ships()), r = scene.positions.get('b4')!, at = {x: r.x + r.width + 4, y: r.y + 10}, ends = () => ({source: {x: at.x, y: at.y - 90}, target: {x: at.x, y: at.y + 90}}); expect(scene.endpointAt(at)).toBeNull();
  expect(scene.hit(at, 1, ends)).toBeNull(); scene.setSelection(imageSelection(['b4'])); expect(scene.hit(at, 1, ends)).toMatchObject({edge: {source: {imageId: 'b4'}}});
 });
 it('takes the title and not a line that runs over it', () => {
  const scene = open(ships()), box = scene.groups[1].box, at = {x: box.x + 20, y: box.y + 20}; scene.setSelection(imageSelection(['b4'])); const line = {source: {x: at.x - 90, y: at.y}, target: {x: at.x + 90, y: at.y}};
  scene.positions.set('b4', {x: at.x - 50, y: at.y - 50, width: 10, height: 10}); scene.positions.set('b5', {x: at.x + 50, y: at.y + 50, width: 10, height: 10});
  expect(scene.lines().length).toBeGreaterThan(0); expect(scene.hit(at, 1, () => line)).toBeNull();
 });
 it('takes all images of a title, and with Shift adds them or takes them out', () => {
  const scene = open(ships()), [first, second] = scene.groups;
  scene.selectGroup(first, false); expect(scene.selectedImages).toEqual(new Set(first.images)); scene.selectGroup(second, true); expect(scene.selectedImages.size).toBe(70);
  scene.selectGroup(first, true); expect(scene.selectedImages).toEqual(new Set(second.images)); scene.setSelection(imageSelection([first.images[0]])); scene.selectGroup(first, true); expect(scene.selectedImages.size).toBe(60);
 });
 it('keeps a selection with every image of a title in it, for a right click on that title', () => {
  const scene = open(ships()), [first, second] = scene.groups; scene.setSelection(imageSelection([...first.images, second.images[0]]));
  expect(scene.holdsGroup(first)).toBe(true); expect(scene.holdsGroup(second)).toBe(false);
 });
 it('finds the title of a group, and moves no image', () => {
  const scene = open(ships()), [first] = scene.groups; expect(scene.groupAt({x: first.box.x + 5, y: first.box.y + 5})?.images.length).toBe(60);
  const r = scene.positions.get('a0')!; expect(scene.groupAt({x: r.x + 5, y: r.y + 5})).toBeNull(); expect(scene.movable('a0').size).toBe(0);
 });
});

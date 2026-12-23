import {describe, expect, it} from 'vitest';
import {findBlock, fingerprint, newNote, readBlock, replaceBlock, writeBlock, type SavedExploration} from '../src/saved-exploration';

const full: SavedExploration = {
 starts: [{id: 'img-1', path: 'Coast/Harbour at dusk.png'}], relation: null, depth: 2, filter: 'same place', expanded: [{id: 'img-2', path: 'a]] b.png'}],
 places: [{id: 'img-1', path: 'Coast/Harbour at dusk.png', x: 0, y: 0, pinned: false}, {id: 'img-2', path: 'a]] b.png', x: -12.345, y: 900, pinned: true}, {id: 'img-3', path: 'c.png', x: 5, y: 6, pinned: true, kept: true}, {path: 'd.png', x: 7, y: 8, pinned: false, kept: true}],
 selection: {kind: 'images', images: [{id: 'img-2', path: 'a]] b.png'}]}, view: {x: -10, y: -20.5, width: 400, height: 300}, seen: [fingerprint('edge-1')], regions: [`${fingerprint('r')}-${fingerprint('x')}`], height: 240,
};
const read = (saved: SavedExploration) => readBlock(writeBlock(saved));

describe('the block of a saved exploration', () => {
 it('comes back as it was written', () => {
  expect(read(full)).toEqual({saved: {...full, places: [full.places[0], {...full.places[1], x: -12.34}, ...full.places.slice(2)]}, unread: [], comments: [], newer: false});
  for (const selection of [{kind: 'region' as const, id: 'region-1'}, {kind: 'edge' as const, id: 'edge-1'}, null]) expect(read({...full, selection}).saved.selection).toEqual(selection);
  expect(read({...full, seen: []}).saved.seen).toEqual([]);
  expect(read({...full, seen: null, regions: null}).saved).toMatchObject({seen: null, regions: null});
 });
 it('keeps a relation whatever it holds', () => {
  for (const relation of ['resembles', ' spaced ', '"quoted"', 'two\nlines', 'a: b # c', '```']) {
   expect(read({...full, starts: [], relation, filter: relation}).saved).toMatchObject({relation, filter: relation, starts: []});
   const note = newNote({...full, relation}, writeBlock({...full, relation}));
   expect(readBlock(findBlock(note)!.source).saved.relation).toBe(relation);
  }
 });
 it('loses only the line that is spoiled, and gives that line back', () => {
  const lines = writeBlock(full).split('\n'), place = lines.findIndex(line => line.startsWith('place:'));
  lines[place] = 'place: [[Coast/Har'; lines.push('future: 7'); lines.push('# mine');
  const result = readBlock(lines.join('\n'));
  expect(result.unread).toEqual(['place: [[Coast/Har', 'future: 7']);
  expect(result.comments).toEqual(['# mine']);
  expect(result.saved.places).toHaveLength(3); expect(result.saved.view).toEqual(full.view);
  const again = readBlock(writeBlock(result.saved, result.unread, result.comments));
  expect(again).toEqual({...result, unread: ['future: 7'], comments: ['# mine', '# not used: place: [[Coast/Har']});
 });
 it('refuses a number that is not one, and a depth nobody can ask for', () => {
  expect(readBlock('exploration: 1\ndepth: 9\nview: a b c d\nplace: [[a.png]] img-1 NaN 3\nplace: [[a.png]] Infinity 3\nseen: zz\nfilter:').unread).toHaveLength(6);
 });
 it('takes the first of two lines that a merge left, and gives the other one back', () => {
  const {saved, unread} = readBlock('exploration: 1\ndepth: 2\ndepth: 3\nplace: [[a.png]] img-1 1 2 pinned\nplace: [[a.png]] img-1 8 9\nstart: [[a.png]] img-1\nstart: [[a.png]] img-1');
  expect(saved).toMatchObject({depth: 2, places: [{x: 1, y: 2, pinned: true}], starts: [{id: 'img-1'}]}); expect(unread).toEqual(['depth: 3', 'place: [[a.png]] img-1 8 9', 'start: [[a.png]] img-1']);
 });
 it('takes a start that a person typed without an id', () => {
  expect(readBlock('exploration: 1\nstart: [[Coast/Tide.png|Tide]]').saved.starts).toEqual([{path: 'Coast/Tide.png'}]);
 });
 it('says that a newer version wrote it', () => { expect(readBlock('exploration: 2').newer).toBe(true); });
});

describe('the note around it', () => {
 const note = newNote(full, writeBlock(full));
 it('names the starting image as a link in a property', () => { expect(note).toContain('image_graph: exploration\nstarts_from:\n  - "[[Coast/Harbour at dusk.png]]"\n---'); });
 it('changes the block and no other character', () => {
  for (const text of [`before\n${note}after \`\`\`\n`, `\uFEFFx\n${note}\n\`\`\`image-graph\n[[a.png]]\n\`\`\``, note.trimEnd()]) {
   const found = findBlock(text)!, next = replaceBlock(text, found, writeBlock({...full, depth: 3}));
   expect(next).toBe(text.replace('depth: 2', 'depth: 3'));
  }
  const windows = note.replace(/\n/g, '\r\n');
  expect(replaceBlock(windows, findBlock(windows)!, writeBlock({...full, depth: 3}))).toBe(windows.replace('depth: 2', 'depth: 3'));
 });
 it('passes over a block that is only an example, or that a person wrote', () => {
  expect(findBlock(`\`\`\`\`\n${note}\`\`\`\`\n`)).toBeNull();
  expect(findBlock('```image-graph\n[[a.png]]\n```')).toBeNull();
  expect(findBlock('> ```image-graph\n> exploration: 1\n> ```')).toBeNull();
  expect(findBlock(`\`\`\`image-graph\n[[a.png]]\n\`\`\`\n${note}`)?.source).toContain('exploration: 1');
 });
 it('knows a block that was cut short', () => {
  expect(findBlock(note.slice(0, note.indexOf('place:') + 20))).toMatchObject({cut: true});
  expect(findBlock(note)).toMatchObject({cut: false});
  expect(findBlock('')).toBeNull();
 });
});

it('gives every line back that it does not use', () => {
 const lines = ['depth: 3 because I want', 'depth: 2', 'filter: near', 'filter: far', 'place: my favourite [[Boat]]', 'place: [[a.png]] img-1 1 2 for now', 'start: [[a.png]] because', 'selected: [[a.png]] img-1', 'selected-connection: edge-1', 'selected-region: a b', 'plain words', 'height: 300 tall', 'view: 1 2 3 4', 'view: 1 2 3 4 5'];
 const {saved, unread} = readBlock(['exploration: 1', ...lines].join('\n'));
 expect(unread).toEqual(lines.filter(line => !['depth: 2', 'filter: near', 'selected: [[a.png]] img-1', 'view: 1 2 3 4'].includes(line))); expect(saved.depth).toBe(2);
 // A relation has no starts and no steps, so a save has no line for them.
 expect(readBlock('exploration: 1\nrelation: near\ndepth: 2\nstart: [[a.png]]').unread.sort()).toEqual(['depth: 2', 'start: [[a.png]]']);
 const once = writeBlock(saved, unread), twice = readBlock(once); expect(writeBlock(twice.saved, twice.unread, twice.comments)).toBe(once);
});

it('gives a line that was not used no effect later, when the line that held is gone', () => {
 const {saved, unread, comments} = readBlock('exploration: 1\nstart: [[a.png]] img-1\ndepth: 1\nfilter: one\nfilter: two\nexpand: [[b.png]] img-2\nexpand: [[b.png]] img-2\nplace: [[c.png]] img-3 1 2\nplace: [[c.png]] img-3 8 9\nfuture: 1');
 const later = readBlock(writeBlock({...saved, filter: '', expanded: [], places: []}, unread, comments));
 expect(later.saved).toMatchObject({filter: '', expanded: [], places: []}); expect(later.unread).toEqual(['future: 1']);
 expect(later.comments).toEqual(['# not used: filter: two', '# not used: expand: [[b.png]] img-2', '# not used: place: [[c.png]] img-3 8 9']);
});

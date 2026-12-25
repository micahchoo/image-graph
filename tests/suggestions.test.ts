import {describe, expect, it} from 'vitest';
import {answer, isOwnNote, largeText, placeText, placesIn, readPlaces, suggest, type NoteImages, type NotePlace} from '../src/suggestions';

/** A note as Obsidian's cache tells it: `![[x]]` shows the image x, and a line that begins with # is a heading. */
const note = (text: string, path = 'Diary/one.md', changed = 1): NoteImages => ({path, changed,
 headings: [...text.matchAll(/^#+ (.*)$/gm)].map(found => ({text: found[1], at: found.index})),
 images: [...text.matchAll(/!\[\[(.*?)\]\]/g)].map(found => ({id: found[1], from: found.index, to: found.index + found[0].length}))});
const setsOf = (text: string) => placesIn(note(text)).places.map(place => `${place.how}: ${place.images.join(' ')}`);
const edge = (a: string, b: string) => ({id: `${a}${b}`, source: {imageId: a}, target: {imageId: b}, direction: 'none' as const, properties: {relation: 'near'}});
const nobody = () => false;
const ask = (texts: string[], edges = [] as ReturnType<typeof edge>[], refused: (a: string, b: string) => boolean = nobody) => suggest(texts.flatMap((text, n) => placesIn(note(text, `N${n}.md`, n)).places), edges, refused);

describe('the places of a note', () => {
 it('are its headings, when there are few images under one', () => {
  expect(setsOf('![[a]]\nA long word about it.\n![[b]]\n## Mill\n![[c]] ![[d]]\n## Harbour\n![[e]]\n\nSeen from the west.\n\n![[f]]\n## One\n![[g]]')).toEqual(['note: a b', 'beside: c d', 'heading: e f']);
 });
 it('are only the images side by side, when there are many', () => {
  expect(setsOf('09:10 error in the build\n![[a]]\n\n10:12 map\n![[b]] ![[c]]\n\n11:40 receipt\n![[d]]\n\n12:02 chart\n![[e]]')).toEqual(['beside: b c']);
 });
 it('know a list, a row of a table and a callout as side by side', () => {
  for (const between of [' ', '\n', '\r\n\r\n', '\n- ', ' | ', '\n> \n> ']) expect(setsOf(`![[a]]${between}![[b]]\nand some words\n![[c]]\nand some words\n![[d]]\nand some words\n![[e]]`)).toEqual(['beside: a b']);
 });
 it('do not go over a heading', () => { expect(setsOf('![[a]]\n# B\n![[b]]')).toEqual([]); });
 it('are none in a collection, and the note is named', () => {
  const all = Array.from({length: 300}, (_, n) => `![[${n}]]`).join('\n'); expect(placesIn(note(all))).toEqual({places: [], large: true});
  expect(largeText(['Collection index.md'])).toBe('Not here: more than 4 images in one place, in “Collection index”. For those, a property says more than lines.'); expect(largeText([])).toBe('');
 });
 it('count an image that is shown twice as one', () => { expect(setsOf('![[a]] ![[a]]')).toEqual([]); expect(setsOf('![[a]] ![[b]] ![[a]]')).toEqual(['beside: a b']); });
 it('are read from all notes', () => {
  const run = readPlaces([() => note('![[a]] ![[b]]'), () => null, () => note('![[c]]')]); let steps = 0, step = run.next(); while (!step.done) { steps++; step = run.next(); }
  expect(steps).toBe(3); expect(step.value.places).toHaveLength(1);
 });
 it('are not the notes that the plugin made', () => {
  expect(isOwnNote('_Image Graph/Notes/a.md', undefined)).toBe(true); expect(isOwnNote('Words/a.md', {image_graph_id: 'img-1'})).toBe(true); expect(isOwnNote('Diary/a.md', {tags: []})).toBe(false);
 });
});

describe('what is asked', () => {
 it('puts side by side first, then the note that changed last', () => {
  expect(ask(['![[a]]\nmany words here\n![[b]]', '![[c]]\nmany words here\n![[d]]', '![[e]] ![[f]]']).map(place => place.images.join(''))).toEqual(['ef', 'cd', 'ab']);
 });
 it('asks about two images once, and says where else they are', () => {
  const found = ask(['![[a]] ![[b]]', '![[b]] ![[a]]', '![[a]] ![[b]] ![[c]]']); expect(found.map(place => [place.note, place.pairs.length, place.also])).toEqual([['N2.md', 3, 2]]);
  expect(placeText(found[0])).toBe('Side by side, also in 2 other notes');
 });
 it('is nothing when a chain of lines joins the images', () => {
  expect(ask(['![[a]] ![[b]] ![[c]]'], [edge('a', 'b'), edge('c', 'b')])).toEqual([]);
  expect(ask(['![[a]] ![[b]] ![[c]]'], [edge('b', 'a')])[0].pairs).toEqual([['a', 'c'], ['b', 'c']]);
 });
 it('does not ask again about what was refused, and asks about a new image beside it', () => {
  const refused = (a: string, b: string) => [a, b].sort().join('') === 'ab';
  expect(ask(['![[a]] ![[b]]'], [], refused)).toEqual([]); expect(ask(['![[a]] ![[b]] ![[c]]'], [], refused)[0].pairs).toEqual([['a', 'c'], ['b', 'c']]);
 });
 it('leaves a folder out', () => { const place: NotePlace = {note: 'Daily/1.md', changed: 1, heading: null, how: 'beside', images: ['a', 'b']}; expect(suggest([place], [], nobody, path => path.startsWith('Daily/'))).toEqual([]); });
 it('makes lines between the images that stay, and refuses the one that was taken out', () => {
  const [place] = ask(['![[a]] ![[b]] ![[c]]']); expect(answer(place, new Set(['c']))).toEqual({connect: [['a', 'b']], refuse: [['a', 'c'], ['b', 'c']]});
 });
});

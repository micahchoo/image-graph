import {describe, expect, it} from 'vitest';
import {answer, isOwnNote, isTemplate, largeText, placeText, placesIn, readPlaces, shownIn, suggest, type NoteImages, type NotePlace} from '../src/suggestions';

/** A note as Obsidian's cache tells it: `![[x]]` shows the image x, and a line that begins with # is a heading. */
const note = (text: string, path = 'Diary/one.md', changed = 1): NoteImages => {
 const starts = [0, ...[...text.matchAll(/\n/g)].map(({index}) => index + 1)];
 const loc = (offset: number) => { let line = 0, end = starts.length; while (end - line > 1) { const middle = (line + end) >> 1; if (starts[middle] <= offset) line = middle; else end = middle; } return {line, col: offset - starts[line], offset}; }, all = (what: RegExp) => [...text.matchAll(what)].map(found => ({found, position: {start: loc(found.index), end: loc(found.index + found[0].length)}}));
 const blocks: Array<[string, RegExp]> = [['comment', /^%%\r?\n[\s\S]*?^%%$/gm], ['table', /(^\|.*\|$\n?)+/gm], ['callout', /(^>.*$\n?)+/gm], ['list', /(^(- |\d\. ).*$\n?)+/gm]];
 return shownIn(path, changed, {headings: all(/^#+ (.*)$/gm).map(({found, position}) => ({heading: found[1], level: 1, position})), embeds: all(/!\[\[(.*?)\]\]/g).map(({found, position}) => ({link: found[1], original: found[0], position})),
  sections: blocks.flatMap(([type, what]) => all(what).map(({position}) => ({type, position}))).sort((a, b) => a.position.start.offset - b.position.start.offset),
  listItems: all(/^(- (\[.\] )?|\d\. ).*$/gm).map(({found, position}) => ({parent: 0, position, ...(found[2] ? {task: ' '} : {})}))}, link => link);
};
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
 const apart = '\nand some words\n![[x]]\nand some words\n![[y]]\nand some words\n![[z]]';
 it('know the cells of one row, however wide, and not the next row', () => { expect(setsOf(`| ![[a]]              | ![[b]] |\n| ![[c]] | ![[d]]        |\n\nwords${apart}`)).toEqual(['beside: a b', 'beside: c d']); });
 it('know a task list, and name one that is long', () => {
  expect(setsOf(`- [ ] ![[a]]\n- [x] ![[b]]\n\nwords${apart}`)).toEqual(['beside: a b']);
  expect(placesIn(note([...'abcde'].map(name => `- [ ] ![[${name}]]`).join('\n')))).toEqual({places: [], large: true});
 });
 it('see a short word between two images', () => { for (const between of [' or ', '\nor ![[q]]\nno ', '\n- as ', '\n\n\n\n\n']) expect(setsOf(`![[a]]${between}![[b]]${apart}`).filter(place => place.includes('a b'))).toEqual([]); });
 it('leave out what is in a comment', () => { expect(setsOf('%%\n![[a]]\n![[b]]\n%%\n\n![[c]] ![[d]]')).toEqual(['beside: c d']); });
 it('are found quickly under 5,000 headings', () => { const long = note(Array.from({length: 5000}, (_, n) => `# ${n}\n![[${n}a]] ![[${n}b]]\n`).join('')), times = Array.from({length: 5}, () => { const start = performance.now(); expect(placesIn(long).places).toHaveLength(5000); return performance.now() - start; });
  // The best of five: a busy computer can hold up any one of them.
  expect(Math.min(...times)).toBeLessThan(40); });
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
 it('are not in the forms for new notes', () => {
  const places = ['Forms', 'Diary/day']; expect(['Forms/a.md', 'Diary/day.md', 'Forms 2/a.md', 'Diary/days.md'].map(path => isTemplate(path, places))).toEqual([true, true, false, false]);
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

import {describe, expect, it} from 'vitest';
import {Net, cluesOf} from '../src/ways';
import {clueText, clueWord, copyText, headText, leadText, lineText, originOf, pastText} from '../src/ways-text';
import {readFacts} from '../src/facts';
import type {EdgeRecord, GraphSnapshot, ImageRecord, Properties} from '../src/types';

const image = (id: string): ImageRecord => ({id, path: `${id}.png`, x: 0, y: 0, width: 1, height: 1});
const line = (id: string, a: string, b: string, direction: EdgeRecord['direction'], properties: Properties): EdgeRecord => ({id, source: {imageId: a}, target: {imageId: b}, direction, properties});
const graph: GraphSnapshot = {images: ['boat', 'gull', 'net', 'sea'].map(image), regions: [], edges: [line('1', 'boat', 'net', 'forward', {relation: 'holds', note: '[[Diary/Day 1]]'}), {...line('2', 'gull', 'net', 'forward', {relation: 'steals from', canvas: '[[Trip.canvas]]'}), target: {imageId: 'net', regionId: 'r'}}]};
const name = (id: string) => id, region = (id: string) => id === 'r' ? 'Knot' : undefined, net = new Net(graph), {ways, more} = net.ways('boat', 'gull');
const told = {ways, more, lines: 2, reach: [2, 2] as const, damaged: false, names: ['boat', 'gull'] as const};

describe('a way in words', () => {
 it('has its steps, the images between and what goes against an arrow', () => {
  expect(headText(ways[0], 1, 1)).toBe('The way: 2 steps, 1 against the arrow'); expect(pastText(ways[0], name)).toBe('past net');
  expect(lineText(ways[0].steps[1].lines[0], 'net', name, region)).toBe('Against the arrow: it goes from “gull” to “net”. From “Knot”');
  expect(lineText(ways[0].steps[0].lines[0], 'boat', name, region)).toBe('');
 });
 it('names where a line comes from', () => {
  expect(originOf(graph.edges[0])).toEqual({kind: 'Note', link: 'Diary/Day 1', name: 'Day 1'}); expect(originOf(graph.edges[1])).toEqual({kind: 'Canvas', link: 'Trip.canvas', name: 'Trip'}); expect(originOf(line('3', 'a', 'b', 'none', {note: 'see page 3'}))).toBeNull();
 });
 it('says that no line joins two images only when every line was read', () => {
  expect(leadText(told)).toBe('Lines join them in 2 steps. Each other way goes past an image of this one.');
  expect(leadText({...told, ways: [], reach: [2, 0]})).toBe('No line joins them, not even past other images. All 2 lines of the graph were looked at. The lines from “boat” lead to 2 other images, and those from “gull” to no other image.');
  expect(leadText({...told, ways: [], damaged: true})).toMatch(/^No line that can be read joins them.*so a line can be missing\.$/);
 });
 it('goes into a note as a list, and a guess is called one', () => {
  expect(copyText(ways, ['boat', 'gull'], id => `[[${id}.png]]`, name, region)).toBe(['How “boat” and “gull” connect', '', 'The way: 2 steps, 1 against the arrow', '', '- [[boat.png]]', '    - → holds → [[Diary/Day 1]]', '- [[net.png]]', '    - ← steals from ← (Against the arrow: it goes from “gull” to “net”. From “Knot”) [[Trip.canvas]]', '- [[gull.png]]', ''].join('\n'));
  const guess = net.guesses('sea', 'gull', [{kind: 'property', name: 'light', value: 'grey', images: ['sea', 'gull']}], () => false);
  expect(headText(guess[0], 1, 1)).toBe('A guess: 1 step, and nobody drew it'); expect(copyText(guess, ['sea', 'gull'], id => id, name, region)).toContain('    - No line, only a guess: Both have light: grey');
 });
});

describe('what images share', () => {
 const facts = (notes: Record<string, Properties>, images = graph.images) => { const run = readFacts({getSnapshot: () => ({...graph, images}), note: ({id}) => ({state: 'read', properties: notes[id] ?? {}, tags: []}), file: () => null}); for (;;) { const step = run.next(); if (step.done) return step.value; } };
 it('is a value, a tag or a place in a note, and not yes or no', () => {
  const clues = cluesOf({places: [{note: 'Day.md', changed: 1, heading: 'Noon', how: 'beside', images: ['boat', 'sea']}, {note: 'Out/x.md', changed: 1, heading: null, how: 'note', images: ['boat', 'net']}], large: []}, facts({boat: {Light: 'grey', seen: true, tags: ['blue']}, sea: {light: 'Grey', seen: true, tags: ['blue']}, net: {light: 'red'}}), note => note.startsWith('Out/'));
  expect(clues.map(clueText).sort()).toEqual(['Both are in the note “Day” › Noon', 'Both have light: grey', 'Both have tag: #blue']); expect(clues.map(clueWord).sort()).toEqual(['same light', 'same note', 'same tag']);
 });
 it('is nothing that stands in a note of a folder that was left out', () => {
  const images = graph.images.map(image => image.id === 'boat' ? {...image, metadataPath: 'Private/boat.md'} : image), all = facts({boat: {light: 'grey', tags: ['blue']}, sea: {light: 'grey', tags: ['blue']}, net: {light: 'grey'}}, images);
  expect(cluesOf(null, all).map(({images: ids}) => ids.length).sort()).toEqual([2, 3]); expect(cluesOf(null, all, note => note.startsWith('Private/'))).toMatchObject([{name: 'light', images: ['net', 'sea']}]);
 });
 it('is nothing that very many images have', () => {
  const images = Array.from({length: 41}, (_, n) => image(`i${n}`)), notes = Object.fromEntries(images.map(({id}, n) => [id, {kind: 'photo', ...(n < 40 ? {place: 'Pier'} : {})}])); expect(cluesOf(null, facts(notes, images)).map(clueText)).toEqual(['Both have place: Pier']);
 });
});

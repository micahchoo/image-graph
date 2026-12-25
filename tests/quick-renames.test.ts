import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {GraphStore} from '../src/store';
import {stableId} from '../src/catalog';
import {Vault, appOn} from './fake-vault';

const NAMES = ['one', 'two', 'three'];
/** Three images in a folder. Nobody wrote about them, so the graph has no record of them. */
const world = async () => { const vault = new Vault(); for (const name of NAMES) vault.put(`A/${name}.png`); const store = new GraphStore(appOn(vault), () => {}); await store.load(); return {vault, store}; };
const move = (vault: Vault, from: string, to: string) => { for (const path of [...vault.files.keys()]) if (path.startsWith(`${from}/`)) vault.rename(path, to + path.slice(from.length)); };
const ids = (store: GraphStore) => Object.fromEntries(store.getSnapshot().images.filter(({missing}) => !missing).map(({id, path}) => [path, id]));
const expected = (folder: string) => Object.fromEntries(NAMES.map(name => [`${folder}/${name}.png`, stableId(`A/${name}.png`)]));

describe('an image that nobody wrote about', () => {
 it('keeps its id when the data is read again during a rename of its folder', async () => {
  // The record of the first rename is a new file in the data folder, and that is a reason to read the folder again.
  const {vault, store} = await world(), read = store.load(); move(vault, 'A', 'B'); const first = store.renamePath('A', 'B'); await Promise.all([read, first]); expect(ids(store)).toEqual(expected('B'));
 });
 it('keeps its id over two quick renames with a reading between them', async () => {
  const {vault, store} = await world(); move(vault, 'A', 'B'); const work = [store.renamePath('A', 'B'), store.load()]; move(vault, 'B', 'C'); work.push(store.renamePath('B', 'C'), store.load()); await Promise.all(work); expect(ids(store)).toEqual(expected('C'));
  await store.load(); expect(ids(store)).toEqual(expected('C'));
 });
 it('keeps its id at whatever moment of the reading the rename is told', async () => {
  for (let turns = 0; turns < 60; turns++) {
   const {vault, store} = await world(); await store.ensureCompanion(stableId('A/one.png')); const read = store.load(); for (let n = 0; n < turns; n++) await Promise.resolve();
   move(vault, 'A', 'B'); await Promise.all([read, store.renamePath('A', 'B')]); expect([turns, ids(store)]).toEqual([turns, expected('B')]);
  }
 });
 it('gives way to a record that a sync brought for its path meanwhile', async () => {
  const {vault, store} = await world(), other = await world(); await other.store.ensureCompanion(stableId('A/one.png'));
  for (const [path, file] of other.vault.files) if (path.startsWith('_Image Graph/')) vault.put(path, file.text);
  const read = store.load(); move(vault, 'A', 'B'); await Promise.all([read, store.renamePath('A', 'B')]); expect(ids(store)).toEqual(expected('B')); expect(store.getSnapshot().images).toHaveLength(3);
 });
});

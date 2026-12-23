import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', () => ({}));
import {EXPLORATIONS_ROOT, ExplorationNotes, noteName, type SavedNote} from '../src/explorations';
import type {SavedExploration} from '../src/saved-exploration';
import {Vault, type File} from './fake-vault';

const saved = (depth = 1, more: Partial<SavedExploration> = {}): SavedExploration => ({starts: [{id: 'img-1', path: 'Coast/Harbour.png'}], relation: null, depth, filter: '', expanded: [], places: [{id: 'img-1', path: 'Coast/Harbour.png', x: 1, y: 2, pinned: false}], selection: null, view: null, seen: [], regions: [], ...more});
const isNote = (result: SavedNote | {other: string}): SavedNote => {if ('other' in result) throw new Error('refused'); return result;}, otherOf = (result: SavedNote | {other: string}): string => {if (!('other' in result)) throw new Error('written'); return result.other;};
function begin(marks: Record<string, Record<string, unknown>> = {}) {
 const shelf: {value: unknown; fail?: boolean} = {value: null}, store = {read: async () => structuredClone(shelf.value), write: async (items: unknown) => {if (shelf.fail) throw new Error('QuotaExceededError'); shelf.value = structuredClone(items);}};
 const vault = new Vault(), trash: string[] = [];
 const app = {vault, metadataCache: {getFileCache: (file: File) => ({frontmatter: marks[file.path]})}, fileManager: {
  renameFile: async (file: File, to: string) => {if (vault.files.has(to)) throw new Error('exists'); vault.rename(file.path, to);},
  trashFile: async (file: File) => {trash.push(file.text); vault.files.delete(file.path);},
 }};
 const restart = () => {const process = Vault.prototype.process.bind(vault); vault.process = process; return new ExplorationNotes(app as never, store);};
 return {vault, trash, shelf, restart, notes: new ExplorationNotes(app as never, store)};
}
const at = (name: string) => `${EXPLORATIONS_ROOT}/${name}.md`;
const text = (vault: Vault, name: string) => vault.files.get(at(name))!.text;

describe('a name', () => {
 it('becomes a file name that every device can hold', () => {
  for (const [typed, held] of [['  Red boats ', 'Red boats'], ['a/b: c?', 'a-b- c-'], ['.hidden', 'hidden'], ['बंदरगाह', 'बंदरगाह'], ['x.', 'x'], ['e\u0301', '\u00e9'], ['...', ''], [' ', ''], ['a\nb', 'a b'], ['\u200b', ''], ['a\u0007b', 'ab']]) expect(noteName(typed)).toBe(held);
 });
 it('is refused when it is empty, too long or taken, also in other capitals', async () => {
  const {notes} = begin(); await notes.create('Harbour', saved());
  expect(await notes.problem('')).toMatch(/name/); expect(await notes.problem('क'.repeat(90))).toMatch(/long/); expect(await notes.problem('HARBOUR')).toMatch(/already/);
  for (const name of ['CON', 'nul', 'Aux.old', 'com1', 'LPT9']) expect(await notes.problem(name)).toMatch(/Windows/); expect(await notes.problem('Console')).toBeUndefined();
  expect(await notes.problem('harbour', at('Harbour'))).toBeUndefined(); expect(await notes.freeName('Harbour')).toBe('Harbour 2');
  await expect(notes.create('harbour', saved())).rejects.toThrow(/already/);
 });
});

describe('the notes', () => {
 it('are listed with the newest first, wherever they are filed, and one that cannot be read is not hidden', async () => {
  const {vault, notes} = begin({'Work/Moved.md': {image_graph: 'exploration', starts_from: ['[[Coast/Crane.png]]', '[[Coast/Tide.png|T]]']}, 'Other.md': {tags: ['x']}});
  await notes.create('Old', saved()); (vault.files.get(at('Old'))!.stat as {mtime: number}).mtime = 5;
  vault.put('Work/Moved.md', 'x').stat = {mtime: 9}; vault.put('Other.md', 'x').stat = {mtime: 10}; vault.put(at('Broken'), '').stat = {mtime: 1}; vault.put(`${EXPLORATIONS_ROOT}/pic.png`).stat = {mtime: 99};
  expect(await notes.list()).toEqual([{path: 'Work/Moved.md', name: 'Moved', about: 'Crane and Tide', when: 9, readable: true}, {path: at('Old'), name: 'Old', about: 'Harbour', when: 5, readable: true}, {path: at('Broken'), name: 'Broken', about: '', when: 1, readable: false}]);
 });
 it('are saved without a change to what a person wrote around the block', async () => {
  const {vault, notes} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!;
  file.text = `${file.text.replace('---\n```', '---\nMine above.\n```')}\nMine below.\n`; const before = file.text;
  const result = isNote(await notes.save(path, base, saved(3)));
  expect(file.text).toBe(before.replace('depth: 1', 'depth: 3')); expect((await notes.read(path)).base).toBe(result.base);
  vault.writes.length = 0; await notes.save(path, result.base, saved(3)); expect(vault.writes).toEqual([]);
 });
 it('are not written over when they say something else than what was opened', async () => {
  const {vault, notes} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!;
  file.text = file.text.replace('depth: 1', 'depth: 2'); const other = file.text;
  const seen = otherOf(await notes.save(path, base, saved(3))); expect(file.text).toBe(other);
  // A third version arrives while the person reads the question about the second.
  file.text = other.replace('depth: 2', 'depth: 1\n# third'); const third = otherOf(await notes.save(path, seen, saved(3))); expect(file.text).toContain('# third');
  file.text = other; expect(third).toContain('# third');
  isNote(await notes.save(path, seen, saved(3))); expect(file.text).toContain('depth: 3');
  await notes.back!.run(); expect(file.text).toBe(other);
 });
 it('are checked again inside the write', async () => {
  const {vault, notes} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!, real = vault.process.bind(vault);
  vault.process = async (target, change) => {vault.process = real; file.text = file.text.replace('depth: 1', 'depth: 2'); return real(target, change);};
  otherOf(await notes.save(path, base, saved(3))); expect(file.text).toContain('depth: 2');
 });
 it('keep a line that cannot be read, through a save', async () => {
  const {vault, notes} = begin(), {path} = await notes.create('A', saved()), file = vault.files.get(path)!;
  file.text = file.text.replace('seen:', 'future: 1\nplace: [[x\nseen:');
  const note = await notes.read(path); expect(note.unread).toBe(2);
  await notes.save(path, note.base, saved(2)); expect(file.text).toContain('# not used: place: [[x'); expect(file.text).toContain('future: 1\n```');
 });
 it('take the remarks and the unused lines with them under another name', async () => {
  const {vault, notes} = begin(), {path} = await notes.create('A', saved()), file = vault.files.get(path)!; file.text = file.text.replace('depth: 1', 'depth: 1\n# my remark\nfuture: 1\ndepth: 2');
  const {base} = await notes.read(path); await notes.create('B', saved(2), base); for (const line of ['# my remark', 'future: 1', '# not used: depth: 2']) expect(text(vault, 'B')).toContain(line);
  vault.files.delete(path); await notes.save(path, base, saved(2)); expect(text(vault, 'A')).toContain('# my remark');
 });
 it('are closed to writing when they are cut, empty, newer or not text', async () => {
  const {vault, notes} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!, whole = file.text;
  for (const [damage, words] of [[whole.slice(0, -20), /middle/], ['', /no exploration/], [whole.replace('exploration: 1', 'exploration: 2'), /newer/]] as const) {
   file.text = damage; await expect(notes.save(path, base, saved(3))).rejects.toThrow(words); expect(file.text).toBe(damage);
  }
  const bytes = new TextEncoder().encode(whole); bytes[bytes.length - 6] = 0xff; vault.putBytes(file, bytes); const torn = file.text;
  await expect(notes.save(path, base, saved(3))).rejects.toThrow(/letters/); expect(file.text).toBe(torn);
 });
 it('show what stands before a cut, and drop the line the cut went through', async () => {
  const {vault, notes} = begin(), {path} = await notes.create('A', saved(2)), file = vault.files.get(path)!;
  file.text = file.text.slice(0, file.text.indexOf(' 1 2') + 4);
  expect(await notes.read(path)).toMatchObject({saved: {depth: 2, places: []}, unread: 1, closed: true});
  file.text = ''; await expect(notes.read(path)).rejects.toThrow(/no exploration/);
 });
 it('are made again by a save when they were deleted', async () => {
  const {vault, notes} = begin(), {path, base} = await notes.create('A', saved()); vault.files.delete(path);
  expect(await notes.save(path, base, saved(2))).toMatchObject({path, again: true}); expect(text(vault, 'A')).toContain('depth: 2');
 });
});

describe('the way back', () => {
 it('is there for a save over an older version, a new name and a removal, one at a time', async () => {
  const {vault, trash, notes} = begin(), {path, base} = await notes.create('A', saved()), first = text(vault, 'A'); expect(notes.back).toBeNull();
  isNote(await notes.save(path, base, saved(3))); expect(notes.back!.label).toContain('A'); await notes.back!.run(); expect(text(vault, 'A')).toBe(first); expect(notes.back).toBeNull();
  await notes.rename(path, 'B'); expect(notes.back!.label).toContain('“A”'); await notes.back!.run(); expect(vault.files.has(at('A'))).toBe(true); expect(vault.files.has(at('B'))).toBe(false);
  await notes.remove(at('A')); expect(trash).toEqual([first]); await notes.back!.run(); expect(text(vault, 'A')).toBe(first); expect(notes.back).toBeNull();
 });
 it('goes to the act before the last one never', async () => {
  const {vault, notes} = begin(); let note = await notes.create('A', saved(1)); for (const depth of [2, 3]) note = isNote(await notes.save(note.path, note.base, saved(depth)));
  await notes.back!.run(); expect(text(vault, 'A')).toContain('depth: 2'); expect(notes.back).toBeNull();
 });
 it('is refused with the reason while the note says something else, and stays', async () => {
  const {vault, notes} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!;
  await notes.save(path, base, saved(2)); const mine = file.text; file.text = mine.replace('depth: 2', 'depth: 3'); await expect(notes.back!.run()).rejects.toThrow(/changed since/); expect(file.text).toContain('depth: 3');
  file.text = mine; await notes.back!.run(); expect(file.text).toContain('depth: 1');
 });
 it('ends only when it has worked', async () => {
  const {vault, notes} = begin(), {path} = await notes.create('A', saved(3)), whole = text(vault, 'A'), real = vault.createBinary.bind(vault); await notes.remove(path); const back = notes.back!;
  vault.createBinary = async (home, bytes) => {await real(home, bytes.slice(0, 30)); throw new Error('ENOSPC');};
  await expect(back.run()).rejects.toThrow(/ENOSPC.*Explorations\/A\.md.*incomplete/); expect(notes.back).toBe(back);
  // What stands there is not ours to delete: a sync can have made it. The next try takes another name.
  expect(vault.files.has(path)).toBe(true); vault.createBinary = real; expect(await back.run()).toMatch(/“A 2” is back/); expect(text(vault, 'A 2')).toBe(whole); await expect(back.run()).rejects.toThrow(/already/);
 });
 it('gives a removed note another name when its name is taken by then', async () => {
  const {vault, notes} = begin(), {path} = await notes.create('A', saved(3)); await notes.remove(path); const back = notes.back!;
  vault.put(path, 'another'); expect(await back.run()).toContain('A 2'); expect(text(vault, 'A')).toBe('another'); expect(text(vault, 'A 2')).toContain('depth: 3');
 });
 it('follows a note that is renamed', async () => {
  const {vault, notes} = begin(), {path, base} = await notes.create('A', saved()); await notes.save(path, base, saved(2));
  vault.rename(path, 'Work/Z.md'); notes.follow(path, 'Work/Z.md'); expect(notes.back!.label).toContain('Z'); await notes.back!.run(); expect(vault.files.get('Work/Z.md')!.text).toContain('depth: 1');
 });
});

describe('the bytes of a person', () => {
 const torn = async () => {const start = begin(), {path, base} = await start.notes.create('A', saved()), file = start.vault.files.get(path)!, bytes = new Uint8Array([...new TextEncoder().encode(file.text + 'caf'), 0xe9, 10]); start.vault.putBytes(file, bytes); return {...start, path, base, bytes};};
 it('come back after a removal, also those that are not text', async () => {
  const {vault, notes, path, bytes} = await torn(); await notes.remove(path); await notes.back!.run(); expect(vault.files.get(path)!.bytes).toEqual(bytes);
 });
 it('do not stop a save because of a byte order mark, and the mark stays', async () => {
  const {vault, notes} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!; file.text = `\uFEFF${file.text}`; const before = file.text;
  isNote(await notes.save(path, base, saved(3))); expect(file.text).toBe(before.replace('depth: 1', 'depth: 3')); await notes.back!.run(); expect(file.text).toBe(before);
 });
 const cutting = (vault: Vault, file: File, times: number) => {const real = vault.process.bind(vault); vault.process = async (target, change) => {if (!times) return real(target, change); times--; const next = change(target.text); target.text = next.slice(0, 60); throw new Error('ENOSPC: no space left on device');};};
 it('are never written by the plugin itself after a write that failed', async () => {
  const {vault, notes, shelf} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!, whole = file.text, real = vault.process.bind(vault);
  const fails = (after: (next: string) => string) => {let calls = 0; vault.process = async (target, change) => {calls++; target.text = after(change(target.text)); throw new Error('EBUSY');}; return () => calls;};
  let calls = fails(() => whole); await expect(notes.save(path, base, saved(3))).rejects.toThrow(/Not saved: EBUSY.*as it was/); expect(calls()).toBe(1); expect(shelf.value).toEqual([]);
  // A sync put a newer version there in that moment.
  calls = fails(() => `${whole}Three hours of writing.`); await expect(notes.save(path, base, saved(3))).rejects.toThrow(/Not saved: EBUSY.*another version/); expect([calls(), file.text]).toEqual([1, `${whole}Three hours of writing.`]); expect(await notes.cutNotes()).toEqual([]);
  file.text = whole; calls = fails(next => next.slice(0, 60)); await expect(notes.save(path, base, saved(3))).rejects.toThrow(/Not saved: EBUSY.*first part/); expect(calls()).toBe(1); expect(file.text).toHaveLength(60); vault.process = real;
  // The tab does not take the piece for the work of another device. Neither does a save write over it: the person decides.
  expect(await notes.blockAt(path)).toBe(base); await expect(notes.save(path, base, saved(3))).rejects.toThrow(/first part/); expect(file.text).toHaveLength(60);
  const [cut] = await notes.cutNotes(); expect(cut).toMatchObject({path, has: 60, had: whole.length}); expect(Math.abs(cut.at - Date.now())).toBeLessThan(5000); await notes.mend(cut); expect(file.text).toBe(whole);
 });
 it('are put back only over the text that the person was told about', async () => {
  const {vault, notes} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!, whole = file.text, real = vault.process.bind(vault);
  vault.process = async (target, change) => {target.text = change(target.text).slice(0, 60); throw new Error('ENOSPC');}; await expect(notes.save(path, base, saved(3))).rejects.toThrow(/ENOSPC/); vault.process = real;
  const [cut] = await notes.cutNotes(); file.text = ''; await expect(notes.mend(cut)).rejects.toThrow(/changed since/); expect(file.text).toBe('');
  // In the last moment, between the look and the write.
  const [again] = await notes.cutNotes(); expect(again.has).toBe(0); vault.process = async (target, change) => {target.text = 'The laptop wrote this.'; return real(target, change);};
  await expect(notes.mend(again)).rejects.toThrow(/changed since/); expect(file.text).toBe('The laptop wrote this.'); vault.process = real; expect(await notes.cutNotes()).toEqual([]);
  // A try that fails keeps the copy for the next one.
  file.text = whole; vault.process = async (target, change) => {target.text = change(target.text).slice(0, 60); throw new Error('ENOSPC');}; await expect(notes.save(path, base, saved(3))).rejects.toThrow(); const [third] = await notes.cutNotes();
  vault.process = async () => {throw new Error('ENOSPC');}; await expect(notes.mend(third)).rejects.toThrow(/ENOSPC/); vault.process = real; expect(await notes.cutNotes()).toEqual([third]); await notes.mend(third); expect(file.text).toBe(whole);
 });
 it('are kept before the note is written over, for an app that dies in the middle', async () => {
  const {vault, notes, shelf, restart} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!; file.text = `\uFEFF${file.text}Mine é`; const whole = file.text;
  let during: unknown; vault.process = async (target, change) => {during = structuredClone(shelf.value); target.text = change(target.text).slice(0, 70); return new Promise(() => {});};
  void notes.save(path, base, saved(3)); await vi.waitFor(() => expect(during).toBeDefined()); expect(JSON.stringify(during)).toContain('Mine é');
  const next = restart(), [cut] = await next.cutNotes(); expect(cut).toMatchObject({path, had: whole.length}); expect((await next.read(path)).closed).toBe(false);
  expect(await next.mend(cut)).toMatch(/“A”/); expect(file.text).toBe(whole); expect(await next.cutNotes()).toEqual([]); expect(shelf.value).toEqual([]);
 });
 it('are offered only for a note that is a piece of what the plugin knows', async () => {
  const {vault, notes, shelf, restart} = begin(), {path, base} = await notes.create('A', saved()), file = vault.files.get(path)!, whole = file.text;
  for (const now of [whole, whole.replace('depth: 1', 'depth: 3'), 'Something else.']) {shelf.value = [{path, old: whole, next: whole.replace('depth: 1', 'depth: 3'), at: 1}]; file.text = now; expect(await restart().cutNotes()).toEqual([]); await vi.waitFor(() => expect(shelf.value).toEqual([])); expect(file.text).toBe(now);}
  file.text = whole; shelf.fail = true; isNote(await notes.save(path, base, saved(2))); expect(file.text).toContain('depth: 2');
 });
 it('leave a file that stands after a first save that failed, and name it', async () => {
  const {vault, notes} = begin(), real = vault.create.bind(vault); vault.create = async (path) => {vault.put(path, ''); throw new Error('File already exists.');};
  await expect(notes.create('A', saved())).rejects.toThrow(/Not saved: File already exists.*Explorations\/A\.md.*incomplete/); expect(text(vault, 'A')).toBe('');
  vault.create = async () => {throw new Error('ENOSPC');}; await expect(notes.create('B', saved())).rejects.toThrow(/^Not saved: ENOSPC\.$/); vault.create = real;
 });

});

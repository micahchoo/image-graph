import {describe, expect, it, vi} from 'vitest';
/** Enough of YAML for these notes: values as JSON or plain text, and lists of one level. */
vi.mock('obsidian', async () => import('./small-yaml'));
import {withProperty, withoutProperty} from '../src/note-property';

const notes: Array<[string, string]> = [
 ['a usual note', '---\nimage: "[[a.png]]"\nyear:   1905   # about\n---\nText\n'], ['Windows line ends', '---\r\nyear: 1905\r\n---\r\nText\r\n'], ['a byte order mark', '\uFEFF---\nyear: 1905\n---\n'],
 ['a list at the end', '---\nseen:\n- "a"\n- "b"\n---\n'], ['a remark at the end', '---\nyear: 1905\n# mine\n---\nText'], ['no properties', 'Text\n---\nmore'], ['nothing at all', ''], ['an empty block', '---\n---\nText'], ['a rule in the text', '---\nText'],
];
describe('a property in the text of a note', () => {
 it.each(notes)('goes in and comes out again without one other changed character: %s', (_name, text) => {
  for (const value of ['to check', 3, true, ['a', 'b']]) {
   const next = withProperty(text, 'status', value)!; expect(next).toContain('status:');
   expect(next.replace(/\r\n/g, '')).toBe(text.includes('\r\n') ? next.replace(/\r?\n/g, '') : next);
   expect(withoutProperty(next, 'status', !/^\uFEFF?---\r?\n[\s\S]*^---/m.test(text))).toBe(text);
  }
 });
 it('leaves a note that has the name in other capitals', () => { expect(withProperty('---\nStatus: 1\n---\n', 'status', 2)).toBeNull(); });
 it('leaves properties that it cannot read or add to', () => { expect(withProperty('---\na\tb\n---\n', 'status', 2)).toBeNull(); expect(withProperty('---\n{a: 1}\n---\n', 'status', 2)).toBeNull(); });
 it('takes out only its own lines, wherever they are now', () => {
  expect(withoutProperty('---\nstatus:\n  - "a"\n# mine\nstatus 2: 5\n---\n', 'status')).toBe('---\n# mine\nstatus 2: 5\n---\n');
  expect(withoutProperty('---\nyear: 1\n---\n', 'status')).toBeNull();
  expect(withoutProperty('---\nyear: 1\ntoString: v\n---\n', 'toString')).toBe('---\nyear: 1\n---\n');
  for (const lines of ['status: done # ask Anna\n', 'status:\n  - "a" # ask\n', 'status: # ask\n  - "a"\n']) expect(withoutProperty(`---\n${lines}---\n`, 'status')).toBeNull();
  const own = withProperty('---\nyear: 1\n---\n', 'status', 'a # b')!; expect(withoutProperty(own, 'status')).toBe('---\nyear: 1\n---\n');
 });
});

import type {PropertyValue} from './types';
import {editNote, readNote} from './note-text';
import {keyOf} from './words';

/**
 * One property put into a note, or taken out by its own lines. The other characters stay
 * (`note-text.ts`), so taking a property out again gives the bytes there were.
 */
/** The name in the note that is the same one to Obsidian. */
export const nameIn = (front: Record<string, unknown>, key: string): string | undefined => Object.keys(front).find(name => keyOf(name) === keyOf(key));

/** The text with the property, or null when it cannot be put in without a change to something else. */
export function withProperty(text: string, key: string, value: PropertyValue): string | null {
 const note = readNote(text);
 return !note || note.front && nameIn(note.front, key) !== undefined ? null : editNote(text, [{key, value}]);
}
/** The text without the property, or null, also when a person wrote a remark on its lines. `fresh` is a note that had no properties before this one. */
export function withoutProperty(text: string, key: string, fresh = false): string | null {
 const note = readNote(text);
 if (!note?.front || !Object.hasOwn(note.front, key)) return null;
 const next = editNote(text, [{key, remove: true}]), after = next === null ? null : readNote(next);
 return next !== null && fresh && after && after.start === after.end ? next.slice(0, after.start).replace(/---[ \t]*\r?\n$/, '') + next.slice(after.end).replace(/^---[ \t]*\r?\n?/, '') : next;
}

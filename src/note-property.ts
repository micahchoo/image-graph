import type {PropertyChange, PropertyValue} from './types';
import {canonical} from './properties';
import {editNote, placeOf, readNote, withLines, type Place} from './note-text';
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

/** A property as a step of the history knows it. `lines` is how the note said it, so that the way back gives the same bytes. */
export interface Said {value: PropertyValue; lines?: Place; fresh?: true}
/** The text with the property as `to` has it, when it is as `from` has it now. Undefined is a note without it. Null when it cannot be done for certain. */
export function turned(text: string, key: string, from: Said | undefined, to: Said | undefined): string | null {
 if (!to) return withoutProperty(text, key, from?.fresh);
 const now = placeOf(text, key);
 if (!from && now) return null;
 // Lines that a person wrote on since then are not the ones of the step, and what was added to them stays.
 const was = from?.lines, as = to.lines, moved = was?.below !== as?.below;
 const fits = from ? now?.own === was?.own && !(moved && now?.below !== was?.below) : nameIn(readNote(text)?.front ?? {}, key) === undefined;
 const back = as && fits ? withLines(text, key, to.value, moved ? as : {...as, below: now?.below}) : null;
 return back ?? (from ? editNote(text, [{key, value: to.value}]) : withProperty(text, key, to.value));
}
/** The text with a change that a person asked for, `moved` when the note does not say what they saw, or null when it cannot be done for certain. */
export function turnedAs(text: string, {key, before, after}: PropertyChange): {text: string} | 'moved' | null {
 const note = readNote(text); if (!note) return null;
 const front = note.front ?? {}, name = nameIn(front, key);
 if (before === undefined ? name !== undefined : name !== key || canonical(front[key]) !== canonical(before)) return 'moved';
 if (before === undefined && after === undefined) return 'moved';
 const next = after === undefined ? withoutProperty(text, key) : before === undefined ? withProperty(text, key, after) : editNote(text, [{key, value: after}]);
 return next === null ? null : {text: next};
}

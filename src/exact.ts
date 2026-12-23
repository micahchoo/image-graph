import type {App, TFile} from 'obsidian';
import {DAMAGED_ROOT, ensureFolder} from './folders';

/** What a decoder puts where the bytes were not text. A person can also have typed it. */
export const REPLACED = '\uFFFD';

/**
 * Read a file, and say whether the text is all of it. Obsidian decodes a byte that is not UTF-8
 * to U+FFFD without a word, and the next save then writes that over the byte. The second read
 * is made only for a file that has the character, so a healthy vault never pays for it.
 */
export async function readExact(app: App, file: TFile): Promise<{text: string; exact: boolean}> {
 const text = await app.vault.read(file);
 return {text, exact: !text.includes(REPLACED) || await isText(app, file)};
}
/** The text as it is written back: with its byte order mark, which Obsidian leaves out when it reads a note. */
export async function readMarked(app: App, file: TFile): Promise<{text: string; exact: boolean}> {
 const bytes = await app.vault.readBinary(file), decode = (fatal: boolean) => new TextDecoder('utf-8', {fatal, ignoreBOM: true}).decode(bytes);
 try { return {text: decode(true), exact: true}; } catch { return {text: decode(false), exact: false}; }
}
export async function isText(app: App, file: TFile): Promise<boolean> {
 const bytes = await app.vault.readBinary(file);
 try { new TextDecoder('utf-8', {fatal: true}).decode(bytes); return true; } catch { return false; }
}

/**
 * Copy a file into the folder of damaged files and read the copy back. Bytes, not text, because
 * text that is not valid UTF-8 does not survive being read. `before` is the text at that moment,
 * so the caller can tell whether the file changed since.
 */
export async function keepCopy(app: App, file: TFile): Promise<{copy: string; before: string}> {
 const {vault} = app, before = await vault.read(file), bytes = await vault.readBinary(file);
 await ensureFolder(app, DAMAGED_ROOT);
 const stem = `${DAMAGED_ROOT}/${(file.path.split('/').pop() ?? file.path).replace(/\.json$/, '')} ${stamp(new Date())}`;
 const copy = freePath(app, stem, '.json'), saved = await vault.createBinary(copy, bytes);
 if (!sameBytes(bytes, await vault.readBinary(saved))) throw new Error(`The copy of ${file.path} could not be verified, so the file was not changed.`);
 return {copy, before};
}
export const changedMeanwhile = (path: string): Error => new Error(`${path} changed while it was being copied, so it was not repaired. Look again.`);

export function freePath(app: App, stem: string, extension: string): string {
 let path = `${stem}${extension}`;
 for (let n = 2; app.vault.getAbstractFileByPath(path); n++) path = `${stem} ${n}${extension}`;
 return path;
}
/** Local time, in characters every file system takes. */
export function stamp(date: Date): string {
 const two = (value: number) => String(value).padStart(2, '0');
 return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}
export function sameBytes(a: ArrayBuffer, b: ArrayBuffer): boolean {
 const left = new Uint8Array(a), right = new Uint8Array(b);
 return left.length === right.length && left.every((byte, at) => byte === right[at]);
}

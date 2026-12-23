export type File = {path: string; extension: string; stat: object; text: string; bytes?: Uint8Array<ArrayBuffer>};
/** A vault that keeps bytes as well as text, and refuses what Obsidian refuses. */
export class Vault {
 files = new Map<string, File>(); folders = new Set<string>(); writes: string[] = [];
 /** Paths on the disk that Obsidian has not listed yet, as when a sync has just written them. */
 unlisted: string[] = [];
 adapter = {list: async (folder: string) => ({files: [...this.files.keys(), ...this.unlisted].filter(path => path.slice(0, path.lastIndexOf('/')) === folder), folders: []}),
  exists: async (path: string) => this.files.has(path), read: async (path: string) => this.files.get(path)!.text, readBinary: async (path: string) => this.readBinary(this.files.get(path)!)};
 getFiles() {return [...this.files.values()];}
 getAbstractFileByPath(path: string) {return this.files.get(path) ?? (this.folders.has(path) ? {path} : null);}
 /** Obsidian gives the text without a byte order mark here, and with it in `process`. */
 async read(file: File) {return file.text.replace(/^\uFEFF/, '');}
 async cachedRead(file: File) {return file.text;}
 async readBinary(file: File) {return (file.bytes ?? new TextEncoder().encode(file.text)).buffer;}
 async createFolder(path: string) {if (this.folders.has(path)) throw new Error('exists'); this.folders.add(path);}
 async create(path: string, text: string) {if (this.files.has(path)) throw new Error('exists'); this.writes.push(path); return this.put(path, text);}
 async createBinary(path: string, bytes: ArrayBuffer) {const file = await this.create(path, new TextDecoder().decode(bytes)); file.bytes = new Uint8Array(bytes); return file;}
 async process(file: File, change: (text: string) => string) {const next = change(file.text); this.writes.push(file.path); file.text = next; file.bytes = undefined;}
 /** What a program outside Obsidian writes: any bytes, read as text the way Obsidian does. */
 putBytes(file: File, bytes: Uint8Array<ArrayBuffer>) {file.bytes = bytes; file.text = new TextDecoder().decode(bytes);}
 put(path: string, text = '') {const file: File = {path, extension: path.split('.').pop()!, stat: {}, text}; this.files.set(path, file); return file;}
 rename(from: string, to: string) {const file = this.files.get(from)!; this.files.delete(from); file.path = to; this.files.set(to, file);}
}
const frontmatter = (text: string): Record<string, unknown> => Object.fromEntries((text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '').split('\n').filter(Boolean).map(line => {const at = line.indexOf(':'); return [line.slice(0, at), JSON.parse(line.slice(at + 1))];}));
export const appOn = (vault: Vault) => ({vault, metadataCache: {getFileCache: (file: File) => ({frontmatter: frontmatter(file.text)})}, fileManager: {
 renameFile: async (file: File, to: string) => {vault.rename(file.path, to);},
 processFrontMatter: async (file: File, change: (value: Record<string, unknown>) => void) => {
  const value = frontmatter(file.text); change(value); vault.writes.push(file.path);
  file.text = `---\n${Object.entries(value).map(([key, item]) => `${key}: ${JSON.stringify(item)}`).join('\n')}\n---\n`;
 },
}}) as never;

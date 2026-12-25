import type {App} from 'obsidian';
import type {Shelf, ShelvedStep, Step, StepState} from './history';
import {isRecord} from './properties';
import {newId} from './types';

/** Bump only for a change this version could not read. A newer database is refused by the browser and left alone. */
const VERSION = 1;
const STEPS = 'steps', MARKS = 'marks';
const STATES: readonly StepState[] = ['writing', 'done', 'undoing', 'undone', 'redoing'];
/** A database that does not answer must not hold up a change to the graph. */
const PATIENCE_MS = 3000;
/** And one that is slow, no longer than this. */
const SOON_MS = 150;

/**
 * Steps in the device's own database, one per vault.
 *
 * Not in the vault and not in the plugin's folder, because both are synced: the other device
 * would then undo what was done here, and every move would send its history with it. Not in
 * localStorage, because that keeps a few megabytes for all vaults together and the browser can
 * write it seconds later, after a phone has closed the app. A row here is with the system before
 * the save it belongs to has ended.
 *
 * `steps` has one row for each step. `marks` has its state, a few bytes that change.
 */
export class DeviceShelf implements Shelf {
 private db: Promise<IDBDatabase> | undefined;
 private readonly name: string;
 constructor(app: App, private readonly factory: IDBFactory) {
  this.name = `image-graph-undo-${vaultId(app)}`;
 }

 async read(known: ReadonlySet<number>): Promise<ShelvedStep[]> {
  const db = await this.open(), marks = new Map<unknown, Record<string, unknown>>(), found: ShelvedStep[] = [], rows: unknown[] = [];
  const work = db.transaction([STEPS, MARKS], 'readonly'), steps = work.objectStore(STEPS), states = work.objectStore(MARKS).getAll(), keys = steps.getAllKeys();
  // Steps the caller has are not read again: a full history is 8 MB, and this runs at every undo.
  keys.onsuccess = () => { for (const id of keys.result) if (typeof id === 'number' && known.has(id)) rows.push({id}); else { const row = steps.get(id); row.onsuccess = () => rows.push(row.result); } };
  await settled(work);
  for (const mark of states.result as unknown[]) if (isRecord(mark)) marks.set(mark.id, mark);
  for (const row of rows) {
   if (!isRecord(row) || typeof row.id !== 'number') continue;
   const mark = marks.get(row.id), state = STATES.find(item => item === mark?.state) ?? 'writing', at = typeof row.at === 'number' ? row.at : row.id;
   found.push({id: row.id, label: typeof row.label === 'string' && row.label ? row.label : 'a change', at, state,
    moved: typeof mark?.moved === 'number' ? mark.moved : row.id, when: typeof mark?.when === 'number' ? mark.when : at, ...(typeof row.text === 'string' && row.text ? {text: row.text} : {})});
  }
  return found;
 }
 async add(step: Step): Promise<void> {
  await this.write(work => { work.objectStore(STEPS).add({id: step.id, label: step.label, at: step.at, text: step.text}); });
 }
 async cut(step: Step): Promise<void> {
  await this.write(work => { work.objectStore(STEPS).put({id: step.id, label: step.label, at: step.at, text: step.text}); });
 }
 async mark(step: Step): Promise<void> {
  const {id, state, moved, when} = step;
  await this.write(work => { work.objectStore(MARKS).put({id, state, moved, when}); });
 }
 async drop(ids: readonly number[]): Promise<void> {
  await this.write(work => { for (const id of ids) { work.objectStore(STEPS).delete(id); work.objectStore(MARKS).delete(id); } });
 }
 async soon(work: Promise<unknown>): Promise<void> { let timer = 0; await Promise.race([work, new Promise(done => { timer = window.setTimeout(done, SOON_MS); })]); window.clearTimeout(timer); }
 close(): void { void this.db?.then(db => db.close(), () => undefined); }

 private async write(change: (work: IDBTransaction) => void): Promise<void> {
  const work = (await this.open()).transaction([STEPS, MARKS], 'readwrite');
  change(work); await settled(work);
 }
 private open(): Promise<IDBDatabase> {
  return this.db ??= openDatabase(this.factory, this.name, [STEPS, MARKS]);
 }
}

/** One list in a database of its own, for the reasons above. A database apart, because an older version of the plugin opens the other one. */
export class DeviceList {
 private db: Promise<IDBDatabase> | undefined;
 private readonly name: string;
 constructor(app: App, what: string, private readonly factory: IDBFactory) { this.name = `image-graph-${what}-${vaultId(app)}`; }
 async read(): Promise<unknown> {
  const work = (await this.open()).transaction('list', 'readonly'), row = work.objectStore('list').get(1);
  await settled(work);
  return isRecord(row.result) ? row.result.items : null;
 }
 async write(items: unknown): Promise<void> { const work = (await this.open()).transaction('list', 'readwrite'); work.objectStore('list').put({id: 1, items}); await settled(work); }
 close(): void { void this.db?.then(db => db.close(), () => undefined); }
 /** One that did not answer is asked again the next time. */
 private open(): Promise<IDBDatabase> { return this.db ??= openDatabase(this.factory, this.name, ['list']).catch((error: unknown) => { this.db = undefined; throw error; }); }
}

/**
 * Obsidian's own id for this vault on this device. It is not in the public types, so a stored id
 * stands in for it. That one is second best: localStorage is written late, and an app closed in
 * its first seconds would come back with another id, and so without its history.
 */
function vaultId(app: App): string {
 const key = 'image-graph-undo';
 let id: unknown = (app as {appId?: unknown}).appId;
 if (typeof id !== 'string' || !id) id = app.loadLocalStorage(key);
 if (typeof id !== 'string' || !id) { id = newId('vault'); app.saveLocalStorage(key, id); }
 return id as string;
}

function openDatabase(factory: IDBFactory, name: string, stores: readonly string[]): Promise<IDBDatabase> {
 return new Promise((resolve, reject) => {
  const request = factory.open(name, VERSION), timer = window.setTimeout(() => reject(new Error('The database did not answer.')), PATIENCE_MS);
  request.onupgradeneeded = () => { for (const store of stores) request.result.createObjectStore(store, {keyPath: 'id'}); };
  request.onsuccess = () => { window.clearTimeout(timer); const db = request.result; db.onversionchange = () => db.close(); resolve(db); };
  request.onerror = () => { window.clearTimeout(timer); reject(request.error ?? new Error('The database cannot be opened.')); };
 });
}

function settled(work: IDBTransaction): Promise<void> {
 return new Promise((resolve, reject) => {
  work.oncomplete = () => resolve();
  work.onabort = work.onerror = () => reject(work.error ?? new Error('The database refused a write.'));
 });
}

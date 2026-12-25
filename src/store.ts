import type {App, CachedMetadata, TFile} from 'obsidian';
import type {EdgeRecord, GraphSnapshot, ImageRecord, NoteFront, PairsMade, PairWish, Properties, PropertyAdded, PropertyChange, PropertyChanged, PropertyPlan, PropertyValue, RegionRecord} from './types';
import {newId} from './types';
import {ANNOTATIONS_KEY, LINKS_KEY, RESERVED_KEYS, canonical, checkNewKey, isRecord, parseProperties, parsePropertyValue, relationOf} from './properties';
import {NOTES_ROOT, OLD_NOTES_ROOT, PLUGIN_ROOT, baseName, companionCandidates, companionStem, companionLinks, companionPath, defaultCompanionPath, looksLikeCopy, nameInLink, sameLinks} from './links';
import {History, become, describeWhen, entriesOf, entry, interrupted, ordered, noteId, partsOfNoteId, same, sides, type Direction, type Entry, type Look, type NoteProperty, type Shelf, type Step, type StepView} from './history';
import {annotationId, isForeignRegion, type ImageSource} from './annotations';
import {DAMAGED_ROOT, ensureFolder, isFile} from './folders';
import {DamagedFileError, ShardStore, validateRecord, type DamagedFile, type Kind, type Stored} from './shards';
import {Damage, describeFile, describeRenames, endsOf, linkKey, lostConnections, readLink, type DamageReport, type NoteLink, type RepairResult} from './damage';
import {freePath, readMarked, stamp, REPLACED} from './exact';
import {nameIn, turned, turnedAs, withProperty} from './note-property';
import {editNote, placeOf, readNote, type Edit} from './note-text';
import {Lines} from './board';
import {PendingRenames, renamed} from './renames';
import {gridSize} from './layout';
import {freeId, hasFirstName, isCatalogImage, nextCatalog, stableId} from './catalog';
import type {PixelSize} from './dimensions';

class UnreadableNote extends Error {}

export class GraphStore {
  private images = new Map<string, ImageRecord>();
  private regions = new Map<string, RegionRecord>();
  /** Regions another plugin owns. Shown beside our own, never written to a shard, never
   * journaled: they are replaced whole from their file, so a reload keeps them. */
  private foreign = new Map<string, RegionRecord>();
  /** Where Image Annotation says a picture came from, by image id. Read with the regions. */
  private foreignSources = new Map<string, ImageSource>();
  private edges = new Map<string, EdgeRecord>();
  private snapshot?: GraphSnapshot;
  private loaded = false;
  private persistedImages = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly history: History;

  /** What the last load could not read. Every write asks it first. */
  private damage = new Damage();
  /** Images whose record is unread and whose id is known all the same, from their note. */
  private recovered = new Set<string>();
  private readonly renames: PendingRenames;
  /** A connections file was repaired, and the notes still name what it lost. */
  private edgesRepaired = false;
  /** Where an image's note was before it moved in this session, for links nobody has updated. */
  private readonly oldNotes = new Map<string, string>();

  private readonly shards: ShardStore;
  /** Without a shelf, undo lasts as long as this object. `trouble` hears once when steps cannot be read or kept. */
  constructor(private readonly app: App, private readonly changed: () => void, shelf?: Shelf, trouble: (message: string) => void = () => {}, now: () => number = Date.now) {
    this.shards = new ShardStore(app); this.renames = new PendingRenames(app); this.history = new History(shelf, now); this.history.trouble = trouble; this.now = now;
  }
  private readonly now: () => number;
  /** What the notes of unfinished steps say, read from their files. Obsidian's cache can be behind, or not be there yet. */
  private noteSides = new Map<string, NoteProperty | undefined>();
  /** Notes among those that are there, and whose properties cannot be read now. */
  private readonly unsureNotes = new Set<string>();
  /** Steps on notes that were refused at the write. */
  private readonly refusedNotes = new Set<number>();

  /**
   * Read the vault again. A file that cannot be read costs its own records and no others: it is
   * named in `damageState`, what was read from it before stays on screen, and nothing here or
   * later writes to it. Only `repairFiles` does, when the owner asks.
   */
  async load(): Promise<void> { await this.enqueue(() => this.readData()); }
  private async readData(): Promise<void> {
    await this.renames.load();
    const stored = await this.shards.readAll(this.renames.files), damage = new Damage(stored.damaged);
    const images = new Map(stored.images.map(record => [record.id, this.renames.apply(record)]));
    const regions = new Map(stored.regions.map(record => [record.id, record]));
    const edges = new Map(stored.edges.map(record => [record.id, record]));
    const known = [...this.images.values()].filter(image => !this.persistedImages.has(image.id));
    if (damage.any) {
      keepHeld(damage, 'images', this.images, images, id => this.persistedImages.has(id));
      keepHeld(damage, 'regions', this.regions, regions);
      keepHeld(damage, 'edges', this.edges, edges);
    }
    this.damage = damage;
    this.persistedImages = new Set(images.keys());
    this.recovered = damage.hides('images') ? await this.recoverImages(images) : new Set();
    if (damage.any) {
      const beside = (held: ReadonlyMap<string, Stored>, read: readonly Stored[]) => { const given = new Set(read.map(record => record.id)); return [...held.keys()].filter(id => !given.has(id)); };
      this.damage = damage.holding({images: beside(images, stored.images), regions: beside(regions, stored.regions), edges: beside(edges, stored.edges)});
    }
    this.images = images; this.regions = regions; this.edges = edges; this.snapshot = undefined;
    this.loaded = true;
    this.followed.clear(); this.guessed.clear(); await this.followNotes(); await this.findMovedNotes();
    // While a rename waits for its turn, the vault is not read. An image without a record is then known only from before, and read later it would be a new one under its new name. Asked at the end, because the rename can be told at any moment until here.
    if (this.told) { const filed = new Set([...this.images.values()].map(image => image.path)); for (const image of known) if (!this.images.has(image.id) && !filed.has(image.path)) this.images.set(image.id, image); }
    await this.refreshCatalogInternal(false);
  }

  /**
   * Find the ids of images whose record is unread, and add them to `images`.
   *
   * An id is a function of the path the picture had when it was first catalogued, so a picture
   * renamed since then would be catalogued again under a new one, and its regions and connections
   * would belong to nothing. Its note carries the id and links the picture; a record damaged in
   * another field still carries both itself.
   */
  private async recoverImages(images: Map<string, ImageRecord>): Promise<Set<string>> {
    const found = new Set<string>(), taken = new Set([...images.values()].map(image => image.path));
    const claim = (id: unknown, path: unknown, metadataPath: unknown) => {
      if (typeof id !== 'string' || typeof path !== 'string' || !path || images.has(id) || taken.has(path) || !this.damage.mayHold('images', id)) return;
      images.set(id, {id, path, x: 0, y: 0, ...gridSize(undefined), ...(typeof metadataPath === 'string' ? {metadataPath} : {})});
      taken.add(path); found.add(id);
    };
    for (const file of this.app.vault.getFiles()) {
      if (file.extension !== 'md') continue;
      let note: Record<string, unknown> | undefined = this.app.metadataCache.getFileCache(file)?.frontmatter;
      // The cache can still be filling when the plugin loads. The notes this plugin files are worth a read.
      if (!note && (file.path.startsWith(`${NOTES_ROOT}/`) || file.path.startsWith(`${OLD_NOTES_ROOT}/`))) {
        try { note = await this.readFrontmatter(file); } catch { continue; }
      }
      if (note) claim(note.image_graph_id, this.linkedPath(note.image, file.path), file.path);
    }
    for (const file of this.damage.files) if (file.kind === 'images') for (const {raw} of file.unread) {
      if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.path !== 'string') continue;
      const metadataPath = typeof raw.metadataPath === 'string' ? raw.metadataPath : undefined;
      const now = this.renames.apply({id: raw.id, path: raw.path, metadataPath});
      claim(now.id, now.path, now.metadataPath);
    }
    return found;
  }
  /** The picture a note's `image` link names. Obsidian may have shortened the link on a rename. */
  private linkedPath(link: unknown, from: string): string | undefined {
    const target = typeof link === 'string' ? link.match(/^\[\[([^\]|#]+)/)?.[1] : undefined;
    if (!target || this.app.vault.getAbstractFileByPath(target)) return target;
    return this.app.metadataCache.getFirstLinkpathDest?.(target, from)?.path ?? target;
  }

  /**
   * Find the picture of a record whose own path has gone. A backup older than a rename brings the
   * old path back, and the picture would then show as a stranger with none of its regions. The
   * note carries the id and links the picture. It is believed only when it is the one note with
   * that id and the picture has no record of its own.
   *
   * Nothing is written for it. When a rename arrives by sync, the record can come before the
   * note and the picture, and the record is then the newer of the two.
   */
  private async followNotes(): Promise<void> {
    // Obsidian has said by which name a picture goes, and that waits for its turn. The notes have the last name already, and a name between would be carried on from there to another picture.
    if (this.told) return;
    const {vault, metadataCache} = this.app, exists = (path: string) => vault.getAbstractFileByPath(path) !== null;
    // The picture that a record names has come. When the note names it too, the note was the older of the two.
    for (const [id, filed] of [...this.guessed]) {
      const image = this.images.get(id); if (!image) { this.guessed.delete(id); continue; }
      if (!exists(filed)) continue;
      const note = image.metadataPath ? vault.getAbstractFileByPath(image.metadataPath) : null, front = note && isFile(note) ? metadataCache.getFileCache(note)?.frontmatter ?? await this.readFrontmatter(note).catch(() => undefined) : undefined;
      if (!this.told && note && isFile(note) && this.linkedPath(front?.image, note.path) === filed) { this.images.set(id, {...image, path: filed}); this.guessed.delete(id); this.snapshot = undefined; }
    }
    const lost = new Map([...this.images.values()].filter(image => this.persistedImages.has(image.id) && !exists(image.path)).map(image => [image.id, image]));
    if (!lost.size) return;
    const notes = new Map<string, Array<{note: TFile; path: string | undefined}>>();
    const own = new Set([...lost.values()].map(image => image.metadataPath));
    for (const note of vault.getFiles()) {
      if (note.extension !== 'md') continue;
      let front: Record<string, unknown> | undefined = metadataCache.getFileCache(note)?.frontmatter;
      if (!front && own.has(note.path)) { try { front = await this.readFrontmatter(note); } catch { continue; } }
      const id = front?.image_graph_id;
      if (typeof id === 'string' && lost.has(id)) notes.set(id, [...notes.get(id) ?? [], {note, path: this.linkedPath(front?.image, note.path)}]);
    }
    // One can have come while the notes were read.
    if (this.told) return;
    const owned = new Set([...this.images.values()].filter(image => this.persistedImages.has(image.id)).map(image => image.path));
    const claims = [...notes].flatMap(([id, found]) => found.length === 1 && found[0].path && isCatalogImage(found[0].path) && exists(found[0].path) && !owned.has(found[0].path) ? [{id, path: found[0].path, metadataPath: found[0].note.path}] : []);
    for (const {id, path, metadataPath} of claims) {
      if (claims.some(other => other.id !== id && other.path === path)) continue;
      const image = lost.get(id)!; this.guessed.set(id, this.guessed.get(id) ?? image.path);
      // Only a copy of its note is there. It says where the picture is, and it is not the note.
      if (image.metadataPath && looksLikeCopy(image.metadataPath, metadataPath)) { this.images.set(id, {...image, path}); this.snapshot = undefined; continue; }
      if (image.metadataPath && image.metadataPath !== metadataPath) { this.noteMoved(image); this.followed.set(id, this.followed.get(id) ?? image.metadataPath); }
      this.images.set(id, {...image, path, metadataPath});
      this.snapshot = undefined;
    }
  }

  /** Renames that Obsidian told and that are not done yet. */
  private told = 0;
  /** The vault was not read because of them. */
  private owed = false;
  /** Images whose picture was found by their note, with the path that their record has. A sync can have brought the record first, so nobody but a person's change writes the other path. */
  private readonly guessed = new Map<string, string>();
  /** Images whose note was found under another name, with the name that their record keeps until `keepMoved`. */
  private readonly followed = new Map<string, string>();
  /** Images that the change which runs now writes about. The place of their notes is certain from then on. */
  private readonly changing = new Set<string>();
  /** Where the record says the note of an image is. */
  notePlace(id: string): string | undefined { return this.images.get(id)?.metadataPath; }
  /** A sync, or a file manager, renames a note by a new file and the end of the old one. Obsidian then does not tell that it is one note. */
  async followMovedNotes(): Promise<void> {
    if (this.guessed.size) await this.mutate(async () => { await this.followNotes(); await this.refreshCatalogInternal(false); });
    if (this.followed.size || this.copies.size || this.withoutNote().size) await this.mutate(async () => { if (await this.findMovedNotes()) this.changed(); });
  }
  private withoutNote(): Map<string, ImageRecord> { return new Map([...this.images.values()].filter(image => image.metadataPath && this.lostNote(image)).map(image => [image.id, image])); }
  /** Whether the place in the record has no note, or one that does not say it is of this image. In doubt it is. */
  private lostNote(image: ImageRecord): boolean {
    const file = this.app.vault.getAbstractFileByPath(image.metadataPath!); if (!file) return true;
    const cache = isFile(file) ? this.app.metadataCache.getFileCache(file) : null;
    return !!cache && !unreadable(cache) && cache.frontmatter?.image_graph_id !== image.id;
  }
  /**
   * Find the note of an image whose note is not where the record says. A note is believed only when
   * it is the one with that id and links to that image. Its words would else be out of sight, and
   * the next change would make a second note beside it.
   *
   * Nothing is written for it, because the first note can still be on its way. The next change of
   * the image writes the new place, in `keepMoved`. Until then the first note has its image again as
   * soon as it is there. And a note with the name of a sync's second version is never followed: the
   * first one is then most likely away for a moment, and only a person can say that it is not.
   */
  private async findMovedNotes(): Promise<boolean> {
    const back = await this.firstNotesBack(), held = this.copies.size; this.copies.clear();
    const without = this.withoutNote(); if (!without.size) return back || held > 0;
    const taken = new Set([...this.images.values()].flatMap(image => without.has(image.id) ? [] : image.metadataPath ?? [])), found = new Map<string, TFile[]>();
    for (const file of this.app.vault.getFiles()) {
      if (file.extension !== 'md' || taken.has(file.path)) continue;
      let front: Record<string, unknown> | undefined = this.app.metadataCache.getFileCache(file)?.frontmatter;
      // A note that has just arrived is on the disk before Obsidian has read it.
      if (!front && file.path.startsWith(`${NOTES_ROOT}/`)) { try { front = await this.readFrontmatter(file); } catch (error) { if (!(error instanceof UnreadableNote)) continue; front = saidIn((await readMarked(this.app, file)).text); } }
      const id = front?.image_graph_id, image = typeof id === 'string' ? without.get(id) : undefined;
      if (image && [image.metadataPath!, this.followed.get(image.id) ?? image.metadataPath!].some(place => looksLikeCopy(place, file.path))) this.copies.set(image.id, file.path);
      else if (image && this.linkedPath(front?.image, file.path) === image.path) found.set(image.id, [...found.get(image.id) ?? [], file]);
    }
    // Of a note and the copies that a sync made of it, the names say which is the note.
    for (const [id, files] of found) if (files.length > 1) found.set(id, files.filter(file => !files.some(other => other !== file && looksLikeCopy(other.path, file.path))));
    // One note under another name is the first one, whatever copies a sync has left beside it.
    for (const [id, files] of found) if (files.length === 1) this.copies.delete(id);
    let any = back || held !== this.copies.size;
    for (const [id, files] of found) {
      if (files.length !== 1 || files[0].path === without.get(id)!.metadataPath) continue;
      const image = without.get(id)!; this.noteMoved(image); this.images.set(id, {...image, metadataPath: files[0].path});
      this.followed.set(id, this.followed.get(id) ?? image.metadataPath!); this.snapshot = undefined; any = true;
    }
    return any;
  }
  /** Notes that look like a sync's second version of the note of an image, while that one is away. */
  private readonly copies = new Map<string, string>();
  /** The first note of an image, which was away while another was followed, is there again. */
  private async firstNotesBack(): Promise<boolean> {
    let any = false;
    for (const [id, first] of [...this.followed]) {
      const image = this.images.get(id), file = this.app.vault.getAbstractFileByPath(first); if (!image || !file || !isFile(file) || image.metadataPath === first) continue;
      const front = this.app.metadataCache.getFileCache(file)?.frontmatter ?? await this.readFrontmatter(file).catch(() => undefined);
      if (front?.image_graph_id !== id) continue;
      this.noteMoved(image); this.images.set(id, {...image, metadataPath: first}); this.followed.delete(id); this.snapshot = undefined; any = true;
    }
    return any;
  }
  private awayText(image: ImageRecord): string | undefined {
    const copy = this.copies.get(image.id); if (!copy || !this.lostNote(image)) return undefined;
    return `The note of “${baseName(image.path)}” is not there now, and “${baseName(copy)}” looks like a copy that a sync made of it. Nothing is written until the note is back. To use the copy, give it the name “${baseName(image.metadataPath!)}”.`;
  }
  /** Before a change that writes in the notes of these images: find those notes, and refuse when only a copy of one is there. */
  private async certainNotes(ids: Iterable<string>): Promise<void> {
    const images = [...new Set(ids)].flatMap(id => this.images.get(id) ?? []);
    if (images.some(image => this.followed.has(image.id) || image.metadataPath && this.lostNote(image))) await this.findMovedNotes();
    for (const {id} of images) { const why = this.awayText(this.images.get(id)!); if (why) throw new StepRefused(why); }
  }
  /**
   * Images with a second note at a place where the first one was: it came back after a change had
   * filed another. The graph uses one, and what is in the other is out of sight.
   */
  secondNotes(): Array<{name: string; uses: string; other: string}> {
    const places = new Map<string, Set<string>>(), found: Array<{name: string; uses: string; other: string}> = [];
    for (const [stem, id] of this.oldNotes) places.set(id, (places.get(id) ?? new Set()).add(`${stem}.md`));
    for (const image of this.images.values()) {
      const uses = image.metadataPath; if (!uses || this.lostNote(image)) continue;
      for (const other of new Set([defaultCompanionPath(image.path), ...places.get(image.id) ?? []])) {
        if (other === uses || looksLikeCopy(uses, other)) continue;
        const file = this.app.vault.getAbstractFileByPath(other);
        if (file && isFile(file) && this.app.metadataCache.getFileCache(file)?.frontmatter?.image_graph_id === image.id) found.push({name: baseName(image.path), uses, other});
      }
    }
    return found;
  }
  /** The id that a picture at this path has, or will get. */
  idAt(path: string): string { return [...this.images.values()].find(image => image.path === path)?.id ?? freeId(path, this.images); }
  /** The record as it goes to the disk. If it said the new place before `keepMoved`, a later start would not know the links to the old one, and would add them again. */
  private asFiled(image: ImageRecord): ImageRecord { const place = this.followed.get(image.id); return place === undefined ? image : {...image, metadataPath: place}; }
  /**
   * At the end of a change: lead the notes of the connected images to each note that was followed and
   * is part of the change, and then write its new place. In this order the app can stop anywhere: the
   * record names the old place to the end, so a start finds the note again and knows both names in the links.
   */
  private async keepMoved(): Promise<void> {
    if (this.changing.size && this.followed.size) await this.firstNotesBack();
    for (;;) {
      const moved = new Set([...this.changing].filter(id => this.followed.has(id))); this.changing.clear();
      for (const id of moved) try { await this.shards.check('images', [id]); } catch (error) { if (!(error instanceof DamagedFileError)) throw error; moved.delete(id); }
      if (!moved.size) return;
      await this.syncLinksInternal([...this.edges.values()].flatMap(edge => { const ends = endsOf(edge); return ends.some(id => moved.has(id)) ? ends : []; }));
      const places = new Map([...moved].map(id => [id, this.followed.get(id)!])); for (const id of moved) this.followed.delete(id);
      try { await this.writeMany('images', [...moved].flatMap(id => this.images.get(id) ?? [])); } catch (error) { for (const [id, place] of places) this.followed.set(id, place); throw error; }
    }
  }
  /** The images that the records of a step are about. */
  private changes(entries: readonly Entry[]): void {
    for (const {kind, id, before, after} of entries) for (const side of [before, after]) {
      if (kind === 'notes') this.changing.add(partsOfNoteId(id).imageId);
      else if (side && kind === 'regions') this.changing.add((side as RegionRecord).imageId);
      else if (side && kind === 'edges') for (const end of endsOf(side as EdgeRecord)) this.changing.add(end);
    }
  }

  // ---- damage -----------------------------------------------------------------------------

  /** Cheap: how many files are damaged, and a signature that changes when the damage does. */
  damageState(): {files: string[]; signature: string} { return {files: [...this.damage.files.map(file => file.path), ...this.renames.damaged], signature: [this.damage.signature, ...this.renames.damaged].filter(Boolean).join('|')}; }

  /** What is damaged, what that hides, and what is known of it. Reads the image notes. */
  async damageReport(): Promise<DamageReport> { return this.enqueue(async () => {
    const files = this.damage.files.map(file => describeFile(file, file.read + this.heldBeside(file).length, new Set([...this.shownFrom(file)].map(record => record.id)).size + (file.problem === 'records' ? file.read : 0), this.namesIn(file)));
    files.push(...this.renames.damaged.map(describeRenames));
    const {images, regions, edges} = this, hidden: string[] = [];
    const say = (n: number, one: string, many: string) => { if (n) hidden.push(`${n.toLocaleString()} ${n === 1 ? one : many}`); };
    if (this.damage.hides('images')) {
      say([...regions.values()].filter(region => !images.has(region.imageId)).length, 'region is intact, but its image is not known.', 'regions are intact, but their images are not known.');
      say([...edges.values()].filter(edge => endsOf(edge).some(id => !images.has(id))).length, 'connection is intact, but one of its images is not known.', 'connections are intact, but one of their images is not known.');
    }
    if (this.damage.hides('regions')) say([...edges.values()].filter(edge => [edge.source, edge.target].some(end => end.regionId && annotationId(end.regionId) === null && !this.regionOf(end.regionId))).length, 'connection ends at a region that cannot be read. It is drawn to the middle of the image.', 'connections end at regions that cannot be read. They are drawn to the middle of the image.');
    return {files, hidden, lostConnections: this.damage.hides('edges') || this.edgesRepaired ? await this.findLostConnections() : []};
  }); }

  /** Write damaged files again from what the graph can show, each after an exact copy of it is safe. One that fails stops no other. */
  async repairFiles(paths: readonly string[]): Promise<RepairResult> { return this.mutate(async () => {
    const result: RepairResult = {done: [], failed: []};
    for (const path of paths) {
      const file = this.damage.files.find(item => item.path === path);
      try {
        if (!file && !this.renames.damaged.includes(path)) throw new Error(`${path} can be read again. There is nothing to repair.`);
        const done = await (file ? this.shards.repair(file, this.shownFrom(file)) : this.renames.repair(path));
        if (file?.kind === 'edges') this.edgesRepaired = true;
        result.done.push({path, ...done});
      } catch (error) { result.failed.push({path, why: error instanceof Error ? error.message : String(error)}); }
    }
    return result;
  }); }

  /**
   * After a repair the owner asked for, take the links of connections that no longer exist out of
   * the image notes, and name them in a note first. It is the only time a link that no record
   * explains is removed. At any other time its record can still be on its way.
   */
  async dropLostLinks(): Promise<string | undefined> { return this.mutate(async () => {
    if (!this.edgesRepaired || this.damage.hides('edges') || this.damage.hides('images')) return undefined;
    this.edgesRepaired = false;
    const lost = await this.findLostConnections();
    if (!lost.length) return undefined;
    await this.ensureFolder(DAMAGED_ROOT);
    const path = freePath(this.app, `${DAMAGED_ROOT}/lost connections ${stamp(new Date())}`, '.md');
    await this.app.vault.create(path, `Image Graph could not read these connections when you repaired its data files. The image notes still named them on that day.\nTo have one back, draw it again in the graph. Two connections with the same images, direction and relation are one line here.\n\n${lost.map(line => `- ${line}`).join('\n')}\n`);
    await this.syncLinksInternal(this.images.keys(), [], 'exact');
    return path;
  }); }

  /** Save the image records whose renames waited for a damaged file, now that it can be read. */
  async finishRenames(): Promise<void> { await this.mutate(async () => {
    const ready = this.renames.ready(this.persistedImages, this.damage.files);
    await this.writeMany('images', ready.flatMap(id => this.images.get(id) ?? []));
    await this.renames.settle(ready, this.damage.files);
  }); }

  /** An id whose record can be saved. One data file in sixty-four must not refuse a new region at random. */
  freshId(kind: 'regions' | 'edges'): string {
    const make = () => newId(kind === 'regions' ? 'region' : 'edge');
    let id = make();
    for (let n = 0; n < 1000 && this.damage.file(kind, id); n++) id = make();
    return id;
  }
  isBlocked(kind: Kind, id: string): boolean { return this.damage.file(kind, id) !== undefined; }

  /**
   * Refuse a change before any of it is made, if any record it needs cannot be saved. `notes`
   * names images that will need a companion note, and so perhaps a record of their own.
   */
  async assertSavable(change: {images?: Iterable<string>; regions?: Iterable<string>; edges?: Iterable<string>; notes?: Iterable<string>}): Promise<void> {
    const images = [...change.images ?? [], ...[...change.notes ?? []].filter(id => this.needsRecord(id))];
    for (const id of images) this.refuseImage(id);
    for (const [kind, ids] of [['images', images], ['regions', [...change.regions ?? []]], ['edges', [...change.edges ?? []]]] as const) {
      if (!ids.length) continue;
      for (const id of ids) { const file = this.damage.file(kind, id); if (file) throw new DamagedFileError(file); }
      try { await this.shards.check(kind, ids); }
      catch (error) { if (error instanceof DamagedFileError) this.damage = this.damage.with(error.file); throw error; }
    }
  }
  /** Whether giving this image a note means writing its record too. */
  private needsRecord(id: string): boolean { const image = this.images.get(id); return !image?.metadataPath || !(this.persistedImages.has(id) || this.recovered.has(id)); }
  private refuseImage(id: string): void {
    const own = this.damage.file('images', id);
    if (own) throw new DamagedFileError(own);
    const file = this.damage.hides('images');
    if (!file || this.persistedImages.has(id)) return;
    // Not on record. It is new, unless its record is one of the unread ones and it was renamed
    // since. Regions and connections that name an unknown image are the sign that it can be.
    const unknown = !!this.damage.hides('regions') || !!this.damage.hides('edges')
      || [...this.regions.values()].some(region => !this.images.has(region.imageId)) || [...this.edges.values()].some(edge => endsOf(edge).some(end => !this.images.has(end)));
    if (unknown) throw new DamagedFileError(file, `${file.path} is damaged and may already have a record for this image.`);
  }
  /** Refuse a removal that could strand, or be decided by, a record nobody could read. */
  private refuseWhileHidden(kinds: readonly Kind[], why: string): void { for (const kind of kinds) { const file = this.damage.hides(kind); if (file) throw new DamagedFileError(file, `${file.path} is damaged, and ${why}`); } }

  /** Records on screen that belong to a damaged file, wherever they were read. */
  private shownFrom(file: DamagedFile): Stored[] {
    return [...this.map(file.kind).values()].filter(record => this.damage.file(file.kind, record.id) === file && (file.kind !== 'images' || this.persistedImages.has(record.id) || this.recovered.has(record.id)));
  }
  /** Of those, the ones the file itself no longer gives. */
  private heldBeside(file: DamagedFile): Stored[] {
    const shown = this.shownFrom(file).filter(record => !this.recovered.has(record.id));
    return file.problem === 'records' ? shown : shown.slice(0, Math.max(0, shown.length - file.read));
  }
  /** Names for the records of a damaged file: what is held from before, and what cannot be read. */
  private namesIn(file: DamagedFile): string[] {
    const nameOf = (record: Stored) => 'path' in record ? baseName(record.path) : 'label' in record ? record.label : this.nameOf(record);
    const shown = [...this.shownFrom(file)];
    if (file.problem === 'bytes') return shown.filter(record => JSON.stringify(record).includes('\uFFFD')).map(nameOf);
    return [...new Set([...(file.problem === 'records' ? shown.map(nameOf) : []), ...file.unread.flatMap(({raw}) => {
      const text = isRecord(raw) ? file.kind === 'images' ? raw.path : raw.label : undefined;
      return typeof text === 'string' && text ? [file.kind === 'images' ? baseName(text) : text] : [];
    })])];
  }
  private async findLostConnections(): Promise<string[]> {
    const byImage = this.edgesByImage(), readerOf = this.noteReader(), notes = [];
    for (const image of this.images.values()) {
      const file = image.metadataPath ? this.app.vault.getAbstractFileByPath(image.metadataPath) : null;
      if (!file || !isFile(file)) continue;
      let links: unknown;
      try { links = (await this.readFrontmatter(file))?.[LINKS_KEY]; } catch { continue; }
      if (!Array.isArray(links)) continue;
      const read = (list: readonly unknown[], known?: ReadonlySet<string>): NoteLink[] => list.flatMap(link => (typeof link === 'string' ? readerOf(link, file.path, known) : undefined) ?? []);
      const explained = new Set(read(companionLinks(image.id, byImage.get(image.id) ?? [], this.images)).map(linkKey));
      notes.push({id: image.id, name: baseName(image.path), links: read(links, explained), explained});
    }
    return lostConnections(notes);
  }
  /**
   * The reader of links in notes. A link can be short, or name where a note was before. Two notes can
   * have had one name, and an old link then leads to the wrong one: with `known`, the keys of the
   * connections that are or were there, it is read as the one of them that it says.
   */
  private noteReader(): (link: string, from: string, known?: ReadonlySet<unknown>) => NoteLink | undefined {
    const byNote = new Map([...this.images.values()].map(image => [companionPath(image).replace(/\.md$/, ''), image.id]));
    return (link, from, known) => {
      let owners: string[] = [];
      const read = readLink(link, target => {
        const file = byNote.has(target) ? null : this.app.metadataCache.getFirstLinkpathDest?.(target, from);
        owners = [byNote.get(target) ?? (file ? byNote.get(file.path.replace(/\.md$/, '')) : undefined), this.oldNotes.get(target)].flatMap(id => id ?? []); return owners[0];
      });
      if (!read || !known || owners.length < 2) return read;
      const named = (id: string) => { const image = this.images.get(id); return !!image && link.endsWith(nameInLink(image)); };
      const score = (id: string) => (known.has(linkKey({...read, to: id})) ? 2 : 0) + (named(id) ? 1 : 0);
      return {...read, to: owners.reduce((best, id) => score(id) > score(best) ? id : best)};
    };
  }

  // ---- the catalog ------------------------------------------------------------------------

  async refreshCatalog(): Promise<void> { await this.mutate(async () => { await this.followNotes(); await this.refreshCatalogInternal(true); }); }

  /**
   * The whole-vault grid is derived, not stored: every thumbnail is one height, each is as
   * wide as its own picture, and the rows wrap in path order. A width is only as true as the
   * pixel size read so far, so this runs again whenever `applyPixelSizes` learns more.
   *
   * An image the owner placed carries `pinned` and keeps its position. It gives up its place
   * in the rows to do so, which is the whole meaning of having placed it.
   */
  private async refreshCatalogInternal(persist: boolean): Promise<void> {
    // Read now, a picture that has got the name of another would pass for it. The last rename that waits reads the vault.
    if (this.told) { this.owed = true; return; }
    const paths = this.app.vault.getFiles().map(file => file.path).filter(isCatalogImage).sort((a, b) => a.localeCompare(b));
    const catalogued = nextCatalog(paths, [...this.images.values()]);
    const changed = catalogued.filter(image => JSON.stringify(this.images.get(image.id)) !== JSON.stringify(image));
    this.images = new Map(catalogued.map(image => [image.id, image]));
    if (persist) await this.writeGrid(changed.filter(image => this.persistedImages.has(image.id) && !this.damage.file('images', image.id)));
    if (changed.length) { this.snapshot = undefined; this.changed(); }
  }

  /**
   * A new picture under the first name of a renamed one has an id of its own. 0.8.0 and older give an
   * id from the path alone, and one start of them would give it the words and lines of the renamed one.
   * With a record it keeps its own id there too. This is for a start and an end of the plugin, when
   * another version can be next. In between, a sync can be half done, and what looks new can be on its way out.
   */
  async fileNamesakes(): Promise<void> { await this.mutate(async () => {
    if (this.damage.hides('images')) return;
    // While a sync runs, the record of a rename can be here before the picture has its new name. The picture under the old name is then no new one.
    const renamedAway = (path: string) => { const first = this.images.get(stableId(path)); /* A rename writes a record. Without one it is another picture whose path has the same hash. */ return !!first && this.persistedImages.has(first.id) && !first.missing && first.path !== path && !this.guessed.has(first.id); };
    await this.writeMany('images', [...this.images.values()].filter(image => !image.missing && !this.persistedImages.has(image.id) && image.id !== stableId(image.path) && renamedAway(image.path)));
  }, false); }

  /**
   * Some paths have one hash, as two names that differ only in an emoji, and which of them has the first
   * id depends on the others that are there. A refusal keeps nothing but the id, so a picture that came later could
   * take it. A record holds the id at its picture. Only a path with such a character can have a double.
   *
   * It is for images that a person decided about on this device. Written at a start for all, it was a
   * newer file than the one of another device that a sync had not brought yet, and replaced it.
   */
  async fileKeptById(ids: ReadonlySet<string>): Promise<void> {
    const open = () => [...ids].flatMap(id => { const image = this.images.get(id); return image && !image.missing && !this.persistedImages.has(id) && /[\ud800-\udbff]/.test(image.path) ? [image] : []; });
    if (open().length) await this.mutate(async () => { if (!this.damage.hides('images')) await this.writeMany('images', open()); }, false);
  }

  /**
   * Nobody asked for this write, so it never takes back a place that a person gave a moment ago:
   * another device, or this plugin before it was switched off and on. The file has the last word.
   */
  private async writeGrid(images: readonly ImageRecord[]): Promise<void> {
    const filed = new Map<string, Stored | undefined>(), known = (id: string) => this.guessed.get(id) ?? this.images.get(id)?.path;
    const grid = (image: ImageRecord) => (now: Stored | undefined): Stored | undefined => {
      if (!now) return this.asFiled(image);
      // Another device renamed the picture, and this one has not read that yet. The whole record is newer.
      const there = now as ImageRecord; if (there.path !== known(image.id)) return now;
      const next = image.pinned || there.pinned ? become(entry('images', image.id, now, now).after, image) as ImageRecord : image;
      return {...this.asFiled(next), path: there.path, ...(there.metadataPath ? {metadataPath: there.metadataPath} : {})};
    };
    await this.shards.revise('images', new Map(images.map(image => [image.id, grid(image)])), filed);
    for (const [id, record] of filed) if (record) { const held = this.images.get(id)!, now = record as ImageRecord; this.images.set(id, {...now, ...(this.guessed.has(id) ? {path: held.path} : {}), ...(this.followed.has(id) ? {metadataPath: held.metadataPath} : {})}); }
  }

  /**
   * Give images back to the derived grid.
   *
   * `pinned` is set by a drag and is otherwise invisible and permanent: an image moved once
   * leaves the rows for good, and nothing could put it back. A flag a person cannot see and
   * cannot clear is a trap, so clearing it is an action like any other — named, undoable, and
   * reachable from the menu.
   */
  async unpinImages(ids?: Iterable<string>): Promise<number> { return this.mutate(async () => {
    const wanted = ids ? new Set(ids) : null;
    const records = [...this.images.values()]
      .filter(image => image.pinned && (!wanted || wanted.has(image.id)))
      .map(image => { const released: ImageRecord = {...image}; delete released.pinned; return released; });
    if (!records.length) return 0;
    await this.assertSavable({images: records.map(record => record.id)});
    await this.record('return images to the grid', records.map(record => entry('images', record.id, this.images.get(record.id), record)), async () => {
      await this.writeMany('images', records);
      for (const record of records) this.putMemory('images', record);
    });
    await this.refreshCatalogInternal(true);
    return records.length;
  }); }

  /**
   * Take the pixel sizes `SizeIndex` has read and give each image its own width. Nothing is
   * written for an image that was never persisted: the grid is derived, so it is enough that
   * the sizes themselves are remembered.
   */
  applyPixelSizes(sizes: ReadonlyMap<string, PixelSize>): Promise<void> {
    // Sizes are read faster than the grid is laid out. What waits is laid out once, and a person's change behind it waits for that one time.
    const waits = this.sizesWaiting;
    if (waits) { for (const [path, size] of sizes) waits.sizes.set(path, size); return waits.done; }
    const read = new Map(sizes), done = this.mutate(async () => { this.sizesWaiting = null; await this.applySizes(read); }, false);
    this.sizesWaiting = {sizes: read, done}; return done;
  }
  private sizesWaiting: {sizes: Map<string, PixelSize>; done: Promise<void>} | null = null;
  private async applySizes(sizes: ReadonlyMap<string, PixelSize>): Promise<void> {
    let touched = false;
    for (const image of this.images.values()) {
      const size = sizes.get(image.path); if (!size) continue;
      const fit = gridSize(size);
      if (image.width === fit.width && image.height === fit.height) continue;
      this.images.set(image.id, {...image, ...fit}); touched = true;
    }
    if (touched) await this.refreshCatalogInternal(true);
  }

  getSnapshot(): GraphSnapshot { return this.snapshot ??= {images: clone([...this.images.values()]), regions: clone([...this.regions.values(), ...this.foreign.values()]), edges: clone([...this.edges.values()])}; }

  /**
   * Replace the regions another plugin owns. Not a mutation: nothing is written and nothing
   * goes in the history, because their file is the record and this is only a reading of it.
   */
  setForeignRegions(regions: readonly RegionRecord[], sources: ReadonlyMap<string, ImageSource> = new Map()): void {
    const next = new Map<string, RegionRecord>();
    for (const region of regions) { if (!isForeignRegion(region)) throw new Error('A foreign region must name its origin.'); validateRecord('regions', region); next.set(region.id, clone(region)); }
    this.foreignSources = new Map(sources);
    if (sameRecords(this.foreign, next)) return;
    this.foreign = next; this.snapshot = undefined; this.changed();
  }

  /**
   * Write the notes of the regions Image Annotation drew on each image into the image's
   * companion note, so Obsidian's graph joins the two. Only into a note that already exists:
   * a foreign region is not a reason to give a picture a note it never had. Web snapshots
   * also learn where they came from, once, and an owner's edit of that is kept.
   */
  async syncAnnotationLinks(links: ReadonlyMap<string, readonly string[]>): Promise<void> { await this.mutate(async () => {
    for (const image of this.images.values()) {
      if (!image.metadataPath) continue;
      const file = this.app.vault.getAbstractFileByPath(image.metadataPath);
      if (!file || !isFile(file)) continue;
      const wanted = links.get(image.id) ?? [], source = this.foreignSources.get(image.id);
      const current = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const sourceMissing = !!source && ((!!source.originalUrl && current?.source_url === undefined) || (!!source.articlePath && current?.source_note === undefined));
      if (sameLinks(current?.[ANNOTATIONS_KEY], wanted) && !sourceMissing) continue;
      try {
        await this.reviseNote(file, image, front => {
          const edits: Edit[] = sameLinks(front[ANNOTATIONS_KEY], wanted) ? [] : [{key: ANNOTATIONS_KEY, drop: item => typeof item === 'string' && !wanted.includes(item), add: wanted}];
          if (source?.originalUrl && front.source_url === undefined) edits.push({key: 'source_url', value: source.originalUrl});
          if (source?.articlePath && front.source_note === undefined) edits.push({key: 'source_note', value: `[[${source.articlePath.replace(/\.md$/, '')}]]`});
          return edits;
        });
      } catch (error) { console.warn('Image Graph annotation links:', error); }
    }
  }); }

  /** A region by id, ours or foreign. Every lookup that can meet either goes through here. */
  private regionOf(id: string): RegionRecord | undefined { return this.regions.get(id) ?? this.foreign.get(id); }

  /**
   * Delete every connection whose region end no longer exists. Our own regions take their
   * connections with them when deleted, so only a foreign region can leave one behind: its
   * owner deleted it in their plugin, and this plugin was never told.
   */
  async removeDanglingRegionEdges(): Promise<number> { return this.mutate(async () => {
    // A region that is absent because its file is damaged has not been deleted.
    this.refuseWhileHidden(['images', 'regions'], 'a region in it would look deleted.');
    const dangling = [...this.edges.values()].filter(edge => [edge.source, edge.target].some(end => end.regionId && this.regionOf(end.regionId)?.imageId !== end.imageId));
    if (!dangling.length) return 0;
    await this.assertSavable({edges: dangling.map(edge => edge.id)});
    const touched = dangling.flatMap(edge => [edge.source.imageId, edge.target.imageId]);
    await this.record('remove connections to deleted regions', dangling.map(edge => ({...entry('edges', edge.id, edge, undefined), loose: true})), async () => {
      try { for (const edge of dangling) await this.erase('edges', edge.id); }
      finally { this.changed(); }
    });
    await this.syncLinksInternal(touched, dangling);
    return dangling.length;
  }); }

  async upsertImage(image: ImageRecord): Promise<void> { await this.upsertImages([image]); }

  /**
   * Write several images as one mutation. Every write notifies, and a view rebuilds its
   * position map from the snapshot when it does, so a loop of single writes reads the
   * second rectangle back from storage before it was ever saved: moving four images moved
   * only the first. One call, one notification, no interleaving.
   */
  async upsertImages(images: readonly ImageRecord[]): Promise<void> { await this.mutate(async () => {
    if (!images.length) return;
    const records: ImageRecord[] = [];
    for (const image of images) { validateRecord('images', image, true); records.push(clone(image)); }
    await this.assertSavable({images: records.map(record => record.id)});
    const last = [...new Map(records.map(record => [record.id, record])).values()];
    await this.record(images.length === 1 ? 'change an image' : `change ${images.length} images`, last.map(record => entry('images', record.id, this.images.get(record.id), record)), async () => {
      await this.writeMany('images', last);
      for (const record of last) this.putMemory('images', record);
    });
    this.changed();
  }); }
  async upsertRegion(region: RegionRecord): Promise<void> { refuseForeign(region.id, this.foreign, region); await this.upsert('regions', region, this.regions.has(region.id) ? 'edit a region' : 'draw a region'); }
  async upsertEdge(edge: EdgeRecord): Promise<void> { await this.upsert('edges', edge, this.edges.has(edge.id) ? 'edit a connection' : 'make a connection'); }
  async removeRegion(id: string): Promise<void> { refuseForeign(id, this.foreign); await this.mutate(async () => {
    if (!this.regions.has(id)) return;
    this.refuseWhileHidden(['edges'], 'a connection in it may end at this region.');
    const incident = [...this.edges.values()].filter(edge => edge.source.regionId === id || edge.target.regionId === id);
    const touched = incident.flatMap(edge => [edge.source.imageId, edge.target.imageId]);
    await this.assertSavable({regions: [id], edges: incident.map(edge => edge.id)});
    await this.record('delete a region', [...incident.map(edge => entry('edges', edge.id, edge, undefined)), entry('regions', id, this.regions.get(id), undefined)], async () => {
      try {
        for (const edge of incident) await this.erase('edges', edge.id);
        await this.erase('regions', id);
      } finally { this.changed(); }
    });
    await this.syncLinksInternal(touched, incident);
  }); }
  async removeEdge(id: string): Promise<void> { await this.remove('edges', id, 'delete a connection'); }

  async ensureCompanion(imageId: string): Promise<TFile> {
    return this.mutate(async () => { await this.assertSavable({notes: [imageId]}); return this.ensureCompanionInternal(imageId); });
  }

  async readMetadata(imageId: string): Promise<Properties> {
    const image = this.images.get(imageId); if (!image) throw new Error(`Unknown image: ${imageId}`);
    // An empty panel would say that there are no words, and its next save would take them out.
    const why = this.awayText(image); if (why) throw new Error(why);
    const metadataPath = companionPath(image);
    const file = this.app.vault.getAbstractFileByPath(metadataPath);
    if (!file || !isFile(file)) return {};
    const frontmatter = await this.readFrontmatter(file);
    if (!frontmatter || !this.isNoteOf(image, frontmatter)) return {};
    // A note is the owner's; a value the panel cannot edit must not stop the panel opening.
    try { return parseProperties(cleanProperties(frontmatter)); } catch { return readable(cleanProperties(frontmatter)); }
  }

  /**
   * `shown` is what the person began with. The note can have changed since, by Describe, another tab or a sync. So only
   * what differs from it is written, and only what was in it is taken out.
   */
  async writeMetadata(imageId: string, properties: Properties, shown?: Properties): Promise<void> {
    await this.mutate(async () => {
      const image = this.images.get(imageId); if (!image) throw new Error(`Unknown image: ${imageId}`);
      const safe = parseProperties(properties, RESERVED_KEYS); await this.assertSavable({notes: [imageId]}); const file = await this.ensureCompanionInternal(imageId); this.changing.add(imageId);
      const reserved: readonly string[] = RESERVED_KEYS;
      // A value that the panel could not show is not one that the person took out.
      const done = await this.reviseNote(file, image, front => [
        ...Object.keys(front).filter(key => !reserved.includes(key) && !Object.hasOwn(safe, key) && (!shown || Object.hasOwn(shown, key)) && Object.hasOwn(readable({[key]: front[key]}), key)).map(key => ({key, remove: true} as const)),
        ...Object.entries(safe).filter(([key, value]) => !shown || !Object.hasOwn(shown, key) || canonical(shown[key]) !== canonical(value)).map(([key, value]) => ({key, value})), ...this.namesOf(image, front)], true);
      this.leftAlone.clear();
      if (!done) throw new Error(`The note of “${baseName(image.path)}” cannot be read for certain, so nothing is written to it. Change the properties in the note itself.`);
      this.changed();
    });
  }

  /**
   * What adding one property to these images would do, from what Obsidian knows of their notes.
   * Nothing is ever written over: an image that has the property, also an empty one, keeps it.
   */
  planProperty(imageIds: Iterable<string>, key: string): PropertyPlan {
    const plan: PropertyPlan = {add: [], has: 0, noNote: 0, cannot: 0};
    for (const id of imageIds) {
      const image = this.images.get(id); if (!image) continue;
      const note = this.noteOf(image);
      if (note.state === 'read' && nameIn(note.front, key) !== undefined) plan.has++;
      else if (note.state === 'read' || note.state === 'none') { plan.add.push(id); if (note.state === 'none') plan.noNote++; }
      else plan.cannot++;
    }
    return plan;
  }
  /** The properties of an image's note as Obsidian has read them. `gone` is a note the record names and the vault does not have: it can be on its way. */
  noteOf(image: ImageRecord): {state: 'read'; front: Record<string, unknown>; file: TFile} | {state: 'none' | 'unread' | 'broken' | 'gone'} {
    const file = this.app.vault.getAbstractFileByPath(companionPath(image));
    if (!file || !isFile(file)) return {state: image.metadataPath ? 'gone' : 'none'};
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache) return {state: 'unread'};
    if (unreadable(cache)) return {state: 'broken'};
    // Without a place in the record this is only the first name a note would get. Another image, or a person, can have it.
    if (!this.isNoteOf(image, cache.frontmatter)) return {state: image.metadataPath ? 'gone' : 'none'};
    return {state: 'read', front: cache.frontmatter ?? {}, file};
  }
  noteFront(imageId: string): NoteFront {
    const image = this.images.get(imageId); if (!image || image.missing) return {state: 'lost'};
    const note = this.noteOf(image); if (note.state === 'read') return {state: 'read', front: note.front};
    const why = note.state === 'gone' ? this.awayText(image) : undefined; return {state: note.state, ...(why ? {why} : {})};
  }
  /** A note at the place in the record is the image's, unless it says that it is of another one. */
  private isNoteOf(image: ImageRecord, front: Record<string, unknown> | undefined): boolean { return front?.image_graph_id === image.id || !!image.metadataPath && !ofAnother(front, image.id); }
  /**
   * Add one property to the notes of these images, as one step. Every note is read again first and
   * once more inside its write, and one that has the property by then is left as it is. Images
   * without a note get one; it is made with the property in it, and an undo leaves the note. `stop`
   * is asked before each note. However it ends, the step is what was done and nothing else.
   */
  async addProperty(imageIds: readonly string[], key: string, value: PropertyValue, progress?: (done: number, total: number) => void, stop?: () => boolean): Promise<PropertyAdded> {
    checkNewKey(key); parsePropertyValue(value);
    const {done, moved, cannot, stopped} = await this.changeProperty(`add the property “${key}”`, imageIds.map(id => ({id, key, after: value})), progress, stop);
    return {added: done.length, had: moved.length, cannot: cannot.map(id => this.imageName(id)), ...(stopped === undefined ? {} : {stopped})};
  }
  /**
   * Change one property in the notes of these images, as one step. Each change names the value that
   * the person saw. Every note is read again first and once more inside its write, and one that says
   * something else by then is left as it is. Images without a note get one; it is made with the
   * property in it, and an undo leaves the note. `stop` is asked before each note. However it ends,
   * the step is what was done and nothing else.
   */
  async changeProperty(label: string, changes: readonly PropertyChange[], progress: (done: number, total: number) => void = () => {}, stop: () => boolean = () => false): Promise<PropertyChanged> { return this.mutate(async () => {
    for (const {key, after} of changes) { checkNewKey(key); if (after !== undefined) parsePropertyValue(after); }
    if (changes.some(({id}) => { const image = this.images.get(id); return this.followed.has(id) || image?.metadataPath && this.lostNote(image); })) await this.findMovedNotes();
    const wishes = [...new Map(changes.map(change => [change.id, change])).values()].filter(({id}) => this.images.has(id)), bare = wishes.filter(({id, after}) => after !== undefined && !this.images.get(id)!.metadataPath).map(({id}) => id);
    if (bare.length) await this.assertSavable({notes: bare});
    const result: PropertyChanged = {done: [], moved: [], cannot: []}, taken = new Set<string>(), jobs: Array<{image: ImageRecord; path: string; wish: PropertyChange; file?: TFile; full?: boolean}> = [], entries: Entry[] = [];
    for (const [n, wish] of wishes.entries()) {
      const {id, after} = wish;
      if (stop()) { result.stopped = jobs.length + wishes.length - n; return result; }
      // A note under the name it would get, which cannot be read, can be its own.
      const image = this.images.get(id)!, path = image.metadataPath ?? await this.freeCompanionPath(image, taken).catch(() => null), file = path === null ? null : this.app.vault.getAbstractFileByPath(path);
      if (path === null || (file ? !isFile(file) : image.metadataPath)) { result.cannot.push(id); continue; }
      let before: NoteProperty | undefined, then: string | null = null, fresh = false, full = false; const at = noteId(id, wish.key);
      if (file && isFile(file)) {
        const read = await this.readNow(file), text = read?.text ?? '', note = read?.exact ? readNote(text) : null;
        if (!note || ofAnother(note.front, id)) { result.cannot.push(id); continue; }
        const turn = turnedAs(text, wish);
        if (turn === 'moved') { result.moved.push(id); continue; }
        if (turn === null) { result.cannot.push(id); continue; }
        full = text !== ''; fresh = !note.front; then = turn.text; before = this.sideAt(text, at, wish.key, path);
      } else if (wish.before !== undefined || after === undefined) { result.moved.push(id); continue; }
      taken.add(path); jobs.push({image, path, wish, ...(file && isFile(file) ? {file, full} : {})});
      const now = after === undefined ? undefined : (then === null ? undefined : this.sideAt(then, at, wish.key, path)) ?? {id: at, key: wish.key, value: after, path};
      entries.push({kind: 'notes', id: at, ...(before ? {before} : {}), ...(now ? {after: {...now, ...(fresh ? {fresh: true} : {})}} : {})});
    }
    if (!jobs.length) return result;
    const made: ImageRecord[] = [], kept: Entry[] = []; let failed = '', at = 0;
    await this.record(label, entries, async () => {
      try {
        for (const [n, {image, path, wish, file}] of jobs.entries()) {
          at = n;
          if (stop()) { result.stopped = jobs.length - n; break; }
          if (file) {
            let turn: ReturnType<typeof turnedAs> = null;
            try { await this.app.vault.process(file, text => { turn = ofAnother(readNote(text)?.front, image.id) ? null : turnedAs(text, wish); return turn === null || turn === 'moved' ? text : turn.text; }); }
            catch (error) { if (await this.readNow(file)) throw error; result.cannot.push(image.id); continue; }
            if (turn === null || turn === 'moved') { result[turn ?? 'cannot'].push(image.id); continue; }
          } else {
            await this.ensureFolder(path.split('/').slice(0, -1).join('/'));
            await this.app.vault.create(path, withProperty(`---\nimage: ${yamlScalar(`[[${image.path}]]`)}\nimage_graph_id: ${yamlScalar(image.id)}\n---\n`, wish.key, wish.after!)!);
            made.push({...image, metadataPath: path});
          }
          result.done.push(image.id); kept.push(entries[n]); progress(result.done.length, jobs.length);
        }
      } catch (error) {
        failed = error instanceof Error ? error.message : String(error); await this.readNotes(entries);
        // A write that failed can have come through all the same. The note says it.
        if (same('notes', entries[at].after, this.noteSides.get(entries[at].id))) kept.push(entries[at]);
        this.noteSides.clear();
        // Obsidian empties the file before it writes. On a full disk it stays like that, and only a person can get the text back.
        const {file, full, image} = jobs[at]; if (file && full && (await this.readNow(file))?.text === '') failed += `. The note of “${this.imageName(image.id)}” is empty now. Get its text back from File recovery`;
      } finally {
        // The notes come first. One without a record is found again by the id in it, and a record without a note is not.
        if (made.length) { await this.writeMany('images', made); for (const image of made) this.images.set(image.id, image); this.snapshot = undefined; }
        this.changed();
      }
      return kept;
    });
    if (failed) throw new Error(`Stopped after ${kept.length.toLocaleString()} of ${jobs.length.toLocaleString()} notes: ${failed}.${kept.length ? ' Undo takes those back.' : ''}`);
    return result;
  }); }
  private sideAt(text: string, id: string, key: string, path: string): NoteProperty | undefined {
    const front = readNote(text)?.front, lines = placeOf(text, key);
    return front && Object.hasOwn(front, key) ? {id, key, value: front[key] as PropertyValue, path, ...(lines ? {lines} : {})} : undefined;
  }
  /** Null for a note that is gone from the disk, which Obsidian can learn a moment later. */
  private readNow(file: TFile): Promise<{text: string; exact: boolean} | null> { return readMarked(this.app, file).catch(() => null); }
  private noteFile(side: NoteProperty): TFile | null {
    const path = this.images.get(partsOfNoteId(side.id).imageId)?.metadataPath ?? side.path, file = this.app.vault.getAbstractFileByPath(path);
    return file && isFile(file) ? file : null;
  }
  /** Read the notes of steps that were cut short. Only those: a finished step is compared with each note at its write. */
  private async readUnfinished(): Promise<void> {
    this.noteSides.clear(); this.unsureNotes.clear();
    for (const step of this.history.unfinished()) await this.readNotes(entriesOf(step) ?? []);
  }
  private async readNotes(entries: readonly Entry[]): Promise<void> {
    for (const item of entries) {
      if (item.kind !== 'notes') continue;
      const side = (item.after ?? item.before) as NoteProperty, file = this.noteFile(side);
      const read = file && await this.readNow(file); if (file && !(read && readNote(read.text))) this.unsureNotes.add(item.id);
      this.noteSides.set(item.id, file ? this.sideIn(read?.text ?? '', side) : undefined);
    }
  }
  private sideIn(text: string, side: NoteProperty): NoteProperty | undefined { const front = readNote(text)?.front; return front && Object.hasOwn(front, side.key) ? {...side, value: front[side.key] as PropertyValue} : undefined; }
  /** Take a property out of notes, or put it in, each only when it is as the step knows it. The others stay as they are, and `left` gets the reason. */
  private async reviseNotes(items: readonly Entry[], direction: Direction, either: boolean, done: Set<string>, left: Map<string, StepRefused>): Promise<void> {
    for (const item of items) {
      const {from, to} = sides(item, direction), side = (from ?? to) as NoteProperty, file = this.noteFile(side), name = this.imageName(partsOfNoteId(item.id).imageId);
      // The change stopped before this note was made.
      if (!file && either && !to) continue;
      const leave = (why: string) => { left.set(item.id, new StepRefused(why)); };
      if (!file) { const image = this.images.get(partsOfNoteId(item.id).imageId); leave(image && this.awayText(image) || `The note of “${name}” is not there any more.`); continue; }
      const read = await this.readNow(file);
      if (read && ofAnother(readNote(read.text)?.front, partsOfNoteId(item.id).imageId)) { leave(`The note of “${name}” is not there any more.`); continue; }
      if (!read) { leave(`The note of “${name}” cannot be read now.`); continue; }
      if (!read.exact) { leave(`Some letters in the note of “${name}” cannot be read.`); continue; }
      try { await this.app.vault.process(file, text => {
        const now = this.sideIn(text, side);
        left.delete(item.id);
        if (either && same('notes', to, now) && !same('notes', from, now)) return text;
        const next = same('notes', from, now) ? turned(text, side.key, from as NoteProperty | undefined, to as NoteProperty | undefined) : null;
        if (next === null) { leave(this.changedSince(item, undefined)); return text; }
        done.add(item.id); return next;
      }); } catch (error) { if (await this.readNow(file)) throw error; leave(`The note of “${name}” cannot be read now.`); }
    }
  }

  async renamePath(oldPath: string, newPath: string): Promise<void> {
    this.told++;
    try { await this.renameTold(oldPath, newPath); } finally { this.told--; }
    if (!this.told && this.owed) { this.owed = false; await this.refreshCatalog(); }
  }
  private async renameTold(oldPath: string, newPath: string): Promise<void> { await this.mutate(async () => {
    if (oldPath === newPath) return;
    const replace = (path: string) => renamed(path, oldPath, newPath);
    // A note can be there without its place in the record, when the app was stopped between the two, or a vault came without its data. Only its first name finds it, and that goes now with the image or with the note itself.
    const placeOfNote = async (image: ImageRecord): Promise<string | undefined> => {
      if (image.metadataPath) return image.metadataPath;
      const place = companionPath(image), to = replace(place), file = to === place && pathOf(image) === image.path ? null : this.app.vault.getAbstractFileByPath(to);
      if (!file || !isFile(file)) return undefined;
      const front = this.app.metadataCache.getFileCache(file)?.frontmatter ?? await this.readFrontmatter(file).catch(() => undefined);
      return front?.image_graph_id === image.id ? place : undefined;
    };
    // The picture that has the name takes it along. One that had it before and is gone was not renamed.
    const present = new Set([...this.images.values()].flatMap(image => image.missing ? [] : image.path)), pathOf = (image: ImageRecord) => image.missing && image.path === oldPath && present.has(oldPath) ? image.path : replace(image.path);
    const updates: Array<{image: ImageRecord; path: string; metadataPath: string | undefined}> = [];
    await this.giveNameBack(pathOf, placeOfNote);
    for (const image of this.images.values()) { const note = await placeOfNote(image), path = pathOf(image), metadataPath = note ? replace(note) : undefined; if (path !== image.path || metadataPath !== image.metadataPath) updates.push({image, path, metadataPath}); }
    // The rename has happened, so it cannot be refused. A record that cannot be written follows
    // in memory now and in its file when the file can be read again.
    try { await this.shards.check('images', updates.filter(item => this.persistedImages.has(item.image.id)).map(item => item.image.id)); }
    catch (error) { if (!(error instanceof DamagedFileError)) throw error; this.damage = this.damage.with(error.file); }
    if (this.damage.hides('images') && this.couldMoveAnImage(newPath)) await this.renames.add(this.damage.files.filter(file => file.kind === 'images'), oldPath, newPath, updates.map(item => item.image.id).filter(id => this.damage.file('images', id)));
    for (const item of updates) {
      // Obsidian says it itself, so a note that was followed before is certain now too.
      if (item.metadataPath && item.metadataPath !== companionPath(item.image)) { this.noteMoved(item.image); this.changing.add(item.image.id); }
      const updated = {...item.image, path: item.path, ...(item.metadataPath ? {metadataPath: item.metadataPath} : {})};
      if (!this.damage.file('images', updated.id)) await this.writeOne('images', updated);
      this.images.set(updated.id, updated);
      if (updated.metadataPath) { const file = this.app.vault.getAbstractFileByPath(updated.metadataPath); if (file && isFile(file)) await this.reviseNote(file, updated, front => this.namesOf(updated, front)); }
    }
    if (!updates.length) return;
    // The name was free, so the picture of another record with this path is gone, also when nobody has read that yet. A start does not write it, so it is written here in each case.
    const taken = new Set(updates.filter(item => item.path !== item.image.path).map(item => item.path)), renamedNow = new Set(updates.map(item => item.image.id));
    for (const image of [...this.images.values()]) if (taken.has(image.path) && !renamedNow.has(image.id)) {
      const gone = {...image, missing: true}; if (this.persistedImages.has(image.id) && !this.damage.file('images', image.id)) await this.writeOne('images', gone); this.images.set(image.id, gone);
    }
    this.snapshot = undefined;
    this.changed();
    await this.syncLinksInternal();
  }); }

  /**
   * A picture about which nobody has written or drawn anything, and which gets the name of one that is gone, is that one:
   * another program renamed it, and a person takes that back, or puts a better copy in its place. One with connections of its own stays itself.
   */
  private async giveNameBack(pathOf: (image: ImageRecord) => string, placeOfNote: (image: ImageRecord) => Promise<string | undefined>): Promise<void> {
    const moving = new Map([...this.images.values()].filter(image => pathOf(image) !== image.path).map(image => [pathOf(image), image]));
    if (!moving.size) return;
    const used = new Set([...[...this.edges.values()].flatMap(endsOf), ...[...this.regions.values()].map(region => region.imageId)]);
    for (const gone of [...this.images.values()]) {
      const bare = moving.get(gone.path); if (!bare || pathOf(gone) !== gone.path || used.has(bare.id) || await placeOfNote(bare)) continue;
      // A record that only keeps its id apart says nothing about the picture. One that was moved or renamed does.
      if (this.persistedImages.has(bare.id)) { if (bare.pinned || !hasFirstName(bare) || this.damage.file('images', bare.id)) continue; await this.erase('images', bare.id); this.persistedImages.delete(bare.id); }
      this.images.delete(bare.id); this.images.set(gone.id, {...gone, missing: false}); this.snapshot = undefined; this.changed();
    }
  }

  /** A folder, a picture, or a note that belongs to one. Other renames never touch a record. */
  private couldMoveAnImage(path: string): boolean {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || !isFile(file) || isCatalogImage(path)) return true;
    return file.extension === 'md' && typeof this.app.metadataCache.getFileCache(file)?.frontmatter?.image_graph_id === 'string';
  }

  async flush(): Promise<void> { await this.queue; await this.history.flush(); }

  private noteMoved(image: ImageRecord): void { this.oldNotes.set(companionPath(image).replace(/\.md$/, ''), image.id); }

  /** After a load, give the notes the links they lack. See `syncLinksInternal`. */
  async syncCompanionLinks(): Promise<void> {
    // Thousands of notes can lack them. A person's change comes in between, and does not stand behind all of it. Work that nobody asked for waits.
    let left: string[] | undefined;
    do left = await this.mutate(() => this.syncLinksInternal(left, [], 'add', () => this.waiting > 0), false); while (left.length);
  }

  private async upsert(kind: 'regions' | 'edges', record: Stored, label: string): Promise<void> { await this.mutate(async () => {
    validateRecord(kind, record, true); record = clone(record);
    if (kind === 'edges') { const edge = record as EdgeRecord; for (const endpoint of [edge.source, edge.target]) if (endpoint.regionId && this.regionOf(endpoint.regionId)?.imageId !== endpoint.imageId) { this.refuseWhileHidden(['regions'], 'the region at one end of this connection may be in it.'); throw new Error('The connection refers to an unknown region.'); } }
    const ends = kind === 'regions' ? [(record as RegionRecord).imageId] : endsOf(record as EdgeRecord), before = this.edges.get(record.id);
    if (ends.some(id => !this.images.has(id))) this.refuseWhileHidden(['images'], 'the image this belongs to may be in it.');
    await this.assertSavable({[kind]: [record.id], notes: ends}); await this.certainNotes(ends);
    if (kind === 'regions') await this.ensureCompanionInternal((record as RegionRecord).imageId);
    if (kind === 'edges') { const edge = record as EdgeRecord; await this.ensureCompanionInternal(edge.source.imageId); await this.ensureCompanionInternal(edge.target.imageId); }
    await this.record(label, [entry(kind, record.id, this.map(kind).get(record.id), record)], async () => { await this.writeOne(kind, record); this.putMemory(kind, record); });
    this.changed();
    if (kind === 'edges') { const edge = record as EdgeRecord; await this.syncLinksInternal([edge.source.imageId, edge.target.imageId], before ? [before] : []); }
  }); }
  /**
   * A line between each of these pairs, as one step. A pair that has a line by now keeps that one. The
   * id comes from the pair, so two devices that accept the same place make one record and not two.
   */
  async connectPairs(wishes: readonly PairWish[]): Promise<PairsMade> { return this.mutate(async () => {
    const lines = new Lines(this.edges.values()), result: PairsMade = {made: 0, had: 0, gone: 0}, made: EdgeRecord[] = [];
    for (const wish of wishes) {
      if (wish.pair.some(end => { const image = this.images.get(end); return !image || image.missing; })) { result.gone++; continue; }
      const line = lines.take(wish); if (!line) { result.had++; continue; }
      const {id} = line, edge: EdgeRecord = {...line, id: this.edges.has(id) || this.damage.file('edges', id) ? this.freshId('edges') : id, properties: clone(line.properties)};
      validateRecord('edges', edge, true); made.push(edge);
    }
    if (!made.length) return result;
    const ends = [...new Set(made.flatMap(endsOf))];
    await this.assertSavable({edges: made.map(edge => edge.id), notes: ends}); await this.certainNotes(ends);
    for (const id of ends) await this.ensureCompanionInternal(id);
    await this.record(made.length === 1 ? 'make a connection' : `make ${made.length} connections`, made.map(edge => entry('edges', edge.id, undefined, edge)), async () => { await this.writeMany('edges', made); for (const edge of made) this.putMemory('edges', edge); });
    this.changed(); await this.syncLinksInternal(ends);
    return {...result, made: made.length};
  }); }
  private async remove(kind: Kind, id: string, label: string): Promise<void> { await this.mutate(async () => {
    const before = this.map(kind).get(id); if (!before) return;
    await this.assertSavable({[kind]: [id]});
    const edge = kind === 'edges' ? this.edges.get(id) : undefined; if (edge) await this.certainNotes(endsOf(edge));
    await this.record(label, [entry(kind, id, before, undefined)], () => this.erase(kind, id)); this.changed();
    if (edge) await this.syncLinksInternal([edge.source.imageId, edge.target.imageId], [edge]);
  }); }
  /** Write records and remember that each image now exists on disk. */
  private async writeOne(kind: Kind, record: Stored): Promise<void> { await this.writeMany(kind, [record]); }
  private async writeMany(kind: Kind, records: readonly Stored[]): Promise<void> {
    if (!records.length) return;
    await this.shards.write(kind, kind === 'images' ? (records as ImageRecord[]).map(image => this.asFiled(image)) : records);
    if (kind === 'images') for (const record of records) { this.persistedImages.add(record.id); this.guessed.delete(record.id); }
  }
  private async erase(kind: Kind, id: string): Promise<void> { await this.shards.remove(kind, id); this.map(kind).delete(id); this.snapshot = undefined; }
  private async ensureCompanionInternal(imageId: string): Promise<TFile> {
    await this.certainNotes([imageId]);
    let image = this.images.get(imageId); if (!image) throw new Error(`Unknown image: ${imageId}`);
    if (this.needsRecord(imageId)) this.refuseImage(imageId);
    let path = image.metadataPath ?? await this.freeCompanionPath(image);
    let file = this.app.vault.getAbstractFileByPath(path);
    if (file && !isFile(file)) throw new Error(`Companion is not a file: ${path}`);
    if (file && isFile(file)) {
      const frontmatter = await this.readFrontmatter(file);
      const owner = frontmatter?.image_graph_id;
      if (typeof owner === 'string' && owner !== image.id && this.images.get(owner)?.metadataPath === path) {
        // The note of another image has the name now, and this one has no note any more. It gets one under a free name.
        this.noteMoved(image); this.followed.set(imageId, this.followed.get(imageId) ?? path); this.changing.add(imageId);
        const free = {...image}; delete free.metadataPath; path = await this.freeCompanionPath(free); file = this.app.vault.getAbstractFileByPath(path);
        image = {...image, metadataPath: path}; this.images.set(imageId, image); this.snapshot = undefined;
      } else if (owner !== image.id) throw new Error(`Refusing to claim existing note: ${path}`);
    }
    if (!file) { await this.ensureFolder(path.split('/').slice(0, -1).join('/')); file = await this.app.vault.create(path, `---\nimage: ${yamlScalar(`[[${image.path}]]`)}\nimage_graph_id: ${yamlScalar(image.id)}\n---\n`); }
    if (!isFile(file)) throw new Error(`Companion is not a file: ${path}`);
    await this.reviseNote(file, image, front => this.namesOf(image, front));
    if (this.needsRecord(imageId)) { const updated = {...image, metadataPath: path}; await this.writeOne('images', updated); this.images.set(imageId, updated); this.snapshot = undefined; }
    return file;
  }
  /** The name of its image, in a note that says it is this image's. A note without that is the person's own. */
  private namesOf(image: ImageRecord, front: Record<string, unknown>): Edit[] { return front.image_graph_id === image.id ? [{key: 'image', value: `[[${image.path}]]`}] : []; }
  /**
   * The one way this plugin changes properties in a note that exists: only the lines of the named
   * properties, and no write at all when they say it already. False for a note that cannot be decoded
   * or parsed for certain. It is left as it is, and named once by `tellLeft`.
   */
  private async reviseNote(file: TFile, image: ImageRecord, change: (front: Record<string, unknown>) => readonly Edit[], loose = false): Promise<boolean> {
    const next = (text: string): string | null => { const note = readNote(text); return note && editNote(text, change(note.front ?? {}), loose); };
    const {text, exact} = await readMarked(this.app, file), first = next(text);
    let done = first !== null && (exact || first === text);
    if (done && first !== text) await this.app.vault.process(file, now => {
      // Obsidian gives a replacement mark for a byte that is not text. It was not there a moment ago, so the file changed since.
      const after = now !== text && now.includes(REPLACED) && !text.includes(REPLACED) ? null : next(now);
      done = after !== null; return after ?? now;
    });
    if (!done) this.leftAlone.add(baseName(image.path));
    return done;
  }
  /** Images whose notes could not be changed for certain, until they are named. */
  private readonly leftAlone = new Set<string>();
  /** Told with the images whose notes were left alone. */
  onLeftAlone: (names: readonly string[]) => void = () => {};
  private tellLeft(): void { if (!this.leftAlone.size) return; const names = [...this.leftAlone]; this.leftAlone.clear(); this.onLeftAlone(names); }
  /**
   * Write each named image's connections into its companion note as wikilinks to the notes at
   * the other ends, so Obsidian's graph view draws the connection. A note that is already
   * right is not rewritten; an image with no connections and no note stays without one.
   *
   * With no argument this reconciles every connected image, which is what load() wants: a
   * vault connected by an earlier version has the connections but none of the links.
   *
   * A link that no record explains stays, whether or not a file is known to be damaged: it may
   * be the only trace of a connection whose file has not arrived yet. Only the links of `gone`,
   * connections as they were before this change, leave the note.
   *
   * `add` is for a load, when a note can be on its way too, so it writes only to notes that are
   * there. `exact` removes what no record explains, and only a repair the owner asked for does.
   * It stops when `giveWay` says so, and returns the images that are left.
   */
  private async syncLinksInternal(imageIds?: Iterable<string>, gone: readonly EdgeRecord[] = [], mode: 'change' | 'add' | 'exact' = 'change', giveWay: () => boolean = () => false): Promise<string[]> {
    const byImage = this.edgesByImage(), read = this.noteReader(), ids = [...new Set(imageIds ?? byImage.keys())];
    for (const [n, id] of ids.entries()) {
      if (n && giveWay()) return ids.slice(n);
      const image = this.images.get(id); if (!image) continue;
      // It can be a copy, or the first note can still come back. The next change of the image completes it.
      if (mode === 'add' && this.followed.has(id)) continue;
      const links = companionLinks(id, byImage.get(id) ?? [], this.images), path = companionPath(image);
      const file = this.app.vault.getAbstractFileByPath(path), there = file && isFile(file) ? file : null;
      // Nothing to say and nowhere said: an unconnected image does not earn a note.
      if ((!links.length || mode !== 'change') && !there) continue;
      const keysOf = (own: readonly string[]) => own.map(link => { const to = read(link, path); return to ? linkKey(to) : link; }), wanted = keysOf(links), settled = new Set<unknown>([...keysOf(companionLinks(id, gone, this.images)), ...wanted]);
      const keyOf = (link: unknown): unknown => { const to = typeof link === 'string' ? read(link, path, settled) : undefined; return to ? linkKey(to) : link; };
      const lacking = (current: unknown): string[] => { const held = new Set((Array.isArray(current) ? current : []).map(keyOf)); return links.filter((_, n) => !held.has(wanted[n])); };
      try {
        // On a load this asks about every connected image, so the text is read only when the cache disagrees.
        if (mode === 'add' && there && !lacking(this.app.metadataCache.getFileCache(there)?.frontmatter?.[LINKS_KEY]).length) continue;
        // A start only adds. A change takes out what it ended or says in other words now, and a repair what no record explains.
        const edit = (current: unknown): Edit => mode === 'add' ? {key: LINKS_KEY, drop: () => false, add: lacking(current)}
          : {key: LINKS_KEY, drop: item => typeof item === 'string' && !links.includes(item) && (mode === 'exact' || settled.has(keyOf(item))), add: links};
        if (mode !== 'add') {
          const current = there ? (await this.readFrontmatter(there))?.[LINKS_KEY] : undefined, held: unknown[] = Array.isArray(current) ? current : [], {drop} = edit(current) as {drop: (item: unknown) => boolean};
          if (links.every(link => held.includes(link)) && !held.some(drop)) continue;
        }
        const note = mode === 'add' ? there! : await this.ensureCompanionInternal(id);
        await this.reviseNote(note, image, front => front.image_graph_id === image.id ? [edit(front[LINKS_KEY])] : []);
      } catch (error) { if (error instanceof UnreadableNote) this.leftAlone.add(baseName(image.path)); else console.warn('Image Graph connection links:', error); }
    }
    return [];
  }
  private edgesByImage(): Map<string, EdgeRecord[]> {
    const byImage = new Map<string, EdgeRecord[]>();
    for (const edge of this.edges.values()) for (const id of new Set(endsOf(edge))) {
      const list = byImage.get(id); if (list) list.push(edge); else byImage.set(id, [edge]);
    }
    return byImage;
  }
  /** The one reader of a companion note's frontmatter. A note the owner edits may be CRLF. */
  private async readFrontmatter(file: TFile): Promise<Record<string, unknown> | undefined> {
    const note = readNote((await readMarked(this.app, file)).text);
    if (!note) throw new UnreadableNote(`The properties in the note ${file.path} cannot be read.`);
    return note.front ?? undefined;
  }
  /**
   * The name a new note takes. Mirroring the image's folder makes a clash all but impossible;
   * the two that remain are two pictures in one folder differing only by extension, and a note
   * somebody else wrote at that name. Both step aside rather than being claimed.
   */
  private async freeCompanionPath(image: ImageRecord, taken: ReadonlySet<string> = new Set()): Promise<string> {
    // The other notes still lead to the first name of a note that was followed, and mean that one.
    const candidates = companionCandidates(image.path, this.displayName(image)), left = new Set(this.followed.values());
    for (const candidate of candidates) {
      if (taken.has(candidate) || left.has(candidate)) continue;
      const file = this.app.vault.getAbstractFileByPath(candidate);
      if (!file) return candidate;
      if (!isFile(file)) continue;
      if ((await this.readFrontmatter(file))?.image_graph_id === image.id) return candidate;
    }
    throw new Error(`No free companion name near ${candidates[0]}`);
  }

  /** What the workspace calls this picture. An extracted region's file name is a uuid, and a
   * note called `region-00e6a95d-…` is exactly the name nobody can read. */
  private displayName(image: ImageRecord): string | undefined {
    // A picture whose file name says little, but whose source note Image Annotation knows.
    const named = companionStem(image.path, image.id, this.foreignSources.get(image.id)?.articlePath);
    if (named) return named;
    if (!image.path.startsWith(`${PLUGIN_ROOT}/Extracted/`)) return undefined;
    const edge = [...this.edges.values()].find(item => item.source.imageId === image.id && relationOf(item.properties) === 'derived from');
    if (!edge) return undefined;
    const label = (edge.target.regionId ? this.regionOf(edge.target.regionId)?.label : '')?.trim() || 'Region';
    const parent = this.images.get(edge.target.imageId);
    const parentName = parent ? (parent.path.split('/').pop() ?? '').replace(/\.[^.]+$/, '') : '';
    return parentName ? `${label} · ${parentName}` : label;
  }

  /**
   * Move the notes an earlier version filed under an opaque id into names anybody can read.
   *
   * `fileManager.renameFile` is what moves them, so Obsidian rewrites every link that points
   * at one. `syncCompanionLinks` then rebuilds the plugin's own `connections` links from the
   * records, which is what makes this safe whether or not the owner has Obsidian's link
   * updating switched on.
   *
   * It is not a step in the history. Nobody asked for it, and an undo would put back the record
   * of the note's place without putting back the note.
   */
  async migrateCompanions(): Promise<number> { return this.mutate(async () => {
    // Only the old root. A note under NOTES_ROOT already has its name, and a name is set once:
    // until 2026-09-27 this also renamed those, so a note took a new name whenever the rule's
    // answer changed (Image Annotation forgetting a source note turned an article's name into a
    // hash). A note moved anywhere else is the owner's placement and is never touched.
    const stale = [...this.images.values()].filter(image => image.metadataPath?.startsWith(`${OLD_NOTES_ROOT}/`));
    let moved = 0;
    for (const image of stale) {
      const from = this.app.vault.getAbstractFileByPath(image.metadataPath!);
      // Absent is not deleted: the note can still be on its way.
      if (!from || !isFile(from)) continue;
      try {
        const to = await this.freeCompanionPath(image);
        if (to === image.metadataPath) continue;
        await this.ensureFolder(to.split('/').slice(0, -1).join('/'));
        await this.app.fileManager.renameFile(from, to);
        this.noteMoved(image);
        const updated = {...image, metadataPath: to};
        this.images.set(image.id, updated);
        await this.writeOne('images', updated);
        moved++;
      } catch (error) { console.warn('Image Graph companion rename:', error); }
    }
    if (moved) { this.snapshot = undefined; this.changed(); await this.syncLinksInternal(); }
    return moved;
  }); }

  private map(kind: Kind): Map<string, Stored> { return kind === 'images' ? this.images : kind === 'regions' ? this.regions : this.edges; }
  private putMemory(kind: Kind, record: Stored): void { validateRecord(kind, record); this.map(kind).set(record.id, record); this.snapshot = undefined; }
  private async mutate<T>(fn: () => Promise<T>, asked = true): Promise<T> { return this.enqueue(async () => {
    if (!this.loaded) throw new Error('GraphStore.load() must be awaited before mutation');
    try { const result = await fn(); await this.keepMoved(); return result; } finally { this.changing.clear(); this.tellLeft(); }
  }, asked); }

  // ---- undo -------------------------------------------------------------------------------

  /**
   * Make one change a person asked for, as one step they can take back. Every record it touches
   * is in `entries`, on both sides, and the step is kept before the first of them is written. A
   * `write` that fails, or an app that stops, leaves the step unfinished, and the records then
   * say how far it came. The derived whole-vault layout does not come through here: nobody asked
   * for it.
   */
  private async record(label: string, entries: readonly Entry[], write: () => Promise<void | readonly Entry[]>): Promise<void> {
    this.changes(entries);
    if (entries.every(item => JSON.stringify(item.before) === JSON.stringify(item.after))) { await write(); return; }
    await this.history.open(); await this.readUnfinished(); this.settleHistory();
    const step = await this.history.begin(label, entries);
    let did: void | readonly Entry[];
    try { did = await write(); } catch (error) { await this.reread(entries); throw error; }
    if (did && did.length < entries.length) this.history.cut(step, did);
    if (!did || did.length) this.history.finish(step, this.look);
  }

  /** After a write that failed half way, take these records from their files: memory still has them as they were. */
  private async reread(entries: readonly Entry[]): Promise<void> {
    try {
      const {damaged, ...stored} = await this.shards.readAll(), files = new Damage(damaged);
      for (const {kind, id} of entries) {
        if (kind === 'notes' || files.file(kind, id)) continue;
        const filed = (stored[kind] as Stored[]).find(record => record.id === id);
        if (filed) this.map(kind).set(id, filed); else if (kind !== 'images') this.map(kind).delete(id);
      }
      this.snapshot = undefined; this.changed();
    } catch (error) { console.warn('Image Graph save:', error); }
  }

  /** Read the steps of earlier sessions. A history that cannot be read never stops the graph. */
  async openHistory(): Promise<void> { await this.history.open(); }
  /** The steps as the device has them now. A data file that changed can be the end of a save the plugin was switched off in. */
  async rereadHistory(): Promise<void> { await this.enqueue(() => this.history.catchUp()); }
  private settleHistory(): void { this.history.settle(this.look, step => !!entriesOf(step)?.every(item => item.kind === 'notes' || !this.damage.file(item.kind, item.id)), id => this.unsureNotes.has(id)); }
  async closeHistory(): Promise<void> { await this.flush(); await this.history.close(); }

  /** The step the next press takes, as a person reads about it before they press. */
  nextStep(direction: Direction): StepView | null {
    const next = this.next(direction);
    return next ? this.view(next, direction) : null;
  }
  private next(direction: Direction, after?: Step): {step: Step; refused?: string} | null { return this.history.next(direction, this.look, step => this.refusal(step, direction)?.message, after); }
  private view({step, refused}: {step: Step; refused?: string}, direction: Direction): StepView {
    return {id: step.id, label: step.label, what: this.whatOf(step), when: describeWhen(direction === 'undo' ? step.at : step.when, this.now()), asks: refused === undefined && this.history.asks(step), ...(refused === undefined ? {} : {refused})};
  }
  historyLabels(): {undo: string | null; redo: string | null} { return {undo: this.nextStep('undo')?.label ?? null, redo: this.nextStep('redo')?.label ?? null}; }

  /**
   * Undo or redo one step, and name what moved. Nothing to do returns null. `id` is the step the
   * person was shown; another one is never taken in its place.
   *
   * The data files are read again first. A change that a sync has written can be seconds from
   * being read, and a step that looks free in memory can have become part of somebody's work.
   *
   * It is refused whole when anything it touches is not as the step left it. A refused step stays
   * where it is. The person is told once, and the next press takes the step before it.
   */
  async undo(id?: number): Promise<string | null> { return (await this.press('undo', {id, agreed: true}))?.step.label ?? null; }
  async redo(id?: number): Promise<string | null> { return (await this.press('redo', {id, agreed: true}))?.step.label ?? null; }
  /** One press. A step the person can have forgotten is not taken without `agreed`: it comes back with `taken` false, to be asked about. `began` hears that it waits for nothing any more. */
  async press(direction: Direction, {id, agreed = false, began}: {id?: number; agreed?: boolean; began?: () => void} = {}): Promise<{step: StepView; taken: boolean; left: string[]} | null> { return this.mutate(async () => {
    began?.(); await this.history.catchUp();
    if (!await this.allListed()) throw new Error(`Not ${direction === 'undo' ? 'undone' : 'redone'}: a data file has just arrived and cannot be read yet. Nothing was changed. Try again.`);
    await this.readData(); await this.readUnfinished(); this.settleHistory();
    const next = this.next(direction);
    if (id !== undefined && next?.step.id !== id) throw new Error(this.outOfTurn(id, next?.step, direction));
    if (!next) return null;
    const {step} = next, view = this.view(next, direction);
    if (view.asks) { if (!agreed) return {step: view, taken: false, left: []}; this.history.agree(step); }
    let left: string[];
    try {
      const refusal = this.refusal(step, direction);
      if (refusal) throw refusal;
      // The notes of both ends say which connections there are.
      await this.certainNotes((entriesOf(step) ?? []).flatMap(({kind, before, after}) => kind === 'edges' ? [before, after].flatMap(side => side ? endsOf(side as EdgeRecord) : []) : []));
      left = await this.take(step, direction);
    } catch (error) {
      if (!(error instanceof StepRefused || error instanceof DamagedFileError)) throw error;
      this.history.tell(step); if (entriesOf(step)?.some(item => item.kind === 'notes')) this.refusedNotes.add(step.id);
      const more = this.next(direction, step);
      const why = error.message.replace(/^Not saved\. /, '');
      throw new Error(`Not ${direction === 'undo' ? 'undone' : 'redone'}: ${step.label} (${this.whatOf(step)}), ${describeWhen(step.at, this.now())}. ${why} Nothing was changed.${more ? ` ${direction === 'undo' ? 'Undo' : 'Redo'} again to go past this step.` : ''}`);
    }
    this.history.walked();
    return {step: {...view, what: this.whatOf(step)}, taken: true, left};
  }); }
  /** Why the step that a message offered is not the one that is taken now. */
  private outOfTurn(id: number, first: Step | undefined, direction: Direction): string {
    const asked = this.history.step(id), named = (step: Step) => `${step.label} (${this.whatOf(step)})`;
    if (direction !== 'undo' || !asked || asked.state !== 'done' || !first || first.id < id) return `The graph changed before the ${direction} began, so nothing was changed. Try again.`;
    return `Not undone: ${named(asked)}. A later change comes first: ${named(first)}, so nothing was changed.`;
  }
  /** Give Obsidian a moment to list a data file that has just been written. */
  private async allListed(): Promise<boolean> {
    for (let n = 0; n < 20; n++) { if (!await this.shards.arriving()) return true; await new Promise(done => window.setTimeout(done, 100)); }
    return false;
  }

  /** Write one step, and name the images whose notes it left alone. Each record is compared with its file inside the write, so a change that arrived meanwhile is seen. */
  private async take(step: Step, direction: Direction): Promise<string[]> {
    this.changes(entriesOf(step) ?? []);
    const entries = ordered(entriesOf(step) ?? [], direction), was = {state: step.state, moved: step.moved, when: step.when}, loose = interrupted(step);
    const kinds = [...new Set(entries.map(item => item.kind))], written = new Map<Kind, Map<string, Stored | undefined>>(), gone: EdgeRecord[] = [];
    const notes = new Set<string>(), left = new Map<string, StepRefused>();
    const change = (item: Entry, way: Direction, either: boolean) => (filed: Stored | undefined): Stored | undefined => {
      const {from, to} = sides(item, way);
      // An image that was never saved has its place in the grid and no record in the file.
      const now = filed ?? (item.kind === 'images' && !this.persistedImages.has(item.id) ? this.images.get(item.id) : undefined);
      if (!same(item.kind, from, now) && !(either && same(item.kind, to, now))) throw new StepRefused(this.changedSince(item, now));
      return become(to, now);
    };
    const write = async (kind: Kind, items: readonly Entry[], way: Direction, either: boolean, done: Map<string, Stored | undefined>) => this.shards.revise(kind, new Map(items.map(item => [item.id, change(item, way, either)])), done);
    this.history.mark(step, direction === 'undo' ? 'undoing' : 'redoing');
    // Kept before the first record is written, so that a stop in the middle is seen after a start.
    await this.history.flush();
    try {
      for (const kind of kinds) { if (kind === 'notes') { await this.reviseNotes(entries.filter(item => item.kind === kind), direction, loose, notes, left); if (left.size && left.size === entries.length) throw left.values().next().value!; continue; } const done = new Map<string, Stored | undefined>(); written.set(kind, done); await write(kind, entries.filter(item => item.kind === kind), direction, loose, done); }
    } catch (error) {
      // Half a step is worse than none. What was written goes back, unless it has changed again.
      try {
        await this.reviseNotes(entries.filter(item => notes.has(item.id)).reverse(), direction === 'undo' ? 'redo' : 'undo', false, new Set(), new Map());
        for (const [kind, done] of [...written].reverse()) await write(kind, entries.filter(item => item.kind === kind && done.has(item.id)), direction === 'undo' ? 'redo' : 'undo', false, new Map());
        this.history.restore(step, was);
      } catch (failure) { console.warn('Image Graph undo:', failure); await this.reread(entries); }
      throw error;
    }
    for (const [kind, done] of written) for (const [id, record] of done) {
      const now = kind === 'edges' ? this.edges.get(id) : undefined;
      if (now) gone.push(now);
      // An image follows its file in memory before its record does, so only its place is taken from here.
      const held = kind === 'images' ? this.images.get(id) : undefined, side = held ? entries.find(item => item.kind === kind && item.id === id) : undefined;
      if (record) { this.map(kind).set(id, clone(side ? become(sides(side, direction).to, held)! : record)); if (kind === 'images') this.persistedImages.add(id); }
      else { this.map(kind).delete(id); if (kind === 'images') this.persistedImages.delete(id); }
    }
    // What was left alone is no part of the step from here on, so the way back does not touch it either.
    const names = [...left.keys()].map(id => this.imageName(partsOfNoteId(id).imageId));
    if (left.size) this.history.cut(step, (entriesOf(step) ?? []).filter(item => !left.has(item.id)));
    this.history.mark(step, direction === 'undo' ? 'undone' : 'done');
    this.snapshot = undefined; this.changed();
    const touched = entries.flatMap(item => item.kind === 'edges' ? [item.before, item.after].flatMap(side => side ? endsOf(side as EdgeRecord) : []) : []);
    if (touched.length) await this.syncLinksInternal(touched, gone);
    return names;
  }

  private readonly look: Look = (kind, id) => {
    if (kind !== 'notes') return this.map(kind).get(id);
    if (this.noteSides.has(id)) return this.noteSides.get(id);
    const {imageId, key} = partsOfNoteId(id), image = this.images.get(imageId), note = image && this.noteOf(image);
    return note?.state === 'read' && Object.hasOwn(note.front, key) ? {id, key, value: note.front[key] as PropertyValue, path: note.file.path} : undefined;
  };

  /** Why a step cannot be taken as the graph is now, or nothing when it can. In doubt it cannot. */
  private refusal(step: Step, direction: Direction): Error | undefined {
    const entries = entriesOf(step), either = interrupted(step);
    if (!entries) return new StepRefused('This step of the undo history cannot be read.');
    const plan = new Map(entries.map(item => [`${item.kind} ${item.id}`, sides(item, direction).to]));
    // Obsidian's cache of a note is behind for a moment after a write. The write itself compares, and only a step it refused is asked here.
    if (entries.every(item => item.kind === 'notes')) {
      // One note as the step left it is enough: the others are then named.
      if (this.refusedNotes.has(step.id) && !entries.some(item => same('notes', sides(item, direction).from, this.look('notes', item.id)))) return new StepRefused(this.changedSince(entries[0], undefined));
      this.refusedNotes.delete(step.id); return undefined;
    }
    const imageThere = (id: string) => { const image = this.images.get(id); return image ? !image.missing : plan.get(`images ${id}`) !== undefined; };
    try {
      if (entries.some(item => item.kind === 'regions' && !sides(item, direction).to)) this.refuseWhileHidden(['edges'], 'a connection in it may end at this region.');
      for (const item of entries) {
        const {from, to} = sides(item, direction), now = this.look(item.kind, item.id), file = item.kind === 'notes' ? undefined : this.damage.file(item.kind, item.id);
        if (file) throw new DamagedFileError(file);
        if (item.kind === 'images') { if (now && !imageThere(item.id)) return new StepRefused(`The image “${this.imageName(item.id)}” is not in the vault any more.`); }
        else if (to) {
          const ends = item.kind === 'regions' ? [{imageId: (to as RegionRecord).imageId}] : [(to as EdgeRecord).source, (to as EdgeRecord).target];
          for (const end of ends as Array<{imageId: string; regionId?: string}>) {
            if (!imageThere(end.imageId)) return new StepRefused(this.images.has(end.imageId) ? `The image “${this.imageName(end.imageId)}” is not in the vault any more.` : 'An image it needs is not in the graph any more.');
            if (!end.regionId || item.loose) continue;
            const region = plan.get(`regions ${end.regionId}`) ?? this.regionOf(end.regionId);
            if ((region as RegionRecord | undefined)?.imageId !== end.imageId) return new StepRefused('A region at one end of this connection is not there any more.');
          }
        } else if (item.kind === 'regions' && [...this.edges.values()].some(edge => [edge.source, edge.target].some(end => end.regionId === item.id) && !plan.has(`edges ${edge.id}`))) {
          return new StepRefused('A connection made since then ends at this region.');
        }
        if (!same(item.kind, from, now) && !(either && same(item.kind, to, now))) return new StepRefused(this.changedSince(item, now));
      }
    } catch (error) { if (error instanceof DamagedFileError) return error; throw error; }
    return undefined;
  }
  private changedSince(item: Entry, now: Stored | NoteProperty | undefined): string {
    if (item.kind === 'notes') { const {imageId, key} = partsOfNoteId(item.id); return `The property “${key}” in the note of “${this.imageName(imageId)}” is not as this step left it. Something else changed it since then.`; }
    const noun = {images: 'image', regions: 'region', edges: 'connection'}[item.kind], name = this.nameOf((now ?? item.after ?? item.before) as Stored, item.id);
    return now ? `The ${noun} “${name}” is not as this step left it. Something else changed it since then.` : `The ${noun} “${name}” is not in the graph any more.`;
  }

  /** The things a step touched, by name. */
  private whatOf(step: Step): string {
    const entries = entriesOf(step);
    if (!entries) return 'cannot be read';
    const named = (list: readonly Entry[]) => { const first = list[0], name = this.nameOf((first.after ?? first.before) as Stored, first.id); return list.length === 1 ? name : `${name} and ${(list.length - 1).toLocaleString()} more`; };
    const regions = entries.filter(item => item.kind === 'regions'), edges = entries.filter(item => item.kind === 'edges');
    if (!regions.length) return named(entries);
    return `${named(regions)}${edges.length ? ` with ${edges.length === 1 ? 'its connection' : `its ${edges.length} connections`}` : ''}`;
  }
  private imageName(id: string): string { return baseName(this.images.get(id)?.path ?? 'unknown image'); }
  private nameOf(record: Stored | NoteProperty, id = record.id): string {
    if ('key' in record) return this.imageName(partsOfNoteId(record.id).imageId);
    if ('source' in record) return `${this.imageName(record.source.imageId)} — ${relationOf(record.properties) ?? 'related to'} · ${this.imageName(record.target.imageId)}`;
    return 'label' in record ? `${record.label || 'Region'} on ${this.imageName(record.imageId)}` : this.imageName(id);
  }

  /** How many pieces of work that somebody asked for wait for the one that runs. */
  private waiting = 0;
  private enqueue<T>(fn: () => Promise<T>, asked = true): Promise<T> { if (asked) this.waiting++; const turn = () => { if (asked) this.waiting--; return fn(); }, result = this.queue.then(turn, turn); this.queue = result.then(() => undefined, () => undefined); return result; }
  private async ensureFolder(path: string): Promise<void> { await ensureFolder(this.app, path); }
}

/** A step that cannot be taken as the graph is now. */
class StepRefused extends Error {}

/** Keep what an earlier reading had of a file that can no longer be read. The file's own answer wins. */
function keepHeld<T extends Stored>(damage: Damage, kind: Kind, held: ReadonlyMap<string, T>, read: Map<string, T>, stored: (id: string) => boolean = () => true): void {
  for (const [id, record] of held) if (!read.has(id) && stored(id) && damage.mayHold(kind, id)) read.set(id, record);
}
/** A foreign region is edited where it was drawn. Refusing here keeps every write path honest at once. */
function refuseForeign(id: string, foreign: ReadonlyMap<string, RegionRecord>, record?: RegionRecord): void { if (foreign.has(id) || (record && isForeignRegion(record))) throw new Error('This region belongs to Image Annotation. Edit or delete it there.'); }
function sameRecords(a: ReadonlyMap<string, RegionRecord>, b: ReadonlyMap<string, RegionRecord>): boolean { if (a.size !== b.size) return false; for (const [id, record] of a) { const other = b.get(id); if (!other || JSON.stringify(record) !== JSON.stringify(other)) return false; } return true; }
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function cleanProperties(properties: Record<string, unknown>): Record<string, unknown> { const result = {...properties}; for (const key of RESERVED_KEYS) delete result[key]; return result; }
/** Keep every value the panel can show and drop the rest, so one odd field is not a dead end. */
function readable(properties: Record<string, unknown>): Properties {
 const result: Properties = {};
 for (const [key, value] of Object.entries(properties)) { try { result[key] = parseProperties({[key]: value})[key]; } catch { /* shown in the note, not here */ } }
 return result;
}
/** Properties that are there and that Obsidian could not read. For two lines `---` with nothing between them it gives none too, and those are no properties. */
function unreadable({frontmatter, sections}: CachedMetadata): boolean { const first = sections?.[0]; return !frontmatter && first?.type === 'yaml' && first.position.end.line - first.position.start.line > 1; }
/** Whose note it is, from the lines as they stand, when the properties around them cannot be read. It is enough to find the note again, and nothing is written on the strength of it. */
function saidIn(text: string): Record<string, unknown> {
 const head = text.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m)?.[1] ?? '', value = (key: string) => { const found = [...head.matchAll(new RegExp(`^${key}:[ \\t]*(["']?)(.*?)\\1[ \\t]*\\r?$`, 'gm'))]; return found.length === 1 ? found[0][2] : undefined; };
 return {image_graph_id: value('image_graph_id'), image: value('image')};
}
/** Whether a note says that it is of an image, and not of this one. */
function ofAnother(front: Record<string, unknown> | null | undefined, id: string): boolean { const owner = front?.image_graph_id; return typeof owner === 'string' && owner !== id; }
function yamlScalar(value: string): string { return JSON.stringify(value); }

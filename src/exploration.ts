import type {Camera, EdgeRecord, GraphSnapshot, Point, Rect, RegionRecord} from './types';
import {idsByPath} from './catalog';
import {forceLayout} from './force-layout';
import {sheetOf, type Sheet} from './groups';
import {joinedBy, neighborhoodFrom, relationNeighborhood, tracePath, type Neighborhood, type PathStep} from './traversal';
import {fingerprint, markOf, type ImageRef, type SavedExploration, type SavedPlace} from './saved-exploration';
import {NOTHING, imageSelection, type Selection} from './selection';

/** Above this a neighbourhood is a wall rather than an answer, and the status line says so. */
export const EXPLORE_LIMIT = 150;
/** An exploration that starts with more images than this opens in groups: in a web of them no image is 40 pixels wide on a desktop. */
export const GROUPS_FROM = 40;
/** `web` places the images by their lines, and a person can arrange them. `groups` puts them in rows by what the lines say, with no limit. */
export type Arrange = 'web' | 'groups';

/** Records that a saved exploration did not show, records that say something else now, and records that are not there. */
export interface Difference {added: number; changed: number; removed: number}
/** How the graph differs from what a saved exploration showed. */
export interface News {
 /** Images that were not in it. */
 images: string[];
 connections: Difference;
 /** Regions on its images. */
 regions: Difference;
 /** Images in the vault that it showed and that nothing leads to any more. */
 apart: string[];
 /** Images it names that are not in the vault. */
 away: ImageRef[];
}

/**
 * What is on screen instead of the vault.
 *
 * The traversal, the layout and the clamp are each tested on their own. What was not tested is
 * how they are *called*: that a depth change forgets the images expanded under the old depth,
 * that a pin may not take the anchor out of the layout, that a relation has no anchor however
 * many images it joins, that the cap is one number and not three. Every defect this plugin
 * has found lived in that kind of seam, so it gets a module and a test rather than eleven
 * methods spread through a thousand-line view.
 *
 * Mutable on purpose. `positions` is the map the canvas writes into while an image is dragged,
 * and `rebuild` hands the same map back to `forceLayout` as the previous layout, so a
 * neighbourhood that grows settles from where it already was rather than springing apart.
 */
export class Exploration {
 /** The pictures it grew from: one for an image, two for a connection, any number for a
  * selection, none for a relation. */
 readonly roots: string[];
 /** Set when the whole exploration IS one relation. Null when it is a neighbourhood. */
 readonly relation: string | null;
 /** Dims the connections that do not match. Presentation only — never narrows the traversal. */
 filter = '';
 readonly expanded = new Set<string>();
 readonly pinned = new Set<string>();
 depth = 1;
 graph: Neighborhood;
 arrange: Arrange = 'web';
 /** The groups on screen, or null in a web. */
 sheet: Sheet | null = null;
 /** The places in the web. They stay while the groups are on screen. */
 private web = new Map<string, Rect>();
 /** What is on screen. The canvas writes into it in a web, and never in groups. */
 get positions(): Map<string, Rect> { return this.sheet?.positions ?? this.web; }
 /** True while the question has changed since the layout last answered it. */
 private reask = false;
 /** What a saved exploration says about images the graph does not know now. They can be on their way, so nothing of it is dropped. */
 private waiting: Pick<SavedExploration, 'starts' | 'expanded' | 'places'> = {starts: [], expanded: [], places: []};
 /** What it was opened from or saved as last, for the parts a damaged graph cannot confirm. */
 origin: SavedExploration | null = null;
 /**
  * The last place of every image that was in it and is not on screen. An image comes back: the
  * person takes one step less and then one more, undoes a deletion, or the file with its
  * connection arrives late. So nothing here is dropped, and a save writes it.
  */
 private readonly resting = new Map<string, Point>();
 /**
  * The images that had a file while it was open, or a line in its note. One whose file is gone is
  * still drawn while a connection names it, and its place is worth a line only when it is in here.
  */
 private readonly stood = new Set<string>();
 /** The path of every image it has met, for one that has left the graph. */
 private readonly names = new Map<string, string>();
 /** True when no connection has the relation any more, and it shows the connections that had it at the save. */
 renamedRelation = false;
 /** How often a person dropped images that are gone, so that it counts as a change to save. */
 private forgotten = 0;

 /** `savedCamera` is where the whole vault was looked at, or null when nobody has looked at it yet. */
 private constructor(roots: readonly string[], relation: string | null, graph: Neighborhood, readonly savedCamera: Camera | null) {
  this.roots = [...roots]; this.relation = relation; this.graph = graph;
 }

 /**
  * One picture, the two a connection joins, or every picture of a selection. Unknown ids are
  * dropped; none left is no exploration at all, because a view of nothing is not a view. More
  * than `GROUPS_FROM` images open in groups, which have no cap, unless `chosen` is the web.
  */
 static fromImages(snapshot: GraphSnapshot, imageIds: readonly string[], savedCamera: Camera | null, chosen: Arrange = 'groups'): Exploration | null {
  const known = new Set(snapshot.images.map(image => image.id));
  const asked = [...new Set(imageIds.filter(id => known.has(id)))];
  if (!asked.length) return null;
  const next = new Exploration(asked, null, neighborhoodFrom(snapshot, asked, 1, new Set()), savedCamera);
  if (chosen === 'groups' && next.graph.ids.length > GROUPS_FROM) next.arrange = 'groups';
  return next;
 }

 /**
  * Ways from one image to another, and nothing else: each way is a row, between the two images that
  * all of them join. The lines are what the graph has between these images, as everywhere.
  */
 static fromWays(snapshot: GraphSnapshot, ways: ReadonlyArray<readonly string[]>, savedCamera: Camera | null): Exploration | null {
  const known = new Set(snapshot.images.map(image => image.id)), asked = [...new Set(ways.flat())].filter(id => known.has(id));
  if (!asked.length) return null;
  const next = new Exploration(asked, null, neighborhoodFrom(snapshot, asked, 0, new Set()), savedCamera); next.depth = 0;
  for (const [id, at] of wayPlaces(ways)) if (known.has(id)) next.web.set(id, {...at, width: 1, height: 1});
  if (asked.length > EXPLORE_LIMIT) next.arrange = 'groups';
  return next;
 }

 /**
  * Everything one relation joins. There is no starting image and no hop count: a relation is
  * a shape the whole vault has, not a view from one picture. Null when it joins nothing, so
  * the caller can say so and leave the current view standing.
  */
 static fromRelation(snapshot: GraphSnapshot, relation: string, savedCamera: Camera | null, chosen: Arrange = 'groups'): Exploration | null {
  if (!relation) return null;
  const next = new Exploration([], relation, relationNeighborhood(snapshot, relation), savedCamera);
  if (chosen === 'groups' && next.graph.ids.length > GROUPS_FROM) next.arrange = 'groups';
  return next.graph.ids.length ? next : null;
 }

 /**
  * Open what a person saved, on the graph as it is now. Every image that was there keeps its
  * place, and only newcomers are laid out. Null when nothing it starts from is in the graph.
  */
 static fromSaved(snapshot: GraphSnapshot, saved: SavedExploration, savedCamera: Camera | null): Exploration | null {
  const empty: Neighborhood = {ids: [], edges: [], distances: new Map(), parents: new Map(), capped: false, beyond: 0};
  const next = new Exploration([], saved.relation, empty, savedCamera);
  next.origin = saved; next.depth = saved.depth; next.filter = saved.filter; next.arrange = saved.arrange ?? 'web';
  next.waiting = {starts: saved.relation === null ? saved.starts : [], expanded: saved.expanded, places: saved.places};
  next.rebuild(snapshot);
  return next.graph.ids.length ? next : null;
 }

 /**
  * What a person would lose, for a block in a note. An image that is not on screen now keeps its
  * line, because this device can be behind the note. `whole` is false while part of the graph
  * cannot be read: a connection that is not there is then not news at the next opening.
  */
 toSaved(snapshot: GraphSnapshot, selection: Selection, view: Rect | null, whole = true): SavedExploration {
  const paths = new Map(snapshot.images.map(image => [image.id, image.path])), missing = new Set(snapshot.images.filter(image => image.missing).map(image => image.id));
  const ref = (id: string): ImageRef => ({id, path: paths.get(id) ?? this.names.get(id) ?? id});
  const worth = (id: string) => !missing.has(id) || this.stood.has(id) || this.pinned.has(id);
  const places: SavedPlace[] = this.graph.ids.flatMap(id => { const at = this.web.get(id); return at && worth(id) ? [{...ref(id), x: at.x, y: at.y, pinned: this.pinned.has(id), ...(missing.has(id) ? {kept: true as const} : {})}] : []; });
  for (const [id, at] of this.resting) if (!this.web.has(id) && worth(id)) places.push({...ref(id), x: at.x, y: at.y, pinned: this.pinned.has(id), kept: true});
  const marks = (now: string[], before: readonly string[] | null | undefined): string[] => { const known = new Set(now.map(idOf)); return whole || !before ? now : [...now, ...before.filter(mark => !known.has(idOf(mark)))]; };
  return {
   starts: [...this.roots.map(ref), ...this.waiting.starts], relation: this.relation, depth: this.depth, filter: this.filter, ...(this.arrange === 'groups' ? {arrange: 'groups' as const} : {}),
   expanded: [...[...this.expanded].map(ref), ...this.waiting.expanded], places: [...places, ...this.waiting.places.map(place => ({...place, kept: true as const}))],
   selection: selection.kind === 'images' ? {kind: 'images', images: [...selection.ids].map(ref)} : selection.kind === 'region' ? {kind: 'region', id: selection.regionId} : selection.kind === 'edge' ? {kind: 'edge', id: selection.id} : null,
   view, seen: marks(marksOf(this.graph.edges, edgeMark), this.origin?.seen), regions: marks(marksOf(snapshot.regions.filter(region => this.positions.has(region.imageId)), regionMark), this.origin?.regions), ...(this.origin?.height === undefined ? {} : {height: this.origin.height}),
  };
 }

 /** The saved selection, as far as it is still there. */
 selectionIn(snapshot: GraphSnapshot, {selection}: SavedExploration): Selection {
  if (selection?.kind === 'images') { const find = finder(snapshot); return imageSelection(selection.images.flatMap(image => { const id = find(image); return id && this.positions.has(id) ? [id] : []; })); }
  if (selection?.kind === 'region') { const region = snapshot.regions.find(item => item.id === selection.id); return region && this.positions.has(region.imageId) ? {kind: 'region', imageId: region.imageId, regionId: region.id} : NOTHING; }
  if (selection?.kind === 'edge' && this.graph.edges.some(edge => edge.id === selection.id)) return {kind: 'edge', id: selection.id};
  return NOTHING;
 }

 /** What a person arranged, as text to compare. Where they looked, what they selected and what the graph added are not in it. */
 arrangement(): string {
  const at = (id: string) => { const place = this.web.get(id) ?? this.resting.get(id); return place ? `${id} ${Math.round(place.x * 100)} ${Math.round(place.y * 100)}` : id; };
  return JSON.stringify([...(this.arrange === 'groups' ? ['groups'] : []), this.depth, this.filter, [...this.expanded].sort(), [...this.pinned].map(at).sort(), this.forgotten]);
 }

 /** The images it still names whose files are not in the vault, as far as it can do without them. */
 gone(snapshot: GraphSnapshot): ImageRef[] {
  const there = new Set(snapshot.images.filter(image => !image.missing).map(image => image.id)), held = this.roots.some(id => there.has(id)) ? [] : this.roots;
  const shown = [...this.resting.keys(), ...this.web.keys()].filter(id => this.stood.has(id));
  const ids = new Set([...this.roots, ...this.expanded, ...this.pinned, ...shown].filter(id => !there.has(id) && !held.includes(id)));
  const refs = [...[...ids].map(id => ({id, path: this.names.get(id) ?? id})), ...this.waiting.starts, ...this.waiting.expanded, ...this.waiting.places];
  return [...new Map(refs.map(ref => [ref.id ?? ref.path, ref])).values()];
 }
 /** The person says that they do not come back. */
 forgetGone(snapshot: GraphSnapshot): void {
  const ids = this.gone(snapshot).map(ref => ref.id ?? '');
  if (!ids.length) return;
  this.waiting = {starts: [], expanded: [], places: []}; this.forgotten++;
  for (const id of ids) { this.stood.delete(id); this.expanded.delete(id); this.pinned.delete(id); this.resting.delete(id); this.web.delete(id); const at = this.roots.indexOf(id); if (at >= 0) this.roots.splice(at, 1); }
  this.rebuild(snapshot);
 }

 /**
  * What is different from the time of the save. A block that does not say what it showed gives
  * nothing to compare. `complete` is false when a part of the block cannot be read: an image can
  * then have been in the part that is missing.
  */
 news(snapshot: GraphSnapshot, saved: SavedExploration, complete = true): News {
  const find = finder(snapshot), missing = new Set(snapshot.images.filter(image => image.missing).map(image => image.id));
  const known = new Set<string>(), away = new Map<string, ImageRef>(), apart: string[] = [];
  // A save that heard it wrote `keep:` for it, so it is said once.
  const said = new Set(saved.places.filter(place => place.kept).map(place => place.id ?? place.path));
  for (const ref of [...saved.starts, ...saved.places]) {
   const id = find(ref);
   if (id) known.add(id);
   if (!id || missing.has(id)) { if (!said.has(ref.id ?? ref.path)) away.set(ref.path, ref); }
   else if (!this.positions.has(id) && !('kept' in ref) && !apart.includes(id)) apart.push(id);
  }
  return {
   // In groups a block names only the images that also have a place in the web.
   images: complete && saved.places.length && saved.arrange !== 'groups' ? this.graph.ids.filter(id => !known.has(id) && !missing.has(id)) : [],
   connections: difference(saved.seen, this.graph.edges.map(edgeMark), snapshot.edges.map(edgeMark)),
   regions: difference(saved.regions, snapshot.regions.filter(region => this.positions.has(region.imageId)).map(regionMark), snapshot.regions.map(regionMark)),
   apart, away: [...away.values()],
  };
 }

 /** Give the images that have arrived what the saved exploration says about them. */
 private welcome(snapshot: GraphSnapshot): void {
  const {starts, expanded, places} = this.waiting;
  if (!starts.length && !expanded.length && !places.length) return;
  const find = finder(snapshot);
  const left = <T extends ImageRef>(refs: readonly T[], take: (id: string, ref: T) => void): T[] => refs.filter(ref => { const id = find(ref); if (id) take(id, ref); return !id; });
  this.waiting = {
   starts: left(starts, id => { if (!this.roots.includes(id)) this.roots.push(id); }),
   expanded: left(expanded, id => this.expanded.add(id)),
   places: left(places, (id, place) => { this.stood.add(id); if (place.kept) this.resting.set(id, {x: place.x, y: place.y}); else if (!this.web.has(id)) this.web.set(id, {x: place.x, y: place.y, width: 1, height: 1}); if (place.pinned) this.pinned.add(id); }),
  };
 }

 /** The single picture a layout may anchor. Two or more roots anchor none: the set is the subject. */
 get anchor(): string | null { return this.roots.length === 1 ? this.roots[0] : null; }

 /** A relation is a subgraph, so hops mean nothing in one and the control is hidden. */
 get countsHops(): boolean { return this.relation === null; }

 /**
  * A new depth re-asks the question, so the images expanded under the old one are forgotten:
  * they were answers to it. Leaving them would make two hops show more than three did.
  */
 setDepth(depth: number): void {
  this.depth = Math.max(this.least, Math.min(3, Math.floor(Number.isFinite(depth) ? depth : 1)));
  this.expanded.clear();
  this.reask = true;
 }

 /** Several images can be looked at alone, and one alone has no lines. */
 get least(): 0 | 1 { return this.roots.length > 1 || this.depth === 0 ? 0 : 1; }

 /** Reach one hop past the depth, for this image only. A relation has no hops to reach past. */
 expand(imageId: string): void {
  if (!this.countsHops) return;
  this.expanded.add(imageId);
  this.reask = true;
 }

 /** Another arrangement of the same images. The web keeps its places meanwhile. Rebuild after it. */
 setArrange(arrange: Arrange): void { this.arrange = arrange; }

 /** A starting picture: ringed on the canvas, and never the far end of a path. */
 isRoot(imageId: string): boolean { return this.roots.includes(imageId); }
 /** Whether the canvas marks it as a start. When only the starting images are there, a mark on each of them says nothing. */
 isMarked(imageId: string): boolean { return this.depth > 0 && this.isRoot(imageId); }

 /**
  * The anchor is the subject, so it is never moved, nudged, laid out or pinned. With several
  * starting pictures none is the subject — the set is — and each of them may be arranged like
  * any other image, which is the point of exploring a selection: a smaller space to draw in.
  */
 isAnchor(imageId: string): boolean { return this.anchor === imageId; }

 /** Hold an image where it is. The anchor is already held, so it never takes a pin. */
 togglePin(imageId: string): void {
  if (this.isAnchor(imageId)) return;
  if (!this.pinned.delete(imageId)) this.pinned.add(imageId);
 }

 /** Whoever drags an image has placed it, and a placed image keeps its place. */
 pin(imageId: string): void { if (!this.isAnchor(imageId)) this.pinned.add(imageId); }

 /** The shortest path from whichever starting picture reached an image. Empty for a starting
  * picture, an image no root reached, and a relation, which has no paths. */
 pathTo(imageId: string): PathStep[] {
  return this.isRoot(imageId) ? [] : tracePath(null, imageId, this.graph);
 }

 /**
  * Recompute the graph and lay it out again.
  *
  * What may move depends on why. After a change to the question — depth, an expansion — every
  * unpinned image settles again from where it was. Otherwise the vault changed underneath, and
  * that is no reason to move anything the owner can see: every image that has a place keeps
  * it, and only newcomers are placed. So drawing a connection while exploring moves nothing,
  * and a rebuild that adds nothing costs nothing.
  *
  * The filter is deliberately not passed to the traversal: dimming is what it does, and a
  * filtered traversal would drop the context that makes a dimmed connection mean anything.
  */
 rebuild(snapshot: GraphSnapshot): void {
  this.welcome(snapshot);
  for (const image of snapshot.images) { this.names.set(image.id, image.path); if (!image.missing) this.stood.add(image.id); }
  // At the limit, what a person placed stays. The rest of what is on screen stays too, unless they asked another question.
  const prefer = [...this.pinned, ...(this.reask ? [] : this.web.keys())], limit = this.arrange === 'groups' ? Number.POSITIVE_INFINITY : EXPLORE_LIMIT;
  this.graph = this.relation !== null
   ? this.related(snapshot, this.relation, limit, prefer)
   : neighborhoodFrom(snapshot, this.roots, this.depth, this.expanded, limit, prefer);
  for (const [id, {x, y}] of this.web) this.resting.set(id, {x, y});
  if (this.arrange === 'groups') {
   // The web is laid out when somebody looks at it. A question that changed meanwhile is still changed then.
   const here = new Set(this.graph.ids); for (const id of [...this.web.keys()]) if (!here.has(id)) this.web.delete(id);
   this.sheet = sheetOf(snapshot.images, this.graph, this.anchor, this.renamedRelation ? '' : this.relation); return;
  }
  this.sheet = null;
  for (const id of this.graph.ids) { const rest = this.resting.get(id); if (rest && !this.web.has(id)) this.web.set(id, {...rest, width: 1, height: 1}); }
  const held = this.reask ? new Set(this.pinned) : new Set([...this.pinned, ...this.web.keys()]);
  this.web = forceLayout(snapshot.images, this.graph, this.anchor, held, this.web);
  this.reask = false;
 }

 /** The relation, or the connections that had it at the save when it has another name everywhere now. */
 private related(snapshot: GraphSnapshot, relation: string, limit: number, prefer: string[]): Neighborhood {
  const graph = relationNeighborhood(snapshot, relation, limit, prefer), had = new Set(this.origin?.seen?.map(idOf));
  this.renamedRelation = !graph.ids.length && snapshot.edges.some(edge => had.has(fingerprint(edge.id)));
  return this.renamedRelation ? joinedBy(snapshot, edge => had.has(fingerprint(edge.id)), limit, prefer) : graph;
 }
}

/** From one corner of an image to the same corner of the next, with room for the word of a line between them. */
const WAY_PITCH = {x: 460, y: 560}, WAY_WIDE = 8;
/** Where the images of some ways stand: the first and the last image at the two ends, and each way in rows of its own between them. */
export function wayPlaces(ways: ReadonlyArray<readonly string[]>): Map<string, Point> {
 const places = new Map<string, Point>(), wide = Math.min(WAY_WIDE, Math.max(0, ...ways.map(way => way.length - 2))); let row = 0;
 for (const way of ways) {
  const between = way.slice(1, -1), across = Math.min(WAY_WIDE, between.length), indent = (wide - across) / 2;
  for (const [n, id] of between.entries()) places.set(id, {x: (1 + indent + n % WAY_WIDE) * WAY_PITCH.x, y: (row + Math.floor(n / WAY_WIDE)) * WAY_PITCH.y});
  row += Math.max(1, Math.ceil(between.length / WAY_WIDE));
 }
 const first = ways[0]?.[0], last = ways[0]?.at(-1), middle = (row - 1) / 2 * WAY_PITCH.y;
 if (first !== undefined && last !== undefined) { places.set(first, {x: 0, y: middle}); places.set(last, {x: (1 + wide) * WAY_PITCH.x, y: middle}); }
 return places;
}

/** The first half of a mark is which record it is, the second half what the record says. */
const idOf = (mark: string): string => mark.slice(0, 8);
const edgeMark = ({id, source, target, direction, properties}: EdgeRecord): string => markOf(id, {source, target, direction, properties});
const regionMark = ({id, imageId, label, shape, properties}: RegionRecord): string => markOf(id, {imageId, label, shape, properties});
/** Above this many, a mark says only which record it is. The note stays readable, and new and missing ones can still be counted. */
const FULL_MARKS = 1000;
const marksOf = <T extends {id: string}>(records: readonly T[], mark: (record: T) => string): string[] => records.map(record => records.length > FULL_MARKS ? fingerprint(record.id) : mark(record));
/** `shown` is what is on screen, `all` the whole graph: a record that is only out of sight is not gone. */
function difference(before: readonly string[] | null, shown: readonly string[], all: readonly string[]): Difference {
 if (!before) return {added: 0, changed: 0, removed: 0};
 const now = new Map(all.map(mark => [idOf(mark), mark])), was = new Set(before.map(idOf));
 return {
  added: shown.filter(mark => !was.has(idOf(mark))).length,
  changed: before.filter(mark => { const at = now.get(idOf(mark)); return at !== undefined && mark.length > 8 && at !== mark; }).length,
  removed: before.filter(mark => !now.has(idOf(mark))).length,
 };
}

/** The image a reference names: by its id, or by its path when no image has the id. */
function finder(snapshot: GraphSnapshot): (ref: ImageRef) => string | undefined {
 const ids = new Set(snapshot.images.map(image => image.id)), byPath = idsByPath(snapshot.images);
 return ref => ref.id !== undefined && ids.has(ref.id) ? ref.id : byPath.get(ref.path);
}

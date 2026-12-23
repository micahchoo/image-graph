// Which images a question reaches: breadth-first from one or several roots, or every image one
// relation joins. Pure over a snapshot. One of the four modules graph.ts held until 2026-09-21.

import type {EdgeRecord, ImageRecord} from './types';
import {relationOf} from './properties';

export interface Neighborhood {
 ids: string[];
 edges: EdgeRecord[];
 distances: Map<string, number>;
 parents: Map<string, {imageId: string; edge: EdgeRecord}>;
 capped: boolean;
 /** How many images the question reaches that the limit leaves out. */
 beyond: number;
}

/**
 * Which images stay when a question reaches more than can be shown. The starting images come first,
 * then the ones in `prefer`, each with the images on its path, because an image without its path
 * hangs in the air. The rest is the nearest. `ids` is in the order of the traversal, so a parent
 * always stands before its child.
 */
function within(limit: number, ids: string[], parents: ReadonlyMap<string, {imageId: string}>, roots: number, prefer: Iterable<string>): string[] {
 if (ids.length <= limit) return ids;
 const reached = new Set(ids), chosen = new Set(ids.slice(0, Math.min(roots, limit)));
 for (const id of prefer) {
  if (chosen.size >= limit) break;
  const path: string[] = [];
  for (let at: string | undefined = reached.has(id) ? id : undefined; at !== undefined && !chosen.has(at); at = parents.get(at)?.imageId) path.push(at);
  if (chosen.size + path.length <= limit) for (const step of path) chosen.add(step);
 }
 for (const id of ids) { if (chosen.size >= limit) break; const parent = parents.get(id); if (!parent || chosen.has(parent.imageId)) chosen.add(id); }
 return ids.filter(id => chosen.has(id));
}

/**
 * The order connections are followed in. The order they were read in changes with every save and
 * between devices, and it decides which path of two equal ones is shown and which images are left
 * out at the limit. The same graph must give the same answer.
 */
const byId = (a: EdgeRecord, b: EdgeRecord): number => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

function endpoints(edge: EdgeRecord): string[] {
 return [edge.source.imageId, edge.target.imageId];
}

/** Breadth-first image traversal. Edge direction is deliberately ignored for exploration. */
export function neighborhood(snapshot: {images: ImageRecord[]; edges: EdgeRecord[]}, rootId: string, depth: number, expanded: Set<string>, limit = Number.POSITIVE_INFINITY): Neighborhood {
 return neighborhoodFrom(snapshot, [rootId], depth, expanded, limit);
}

/**
 * The same traversal from several starting images at once.
 *
 * Choosing a connection means choosing the two pictures it joins — a line drawn across the
 * whole vault is a thing a person points at, and what they want is both of its ends in
 * context, not every other line that shares its relation.
 *
 * No relation filter: a relation is shown by dimming the others (`presentation.ts`), and a
 * traversal that dropped them would drop the context the dimming needs. One relation on its
 * own is `relationNeighborhood`.
 */
export function neighborhoodFrom(snapshot: {images: ImageRecord[]; edges: EdgeRecord[]}, rootIds: readonly string[], depth: number, expanded: Set<string>, limit = Number.POSITIVE_INFINITY, prefer: Iterable<string> = []): Neighborhood {
 const maxDepth = Math.max(0, Math.floor(depth));
 const reached: string[] = [];
 const distances = new Map<string, number>();
 const parents = new Map<string, {imageId: string; edge: EdgeRecord}>();
 const edgesByImage = new Map<string, EdgeRecord[]>();
 const imageIds = new Set(snapshot.images.map((image) => image.id));
 for (const edge of snapshot.edges) {
  const [a, b] = endpoints(edge);
  if (!imageIds.has(a) || !imageIds.has(b)) continue;
  (edgesByImage.get(a) ?? (edgesByImage.set(a, []), edgesByImage.get(a)!)).push(edge);
  if (b !== a) (edgesByImage.get(b) ?? (edgesByImage.set(b, []), edgesByImage.get(b)!)).push(edge);
 }
 const roots = rootIds.filter((id) => imageIds.has(id));
 if (!roots.length) return {ids: [], edges: [], distances, parents, capped: false, beyond: 0};
 // The cap counts starting images too: a selection of every picture in the vault is a wall
 // as much as a neighbourhood that size, and it says so the same way.
 for (const id of roots) {
  if (distances.has(id)) continue;
  distances.set(id, 0); reached.push(id);
 }
 const starts = reached.length;
 for (let at = 0; at < reached.length; at++) {
  const current = reached[at];
  const distance = distances.get(current)!;
  if (distance >= maxDepth && !expanded.has(current)) continue;
  for (const edge of (edgesByImage.get(current) ?? []).sort(byId)) {
   const other = edge.source.imageId === current ? edge.target.imageId : edge.source.imageId;
   if (distances.has(other)) continue;
   distances.set(other, distance + 1);
   parents.set(other, {imageId: current, edge});
   reached.push(other);
  }
 }
 const ids = within(limit, reached, parents, starts, prefer), included = new Set(ids), beyond = reached.length - ids.length;
 if (beyond) for (const id of reached) if (!included.has(id)) { distances.delete(id); parents.delete(id); }
 const resultEdges = snapshot.edges.filter((edge) => included.has(edge.source.imageId) && included.has(edge.target.imageId));
 return {ids, edges: resultEdges, distances, parents, capped: beyond > 0, beyond};
}

/**
 * Every image an edge of this relation touches, and those edges.
 *
 * A relation has no root. It is a subgraph of the whole vault rather than the neighbourhood of
 * one picture, so there are no hops to count and nothing to anchor: `distances` is 0 for every
 * image and `parents` is empty, which is what tells `forceLayout` to lay it out as a graph.
 */
export function relationNeighborhood(snapshot: {images: ImageRecord[]; edges: EdgeRecord[]}, relation: string, limit = Number.POSITIVE_INFINITY, prefer: Iterable<string> = []): Neighborhood {
 return joinedBy(snapshot, edge => (relationOf(edge.properties) ?? '') === relation, limit, prefer);
}
/** Every image that one of these connections touches, and the connections. */
export function joinedBy(snapshot: {images: ImageRecord[]; edges: EdgeRecord[]}, wanted: (edge: EdgeRecord) => boolean, limit = Number.POSITIVE_INFINITY, prefer: Iterable<string> = []): Neighborhood {
 const imageIds = new Set(snapshot.images.map((image) => image.id));
 const reached = new Set<string>(), joining = snapshot.edges.filter(wanted).sort(byId);
 for (const edge of joining) {
  const [a, b] = endpoints(edge);
  if (!imageIds.has(a) || !imageIds.has(b)) continue;
  reached.add(a); reached.add(b);
 }
 const ids = within(limit, [...reached], new Map(), 0, prefer), included = new Set(ids), distances = new Map(ids.map(id => [id, 0])), beyond = reached.size - ids.length;
 const edges = snapshot.edges.filter((edge) => wanted(edge) && included.has(edge.source.imageId) && included.has(edge.target.imageId));
 return {ids, edges, distances, parents: new Map(), capped: beyond > 0, beyond};
}

/** Every relation the vault uses, in the order a list should show them. */
export function relationNames(snapshot: {edges: EdgeRecord[]}): string[] {
 return [...new Set(snapshot.edges.map((edge) => relationOf(edge.properties) ?? '').filter(Boolean))].sort();
}

export interface PathStep {from: string; to: string; edge: EdgeRecord}

/**
 * The shortest path the traversal found to `targetId`: back up the parent chain to `rootId`,
 * or, given null, to whichever starting image the chain ends at. Empty when the chain does not
 * reach a root — an image reached by no traversal, or a relation, which has no parents.
 */
export function tracePath(rootId: string | null, targetId: string, neighborhood: Neighborhood): PathStep[] {
 const path: PathStep[] = [];
 let current = targetId;
 const seen = new Set<string>();
 while (rootId === null ? neighborhood.distances.get(current) !== 0 : current !== rootId) {
  if (seen.has(current)) return [];
  seen.add(current);
  const parent = neighborhood.parents.get(current);
  if (!parent) return [];
  path.push({from: parent.imageId, to: current, edge: parent.edge});
  current = parent.imageId;
 }
 return path.reverse();
}

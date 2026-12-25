# Image Graph implementation contracts

These are the module boundaries the production code holds to. Drawing and hit
detection are plain canvas work: no OpenSeadragon, no Annotorious.

Shared types live in `src/types.ts`. Treat every signature below as a contract;
changing one means changing its consumers in the same pass.

Roles (src/types.ts) — GraphData, GraphEdits, GraphRepair, ImageAssets, BackgroundJobs, VaultDoors, AnnotationBridge:
- GraphHost is their union, so the plugin implements one thing; a collaborator takes only the role it needs and is handed a stub in a test.
- Split because a single 33-member interface had come to mirror the plugin's public surface rather than the workspace's need: imageUrl, resumeJobs and updateImage were on it although nothing across the seam called them.

Canvas renderer src/canvas-renderer.ts exports CanvasRenderer, FrameState and Palette:
- One frame of the live canvas. Everything it draws comes from the GraphScene it is handed and the FrameState of that frame; it owns only its caches — the tile mosaic and the version that invalidates it.
- Reads no DOM but the document it makes a detached canvas in, so tests/fake-canvas.ts drives it and reads back the calls.
- The richer sibling of render.ts#renderScene (still images for note embeds and PNG export). The two agree on culling, palette and captions because both read geometry.ts and presentation.ts; they part company over caching, hover, drafts and routed connections, which only a live canvas has.
- A connection is only NAMED when it is relevant — selected, hovered, on the traced path, or matching the filter. Every connection is still drawn.

Catalog module src/catalog.ts exports nextCatalog, isCatalogImage, stableId and freeId (the id of a new picture whose stableId a renamed picture has; outside the store ask `store.idAt(path)`):
- Pure. The whole-vault layout is derived, not stored: one record per image file, each as wide as its own picture, wrapped into rows in path order.
- A placed image keeps its position and takes no slot in the rows. A record whose file has gone is marked missing, never dropped. An id is a function of the path.

Scene module src/scene.ts exports GraphScene, Hit, ROUTE_LIMIT and REACH:
- What is on screen, where it is, and what is under a point. NOT where we are looking — that is the camera, deliberately elsewhere.
- Takes `Pick<GraphData,'getSnapshot'>`, so it needs no DOM and no Obsidian and is driven directly by tests/scene.test.ts.
- Owns the routed polylines, because route() answers what a connection is drawn along and hit() must measure that same polyline. Keeping them apart is how a click came to select empty canvas beside a line and refuse the line itself.
- view.ts holds one GraphScene and delegates; it keeps the camera, the drag, the drawing and the chrome.

Shards module src/shards.ts exports ShardStore, readShard, DamagedFile, DamagedFileError, shardIndex, shardPath, parseShardName, validateRecord:
- The only place that knows the on-disk format. GraphStore above it deals in records and never in paths, JSON or versions.
- A record's id decides its shard, so nothing renumbers anything. Writes go through vault.process, so two writes on one shard merge rather than one losing.
- validateRecord is liberal on read and strict on write: a hand-edited field must not cost the record.
- readShard never throws. It returns the usable records, the unread ones with their raw value, and the problem. A write puts unread records back as they were; a file that is not a whole shard is closed and every write to it throws DamagedFileError.
- A file seen in this session, or named by a waiting rename, that is absent is damage too (`gone`). A write to it is refused, because a new file with one record would make the others look deleted.
- A text with U+FFFD is checked against its bytes (src/exact.ts), on read and inside each write. Bytes that are not UTF-8 close the file.
- What sort() makes safe for the plugin it makes safe on a copy; `items` stays raw, and a write puts the raw value back.
- check(kind, ids) asks the files before a change that touches several. repair() is the only write over damage: bytes copied, copy read back, then the file rewritten.

Damage module src/damage.ts exports Damage, describeFile, lostConnections, readLink, linkKey:
- Pure. One rule: a record that is absent because it could not be read is not a record that does not exist. A new write, removal or background pass in store.ts asks Damage first, through assertSavable or refuseWhileHidden.
- main.ts#reconcile runs note migration and link sync only when no file is damaged. On an app start it waits for onLayoutReady: before that Obsidian has listed no files.
- No pass removes a note link because no record explains it. Only the connections a change removes (`gone` in syncLinksInternal) lose their links, and `dropLostLinks` after a repair the owner asked for.
- A link in a note is compared by image id, direction and relation (readLink), because Obsidian can shorten or move its target.

History module src/history.ts exports History, Entry, Step, Shelf, and the pure rules same, become, standing and describeWhen:
- A step holds each record it touched on both sides. Of an image it holds the place only, so an undo cannot take back a rename or a companion note.
- GraphStore.record keeps the step before the first record is written and marks it after the last. A step found unmarked was interrupted, and the records say how far it came. A new person-made change goes through record; one the plugin makes by itself does not.
- Every travel compares each record with its file inside the write (ShardStore.revise). A mismatch refuses the whole step and puts back what was written. This comparison, not the place where the history is stored, is what keeps an undo from writing over another device.
- GraphStore.press reads the data files and the shelf again before it decides, because a watcher tells of a synced file late. It waits for a file that is on the disk and not yet listed by Obsidian. main.ts holds presses until the first reading after onLayoutReady.
- Steps made in this session are known by id, not by the clock. `moved` is an order and `when` is a time.
- The plugin's own write of the grid (GraphStore.writeGrid) keeps a place that the file has, so it cannot break a step or lose a move.
- A refused step keeps its place. It is explained once, then passed over while it stays refused.

Undo shelf module src/undo-shelf.ts exports DeviceShelf:
- One IndexedDB database per vault and device, named by Obsidian's vault id. Not the vault or data.json, which sync; not localStorage, which is written seconds late.
- `History.finish` does not wait for the shelf, because a slow disk would keep the next value out of its note. On quit, main.ts waits for the notes and the shelf.
- A step that changed a value of a note is stored with the kind `property`, which 0.7.0 does not know. So 0.7.0 refuses it whole and does not undo a part of it.
- A database or a row that cannot be read is reported and left as it is. The history then goes on in memory.

Renames module src/renames.ts exports PendingRenames:
- Renames made while an image record could not be read, kept in the vault and applied to the record when its file is restored. An entry leaves only when its record was read from its file and saved. A list that cannot be read is never written over: a second file is used.

Storage module src/store.ts exports GraphStore:
- constructor(app: App, changed: () => void)
- load(): Promise<void>; refreshCatalog(): Promise<void>; getSnapshot(): GraphSnapshot
- upsertImage(image: ImageRecord): Promise<void>
- upsertRegion(region: RegionRecord): Promise<void>; removeRegion(id: string): Promise<void>
- upsertEdge(edge: EdgeRecord): Promise<void>; removeEdge(id: string): Promise<void>
- ensureCompanion(imageId: string): Promise<TFile>
- readMetadata(imageId: string): Promise<Properties>; writeMetadata(imageId: string, properties: Properties): Promise<void>
- renamePath(oldPath: string, newPath: string): Promise<void>
- flush(): Promise<void>

The graph is five pure modules (one file, graph.ts, until 2026-09-21; none imports obsidian):
- src/traversal.ts — neighborhood(snapshot, rootId, depth, expanded: Set<string>, limit?: number): Neighborhood — no relation filter; one relation is relationNeighborhood, and dimming is presentation.ts. Neighborhood has ids: string[], edges: EdgeRecord[], distances: Map<string,number>, parents: Map<string,{imageId:string;edge:EdgeRecord}>, capped: boolean. tracePath(rootId, targetId, neighborhood): Array<{from:string;to:string;edge:EdgeRecord}>. relationNames(snapshot).
- src/force-layout.ts — forceLayout(images: ImageRecord[], neighborhood, rootId, pinned: Set<string>, previous: Map<string,Rect>): Map<string,Rect>; hopRadii.
- src/groups.ts — sheetOf(images, neighborhood, start): Sheet, the groups with a place for each image; groupTitle, sheetText and tiesText are every word about them, and tiesOf counts what one image is connected with. The words about bright images take the set that the canvas draws with (`lit` in the view), so the two cannot differ. A group is a chain of connections or a shared label, and never a guess. group-titles.ts draws frames and titles for the canvas and for the still renderer.
- src/edge-endpoints.ts — endpointPosition(endpoint: Endpoint, images: Map<string,Rect>, regions: Map<string,RegionRecord>): Point; edgeEndpoints(edge, images, regions): boundary-clipped source and target points for drawing and hit detection.
- src/region-shape.ts — parseRegionShape, regionHandles, resizeRegion, containsRegion(point: Point, shape: RegionShape): boolean (point normalized to image).
- relationOf(properties) lives in properties.ts with the rest of what a property may hold; parseProperties is the only reader of a property value.
- One Palette (presentation.ts) serves the live canvas and the still renderer, with the theme's font; ROUTE_LIMIT and ROUTE_MIN_SCALE are routing.ts's.

Exploration module src/exploration.ts exports Exploration and EXPLORE_LIMIT:
- Exploration.fromImages(snapshot, imageIds, savedCamera, chosen?) and .fromRelation(snapshot, relation, savedCamera, chosen?) return null rather than an empty view.
- anchor is the one starting picture; two or more roots, or a relation, anchor nothing. countsHops is false for a relation.
- isRoot is a starting picture (ringed, never a path's far end); isAnchor is the one image never moved or pinned. togglePin and pin refuse only the anchor.
- setDepth clamps to 1..3 and clears expanded; expand is a no-op for a relation. Both mark the question changed.
- rebuild(snapshot) recomputes the graph and the layout. After a changed question every unpinned image settles again from where it was; otherwise every placed image is held and only newcomers are placed, so a vault change moves nothing.
- pathTo(imageId) traces back to whichever root reached the image. In a web the traversal caps starting images along with the rest.
- filter dims connections and never reaches the traversal. EXPLORE_LIMIT is the one cap of a web, and the status text reads it.
- arrange is `web` or `groups`; more than GROUPS_FROM images at the start open in groups, unless `chosen` is `web`: the view keeps on the device which one the person selected last. sheet is what groups.ts made of the graph, or null in a web. positions reads the sheet or the places of the web, which stay while the groups are on screen; nothing writes into a sheet.
- New exploration behaviour goes here, not in the view. The view keeps the camera, the selection and the two select elements.

Gestures module src/gestures.ts exports Mode, DRAG_THRESHOLD, movedEnough, pressIntent, dragBecomes, pinchFrom and pinchStep:
- A press is ambiguous until it moves. pressIntent says what it arms (marquee, handle, plain); dragBecomes says what it turns into once it passes DRAG_THRESHOLD.
- dragBecomes is total: `pan` is the answer to everything unclaimed, because an unrecognised drag on a map must move the map rather than do nothing. A connection cannot be dragged, so a press on one pans.
- Mode lives here, not in view.ts: what a drag means is the gesture's question.
- pinchStep reports the spread and the slide together, because fingers do both at once, and zooms about the previous centre so the two do not fight.
- Decisions only: no DOM, no camera, no records. view.ts does the effects.

Camera module src/camera.ts exports toWorld, toScreen, viewportRect, zoomAt, scrollBy, fitBox, boxAround, scrollIntoView, wheelGesture and spansViewport:
- Every function is pure and returns a new Camera; nothing here mutates the one it is given. Screen coordinates are relative to the canvas, never the client — only the caller knows where the element is.
- zoomAt holds the world point under `at` fixed, including when the scale clamps. That fixed point is the contract.
- fitBox is the one answer to "what camera shows this box". embed.ts#fitCamera is the same call with a block's padding and zoom limits; the workspace passes its own.
- boxAround makes the symmetric box an anchored neighbourhood needs, so a fit keeps the starting picture centred without pushing half the graph off screen.
- wheelGesture takes WheelInput as data, not a DOM event: deltaMode 1 is lines and 2 is screens, ctrl or meta zooms, shift pans a one-axis wheel sideways.
- spansViewport is written out rather than built from boundsOf: it runs once per connection per frame and must allocate nothing.
- view.ts holds the Camera and the element; it asks this module for every value it puts there.

Folders module src/folders.ts exports ensureFolder, THUMBNAILS_ROOT, EXPORTS_ROOT and DATA_ROOT:
- ensureFolder(app, path) is the only caller of vault.createFolder. It makes every missing parent and treats a lost race as success, because the folder is there either way; a folder still missing afterwards is a real failure and throws.
- Every plugin folder is named here or in links.ts (PLUGIN_ROOT, NOTES_ROOT, EXTRACTED_ROOT). main.ts#scheduleRefresh matches vault changes against those names, not against literals, so a renamed folder cannot silently stop being watched.
- OLD_NOTES_ROOT stays a literal on purpose: it names where an older version filed notes and must never follow a rename.

Geometry module src/geometry.ts exports overlaps, onScreen and boundsOf:
- The single answer to "do these share area", "does this reach the viewport" and "what box holds these".
- The canvas, the note embed, the PNG export and the still renderer must agree, or an export shows what the view culled.
- view.ts#spans keeps its own union test on purpose: it runs per edge per frame and must allocate nothing.

Extraction module src/extraction.ts exports findExtractionPosition, regionCrop and MAX_EXTRACT_SIDE:
- regionCrop(shape, naturalWidth, naturalHeight, maxSide?) is the whole rule: bound a polygon by its corners, hold the crop inside the picture, refuse a region with no area, cap the longer side.
- findExtractionPosition places the result on the 40px grid, clear of every other image.
- extractionPath(label, parentPath, exists) names the file `<label> · <source>.png` under `_Image Graph/Extracted/`, numbering past a taken name.

Annotations module src/annotations.ts exports readAnnotationIndex, annotationRegionId, annotationId, isForeignRegion and annotationPlugin:
- readAnnotationIndex(text, imageIdByPath) turns Image Annotation's `index.json` into RegionRecords with `origin: 'image-annotation'` and `ia-` ids, plus each region's note (`notePath`) and per-image sources. A region whose image is not catalogued is skipped and counted; a malformed record is skipped; a file that is not an index throws.
- GraphStore.setForeignRegions holds them beside its own; upsertRegion and removeRegion refuse a foreign id; nothing foreign is written to a shard or the history. removeDanglingRegionEdges is the undoable way out when Image Annotation deletes a region.
- annotationPlugin(app) finds the loaded plugin instance by duck-typing openRegion and openImage, at click time only. Absent means no menu item.
- links.ts#annotationLinks and #regionNoteLink produce the `annotations` property (reserved) and the extracted companion's `region_note`. links.ts#companionStem names a new companion so it never reads as its source note. syncAnnotationLinks writes into companions that already exist and never creates one.

Export module src/export.ts exports GraphExporter:
- constructor(app: App)
- canvas(snapshot: GraphSnapshot, frame: ViewFrame): Promise<TFile>
- visual(snapshot: GraphSnapshot, frame: ViewFrame, source?: HTMLCanvasElement): Promise<TFile>

Selection module src/selection.ts exports Selection and its transitions:
- Selection = none | images | region | edge. A region carries its image; an edge carries none.
- selectTarget/prune/keepImages/imageSelection/selectedImages are pure; the view holds one Selection and one cached image set.
- Never add a second selection field. The two defects this replaced were both a disagreement between parallel fields.

Describe modules:
- src/describing.ts is pure. `planOf` turns the typed text and the images in hand into the changes of the notes. The sentence, the text on the images and the write come from that one plan.
- src/describe-bar.ts keeps the property, the typed text, and the images it is about. A text that leaves the field without being written becomes a row of `Drafts`, which carries its own property and images. Never take them from the bar at a later moment. `staysWith` decides whether text stays in the field.
- src/drafts.ts is the list of what is in no note yet. It belongs to the plugin, and each bar watches it. A row goes in before its write starts and leaves for the images whose notes have the value (`end`). The stored list is read before the first write to it, or that write would erase it. A row that goes by itself keeps its place for three seconds and while the pointer is in the list. After a load every row is `left`: nothing is written that a person did not see.
- The end of a write moves nothing: a person can be typing on another image. Obsidian's cache is behind the disk after a write, so `written` answers until the cache says the same.
- store.ts#changeProperty: each change names the value that the person saw (`before`), and the comparison is made inside `vault.process`. Never fill `before` from the note at the moment of the write.
- A note that was found under another name (`followed`) keeps its old place in the record until a change of its image. Mark each new way of writing about an image with `changing`; `mutate` then calls keepMoved, which corrects the links in the other notes first and the record last, so that the app can stop anywhere.
- While `followed` has the image, its first note wins again as soon as it is there (`firstNotesBack`). Before you write in a note, call `certainNotes`: it finds the note, and refuses when only a sync's copy of it is there (`looksLikeCopy`). No timer decides this.
- `tests/owners.test.ts` has a small model of which picture owns which words, with random renames, deletes, copies and starts. Run it with more seeds after a change in `nextCatalog`, `renamePath` or `findMovedNotes`: `SEEDS=3000 npx vitest run tests/owners.test.ts`.
- src/note-property.ts and src/note-text.ts change lines and never write a note anew. A step of the history keeps the lines as they stood (`lines`), so that undo gives the same bytes. Steps of 0.7.0 have none and still work.

Spatial module src/spatial.ts exports SpatialIndex(order, positions):
- query(rect) and at(point) answer in paint order; the renderer, region drawing and endpointAt all read it.
- Three paths by window size: whole layout returns the id list, most of the grid runs one scan, a small window walks buckets.
- Rebuilt only when the id list or position map changes identity, or view.ts#indexVersion is bumped for an in-place move.

Search modules, each without a view except the panel:
- src/words.ts decides when two texts are the same (keyOf), what a typed word matches (plain), and what has an order (measureOf). No other module compares values.
- src/facts.ts reads a snapshot and the notes into Facts, in steps. src/question.ts answers a Question from Facts and knows nothing of Obsidian. A part of a saved question that cannot be read throws; dropping it in silence would find too much.
- src/find-index.ts holds one Facts for all panes and embeds. It is counted: the last user that leaves releases it. Slices take at most 6 ms, and the old Facts answer until the new ones are whole.
- src/find-state.ts holds what a person did in the panel, as data (`FindState`). Each key and click is a function from one state to the next. `look(facts, state)` gives everything the panel shows: the conditions, the answer, each count and each sentence. A new count or sentence belongs in `look`, or in src/find-news.ts for the one about the last save. Do not keep one in the panel: it would soon be about another moment.
- `meaning` and `sameQuestion` in src/question.ts decide when two conditions or questions are the same. `sentence` and `describe` are for a person: they cut long values and say “A, B or 2 more”. Never compare those.
- `FindIndex.late` is true when the facts were read while Obsidian still read notes. Obsidian gives no public number of notes to read, so main.ts looks at `inProgressTaskCount`; without it `late` is false. The event `resolved` ends it.
- `keepState` in src/view.ts compares everything that `getState` keeps. A new part of the state goes into both, or a restart brings an old one back.
- src/find-panel.ts draws one `look`, and keeps only the active row, the scroll and the focus. It changes nothing in the vault; view.ts acts through FindHooks.
- tests/find-acts.ts does random acts and judges the screen. Its judge uses no code of the plugin. tests/find-state.test.ts runs it on the state.
- The renderer dims through FrameState.found only.

Properties of a note: src/note-text.ts changes the lines of one property and checks the result by parsing it. Never call `processFrontMatter`: it writes every property again, so remarks, quotes and bytes that are not UTF-8 are lost. In store.ts, `reviseNote` is the one way to change a note that exists; it writes nothing when nothing changes, and leaves and names a note that it cannot read for certain.

Many properties: src/note-property.ts adds one property or takes it out, with note-text.ts. store.ts#addProperty and history kind `notes` are the only users.
- A step keeps the text of the added property, not the note. Undo compares the property as it stands in each note, leaves and names the ones that differ, and cuts them out of the step. A step that was stopped is cut to what was done.
- Undo never deletes a note.

Ways between two images:
- src/ways.ts is pure. `Net` is the graph at one snapshot; `ways` answers from lines, `guesses` also from clues, and `reach` counts what the lines lead to. One search does all: the fewest guesses, then the fewest steps, then the dullness, then the number of the image. It starts from the smaller id, so both orders give one answer.
- Each next way is a new search without the images between of the ways before. This is what makes “each other way goes past an image of these” true. A change of the search must keep tests/ways.test.ts, which compares it with a slow walk of every way (`SEED=5 npx vitest run tests/ways.test.ts`).
- src/ways-text.ts has every sentence. “No line joins them” may only be said when no data file is damaged.
- src/ways-modal.ts draws, and only the button of a guess writes. A guess never goes into the graph, also not in Show in the graph.
- `Exploration.fromWays` is an exploration with depth 0, which any exploration from several images can have.

Ids of images: catalog.ts#stableId reads one half of an emoji, so some paths have one hash. Never repair the hash, because the ids are in the data of people. A refusal keeps only ids, so store.ts#fileKeptById writes a record for the image before the refusal is written, and the record holds the id at its picture. At a start it does so only for what this device refused itself (`Refusals.own`). Never write records at a start for any other reason: a device whose data has not come yet makes a newer file, and a sync then replaces the full one with it.

src/open-note.ts#openNote is the only caller of `openLinkText`, because Obsidian makes an empty file for a link that leads to none.

Shortcuts module src/shortcuts.ts exports Command, commandFor, swallows and SHORTCUTS:
- commandFor maps a KeyboardEvent to a Command; view.ts#obey switches over it exhaustively, so a new Command must be handled.
- SHORTCUTS is the `?` panel. A new key needs a row there as well as a branch in obey.

View module src/view.ts exports VIEW_TYPE = 'image-graph-view' and ImageGraphView extends ItemView:
- constructor(leaf: WorkspaceLeaf, host: GraphHost)
- focusImage(imageId: string): void
- exploreImage(imageId: string): void; exploreImages(imageIds): every picture of a selection, none anchored
- all edits via GraphHost; subscribe/unsubscribe lifecycle managed
- Keyboard/context actions, mobile tap/long-press/pinch, slim inspector from prototype.
- Normalized rectangle and polygon regions, whole-image/region edges, arbitrary YAML with relation label, optional arrows.
- Whole vault uses cached overview atlas tiles at low zoom and bounded, adaptive detail thumbnails for visible images.
- Navigate mode pans even over images. Move images mode changes positions and snaps whole-vault top-left coordinates to a 40px grid.
- Wheel scrolls, ctrl/meta wheel zooms, deltaMode normalized. Shift-drag selects a band; dragging one selected image carries the selection.
- Hover is read once per frame inside draw(), never per pointermove, and frozen while a gesture owns the pointer. pointerDown re-reads instead.
- A selected region draws grips above 48 screen pixels; dragging one resizes through region-shape.ts#resizeRegion from the shape the drag began with.
- Properties use a typed builder with plain-language labels. Serialized metadata remains arbitrary YAML-compatible data.
- Exploration state and its transitions live in src/exploration.ts; the view holds one `Exploration | null`, restores the saved camera on exit, and syncs the depth and relation controls.
- Export whole/current/selected images using ViewFrame. Visual export is current viewport; ordinary Canvas cannot preserve region endpoints.
- Constructor/onOpen must not block whole vault with image loads or thousands of metadata writes.

For installed-build checks, the view type is `image-graph-view`, not `image-graph`.
Read only needed fields from `debugState()` because a whole-vault frame can contain tens of thousands of positions.
See [the runtime report](docs/verification.md) for verified behavior and limits.

Root agent owns package/config/types/main.ts/thumbnails.ts/docs and installation/runtime testing.
Agent 1 owns store.ts and storage tests only.
Agent 2 owns traversal.ts/force-layout.ts/edge-endpoints.ts/region-shape.ts/export.ts and their tests only.
Agent 3 owns view.ts/styles.css and view-specific modules only.

Use Obsidian public APIs, lifecycle disposal, no unsafe any, no broad ESLint disables. Required checks: npm run check, npm run lint, npm test, npm run build. Meaningful behavioral tests for persistence, geometry/traversal, export mapping; no mirrored UI tests.

## Build from source

```sh
npm ci
npm run release:verify
```

`release:verify` runs lint, TypeScript, both test suites, the production build,
and the release packaging check. It stages `main.js`, `manifest.json`, and
`styles.css` in `release/`.

To try the build in a vault, copy those three files into
`<vault>/.obsidian/plugins/image-graph/` and enable **Image Graph** under
Community plugins.

## Release

Bump `manifest.json`, `package.json`, `package-lock.json`, and `versions.json`
together, write `docs/RELEASE-NOTES.md`, then push a bare semver tag. The tag
fires `.github/workflows/release.yml`, which reruns every check, attests the
build provenance, and uploads exactly the three install files. Never cut a
release by hand; a hand-cut release carries no attestation.

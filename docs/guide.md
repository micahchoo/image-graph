# Storage and operation

## Vault files

Original images remain ordinary vault files.
The graph does not change their pixels during annotation.

`_Image Graph/Notes/` contains companion Markdown notes.
Each is named after its image and filed in the image's own folder, so `Photos/Harbour at dusk.png` has `_Image Graph/Notes/Photos/Harbour at dusk.md`.
Two images can share a name but not a path, so two notes can never collide.
A note made by an earlier version was named after an internal id; the plugin renames those the first time it loads, and tells you how many it moved.
An image extracted from a region takes the region's name: `_Image Graph/Notes/Extracted/Dark water · Harbour at dusk.md`.
Move a note anywhere you like. The plugin records where it went and never moves it again.
The `image` property links to the source image.
The `image_graph_id` property identifies its graph record.
The `connections` property lists one link for each connection, aimed at the companion note at the other end.
Obsidian's graph view draws these links, and it draws a link to a note that does not exist yet.
The `annotations` property appears when the Image Annotation plugin has drawn regions on the image, and lists a link to each region's note.
The plugin writes these four properties. Other properties and tags are user metadata.

`_Image Graph/Data/` contains JSON records for saved image positions, regions, and connections.
The plugin divides records across files to keep individual updates small.
The whole-vault grid is derived: each thumbnail has the same height and its own width, and the rows wrap in path order.
An image you move keeps the position you gave it and leaves the rows.
To put it back, use **Actions → Return every moved image to the grid**, or select the images first to release only those.
Region coordinates are relative to the parent image.
Select a region and drag one of its grips to resize it, or type the fractions under Region geometry.

`_Image Graph/Damaged/` contains copies of damaged data files. It appears only after a repair you asked for, and the plugin never reads it.

`_Image Graph/Exports/` contains Canvas exports and rendered snapshots.
These files do not feed changes back into the graph.

`_Image Graph/Extracted/` contains images created by an explicit region extraction.
Each file is named after its region and source image, `Dark water · Harbour at dusk.png`, with a number added when that name is taken.
Their companion notes identify the source image and region.
When the region was drawn in Image Annotation, the companion's `region_note` property links to that region's note.
Each extracted image appears in the whole vault and connects to its source region with a “derived from” relationship.
Extraction places the new image on an unoccupied grid position and brings it into view.

## Image Annotation regions

The [Image Annotation](https://github.com/micahchoo/image-annotation) plugin marks image regions, and keeps each region as a note.
Image Graph reads its index, `Image Annotation/index.json`, and shows those regions on their images with a dashed outline.
It reads the file, not the plugin, so the regions stay while Image Annotation is disabled and go when the file does.
A region whose image is not in the vault is not shown.

Select a foreign region to see its name. **Open region note** opens the note Image Annotation keeps for it.
**Open in Image Annotation** opens its editor there, and **Annotate in Image Annotation** on any image opens that plugin's editor on it.
Both appear only while Image Annotation is loaded.

You can connect a foreign region and extract an image from it. You cannot move, resize, rename, or delete it here.
Edit or delete it in Image Annotation. The graph never writes to that plugin's files.

A connection to a region Image Annotation later deletes keeps its record, drawn to the middle of the image.
Run **Remove connections to deleted Image Annotation regions** to delete them. Undo restores them.

A web image Image Annotation saved is named by a hash. If the graph makes a companion note for one, the note takes the name of the note the image was clipped from, and carries `source_url` and `source_note`.
The graph fills those two once and keeps whatever you change them to.

## Find an image

Select **Find image** in the toolbar and type part of a name or folder.
The command palette has the same search under **Find an image in the graph**.

Right-click an image in the file explorer and select **Find in image graph**.
The workspace opens with that image in the middle of the view.

In the graph, the arrow keys go from image to image.
Hold Shift to add the next image to the selection.
When one image is selected, the file explorer highlights its file, and scrolls to it if auto-reveal is on, as it does for the open note.
The arrow keys move the images themselves while the Move tool is on.

## Four ways to explore

**Explore** acts on what you chose.

| What you chose | What you get |
| --- | --- |
| An image or a region | That image and its connections, one hop out |
| Several images | All of them, each with its connections, one hop out |
| A connection | Both images it joins, and their connections |
| A relation, from the arrow beside **Explore** | Every image that relation joins, across the vault |
| Nothing | A reminder of the two ways above |

A connection gives you its two ends because that is the thing you pointed at.
Several images give you a smaller space to draw in: none of them is anchored, so you can move and pin every one.
Drawing a connection while exploring moves nothing; changing the depth lets unpinned images settle again.
To see every connection with the same label, use the arrow beside **Explore**, or right-click the connection and select **Explore every “…” connection**.

A relation has no starting image and no hop count.
Choose a different relation from the list at the bottom of the workspace, or select **Vault** to leave.

## Show a graph inside a note

Write a fenced block with the language `image-graph`:

````
```image-graph
[[Photos/Harbour at dusk.png]]
depth: 2
```
````

The note shows that image and its connections, with a button to open the workspace there.
Use `relation: resembles` instead of `depth` to show one relation.
Use `height: 240` to change the size of the block.

You do not have to write the block yourself.
Explore what you want to show, then select **Actions → Copy this view as a note block** and paste it, or **Actions → Add this view to a note…** and choose the note.

The block is yours. The plugin reads it and never writes to it.
The picture is still: to move, zoom, or edit anything, open the workspace.

## Undo

`Ctrl` or `⌘` with `Z` undoes the last change to the graph: a move, a region, a connection, or a deletion.
Add Shift to do it again.
The Actions menu names what the next undo takes back, when you made the change, and on which image, region or connection.

You can still undo after you restart Obsidian, after the plugin is updated, and after a phone closes the app.
Before it undoes a change from before the restart, or from more than an hour ago, the graph shows the change and asks.
One answer covers the other changes made in the same hour, while you continue to undo.

An undo is refused when something else changed the same image, region or connection since then: another device, an edit by hand, or a backup.
The graph reads the data files again before each undo, so a change that a sync has already written to this device counts too.
The message gives the reason, and nothing is changed.
If there is an older step, undo again to go past the refused one. The refused step stays, and works when the cause is gone.
If you renamed an image, the undo moves the image back and keeps the new name.

Undo keeps the last 50 changes, or fewer when they are very large (8 MB together).
They are stored on this device, outside the vault, so they do not sync. Each device undoes only its own changes.
If you move the vault folder or add the vault to Obsidian again, undo starts empty.
The history stays on the device when you remove the plugin.

You cannot undo these:

- Text and properties in companion notes. The note editor and File recovery cover them.
- The companion note that a first region or connection makes. It stays, and it can hold your text.
- The image file made by **Create image from region**. You can undo its connection and its place in the graph. Delete the file yourself.
- Exports, note blocks and repairs of damaged data files. A repair saves an exact copy first.
- Changes the plugin makes by itself, such as new names for old companion notes.

## Without the plugin

Original images and companion notes remain accessible.
Obsidian can read the companion YAML, tags, and image links.
Native Canvas can open the exports.
Region editing and graph exploration require the plugin.

## Large vaults

The plugin reads each image header one time to learn its proportions, and records them in `_Image Graph/Thumbnails/sizes.json`.
It reads two files at a time in the background.
A chip at the bottom of the workspace names the work and counts it down. Select ✕ on the chip, or run **Stop background work**, to stop it.
Nothing is lost: each pass records every file it finishes, so it starts again where it stopped.
The first session with a large vault must read all the images. Later sessions use the record.

The whole-vault view uses 32-pixel thumbnails at distant zoom levels.
The plugin stores these thumbnails in atlas pages under `_Image Graph/Thumbnails/`.
Each page contains up to 256 thumbnails.
These pages are disposable cache files, not source images or annotations.

The first overview fills progressively as two background tasks read the source images.
The plugin does not decode all original images at once.
Later sessions reuse atlas pages when source paths, sizes, and modification times match.
Navigation reuses the loaded pages.
New images fill new slots without replacing existing thumbnails.
Deleted images or changed source files can require updates to affected pages.

Up to 120 central visible cards request larger thumbnails through a bounded cache.
Other visible cards retain their overview thumbnails.
Detail thumbnails adapt to the displayed size, up to 2048 pixels on their longest side.
A detail thumbnail keeps the proportions of its image.
The detail cache has a 96 MiB budget and two concurrent image decoders.
The current viewport can show every image without retaining every full-size source in memory.

The exploration view limits the displayed neighborhood to keep layout work bounded.
This limit does not remove records from the vault.
Source file size, display size, and connection density affect performance.

## Recovery

Missing images retain their saved records.

A data file can be damaged by an interrupted write, a sync conflict, or an edit outside Obsidian.
The graph opens without the part it cannot read, and never writes to a file that it cannot read in full.
If only some records in a file are bad, the other records can still be changed and the bad ones stay in the file as they are.
A red button in the graph shows how many files are damaged.
Select it, or run **Show damaged data files**, to see each file and what is missing because of it.

To lose nothing, restore the file:

1. Find the file named in the list, for example `_Image Graph/Data/edges-05.json`, in your sync history or a backup.
2. Put that version back in the same place. The graph reads it again by itself.
3. If the list does not change, select **Check again**.

If you have no good version, select **Continue without a backup…**.
When several files are damaged, one button does this for all of them.
The plugin saves an exact copy of each file in `_Image Graph/Damaged/` and checks the copy.
Then it writes the file again with every record it can show.
Connections that only your image notes still name are listed in a note in the same folder, so you can draw them again. Their links then leave the image notes.
The list can be short: two connections with the same images, direction and relation are one line.

A data file that disappears while the graph is open is in the list too.
The graph keeps showing its records, because a sync tool can delete a file before it restores it.
If you deleted the files because you want an empty graph, turn the plugin off and on again.

While a file is damaged, some changes are refused, and the message names the file:

- A change to a record that belongs in the damaged file.
- The deletion of a region, if a connection that cannot be read may end at it.
- The first change to an image, if the graph cannot tell whether the image already has a record.

You can rename and move files. A rename waits in `_Image Graph/Data/renames-to-apply.json` and is applied when the file can be read.
If you restore a backup that is older than a rename, the graph finds the image through its note.
It cannot do this for an image that has no note, or when two notes have the same `image_graph_id`.

Keep a backup before you edit graph data outside Obsidian.

Simultaneous edits across devices need normal vault backup and synchronization practices.
This version does not claim automatic conflict resolution for every sync conflict.

## Development checks

```sh
npm run check
npm run lint
npm test
npm run build
```

The [runtime report](verification.md) records checks in the authorized development vault.

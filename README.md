# Image Graph

Explore your image vault, mark regions, and connect images with labeled relationships.

![Three-hop exploration with a centered starting image, readable crop captions, and a highlighted connection.](https://raw.githubusercontent.com/micahchoo/image-graph/0.2.1/docs/decluttered-exploration.png)

## Features

- A whole-vault workspace with thumbnails at every zoom level.
- Rectangle and polygon regions that stay inside their parent images.
- Connections between images, regions, or both.
- Free-form YAML properties on connections, with `relation` as the visible label.
- Optional arrows in either direction or both directions.
- Image metadata and tags in ordinary companion Markdown notes.
- Exploration from one image through one, two, or three connection steps.
- Large explorations in groups: which images belong together, why, and which are the exceptions.
- Suggested connections: images that your notes show together, for you to connect or to refuse.
- Twins: images that look the same in another size, format, light or turn, or that are cut out of each other.
- Separate expansion of neighbors, pinned images, and path highlights.
- Explorations saved under a name, each as a note that you can link to.
- Search by property, tag or relation, with the values that exist offered as you type.
- One property for many images at once, with one undo.
- Properties written on the images themselves, one image after another or many at once.
- Editable Canvas exports and visual snapshots.
- Explicit image extraction from a region, with source references.
- Regions drawn with the Image Annotation plugin, shown in the graph and opened in that plugin.

## Start

1. Open **Image Graph: Open workspace** from the command palette.
2. Select an image.
3. Open its context menu to draw a region or explore its connections.

The context menu opens with a right click or a long press.
The graph starts with the whole vault.
Regions do not become separate images unless you choose the extraction action.

The first overview builds small thumbnails in the background.
The status bar shows progress.
Later sessions reuse these thumbnails from the vault.

## Controls

| Action | Control |
| --- | --- |
| Move the view | Drag, scroll, or hold Space while dragging |
| Zoom | `Ctrl` or `⌘` and scroll, or pinch |
| Select an image, region or connection | Click or tap |
| Select several images | Shift-click, or shift-drag a band |
| Move images | Press `M`, then drag one to carry the whole selection |
| Nudge the selection | Arrow keys, five steps with `Shift` |
| Resize a region | Select it, then drag one of its grips |
| Context actions | Right click or long press |
| Draw a rectangle | `R` |
| Draw a polygon | `G`, select corners, then select Finish polygon |
| Connect a selection | `C` |
| Explore an image | `E` |
| Find images | `F` |
| Describe images | `D` |
| Look at suggested connections | `N` |
| Find the twins of an image, or of all | `T` |
| Show an exploration in groups, or as a web | `A` |
| Save an exploration | `S` |
| Open a saved exploration | `O` |
| Open properties | `I` |
| Undo, also after a restart | `Ctrl` or `⌘` + `Z` |
| Every shortcut | `?` |

Keyboard controls apply inside the graph.
Text fields retain normal typing behavior.
In the whole vault, moved images snap to a grid by their top-left corner.
Navigation does not move images or rebuild their thumbnails.

## Properties

The Properties panel pairs a property name with its content.
For example, name a property `creator` and enter the person's name as its content.
Choose Text for words, Number for quantities, or List for several items, such as tags.
You do not need to write YAML.

Each connection includes a property named `relation`.
Its content, such as “resembles,” appears beside the connection.
Additional properties can describe confidence, sources, or other details.

Image properties and tags live in companion Markdown notes.
When an image first needs saved metadata or annotations, the plugin creates its companion note.
Opening the vault does not create a note for every image.

## Find images

Press `F` and type a word, such as a painter's name.
Select what you mean from the list, for example “artist is Turner”, and add conditions, such as “before 1910”.
The found images stay bright. Select them, explore them, save the question, or give all of them a property.
The [guide](docs/guide.md#find-an-image) says how values are compared.

## Describe images

Press `D`, choose a property such as `artist`, and each image shows its value on itself.
Type, and `Enter` writes the value and goes to the next image that has none.
Select several images to write on all of them. The bar first says how many notes change, and which values go.
The [guide](docs/guide.md#describe-images) has the details.

![Twelve invented landscapes with the name of an artist on each. Three are selected: the new name stands on the image, and an old name is struck through. The bar says that three notes change.](https://raw.githubusercontent.com/micahchoo/image-graph/0.9.0/docs/describe.png)

## Suggested connections

Press `N`, or select **Suggested** in the toolbar, to see the places in your notes that show two to four images together.
Tick the places that belong together, write a relation, and select **Connect**. **Refuse** the others, and the graph does not ask about them again.
Nothing is written before you select a button.
The [guide](docs/guide.md#suggested-connections) has the details.

## Twins

Press `T`, or select **Twins** in the toolbar, to see the images in your vault that look the same: smaller, in another format, colder, without colour, or turned.
Select one image first, and `T` looks for the twins of that image only. It then also finds many cuts and screenshots of it, and shows what is only alike.
Screens, slides, charts and receipts that differ in one small place can look the same too, so compare them first.
**Compare** shows the copies side by side with their size, date and use. You can connect them, open them, or refuse them.
No image is deleted, changed or merged. All of it happens on your device.
The [guide](docs/guide.md#twins) says what is found and what is missed.

## Explore connections

Exploration centers on one image, or on every image you selected.
With several starting images none is anchored, so you can arrange all of them and draw connections in a smaller space.
The depth control includes its neighbors and their connections.
Paths can enter one region and continue through another region of the same image.
The relation filter highlights matching connections without hiding the surrounding three-hop paths.
Choose **Focus selected** for a closer view of an image.

With more than 40 images, an exploration opens in **Groups**: rows of images in frames, where each frame holds what a chain of connections joins.
Around one image, each frame holds the images with the same reason, such as “sold with”.
Select a title to select its images, or an image to see how it is connected.
**Web** at the top left, or `A`, shows the lines instead, for you to arrange. The graph remembers which one you selected last.

![One hundred invented landscapes in nine frames. Each title says how many images the frame has.](https://raw.githubusercontent.com/micahchoo/image-graph/0.9.0/docs/groups.png)

Exploration follows connections in either direction.
Arrowheads still show each connection's stated direction.
A path through several images does not assert a direct relationship between its ends.

The web is a temporary force layout organized into hop bands.
The starting image stays centered when you fit the connections.
Background connections and region outlines stay faint.
Selecting an image or hovering over a connection reveals relevant labels.
Labels avoid images, captions, and other labels. Crowded labels stay hidden.
Extracted images use region names as captions. Full filenames remain in Properties.
Returning to the whole vault restores its arrangement and viewport.

See the [current exploration layout](docs/decluttered-exploration.png).

## Export

An editable Canvas contains image cards, relation labels, and arrows.
Native Canvas connections attach to image cards rather than regions inside them.

A visual snapshot contains the current viewport as a PNG inside a Canvas.
It preserves region outlines and connection endpoints.
Its individual elements are not editable.

Both exports are independent snapshots.
Canvas edits do not update the graph.
Editable exports reference the original image files.

## Example connections

The command **Create example connections between twelve images** creates an illustrative network.
These connections are examples, not claims inferred from image content.
Their properties identify them as examples.

## With Image Annotation

If the Image Annotation plugin is installed, its regions appear on their images with a dashed outline.
Select one to open its region note, open it in Image Annotation, connect it, or extract it as an image.
Edit or delete those regions in Image Annotation. The graph reads its index and never writes to it.

## Storage and compatibility

The graph keeps its connections in `.json` files, and what you refused in `.jsonl` files, in the folder `_Image Graph`.
Obsidian Sync does not carry these files at first. On each device, turn on **Sync all other types** in **Settings → Sync**, and start Obsidian again. Without it, another device gets your images and notes, but not the connections.

If a data file is damaged, the rest of the graph still opens. Run **Show damaged data files** to see what is missing and how to get it back.
See [the storage guide](docs/guide.md) for file locations and recovery behavior.
See [workflow recordings](docs/workflows/README.md) for each workflow as a separate clip with its written steps.
See [development contracts](docs/DEVELOPMENT.md) to build from source, and [rendering performance](docs/PERFORMANCE.md) for measured frame costs.
Physical mobile testing and multi-device conflict testing remain separate from desktop verification.

## Credits and license

Created by Micah. [Support development](https://github.com/sponsors/micahchoo).

MIT license. See [LICENSE](LICENSE).

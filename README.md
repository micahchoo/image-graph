# Image Graph

Explore your image vault, mark regions, and connect images with labeled relationships.

![Three-hop exploration with a centered starting image, readable crop captions, and a highlighted connection.](https://raw.githubusercontent.com/micahchoo/image-graph/0.2.1/docs/decluttered-exploration.png)

## Features

- A whole-vault workspace with thumbnails at every zoom level.
- Rectangle and polygon regions that stay inside their parent images.
- Connections between images, regions, or both, with a visible relation, properties, and arrows if you want them.
- Image metadata and tags in ordinary companion Markdown notes.
- Exploration from one image through up to three connection steps, and in groups when there are many images.
- The ways between any two images, step by step, with lines and guesses kept apart.
- Suggested connections: images that your notes show together, for you to connect or to refuse.
- Arrows between images on a Canvas become connections, with their words.
- Twins: images that look the same in another size, format, light or turn, or that are cut out of each other.
- Explorations saved under a name, each as a note that you can link to.
- Search by property, tag or relation, with the values that exist offered as you type.
- Properties written on the images themselves, or one property for many images at once, with one undo.
- Editable Canvas exports, visual snapshots, images cut out of a region, and regions of the Image Annotation plugin.

## Start

1. Open **Image Graph: Open workspace** from the command palette.
2. Select an image.
3. Open its context menu to draw a region or explore its connections.

The context menu opens with a right click or a long press. The graph starts with the whole vault.
The first overview builds small thumbnails in the background, and the status bar shows progress.

## Controls

| Action | Control |
| --- | --- |
| Move the view | Drag, scroll, or hold Space while dragging |
| Zoom | `Ctrl` or `⌘` and scroll, or pinch |
| Select an image, region or connection | Click or tap |
| Select several images | Shift-click, or shift-drag a band |
| Move the selection | Press `M` and drag, or use the arrow keys |
| Draw a rectangle or a polygon | `R` or `G` |
| Connect a selection | `C` |
| Explore an image | `E` |
| Show how two images connect | `W` |
| Find or describe images | `F` or `D` |
| Look at suggested connections, or at twins | `N` or `T` |
| Show an exploration in groups, or as a web | `A` |
| Save an exploration, or open a saved one | `S` or `O` |
| Open properties | `I` |
| Undo, also after a restart | `Ctrl` or `⌘` + `Z` |
| Every shortcut | `?` |

Keyboard controls apply inside the graph. Text fields keep normal typing.

## Properties

The Properties panel pairs a property name with its content, for example `creator` with the name of a person.
Choose Text for words, Number for quantities, or List for several items, such as tags. You do not need to write YAML.
Each connection has a property named `relation`. Its content, such as “resembles”, appears beside the line.

Image properties and tags live in companion Markdown notes. An image gets one when it first needs it, and not when you open the vault.

## Find images

Press `F` and type a word, such as a painter's name.
Select what you mean from the list, for example “artist is Turner”, and add conditions, such as “before 1910”.
The found images stay bright. Select them, explore them, save the question, or give all of them a property.
The [guide](docs/guide.md#find-an-image) says how values are compared.

## Describe images

Press `D`, choose a property such as `artist`, and each image shows its value on itself.
Type, and `Enter` writes the value and goes to the next image that has none.
Select several images to write on all of them. The bar first says how many notes change, and which values go. The [guide](docs/guide.md#describe-images) has the details.

![Twelve invented landscapes with the name of an artist on each. Three are selected: the new name stands on the image, and an old name is struck through. The bar says that three notes change.](https://raw.githubusercontent.com/micahchoo/image-graph/0.9.0/docs/describe.png)

## How two images connect

Select two images and press `W`, or select **Ways** in the toolbar.
You see up to three ways from one to the other. Each step shows the words of the line and opens the note or the Canvas it comes from. If a way goes against an arrow, the step says so.
If no line joins them, the window says that, and shows what your notes and properties say the images share. That is a guess, and it becomes a line only if you select **Draw a line**.
**Show in the graph** lays out only these images, for you to arrange and save. The [guide](docs/guide.md#how-two-images-connect) says how the ways are chosen.

![A window with two invented pictures, “harbour” and “gull”. Below them is a way of five steps, each with the words of its line, and one step is marked as against the arrow.](https://raw.githubusercontent.com/micahchoo/image-graph/0.13.0/docs/ways.png)

## Suggested connections

Press `N`, or select **Suggested** in the toolbar, to see the places in your notes that show two to four images together.
Tick the places that belong together, write a relation, and select **Connect**. **Refuse** the others, and the graph does not ask about them again.
Nothing is written before you select a button. The [guide](docs/guide.md#suggested-connections) has the details.

## Canvas

You put images on a Canvas and drew arrows between them. The graph can make connections of these arrows.
Right click the Canvas file and select **Turn into connections in the image graph**, or run the command **Turn a canvas into connections**.
Each arrow between two images is a row with its words and its direction, and new arrows have a tick. What a card, a note or a group says about its images is there without a tick.
Nothing is written before you select **Connect**, and the Canvas never changes. Read it again later, and only what is new is asked.
The [guide](docs/guide.md#canvas) says what each kind of arrow means.

![A window with the title Canvas “Trip”. Its rows show two invented pictures each, with an arrow between their names and the words of the arrow, such as “seen from”.](https://raw.githubusercontent.com/micahchoo/image-graph/0.12.0/docs/canvas.png)

## Twins

Press `T`, or select **Twins** in the toolbar, to see the images in your vault that look the same: smaller, in another format, colder, without colour, or turned.
Select one image first, and `T` looks for the twins of that image only. It then also finds many cuts and screenshots of it.
Screens, slides, charts and receipts that differ in one small place can look the same too, so **Compare** them first.
No image is deleted, changed or merged. All of it happens on your device.
The [guide](docs/guide.md#twins) says what is found and what is missed.

## Explore connections

Exploration centers on one image, or on every image you selected, and shows its neighbors and their connections, up to three steps away.
Paths can enter one region and continue through another region of the same image.
It follows connections in either direction, and arrowheads still show each one's direction.
A path through several images does not say that its ends belong together.
The relation filter highlights matching connections without hiding the paths around them.

With more than 40 images, an exploration opens in **Groups**: rows of images in frames, where each frame holds what a chain of connections joins.
Around one image, each frame holds the images with the same reason, such as “sold with”.
**Web** at the top left, or `A`, shows the lines instead, for you to arrange.

![One hundred invented landscapes in nine frames. Each title says how many images the frame has.](https://raw.githubusercontent.com/micahchoo/image-graph/0.9.0/docs/groups.png)

## Export

An editable Canvas contains image cards, relation labels, and arrows. The arrows attach to images, not to regions inside them.
To bring arrows that you draw there into the graph, [read the Canvas](#canvas).
A visual snapshot contains the current viewport as a PNG inside a Canvas, with its regions.

## With Image Annotation

If the Image Annotation plugin is installed, its regions appear on their images with a dashed outline.
You can connect them and extract them as images. Edit or delete those regions in Image Annotation. The graph reads its index and never writes to it.

## Storage and compatibility

The graph keeps its connections in `.json` files, and what you refused in `.jsonl` files, in the folder `_Image Graph`.
Obsidian Sync does not carry these files at first. On each device, turn on **Sync all other types** in **Settings → Sync**, and start Obsidian again. Without it, another device gets your images and notes, but not the connections.

If a data file is damaged, the rest of the graph still opens. Run **Show damaged data files** to see what is missing and how to get it back.
See [the storage guide](docs/guide.md) for file locations and recovery behavior, and [workflow recordings](docs/workflows/README.md) for each workflow as a separate clip.
See [development contracts](docs/DEVELOPMENT.md) to build from source, and [rendering performance](docs/PERFORMANCE.md) for measured frame costs.
Tested on a desktop and in phone emulation, not on a real phone.

## Credits and license

Created by Micah. [Support development](https://github.com/sponsors/micahchoo).

MIT license. See [LICENSE](LICENSE).

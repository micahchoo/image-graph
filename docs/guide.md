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
The list says what the graph has, and is not the place to change it. If you delete a line of it, the plugin writes it again. To remove a connection, select it in the graph and press `Delete`.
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

`_Image Graph/Refused/` contains the suggestions, the twins and the lines of a Canvas that you refused, and which arrows you connected. There is one file for each device. See [Suggested connections](#suggested-connections).

`_Image Graph/Explorations/` contains the explorations you saved, one note each. See [Save an exploration](#save-an-exploration).

`_Image Graph/Exports/` contains Canvas exports and rendered snapshots.
The graph reads one of them again only when you ask, see [Canvas](#canvas).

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

Press `F`, or select **Find** in the toolbar, and type a word.
The command palette has the same search under **Find images by word, property, tag or relation**.
Without a word, the list shows what you can ask about.

A word is looked for in names, folders, tags, and the properties of images, regions and connections.
With more words, each one must be somewhere on the image.
The list first offers what the word can mean, such as “artist is Turner”, with the number of images. The images come below.
You can also type a sentence of several parts, such as “Turner before 1910, no region”. The list then offers all its conditions as one line. Words that are no condition stay words to look for.
A limit without a property, such as “before 1910”, is offered first for a property that holds years or dates.
A property and its value also work: “artist Turner”, “artist: Turner” or “rating 3”.
Select a meaning and it becomes a condition above the list. **+ Condition** narrows the answer, and keeps the words that you typed.
Select a condition to change it: another value, several values, a limit, “is not”, or “has no value”. Until the change says something, the condition stays as it was.
In the list of values, type a part of a value and press `Enter` to add the first value that fits. `Enter` never takes a value out.

### What counts as the same

| Value | How it is compared |
| --- | --- |
| Text | Capitals make no difference. In the words you type, Latin and Greek accents and Arabic vowel marks make none either. “Is” sees accents. |
| Hindi and Malayalam | Vowel signs count, because they are letters. The two ways to write a Malayalam chillu are the same. |
| Chinese | A part of the text is enough, because there are no spaces between words. |
| Link | Two values: the name of its note, and the text that it shows. |
| List | Each item is a value. |
| Number, year, date | In order, also in the digits of other scripts. A year is both a number and a date. |
| “c. 1905”, “1,200”, `01/02/1905` | Text. No limit finds them, because the graph does not guess. The panel shows them. |
| Mixed kinds under one name | Each value is compared as what it is. |
| Property without a value | “Is there, and empty”. Without the property: “is not there”. “Has no value” finds both. |

“Is not” also finds images without the property, and the panel says how many.
Conditions on regions are about one and the same region.
Conditions on connections are about one and the same connection, and they find the images at both ends.
A file size without a unit is in megabytes.

### When nothing is found

The panel names the part of the question that finds nothing.
It offers similar words and values, the range of a number or date, or the question without one part.
It also says when a note or a data file cannot be read, because an image can then be missing from the answer.
When a sync brought an image and not yet its note, the panel says that the note is not in the vault.
While Obsidian is still reading changed notes, for example after a start, the panel says that the answer can change. It does not say what is new until Obsidian is done.

### Use the answer

The found images stay bright in the graph and the others become faint.

- **Select** makes them the selection. You can then move, connect, explore or export them.
- **Explore** opens them as an exploration.
- **Save…** keeps the question as a note in `_Image Graph/Explorations`.
- The ⋯ menu adds a property to all of them, or saves them as an editable Canvas.

In an exploration, the panel says how many of the found images are on screen, and **Select** takes only those.

A saved question is asked again when you open it.
The button then names its note, for example **Save to “Turner”**, and writes the changed question there. The message has a button that puts the old version back. To make a new note, choose **Save under another name…** in the ⋯ menu.
When you remove every condition and word, the panel lets go of the note. What you ask next is a new question, and **Save…** asks for a name.
The order of conditions and values makes no difference: it is the same question.
When a line of the note cannot be used, the panel says so, also after a restart. A save keeps that line in the note as a remark, but the condition is not in the question any more. Correct the line in the note first if you need it.
The panel says how many images are new and which ones do not fit now.
For more than 2,000 images, the note keeps only the number.
0.6.0 and 0.6.1 cannot open such a note, and do not change it.

### Add a property to many images

Select images in any way, or ask a question, then choose **Add a property to these images…**.
The window says how many images get the property, how many need a new note, and how many have the property already. Those keep their value.
A name can have at most 200 letters. A number with more digits than a computer keeps is refused; choose the type **Text** for it.
The graph adds one line to each note and leaves the rest of the note as it is.
**Cancel** or `Escape` stops before the next note, and a message says how many images got the property.
One undo takes the property out of all of them.
If Obsidian stopped in the middle, the undo and the redo are about the notes that got the property, and no others.
A note in which the property changed since then stays as it is, and so does one with a remark on that line. The message says how many notes stay as they are, and names two of them. When there are more, look for the property in **Find**: the notes that still have it are the ones that stayed.
Notes that were made for the property stay, because undo does not delete files.

### Describe images

Press `D`, or select **Describe** in the toolbar, to write a property on the images themselves.
The command palette has it as **Write a property on the images**. The menu of selected or found images has **Describe these…**, which goes through only those images.

1. Type the name of a property, or select one that your notes have, and press `Enter`. Each image that is large enough on the screen then shows its value for it, or “no artist”.
2. Type the value. It shows on the image before anything is written, and a value that goes is struck through. A sentence names the property, how many notes change and what is written over.
3. Press `Enter` or select **Write**. The next image without a value comes into view.

| To do this | Do this |
| --- | --- |
| Go to another image | `Page Down`, `Page Up`, the arrow buttons, or select the image |
| Write on several images at once | Shift-click them, shift-drag a band, or use **Select several** and tap them. **Select all** takes every image that takes part |
| Use a value that your notes have | `Arrow down`, or select it below the field. This fills the field and writes nothing |
| Take a value out | Empty the field and press `Enter` |
| Write text that is under **Not written yet** | **Write** in its row. **Edit** puts it back in the field with its image and its property, **Drop** removes it. A drop can be taken back with **Put back** |
| Drop what you typed | `Escape`. A second `Escape` closes the bar |
| Undo | `Ctrl` or `⌘` with `Z` while the field has no new text. With new text, it is the undo of the field |

When the selected images do not say the same, the field is empty, and `Enter` in the empty field changes nothing.
What you type then goes on all of them. Lists are different: they keep their items and get the new ones.
`Enter` that you hold down writes once.

What you type belongs to the images and the property that you see at that moment.
If you go to another image or choose another property before you write, the text goes to **Not written yet**, a list at the bottom of the bar. Each row names the text, the property and the images.
Text also goes there when a write fails, when a note changed since you saw it, or when Obsidian has not read the note yet. In the last case it is written by itself as soon as the note turns out to have no value.
The list is the same in each tab of the graph. It stays on this device until you write or drop each text, also when you close the tab or Obsidian. It is not in your vault, and a sync does not carry it. When no list is on the screen, a message says how many texts wait, and **Show** opens the list.
After a start nothing in the list is written by itself. Each row says what the note says now, and you press **Write**.
When you drop a text by mistake, select **Put back** in its place, or press `Ctrl` or `⌘` with `Z` before the next write. This is possible until you close the bar.
**Drop all** empties the list. Do this before you uninstall the plugin, because Obsidian does not remove what a plugin keeps on the device.

A value keeps its type, its quotes, its place in the note and the remark behind it.
A list is typed in one line with commas. An item with a comma stands in quotes.
A property that holds a number or yes and no takes only that. To write text there, put it in quotes.
A new property gets the type that most of your notes give it.
A value with several lines, or with parts of its own, is not changed here. Change it in the note.
A value with a remark on its line can be changed, but not taken out, because the remark would go too.

The note of each image is read again just before it is written. When it says something else than you saw, it stays as it is, and your text goes to **Not written yet**.
While a value is on its way to its note, the image says “saving”.
A longer work, on more than 20 notes, shows how far it is. **Stop** ends it before the next note. You can go on with other images meanwhile.
Each press is one undo, also when it was stopped or when Obsidian closed in the middle.
A note that is made for a value stays after an undo.

### Go to one image

Right-click an image in the file explorer and select **Find in image graph**.
The workspace opens with that image in the middle of the view.

In the graph, the arrow keys go from image to image.
Hold Shift to add the next image to the selection.
When one image is selected, the file explorer highlights its file, and scrolls to it if auto-reveal is on, as it does for the open note.
The arrow keys move the images themselves while the Move tool is on.

## Suggested connections

When you put two images side by side in a note, you have a reason. The graph does not know it, so it asks.
Press `N`, or select **Suggested** in the toolbar. The command palette has it as **Look at the connections that your notes suggest**.

Each row is one place in one note. It shows the images, the name of the note, the heading, and why the images are there:

- **Side by side**: nothing to read stands between the images. They are in one line, in one row of a table, or in lines below each other, also as a list or a list of tasks.
- **Under one heading**: there is text between them, and the heading has at most four images.
- **In one note**: the same, in a part of a note that has no heading.

A place has two to four images. When there are more under one heading, only the images that stand side by side are a place.
The window names the notes that have more than four images in one place. For these, [one property for all of them](#add-a-property-to-many-images) says more than lines.
When a chain of connections already joins the images of a place, it is not shown.
Images in a block between two lines `%%` are not counted, and neither are notes in the folder of your templates. The graph reads that folder from the settings of **Templates**, **Daily notes** and Templater.

### Connect

1. Tick the places that belong together. A press on the pictures or on the text also sets the tick.
2. If a place has three or four images, select an image to take it out.
3. Write the relation. The field offers the relations that you already use. Without a word, it is “same note”.
4. Select **Connect**. The button says how many places and lines that is.

Each line has two properties: `relation`, and `note` with a link to the note.
The lines of one press are one undo. As with any connection, an image that has no companion note gets one.

### Refuse

**Refuse the other 10** refuses the rows on the page that have no tick. The next places then come, 12 at a time.
The menu of a row (**⋮**) opens the note, or leaves out its folder with all folders in it.

A refusal is about two images. It stays when you rename them, and when you rename the note.
**See refused** shows the refused places that your notes still have. Tick places there to ask about them again, or put a folder back.
A refusal is not a change to the graph, so `Ctrl` or `⌘` with `Z` does not take it back. The message after it has **Put back**.

Refusals are in `_Image Graph/Refused/`. Each device writes only its own file, and reads all of them, so a sync has no conflict in them.
When two devices say different things about the same two images, the later one counts.
If your sync does not carry files that end in `.jsonl`, each device has only its own refusals. In Obsidian Sync, turn on **Sync all other types**.

## Canvas

On a Canvas you lay images side by side, draw arrows, and write on the arrows. The graph can make connections of them.
It reads one Canvas when you ask, and it never writes in one.

Open the window in one of these ways:

- Right click the Canvas in the file explorer, or open the menu of its tab: **Turn into connections in the image graph**.
- Run the command **Turn a canvas into connections**. It takes the Canvas that is open, or asks which one.
- In the graph, select **Actions → Turn a canvas into connections**.

### What each row means

| On the Canvas | In the graph |
| --- | --- |
| An arrow between two images | One line, with the words and the direction of the arrow. New ones have a tick when the window opens. |
| An arrow without words | One line, “related to”, or the word that you write in **Relation**. It is not asked when another arrow or a line has the same direction already. |
| Image → text card → image | One line, with the text of the card as its words |
| A card or a note with arrows to two to four images | A line between each two of them, with the text of the card or the name of the note |
| An arrow between an image and a group | A line from the image to each image in the group, if the group has at most four |
| Two to four images in one group | A line between each two of them, with the name of the group. It is not asked when arrows or lines join them already. |

**Two arrows between the same images are two lines when their words or their directions differ.** Capital letters make no difference.
So `A → B` and `B → A` are two lines, and so are “cites” and “copies”. The same arrow drawn twice is one line.

Only the arrows between two images say for certain what you mean. The others are a guess, so they have no tick.
A text of more than 60 characters, or of more than one line, does not become the word of a line.
A card that shows only an image counts as this image, and so does the companion note of an image.
A group or a card with more than four images makes no lines. Its row has **Give them a property…**, which opens [one property for all of them](#add-a-property-to-many-images).
The sentence below the rows counts the arrows that make no line, for example from an image to a caption, or to a web page.

### Connect and refuse

The buttons are the same as in [Suggested connections](#suggested-connections). At most 40 rows stand in the window at a time, and one press answers these.
The button says how many lines come. If a row above makes the same line, the row says so.
Each line has the properties `relation` and `canvas`, a link to the Canvas with the name that it has at that moment.
The lines of one press are one undo.
**Refuse the other 4** refuses the rows without a tick. **See refused** shows them again.

### When the Canvas changes

The graph does not watch a Canvas. Open the window again, and it asks only about what is new:

- An arrow that has its line is not asked again, also when you changed the line in the graph, moved the arrow, or copied the Canvas.
- An arrow with new words or another direction is a new question without a tick. The row names the line that is there. The first line stays, so delete it if you do not want both.
- If you deleted the line, or undid it with `Ctrl` or `⌘` and `Z`, the arrow is there without a tick: “There was a line for this before”.
- If you delete an arrow, its line stays in the graph.

If the Canvas changes while rows stand in the window, the new rows come without a tick.

### From the graph to a Canvas and back

**Actions → Save … as editable Canvas** makes a Canvas from the graph. Draw more arrows there and read it with the same command. The arrows that came from the graph are not asked about, as long as their lines are as they were. If you changed or deleted a line since, its arrow comes without a tick.

## Twins

You can have one picture two or three times and not know it: a smaller copy, a screenshot of a scan, a colder version.
The graph compares the pictures themselves, on your device. Names and dates do not count.

### Of the whole vault

Press `T` when no image is selected, or select **Twins** in the toolbar. The command palette has it as **Find images you have more than once**.
Each row holds images that look the same, or one image and the parts that are cut out of it. The image with the most pixels comes first.
The rows come while the graph still compares. You can answer them at once, or close the window: what was compared is kept.

### Of one image

Select one image and press `T`. The menu of an image and the menu of an image file have **Find the twins of this image** too.
This looks more closely, so it also finds cuts of the image and larger pictures that have it inside. Each row says what it is:

- **Looks the same**: all of it, in any size, format or light, also in quarter turns.
- **A part of it**, or **A larger picture with it inside**.
- **Alike**: light and dark are in the same places, but the graph does not take it for a copy. At most six come, below the others.

### What you can do

1. Select the button at the end of a row to compare the images side by side. You see their folder, pixels, format, file size and date, and how many notes and connections use them. A frame shows the place of a part.
2. **Open both** opens the images in tabs. To delete one, do it there or in the file explorer. Look first at which copy your notes use.
3. Tick rows and select **Connect**. The relation is “looks the same as”, “part of” with an arrow to the larger one, or “resembles”. A line goes only between two images that the graph compared with each other. If you write a word, all lines get that word. One press is one undo.
4. **Refuse** the rows that are not twins. They do not come again. A row with more than two images can lose one of them: select it, and it is refused beside the others.

The graph never deletes, changes or merges an image.

### What is found, and what is missed

We counted this on two invented vaults with 1,281 images each: photographs, drawings, pages of text, screenshots, receipts, charts and slides, and 852 copies of them. Your vault can be different.

| Copy | Whole vault | One image |
| --- | --- | --- |
| Another size, format or light, without colour, or turned | 97 in 100 | 92 in 100 |
| Scanned again: crooked, with a rim and grain | 63 in 100 | 10 of 20 |
| Cut to 85 in 100 of each side, or a little more | 42 in 100 | 9 of 16 |
| Cut to about half | 8 in 100 | 14 of 24 |
| Inside a screenshot | none | 14 of 22 |

Of 850 pairs that were offered, 4 were not copies. All four were drawings.

“Looks the same” is not a promise. These images can look the same to the graph, and they are not copies:

- Screens of one app and slides of one set, when only a small place differs. In a test with 27 screens and 27 slides, 18 of 702 pairs were offered.
- Charts, maps, calendars and terminals that differ in a bar, a mark or a few letters, and receipts of one shop.
- One picture in other colours. The graph compares light and dark only.
- A picture before and after a small retouch.

Compare them before you delete anything.

- A picture that is almost one plain surface is not compared. A format that Obsidian cannot show is not compared, and neither is an SVG. The window says how many images could not be read.
- A mirrored copy is not found. A part that is also turned is not found.
- In a photograph that a phone has stored on its side, a part can be missed.

### How it works in a large vault

The small pictures of the overview choose the pairs that are worth a closer look, and only those images are read again, at 256 pixels.
The likeliest pairs come first. In a test with 20,000 images, the first new rows came after one minute, and the whole search needed about eight. About one image, whole copies come first, and the look for parts needs ten to twenty seconds more. The graph stays usable during this time.
When you search again, only new and changed images are compared. With nothing new, the answer came in less than one second in the same test. One new image needed about 30 seconds.
The answers are in `_Image Graph/Thumbnails/twins.json`. When an image changes, only that image is compared again. The graph sees a change by the date and the size of the file. If a program changes the pixels and keeps both, the old answer stays, because Obsidian does not tell of it. You can delete the file, and the graph makes it again.

## How two images connect

Select two images and press `W`, or select **Ways** in the toolbar. You can also select one image, or none, and choose the others by name. Select one of the two images at the top of the window to change it.

### Which ways you see

- The way with the fewest steps comes first. A step goes from one image to the next by the lines between them, also by lines that join their regions.
- Of ways with the same number of steps, the graph takes the one whose lines all have words of their own. “related to” counts as no words. After that it takes the one past images with few lines, because an image that is connected with everything says little.
- The second and the third way go past none of the images of the ways before. So a longer way that uses one of those images is not in the list, and the window says so.
- The two images give the same ways in both orders.

Each step shows all lines between its two images. An arrow points down when the line goes your way, and up when it goes against it. The words below then say from which image to which it goes. A line without an arrow has a plain stroke.
The button of a note or a Canvas opens the place that the line came from. A line keeps the name that the file had then. If the file was renamed or deleted since, the button says that it is not there any more, and makes no new file.

### When no line joins them

The window says so after it looked at all the lines of the graph. If a data file is damaged, it says that a line can be missing.
It then looks for guesses. A guess is something that you wrote and did not draw:

- a place in a note that shows two to four images together, as in [Suggested connections](#suggested-connections)
- a property value or a tag that 2 to 40 images have. Yes and no do not count.

A guess has a dashed line and a question mark. A way takes as few guesses as it can, three at most, and uses your lines between them. Pairs that you refused are not used. Of a folder that you left out, neither the places in its notes nor the properties of image notes in it are used. **Draw a line** makes one step a connection, with “same note” or “same artist” as its words, and Undo takes it back.
When a line joins the two images, the window lists below the ways what the two also share.

### Keep a way

**Show in the graph** opens an exploration of only these images, each way in a row. It is like any other: move the images, choose more hops, [save it](#save-an-exploration), or save it as a Canvas. Guesses are not in it.
**Copy as text** makes a list with a link to each image, for any note. It says at each step if it goes against an arrow or is a guess.

In a test with 20,000 images and 50,000 lines, the longest answer came in less than one second.

## Four ways to explore

**Explore** acts on what you chose.

| What you chose | What you get |
| --- | --- |
| An image or a region | That image and its connections, one hop out |
| Several images | All of them, each with its connections, one hop out |
| A connection | Both images it joins, and their connections |
| A relation, from the arrow beside **Explore** | Every image that relation joins, across the vault |
| Nothing | A reminder of the two ways above |

The list at the bottom of the workspace says how many hops to show around them. When you start from several images, it also has **Only these**: those images and the lines between them.

A connection gives you its two ends because that is the thing you pointed at.
Several images give you a smaller space to draw in: none of them is anchored, so you can move and pin every one.
Drawing a connection while exploring moves nothing; changing the depth lets unpinned images settle again.
To see every connection with the same label, use the arrow beside **Explore**, or right-click the connection and select **Explore every “…” connection**.

A relation has no starting image and no hop count.
Choose a different relation from the list at the bottom of the workspace, or select **Vault** to leave.

### Groups and web

An exploration that starts with more than 40 images opens in **Groups**. A smaller one opens as a **Web** of images and lines. The two buttons at the top left, or `A`, change between them.

The graph remembers which one you selected last, on this device and for this vault. After you select **Web**, each new exploration opens as a web, also with more than 40 images. After you select **Groups**, explorations of more than 40 images open in Groups again.
A saved exploration opens as you saved it.

In Groups the images stand in rows inside frames:

| What you explore | What one frame holds |
| --- | --- |
| A relation, or several images | The images that a chain of connections joins. No connection that is shown leads from one frame to another |
| One image | The images with the same labels on the connections that lead back to it, one step after the other |

The largest frame comes first. Pairs share one frame, and so do images that are connected with none of the others.
In a frame of the first kind, the image that is connected with the most others comes first, and then those others. The title names it and says how many they are. When two images are equal in this, the title names neither.

- Select an image. What is connected with it stays bright, and the text at the bottom says how many images that is and by which labels. An image with two labels counts in both. Up to 40 connections are drawn as lines. With a relation chosen at the bottom, only the images that it connects stay bright, and the text says how many.
- Select the title of a frame to select its images. Hold Shift to add them, or to take them out when they are all selected. Everything that works on a selection works on them.
- Right-click a title, or press it long, for the actions on all of its images.
- Select **Go to a group…** in the context menu to choose a frame from a list. The list also has the frames whose title is too small to show.

You cannot move or pin images in Groups, because their place is what the connections say. When a connection changes, the groups are sorted again.
The web keeps your arrangement while you look at Groups.

## Save an exploration

Press `S` while you explore, or select **Save exploration** at the top left, and type a name.
Press `S` again to save your changes. **Changes not saved** appears when the steps, the filter, the expanded neighbours or the pinned images are not as you saved them.
A save also keeps the selection and the part that is in view. A change of only those two does not show the mark.

Press `O`, or select **Saved** in the toolbar, to open one. Type a part of its name, or of the name of its first images.
The commands **Open a saved exploration** and **Save this exploration** do the same.
The menu beside **Save** has the other actions: save under another name, open the saved version again, copy a link, open the note, rename and remove. **Save under another name** takes your remarks in the block with it.

### What it shows

The note keeps your arrangement. It does not keep a copy of your images or connections.
So an exploration always shows the graph as it is now:

- The images that you had keep their places, also when you renamed or moved their files in Obsidian.
- An image that is new there gets a free place. The graph says how many are new since you saved, and can select them.
- The graph names the images that are not part of it now, and says how many connections and regions are new, changed or not there now.
- An image that is not on screen keeps its place and its pin in the note, for when it comes back. Its file can be missing, its connections can be on another device still, or you chose fewer steps. A save says how many there are.
- When the file of an image is not in the vault, the graph names it until your next save. If it does not come back, select **Forget what is not in the vault** in that message, or **Forget** in the menu, and save. The graph still draws it in red while it has a connection there.

If none of the images it starts from is in the graph, it does not open, and the message names them. The note does not change.
An exploration of a relation whose label you changed everywhere shows the connections it had when you saved it.
A save keeps whether you looked at Groups or at the web.
A web shows 150 images at most, and says how many are left out. Groups shows them all. In a web, the images it starts from come first, then the ones that you pinned or that were on screen, then the nearest.

### The note

Each exploration is a note in `_Image Graph/Explorations`, and the name of the note is its name.
Link to it with `[[Name]]`, or show its picture in another note with `![[Name]]`.
You can write in the note, rename it, and move it to another folder. Keep the property `image_graph: exploration`, by which the plugin finds it there.
The plugin writes the properties once, when it makes the note. After that, it changes only the `image-graph` block, and only when you save, put back an older version or repair a note that was cut short.
The block has one fact on each line. You can edit it. Lines that start with `#` are yours and stay. A save moves them to the top of the block.

A line that the plugin cannot use stays too, and the graph tells you how many there are. Examples are a line with a mistake, a second filter, and text after a value. The next save writes such a line as a remark that starts with `# not used:`, so it cannot have an effect later. Remove those words to use the line. A line with a setting of a later version stays as it is, at the end of the block.
A note that stops in the middle opens as far as it goes, but nothing is written to it. Get an older version from your sync history or from File recovery, or save under another name.

### Two devices

Each exploration is its own file, so two devices can change two explorations at once.
When the note has another version than the one that this tab opened or saved, **There is a different version** appears, and a save asks first. **Keep both** saves yours under a new name. **Replace the other version** writes over it, and **Put back** brings it back. If yet another version arrives before you answer, the graph asks again.

### Put it back

A save over an older version, a new name and a removal each have one way back: the button in the message, and **Put back** in the Actions menu.
It is there until you do the next of these three, or until the plugin or Obsidian restarts. After that, use the trash and File recovery.
If the note was changed since a save, it stays as it is, and the message says so. If another note has the old name now, a new name stays.
When you put back an older version, your arrangement stays on screen. The next save then asks, because the note has another version than the one you saved.

`Ctrl` or `⌘` with `Z` is for the graph only. It never changes a saved exploration.

### When a save is cut off

If Obsidian stops or the disk is full while a note is written, the note can end in the middle. Before each save over a note, this device keeps a copy of it until the save is done.
The message then says when the save was, and how long the note is now and was before. **Put the note back** gives the text from before the save. If you made the note shorter yourself, do not select it.
Until you put the note back or change it, a save to that note is refused. You can save under another name.
The copy is for a note that nobody changed after the save. If you type in the note, or rename it while Obsidian is closed, the button does not come. Then use File recovery.
When a new note cannot be finished, the message names the file. The plugin does not delete it.

### Without a save

An exploration without a name stays in its tab when you restart Obsidian or update the plugin.
When you leave one, or a saved one with changes, **Go back** in the Actions menu opens it again. It also works after you close the tab or restart. When there are several, you choose from a list.
This device keeps the last ten, outside the vault, so they do not sync.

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

The block is yours. The plugin reads it and never writes to it. The one exception is the block in the note of a saved exploration, which changes when you save that exploration.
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

Undo keeps the last 200 changes, or fewer when they are very large (8 MB together).
They are stored on this device, outside the vault, so they do not sync. Each device undoes only its own changes.
If you move the vault folder or add the vault to Obsidian again, undo starts empty.
The history stays on the device when you remove the plugin.

You cannot undo these:

- Text and properties in companion notes, except a property that you wrote with **Describe** or gave to many images at once. The note editor and File recovery cover the others.
- The companion note that a first region, connection or property makes. It stays, and it can hold your text.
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

The web limits the displayed neighborhood to keep layout work bounded. Groups has no limit.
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

When another program renames the note of an image, the graph finds it by the id in it.
A copy that a sync makes of a note has the same id. The graph knows such a copy by its name, for example “harbour (conflicted copy)” or “harbour 2”, and does not use it.
If only the copy is there, the graph shows no words for the image and writes nothing for it, because the note can still come back. The message names the copy.

- If the note comes back, the graph uses it at once. You do not have to do anything.
- If the note does not come back, give the copy the name of the note.

If an image has two notes, a message says which one the graph uses. Put what you need into that note, and delete the other.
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

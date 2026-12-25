# 0.13.0

Show how any two images connect.

- You remember two images and ask how they belong together. When they were more than three steps apart, you had to open one image after the other until the second one came up. Now select the two and press `W`, or select **Ways** in the toolbar. The menu of an image, the menu of an image file, and the command **Show how two images connect** have it too. With one image or none selected, you choose the others by name.
- The window shows the shortest way, step by step: the image, the words of the line, the next image. Two images with two lines between them show both. If a line was made from a note or a Canvas, a button opens that note or Canvas. If you renamed or deleted it since, the button says that it is not there any more.
- A way can go against an arrow, because a line belongs to both of its images. The step then says so, and says from which image to which the arrow goes. The title of the way counts these steps.
- There can be up to three ways. No two of them have an image between in common, so each one is another reason. The window also says if there are more.
- When no line joins the two, the window says so, says how many lines were looked at, and how many images the lines from each of the two lead to.
- It then looks at what you wrote and did not draw: images that a note shows together, and a property or a tag that two images share. Such a step is called a guess, has a dashed line and a question mark, and is never in the graph. Select **Draw a line** at a step to make it a connection. Undo takes it back.
- **Show in the graph** gives you only the images of the ways, each way in a row. Move them, press `S` to save them, or save them as a Canvas. **Copy as text** makes a list with links for a note.
- An exploration that starts from several images can now show **Only these**, without their neighbors. The choice is in the list with the hops.
- It works without AI, and nothing is sent.

Limits:

- The shortest way comes first, also when a longer one says more. Of two ways with the same number of steps, the one whose lines have words comes first, and then the one past images with few lines.
- A guess uses places in a note with two to four images, and values and tags that 2 to 40 images have. A way has three guesses at most. What you refused is left out, and so are the folders that you left out of **Suggested**. Images that only look the same are not used: ask **Twins**.
- A line between two regions of one image is no step between two images.
- The web shows 150 images. Ways with more images open in Groups.

Also corrected:

- Two images whose names differ only in an emoji, such as `👍.png` and `👎.png`, could change their places in the data. When the first one was deleted or renamed, or the second one came later, the second could get what you had refused about the first. From now on, a refusal also writes down which image it is about. For what you refused with an older version, the first start of 0.13.0 does this, on the device where you refused it. All images keep the ids that they have. One case is left: if such an image was added, deleted or renamed after a refusal in an older version, and Obsidian was started again or 0.13.0 came only then, the refusal can already be at the other image. The graph cannot know this. Refuse it again at the right image.
- With two such names, a device that started before a sync had brought the data wrote a data file of its own. The sync could then take that file for the newer one, and lose the new names of other images. Now the device writes nothing.
- A button that opens the note of a suggestion, of a region or of a saved exploration made an empty file when that note was gone. Now it says that the note is not there. The button of a Canvas does the same.
- When the graph first saw two such images at the same moment, it could show only one of them until the next change in the vault.

Your data files have the same form as before, and 0.12.0 can open them. 0.12.0 does not know **Only these**: it shows such a saved exploration with the neighbors, one hop out. Tested in a desktop vault and in phone emulation. No screen reader and no real phone was used.

# 0.12.0

Turn a Canvas into connections.

- You laid images side by side on a Canvas, drew arrows between them and wrote on the arrows. Until now you had to draw each of these lines again in the graph. Right click the Canvas and select **Turn into connections in the image graph**, or run the command **Turn a canvas into connections**.
- Each arrow between two images is a row, with its words and its direction. New arrows have a tick when the window opens. One press on **Connect** makes the lines of up to 40 rows, and one undo takes them back.
- Two arrows between the same images are two lines when their words or their directions differ. The button says how many lines come.
- An image, a text card and another image in a chain become one line, with the text of the card as its words. A note or a card with arrows to several images, an arrow to a group, and two to four images in one group are rows too. They are a guess, so they have no tick.
- A group with more than four images makes no lines. You can give its images one property instead.
- Nothing is written before you select a button, and the graph never changes the Canvas. The window says how many arrows make no line, and why.
- Read the Canvas again after you changed it: only what is new is asked. An arrow with other words says which line is there already. An arrow whose line you deleted comes back without a tick. What you refused stays refused, on your other devices too.
- Each line has a link to its Canvas as a property. It also works with a Canvas that you saved from the graph: draw more arrows there, and read them back.
- It works without AI, and nothing is sent.

Limits:

- One Canvas at a time, and only when you ask. The graph does not watch it. If you delete an arrow, its line stays.
- A connection joins images. An arrow from an image to a caption or a web page makes no line.
- If you rename the Canvas later, the link in the lines keeps the old name.
- Images that only lie near each other on a Canvas, in no group and with no arrow, are not asked about.

Also corrected:

- When you renamed folders one soon after the other, images without a note sometimes got a new id, and what you refused about them was lost. In a test with 40 folders this was 25 of 160 refusals, and is now none. If another program renames the files while Obsidian is closed, this can still happen.
- A second search for twins with nothing new read all small pictures again. In a vault with 20,000 images it needed more than four minutes, and now it needs less than one second.

Not corrected: if a program changes the pixels of an image and keeps the size and the date of the file, the old answer about its twins stays. Obsidian does not tell of such a change.

Your data files have the same form as before, and 0.11.0 can open them. 0.11.0 does not know what you refused of a Canvas, and leaves those lines as they are. Tested in a desktop vault and in phone emulation. No screen reader and no real phone was used.

# 0.11.0

Find the images that look the same.

- You save a picture, get it again smaller in a message, and make a screenshot of it in a page. Later you do not know which one you described. Select **Twins** in the toolbar, or press `T`. Each row holds images that look the same: in another size, another format, colder, darker, without colour, or turned.
- Select one image first, and `T` asks only about that one. It looks more closely: it also finds many cuts of the image and larger pictures that have it inside. Each row says “Looks the same”, “A part of it” or “A larger picture with it inside”. Below them are images that are only alike.
- The button at the end of a row shows the copies side by side, with their pixels, format, size and date, and how many notes and connections use them. A frame shows where a part is in the larger picture.
- Tick rows and select **Connect**, open the images, or refuse them. A line goes only between two images that were compared with each other. A refusal lasts, and a sync brings it to your other devices. No image is deleted, changed or merged.
- Everything is computed on your device from the pixels. Nothing is sent, and nothing was added that has to be downloaded.

Limits:

- We counted on invented vaults: 97 of 100 copies in another size, format, light or turn were found, and 63 of 100 that were scanned again. Of cuts and screenshots, the search in the whole vault finds few. When you ask about one image, it found a little more than half of them. Your vault can be different.
- “Looks the same” can be wrong. Screens of one app, slides, charts, maps, drawings and receipts that differ only in a small place can count as the same, and so can one picture in other colours. In that vault, 4 of 850 offered pairs were not copies. A vault with many screens and slides gets more of them. Compare the images before you delete anything.
- Mirrored copies, plain surfaces and SVG files are not compared.
- The first search in a large vault waits until the thumbnails of the overview are built. With 20,000 images it then needs about eight minutes, and the rows come during that time. After that only new and changed images are read.

Also corrected:

- When the note of an image was renamed outside Obsidian, and its properties could not be read or had a blank after the first dashes, the image got a second note. The graph now finds the first one, and writes nothing in it.
- When a sync changed a note while the window of suggestions was open, the focus jumped to the first row. It stays where it was, and so does the list.
- Suggested connections: images in one row of a table are side by side, however wide the cells are, and the next row is another place. A short word between two images counts as text. Five images in a list of tasks are named as too many. Images in a block between two lines `%%` and in the folder of your templates are left out. An image in `%%` inside a line of text still counts.
- A note with 5,000 headings no longer holds up the window of suggestions.
- When Obsidian was stopped by force during a change, there was sometimes no undo for it. The step is now kept before the change is written, unless the device is very slow.
- When one image changed, the overview read up to 256 images again. It now reads that one.
- The README now says that Obsidian Sync carries the connections only when **Sync all other types** is on.

Your data files have the same form as before, and 0.10.0 can open them. 0.10.0 does not read which twins you refused, and leaves those lines as they are. Tested in a desktop vault and in phone emulation. No screen reader and no real phone was used.

# 0.10.0

Your notes suggest connections.

- When you put two images side by side in a note, they belong together for a reason that the graph does not know. The graph now shows you such places, and you decide. Select **Suggested** in the toolbar, or press `N`.
- Each row is one place: the images, the note with its heading, and why the images are there, for example “Side by side”. Tick the rows that belong together, write one relation for them, and select **Connect**. The button says how many places and lines that is. If you write nothing, the relation is “same note”.
- Select **Refuse the other 10** for the rows without a tick, and the next rows come. There are at most 12 at a time. Images that stand side by side come first, then the notes that you changed last.
- With three or four images in a row, select an image to take it out. The others are connected, and that image is not suggested with them again.
- Nothing is written before you select a button. The graph does not remind you of suggestions. Only the window says how many places there are.
- All lines of one press are one undo. Each line has the note as a property, with the name that the note has at that moment.
- A refusal lasts. It stays when you rename the image or the note, and a sync brings it to your other devices. **See refused** shows the refused places that your notes still have, to ask about them again.
- The menu of a row can leave out the folder of the note, for example a folder of daily notes.

Limits:

- A place has two to four images: those under one heading, or, when there are more under it, those that stand side by side. A longer row or a collection is not suggested, and the window names the note. We counted this on invented notes: every pair of images in a note gave about 47,600 pairs, and 1 in 100 was meant. With this rule it was about 500 pairs, and 83 to 90 in 100 were meant. Your notes can be different.
- Only images that a note shows count (`![[image]]`), not links to images. Images in a comment (`%%`) and in your templates count too: refuse them, or leave out the folder of your templates.
- A refusal is about the two images, not about the note. Another note with the same two images does not suggest them again.
- If you rename an image outside Obsidian, and it has no note in the graph, its refusals are lost.
- **Undo** in the message after **Connect** takes back the lines and also the refusals of that press. `Ctrl` or `⌘` with `Z` takes back only the lines.

Also corrected:

- When you renamed images one after another so that one got the name that another had just left (a to z, b to a, c to b), the words and connections of one could go to another for good. It happened in about 4 of 100 such chains, also in earlier versions. The graph went by the names in the notes while renames were still waiting. It now waits until they are done.
- When a sync brought the files of a renamed image one after another, the graph could write an older name of the image over the newer one. Then words and connections could go to the wrong image. The graph no longer writes a name that it only guessed.
- When you renamed an image and then put a new picture under its first name, a start with an earlier version could give the words of the one to the other. The graph now writes down which is which when it closes and when it starts. If Obsidian is stopped by force before that, the earlier version can still confuse them.
- When the panel of an image said that its note was away, it still said so after the note was back.
- When you moved a note with a name such as “harbour 2” to another folder, the graph took it for a copy, and told you to give it the name that it had.
- When the note of an image was renamed outside Obsidian and a sync made a copy of it with a name such as “harbour (conflict 2026-12-23)”, the graph used neither, and the next change made a second note. It now uses the one that is not the copy.
- In a narrow pane, some buttons of the toolbar could not be reached. The toolbar now shows the tools without their names, and uses a second row when it must.

Your data files have the same form as before, and 0.9.0 can open them. 0.9.0 does not read the refusals, and leaves them as they are. Tested in a desktop vault and in phone emulation. No screen reader and no real phone was used, and the sync was tested with files that were written on the disk, not with two devices.

# 0.9.0

See what belongs together among hundreds of connected images.

- An exploration that starts with more than 40 images now opens in **Groups**. The images stand in rows, and each frame holds the images that a chain of connections joins. Its title says how many there are and, when there is room, which image is connected with the most others in it. Before, it was a web of lines: with 100 images, each image was 14 pixels wide and more than 1,000 pairs of lines crossed.
- Groups shows every image. Before, an exploration stopped at 150, and of 500 images in 26 groups it showed no group whole.
- Explore one image, and the frames say why the others are there: “shown on · 49 images”, “sold with · 22 images”. An image with two reasons stands in one frame that names both.
- Select an image, and only what is connected with it stays bright. A sentence says how many images that is and by which labels. Up to 40 of its connections are drawn as lines.
- Select the title of a frame to select all of its images. With `Shift`, a title adds its images, and a second press takes them out. A right click or a long press on a title has the actions for all of them, for example **Describe these 49 images…**. **Go to a group…** in the context menu lists every frame by its title.
- Small groups and pairs come last, and images without a connection have a frame of their own.
- **Web** and **Groups** at the top left, or the key `A`, change between the two. The web keeps your arrangement and your pins. A save keeps which one you used.
- The graph remembers on this device which of the two you selected last. After **Web**, each new exploration opens as a web, until you select **Groups**.

Limits:

- A group is only what the connections say. One wrong connection between two groups makes them one group.
- You cannot move or pin images in Groups. Select **Web** for that. The web still shows 150 images at most, and says how many are not in it.
- When you add or remove a connection, the groups are sorted again. The image that you selected stays where it is on the screen.
- With 2,000 images, each image is a few pixels wide until you zoom in, and the title of a small group is only a number. In a very small pane, or with very wide pictures, a frame can have no title. **Go to a group…** has it then.
- Explorations that you saved before open as a web, as you left them. If you go back to 0.8.0, an exploration that you saved in Groups opens there as a web of at most 150 images.
- After a save of an exploration with more than 1,000 connections, the graph can later say which connections are new or not there now, but not which were changed.

Also corrected:

- When the note of an image was renamed outside Obsidian, as a sync or a file manager does, the image lost its words in the graph and got a second note at the next change. The graph now finds the renamed note by the id in it, also when another note has the old name now. The links in the notes of the connected images follow at the next change of the image. It does not guess: when two notes have the id, or when the note names another image, it takes none, and the next change makes a new one. A second note that an earlier version made stays.
- When the first note comes back before you change anything, the graph uses it again. When it comes back later, a message names the two notes and says which one the graph uses.
- **Save** in the panel of an image wrote all that the panel showed when it was opened. What changed in the note since then, by **Describe**, in a tab or by a sync, was lost. Now it writes only what you changed in the panel.
- A copy that a sync made of a note, with an English name such as “a (conflicted copy)” or “a 2”, is not taken for the note. While the note itself is not there, the graph shows no words for the image and writes nothing for it. A message says why, and names the copy. If you want the copy, give it the name of the note.
- When you renamed a note of an image in Obsidian before the graph had made its first change in it, the next change made a second note.
- When you gave an image the name of a deleted one, the two could be confused, and one got the connections of the other. An image that has a note or connections now keeps its own, also when the other one was deleted while Obsidian was closed. An image that has none takes the place of the deleted one, with its connections, as when you put a better copy there.
- When you renamed an image and then put a new picture under its first name, the new one was not in the graph, or it got the words and connections of the renamed one. It is a picture of its own now.
- The first change after a start waited until thousands of notes were checked and all picture sizes were read. In our tests with 6,000 images on a busy computer it took 9 to 57 seconds before, and 0.1 to 2 seconds now.
- When Undo has to wait for a write, it says so. When a later change must be undone first, it names that change.
- On a phone, the bar of Obsidian covered the zoom, the relation and the sentence about the exploration. They stand above it now.
- A connection that began and ended at one point could stop the drawing of the graph.

Your data files have the same form as before. If you go back to 0.8.0 after you renamed an image and put a new one under its first name, 0.8.0 can give the words of the one to the other, so describe the new image first. Tested in a desktop vault and in phone emulation. No screen reader and no real phone was used. The rename by a sync was tested with files that were renamed on the disk, not with two devices.

# 0.8.0

Write a property on the images themselves, one image after another or many at once.

- Press `D`, or select **Describe** in the toolbar, and choose a property such as “artist”. Each image that is large enough on the screen then shows its value on itself, or that it has none.
- Type a value and press `Enter`. The graph writes it and goes to the next image without one. In our test, 30 images with 3 properties each took 4 clicks and about 180 keys that are not letters. With the panel of 0.7.0 it was 180 clicks and about as many such keys, and with its window for many images 196 clicks.
- Select several images to write the same value on all of them: with `Shift`, with a band, or on a phone with **Select several**. The text you typed stays while you select more images.
- You see each change before it is written. The new value stands on the image, the old one is struck through, and a sentence names the property, how many notes change and which values go. When the images do not say the same, the field is empty and says so, and `Enter` there changes nothing.
- The type of a value, its quotes, its place in the note and the remark behind it stay as you wrote them. Lists that differ keep their items and get the new ones.
- Just before each write, the note is read again. If it says something else than you saw, it stays as it is.
- One press is one undo, also after a restart. **Stop** ends a long work before the next note. If you stop it, or if Obsidian stops in the middle, the undo is about the notes that were written.
- What you type belongs to the images and the property that you see at that moment. If you go to another image or another property before you write, the text goes to the list **Not written yet** in the bar, with its image and its property. A write that fails goes there too, with the reason. **Write** writes it where you meant it, **Edit** puts it back in the field, **Drop** removes it, and **Put back** or `Ctrl+Z` takes back a drop.
- This list stays on this device until each text is written or dropped, also after you close the tab or Obsidian, or when Obsidian stops in the middle. It is not in your vault and it is not synced. After a start nothing in it is written by itself: you see what the note says now, and you press **Write**.
- While a value is on its way to its note, the image says “saving”.
- **Describe these…** in the menu of selected or found images goes through only those.
- Undo keeps the last 200 changes. Before, it kept 50.

Limits:

- A value with several lines, or with parts of its own, is not changed here. Change it in the note.
- One press writes one property.
- A value with a remark on its line can be changed, but not taken out, because the remark would go too. The message names the note.
- To write on 1,000 images takes time, because Obsidian writes or makes each note: 12 to 24 seconds in our tests on a busy computer, and 20 to 32 seconds with **Add a property** of 0.7.0. With 1,000 images selected, a key showed its result in about 70 milliseconds; with one image, in less than 10.
- An undo leaves the notes that were made for a value, because undo does not delete files.
- If a data file is damaged, an image that has no note can need that file. Then nothing of that press is written, and **Not written yet** names the file.
- If the computer stops Obsidian in the moment of a write, Obsidian can leave that one note empty. The same can happen when the disk is full; then the bar names the note. Get the note back from File recovery or your sync history.
- The list **Not written yet** is only on this device. Obsidian does not remove it when you uninstall the plugin. Use **Drop all** in the list before that.
- If Obsidian is killed while you type, the letters of the last moment can be missing in the list.
- If Obsidian is killed in the first moment of a redo, and a note of that step was changed since, the graph can take the redo as done. Use Undo, then Redo.
- If you go back to 0.7.0, it refuses to undo a change of 0.8.0 that wrote over a value or took one out, and then changes nothing. In 0.8.0 you can undo it again.

Also corrected: when nobody changed the property since then, its undo gives the same text as before, also the quotes, the order of the lines and remarks between the items of a list. When Obsidian stopped just after it made a note, and the image then got another name, the image kept no link to that note and could get a second one.

Your data files have the same form as before. Tested in a desktop vault and in phone emulation. The names that a screen reader gets were checked, but no screen reader was used. A real sync between two devices was not tested; the changes of a second device were written into the vault as files.

# 0.7.0

Find images by property, tag or relation, and use all of them at once.

- Press `F`, or select **Find** in the toolbar, and type a word. The search reads names, folders, tags, and the properties of images, regions and connections. Before, it read only file names and folders.
- You do not need a query language. The list offers the properties and values that your images have, with the number of images for each. Select one, and it becomes a condition. You can also type a property with its value, such as “artist Turner”, or a whole sentence, such as “Turner before 1910, no region”. The list then offers it as its conditions, and you see them before you choose.
- The found images stay bright in the graph and the others become faint. **Select** makes them the selection, so every tool for a selection works on them. **Explore** opens them as an exploration of at most 150 images. The ⋯ menu saves them as an editable Canvas.
- When nothing is found, the panel says which part of the question finds nothing. It offers similar words, or the question without one of its parts.
- **Save…** keeps the question as a note in the list of saved explorations. When you open it, the question is asked again. The panel says how many images are new and which images do not fit now, and it can select the new ones.
- **Add a property to these images…** gives one property to all of them. It first says how many images get the property, how many need a new note, and how many keep the value that they have. **Cancel** stops the work before the next note and says how many images got the property. One undo takes the property out again, also after a restart. If a note cannot be read when its turn comes, it is not changed, and the message says so. If you changed the property in a note since then, or wrote a remark on its line, the undo leaves that note as it is. The message says how many such notes there are and names two of them. If Obsidian stops in the middle, the undo and the redo are only about the notes that got the property.
- While a saved question is open, the button names its note, such as **Save to “Turner”**. When you remove every condition and word, the panel lets go of the note, and the next save asks for a name.
- The answer follows your notes while they change. While Obsidian is still reading changed notes, the panel says that the answer can change. The question stays in its tab after a restart.
- Keyboard and touch both work: arrow keys move through the list, `Enter` selects, `Shift` + `Enter` adds an image to the selection, and `Escape` clears and then closes.

How values are compared:

- Capitals make no difference. When you type, Latin and Greek accents and Arabic vowel marks make no difference, so “durer” finds Dürer. A condition with “is” does see accents.
- A link is found by the name of its note and by the text that it shows. Each item of a list counts as a value.
- “Before” and “after” work on numbers, years and dates, in the digits of any script. A value such as “c. 1905” is not a number, so no limit finds it. The panel says how many such values there are.
- “Is not” also finds images without the property. The panel says how many.
- Conditions on regions are about one and the same region. Conditions on connections are about one and the same connection, and the images at both ends are found.

Limits:

- “Turner before 1910” is taken as “year is before 1910” when a property holds mostly years or dates. The list also shows the other number properties that the limit can be about, when you type the limit alone.
- When you open a saved question just after a note changed, the panel can need some seconds until it names the new image.
- The name of a new property for many images can have at most 200 letters. A number that would lose digits is refused. Choose the type **Text** to keep it.
- A note whose properties hold only a comment, and no property, is counted as a note that cannot be read. It is not changed.
- An undo that brings a connection back puts its link at the end of the links in the note, not at its old place. No link is lost. 0.6.1 does the same.
- A note that undo leaves empty stays in the vault, because undo does not delete files.
- For more than 2,000 found images, a saved question keeps only their number. It cannot say which ones are new.
- 0.6.0 and 0.6.1 cannot open a saved question. They say that nothing the exploration starts from is in the graph, and they do not change the note. They also cannot undo a property that 0.7.0 gave to many images.
- With 6,000 images and 20,000 connections, a key showed its result in about 10 milliseconds (median), about the same as the search by name of 0.6.0. On a busy computer it took up to 39 milliseconds, and 129 at worst. To add a property to 450 images took 2 to 13 seconds, and the undo took 1 to 3 seconds.

Also corrected: when two images have the same name and a different file type, for example `boat.png` and `boat.jpg`, the panel could show the properties of the note of the other image.

Also corrected: when the plugin was switched off and on while it still read a large graph, the graph could not open until Obsidian restarted. Now it opens, or it opens after you switch the plugin off and on once more.

Your data files have the same form as before. Tested in a desktop vault and in phone emulation. The names that a screen reader gets were checked, but no screen reader was used. A real sync between two devices was not tested; the changes of a second device were copied into the vault file by file.

# 0.6.1

A repair. The plugin no longer rewrites the properties of your notes.

- **What was wrong:** the plugin keeps a note for each connected image, and writes links to the connected images in its properties. When it did that, all properties of the note were written again. Comments in the properties were lost, and quotes and numbers could change their form. In a note with old or damaged text encoding, a letter could be lost for good. The values themselves stayed. This happened at a start since version 0.2.2, when links were missing, and since 0.1.0 when you changed a connection, a region or the properties, or renamed an image.
- **Now** only the lines of the property that changes are written, and every other character stays. At a start, the plugin only adds links that are missing. When nothing is missing, it writes nothing.
- A note that the plugin cannot read for certain is left as it is, and a message names it. The links to other images in that note can then be out of date.
- **Properties** in the graph no longer deletes a value that it cannot show.
- **Add this view to a note…** no longer removes empty lines at the end of the note.

The plugin cannot bring back what earlier versions removed. Obsidian's **File recovery**, your sync history or a backup can have the older note.

When you rename an image in Obsidian, Obsidian itself updates the link in the image's note, and then writes all properties of that note again. The plugin cannot prevent that.

# 0.6.0

Name an exploration, and open it again as you left it.

- **Save** an exploration under a name (`S`). It keeps the images it starts from, the number of steps, the expanded neighbours, the place of each image, the pins, the relation filter, the selection with its path, and the part that was in view. Before, all of that was gone when you went back to the vault, started another exploration, closed the tab or restarted.
- **Saved** in the toolbar (`O`) lists your explorations with the last changed first. Search by name or by the images they start from.
- Each one is a note in `_Image Graph/Explorations`. You can link to it, embed it, write in it, rename it and move it like any note. It shows a picture of the exploration with a button that opens it.
- Images and connections are always shown as they are now. When something is different since you saved, the graph says how many images, connections and regions are new, changed or not there now. It names the images that are not there now, and it can select the new ones. When the file of an image is gone, the graph says it until your next save, and you can remove that image from the exploration. The other images keep their places. An image that you renamed in Obsidian does too.
- An image that is not on screen at a save, because its connections have not arrived or you chose fewer steps, keeps its place and its pin in the note. The message says how many there are.
- An exploration that you did not save also stays in its tab after a restart or an update of the plugin. When you leave one or close its tab, **Go back** in the Actions menu opens it again, also after a restart. This device keeps the last ten.
- A save over an older version, a new name and a removal can each be put back: with a button in the message, or with **Put back** in the Actions menu. That is possible until you do the next of these, or until the plugin or Obsidian restarts. When the note was changed since a save, it stays as it is, and the message says so. `Ctrl` or `⌘` + `Z` is for the graph only, as before.
- When the note has another version than the one that this tab opened or saved, a save asks you: keep both, or replace the other version. If yet another version arrives while you read, it asks again.
- A line in the block that the plugin cannot use stays in the note, and the rest opens. The next save writes it as a remark, so it has no effect later. A line with a setting that this version does not know stays as it is. A note that is cut short opens as far as it goes, and nothing is written to it.
- When a save fails, for example because the disk is full, the message says whether the note is as it was, has another version, or may be cut short. For a note that may be cut short, **Put the note back** gives the text from before the save. The same button comes at the next start when Obsidian stopped while it wrote a note. The plugin never does this by itself, and it deletes no file that it could not finish.

Also corrected: a graph block in a note could be drawn in dark colours and at the wrong width in a light theme. The letter keys of the graph did not work on keyboards that type other letters than Latin ones. They now work by the place of the key. This was tested with key events of Russian, Greek, Arabic, Thai, Hindi and Malayalam layouts, and not on real keyboards. Messages of the plugin now stand in one box, so that a button does not move when an older message goes away.

An exploration shows at most 150 images, as before, and it now says how many are left out. The images that you pinned or had on screen stay when new ones arrive. Your data files have the same form as before. Tested in a desktop vault and in phone emulation. A real sync between two devices was not tested; the second device was an edit of the file. The full disk was imitated: Obsidian's own write was stopped in the middle. The stop of Obsidian was real: a write of its own was cut, and the app was killed.

# 0.5.0

Undo still works after a restart.

- A move, a region, a connection or a deletion can be undone after you restart Obsidian, after the plugin is updated, and after a phone closes the app. Before, each of these emptied the undo history. Redo is kept too.
- The Actions menu shows what the next undo takes back, when you made the change, and on what. The graph asks before it undoes a change from before the restart or from more than an hour ago. One answer covers the changes of that hour.
- An undo is refused when the same image, region or connection was changed by something else: another device, an edit by hand, or a backup. The graph reads the data files again first, so a change that a sync has already written to this device counts too. The message gives the reason, and nothing is changed. Before, undo wrote over such a change.
- A refused step does not stop the older ones. When there is an older one, the message says that you can undo again to go past the refused step.
- Undo after you rename an image keeps the new name. Before, the image lost its regions and connections, because undo brought back the old path.
- If the app closes in the middle of a change to many images, undo takes back the part that was saved.
- Undo of a move of 1,000 images takes 0.1 to 0.3 seconds in a vault of 6,000 images. Before, it took 0.7 to 2.3 seconds.
- While a sync writes many files, the graph shows the changes about every second. Before, it waited until the sync paused.
- When you switch the plugin on or update it, it does not move an extracted image and does not draw a connection again that you removed.
- A new image width does not undo a move that arrived a moment before.
- Two stylesheet rules that Obsidian 1.7.4 supports only in part are gone.

The history is on this device, outside the vault. It does not sync, so a device undoes only its own changes. It keeps the last 50 changes, or fewer when they are larger than 8 MB together. Your data files have the same form as before, and 0.4.0 can open them.

Undo does not cover text and properties in image notes, or files that the graph makes. Undo no longer offers “rename companion notes”, which the plugin does by itself. Tested in a desktop vault and in phone emulation.

# 0.4.0

One damaged file no longer stops the graph. The rest opens, and the damaged file is named and never overwritten.

- The graph opens when a data file is cut short, empty, or holds a record or a letter that cannot be read. Before, one such file of up to 192 stopped the plugin loading.
- One bad record costs that record only. The other records in its file can still be changed, and the bad record stays in the file exactly as it was.
- **Show damaged data files** names each damaged file, what is missing because of it, and what you can do. A red button in the graph and a message at the start open the same list. It also lists connections that your image notes still name and the graph cannot read.
- Restore the file from your sync history or a backup, and the graph reads it again without a restart. If you rename an image before you restore the file, the image keeps its regions and connections. If the backup is older than a rename, the image note tells the graph which image it is.
- A data file that disappears while the graph is open counts as missing, not as empty. A sync tool can delete a file before it restores it. The graph keeps showing what the file held, and saves nothing in its place.
- Or continue without a backup, for one file or for all at once. The plugin saves an exact copy of each file in `_Image Graph/Damaged` and checks it, then keeps every record it can show.
- If a file is damaged while the graph is open, the graph keeps showing its last good reading.
- A change that belongs in a damaged file is refused before anything is written. So is a change that a missing record could make wrong, such as deleting a region that an unread connection may use. Undo waits until the file can be read.
- An image that you move goes back to its place if the move cannot be saved.

Also corrected: **Extract region** failed in Obsidian 1.16 with “Tainted canvases may not be exported”.

When the graph opens, it adds missing connection links to image notes, and it no longer removes a link that it cannot explain. Such a link leaves a note only when you change that connection, or when you continue without a backup. Tested in a desktop vault and in phone emulation.

# 0.3.0

Works with Image Annotation 0.2, where a region is a note.

- An image note's `annotations` property links the notes of the regions Image Annotation drew on the image: `[[Regions/Eyes|Eyes]]`. Selecting such a region offers **Open region note**, and an image extracted from one records the note as `region_note`.
- A new image note is never named exactly as the note its picture came from, which read as the article itself in note search. A snapshot Image Annotation named `<source note> - image - d857` gives its note the same name; another picture with a known source note is `<source note> - image - b2df`.
- A note's name is now set once. Each load renamed every image note to the naming rule's current answer, so a note could change its name without anyone renaming it. Only notes in the old `_Image Graph/Images` folder are still moved. Loading no longer reads every image note's properties to decide this.

Image Annotation 0.1 attachments are no longer read. With Image Annotation 0.1, regions still show, without links to notes.

# 0.2.3

Explore a selection, and a graph that holds still.

- **Explore** acts on every selected image. With several starting images none is anchored, so all of them can be moved and pinned: a smaller space to arrange and draw connections in. The status line traces a path from whichever starting image reached the image you select.
- Drawing a connection while exploring moves nothing. The view rebuilds on every change, and before this every image of a multi-image exploration moved by hundreds of pixels each time; an anchored exploration re-seeded every unpinned image when one new image arrived. A rebuild now holds every placed image and places only newcomers; changing the depth or expanding an image lets unpinned images settle again from where they were.
- The exploration layout settles. Its force pass cools over its last third and stops when nothing moves; at a fixed step it never settled at all. A multi-image exploration puts the starting images on the inner ring and their neighbours around them.
- A selection of more images than the exploration limit is capped and says so, like a neighbourhood that size.

The file explorer follows the selection.

- Select one image and the file explorer highlights its file, and scrolls to it if auto-reveal is on, as it does for the open note. Focus stays on the canvas.

Right-click menus, keys and the toolbar agree.

- A right-click on one of several selected images keeps the selection, so the menu acts on all of them. It used to collapse the selection to that image, and the multi-image items could only be reached from the empty canvas beside them.
- One menu, in sections: the thing under the pointer, the view, undo and redo, export, and delete last. A right-click on an image, a region or a connection shows only that thing; the empty canvas, the Actions button and Shift+F10 show the view too. Every item has an icon. **Example connections** is a command, not a menu item.
- **X** and **P** expand and pin the whole selection, as the menu does. Pin over a set is one state: all pinned becomes all free, anything else becomes all pinned.
- The Actions menu offers Back to the vault, Fit everything, Zoom to the selection and Move images, which were keyboard-only.

The properties panel is one line per property.

- Name, format, value and a small × on one line, as in Obsidian's own Properties. Lists and groups open beneath their row. Placeholders replace the repeated captions and the help paragraphs; a reserved name is reported on its row as it is typed.
- The panel names what is chosen: an image with its thumbnail, name and folder; a connection's two ends; a region's label. Save stays in view at the bottom.

Fixed:

- Some cards in the whole-vault view stayed blank until you zoomed in. Their atlas tiles had been saved fully transparent: a page that inherited its canvas from the previous layout was resized, and resizing clears a canvas. Tiles are no longer wiped, a blank tile in a saved page is decoded again, and the vault repairs itself on the next open.
- On the first paint after a plugin reload the vault was sometimes at 0% in the top-left corner, or at 100% on the origin. The first fit now waits for both the images and a laid-out pane, whichever arrives last.

# 0.2.2

Regions from the Image Annotation plugin.

- Regions drawn in Image Annotation appear on their images with a dashed outline. The graph reads that plugin's index and never writes to it.
- Select one to see the notes it is attached to. Open it in Image Annotation, or open that plugin's editor on any image, while it is loaded.
- Connections can reach a foreign region. **Remove connections to deleted Image Annotation regions** clears the ones whose region is gone, and undo restores them.
- Extracted images are named after their region and source, `Dark water · Harbour at dusk.png`, instead of an id.
- An extracted image's companion links to the notes its Image Annotation region was attached to. Companion notes that already exist carry an `annotations` property with the same links.
- A web image Image Annotation saved gets a companion named after the note it was clipped from, with `source_url` and `source_note`.

Snapshots and note embeds draw what the workspace draws.

Also in this release:

- Labels on the canvas are set in the theme's font. They were a generic family; exports and embeds had already been corrected.
- TIFF images the catalog holds are now offered by **Explore the active image**, **Find the active image** and the file menu, and a change to one refreshes the graph.
- A companion note with Windows line endings is read by the extraction backfill, as the store already read it.
- Internal: the graph's traversal, force layout, edge endpoints and region-shape algebra are four modules (they were one file); one Palette for both renderers; the route limits declared once; the decode-slot count and the two cache budgets named once; the property editor reads the input it holds rather than re-finding it; focusing an image uses the one fit.


- Labels and captions in exports and embeds used a font string the canvas cannot parse, so they were drawn at 10px in the default face. They now use the interface font at the intended size.
- Connections in a snapshot go around the images between their ends, as they do in the workspace, instead of cutting through them.
- A missing image is painted in the error colour in a snapshot, as in the workspace, instead of looking like an ordinary card.
- Regions from Image Annotation are dashed in a snapshot, as in the workspace.
- A recording canvas in the tests holds the still renderer to what the workspace draws.

# 0.2.1

A clearer exploration graph.

- Images occupy hop-based bands around the starting image. Fit connections centers the starting image.
- Relevant connections stand out. Other connections and region outlines stay faint.
- Selection and hover reveal relation labels. Labels avoid images, captions, and other labels.
- Extracted images use their region names as captions. Full filenames remain in Properties.
- Connections route around unrelated images where a short route is available.
- Layout spacing reserves room for captions and keeps manually pinned images fixed.

Checked in Image vault with 20,005 images and a 16-image, three-hop exploration.
All 76 behavior tests and the release-script test pass.
Physical mobile interaction and multi-device synchronization remain unverified.

# 0.2.0

Canvas interaction, after a study of Penpot's workspace.

- One selection replaces three fields that were kept in step by hand. Two states
  the old model could reach are now unrepresentable: an image ringed while a
  connection was edited, and a region edited while its image was deselected.
- The wheel scrolls the canvas and `Ctrl` or `⌘` with the wheel zooms, which is
  what Obsidian's own canvas does. **A plain scroll no longer zooms.** A
  trackpad can now pan, which it could not before.
- The pointer names what it is over before you press: a ring on the image or
  region under it, a thicker connection, and a cursor that says which.
- Shift-drag selects every image the band touches. Dragging one image of a
  selection carries all of them. Arrow keys move the selection one grid step,
  five with `Shift`.
- A selected region carries grips. Dragging one resizes it; before this a region
  could only be redrawn or typed as numbers.
- `?` lists every shortcut. `Shift` with `0`, `1` or `2` zooms to 100%, to
  everything, or to the selection.
- A spatial index backs the renderer and the hit test, so both cost the viewport
  rather than the vault.

Verified against the same vault of 20,005 generated images with trusted input:
band selection, a region grip resizing and saving, several images moving
together, and hover naming an image against a region. See
[performance](https://github.com/micahchoo/image-graph/blob/0.2.0/docs/PERFORMANCE.md)
and [verification](https://github.com/micahchoo/image-graph/blob/0.2.0/docs/verification.md).

# 0.1.0

First release.

- Open every image in the vault as one workspace, with thumbnails at each zoom level.
- Draw rectangle and polygon regions that stay inside their parent image.
- Connect images, regions, or both, and label each connection through its `relation` property.
- Describe any selection with named properties in Text, Number, List, or group form. No YAML is required.
- Explore one image through one, two, or three connection steps, expand single neighbors, pin images, and trace the shortest path between two of them.
- Create a new image from a region, with a companion note recording its source image and source region.
- Export the current graph, the selection, or the whole vault as an editable Canvas, or the viewport as a visual snapshot.

Image properties and tags live in ordinary companion Markdown notes, so they stay readable with the plugin disabled. See the [storage guide](https://github.com/micahchoo/image-graph/blob/0.1.0/docs/guide.md).

Verified on desktop against a vault of 20,000 generated 2048 × 2048 images. Physical mobile interaction, multi-device synchronization, and performance for other image formats and sizes are not verified. See [development verification](https://github.com/micahchoo/image-graph/blob/0.1.0/docs/verification.md).

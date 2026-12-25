/** One grid step in the whole-vault layout, and the long stride. */
export const NUDGE=40, STRIDE=200;

/** What a keystroke asks for. The view switches over this exhaustively, so a command added
 * here without a branch there does not compile. Penpot keeps the same split: a table of
 * shortcuts in data/workspace/shortcuts.cljs, and handlers that read it. */
export type Command=
 |{kind:'cancel'}
 |{kind:'mode';mode:'rect'|'polygon'|'move'}
 |{kind:'connect'}|{kind:'explore'}|{kind:'expand'}|{kind:'pin'}|{kind:'properties'}
 |{kind:'home'}|{kind:'zoom';to:'reset'|'all'|'selection'}
 |{kind:'arrange'}|{kind:'save'}|{kind:'open'}|{kind:'find'}|{kind:'describe'}|{kind:'suggest'}|{kind:'twins'}|{kind:'ways'}|{kind:'finish'}|{kind:'delete'}|{kind:'menu'}|{kind:'help'}|{kind:'undo'}|{kind:'redo'}
 |{kind:'nudge';dx:number;dy:number;far:boolean};

const ARROWS:Record<string,[number,number]>={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]};

/**
 * The letter a key stands for. A keyboard for Cyrillic, Greek or Hebrew has no Latin letters, so its
 * key answers by its place. A Latin letter says what it is, wherever the layout has put it.
 */
const letter=({key,code}:KeyboardEvent):string=>/^[^\p{ASCII}\p{Script=Latin}]+$/u.test(key)&&/^(Key[A-Z]|Digit0)$/.test(code??'')?code.replace(/^Key|^Digit/,'').toLowerCase():key.toLowerCase();

/** The keystroke a canvas event asks for, or null when the canvas should not answer it.
 * Space is excluded here: it is held, not pressed, so the view tracks it directly. */
export function commandFor(event:KeyboardEvent):Command|null{
 // The canvas is the editor here, so it answers the editor's chord. Every other chord
 // belongs to Obsidian, and a plugin command bound to Mod+Z would take it vault-wide.
 if(event.ctrlKey||event.metaKey){
  if(!event.altKey&&letter(event)==='z')return{kind:event.shiftKey?'redo':'undo'};
  return null;
 }
 if(event.altKey)return null;
 const key=letter(event),arrow=ARROWS[key];
 // One command either way. What an arrow does is the tool's business, not the key's:
 // Navigate walks the selection from image to image, Move carries the images.
 if(arrow)return{kind:'nudge',dx:arrow[0]*(event.shiftKey?STRIDE:NUDGE),dy:arrow[1]*(event.shiftKey?STRIDE:NUDGE),far:event.shiftKey};
 if(event.shiftKey){
  if(key==='0')return{kind:'zoom',to:'reset'};
  if(key==='1')return{kind:'zoom',to:'all'};
  if(key==='2')return{kind:'zoom',to:'selection'};
  if(key==='f10')return{kind:'menu'};
  if(key==='?'||key==='/')return{kind:'help'};
  return null;
 }
 switch(key){
  case'escape':case'v':return{kind:'cancel'};
  case'r':return{kind:'mode',mode:'rect'};
  case'g':return{kind:'mode',mode:'polygon'};
  case'm':return{kind:'mode',mode:'move'};
  case'c':return{kind:'connect'};
  case'e':return{kind:'explore'};
  case'x':return{kind:'expand'};
  case'p':return{kind:'pin'};
  case'i':return{kind:'properties'};
  // A key that is held must not save thirty times, or type into the field that its first press opened.
  case's':return event.repeat?null:{kind:'save'};
  case'o':return event.repeat?null:{kind:'open'};
  case'f':return event.repeat?null:{kind:'find'};
  case'd':return event.repeat?null:{kind:'describe'};
  case'a':return event.repeat?null:{kind:'arrange'};
  case'n':return event.repeat?null:{kind:'suggest'};
  case't':return event.repeat?null:{kind:'twins'};
  case'w':return event.repeat?null:{kind:'ways'};
  case'0':return{kind:'home'};
  case'enter':return{kind:'finish'};
  case'delete':case'backspace':return{kind:'delete'};
  case'contextmenu':return{kind:'menu'};
  case'?':return{kind:'help'};
  default:return null;
 }
}

/** Commands that must not also reach Obsidian. */
export function swallows(command:Command):boolean{
 return command.kind==='nudge'||command.kind==='delete'||command.kind==='menu'||command.kind==='help'||command.kind==='zoom'
  ||command.kind==='undo'||command.kind==='redo'||command.kind==='save'||command.kind==='open'||command.kind==='find'||command.kind==='describe'||command.kind==='suggest'||command.kind==='twins'||command.kind==='ways';
}

/** The panel `?` opens. Every row names a key this file answers. */
export const SHORTCUTS:Array<{group:string;rows:Array<[string,string]>}>=[
 {group:'Move around',rows:[
  ['Drag','Pan the canvas'],
  ['Wheel / two fingers','Scroll the canvas'],
  ['Ctrl or ⌘ + wheel','Zoom at the pointer'],
  ['Space + drag, middle drag','Pan from anywhere'],
  ['0','Fit the canvas, or leave a connection map'],
  ['Shift + 0 / 1 / 2','Zoom to 100% / everything / the selection'],
 ]},
 {group:'Select',rows:[
  ['F','Find images by a word, a property, a tag or a relation'],
  ['Click','Select an image, region or connection'],
  ['Shift + click','Add an image to the selection, or take it out'],
  ['Shift + drag','Select every image the band touches'],
  ['Arrows','Navigate: go to the next image · Move: shift by one grid step'],
  ['Shift + arrows','Navigate: add that image to the selection · Move: shift five steps'],
  ['Tab','Leave the canvas. The arrows travel it, so Tab is never trapped'],
  ['Delete','Delete the selected region or connection'],
 ]},
 {group:'Build',rows:[
  ['R','Draw a rectangle region'],
  ['G','Draw a polygon region · Enter closes it'],
  ['C','Connect from the selection'],
  ['M','Move images · drag one to carry the whole selection'],
  ['Drag a grip','Resize the selected region'],
  ['N','Look at the connections that your notes suggest'],
  ['T','Find the twins of the selected image, or of every image when not one is selected'],
  ['I','Open properties'],
 ]},
 {group:'Describe',rows:[
  ['D','Write a property on the images themselves'],
  ['Enter','Write what is typed, and go to the next image without a value'],
  ['Page Down / Page Up','Go to the next image, or to the one before'],
  ['Arrow down / up','Put a value from your notes into the field'],
  ['Escape','Drop what is typed. Then close'],
 ]},
 {group:'Explore',rows:[
  ['E','Explore the selected images and their connections'],
  ['W','Show how two images connect: the two selected ones, or others that you choose'],
  ['A','Show the exploration in groups, or as a web'],
  ['X','Expand the neighbours of the selected images'],
  ['P','Pin the selected images, or unpin them when all are pinned'],
  ['S','Save this exploration under a name, or save its changes'],
  ['O','Open a saved exploration'],
  ['Right click, long press, Shift + F10','Actions for what is under the pointer'],
  ['Ctrl or ⌘ + Z','Undo the last change to the graph'],
  ['Ctrl or ⌘ + Shift + Z','Redo it'],
  ['?','This panel'],
  ['Escape or V','Cancel and go back to panning'],
 ]},
];

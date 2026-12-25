import {FuzzySuggestModal, ItemView, Menu, Modal, WorkspaceLeaf, setIcon} from 'obsidian';
import type {App, ViewStateResult} from 'obsidian';
import type {Camera, Direction, EdgeRecord, Endpoint, GraphHost, GraphSnapshot, ImageRecord, Point, Properties, Rect, RegionRecord, RegionShape, ViewFrame} from './types';
import {edgeEndpoints} from './edge-endpoints';
import {parseRegionShape, regionHandles, resizeRegion, type HandleId} from './region-shape';
import {relationNames} from './traversal';
import {isRecord, relationOf, RESERVED_KEYS, propertyMessage} from './properties';
import {isForeignRegion} from './annotations';
import {renderPropertyBuilder} from './property-builder';
import {EXPLORE_LIMIT, Exploration, type Arrange} from './exploration';
import {groupTitle, sheetText, tiesOf, tiesText, type Group} from './groups';
import {fingerprint, readBlock, savedFind, writeBlock, type SavedExploration, type SavedFind} from './saved-exploration';
import {FindPanel} from './find-panel';
import {findNews} from './find-news';
import {SuggestModal} from './suggest-modal';
import {TwinModal} from './twin-modal';
import {WaysModal} from './ways-modal';
import {openNote} from './open-note';
import type {Way} from './ways';
import {BoardModal} from './board-modal';
import {DescribeBar} from './describe-bar';
import {readingOrder} from './describing';
import {PropertyModal} from './property-modal';
import {NO_QUESTION, asks, describe, fieldOffers, images as countImages, readQuestion, writeQuestion, type Question} from './question';
import {isProperty} from './facts';
import {gridSize, packRows, rowWidth} from './layout';
import {listNames, type SavedNote, type WayBack} from './explorations';
import {say, unsay} from './say';
import {limitText, newsText, readKept, type Kept} from './exploration-session';
import {DifferentModal, ExplorationPicker, GroupPicker, LeftPicker, NameModal, type Choice} from './exploration-modals';
import {renamed} from './renames';
import {baseName} from './links';
import {NOTHING, imageSelection, keepImages, type Selection} from './selection';
import {neighbourInDirection} from './spatial';
import {GraphScene, type Hit} from './scene';
import {CanvasRenderer} from './canvas-renderer';
import {SHORTCUTS, commandFor, swallows, type Command} from './shortcuts';
import {noteBlock} from './blocks';
import {themePalette} from './presentation';
import {MAX_FIT_SCALE, boxAround, cameraOver, fitBox, scrollBy, scrollIntoView, toWorld, viewportRect, wheelGesture, zoomAt as zoomCameraAt} from './camera';
import {overlaps, rectBetween} from './geometry';
import {type Draft, type Mode, type Pinch, dragBecomes, movedEnough, pinchFrom, pinchStep, pressIntent, regionFromDrag} from './gestures';

export const VIEW_TYPE='image-graph-view';

/** The relations the vault uses, with how much each one joins, so the list is worth reading. */
class RelationPicker extends FuzzySuggestModal<string>{
 private counts:Map<string,number>;
 constructor(app:App,private names:string[],snapshot:GraphSnapshot,private chosen:(name:string)=>void){
  super(app);this.setPlaceholder('Explore every connection of one relation');
  this.counts=new Map();
  for(const edge of snapshot.edges){const name=relationOf(edge.properties);if(name)this.counts.set(name,(this.counts.get(name)??0)+1);}
 }
 getItems(){return this.names;}
 getItemText(name:string){const count=this.counts.get(name)??0;return `${name} — ${count} connection${count===1?'':'s'}`;}
 onChooseItem(name:string){this.chosen(name);}
}
/** Work the owner began and has not committed. One field, so cancelling is one assignment. */
interface Drag {pointer:number;kind:'waiting'|'pan'|'image'|'region'|'marquee'|'handle';start:Point;screen:Point;origin:Camera;hit:Hit|null;imageId?:string;origins?:Map<string,Rect>;marquee?:{base:ReadonlySet<string>;last:Point};forcePan:boolean;forceMove:boolean}
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
/** World units added to a box before fitting, so captions and rings are not clipped. */
const FIT_MARGIN=100;
/** The zoom and status strip along the bottom, which a fit lifts the picture clear of. */
const FOOTER_BAND=35;
/** How long the canvas waits with the answer to a question. */
const FOUND_MS=160;
/** Narrower than this and the pane is not laid out yet, whatever the observer says. */
const MIN_VIEWPORT=200;
/** An image narrower than this shows too little of what is written on it. */
const READABLE=130;
/** Kept on the device for this vault, and in no note: how one screen shows a large exploration says nothing about another. */
const ARRANGE_KEY='image-graph-arrange';
const copy=(r:Rect):Rect=>({x:r.x,y:r.y,width:r.width,height:r.height});
const relation=(e:EdgeRecord)=>relationOf(e.properties)??'related to';

/** The start of an exploration in words, for one that has no name. */
const aboutOf=(saved:SavedExploration):string=>saved.relation!==null?`every “${saved.relation}” connection`:`the exploration of ${listNames(saved.starts.map(ref=>baseName(ref.path)))}`;
const sentence=(text:string):string=>text.charAt(0).toUpperCase()+text.slice(1);
/** Why a saved exploration has nothing to show. */
const nothingOf=(saved:SavedExploration):string=>saved.relation!==null?`No connection is labelled “${saved.relation}” now, and the ones it showed are not there.`:`Nothing this exploration starts from is in the graph now${saved.starts.length?`: ${listNames(saved.starts.map(ref=>ref.path))}`:''}.`;

export class ImageGraphView extends ItemView {
 private canvas!:HTMLCanvasElement;
 private inspector!:HTMLElement;
 private status!:HTMLElement;
 private pathText!:HTMLElement;
 private explorationControls!:HTMLElement;
 private depthSelect!:HTMLSelectElement;
 private relationSelect!:HTMLSelectElement;
 private drawingControls!:HTMLElement;
 private finishButton!:HTMLButtonElement;
 private undoPointButton!:HTMLButtonElement;
 private drawingText!:HTMLElement;
 private announcer!:HTMLElement;
 private zoomBar!:HTMLElement;
 private zoomLabel!:HTMLButtonElement;
 private vaultButton!:HTMLButtonElement;
 private exploreButton!:HTMLButtonElement;
 private renderedWhere:boolean|null=null;
 // Written only when they change: the status is read every frame and writing it every frame
 // both costs a layout and, as a live region, talked over the gesture.
 private statusText='';
 private renderedZoom='';
 private renderedJob='';
 private jobChip!:HTMLElement;
 private jobText!:HTMLElement;
 private jobStop!:HTMLButtonElement;
 private damageChip!:HTMLButtonElement;
 private renderedDamage=0;
 private announced='';
 private propertyBuilders:Array<{dispose():void}>=[];
 /** What is on screen, where it is, and what is under a point. Needs no DOM. */
 private readonly scene:GraphScene;
 /** One frame of canvas. Owns the tile mosaic; reads the scene and the frame's state. */
 private renderer!:CanvasRenderer;
 private camera:Camera={x:0,y:0,scale:1};
 private draft:Draft|null=null;
 private mode:Mode='select';
 // The toolbar says which mode is on. Mode is also assigned outside setMode, so the
 // buttons follow the field from the frame and write to the DOM only when it changes.
 private modeButtons:Array<{button:HTMLButtonElement;mode:Mode}>=[];
 private renderedMode:Mode|null=null;
 private drag:Drag|null=null;
 // What the pointer is over, and where it last was. A pointer can report far more moves
 // than there are frames, so the hit test runs once per frame instead of once per move.
 // It is frozen while a gesture runs, so a target cannot flicker out from under a moving
 // pointer — Penpot holds hover-ids still during :move likewise.
 private hover:Hit|null=null;
 // Held in client coordinates, so panning under a still pointer resolves a new target.
 private hoverPoint:{clientX:number;clientY:number}|null=null;
 private hoverRead:{clientX:number;clientY:number;camera:Camera;mode:Mode}|null=null;
 private pointers=new Map<number,Point>();
 private pinch:Pinch|null=null;
 private space=false;
 private longPress:number|undefined;
 private zoomTimer:number|undefined;
 private zoomCursor:'zoom-in'|'zoom-out'|null=null;
 private raf=0;
 private active=false;
 private initialized=false;
 private observer:ResizeObserver|null=null;
 private metadataTicket=0;
 private unsubscribe:(()=>void)|null=null;
 private unsubscribeJobs:(()=>void)|null=null;
 private stats={visible:0,drawMs:0,frameMs:0};
 private lastDraw=0;
 // A thumbnail arriving changes what the cached mosaic should show; a redraw alone keeps the old one.
 /** The note that the exploration on screen belongs to, and its block as this tab last saw it. */
 private note:{path:string;base:string}|null=null;
 /** What the note has now: the same, something else, or it is gone. */
 private standing:'same'|'different'|'gone'='same';
 /** The arrangement as it was opened or saved. */
 private clean='';
 private news:{text:string;images:string[];gone:boolean}|null=null;
 private card!:HTMLElement;
 private cardName!:HTMLElement;
 private cardState!:HTMLElement;
 private cardSave!:HTMLButtonElement;
 private arrangeButtons:Array<{button:HTMLButtonElement;arrange:Arrange}>=[];
 private cardNews!:HTMLElement;
 private renderedCard='';
 /** What a restart left in this tab, until the graph has been read. */
 private restoring:Kept|null=null;
 /** Counts what was put on screen, so that a slow reading never replaces a later choice. */
 private shows=0;
 /** What to look at when the pane has a size. */
 private wanted:Rect|null=null;
 /** The last part of the layout that was in view. A tab in the background has no size to ask. */
 private inView:Rect|null=null;
 /** The view an exploration was opened with. While nobody moves, that is what a save keeps: another size of the tab shows more, and each save would grow it. */
 private opened:{view:Rect;camera:Camera}|null=null;
 private keptState:unknown[]=[''];
 private finder!:FindPanel;
 private describer!:DescribeBar;
 /** The images of the question, for the frame. The same object until the answer changes. */
 private foundSet:ReadonlySet<string>|null=null;
 private foundOf:readonly string[]|null=null;
 private foundTimer:number|undefined;
 /** The note the question on screen is saved in. */
 private findNote:{path:string;base:string}|null=null;
 /** What was saved or opened last. The panel compares its answer with this each time it shows one. */
 private since:{find:SavedFind;more:string}|null=null;
 private saves:Promise<unknown>=Promise.resolve();
 /** Saves that are not finished. */
 private saving=0;
 /** Where an exploration was written last, and what it was then, also after it left the screen. */
 private readonly written=new WeakMap<Exploration,{path:string;base:string;clean:string}>();
 /** A name is being asked for. */
 private asking=false;
 private checkTimer:number|undefined;
 private redraw=()=>{this.renderer?.invalidate();this.schedule();};
 constructor(leaf:WorkspaceLeaf,private readonly host:GraphHost){super(leaf);this.scene=new GraphScene(host);}
 getViewType(){return VIEW_TYPE;}
 getDisplayText(){return 'Image graph';}
 getIcon(){return 'images';}
 get positions(){return this.scene.positions;}
 private get snapshot(){return this.scene.snapshot;}
 private get exploration(){return this.scene.exploration;}
 private set exploration(next:Exploration|null){this.scene.exploration=next;}
 private get selection(){return this.scene.selection;}
 private get selected(){return this.scene.selectedImages;}
 private get selectedRegion(){return this.scene.selectedRegion;}
 private get selectedEdge(){return this.scene.selectedEdge;}
 private get polygon(){return this.draft?.kind==='polygon'?this.draft:null;}
 private get pending(){return this.draft?.kind==='connect'?this.draft.source:null;}
 /** The image the explorer was last pointed at, so a marquee redrawn over the same one image
  * does not ask again; null whenever the selection is not exactly one image. */
 private mirrored:string|null=null;
 private setSelection(next:Selection){this.scene.setSelection(next);this.followSelection();}
 /** One image chosen is one file, and the explorer follows it as it follows the open note.
  * Both writers of the selection — `setSelection` and `select` — end here. */
 private followSelection(){
  if(!this.drag)this.describer?.follow();
  const images=this.scene.selectedImages,single=images.size===1?[...images][0]:null;
  if(single===this.mirrored)return;
  this.mirrored=single;if(single)this.host.showInExplorer(single);
 }
 /** Connections are measured against the polyline the last frame drew. See `scene.hit`. */
 private hit(p:Point){return this.scene.hit(p,this.camera.scale,edge=>edgeEndpoints(edge,this.positions,this.scene.regions));}
 private get win(){return this.containerEl.ownerDocument.defaultView??window;}
 private run(action:()=>Promise<unknown>){void action().catch((error:unknown)=>say(`Image Graph: ${error instanceof Error?error.message:String(error)}`,{ms:8000}));}

 async onOpen():Promise<void>{
  this.active=true;this.contentEl.empty();this.contentEl.addClass('image-graph-view');
  this.renderer=new CanvasRenderer(this.contentEl.ownerDocument,this.host,this.redraw);
  const root=this.contentEl.createDiv({cls:'image-graph-root'}),bar=root.createDiv({cls:'image-graph-toolbar'});
  const button=(host:HTMLElement,text:string,action:()=>void)=>{const b=host.createEl('button',{text});this.registerDomEvent(b,'click',action);return b;};
  /* One fixed row. Everything that comes and goes floats over the canvas instead, because a
   * row that appears pushes the canvas down: entering an exploration used to move the picture
   * under the pointer. Measured before this: 45px of chrome in the vault, 88px exploring. */
  const where=bar.createDiv({cls:'image-graph-tools',attr:{role:'group','aria-label':'View'}});
  this.vaultButton=button(where,'Vault',()=>{if(this.exploration)this.exitExploration();});
  this.exploreButton=button(where,'Explore',()=>this.exploreSelection());
  this.vaultButton.addClass('image-graph-tool');this.exploreButton.addClass('image-graph-tool');
  /* A relation is not an object on the canvas, so it cannot be clicked the way a picture can.
   * Without a list of its own it could only be reached by pressing Explore with nothing
   * chosen, which nothing on screen said. The caret is that list, in both views. */
  const caret=where.createEl('button',{cls:'image-graph-tool image-graph-caret',attr:{'aria-label':'Explore a relation','aria-haspopup':'menu'}});
  setIcon(caret,'chevron-down');
  this.registerDomEvent(caret,'click',()=>{
   const names=relationNames(this.snapshot);
   const rect=caret.getBoundingClientRect(),menu=new Menu();
   if(!names.length)menu.addItem(item=>item.setTitle('No connection carries a relation yet').setDisabled(true));
   else{
    const counts=new Map<string,number>();
    for(const edge of this.snapshot.edges){const name=relationOf(edge.properties);if(name)counts.set(name,(counts.get(name)??0)+1);}
    for(const name of names.slice(0,12))menu.addItem(item=>item.setTitle(`${name} — ${counts.get(name)??0}`).setChecked(this.exploration?.relation===name).onClick(()=>this.exploreRelation(name)));
    if(names.length>12)menu.addItem(item=>item.setTitle(`All ${names.length} relations…`).onClick(()=>this.exploreRelationPicker()));
   }
   menu.showAtPosition({x:rect.left,y:rect.bottom});
  });
  button(bar,'Find',()=>this.findImage()).setAttribute('aria-label','Find images by a word, a property, a tag or a relation');
  button(bar,'Describe',()=>this.describe()).setAttribute('aria-label','Write a property on the images');
  button(bar,'Suggested',()=>this.suggestConnections()).setAttribute('aria-label','Look at the connections that your notes suggest');
  button(bar,'Twins',()=>this.findTwins()).setAttribute('aria-label','Find images that look the same');
  button(bar,'Ways',()=>this.showWays()).setAttribute('aria-label','Show how two images connect');
  button(bar,'Saved',()=>this.pickExploration()).setAttribute('aria-label','Open a saved exploration');
  /* One group for the five tools. Rectangle, polygon and connect had no button at all, so
   * somebody who never pressed R and never right-clicked could not draw a region. The label
   * is beside the icon on a wide pane and hidden on a narrow one; an icon that fails to
   * resolve therefore still leaves a readable button. */
  const tools=bar.createDiv({cls:'image-graph-tools',attr:{role:'group','aria-label':'Tool'}});
  const tool=(mode:Mode,icon:string,name:string,keys:string,action:()=>void)=>{
   const b=tools.createEl('button',{cls:'image-graph-tool',attr:{'aria-label':`${name} (${keys})`}});
   const glyph=b.createSpan({cls:'image-graph-tool-icon'});setIcon(glyph,icon);
   b.createSpan({cls:'image-graph-tool-label',text:name});
   this.registerDomEvent(b,'click',action);return{button:b,mode};
  };
  this.modeButtons=[
   tool('select','mouse-pointer','Navigate','V',()=>this.setMode('select')),
   tool('move','move','Move','M',()=>this.setMode('move')),
   tool('rect','square','Region','R',()=>this.setMode('rect')),
   tool('polygon','pen-tool','Polygon','G',()=>this.setMode('polygon')),
   tool('connect','git-fork','Connect','C',()=>{const hit=this.scene.selectionHit();this.beginConnect(hit&&'endpoint'in hit?hit.endpoint:undefined);}),
  ];
  const right=bar.createDiv({cls:'image-graph-toolbar-end'});
  /* The Export button was a strict duplicate: `menu()` already ends with `exportMenu`. */
  const actions=right.createEl('button',{cls:'image-graph-icon-button',attr:{'aria-label':'Actions, export and undo'}});setIcon(actions,'more-horizontal');
  this.registerDomEvent(actions,'click',()=>{const r=actions.getBoundingClientRect();this.menu({clientX:r.left,clientY:r.bottom},this.scene.selectionHit(),undefined,true);});
  const properties=right.createEl('button',{cls:'image-graph-icon-button',attr:{'aria-label':'Properties panel'}});setIcon(properties,'panel-right');
  this.registerDomEvent(properties,'click',()=>this.toggleInspector());
  const body=root.createDiv({cls:'image-graph-body'}),stage=body.createDiv({cls:'image-graph-stage'});
  /* Obsidian renders `aria-label` as a hover tooltip, so a sentence here parked a tooltip
   * over the status line for as long as the pointer was on the canvas. The words are the
   * same; they now reach a screen reader and not the eye. */
  const id=`image-graph-${Math.random().toString(36).slice(2,10)}`;
  this.canvas=stage.createEl('canvas',{cls:'image-graph-canvas',attr:{tabindex:'0','aria-labelledby':`${id}-name`,'aria-describedby':`${id}-help`}});
  stage.createSpan({cls:'image-graph-sr-only',attr:{id:`${id}-name`},text:'Image graph'});
  stage.createSpan({cls:'image-graph-sr-only',attr:{id:`${id}-help`},text:'Scroll to pan, ctrl and scroll to zoom. R draws a rectangle. C connects. E explores. Question mark lists every shortcut.'});
  /* The counts are read, not announced. They change on every frame of a pan, and a live
   * region that says so is a screen reader talking over the gesture. */
  /* One strip, at the bottom left. The bottom right is Obsidian's own status bar, which
   * draws over the leaf: a zoom control there is half hidden behind the word count. */
  const footer=body.createDiv({cls:'image-graph-footer'});
  this.announcer=body.createDiv({cls:'image-graph-sr-only',attr:{role:'status','aria-live':'polite'}});
  this.zoomBar=footer.createDiv({cls:'image-graph-zoom',attr:{role:'group','aria-label':'Zoom'}});
  const zoomOut=this.zoomBar.createEl('button',{text:'\u2212',attr:{'aria-label':'Zoom out'}});this.registerDomEvent(zoomOut,'click',()=>this.zoomStep(1/1.25));
  this.zoomLabel=this.zoomBar.createEl('button',{cls:'image-graph-zoom-level',attr:{'aria-label':'Zoom to fit everything'}});this.registerDomEvent(this.zoomLabel,'click',()=>this.zoomPreset('all'));
  const zoomIn=this.zoomBar.createEl('button',{text:'+',attr:{'aria-label':'Zoom in'}});this.registerDomEvent(zoomIn,'click',()=>this.zoomStep(1.25));
  /* Depth and relation are view state, the same family as "60%", so they live beside it
   * rather than in a row of their own that the canvas has to make room for. */
  this.explorationControls=footer.createDiv({cls:'image-graph-exploration is-hidden',attr:{role:'group','aria-label':'Exploration'}});
  this.depthSelect=this.explorationControls.createEl('select',{attr:{'aria-label':'Connection depth'}});this.fillDepths();
  this.registerDomEvent(this.depthSelect,'change',()=>this.setDepth(Number(this.depthSelect.value)));
  this.relationSelect=this.explorationControls.createEl('select',{attr:{'aria-label':'Relation filter'}});this.registerDomEvent(this.relationSelect,'change',()=>this.setRelationFilter(this.relationSelect.value));
  /* Not in the footer: a phone's own navigation bar covers that, and this must be reachable. */
  this.damageChip=body.createEl('button',{cls:'image-graph-damage is-hidden'});
  this.registerDomEvent(this.damageChip,'click',()=>this.host.showDamage());
  this.card=body.createDiv({cls:'image-graph-card is-hidden',attr:{role:'group','aria-label':'This exploration'}});
  const cardRow=this.card.createDiv({cls:'image-graph-card-row'});
  this.cardName=cardRow.createSpan({cls:'image-graph-card-name'});this.cardState=cardRow.createSpan({cls:'image-graph-card-state'});
  this.cardSave=button(cardRow,'Save',()=>{this.saveExploration();this.canvas.focus();});
  const kinds=cardRow.createDiv({cls:'image-graph-arrange',attr:{role:'group','aria-label':'Arrangement'}});
  this.arrangeButtons=(['web','groups'] as const).map(arrange=>{const b=button(kinds,arrange==='web'?'Web':'Groups',()=>{this.setArrange(arrange);this.canvas.focus();});b.setAttribute('aria-label',arrange==='web'?'Web: images and lines, for you to arrange':'Groups: images in rows, by what connects them');return{button:b,arrange};});
  const more=cardRow.createEl('button',{cls:'image-graph-icon-button',attr:{'aria-label':'Actions for this exploration','aria-haspopup':'menu'}});setIcon(more,'more-horizontal');
  this.registerDomEvent(more,'click',()=>{const r=more.getBoundingClientRect(),menu=new Menu();this.explorationItems((label,icon,action)=>{menu.addItem(i=>i.setTitle(label).setIcon(icon).onClick(action));});menu.showAtPosition({x:r.left,y:r.bottom});});
  this.cardNews=this.card.createDiv({cls:'image-graph-card-news is-hidden',attr:{role:'status'}});
  this.jobChip=footer.createDiv({cls:'image-graph-job is-hidden'});
  this.jobText=this.jobChip.createSpan();
  this.jobStop=this.jobChip.createEl('button',{text:'\u2715',attr:{'aria-label':'Stop background work'}});
  this.registerDomEvent(this.jobStop,'click',()=>{this.host.stopJobs();say('Background work stopped. Nothing is lost; it resumes when you ask.');});
  this.status=footer.createDiv({cls:'image-graph-status'});
  // Every mode that takes over the pointer says so and offers a way out. Only polygon had
  // one before, so rectangle and connect could be entered with no visible way back.
  this.drawingControls=body.createDiv({cls:'image-graph-drawing-controls is-hidden'});
  this.drawingText=this.drawingControls.createSpan();
  this.finishButton=this.drawingControls.createEl('button',{text:'Finish polygon'});this.registerDomEvent(this.finishButton,'click',()=>this.finishPolygon());
  this.undoPointButton=this.drawingControls.createEl('button',{text:'Undo point'});this.registerDomEvent(this.undoPointButton,'click',()=>{this.polygon?.points.pop();this.canvas.focus();this.schedule();});
  const cancel=this.drawingControls.createEl('button',{text:'Cancel'});this.registerDomEvent(cancel,'click',()=>this.setMode('select'));
  this.finder=new FindPanel(body,{index:this.host.findIndex,touch:()=>this.win.matchMedia('(pointer: coarse)').matches,
   thumbnail:(image,ready)=>this.host.thumbnail(image,ready,64),onScreen:id=>this.positions.has(id),exploring:()=>this.exploring,selected:id=>this.selected.has(id),damaged:()=>this.host.damagedFiles().length,note:()=>this.findNote?baseName(this.findNote.path):undefined,news:now=>this.findNews(now),
   answered:()=>this.answered(),go:id=>{if(!this.reveal(id))say('That image is not in the graph any more.');},
   toggle:id=>{const next=new Set(this.selected);if(!next.delete(id))next.add(id);this.setSelection(imageSelection([...next]));this.openInspectorIfOpen();this.schedule();},
   select:ids=>this.selectFound(ids),explore:ids=>{this.finder.close();this.exploreImages(ids);},save:()=>this.saveFind(),menu:at=>this.findMenu(at),closed:()=>{this.canvas.focus();this.schedule();}});
  this.register(()=>this.finder.destroy());
  this.describer=new DescribeBar(body,{noteFront:id=>this.host.noteFront(id),fronts:()=>this.snapshot.images.map(({id})=>this.host.noteFront(id)),order:()=>this.reading(),selected:()=>[...this.selected].filter(id=>this.positions.has(id)),
   select:ids=>{this.setSelection(imageSelection([...ids]));this.bringToHand();this.openInspectorIfOpen();this.schedule();},image:id=>{const image=this.scene.images.get(id);return image&&!image.missing?{name:this.scene.fullName(id),path:image.path}:null;},drafts:this.host.drafts,tellDrafts:()=>this.host.tellDrafts(),
   change:(label,changes,progress,stop)=>this.host.changeProperty(label,changes,progress,stop),travel:direction=>this.run(()=>this.host[direction]()),undoLast:()=>{const step=this.host.nextStep('undo');return step&&(()=>this.host.undo(step.id));},
   redraw:()=>this.schedule(),closed:()=>{body.removeClass('is-describing');if(this.active){this.canvas.focus();this.schedule();}}});
  this.registerEvent(this.app.metadataCache.on('changed',()=>this.describer.heard()));
  this.pathText=body.createDiv({cls:'image-graph-path is-hidden'});
  this.inspector=body.createDiv({cls:'image-graph-inspector is-hidden'});
  this.registerDomEvent(this.canvas,'pointerdown',event=>this.pointerDown(event));
  this.registerDomEvent(this.canvas,'pointermove',event=>this.pointerMove(event));
  this.registerDomEvent(this.canvas,'pointerup',event=>this.pointerUp(event));
  this.registerDomEvent(this.canvas,'pointercancel',()=>this.cancel());
  this.registerDomEvent(this.canvas,'pointerleave',()=>{this.hoverPoint=null;this.hoverRead=null;this.hover=null;this.grip=null;this.schedule();});
  this.registerDomEvent(this.canvas,'contextmenu',event=>{event.preventDefault();this.clearLongPress();this.drag=null;const p=this.world(event);this.menuAt(p,this.hit(p),event,event);});
  this.registerDomEvent(this.canvas,'dblclick',event=>{if(this.mode==='polygon'){event.preventDefault();this.finishPolygon();}});
  this.registerDomEvent(this.canvas,'wheel',event=>this.wheel(event),{passive:false});
  this.registerDomEvent(this.canvas,'keydown',event=>this.keydown(event));this.registerDomEvent(this.canvas,'keyup',event=>{if(event.code==='Space')this.space=false;});
  this.registerDomEvent(this.win,'blur',()=>this.cancel());
  this.observer=new ResizeObserver(()=>{const ratio=this.win.devicePixelRatio||1;this.canvas.width=Math.max(1,Math.round(this.canvas.clientWidth*ratio));this.canvas.height=Math.max(1,Math.round(this.canvas.clientHeight*ratio));this.fitOnce();if(this.describer?.focused)this.bringToHand();this.schedule();});this.observer.observe(stage);
  // A theme change alters every colour the canvas reads, and nothing else redraws it.
  this.registerEvent(this.app.workspace.on('css-change',()=>{this.renderer.invalidate();this.schedule();}));
  const {vault}=this.app,touched=(file:{path:string})=>{if(file.path===this.note?.path)this.checkNoteSoon();};
  this.registerEvent(vault.on('create',touched));this.registerEvent(vault.on('modify',touched));this.registerEvent(vault.on('delete',touched));
  this.registerEvent(vault.on('rename',(file,old)=>{if(this.findNote)this.findNote={...this.findNote,path:renamed(this.findNote.path,old,file.path)};this.finder.refresh();if(!this.note)return;const path=renamed(this.note.path,old,file.path),last=this.exploration&&this.written.get(this.exploration);if(last)last.path=renamed(last.path,old,file.path);if(path!==this.note.path)this.note={...this.note,path};else if(file.path===path)this.checkNoteSoon();this.schedule();}));
  this.unsubscribe=this.host.subscribe(()=>this.refresh());
  this.unsubscribeJobs=this.host.subscribeJobs(()=>this.schedule());
  this.refresh();
 }
 async onClose():Promise<void>{this.describer?.close();this.suggesting?.close();this.twinning?.close();this.boarding?.close();this.waying?.close();if(this.exploration)this.leave();else if(this.restoring)this.host.leftOnes.add(this.restoring);this.active=false;this.win.clearTimeout(this.checkTimer);this.metadataTicket++;this.clearLongPress();this.win.clearTimeout(this.zoomTimer);this.win.clearTimeout(this.foundTimer);for(const builder of this.propertyBuilders)builder.dispose();this.propertyBuilders=[];this.unsubscribe?.();this.unsubscribe=null;this.unsubscribeJobs?.();this.unsubscribeJobs=null;this.observer?.disconnect();this.observer=null;this.win.cancelAnimationFrame(this.raf);this.raf=0;this.pointers.clear();this.renderer.release();}
 private refresh(){
  if(!this.active)return;
  this.scene.refresh();this.hoverRead=null;
  if(this.draft?.kind==='resize'&&!this.scene.regions.has(this.draft.regionId))this.draft=null;
  this.fillRelations();
  if(this.exploration)this.rebuild(false);this.fitOnce();this.schedule();this.describer?.heard();this.lookForNote();
 }
 /** Several images can also be looked at alone. */
 private fillDepths(){
  const least=this.exploration?.least??1,value=String(this.exploration?.depth??1);
  if(this.depthSelect.options.length!==4-least){this.depthSelect.empty();for(const n of [0,1,2,3])if(n>=least)this.depthSelect.createEl('option',{attr:{value:String(n)},text:n?`${n} hop${n===1?'':'s'}`:'Only these'});}
  this.depthSelect.value=value;
 }
 private fillRelations(){
  const value=this.exploration?.relation??this.exploration?.filter??'';this.relationSelect.empty();this.relationSelect.createEl('option',{attr:{value:''},text:this.exploration?.relation?'Leave this relation':'All relations'});for(const label of [...new Set([...this.snapshot.edges.map(relation),value])].filter(Boolean).sort())this.relationSelect.createEl('option',{attr:{value:label},text:label});this.relationSelect.value=value;
 }
 /**
  * The first fit, once there is something to fit and somewhere to fit it. Two things arrive
  * in either order: the images, through `refresh` when the store has loaded, and the pane's
  * size, through the resize observer. After a plugin reload the observer fired first, while
  * the pane was a few pixels wide: a fit against a viewport smaller than its own padding
  * clamps to the minimum scale, which reads 0% at the top-left corner, and the flag then
  * kept the real size from fitting again. The other order left the camera at 100% on the
  * origin. So both callers ask here, and neither claims the fit until both halves are in.
  */
 private fitOnce(){
  if(this.initialized||!this.scene.images.size)return;
  if(this.canvas.clientWidth<MIN_VIEWPORT||this.canvas.clientHeight<MIN_VIEWPORT)return;
  this.initialized=true;if(this.exploration)this.look(this.wanted);else this.fit();
 }
 /** What the viewport covers in world coordinates. */
 private viewRect(w:number,h:number,camera:Camera=this.camera):Rect{return viewportRect(camera,w,h);}
 private schedule(){if(!this.active||this.raf)return;this.raf=this.win.requestAnimationFrame(()=>{this.raf=0;this.draw();});}
 private draw(){
  const ctx=this.canvas.getContext('2d');if(!ctx)return;
  this.readHover();
  const start=performance.now();
  const drag=this.drag;
  const {visible}=this.renderer.paint(ctx,this.scene,{
   camera:this.camera,width:this.canvas.clientWidth,height:this.canvas.clientHeight,ratio:this.win.devicePixelRatio||1,
   palette:this.palette(),mode:this.mode,
   hovered:this.hover&&'endpoint'in this.hover?this.hover.endpoint:null,
   hoveredEdge:this.hover&&'edge'in this.hover?this.hover.edge.id:null,
   dragKind:drag?.kind??null,
   marquee:drag?.kind==='marquee'&&drag.marquee?{start:drag.start,last:drag.marquee.last}:null,
   draft:this.draft,
   zooming:Boolean(this.zoomCursor||this.pinch),
   highlight:new Set(this.path().map(step=>step.edge.id)),found:this.lit().ids,plate:this.describer.open?id=>this.describer.plate(id):null,
  });
  this.stats={visible,drawMs:performance.now()-start,frameMs:this.lastDraw?start-this.lastDraw:0};this.lastDraw=start;
  const filter=this.exploration?.filter??'',steps=this.path();
  const ex=this.exploration;this.explorationControls.toggleClass('is-hidden',!ex);
  this.depthSelect.toggleClass('is-hidden',!ex?.countsHops);
  if(this.renderedWhere!==!!ex){this.renderedWhere=!!ex;
   this.vaultButton.toggleClass('is-active',!ex);this.vaultButton.setAttribute('aria-pressed',String(!ex));
   this.exploreButton.toggleClass('is-active',!!ex);this.exploreButton.setAttribute('aria-pressed',String(!!ex));}
  this.syncModeBar();
  this.canvas.dataset.mode=this.drag?.kind==='pan'?'panning':this.zoomCursor??this.mode;
  this.syncModeButtons();
  this.canvas.dataset.over=this.drag?'':this.grip?'grip':this.hover?'target':'';
  if(ex&&this.canvas.clientWidth>=MIN_VIEWPORT)this.inView=this.opened?.camera===this.camera?this.opened.view:this.viewRect(this.canvas.clientWidth,this.canvas.clientHeight);
  this.syncCard();this.keepState();this.syncFinder();
  this.syncStatus(visible,filter);this.announce();
  this.pathText.toggleClass('is-hidden',!ex);for(const {button,arrange} of this.arrangeButtons)if(ex&&button.getAttribute('aria-pressed')!==String(ex.arrange===arrange)){button.toggleClass('is-active',ex.arrange===arrange);button.setAttribute('aria-pressed',String(ex.arrange===arrange));}
  if(ex?.sheet)this.syncGroupText(ex);else if(ex?.relation){this.pathText.setText(`${ex.renamedRelation?`Connections that were labelled “${ex.relation}”`:`Every connection labelled “${ex.relation}”`} · ${ex.graph.ids.length} image${ex.graph.ids.length===1?'':'s'}${ex.graph.capped?` · limit ${EXPLORE_LIMIT}, and ${ex.graph.beyond.toLocaleString()} more in Groups`:''}. Choose another relation below, or Vault to leave.`);}else if(ex){const target=[...this.selected][0];this.pathText.setText(target&&!ex.isRoot(target)&&steps.length?`One shortest path · ${steps.length} hops\n`+steps.map(step=>{const e=step.edge,forward=e.source.imageId===step.from,from=forward?e.source:e.target,to=forward?e.target:e.source,arrow=e.direction==='both'?'↔':e.direction==='none'?'—':(e.direction==='forward')===forward?'→':'←';return `${this.scene.describe(from)} ${arrow} ${relation(e)} ${arrow} ${this.scene.describe(to)}`;}).join('\n'):ex.roots.length>1?ex.depth?`${ex.roots.length} starting images · select an image to trace its path from the nearest of them.${ex.roots.length===2?' Ways shows how the two connect.':''}`:ex.graph.capped?`The first ${ex.graph.ids.length} of these ${ex.roots.length.toLocaleString()} images, with the lines between them. A web shows no more. Groups shows all.`:`Only these ${ex.graph.ids.length} images, with the lines between them. Choose more hops below to see what is around them.`:'Starting image anchored · select an image to trace its path. Links can be traversed either way.');}
 }
 /** The images that stay bright, or null for all of them, and whether the connections of the selection chose them. The canvas and the words about it both ask here. */
 private lit():{ids:ReadonlySet<string>|null;byTies:boolean}{
  if(this.describer.open)return{ids:this.describer.taking,byTies:false};
  return this.foundSet?{ids:this.foundSet,byTies:false}:{ids:this.scene.bright(),byTies:true};
 }
 private groupKey:unknown[]=[];
 /** Read again only when the selection or the graph changed: it goes through every connection. */
 private syncGroupText(ex:Exploration){const key=[ex.sheet,this.selection,ex.filter,this.lit().ids];if(key.every((value,n)=>value===this.groupKey[n])&&this.pathText.textContent)return;this.groupKey=key;this.pathText.setText(this.groupText(ex));}
 /** The panel shows what is selected and which images are here, and it is not drawn again for each frame. */
 private finderKey:unknown[]=[];
 private syncFinder(){const key=[this.selection,this.positions,this.exploring,this.host.damagedFiles().length];if(key.every((value,n)=>value===this.finderKey[n]))return;this.finderKey=key;this.finder.refresh();this.describer.refresh();}
 /** Every colour the canvas uses, read from the theme each frame. */
 private palette(){return themePalette(this.win.getComputedStyle(this.contentEl));}
 private syncModeBar(){
  const drawing=this.mode==='rect'||this.mode==='polygon'||this.mode==='connect',polygon=this.mode==='polygon';
  this.drawingControls.toggleClass('is-hidden',!drawing);
  if(!drawing)return;
  this.drawingText.setText(polygon?'Click polygon corners. Click the first corner or Finish to close.'
   :this.mode==='rect'?'Drag across an image to draw a rectangle region.'
   :this.pending?'Choose the other end of the connection.':'Choose where the connection starts.');
  this.finishButton.toggleClass('is-hidden',!polygon);
  this.undoPointButton.toggleClass('is-hidden',!polygon);
  this.finishButton.disabled=(this.polygon?.points.length??0)<3;
 }
 /** One fact per part, joined once. The nested template this replaced could not be read, and
  * it printed a stray space wherever an optional part was absent. */
 private syncStatus(visible:number,filter:string){
  const ex=this.exploration;
  const parts=[`${ex?`${ex.graph.ids.length} connected / `:''}${this.scene.images.size.toLocaleString()} images`,`${visible.toLocaleString()} visible`];
  if(ex?.relation)parts.push(`every “${ex.relation}” connection`);
  if(this.selected.size>1)parts.push(`${this.selected.size} selected`);
  parts.push(this.mode==='select'?'Drag to pan · shift-drag selects · ? lists the shortcuts'
   :this.mode==='move'?'Drag an image to move · shift-drag selects · positions snap to the 40px grid'
   :this.mode==='connect'?(this.pending?'Choose target':'Choose source')
   :this.mode==='rect'?'Drag across an image to draw a region':'Click the corners of a region');
  if(ex?.graph.capped)parts.push(`Web limit: ${EXPLORE_LIMIT}`);
  if(filter)parts.push(`${this.scene.shownEdges().filter(e=>relation(e)===filter).length} matching links; context dimmed`);
  const text=parts.join(' · ');
  if(text!==this.statusText){this.statusText=text;this.status.setText(text);}
  const zoom=`${Math.round(this.camera.scale*100)}%`;
  if(zoom!==this.renderedZoom){this.renderedZoom=zoom;this.zoomLabel.setText(zoom);}
  this.syncJob();
  const damaged=this.host.damagedFiles().length;
  if(damaged!==this.renderedDamage){this.renderedDamage=damaged;this.damageChip.toggleClass('is-hidden',!damaged);this.damageChip.setText(`${damaged} damaged file${damaged===1?'':'s'}`);}
 }
 /** Background work gets a chip of its own rather than a number wedged into the status, and
  * the chip carries the only way to stop it. Both passes cache per item, so stopping loses
  * nothing: each resumes where it left off. */
 private syncJob(){
  const job=this.host.jobState();
  this.jobChip.toggleClass('is-hidden',!job);
  if(!job)  {this.renderedJob='';return;}
  const percent=job.total?Math.min(100,Math.round(job.done/job.total*100)):0;
  const text=`${job.name} ${job.done.toLocaleString()} / ${job.total.toLocaleString()}`;
  if(text===this.renderedJob)return;
  this.renderedJob=text;
  this.jobText.setText(text);
  this.jobStop.toggleClass('is-hidden',!job.stoppable);
  this.jobChip.style.setProperty('--image-graph-job-progress',`${percent}%`);
 }
 /** Said aloud, not printed: the tool and the selection are the two things a person who
  * cannot see the canvas has no other way to learn. Never mid-gesture. */
 private announce(){
  if(this.drag||this.describer.open)return;
  const tool=this.mode==='select'?'Navigate':this.mode==='move'?'Move':this.mode==='rect'?'Region':this.mode==='polygon'?'Polygon':'Connect';
  const what=this.selection.kind==='edge'?'connection selected':this.selection.kind==='region'?'region selected'
   :this.selected.size?`${this.selected.size} image${this.selected.size===1?'':'s'} selected`:'nothing selected';
  const text=`${tool} tool. ${what}.`;
  if(text===this.announced)return;
  this.announced=text;this.announcer.setText(text);
 }
 private zoomStep(factor:number){const r=this.canvas.getBoundingClientRect();this.zoomAt(factor,{x:r.left+r.width/2,y:r.top+r.height/2});}
 /** Images in the order in which they are read. Sorting thousands of them for every key would be felt. */
 private readingOf:{places:unknown;images:unknown;ids:string[]}|null=null;
 private reading():readonly string[]{
  const {positions,snapshot}=this;if(this.readingOf?.places!==positions||this.readingOf.images!==snapshot.images||this.readingOf.ids.length!==positions.size)this.readingOf={places:positions,images:snapshot.images,ids:readingOrder(positions)};
  return this.readingOf.ids;
 }
 /** Write on the images: on the ones that are selected or found, or on all of them. */
 describe(ids?:readonly string[]){
  if(!this.positions.size){say('This vault has no images yet.');return;}
  if(this.describer.open&&!ids){this.describer.focus();return;}
  const some=ids??(this.selected.size>1?[...this.selected]:this.finder.open&&this.foundOf?this.foundOf:null),here=some?.filter(id=>this.positions.has(id));
  if(some&&!here?.length){say(this.exploration?'None of these images is in this exploration. Go back to the vault first.':'None of these images is in the graph now.');return;}
  if(this.describer.open)this.describer.close();
  this.cancel();if(this.finder.open)this.finder.close();this.canvas.parentElement?.parentElement?.addClass('is-describing');
  unsay('draft');this.describer.start(here??null);
 }
 /** Images that stand together in a note, for the person to connect or to refuse. */
 suggestConnections(){
  if(this.suggesting)return;this.cancel();
  this.suggesting=new SuggestModal(this.app,this.host,()=>{this.suggesting=null;if(this.active)this.canvas.focus();});this.suggesting.open();
 }
 private suggesting:SuggestModal|null=null;
 /** The twins of one image. Without a name it is the one that is selected, and with none or many it is every image. */
 findTwins(id:string|null=this.selected.size===1?[...this.selected][0]:null){
  if(this.twinning)return;this.cancel();
  this.twinning=new TwinModal(this.app,this.host,id,()=>{this.twinning=null;if(this.active)this.canvas.focus();});this.twinning.open();
 }
 private twinning:TwinModal|null=null;
 /** The way between two images: the two that are selected, the ends of a selected connection, or images that the person chooses. */
 showWays(ids?:readonly string[]){
  if(this.waying)return;const edge=this.selection.kind==='edge'?this.snapshot.edges.find(e=>e.id===this.selectedEdge):undefined,asked=[...new Set(ids??(edge?[edge.source.imageId,edge.target.imageId]:this.selected))];
  if(asked.length>2){say(`Select two images, and not ${asked.length.toLocaleString()}.`);return;}
  this.cancel();this.waying=new WaysModal(this.app,this.host,[asked[0]??null,asked[1]??null],{show:ways=>this.exploreWays(ways),look:id=>{this.reveal(id);},copy:async text=>{await navigator.clipboard.writeText(text);say('Text copied. Paste it into any note.');},
   link:id=>{const path=this.scene.images.get(id)?.path??'',file=this.app.vault.getFileByPath(path);return file?this.app.fileManager.generateMarkdownLink(file,'').replace(/^!/,''):path;},closed:()=>{this.waying=null;if(this.active)this.canvas.focus();}});this.waying.open();
 }
 private waying:WaysModal|null=null;
 /** Only the images of these ways, each way in a row. From here it is an exploration as any other: to arrange, to save, to export. */
 private exploreWays(ways:readonly Way[]){
  const next=Exploration.fromWays(this.snapshot,ways.map(({steps})=>[steps[0].from,...steps.map(({to})=>to)]),this.home());if(!next)return;
  this.leave();this.cancel();this.exploration=next;this.setSelection(NOTHING);this.fillDepths();this.relationSelect.value='';this.rebuild(true);this.clean=next.arrangement();
 }
 /** What a person drew on a Canvas, to make connections of. */
 readBoard(path:string){
  if(this.boarding)return;this.cancel();
  this.boarding=new BoardModal(this.app,this.host,path,ids=>this.addProperty(ids),()=>{this.boarding=null;if(this.active)this.canvas.focus();});this.boarding.open();
 }
 private boarding:BoardModal|null=null;
 /** Bring what is in hand to where it can be seen beside the bar, large enough to read what is on it. */
 private bringToHand(){
  const ids=[...this.selected],one=ids.length===1?this.positions.get(ids[0]):undefined,all=this.scene.bounds(ids),width=this.canvas.clientWidth,height=this.canvas.clientHeight;if(!all||width<MIN_VIEWPORT)return;
  if(!one){this.fit(all);return;}
  const {left,top}=this.covered(),room={width:width-left,height:height-top-FOOTER_BAND};let camera:Camera={...this.camera,x:this.camera.x-left,y:this.camera.y-top};
  const fits=Math.min(room.width*.8/one.width,room.height*.8/one.height);
  if(one.width*camera.scale<READABLE&&camera.scale<fits*.9||camera.scale>fits*1.2){const scale=Math.min(fits,READABLE*1.3/one.width);camera={scale,x:room.width/2-(one.x+one.width/2)*scale,y:room.height/2-(one.y+one.height/2)*scale};}
  camera=scrollIntoView(camera,one,room,Math.min(24,room.height*.08));
  this.camera={scale:camera.scale,x:camera.x+left,y:camera.y+top};this.schedule();
 }
 /** Find an image by name or folder, from anywhere. */
 findImage(){
  if(!this.snapshot.images.some(image=>!image.missing)){say('This vault has no images yet.');return;}
  this.describer.close();this.finder.show();this.answered();
 }
 /** Everything the canvas does with the answer: the other images step back while the question stands. */
 private answered(){
  // What is asked after nothing is another question, so it does not go over the note of the first one.
  if(this.finder.empty){this.findNote=null;this.since=null;}
  const ids=this.finder.open&&this.finder.ready&&asks(this.finder.question)?this.finder.ids:null;
  this.finder.el.parentElement?.toggleClass('is-finding',this.finder.open);
  // Showing it draws the whole canvas again, which takes longer than the search. So it waits for a pause between two keys.
  this.win.clearTimeout(this.foundTimer);
  const show=()=>{if(ids!==this.foundOf){this.foundOf=ids;this.foundSet=ids&&new Set(ids);}this.schedule();};if(ids)this.foundTimer=this.win.setTimeout(show,FOUND_MS);else show();
 }
 /** The found images become the selection, and every tool for a selection then works on them. */
 private selectFound(ids:readonly string[]){
  if(!ids.length)return;
  this.setSelection(imageSelection([...ids]));this.openInspectorIfOpen();this.zoomPreset('selection');this.canvas.focus();this.schedule();
 }
 private findMenu(at:{clientX:number;clientY:number}){
  const {ids}=this.finder,menu=new Menu(),many=countImages(ids.length),item=(label:string,icon:string,action:()=>void)=>{menu.addItem(i=>i.setTitle(label).setIcon(icon).onClick(action));};
  if(ids.length){
   item(`Describe ${ids.length===1?'this image':`these ${many}`}…`,'pencil',()=>this.describe(ids));
   item(`Add a property to ${ids.length===1?'this image':`these ${many}`}…`,'list-plus',()=>this.addProperty(ids));
   item(`Save ${ids.length===1?'this image':`these ${many}`} as editable Canvas`,'download',()=>this.run(()=>this.host.exportCanvas(this.rowsFrame(ids))));menu.addSeparator();
  }
  const {findNote}=this;
  if(findNote){item('Save under another name…','bookmark-plus',()=>this.nameFind());item(`Open the note “${baseName(findNote.path)}”`,'file-text',()=>this.run(()=>openNote(this.app,findNote.path)));}
  item('Open a saved question or exploration…','bookmark',()=>this.pickExploration());
  item('Ask something else','eraser',()=>{this.finder.start(NO_QUESTION);this.finder.show();});
  menu.showAtPosition({x:at.clientX,y:at.clientY});
 }
 /** Images from all over the vault, in rows. Their places in the grid would leave a canvas that is mostly empty. */
 private rowsFrame(ids:readonly string[]):ViewFrame{
  const cells=ids.flatMap(id=>{const image=this.scene.images.get(id);return image?[{id,...gridSize(image)}]:[];}),places=packRows(cells,rowWidth(cells.length)),positions:Record<string,Rect>={},held=new Set(ids);
  for(const {id,width,height} of cells)positions[id]={...places.get(id)!,width,height};
  return{imageIds:cells.map(cell=>cell.id),edgeIds:this.snapshot.edges.filter(e=>held.has(e.source.imageId)&&held.has(e.target.imageId)).map(e=>e.id),positions,camera:{x:0,y:0,scale:1},width:800,height:600};
 }
 /** The same for the images of a question and for any selection. */
 addProperty(ids:readonly string[]){
  const {facts}=this.host.findIndex,names=facts?fieldOffers(facts,NO_QUESTION).filter(field=>isProperty(field.field)&&field.field.startsWith('image')).map(field=>field.name):[];
  new PropertyModal(this.app,ids.length,names,key=>this.host.planProperty(ids,key),async(add,key,value,progress,stop)=>{
   const {added,had,cannot,stopped}=await this.host.addProperty(add,key,value,progress,stop),step=added?this.host.nextStep('undo'):null;
   say([stopped?`Stopped. ${added?`${countImages(added)} got “${key}”, and ${countImages(stopped)} did not`:'No note was changed'}.`:`Added “${key}” to ${countImages(added)}.`,had?`${countImages(had)} got it in the meantime and ${had===1?'keeps its value':'keep their values'}.`:'',cannot.length?`Not changed, because the note cannot be read or found: ${listNames(cannot)}.`:''].filter(Boolean).join(' '),step?{label:'Undo',action:()=>this.host.undo(step.id)}:{});
  },()=>{if(this.active)this.canvas.focus();}).open();
 }

 // ---- a saved question -------------------------------------------------------------------

 private findSaved():SavedExploration{return savedFind(this.finder.question,this.finder.ids);}
 private saveFind(){
  const {findNote}=this;if(!this.finder.ready||!asks(this.finder.question))return;
  if(!findNote){this.nameFind();return;}
  const saved=this.findSaved();
  // In turn, as for an exploration: a second press must find what the first one wrote.
  const turn=this.saves.then(async()=>{
   const held=this.findNote,note=held?.path===findNote.path?held:findNote;
   const result=await this.saveOver(note,saved);if(!result)return;
   if(this.findNote?.path===note.path)this.adoptFind(result,saved);
   // Only the note itself can say whether there was something to save.
   say(result.again?`The note of “${baseName(note.path)}” had been deleted. It is saved again.`:result.path===note.path&&!result.back?`“${baseName(note.path)}” is saved already.`:`Saved “${baseName(result.path)}”.`,this.wayBack('Put back the version before',result.back));
  });
  this.saves=turn.catch(()=>undefined);this.run(()=>turn);
 }
 private nameFind(){
  if(this.asking)return;this.asking=true;
  this.run(async()=>{
   let name;try{name=await this.host.explorations.freeName(describe(this.finder.question).slice(0,60).trim());}catch(error){this.asking=false;throw error;}
   new NameModal(this.app,'Save this question','Save',name,'It is a note. When you open it, the question is asked again, and you see which images are new.',async typed=>{
    const saved=this.findSaved(),result=await this.host.explorations.create(typed,saved,this.findNote?.base);this.adoptFind(result,saved);say(`Saved “${baseName(result.path)}”. It is in the list “Saved”.`);
   },()=>{this.asking=false;this.finder.show();}).open();
  });
 }
 private adoptFind({path,base}:SavedNote,saved:SavedExploration){this.findNote={path,base};this.since=saved.find?{find:saved.find,more:''}:null;this.finder.refresh();this.schedule();}
 private openFind(find:SavedFind,note:{path:string;base:string}|null,more=''){
  this.findNote=note;this.since={find,more};this.finder.start(find.question);this.finder.show();
 }
 /** What is different since the save, for the question and the answer on screen. */
 private findNews(now:{asked:Question;ids:readonly string[]}){
  const news=this.since&&findNews(this.since.find,this.since.more,now,this.whole,marks=>this.snapshot.images.filter(image=>!image.missing&&marks.has(fingerprint(image.id))).map(image=>this.scene.caption(image.id)));
  return news&&{text:news.text,...(news.fresh.length?{label:news.fresh.length===1?'Select the new one':'Select the new ones',action:()=>this.selectFound(news.fresh.filter(id=>this.positions.has(id)))}:{})};
 }
 /** What a tab keeps of the question, so that a restart asks it again. */
 private keptFind():Record<string,unknown>|null{const {finder,findNote}=this;return finder&&(asks(finder.question)||finder.open)?{open:finder.open,question:writeQuestion(finder.question),...(findNote?{path:findNote.path,base:findNote.base,...(this.since?.more?{more:this.since.more}:{})}:{})}:null;}
 private restoreFind(kept:unknown){
  if(!isRecord(kept)||!Array.isArray(kept.question))return;
  const {question}=readQuestion(kept.question.filter((line):line is string=>typeof line==='string')),{path,base,more}=kept;
  if(typeof path==='string'&&typeof base==='string'){const {find}=readBlock(base).saved;this.findNote={path,base};this.since=find?{find,more:typeof more==='string'?more:''}:null;}
  this.finder.start(question);if(kept.open===true)this.finder.show(false);
 }
 /** Bring one image into view from anywhere. An exploration that does not hold it is left
  * first, because the answer to "where is this" is never "it is not on screen". */
 reveal(imageId:string):boolean{
  if(!this.scene.images.has(imageId))return false;
  if(this.exploration&&!this.exploration.positions.has(imageId))this.exitExploration();
  this.focusImage(imageId);this.canvas.focus();this.openInspectorIfOpen();return true;
 }
 private openInspectorIfOpen(){if(!this.inspector.hasClass('is-hidden'))this.renderInspector();}
 /** Drop the cached bitmap and its backing store. Returns null so a caller can rebuild. */
 /** A connection's endpoints sit inside its two image rectangles, so their union bounds the line.
  * The margin keeps a midpoint label that overhangs the viewport, without drawing every distant edge. */
 private world(event:{clientX:number;clientY:number}):Point{const r=this.canvas.getBoundingClientRect();return toWorld(this.camera,event.clientX-r.left,event.clientY-r.top);}
 /** A right-click or a long press: whatever it lands on becomes the selection, unless it is
  * already part of one, in which case the selection stands and the menu acts on all of it. */
 private pointAt(hit:Hit|null){if(hit&&this.scene.holds(hit))return;this.select(hit,false);}
 /** A title stands for its images, so its menu is about them. */
 private menuAt(p:Point,hit:Hit|null,point:{clientX:number;clientY:number},event?:MouseEvent){
  const group=hit?null:this.scene.groupAt(p);if(!group){this.pointAt(hit);this.menu(point,hit,event);return;}
  if(!this.scene.holdsGroup(group))this.selectGroup(group);
  this.menu(point,{endpoint:{imageId:group.images[0]}},event,false,true);
 }
 private select(hit:Hit|null,multiple=false){
  this.metadataTicket++;this.scene.select(hit,multiple);this.followSelection();
  if(!this.inspector.hasClass('is-hidden'))this.renderInspector();this.schedule();
 }
 private path(){const ex=this.exploration,target=[...this.selected][0];return ex&&target?ex.pathTo(target):[];}
 private clearLongPress(){this.win.clearTimeout(this.longPress);this.longPress=undefined;}
 /** Read what the pointer rests on. Called from the frame, so it costs once per frame
  * whatever the pointer's report rate, and never while a gesture owns the pointer. */
 private readHover(){
  const at=this.hoverPoint;
  if(!at||(this.drag&&this.drag.kind!=='waiting')||this.pinch){this.grip=null;return;}
  const last=this.hoverRead;
  if(last&&last.clientX===at.clientX&&last.clientY===at.clientY&&last.mode===this.mode
   &&last.camera.x===this.camera.x&&last.camera.y===this.camera.y&&last.camera.scale===this.camera.scale)return;
  this.hoverRead={...at,camera:{...this.camera},mode:this.mode};
  const p=this.world(at);
  this.grip=this.gripAt(p);
  if(this.grip){this.hover=null;return;}
  if(this.mode==='select'){this.hover=this.hit(p);return;}
  const endpoint=this.scene.endpointAt(p);this.hover=endpoint?{endpoint}:null;
 }
 /** The field of the bar had the focus before this press. On a phone, that is an open keyboard. */
 private typing=false;
 private pointerDown(event:PointerEvent){
  if(event.button!==0&&event.button!==1)return;this.typing=this.describer.focused;this.canvas.focus();this.canvas.setPointerCapture(event.pointerId);this.pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});this.clearLongPress();
  if(this.pointers.size>1){const [a,b]=[...this.pointers.values()];this.pinch=pinchFrom(a,b);this.drag=null;return;}
  // Read fresh rather than trusting the last frame's hover: a fast pointer can arrive
  // between frames, and a press must land on what is under it now.
  const p=this.world(event),grip=this.gripAt(p),endpoint=this.scene.endpointAt(p),hit=this.mode!=='select'||event.altKey?(endpoint?{endpoint}:null):this.hit(p);
  this.drag={pointer:event.pointerId,kind:'waiting',start:p,screen:{x:event.clientX,y:event.clientY},origin:{...this.camera},hit,forcePan:this.space||event.button===1,forceMove:event.altKey&&!this.scene.groups.length||this.mode==='move'};
  const intent=pressIntent({shift:event.shiftKey,space:this.space,button:event.button,mode:this.mode,onGrip:!!grip});
  if(intent==='marquee')this.drag.marquee={base:this.scene.selectedImages,last:p};
  else if(intent==='handle'&&grip){this.drag.kind='handle';this.draft={kind:'resize',...grip,shape:grip.origin};}
  if(event.pointerType==='touch')this.longPress=this.win.setTimeout(()=>{if(this.drag?.kind==='waiting'){const {start,hit}=this.drag;this.drag=null;this.menuAt(start,hit,event);}},550);
 }
 private pointerMove(event:PointerEvent){
  // Hover comes first: most moves carry no button, and the guard below drops those.
  if(!this.drag||this.drag.kind==='waiting'){this.hoverPoint={clientX:event.clientX,clientY:event.clientY};this.schedule();}
  if(!this.pointers.has(event.pointerId))return;this.pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(this.pointers.size>1){
   this.clearLongPress();const [a,b]=[...this.pointers.values()];
   const step=pinchStep(this.pinch??pinchFrom(a,b),a,b);
   // The zoom is about where the fingers were; the slide then follows them, which is the
   // opposite sense to a scroll.
   if(this.pinch){this.zoomAt(step.factor,this.pinch.center);this.camera=scrollBy(this.camera,-step.dx,-step.dy);}
   this.pinch=step.next;this.schedule();return;}
  const p=this.world(event),drag=this.drag;
  if(!drag||drag.pointer!==event.pointerId)return;
  if(drag.kind==='waiting'){
   if(!movedEnough(drag.screen,{x:event.clientX,y:event.clientY}))return;this.clearLongPress();
   const over=drag.hit?('edge'in drag.hit?'edge':'image'):null;
   drag.kind=dragBecomes({marquee:!!drag.marquee,forcePan:drag.forcePan,forceMove:drag.forceMove,over,mode:this.mode});
   if(drag.kind==='region'&&drag.hit&&'endpoint'in drag.hit){drag.imageId=drag.hit.endpoint.imageId;this.draft={kind:'region',imageId:drag.imageId,start:drag.start,last:p};this.select(drag.hit);}
   else if(drag.kind==='image'&&drag.hit&&'endpoint'in drag.hit){drag.imageId=drag.hit.endpoint.imageId;if(!this.selected.has(drag.imageId))this.select(drag.hit);drag.origins=this.scene.movable(drag.imageId);}
  }
  if(drag.kind==='pan')this.camera={...this.camera,x:drag.origin.x+event.clientX-drag.screen.x,y:drag.origin.y+event.clientY-drag.screen.y};
  else if(drag.kind==='image'&&drag.origins){const dx=p.x-drag.start.x,dy=p.y-drag.start.y;
   for(const [id,rect] of drag.origins)this.scene.place(id,rect.x+dx,rect.y+dy,rect);this.scene.moved();}
  else if(drag.kind==='marquee'&&drag.marquee){drag.marquee.last=p;this.setSelection(imageSelection([...drag.marquee.base,...this.scene.spatial().query(rectBetween(drag.start,p))]));}
  else if(drag.kind==='handle'&&this.draft?.kind==='resize'){const resize=this.draft,r=this.positions.get(resize.imageId);
   if(r)resize.shape=resizeRegion(resize.origin,resize.handle,{x:(p.x-r.x)/r.width,y:(p.y-r.y)/r.height});}
  else if(drag.kind==='region'&&this.draft?.kind==='region')this.draft.last=p;this.schedule();
 }
 private pointerUp(event:PointerEvent){
  this.clearLongPress();this.pointers.delete(event.pointerId);if(this.canvas.hasPointerCapture(event.pointerId))this.canvas.releasePointerCapture(event.pointerId);
  if(this.pinch){if(!this.pointers.size)this.pinch=null;this.drag=null;return;}const drag=this.drag;this.drag=null;if(!drag)return;
  if(drag.kind==='waiting'&&!drag.forcePan){
   if(this.mode==='connect'&&drag.hit&&'endpoint'in drag.hit)this.connect(drag.hit.endpoint);
   else if(this.mode==='polygon'&&drag.hit&&'endpoint'in drag.hit){const imageId=drag.hit.endpoint.imageId,r=this.positions.get(imageId)!;if(!this.draft)this.draft={kind:'polygon',imageId,points:[]};const polygon=this.polygon;if(polygon?.imageId===imageId){const p=this.world(event),point={x:clamp((p.x-r.x)/r.width,0,1),y:clamp((p.y-r.y)/r.height,0,1)},first=polygon.points[0],last=polygon.points.at(-1);if(first&&polygon.points.length>=3&&Math.hypot((point.x-first.x)*r.width,(point.y-first.y)*r.height)*this.camera.scale<10)this.finishPolygon();else if(!last||Math.hypot((point.x-last.x)*r.width,(point.y-last.y)*r.height)*this.camera.scale>3)polygon.points.push(point);this.setSelection(imageSelection([imageId]));}}
   else if(this.pressGroup(drag,event.shiftKey||this.describer.several))void 0;
   else if(drag.hit||!this.describer.several)this.select(drag.hit,event.shiftKey||this.describer.several);
  }else if(drag.kind==='image'&&drag.origins){const moved=this.scene.movedRecords(drag.origins.keys());this.renderer.invalidate();
   if(!this.exploration&&moved.length)this.saveMoved(moved);}
  else if(drag.kind==='marquee'&&!this.inspector.hasClass('is-hidden'))this.renderInspector();
  else if(drag.kind==='handle'&&this.draft?.kind==='resize'){const resize=this.draft;this.draft=null;const region=this.scene.regions.get(resize.regionId);
   if(region&&JSON.stringify(region.shape)!==JSON.stringify(resize.shape))this.run(()=>this.host.saveRegion({...region,shape:resize.shape}));}
  else if(drag.kind==='region'&&this.draft?.kind==='region'){const d=this.draft,r=this.positions.get(d.imageId)!;this.draft=null;const shape=regionFromDrag(d.start,d.last,r);if(shape.width*r.width*this.camera.scale>4&&shape.height*r.height*this.camera.scale>4)this.createRegion(d.imageId,shape);}
  // What was pressed is what is written on next, so the field has the focus again. A finger that did not open the keyboard does not get one.
  if(this.describer.open&&this.mode==='select'){this.describer.follow();if(event.pointerType!=='touch'||this.typing)this.describer.focus();}
  this.schedule();
 }
 private syncModeButtons(){
  if(this.renderedMode===this.mode)return;this.renderedMode=this.mode;
  for(const {button,mode} of this.modeButtons){button.toggleClass('is-active',mode===this.mode);button.setAttribute('aria-pressed',String(mode===this.mode));}
 }
 /** The rectangle holding every one of `ids`, or null when none of them is placed. */
 /** The grip of the selected region under `p`, if the pointer is close enough to one. */
 private grip:{regionId:string;imageId:string;handle:HandleId;origin:RegionShape}|null=null;
 private gripAt(p:Point){
  const selection=this.selection;if(selection.kind!=='region'||this.mode!=='select')return null;
  const region=this.scene.regions.get(selection.regionId),r=this.positions.get(selection.imageId);if(!region||!r||isForeignRegion(region))return null;
  if(Math.min(r.width,r.height)*this.camera.scale<=48)return null;
  const reach=8/this.camera.scale;
  for(const grip of regionHandles(region.shape)){
   if(Math.abs(p.x-(r.x+grip.x*r.width))<=reach&&Math.abs(p.y-(r.y+grip.y*r.height))<=reach)
    return{regionId:region.id,imageId:selection.imageId,handle:grip.id,origin:region.shape};
  }
  return null;
 }
 private createRegion(imageId:string,shape:RegionShape){const region:RegionRecord={id:this.host.freshId('regions'),imageId,label:'Region',shape,properties:{}};this.mode='select';this.draft=null;this.run(async()=>{await this.host.saveRegion(region);this.select({endpoint:{imageId,regionId:region.id}});this.openInspector();});}
 private finishPolygon(){const polygon=this.polygon;if(polygon&&polygon.points.length>=3){const points=polygon.points,area=Math.abs(points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p.x*q.y-q.x*p.y;},0))/2;if(area<.00001){say('Choose polygon corners that enclose an area.');return;}this.createRegion(polygon.imageId,{type:'polygon',points:[...points]});}else say('Select at least three polygon points.');}
 private connect(endpoint:Endpoint){const source=this.pending;if(!source){this.draft={kind:'connect',source:endpoint};this.schedule();return;}if(source.imageId===endpoint.imageId&&source.regionId===endpoint.regionId){say('Choose a different endpoint.');return;}const edge:EdgeRecord={id:this.host.freshId('edges'),source,target:endpoint,direction:'none',properties:{relation:'related to'}};this.draft=null;this.mode='select';this.run(async()=>{await this.host.saveEdge(edge);this.select({edge});this.openInspector();});}
 private beginConnect(endpoint?:Endpoint){this.cancel();this.mode='connect';this.draft=endpoint?{kind:'connect',source:endpoint}:null;this.schedule();}
 private setMode(mode:Mode){this.cancel();if(mode==='move'&&this.exploration?.sheet){this.sayRows();return;}this.mode=mode;this.canvas.focus();this.schedule();}
 private cancel(){this.clearLongPress();this.drag=null;this.draft=null;this.hover=null;this.hoverPoint=null;this.hoverRead=null;this.grip=null;this.mode='select';this.space=false;this.pointers.clear();this.pinch=null;this.schedule();}
 /** Obsidian's own canvas and Penpot agree: the wheel scrolls and ctrl or the command key
  * zooms. Before this, every wheel gesture zoomed, deltaX did nothing, and a trackpad
  * could not pan at all. deltaMode is normalised: Firefox reports lines, not pixels. */
 private wheel(event:WheelEvent){
  event.preventDefault();
  const gesture=wheelGesture(event,this.canvas.clientHeight);
  if(gesture.kind==='zoom'){
   this.zoomCursor=gesture.into?'zoom-in':'zoom-out';this.win.clearTimeout(this.zoomTimer);
   this.zoomTimer=this.win.setTimeout(()=>{this.zoomCursor=null;this.schedule();},180);
   this.zoomAt(gesture.factor,{x:event.clientX,y:event.clientY});return;
  }
  this.camera=scrollBy(this.camera,gesture.dx,gesture.dy);this.schedule();
 }
 private zoomAt(factor:number,client:Point){const r=this.canvas.getBoundingClientRect();this.camera=zoomCameraAt(this.camera,factor,{x:client.x-r.left,y:client.y-r.top});this.schedule();}
 private keydown(event:KeyboardEvent){
  if(event.code==='Space'){this.space=true;event.preventDefault();return;}
  const command=commandFor(event);if(!command)return;
  if(swallows(command))event.preventDefault();
  this.obey(command);this.schedule();
 }
 /** Exhaustive on purpose: a command with no branch here fails to compile. */
 private obey(command:Command){
  switch(command.kind){
   case'cancel':return this.cancel();
   case'mode':return this.setMode(command.mode);
   case'connect':{const hit=this.scene.selectionHit();return this.beginConnect(hit&&'endpoint'in hit?hit.endpoint:undefined);}
   case'explore':return this.exploreSelection();
   case'expand':return this.expandImages([...this.selected]);
   case'pin':return this.pinImages([...this.selected]);
   case'properties':return this.openInspector();
   case'arrange':{const ex=this.exploration;if(ex)return this.setArrange(ex.arrange==='web'?'groups':'web');say('Explore an image or a relation first. Then you can show it in groups.');return;}
   case'save':return this.saveExploration();
   case'open':return this.pickExploration();
   case'find':return this.findImage();
   case'describe':return this.describe();
   case'suggest':return this.suggestConnections();
   case'twins':return this.findTwins();
   case'ways':return this.showWays();
   case'home':return this.exploration?this.exitExploration():this.fit();
   case'zoom':return this.zoomPreset(command.to);
   case'finish':if(this.mode==='polygon')this.finishPolygon();return;
   case'delete':if(this.mode==='polygon'){this.polygon?.points.pop();this.schedule();}else this.removeSelected();return;
   case'menu':{const r=this.canvas.getBoundingClientRect();return this.menu({clientX:r.left+40,clientY:r.top+40},this.scene.selectionHit(),undefined,true);}
   case'help':return this.showShortcuts();
   case'undo':return this.run(()=>this.host.undo());
   case'redo':return this.run(()=>this.host.redo());
   case'nudge':return this.mode==='move'||!this.selected.size?this.nudge(command.dx,command.dy):this.travel(command.dx,command.dy,command.far);
  }
 }
 /**
  * Walk the selection from image to image. This is the canvas's only keyboard travel: Tab
  * belongs to the browser, and a widget that takes it traps the person who needs it most.
  * `far` — Shift — adds the image rather than replacing the selection.
  */
 private travel(dx:number,dy:number,far:boolean){
  const from=[...this.selected].map(id=>this.positions.get(id)).filter((r):r is Rect=>!!r).at(-1);
  if(!from)return this.nudge(dx,dy);
  const next=neighbourInDirection(from,this.scene.shownRects(),Math.sign(dx),Math.sign(dy));
  if(!next){say('No image that way.');return;}
  this.setSelection(imageSelection(far?[...this.selected,next]:[next]));
  const r=this.positions.get(next);if(r)this.bringIntoView(r);
  this.openInspectorIfOpen();this.schedule();
 }
 /** Scroll just enough, and keep the zoom. Flying to each image in turn is not travel. */
 private bringIntoView(r:Rect){
  const pad=48;
  this.camera=scrollIntoView(this.camera,r,{width:this.canvas.clientWidth,height:this.canvas.clientHeight},pad,pad+40);
  this.schedule();
 }
 /** Move every selected image by one step, and write the new whole-vault positions. */
 private nudge(dx:number,dy:number){
  const origins=[...this.selected];
  // With nothing selected the arrows walk the camera, which is what a map should do.
  if(!origins.length){this.camera=scrollBy(this.camera,dx,dy);this.schedule();return;}
  for(const id of origins){const r=this.positions.get(id);if(r&&!this.exploration?.isAnchor(id))this.scene.place(id,r.x+dx,r.y+dy,r);}
  this.scene.moved();this.renderer.invalidate();
  if(!this.exploration){const moved=this.scene.movedRecords(origins);if(moved.length)this.saveMoved(moved);}
  this.schedule();
 }
 /** A move that is refused goes back where it was: the canvas must not show what was not saved. */
 private saveMoved(moved:readonly ImageRecord[]){this.run(async()=>{try{await this.host.updateImages(moved);}catch(error){this.refresh();throw error;}});}
 private zoomPreset(to:'reset'|'all'|'selection'){
  if(to==='all')return this.fit();
  if(to==='selection'){const band=this.scene.bounds(this.selected);if(!band)return void say('Select an image to zoom to it.');return this.fit(band);}
  const r=this.canvas.getBoundingClientRect();this.zoomAt(1/this.camera.scale,{x:r.left+r.width/2,y:r.top+r.height/2});
 }
 private showShortcuts(){
  const modal=new Modal(this.app);modal.titleEl.setText('Image graph shortcuts');
  modal.contentEl.addClass('image-graph-shortcuts');
  for(const {group,rows} of SHORTCUTS){
   modal.contentEl.createEl('h4',{text:group});
   const table=modal.contentEl.createEl('table').createEl('tbody');
   for(const [keys,what] of rows){const row=table.createEl('tr');row.createEl('td').createEl('kbd',{text:keys});row.createEl('td',{text:what});}
  }
  modal.open();
 }

 /**
  * The context menu, built in sections so every entry point reads the same way:
  *
  *   the thing under the pointer · the view · undo and redo · export · delete
  *
  * A right-click on an image, a region or a connection shows only that thing, its history and
  * its delete: a menu about a picture is not the place for the tools, and the toolbar has
  * them. A right-click on the canvas, the Actions button and Shift+F10 show `everything`: the
  * selection's items first when there is one, then the view. The image items act on the
  * selection through the methods the keys and the toolbar call, so the three surfaces cannot
  * disagree — `pointAt` has already put the hit into the selection, or left a selection that
  * held it standing.
  */
 private menu(point:{clientX:number;clientY:number},hit:Hit|null,event?:MouseEvent,everything=hit===null,group=false){
  const menu=event?Menu.forEvent(event):new Menu();
  let open=false;
  const section=()=>{if(open)menu.addSeparator();open=false;};
  const item=(label:string,icon:string,callback:()=>void)=>{menu.addItem(i=>i.setTitle(label).setIcon(icon).onClick(callback));open=true;};
  const ex=this.exploration;
  if(hit&&'endpoint'in hit){
   const e=hit.endpoint,region=e.regionId?this.scene.regions.get(e.regionId):undefined,foreign=!!region&&isForeignRegion(region);
   const ids=!e.regionId&&this.selected.has(e.imageId)?[...this.selected]:[e.imageId],many=ids.length>1,single=!(group&&many),these=many?`these ${ids.length} images`:'this image';
   if(region){
    // The region first: it is what was pointed at. Its image follows.
    item('Connect from here','git-fork',()=>this.beginConnect(e));
    item('Properties','settings-2',()=>this.openInspector());
    item('Create image from region','crop',()=>this.run(()=>this.host.extractRegion(region.id)));
    if(foreign&&this.host.annotationAvailable())item('Open in Image Annotation','pen-tool',()=>this.run(()=>this.host.openInAnnotation(region.id)));
    section();
   }
   item(many?`Explore ${these}`:'Explore connections','compass',()=>this.exploreImages(ids));
   if(ex){if(ex.countsHops)item(many?`Expand neighbors of ${these}`:'Expand neighbors','expand',()=>this.expandImages(ids));
    const pinnable=ex.sheet?[]:ids.filter(id=>!ex.isAnchor(id)),release=pinnable.every(id=>ex.pinned.has(id));
    if(pinnable.length)item(`${release?'Unpin':'Pin'} ${many?`${pinnable.length} images`:'image'}`,release?'pin-off':'pin',()=>this.pinImages(pinnable));}
   if(!region){
    section();
    // A title is no one image, so what is for one image is not in its menu.
    if(single)item('Connect from here','git-fork',()=>this.beginConnect(e));
    // With the whole view below, the tools are in their own group.
    if(!everything){/* Groups have their places from the connections. */if(!ex?.sheet)item(many?'Move these images':'Move image','move',()=>this.setMode('move'));item('Draw rectangle region','square',()=>this.setMode('rect'));item('Draw polygon region','pen-tool',()=>this.setMode('polygon'));}
    item('Properties','settings-2',()=>this.openInspector());
   }
   section();
   if(single)item('Open image','image',()=>this.run(()=>this.host.openImage(e.imageId)));
   if(single)item('Open companion note','file-text',()=>this.run(()=>this.host.openCompanion(e.imageId)));
   if(single&&this.host.annotationAvailable())item('Annotate in Image Annotation','pen-tool',()=>this.run(()=>this.host.annotateInAnnotation(e.imageId)));
   if(single&&ids.length<3)item(many?'How these two images connect…':'How it connects with another image…','route',()=>this.showWays(ids));
   if(single)item('Find the twins of this image…','copy',()=>this.findTwins(e.imageId));
   item(`Describe ${these}…`,'pencil',()=>this.describe(ids));
   if(many)item(`Add a property to ${these}…`,'list-plus',()=>this.addProperty(ids));
   if(!ex&&!everything){section();item(`Return ${these} to the grid`,'layout-grid',()=>this.returnToGrid(ids));}
  }else if(hit){
   const name=relationOf(hit.edge.properties);
   if(name)item(`Explore every “${name}” connection`,'compass',()=>this.exploreRelation(name));
   item('Properties','settings-2',()=>this.openInspector());
  }
  if(everything){
   section();
   if(ex){this.explorationItems(item);section();}
   item('Open a saved exploration…','bookmark',()=>this.pickExploration());
   const left=this.host.leftOnes.list;
   if(left.length)item(left.length===1?`Go back to ${this.leftName(left[0])}`:'Go back to an exploration you left…','undo',()=>this.pickLeft());
   section();
   if(ex){item('Back to the vault','arrow-left',()=>this.exitExploration());
    if(ex.sheet)item('Go to a group…','list',()=>this.pickGroup());
    item(ex.sheet?'Show as a web':'Show in groups',ex.sheet?'git-fork':'layout-grid',()=>this.setArrange(ex.sheet?'web':'groups'));}
   item('Describe images…','pencil',()=>this.describe());
   item('Connections that your notes suggest…','lightbulb',()=>this.suggestConnections());
   item('Images you have more than once…','copy',()=>this.findTwins(null));
   item('How two images connect…','route',()=>this.showWays());
   item('Turn a canvas into connections…','layout-dashboard',()=>this.run(()=>this.host.pickBoard()));
   item('Fit everything','maximize',()=>this.fit());
   if(this.selected.size)item('Zoom to the selection','zoom-in',()=>this.zoomPreset('selection'));
   section();
   item('Navigate','mouse-pointer',()=>this.setMode('select'));
   item('Move images','move',()=>this.setMode('move'));
   item('Draw rectangle region','square',()=>this.setMode('rect'));
   item('Draw polygon region','pen-tool',()=>this.setMode('polygon'));
   if(this.mode==='polygon'&&this.polygon)item('Finish polygon','check',()=>this.finishPolygon());
   section();
   if(this.host.damagedFiles().length)item('Show damaged data files…','file-warning',()=>this.host.showDamage());
   item('Explore a relation…','compass',()=>this.exploreRelationPicker());
   if(!ex)item(this.selected.size?`Return ${this.selected.size===1?'this image':`these ${this.selected.size} images`} to the grid`:'Return every moved image to the grid','layout-grid',()=>this.returnToGrid(this.selected.size?[...this.selected]:undefined));
   const block=this.viewBlock(hit);
   if(ex&&block){
    item('Copy this view as a note block','copy',()=>this.run(async()=>{await navigator.clipboard.writeText(block);say('Block copied. Paste it into any note.');}));
    item('Add this view to a note…','file-plus',()=>this.run(async()=>{const path=await this.host.insertNoteBlock(block);if(path)say(`Added to ${path}.`);}));
   }
  }
  section();
  // The time comes before the names, because a phone cuts the end of a long line. A step that is refused says why when it is chosen.
  const {back}=this.host.explorations;
  if(back&&everything)item(back.label,'archive-restore',()=>this.putBack(back));
  for(const direction of ['undo','redo'] as const){
   const step=this.host.nextStep(direction);if(!step)continue;
   const what=step.what.length>44?`${step.what.slice(0,43)}…`:step.what;
   item(`${step.refused?`Cannot ${direction}`:direction==='undo'?'Undo':'Redo'} ${step.label}, ${step.when}: ${what}`,`${direction}-2`,()=>this.run(()=>this.host[direction](step.id)));
  }
  if(everything){section();this.exportMenu(item);}
  // Delete last, in a group of its own, as Obsidian's own menus do.
  section();
  if(hit&&'endpoint'in hit&&hit.endpoint.regionId){const regionId=hit.endpoint.regionId,region=this.scene.regions.get(regionId);if(region&&!isForeignRegion(region))item('Delete region and its connections','trash-2',()=>this.run(()=>this.host.deleteRegion(regionId)));}
  else if(hit&&'edge'in hit)item('Delete connection','trash-2',()=>this.run(()=>this.host.deleteEdge(hit.edge.id)));
  menu.showAtPosition({x:point.clientX,y:point.clientY});
 }
 private returnToGrid(ids?:readonly string[]){this.run(async()=>{
  const released=await this.host.unpinImages(ids);
  say(released?`${released.toLocaleString()} image${released===1?'':'s'} returned to the grid.`:'No image is out of the grid.');
 });}
 /** In the vault the current graph IS the whole vault, so that pair collapses to one entry. */
 private exportMenu(item:(label:string,icon:string,callback:()=>void)=>void){
  const action=(label:string,visual:boolean,scope:'current'|'selected'|'whole')=>item(label,visual?'camera':'download',()=>this.run(async()=>{const frame=this.frame(scope);if(!frame.imageIds.length)throw new Error('Select at least one image.');await(visual?this.host.exportVisual(frame,this.canvas):this.host.exportCanvas(frame));}));
  if(this.exploration)action('Save this view as editable Canvas',false,'current');
  if(this.selected.size)action('Save selected images as editable Canvas',false,'selected');
  action('Save whole vault as editable Canvas',false,'whole');
  action('Save viewport as visual snapshot',true,'current');
 }
 /**
  * The block that would draw what is on screen. An exploration describes itself; in the vault
  * view there is nothing to draw, so whatever is under the pointer or chosen stands in.
  */
 private viewBlock(hit:Hit|null):string|null{
  const ex=this.exploration;
  if(ex?.relation)return noteBlock({path:null,relation:ex.relation,depth:ex.depth});
  // A block that a person writes starts from one image, and has no line for several.
  const anchor=ex?.roots[0]??(hit&&'endpoint'in hit?hit.endpoint.imageId:[...this.selected][0]);
  const image=anchor?this.scene.images.get(anchor):undefined;
  return image?noteBlock({path:image.path,relation:null,depth:ex?.depth||1}):null;
 }
 private removeSelected(){const s=this.selection;
  if(s.kind==='edge')this.run(()=>this.host.deleteEdge(s.id));
  else if(s.kind==='region')this.run(()=>this.host.deleteRegion(s.regionId));
  else if(this.selected.size)say(`Delete removes a region or a connection. ${this.selected.size===1?'That image stays':`Those ${this.selected.size} images stay`} in the vault.`,{ms:6000});
  else say('Select a region or connection to delete.');
 }
 private openInspector(){this.inspector.removeClass('is-hidden');this.renderInspector();}
 private toggleInspector(){if(this.inspector.hasClass('is-hidden'))this.openInspector();else{this.metadataTicket++;this.inspector.addClass('is-hidden');}}
 /**
  * The panel, in the same order whatever is chosen: what it is, what can be done with it,
  * its fields, its properties, and one Save at the bottom that stays in view. Prose is kept
  * out — a field explains itself by its caption and its placeholder, and a problem is said on
  * the row that has it.
  */
 private renderInspector(){
  const ticket=++this.metadataTicket;for(const builder of this.propertyBuilders)builder.dispose();this.propertyBuilders=[];this.inspector.empty();
  const head=this.inspector.createDiv({cls:'image-graph-inspector-head'}),title=head.createSpan({cls:'image-graph-inspector-heading'});
  const close=head.createEl('button',{text:'×',attr:{'aria-label':'Close properties'}});close.onclick=()=>{this.metadataTicket++;this.inspector.addClass('is-hidden');};
  const edge=this.snapshot.edges.find(e=>e.id===this.selectedEdge);
  if(edge){
   title.setText('Connection');
   const ends=this.inspector.createDiv({cls:'image-graph-inspector-identity'}).createDiv();
   ends.createDiv({cls:'image-graph-inspector-name',text:this.scene.describe(edge.source)});
   ends.createDiv({cls:'image-graph-inspector-sub',text:`→ ${this.scene.describe(edge.target)}`});
   const select=this.field('Arrow').createEl('select');
   for(const [value,text]of [['none','None'],['forward','Source → target'],['reverse','Source ← target'],['both','Both directions']])select.createEl('option',{attr:{value},text});select.value=edge.direction;
   this.propertyEditor(edge.properties,async props=>{if(!relationOf(props))throw new Error('Give the connection a relation — the label shown beside its line, for example “resembles”.');await this.host.saveEdge({...edge,direction:select.value as Direction,properties:props});},[],'The relation property is the label beside the line.');
   return;
  }
  const region=this.selectedRegion?this.scene.regions.get(this.selectedRegion):undefined;
  if(region&&isForeignRegion(region)){title.setText('Region');this.foreignInspector(region);return;}
  if(region){
   title.setText('Region');
   const label=this.field('Label').createEl('input',{attr:{placeholder:'Region'}});label.value=region.label;
   const geometry=this.inspector.createEl('details',{cls:'image-graph-inspector-details'});geometry.createEl('summary',{text:'Position and size'});const shape=this.geometryEditor(geometry,region.shape);
   this.propertyEditor(region.properties,async props=>{await this.host.saveRegion({...region,label:label.value,shape:shape.getShape(),properties:props});});
   return;
  }
  const imageId=[...this.selected][0],image=imageId?this.scene.images.get(imageId):undefined;
  if(!image){title.setText('Properties');this.inspector.createEl('p',{cls:'image-graph-empty-inspector',text:'Select an image, a region or a connection.'});return;}
  title.setText('Image');
  const name=image.path.split('/').pop()??image.path,folder=image.path.slice(0,image.path.length-name.length-1);
  const identity=this.inspector.createDiv({cls:'image-graph-inspector-identity has-thumb'});
  identity.createEl('img',{cls:'image-graph-inspector-thumb',attr:{src:this.app.vault.adapter.getResourcePath(image.path),alt:''}});
  const text=identity.createDiv();text.createDiv({cls:'image-graph-inspector-name',text:name});
  if(folder)text.createDiv({cls:'image-graph-inspector-sub',text:folder});
  // One image is edited at a time. Say which, rather than let a selection of forty look like one.
  if(this.selected.size>1)text.createDiv({cls:'image-graph-inspector-sub',text:`One of ${this.selected.size} selected`});
  const actions=this.inspector.createDiv({cls:'image-graph-inspector-actions'});
  const openImage=actions.createEl('button',{text:'Open image'});openImage.onclick=()=>this.run(()=>this.host.openImage(imageId));
  const open=actions.createEl('button',{text:'Companion note'});open.onclick=()=>this.run(()=>this.host.openCompanion(imageId));
  const loading=this.inspector.createEl('p',{cls:'image-graph-inspector-sub',text:'Loading properties…'});
  this.run(async()=>{let props:Properties;try{props=await this.host.readMetadata(imageId);}catch(error){if(this.active&&ticket===this.metadataTicket){loading.setText(error instanceof Error?error.message:String(error));this.whenBack={ticket,imageId,then:()=>this.renderInspector()};}return;}if(!this.active||ticket!==this.metadataTicket)return;loading.remove();let shown=props;this.propertyEditor(props,async next=>{try{await this.host.saveMetadata(imageId,next,shown);}catch(error){const front=this.host.noteFront(imageId);if(front.state!=='read'&&front.why)this.whenBack={ticket,imageId,then:()=>this.inspector.querySelector('.image-graph-inspector-status')?.setText('The note is there again. Save once more.')};throw error;}this.whenBack=null;shown=next;},[...RESERVED_KEYS]);});
 }
 /** The panel said that the note is away. That stands only as long as it is true. */
 private whenBack:{ticket:number;imageId:string;then:()=>void}|null=null;
 private lookForNote(){
  const {whenBack}=this;if(!whenBack)return;if(whenBack.ticket!==this.metadataTicket){this.whenBack=null;return;}
  if(this.host.noteFront(whenBack.imageId).state!=='read')return;
  this.whenBack=null;whenBack.then();
 }
 /** A caption on the left and the control on the right, one line. */
 private field(caption:string):HTMLElement{const row=this.inspector.createEl('label',{cls:'image-graph-inspector-field'});row.createSpan({cls:'image-graph-inspector-caption',text:caption});return row;}
 /** A region Image Annotation drew: its name, its note, and the way back. Nothing here edits. */
 private foreignInspector(region:RegionRecord){
  const identity=this.inspector.createDiv({cls:'image-graph-inspector-identity'}).createDiv();
  identity.createDiv({cls:'image-graph-inspector-name',text:region.label});
  identity.createDiv({cls:'image-graph-inspector-sub',text:'Drawn in Image Annotation'});
  const actions=this.inspector.createDiv({cls:'image-graph-inspector-actions'});
  if(this.host.annotationAvailable()){const open=actions.createEl('button',{text:'Open in Image Annotation'});open.onclick=()=>this.run(()=>this.host.openInAnnotation(region.id));}
  const extract=actions.createEl('button',{text:'Create image'});extract.onclick=()=>this.run(()=>this.host.extractRegion(region.id));
  if(this.host.regionNote(region.id)){const note=actions.createEl('button',{text:'Open region note'});note.onclick=()=>this.run(()=>this.host.openRegionNote(region.id));}
  this.inspector.createEl('p',{cls:'image-graph-property-help',text:'Edit or delete this region in Image Annotation. Connections drawn to it stay here.'});
 }
 /** Named fields for the one structured value an owner edits by hand, parsed rather than cast. */
 private geometryEditor(parent:HTMLElement,shape:RegionShape):{getShape:()=>RegionShape}{
  const number=(host:HTMLElement,caption:string,value:number)=>{
   const field=host.createEl('label',{cls:'image-graph-geometry-field'});field.createSpan({text:caption});
   const input=field.createEl('input',{attr:{type:'number',step:'0.001',min:'0',max:'1','aria-label':caption}});input.value=String(value);return input;
  };
  const read=(input:HTMLInputElement)=>input.value.trim()===''?Number.NaN:Number(input.value);
  if(shape.type==='rect'){
   const row=parent.createDiv({cls:'image-graph-geometry-row'});
   const x=number(row,'x',shape.x),y=number(row,'y',shape.y),width=number(row,'Width',shape.width),height=number(row,'Height',shape.height);
   parent.createEl('p',{cls:'image-graph-property-help',text:'Fractions of the image, measured from its top-left corner.'});
   return {getShape:()=>parseRegionShape({type:'rect',x:read(x),y:read(y),width:read(width),height:read(height)})};
  }
  parent.createEl('p',{cls:'image-graph-property-help',text:'Corners as fractions of the image, in order.'});
  const corners=shape.points.map((point,index)=>{const row=parent.createDiv({cls:'image-graph-geometry-row'});row.createSpan({cls:'image-graph-inspector-caption',text:`Corner ${index+1}`});return{x:number(row,'x',point.x),y:number(row,'y',point.y)};});
  return {getShape:()=>parseRegionShape({type:'polygon',points:corners.map(corner=>({x:read(corner.x),y:read(corner.y)}))})};
 }
 private propertyEditor(properties:Properties,save:(properties:Properties)=>Promise<void>,reserved:string[]=[],hint?:string){
  this.inspector.createDiv({cls:'image-graph-inspector-section',text:'Properties'});
  if(hint)this.inspector.createEl('p',{cls:'image-graph-property-help',text:hint});
  const builder=renderPropertyBuilder(this.inspector,properties,{reservedKeys:reserved,onChange:()=>report(0)});
  this.propertyBuilders.push(builder);
  // The footer stays in view however long the table is, so Save is never scrolled away.
  const footer=this.inspector.createDiv({cls:'image-graph-inspector-footer'});
  const button=footer.createEl('button',{cls:'mod-cta',text:'Save'});
  const feedback=footer.createSpan({cls:'image-graph-inspector-status',attr:{role:'status','aria-live':'polite'}});
  // Each field reports itself as it is typed. Saving stays the boundary, not the first warning.
  const report=(count:number)=>{feedback.textContent=count?`${count} ${count===1?'property needs':'properties need'} attention`:'';};
  const recheck=()=>report(builder.check());
  this.registerDomEvent(this.inspector,'input',recheck);this.registerDomEvent(this.inspector,'change',recheck);
  button.onclick=()=>{this.run(async()=>{
   feedback.textContent='';button.disabled=true;
   try{await save(builder.getValue());feedback.textContent='Saved';this.schedule();}
   catch(error){const message=propertyMessage(error);feedback.textContent=message||'Could not save. Try again.';builder.check();}
   finally{button.disabled=false;}
  });};
 }

 focusImage(imageId:string){const r=this.positions.get(imageId)??this.scene.images.get(imageId);if(!r)return;this.setSelection(imageSelection([imageId]));const {left,top}=this.covered(),camera=fitBox(r,{width:this.canvas.clientWidth-left,height:this.canvas.clientHeight-top},{padX:80,padY:100,minScale:.01,maxScale:1.8});this.camera={...camera,x:camera.x+left,y:camera.y+top};this.schedule();}
 /** What the find panel covers, at the left or on a phone at the top. */
 private covered():{left:number;top:number}{
  const {clientWidth,clientHeight}=this.canvas,panel=this.describer?.open?this.describer:this.finder,{el,open}=panel;if(!open||clientWidth<MIN_VIEWPORT)return{left:0,top:0};
  const width=el.offsetLeft+el.offsetWidth,height=el.offsetTop+el.offsetHeight;
  // The bar for writing is wide and low, so the images go below it as long as there is room.
  if(panel===this.describer&&clientHeight-height>=110)return{left:0,top:height};
  return clientWidth-width>=MIN_VIEWPORT?{left:width,top:0}:clientHeight-height>=MIN_VIEWPORT?{left:0,top:height}:{left:0,top:0};
 }
 revealExtracted(imageId:string,parentImageId:string){this.refresh();if(this.exploration){this.exploration.expand(parentImageId);this.rebuild(false);}this.focusImage(imageId);}
 /** Explore whatever is chosen. A connection is a thing a person pointed at, so it means the
  * two pictures it joins — `Explore every “…” connection` is the relation, and it says so. A
  * selection of several images means all of them: a smaller space to arrange and draw in. */
 private exploreSelection(){
  const selection=this.selection;
  if(selection.kind==='edge'){
   const edge=this.snapshot.edges.find(e=>e.id===selection.id);
   if(edge)return this.exploreImages([...new Set([edge.source.imageId,edge.target.imageId])]);
  }
  if(this.selected.size)this.exploreImages([...this.selected]);
  else say('Choose an image to explore its connections, or use the arrow beside the button to choose a relation.',{ms:7000});
 }
 exploreImage(imageId:string){this.exploreImages([imageId]);}
 /** One picture, the two a connection joins, or every picture of a selection. */
 exploreImages(imageIds:readonly string[]){
  const next=Exploration.fromImages(this.snapshot,imageIds,this.home(),this.chosen);
  if(!next)return;
  this.leave();this.cancel();
  this.exploration=next;
  this.setSelection(imageSelection(next.roots));this.fillDepths();this.relationSelect.value='';this.rebuild(true);this.clean=next.arrangement();
 }
 /** Everything one relation joins, as a graph. There is no starting image and no hop count:
  * a relation is a shape the whole vault has, not a view from one picture. */
 exploreRelation(relation:string){
  if(!relation)return;
  const next=Exploration.fromRelation(this.snapshot,relation,this.home(),this.chosen);
  if(!next){say(`Nothing is connected by “${relation}”.`);return;}
  this.leave();this.cancel();
  this.exploration=next;
  this.setSelection(NOTHING);this.relationSelect.value=relation;
  this.rebuild(true);this.clean=next.arrangement();
 }
 /** Explore whatever is chosen: an image, the relation of a chosen connection, or a relation
  * picked from a list when nothing is chosen at all. */
 exploreRelationPicker(){
  const names=relationNames(this.snapshot);
  if(!names.length){say('No connection carries a relation yet.');return;}
  new RelationPicker(this.app,names,this.snapshot,name=>this.exploreRelation(name)).open();
 }
 setDepth(depth:number){const ex=this.exploration;if(!ex)return;ex.setDepth(depth);this.fillDepths();this.rebuild(true);}
 setRelationFilter(value:string){
  const ex=this.exploration;if(!ex)return;
  // Exploring a relation, the list picks which relation. Exploring an image, it dims the rest.
  if(ex.relation!==null){if(value)this.exploreRelation(value);else this.exitExploration();return;}
  ex.filter=value;this.relationSelect.value=value;this.schedule();
 }
 /** Outside an exploration there is nothing to expand, so the images are explored instead. */
 expandImages(imageIds:readonly string[]){const ex=this.exploration;if(!imageIds.length)return;if(!ex){this.exploreImages(imageIds);return;}for(const id of imageIds)ex.expand(id);this.rebuild(true);}
 /** One state for the set: all pinned becomes all free; anything else becomes all pinned. */
 pinImages(imageIds:readonly string[]){const ex=this.exploration;if(!ex)return;if(ex.sheet){this.sayRows();return;}const ids=imageIds.filter(id=>!ex.isAnchor(id));if(!ids.length)return;
  const release=ids.every(id=>ex.pinned.has(id));for(const id of ids)if(release||!ex.pinned.has(id))ex.togglePin(id);this.schedule();}
 /** The same images in rows, or as a web. Nothing is written: a save keeps which one it was. */
 setArrange(arrange:Arrange){const ex=this.exploration;if(!ex)return;this.app.saveLocalStorage(ARRANGE_KEY,arrange);if(ex.arrange===arrange)return;this.cancel();ex.setArrange(arrange);this.rebuild(true);if(arrange==='web'&&ex.graph.beyond)say(limitText(ex.graph.beyond),{ms:8000});}
 /** What the person selected last on this device, web or groups. */
 private get chosen():Arrange{return this.app.loadLocalStorage(ARRANGE_KEY)==='web'?'web':'groups';}
 private sayRows(){say('In groups the images stand in rows. Select Web to arrange them yourself.');}
 /** A title stands for the images under it. True when the press was on one. */
 private pressGroup(drag:Drag,more:boolean):boolean{
  const group=drag.hit?null:this.scene.groupAt(drag.start);if(!group||this.mode!=='select')return false;
  this.selectGroup(group,more);return true;
 }
 private selectGroup(group:Group,more=false){this.scene.selectGroup(group,more);this.followSelection();this.openInspectorIfOpen();this.schedule();}
 private pickGroup(){
  const items=this.scene.groups.map(group=>({title:groupTitle(group,id=>this.scene.caption(id))[0],group}));
  // Obsidian gives the focus back to what had it, so the canvas gets it after that.
  new GroupPicker(this.app,items,({images})=>{const group=this.scene.groups.find(item=>item.images[0]===images[0]);if(!group){say('That group is not there any more.');return;}this.selectGroup(group);this.fit(group.box);this.win.setTimeout(()=>{if(this.active)this.canvas.focus();},0);}).open();
 }
 /** What the groups on screen are, and how the selected image is connected. */
 private groupText(ex:Exploration):string{
  const {scene}=this,name=(id:string)=>scene.caption(id),one=this.selected.size===1?[...this.selected][0]:null;
  if(one){const {ids,byTies}=this.lit();return tiesText(name(one),tiesOf(ex.graph.edges,one),{unlined:scene.unlined,filter:ex.filter,bright:byTies?ids:null});}
  return sheetText(scene.groups,{images:ex.graph.ids.length,...(ex.anchor?{start:name(ex.anchor)}:{}),...(ex.relation?{relation:ex.relation,renamed:ex.renamedRelation}:{})});
 }
 private rebuild(refit:boolean){if(!this.exploration)return;
  // Groups are sorted again when a connection changes. What is selected stays where the person looks.
  const one=this.scene.groups.length&&!refit?[...this.selected].find(id=>this.positions.has(id)):undefined,was=one?this.positions.get(one):undefined;
  this.scene.rebuildExploration();const now=one?this.positions.get(one):undefined,{scale}=this.camera;
  if(refit)this.fit();else if(was&&now&&this.scene.groups.length)this.camera={...this.camera,x:this.camera.x+(was.x-now.x)*scale,y:this.camera.y+(was.y-now.y)*scale};
  this.schedule();}
 exitExploration(){const ex=this.exploration;if(!ex)return;this.leave();this.exploration=null;if(ex.savedCamera)this.camera={...ex.savedCamera};else this.fit();this.setSelection(keepImages(this.selection));this.cancel();this.schedule();}

 // ---- saved explorations -----------------------------------------------------------------

 get exploring(){return this.exploration!==null;}
 /** Where the whole vault was looked at, to go back to. Null when this tab opened inside an exploration. */
 private home():Camera|null{return this.exploration?this.exploration.savedCamera:this.initialized?{...this.camera}:null;}
 private get whole(){return !this.host.damagedFiles().length;}
 private get changed(){return !!this.exploration&&this.exploration.arrangement()!==this.clean;}
 private savedNow(ex:Exploration):SavedExploration{return ex.toSaved(this.snapshot,this.selection,this.inView,this.whole);}
 private kept():Kept|null{
  const ex=this.exploration;if(!ex)return this.restoring;
  return{text:writeBlock(this.savedNow(ex)),...(this.note??{}),...(this.changed?{changed:true}:{})};
 }
 /** Obsidian keeps this with its tabs, so a restart, an update and a reopened tab bring the exploration back, saved or not. */
 getState():Record<string,unknown>{
  const exploration=this.kept();
  const find=this.keptFind();
  return{...super.getState(),...(exploration?{exploration}:{}),...(find?{find}:{})};
 }
 async setState(state:unknown,result:ViewStateResult):Promise<void>{
  await super.setState(state,result);
  if(isRecord(state)&&this.finder&&!asks(this.finder.question)&&!this.finder.open)this.restoreFind(state.find);
  const kept=isRecord(state)?readKept(state.exploration):null;if(!kept)return;
  this.restoring=kept;const shows=this.shows;
  // Not awaited: Obsidian waits for this call before it shows the other tabs.
  void this.host.whenRead().then(()=>{
   if(!this.active||this.restoring!==kept)return;
   this.restoring=null;
   if(shows!==this.shows||this.exploration||!this.showKept(kept,'this tab was last open'))this.host.leftOnes.add(kept);
   // The app or the plugin closed this tab, and not the person.
   else this.host.leftOnes.forget(kept.text,kept.path);
  });
 }
 /** Ask Obsidian to write the tabs when what this one would keep has changed. It waits for a pause by itself. */
 private keepState(){
  if(this.drag||this.pinch||this.restoring)return;
  // Everything that a tab keeps, or a stand-in for it. The base is a part: after a save only that can be different.
  const ex=this.exploration,{x,y,scale}=this.camera,now=[...(ex?[ex.arrangement(),ex.roots.join(),x,y,scale,this.selection.kind,[...this.selected].join(),this.note?.path,this.note?.base,this.changed]:[]),'',...Object.values(this.keptFind()??{}).map(part=>Array.isArray(part)?part.join('\n'):part)];
  if(now.length===this.keptState.length&&now.every((part,n)=>part===this.keptState[n]))return;
  this.keptState=now;void this.app.workspace.requestSaveLayout();
 }

 /**
  * Before another exploration or the vault takes its place. What the note does not have goes to the
  * list of explorations to go back to. A saved one that nobody changed does not: it would only
  * stand before an arrangement that has no other copy.
  */
 private leave(){
  const ex=this.exploration,{note}=this,standing=note&&!this.app.vault.getAbstractFileByPath(note.path)?'gone':this.standing;
  if(ex){
   const kept=this.kept()!,clean=ex.arrangement();
   if(!note){const idle=clean===this.clean;this.tellLeft(idle?{...kept,idle}:kept,ex.pinned.size>0?'The exploration you left has no name, so it is not saved.':'');}
   else if(!this.saving&&(standing!=='same'||this.changed))this.tellLeft({...kept,changed:true},standing==='gone'?`The note of “${baseName(note.path)}” is deleted, so what you left is not saved.`:standing==='different'?`The note of “${baseName(note.path)}” has a different version. What you left is not in it.`:`“${baseName(note.path)}” has changes that are not saved.`);
   else void this.leftSaved(ex,note,kept,clean);
  }
  this.shows++;this.note=null;this.news=null;this.standing='same';this.wanted=null;
 }
 /** It looked saved, or a save was under way. Look at the note once the saves are done: a sync can have changed it a moment ago. */
 private async leftSaved(ex:Exploration,note:{path:string;base:string},kept:Kept,clean:string){
  await this.saves;
  const last=this.written.get(ex)??{...note,clean},block=await this.host.explorations.blockAt(last.path).catch(()=>null);
  if(block===last.base&&last.clean===clean)return;
  this.tellLeft({text:kept.text,path:last.path,base:last.base,changed:true},`What you left of “${baseName(last.path)}” is not in its note.`);
 }
 private tellLeft(kept:Kept,text:string){
  this.host.leftOnes.add(kept);
  if(text)this.host.tellLeft(text,'Go back to it',()=>this.active?this.goBack(kept):this.host.goBack(kept));
 }
 private leftName(kept:Kept):string{return kept.path?`“${baseName(kept.path)}”`:aboutOf(readBlock(kept.text).saved);}
 private pickLeft(){
  const {list}=this.host.leftOnes;if(list.length<2){this.run(async()=>this.goBack());return;}
  new LeftPicker(this.app,list.map(kept=>{const {places}=readBlock(kept.text).saved,pins=places.filter(place=>place.pinned).length;return{kept,name:sentence(this.leftName(kept)),about:`${places.length} image${places.length===1?'':'s'}${pins?`, ${pins} pinned`:''}${kept.path?', changes not saved':', no name'}`};}),kept=>this.run(async()=>this.goBack(kept))).open();
 }
 /** To the one that was left last, or to this one. */
 goBack(kept:Kept|undefined=this.host.leftOnes.list[0]){
  if(!kept)throw new Error('There is no exploration to go back to.');
  if(!this.showKept(kept,'you left it'))throw new Error(nothingOf(readBlock(kept.text).saved));
  this.host.leftOnes.take(kept);this.canvas.focus();
 }
 private showKept(kept:Kept,since:string):boolean{
  const {saved}=readBlock(kept.text);
  if(!this.show(saved,kept.path!==undefined&&kept.base!==undefined?{path:kept.path,base:kept.base}:null,since))return false;
  if(kept.changed||(!kept.path&&!kept.idle))this.clean='';
  this.checkNoteSoon();return true;
 }
 /** Put a saved exploration on screen, on the graph as it is now. False when nothing it starts from is there. */
 private show(saved:SavedExploration,note:{path:string;base:string}|null,since:string,more='',complete=true):boolean{
  const home=this.home();this.scene.refresh();
  const next=Exploration.fromSaved(this.snapshot,saved,home);if(!next)return false;
  this.leave();this.cancel();this.exploration=next;this.note=note;
  this.scene.moved();this.renderer.invalidate();this.clean=next.arrangement();
  this.setSelection(next.selectionIn(this.snapshot,saved));this.fillDepths();this.fillRelations();this.openInspectorIfOpen();
  const news=next.news(this.snapshot,saved,complete),renamedRelation=next.renamedRelation?`No connection is labelled “${next.relation}” now. These are the ones that were.`:'';
  const text=[renamedRelation,newsText(news,since,id=>this.scene.caption(id),this.whole),limitText(next.graph.beyond),more].filter(Boolean).join(' ');
  this.news=text?{text,images:news.images,gone:this.whole&&news.away.length>0&&next.gone(this.snapshot).length>0}:null;
  this.look(saved.view);this.schedule();return true;
 }
 /** Look at what was in view before, or at everything when none of it is there. */
 private look(view:Rect|null){
  const width=this.canvas.clientWidth,height=this.canvas.clientHeight;
  if(!this.initialized||width<MIN_VIEWPORT||height<MIN_VIEWPORT){this.wanted=view;this.initialized=false;return;}
  this.wanted=null;
  if(view&&[...this.positions.values()].some(r=>overlaps(r,view))){this.camera=cameraOver(view,{width,height});this.opened={view,camera:this.camera};this.schedule();}else this.fit();
 }

 /** Every saved exploration, to search by name. */
 pickExploration(){this.run(async()=>{
  const items=await this.host.explorations.list();
  if(!items.length){say('No exploration is saved yet. Explore an image, and give that exploration a name.',{ms:7000});return;}
  new ExplorationPicker(this.app,items,item=>this.run(()=>this.openNote(item.path))).open();
 });}
 async openNote(path:string):Promise<void>{
  const shows=++this.shows;await this.host.whenRead();
  const note=await this.host.explorations.read(path);
  if(!this.active||shows!==this.shows)return;
  const more=note.closed?'The note stops in the middle, so a part can be missing.':note.unread?`${note.unread} ${note.unread===1?'line':'lines'} of the note cannot be used. ${note.unread===1?'It stays':'They stay'} there.`:'';
  if(note.saved.find){this.openFind(note.saved.find,{path:note.path,base:note.base},more?`${more} So this can find too many images.`:'');return;}
  if(!this.show(note.saved,{path:note.path,base:note.base},'you saved it',more,!more))throw new Error(`${nothingOf(note.saved)} The note “${note.name}” is not changed.`);
  this.canvas.focus();
 }
 /** A block that somebody copied into another note. It has no name until it is saved. */
 async openBlock(source:string):Promise<void>{
  const shows=++this.shows;await this.host.whenRead();if(!this.active||shows!==this.shows)return;
  const {saved,unread}=readBlock(source);if(saved.find){this.openFind(saved.find,null,unread.length?`${unread.length===1?'1 line':`${unread.length} lines`} of the block cannot be used, so this can find too many images.`:'');return;}
  if(!this.show(saved,null,'it was saved','',!unread.length))throw new Error(nothingOf(saved));
  this.canvas.focus();
 }
 /** What is saved is what was on screen at the press, also when the person leaves before the turn of this save comes. */
 saveExploration(){
  const ex=this.exploration,{note}=this;
  if(!ex){say('Explore an image first. Then you can save the exploration.');return;}
  if(!note){this.nameExploration();return;}
  const saved=this.savedNow(ex),clean=ex.arrangement(),turn=this.saves.then(()=>this.saveNow(ex,note,saved,clean));
  this.saving++;this.saves=turn.catch(()=>undefined).finally(()=>{this.saving--;});this.run(()=>turn);
 }
 private async saveNow(ex:Exploration,pressed:{path:string;base:string},saved:SavedExploration,clean:string){
  // The save before this one can have left a newer base, with the exploration on screen or after it left.
  const note=this.exploration===ex&&this.note?this.note:this.written.get(ex)??pressed,name=baseName(note.path),result=await this.saveOver(note,saved);
  if(!result)return;
  const before=ex.origin;this.adopt(ex,saved,clean,result);
  // A note that was cut short is whole now, so the offer to put it back is not true any more.
  unsay(result.path);
  say([result.again?`The note of “${name}” had been deleted. It is saved again.`:`Saved “${baseName(result.path)}”.`,this.savedWords(ex,saved,before)].filter(Boolean).join(' '),this.wayBack('Put back the version before',result.back));
 }
 /** Save over the version this tab knows. When the note has another one, a person decides. Null when they decide for nothing. */
 private async saveOver(note:{path:string;base:string},saved:SavedExploration):Promise<SavedNote|null>{
  const {explorations}=this.host,name=baseName(note.path);
  let result=await explorations.save(note.path,note.base,saved);
  // Each question is about one version. When another one arrives while the person reads, that is another question.
  for(let again=false;'other' in result;again=true){
   const {other}=result,free=await explorations.freeName(name),choice=await new Promise<Choice>(answer=>{new DifferentModal(this.app,name,free,again,answer).open();});
   if(!choice)return null;
   result=choice==='both'?await explorations.create(free,saved,note.base):await explorations.save(note.path,other,saved);
  }
  return result;
 }
 /** What a save does with images that are not on screen, when it is not what the last save did. */
 private savedWords(ex:Exploration,saved:SavedExploration,before:SavedExploration|null):string{
  const kept=(of:SavedExploration|null)=>(of?.places??[]).filter(place=>place.kept&&!(place.id&&ex.positions.has(place.id))).map(place=>place.path),was=new Set(kept(before)),now=kept(saved);
  const hidden=now.some(path=>!was.has(path))?`${now.length} ${now.length===1?'image is':'images are'} not on screen now. The note keeps ${now.length===1?'its place':'their places'}.`:'';
  return[hidden,limitText(ex.graph.beyond)].filter(Boolean).join(' ');
 }
 /** Ask for a name and save under it. The old note, if there is one, stays as it is. */
 nameExploration(){
  const ex=this.exploration;if(!ex||this.asking)return;
  this.asking=true;
  const first=this.note?baseName(this.note.path):ex.relation??(ex.roots.length>2?`${baseName(this.scene.images.get(ex.roots[0])?.path??'')} and ${ex.roots.length-1} more`:listNames(ex.roots.map(id=>baseName(this.scene.images.get(id)?.path??''))));
  this.run(async()=>{
   let name;try{name=await this.host.explorations.freeName(first);}catch(error){this.asking=false;throw error;}
   new NameModal(this.app,'Save this exploration','Save',name,'It is a note, so you can link to it. It keeps your arrangement. Images and connections are always shown as they are now.',async typed=>{
    const saved=this.savedNow(ex),clean=ex.arrangement(),result=await this.host.explorations.create(typed,saved,this.exploration===ex?this.note?.base:undefined);
    const before=ex.origin;this.adopt(ex,saved,clean,result);say([`Saved “${baseName(result.path)}”.`,this.savedWords(ex,saved,before)].filter(Boolean).join(' '));
   },()=>{this.asking=false;this.canvas.focus();}).open();
  });
 }
 /** The exploration on screen is now the one in this note, unless something else is on screen by now. */
 private adopt(ex:Exploration,saved:SavedExploration,clean:string,{path,base}:SavedNote){
  this.written.set(ex,{path,base,clean});
  if(this.exploration!==ex)return;
  ex.origin=saved;this.note={path,base};this.clean=clean;this.standing='same';this.news=null;this.schedule();
 }
 private renameExploration(){
  const {note}=this;if(!note)return;const name=baseName(note.path);
  new NameModal(this.app,'Rename this exploration','Rename',name,'Links to it follow the new name.',async typed=>{const at=this.note===note?note.path:this.note?.path??note.path;const back=await this.host.explorations.rename(at,typed);this.schedule();if(back)say(`“${name}” has a new name.`,this.wayBack('Put back the old name',back));},()=>this.canvas.focus()).open();
 }
 private removeExploration(){this.run(async()=>{
  const {note}=this;if(!note)return;const name=baseName(note.path),back=await this.host.explorations.remove(note.path);
  say(`“${name}” is removed. It stays on screen until you leave it.`,this.wayBack('Put it back',back));
 });}
 /** A button that does its work also when this tab is closed by then. */
 private wayBack(label:string,back?:WayBack){return back?{label,stays:'back',action:()=>this.sayBack(back)}:{};}
 private async sayBack(back:WayBack){say(await back.run(),{stays:'back',ms:6000});}
 private putBack(back:WayBack){this.run(()=>this.sayBack(back));}
 private linkToExploration(){this.run(async()=>{
  const file=this.note&&this.app.vault.getFileByPath(this.note.path);if(!file)throw new Error('The note of this exploration is not there any more.');
  await navigator.clipboard.writeText(this.app.fileManager.generateMarkdownLink(file,''));say('Link copied. Paste it into any note.');
 });}
 private explorationItems(item:(label:string,icon:string,callback:()=>void)=>void){
  const {note}=this;
  const ex=this.exploration;if(!ex)return;
  item(note?'Save this exploration':'Save this exploration…','save',()=>this.saveExploration());
  if(!note)return;
  const gone=this.whole?ex.gone(this.snapshot):[];if(gone.length)item(`Forget ${gone.length===1?`“${baseName(gone[0].path)}”, which is`:`${gone.length} images that are`} not in the vault`,'eraser',()=>this.forgetGone());
  item('Save under another name…','copy-plus',()=>this.nameExploration());
  if(this.standing==='gone')return;
  item('Open the saved version again','rotate-ccw',()=>this.run(()=>this.openNote(note.path)));
  item('Copy a link to this exploration','link',()=>this.linkToExploration());
  item('Open the note of this exploration','file-text',()=>this.run(()=>openNote(this.app,note.path)));
  item('Rename this exploration…','pencil',()=>this.renameExploration());
  item('Remove this exploration','trash-2',()=>this.removeExploration());
 }
 /** The saved exploration names images that do not come back. The next save writes it without them. */
 private forgetGone(){
  const ex=this.exploration;if(!ex)return;const refs=ex.gone(this.snapshot);
  ex.forgetGone(this.snapshot);this.news=null;this.scene.moved();this.renderer.invalidate();this.setSelection(keepImages(this.selection));this.schedule();
  say(`This exploration does not name ${listNames(refs.map(ref=>baseName(ref.path)))} any more.${this.note?' Save it to keep that.':''}`);
 }
 private checkNoteSoon(){this.win.clearTimeout(this.checkTimer);this.checkTimer=this.win.setTimeout(()=>{void this.checkNote();},300);}
 private async checkNote(){
  const {note}=this;if(!note)return;
  let block:string|null;try{block=await this.host.explorations.blockAt(note.path);}catch{return;}
  if(this.note!==note||!this.exploration)return;
  // The block of this tab is the one it read or wrote itself. Any other one is another version, also when the person put it back, and a save asks.
  this.standing=block===note.base?'same':this.app.vault.getAbstractFileByPath(note.path)?'different':'gone';this.schedule();
 }
 private syncCard(){
  const ex=this.exploration,{note,news}=this,state=!note?'':this.standing==='gone'?'Note deleted':this.standing==='different'?'There is a different version':this.changed?'Changes not saved':'';
  const key=ex?JSON.stringify([note?.path,state,news]):'';if(key===this.renderedCard)return;
  this.renderedCard=key;this.card.toggleClass('is-hidden',!ex);if(!ex)return;
  this.cardName.setText(note?baseName(note.path):'');this.cardName.toggleClass('is-hidden',!note);this.cardState.setText(state);this.cardState.toggleClass('is-hidden',!state);
  this.cardSave.setText(note?'Save':'Save exploration');
  this.cardNews.empty();this.cardNews.toggleClass('is-hidden',!news);if(!news)return;
  this.cardNews.createSpan({text:news.text});
  if(news.gone)this.cardNews.createEl('button',{text:'Forget what is not in the vault'}).onclick=()=>this.forgetGone();
  if(news.images.length)this.cardNews.createEl('button',{text:news.images.length===1?'Select the new image':'Select the new images'}).onclick=()=>{this.setSelection(imageSelection(news.images.filter(id=>this.positions.has(id))));const box=this.scene.bounds(this.selected);if(box&&![...this.selected].some(id=>overlaps(this.positions.get(id)!,this.viewRect(this.canvas.clientWidth,this.canvas.clientHeight))))this.fit();this.openInspectorIfOpen();this.canvas.focus();this.schedule();};
  this.cardNews.createEl('button',{text:'\u2715',attr:{'aria-label':'Close this message'}}).onclick=()=>{this.news=null;this.canvas.focus();this.schedule();};
 }
 /** Groups fill the space that the buttons and the text leave free: a title under a button cannot be read or pressed. */
 private fitSheet(box:Rect){
  const ex=this.exploration!,{left,top}=this.covered();this.pathText.removeClass('is-hidden');this.syncCard();this.syncGroupText(ex);
  const {clientWidth,clientHeight}=this.canvas,above=Math.max(top,this.card.offsetParent?this.card.offsetTop+this.card.offsetHeight:0),below=this.pathText.offsetParent?clientHeight-this.pathText.offsetTop:FOOTER_BAND;
  // A pane that is too low for all of it: the text can cover images, and the images stay large enough to see.
  const height=clientHeight-above-below>=MIN_VIEWPORT/2?clientHeight-above-below:clientHeight-above,camera=fitBox(box,{width:(clientWidth||800)-left,height:height||600},{padX:24,padY:16,minScale:.002,maxScale:MAX_FIT_SCALE});
  this.camera={...camera,x:camera.x+left,y:camera.y+above};this.schedule();
 }
 private fit(box?:Rect|null){
  const anchor=this.exploration?.sheet?null:this.exploration?.anchor??null;const root=!box&&anchor?this.positions.get(anchor):null;
  const sheet=this.scene.sheetBounds;
  box=box??sheet??this.scene.bounds(this.positions.keys());
  if(!box)return;
  if(sheet){this.fitSheet(box);return;}
  const {left,top}=this.covered(),viewport={width:(this.canvas.clientWidth||800)-left,height:(this.canvas.clientHeight||600)-top};
  // An anchored neighbourhood keeps its starting picture in the middle, so the camera has to
  // reach as far past it as the furthest image on the other side does.
  const centred=root?boxAround({x:root.x+root.width/2,y:root.y+root.height/2},box):box;
  this.camera=fitBox(centred,viewport,{padX:root?100:80,padY:root?160:150,margin:FIT_MARGIN,bottomInset:FOOTER_BAND,maxScale:MAX_FIT_SCALE});
  this.camera={...this.camera,x:this.camera.x+left,y:this.camera.y+top};
  this.schedule();
 }
 frame(scope:'current'|'selected'|'whole'='current'):ViewFrame{const imageIds=scope==='whole'?this.snapshot.images.map(i=>i.id):scope==='selected'?[...this.selected]:[...this.scene.shownIds()],ids=new Set(imageIds),positions:Record<string,Rect>={};for(const imageId of imageIds){const r=scope==='whole'?this.scene.wholeLayout.get(imageId):this.positions.get(imageId);if(r)positions[imageId]=copy(r);}const edgeIds=(scope==='whole'?this.snapshot.edges:this.scene.shownEdges()).filter(e=>ids.has(e.source.imageId)&&ids.has(e.target.imageId)).map(e=>e.id);return{imageIds,edgeIds,positions,camera:{...this.camera},width:this.canvas.clientWidth,height:this.canvas.clientHeight};}
 debugState(){return{found:this.foundSet?this.foundSet.size:null,camera:{...this.camera},selection:this.selection.kind,selected:[...this.selected],selectedRegion:this.selectedRegion,selectedEdge:this.selectedEdge,mode:this.mode,draft:this.draft?.kind??null,pending:this.pending,imageCount:this.scene.images.size,stats:{...this.stats},exploration:this.exploration?{roots:[...this.exploration.roots],relation:this.exploration.relation,depth:this.exploration.depth,ids:this.exploration.graph.ids,pinned:[...this.exploration.pinned],capped:this.exploration.graph.capped}:null,frame:this.frame()};}
}

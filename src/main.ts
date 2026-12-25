import {MarkdownRenderChild, Plugin, TFile, TFolder, type TAbstractFile, normalizePath} from 'obsidian';
import {GraphStore} from './store';
import {ImageGraphView, VIEW_TYPE} from './view';
import {GraphExporter} from './export';
import {ThumbnailCache} from './thumbnails';
import {OverviewAtlas} from './overview';
import {SizeIndex} from './sizes';
import {Jobs} from './jobs';
import {DamageModal} from './damage-modal';
import {UndoModal} from './undo-modal';
import {DeviceList,DeviceShelf} from './undo-shelf';
import {describeWhen, type Direction} from './history';
import {renderEmbed, type EmbedHost} from './embed';
import {EXTRACTED_ROOT, NOTES_ROOT, OLD_NOTES_ROOT, annotationLinks, baseName, regionNoteLink} from './links';
import {say, unsay} from './say';
import {readMarked} from './exact';
import {DATA_ROOT, EXPORTS_ROOT, THUMBNAILS_ROOT, ensureFolder} from './folders';
import {ANNOTATION_INDEX, annotationId, annotationPlugin, readAnnotationIndex} from './annotations';
import {FuzzySuggestModal, getLinkpath, type App} from 'obsidian';

/** Which note to add a block to. Cancelling answers with nothing, so nothing is written. */
class NotePicker extends FuzzySuggestModal<TFile>{
 private chosen=false;
 constructor(app:App,private notes:TFile[],private answer:(file:TFile|null)=>void){super(app);this.setPlaceholder('Add the block to which note?');}
 getItems(){return this.notes;}
 getItemText(file:TFile){return file.path;}
 onChooseItem(file:TFile){this.chosen=true;this.answer(file);}
 /* Obsidian closes the modal BEFORE it says what was chosen, so a cancel answered first and
  * the choice arrived to a promise already settled. Let the choice win the race. */
 onClose(){super.onClose();window.setTimeout(()=>{if(!this.chosen)this.answer(null);},0);}
}
/** The Canvas files of the vault, the one that changed last first. */
class BoardPicker extends FuzzySuggestModal<TFile>{
 constructor(app:App,private boards:TFile[],private answer:(file:TFile)=>void){super(app);this.setPlaceholder('Which canvas?');}
 getItems(){return this.boards;}
 getItemText(file:TFile){return file.path.replace(/\.canvas$/i,'');}
 onChooseItem(file:TFile){this.answer(file);}
}
import {BoardReading,isBoard} from './board-source';
import {exploreSize} from './layout';
import {mirrorInExplorer} from './explorer';
import {Drafts} from './drafts';
import {ExplorationNotes,listNames} from './explorations';
import {FindIndex, SlicedReading} from './find-index';
import {Refusals, REFUSALS_ROOT} from './refusals';
import {openNote} from './open-note';
import {Twins} from './twins';
import {twinSource} from './twin-source';
import {isOwnNote, isTemplate, readPlaces, shownIn, type NoteImages, type NotePlaces} from './suggestions';
import type {NoteFacts} from './facts';
import {findBlock} from './saved-exploration';
import {LeftExplorations,SleepingTabs,type Kept} from './exploration-session';
import {idsByPath, isCatalogImage} from './catalog';
import {isRecord} from './properties';
import {extractionPath, findExtractionPosition, regionCrop} from './extraction';
import {detached} from './dom';
import {newId, type GraphHost, type ImageRecord, type PairWish, type ImageFacts, type RegionRecord, type EdgeRecord, type NoteFront, type Properties, type PropertyChange, type PropertyValue, type ViewFrame} from './types';

/** One answer to what is an image: the catalog's. A TIFF the catalog held was refused here until 2026-09-21. */
const isImage=isCatalogImage;
const extractionEdgeId=(imageId:string,regionId:string)=>`derived-${imageId}-${regionId}`;
/** How long changed notes wait for each other. */
const NOTES_MS=500;
const DEVICE_KEY='image-graph-device';
/** Longer than a write that nobody notices. */
const WAITS_MS=400;
const errorMessage=(error:unknown)=>error instanceof Error?error.message:String(error);
const letters=(n:number)=>`${n.toLocaleString()} character${n===1?'':'s'}`;

export default class ImageGraphPlugin extends Plugin implements GraphHost {
 store!:GraphStore;
 exporter!:GraphExporter;
 thumbnails!:ThumbnailCache;
 overviewCache!:OverviewAtlas;
 sizes!:SizeIndex;
 jobs!:Jobs;
 explorations!:ExplorationNotes;
 leftOnes!:LeftExplorations;
 drafts!:Drafts;
 findIndex!:FindIndex;
 noteImages!:SlicedReading<NotePlaces>;
 refusals!:Refusals;
 twins!:Twins;
 /** The newest one that was left. */
 get left():Kept|null{return this.leftOnes.list[0]??null;}
 private listeners=new Set<()=>void>();
 private jobListeners=new Set<()=>void>();
 private jobTimer:number|undefined;
 private alive=true; private leaving=false;
 /** Images whose notes were left alone, and named already. */
 private readonly toldLeft=new Set<string>();
 private refreshTimer:number|undefined;
 private notesTimer:number|undefined;
 /** When the oldest change waiting to be read was noticed. */
 private waitingSince:number|undefined;
 private reloadData=false;
 private refreshImages=false;
 private reloadAnnotations=false;
 /** Where Image Annotation attached each foreign region, by the graph's region id. */
 private regionNotes=new Map<string,string>();
 private annotationWarning='';
 private seeding:Promise<void>|null=null;
 private knownDamage='';
 /** The damage a person was told about, so a reload that finds the same files says nothing. */
 private toldDamage='';
 private tellTimer:number|undefined;
 private damageText='';
 private window!:Window;
 /** Settles when the graph has been read from a vault that Obsidian has listed. Until then every picture looks gone. */
 private ready:()=>void=()=>{};
 private readonly started=new Promise<void>(done=>{this.ready=done;});
 private travels:Promise<unknown>=Promise.resolve();
 /** Counts the questions asked. A press made before an answer was not made with that answer in mind. */
 private questions=0;
 private question:UndoModal|null=null;

 async onload(){
  this.window=this.app.workspace.containerEl.ownerDocument.defaultView??window;
  this.store=new GraphStore(this.app,()=>this.changed(),new DeviceShelf(this.app,this.window.indexedDB),message=>say(`Image Graph: ${message}`,{ms:12000}));
  this.store.onLeftAlone=names=>{const news=names.filter(name=>!this.toldLeft.has(name));for(const name of news)this.toldLeft.add(name);
   if(news.length&&this.alive)say(`Image Graph: ${news.length===1?'1 note was':`${news.length.toLocaleString()} notes were`} left as ${news.length===1?'it is':'they are'}, because ${news.length===1?'it':'they'} cannot be changed for certain: ${listNames(news)}. The links to other images in ${news.length===1?'it':'them'} can be out of date.`,{ms:15000});};
  this.exporter=new GraphExporter(this.app);
  // A note that is being written over, as it was. Not in the vault: a sync would carry it to a device where nothing is wrong.
  const guard=new DeviceList(this.app,'writing',this.window.indexedDB);this.explorations=new ExplorationNotes(this.app,guard,Date.now,()=>this.run(()=>this.offerCutNotes()));this.register(()=>guard.close());
  // On this device and not in a file: it is where a person was, and a sync must not carry it to another desk.
  const left=new DeviceList(this.app,'left',this.window.indexedDB);this.leftOnes=new LeftExplorations(left);this.register(()=>left.close());
  // On this device too: a text that is in no note has not been said to anyone yet. It is registered before the view, so it closes after the last bar.
  this.drafts=new Drafts(new DeviceList(this.app,'describe',this.window.indexedDB),{now:()=>Date.now(),later:(work,ms)=>this.window.setTimeout(work,ms),cancel:timer=>this.window.clearTimeout(timer as number|undefined)});this.register(()=>this.drafts.close());
  // Obsidian has no public word for this. When it stops telling the number, a panel only says less.
  const reading=()=>Number((this.app.metadataCache as {inProgressTaskCount?:unknown}).inProgressTaskCount)>0,clock={now:()=>this.window.performance.now(),later:(work:()=>void,ms:number)=>this.window.setTimeout(work,ms),cancel:(timer:unknown)=>this.window.clearTimeout(timer as number|undefined)};
  this.noteImages=new SlicedReading(()=>readPlaces(this.shownInNotes()),reading,clock);
  this.refusals=new Refusals(this.app,this.device(),undefined,ids=>this.store.fileKeptById(ids));
  this.findIndex=new FindIndex({getSnapshot:()=>this.getSnapshot(),note:image=>this.noteFacts(image),file:path=>{const file=this.app.vault.getAbstractFileByPath(path);return file instanceof TFile?file.stat:null;},
   reading},clock);
  this.thumbnails=new ThumbnailCache(this.app,this.app.workspace.containerEl.ownerDocument);
  /* Progress is not a change to the graph. Sending it down the data channel ran a full
   * refresh for every percent, inside draw(), once per visible image — the view redrew,
   * which asked the atlas for a tile, which reported progress, which refreshed again.
   * Obsidian's main thread never came back. Its own channel, and delivered late. */
  this.jobs=new Jobs(()=>this.notifyJobs());
  this.overviewCache=new OverviewAtlas(this.app,this.app.workspace.containerEl.ownerDocument,this.jobs);
  this.twins=new Twins(twinSource(this.app,this.window,{images:()=>this.getSnapshot().images,atlas:this.overviewCache,jobs:this.jobs}));
  // Not awaited: the graph opens whether or not the undo history does.
  void this.store.openHistory();
  await this.store.load();
  // Switched off, or updated, while a large graph was read. A view registered now would stand in the way of the next one.
  if(!this.alive){this.stopCaches();return;}
  // Built after the store is loaded: it reports sizes as soon as it has read them, and a
  // mutation before load() is a refusal.
  this.sizes=new SizeIndex(this.app,this.app.workspace.containerEl.ownerDocument,sizes=>this.run(()=>this.store.applyPixelSizes(sizes)),this.jobs);
  this.overviewCache.sync(this.getSnapshot().images);
  this.sizes.sync(this.getSnapshot().images);
  /* On an app start Obsidian loads plugins before it has listed the vault, so the load above
   * found no files and every repair after it had nothing to do. The graph is read when the list
   * is whole. A plugin switched on or updated later finds the list ready. */
  if(this.app.workspace.layoutReady){await this.syncAnnotations();await this.reconcile('started');this.ready();if(!this.alive){this.stopCaches();return;}}
  else this.app.workspace.onLayoutReady(()=>this.run(async()=>{try{if(this.alive)await this.readAgain('started');}finally{this.ready();}}));
  this.registerView(VIEW_TYPE,leaf=>new ImageGraphView(leaf,this));
  /* A neighbourhood inside a note. The block is the owner's text: it is read, never written
   * back. One still render per block, because six blocks must not be six render loops. */
  this.registerMarkdownCodeBlockProcessor('image-graph',(source,element,context)=>{
   const child=new MarkdownRenderChild(element);
   const host:EmbedHost={
    getSnapshot:()=>this.getSnapshot(),
    subscribe:(callback:()=>void)=>this.subscribe(callback),
    thumbnail:(image:ImageRecord,ready:()=>void,pixels?:number)=>this.thumbnail(image,ready,pixels),
    overviewThumbnail:(image:ImageRecord,ready:()=>void)=>this.overviewThumbnail(image,ready),
    reveal:(path:string)=>this.revealPath(path),
    exploreRelation:async(relation:string)=>{(await this.openGraph()).exploreRelation(relation);},
    findIndex:this.findIndex,
    openSaved:async(source:string)=>this.run(()=>this.openSaved(source,context.sourcePath)),
   };
   const embed=renderEmbed(element,source,host,element.ownerDocument);
   child.register(()=>embed.dispose());
   context.addChild(child);
  });
  this.addRibbonIcon('images','Open image graph',()=>this.run(()=>this.openGraph()));
  this.addCommand({id:'open',name:'Open workspace',callback:()=>this.run(()=>this.openGraph())});
  this.addCommand({id:'explore-active-image',name:'Explore the active image',checkCallback:(checking)=>{const file=this.app.workspace.getActiveFile();if(!file||!isImage(file.path))return false;if(!checking)this.run(async()=>{const view=await this.openGraph();const image=this.getSnapshot().images.find(i=>i.path===file.path);if(image)view.exploreImage(image.id);});return true;}});
  this.addCommand({id:'create-example-connections',name:'Create example connections between twelve images',callback:()=>this.run(()=>this.seedDemo())});
  this.addCommand({id:'find-image',name:'Find images by word, property, tag or relation',callback:()=>this.run(async()=>(await this.openGraph()).findImage())});
  // What a person wrote is in its note before Obsidian goes, or at least on this device.
  this.registerEvent(this.app.workspace.on('quit',tasks=>{this.leaving=true;/* A database that hangs must not hold Obsidian. */tasks.add(()=>Promise.race([this.drafts.flush(),new Promise<void>(done=>{this.window.setTimeout(done,3000);})]));tasks.add(()=>this.store.fileNamesakes().catch(()=>undefined).then(()=>this.store.flush()));}));
  this.addCommand({id:'describe-images',name:'Write a property on the images',callback:()=>this.run(async()=>(await this.openGraph()).describe())});
  this.addCommand({id:'suggest-connections',name:'Look at the connections that your notes suggest',callback:()=>this.run(async()=>(await this.openGraph()).suggestConnections())});
  this.addCommand({id:'find-twins',name:'Find images you have more than once',callback:()=>this.run(async()=>(await this.openGraph()).findTwins(null))});
  this.addCommand({id:'find-twins-of-active-image',name:'Find the twins of the active image',checkCallback:(checking)=>{const file=this.app.workspace.getActiveFile();if(!file||!isImage(file.path))return false;if(!checking)this.run(()=>this.twinsAt(file.path));return true;}});
  this.addCommand({id:'show-ways',name:'Show how two images connect',callback:()=>this.run(async()=>{const file=this.app.workspace.getActiveViewOfType(ImageGraphView)?null:this.app.workspace.getActiveFile(),view=await this.openGraph(),image=file&&isImage(file.path)?this.getSnapshot().images.find(i=>i.path===file.path):undefined;view.showWays(image?[image.id]:undefined);})});
  this.addCommand({id:'read-canvas',name:'Turn a canvas into connections',callback:()=>this.run(()=>this.pickBoard(this.app.workspace.getActiveFile()))});
  this.addCommand({id:'explore-relation',name:'Explore every connection of one relation',callback:()=>this.run(async()=>(await this.openGraph()).exploreRelationPicker())});
  this.addCommand({id:'open-exploration',name:'Open a saved exploration',callback:()=>this.run(async()=>(await this.openGraph()).pickExploration())});
  this.addCommand({id:'save-exploration',name:'Save this exploration',checkCallback:(checking)=>{const view=this.app.workspace.getActiveViewOfType(ImageGraphView);if(!view?.exploring)return false;if(!checking)view.saveExploration();return true;}});
  this.addCommand({id:'stop-background-work',name:'Stop background work',checkCallback:(checking)=>{if(!this.jobs?.busy||this.jobs.stopped)return false;if(!checking)this.run(async()=>{this.stopJobs();say('Background work stopped. It resumes when you ask, or next time the plugin loads.');});return true;}});
  this.addCommand({id:'resume-background-work',name:'Resume background work',checkCallback:(checking)=>{if(!this.jobs?.stopped)return false;if(!checking)this.run(async()=>this.resumeJobs());return true;}});
  this.addCommand({id:'unpin-images',name:'Return every moved image to the grid',callback:()=>this.run(async()=>{const n=await this.unpinImages();say(n?`${n.toLocaleString()} image${n===1?'':'s'} returned to the grid.`:'Every image is already in the grid.');})});
  this.addCommand({id:'undo-graph-change',name:'Undo the last graph change',callback:()=>this.run(()=>this.undo())});
  this.addCommand({id:'redo-graph-change',name:'Redo the last graph change',callback:()=>this.run(()=>this.redo())});
  this.addCommand({id:'remove-dangling-region-connections',name:'Remove connections to deleted Image Annotation regions',callback:()=>this.run(async()=>{const n=await this.store.removeDanglingRegionEdges();say(n?`${n.toLocaleString()} connection${n===1?'':'s'} removed.`:'Every connection still has its region.');})});
  this.addCommand({id:'show-damaged-files',name:'Show damaged data files',checkCallback:(checking)=>{if(!this.damagedFiles().length)return false;if(!checking)this.showDamage();return true;}});
  this.addCommand({id:'find-active-image',name:'Find the active image in the graph',checkCallback:(checking)=>{const file=this.app.workspace.getActiveFile();if(!file||!isImage(file.path))return false;if(!checking)this.run(()=>this.revealPath(file.path));return true;}});
  /* The file explorer is where a person already knows which picture they mean. Reaching it
   * in a workspace of twenty thousand had no answer but panning. */
  this.registerEvent(this.app.workspace.on('file-menu',(menu,file)=>{
   if(isBoard(file)){menu.addItem(item=>item.setTitle('Turn into connections in the image graph').setIcon('git-fork').onClick(()=>this.run(()=>this.pickBoard(file))));return;}
   if(file instanceof TFile&&this.explorations.isNote(file)){menu.addItem(item=>item.setTitle('Open in image graph').setIcon('bookmark').onClick(()=>this.run(async()=>(await this.openGraph()).openNote(file.path))));return;}
   if(!(file instanceof TFile)||!isImage(file.path))return;
   menu.addItem(item=>item.setTitle('Find in image graph').setIcon('search').onClick(()=>this.run(()=>this.revealPath(file.path))));
   menu.addItem(item=>item.setTitle('Find the twins of this image').setIcon('copy').onClick(()=>this.run(()=>this.twinsAt(file.path))));
   menu.addItem(item=>item.setTitle('Show how it connects with another image').setIcon('route').onClick(()=>this.run(async()=>{const view=await this.openGraph(),image=this.getSnapshot().images.find(i=>i.path===file.path);if(image)view.showWays([image.id]);})));
   menu.addItem(item=>item.setTitle('Explore image connections').setIcon('compass').onClick(()=>this.run(async()=>{const view=await this.openGraph();const image=this.getSnapshot().images.find(i=>i.path===file.path);if(image)view.exploreImage(image.id);})));
  }));
  // A value in a note is known here when Obsidian has read the note, which is after the note was written.
  this.registerEvent(this.app.metadataCache.on('changed',(file,_text,cache)=>{const id:unknown=cache.frontmatter?.image_graph_id;this.noteImages.changed();if(id!==undefined||this.isNote(file.path))this.findIndex.changed();/* The note of an image under another name: a program outside Obsidian can have renamed it. */if(typeof id==='string'&&this.store.notePlace(id)!==file.path)this.notesSoon();}));
  this.registerEvent(this.app.metadataCache.on('resolved',()=>{this.findIndex.settled();this.noteImages.settled();}));
  this.registerEvent(this.app.vault.on('create',file=>this.scheduleRefresh(file)));
  this.registerEvent(this.app.vault.on('delete',file=>this.scheduleRefresh(file)));
  this.registerEvent(this.app.vault.on('modify',file=>{if(isImage(file.path)){this.thumbnails.invalidate(file.path);this.overviewCache.invalidate(file.path);}this.scheduleRefresh(file);}));
  this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>this.run(async()=>{this.explorations.follow(oldPath,file.path);this.leftOnes.follow(oldPath,file.path);this.noteImages.changed();this.thumbnails.invalidate(oldPath);/* Told at once, before anything is waited for: until then the graph would go by the names in the notes. */const moved=this.store.renamePath(oldPath,file.path);if(file instanceof TFolder)this.run(()=>this.refusals.follow(oldPath,file.path));await moved;if([oldPath,file.path].some(path=>path===DATA_ROOT||path.startsWith(`${DATA_ROOT}/`))){this.reloadData=true;this.refreshSoon();}if(isImage(oldPath)||isImage(file.path)||file instanceof TFolder)await this.store.refreshCatalog();this.changed();})));
  const asleep=new SleepingTabs(),look=()=>{for(const kept of asleep.closed(this.app.workspace.getLeavesOfType(VIEW_TYPE))){this.leftOnes.add(kept);this.tellLeft('The exploration in the tab you closed is not saved.','Go back to it',()=>this.goBack(kept));}};
  this.registerEvent(this.app.workspace.on('layout-change',look));this.app.workspace.onLayoutReady(look);
  // A start is the first moment to say that the last one ended in the middle of a write.
  this.run(async()=>{await this.started;await this.refusals.load();await this.offerCutNotes();await this.drafts.flush();if(this.alive&&this.drafts.count&&!this.drafts.watched)this.tellDrafts();if(this.alive)await this.store.fileKeptById(this.refusals.own());});
  this.register(()=>{this.alive=false;unsay();this.question?.close();for(const timer of [this.refreshTimer,this.notesTimer,this.jobTimer,this.tellTimer])this.window.clearTimeout(timer);this.jobListeners.clear();this.stopCaches();this.listeners.clear();});
 }
 /** The words themselves stay in the list, so a message that goes away takes nothing with it. */
 tellDrafts():void{const n=this.drafts.count;if(n&&this.alive)say(`${n===1?'1 text is':`${n.toLocaleString()} texts are`} not written yet. ${this.drafts.trouble?`This device cannot keep ${n===1?'it':'them'} now: open Describe before you close Obsidian.`:`Describe keeps ${n===1?'it':'them'} on this device, under “Not written yet”.`}`,{stays:'draft',ms:15000,label:'Show',action:async()=>(await this.openGraph()).describe()});}
 private stopCaches(){this.thumbnails.dispose();this.overviewCache.dispose();this.sizes?.dispose();this.jobs?.dispose();}
 onunload(){this.alive=false;void this.store?.fileNamesakes().catch(()=>undefined).then(()=>this.store.closeHistory()).catch(error=>console.error('Image Graph save:',error));}
 private scheduleRefresh(file:TAbstractFile){
  // Until then these are the vault being listed, one event for each file it already had.
  if(!this.app.workspace.layoutReady)return;
  if(file.path.startsWith(`${THUMBNAILS_ROOT}/`))return;
  if(file.path.startsWith(`${DATA_ROOT}/`))this.reloadData=true;
  else if(file.path===ANNOTATION_INDEX)this.reloadAnnotations=true;
  else if(file.path.startsWith(`${REFUSALS_ROOT}/`)){this.run(()=>this.refusals.load());return;}
  else if(isImage(file.path)&&!file.path.startsWith(`${EXPORTS_ROOT}/`))this.refreshImages=true;
  else if(this.isNote(file.path)){this.notesSoon();return;}
  else return;
  this.refreshSoon();
 }
 /** A person can keep the note of an image anywhere, and one that is broken or deleted does not say whose it is. */
 private isNote(path:string):boolean{
  if(path.startsWith(`${NOTES_ROOT}/`)||path.startsWith(`${OLD_NOTES_ROOT}/`))return true;
  const {images}=this.getSnapshot();if(this.notePaths.of!==images)this.notePaths={of:images,paths:new Set(images.flatMap(image=>image.metadataPath??[]))};
  return this.notePaths.paths.has(path);
 }
 /** A note that was away can come back after the graph took another one for its image. Said once for each pair. */
 private tellSecondNotes(){
  if(!this.alive)return;const news=this.store.secondNotes().filter(({uses,other})=>!this.toldSecond.has(`${uses}\n${other}`));if(!news.length)return;
  for(const {uses,other} of news)this.toldSecond.add(`${uses}\n${other}`);
  const [{name,uses,other}]=news,place=(path:string)=>`“${path.replace(/\.md$/,'')}”`;
  say(`Image Graph: “${name}” has two notes. The graph uses ${place(uses)}, and not ${place(other)}. Put what you need into the first one, and delete the other.${news.length>1?` ${(news.length-1).toLocaleString()} more ${news.length===2?'image has':'images have'} two notes: ${listNames(news.slice(1).map(item=>item.name))}.`:''}`,{ms:60000});
 }
 private readonly toldSecond=new Set<string>();
 private notePaths:{of:unknown;paths:ReadonlySet<string>}={of:null,paths:new Set()};
 /** One property for a thousand images is a thousand of these. Each telling draws the whole graph again, so they share one. */
 private notesSoon(){if(this.notesTimer===undefined)this.notesTimer=this.window.setTimeout(()=>{this.notesTimer=undefined;this.run(async()=>{await this.store.followMovedNotes();this.tellSecondNotes();this.changed();});},NOTES_MS);}
 private refreshSoon(){
  // A sync that writes file after file must not put the reading off for as long as it runs.
  const now=this.window.performance.now();this.waitingSince??=now;
  this.window.clearTimeout(this.refreshTimer);this.refreshTimer=this.window.setTimeout(()=>this.run(async()=>{this.waitingSince=undefined;await this.store.flush();const reload=this.reloadData,refresh=this.refreshImages,annotations=this.reloadAnnotations;this.reloadData=false;this.refreshImages=false;this.reloadAnnotations=false;if(reload){await this.store.load();await this.store.rereadHistory();}else if(refresh)await this.store.refreshCatalog();if(reload||refresh)this.sizes?.republish();
   // A new picture can be the one a foreign region was waiting for, so the catalog refresh re-reads the index too.
   if(reload||refresh||annotations)await this.syncAnnotations();if(reload)await this.reconcile('reloaded');if(this.alive)this.changed();}),Math.max(0,Math.min(350,this.waitingSince+1000-now)));
 }
 /**
  * After a load: say what is damaged, and bring notes and derived records in line with the graph.
  *
  * The second half adds and moves on the strength of what the records say, so it waits while any
  * of them is unread, and runs when the last damaged file can be read again. It takes nothing
  * away: a file that is absent can still be on its way. None of it is needed to open the graph,
  * so a failure is reported and never stops the plugin loading.
  */
 private async reconcile(when:'started'|'reloaded'){
  const {files,signature}=this.store.damageState(),before=this.knownDamage;this.knownDamage=signature;
  try{
   await this.store.finishRenames();if(when==='started')await this.store.fileNamesakes();
   if(!files.length&&(when!=='reloaded'||before)){
    const renamed=await this.store.migrateCompanions();
    if(renamed)say(`Image Graph: ${renamed.toLocaleString()} companion note${renamed===1?'':'s'} renamed after ${renamed===1?'its image':'their images'}, under ${NOTES_ROOT}.`,{ms:8000});
    await this.store.syncCompanionLinks();
   }
  }catch(error){say(`Image Graph: ${errorMessage(error)}`,{ms:8000});}
  this.tellSecondNotes();
  this.window.clearTimeout(this.tellTimer);
  if(!files.length){if(this.damageText)unsay(this.damageText);if(this.toldDamage)say('Every data file of the graph can be read again.',{ms:8000});this.toldDamage='';return;}
  // A repair or a restore leaves less damage than before. Only damage not yet announced is news.
  const news=signature.split('|').filter(file=>!this.toldDamage.split('|').includes(file));
  if(!news.length)return;
  // A sync tool deletes a file and then writes it. That is not worth a message.
  if(news.every(file=>file.includes(':gone:')))this.tellTimer=this.window.setTimeout(()=>this.tellDamage(),5000);
  else this.tellDamage();
 }
 private tellDamage(){
  const {files,signature}=this.store.damageState();if(!files.length||!this.alive)return;
  this.toldDamage=signature;
  unsay(this.damageText);
  this.damageText=files.length===1?`Image Graph: ${files[0]} cannot be read. Your pictures and notes are safe, and the rest of the graph is open.`:`Image Graph: ${files.length} data files cannot be read. Your pictures and notes are safe, and the rest of the graph is open.`;
  say(this.damageText,{ms:20000,stays:'damage',label:'Show what is missing',action:()=>this.showDamage()});
 }
 whenRead(){return this.started;}
 /** The plugin that is being switched off keeps its tabs, so nothing was left. */
 tellLeft(text:string,label:string,action:()=>unknown){if(this.alive)say(text,{label,action});}
 async goBack(kept:Kept){(await this.openGraph()).goBack(kept);}
 private async offerCutNotes(){
  for(const note of await this.explorations.cutNotes())if(this.alive)say(`The note of “${baseName(note.path)}” may be cut short. A save ${describeWhen(note.at,Date.now())} did not end. The note has ${letters(note.has)} now, and ${letters(note.had)} before that save. If you changed the note yourself after it, leave it as it is.`,{ms:60000,stays:note.path,label:'Put the note back',action:async()=>say(await this.explorations.mend(note))});
 }
 /** The exploration in a block of a note. In its own note it is that saved exploration; anywhere else it is a copy with no name. */
 private async openSaved(source:string,path:string){
  const file=this.app.vault.getAbstractFileByPath(path),held=file instanceof TFile?findBlock(await this.app.vault.read(file)):null,view=await this.openGraph();
  if(file instanceof TFile&&this.explorations.isNote(file)&&held&&held.source.trim()===source.trim())await view.openNote(path);
  else await view.openBlock(source);
 }
 damagedFiles(){return this.store.damageState().files;}
 damageSignature(){return this.store.damageState().signature;}
 damageReport(){return this.store.damageReport();}
 showDamage(){unsay(this.damageText);new DamageModal(this.app,this).open();}
 freshId(kind:'regions'|'edges'){return this.store.freshId(kind);}
 rereadData(){return this.readAgain('reloaded');}
 private async readAgain(when:'started'|'reloaded'){await this.store.flush();await this.store.load();this.sizes?.republish();await this.syncAnnotations();await this.reconcile(when);this.changed();}
 async repairFiles(paths:readonly string[]){const result=await this.store.repairFiles(paths);await this.rereadData();const list=await this.store.dropLostLinks();return {...result,...(list?{list}:{})};}
 /**
  * Read Image Annotation's index into foreign regions. The file is read, never the plugin:
  * the regions stay while that plugin is disabled, and go only when their file does. A file
  * that cannot be read keeps the last good reading and says so once, not once per reload.
  */
 private async syncAnnotations(){
  const file=this.app.vault.getAbstractFileByPath(ANNOTATION_INDEX);
  if(!(file instanceof TFile)){this.regionNotes=new Map();this.store.setForeignRegions([]);await this.store.syncAnnotationLinks(new Map());return;}
  try{
   const text=await this.app.vault.cachedRead(file),byPath=idsByPath(this.getSnapshot().images);
   const read=readAnnotationIndex(text,byPath);
   if(read.skipped.invalid)console.warn(`Image Graph: ${read.skipped.invalid} Image Annotation region${read.skipped.invalid===1?'':'s'} could not be read.`);
   this.regionNotes=read.notes;this.store.setForeignRegions(read.regions,read.sources);this.annotationWarning='';
   await this.store.syncAnnotationLinks(annotationLinks(read.regions,read.notes));
  }catch(error){const message=errorMessage(error);if(message!==this.annotationWarning){this.annotationWarning=message;say(`Image Graph: ${message}`,{ms:8000});}}
 }
 private run(action:()=>Promise<unknown>){void action().catch(error=>say(`Image Graph: ${errorMessage(error)}`,{ms:8000}));}
 private changed(){if(this.alive){const images=this.getSnapshot().images;this.overviewCache?.sync(images);this.sizes?.sync(images);this.findIndex.changed();this.noteImages.changed();this.twins.changed();for(const listener of this.listeners)listener();}}
 getSnapshot(){return this.store.getSnapshot();}
 private noteFacts(image:ImageRecord):NoteFacts{
  const note=this.store.noteOf(image);if(note.state!=='read')return{state:note.state};
  return{state:'read',properties:note.front,tags:(this.app.metadataCache.getFileCache(note.file)?.tags??[]).map(({tag})=>tag)};
 }
 connectPairs(wishes:readonly PairWish[]){return this.store.connectPairs(wishes);}
 readBoard(path:string,heard:()=>void){return new BoardReading(this.app,path,()=>this.getSnapshot().images,heard);}
 async pickBoard(asked:TFile|null=null):Promise<void>{
  if(isBoard(asked)){(await this.openGraph()).readBoard(asked.path);return;}
  const boards=this.app.vault.getFiles().filter(isBoard).sort((a,b)=>b.stat.mtime-a.stat.mtime);
  if(!boards.length){say('This vault has no canvas. Make one, put images on it, and draw arrows between them.');return;}
  if(boards.length===1){await this.pickBoard(boards[0]);return;}
  new BoardPicker(this.app,boards,file=>this.run(()=>this.pickBoard(file))).open();
 }
 /** The images of the graph that each note of the person shows, as Obsidian has read the note. */
 private *shownInNotes():Generator<()=>NoteImages|null>{
  const {metadataCache}=this.app,ids=new Map(this.getSnapshot().images.flatMap(image=>image.missing?[]:[[image.path,image.id] as const]));void this.readTemplates();
  for(const file of this.app.vault.getMarkdownFiles())yield()=>{
   const cache=metadataCache.getFileCache(file);if(!cache?.embeds||cache.embeds.length<2||isOwnNote(file.path,cache.frontmatter)||isTemplate(file.path,this.templates))return null;
   return shownIn(file.path,file.stat.mtime,cache,link=>ids.get(metadataCache.getFirstLinkpathDest(getLinkpath(link),file.path)?.path??''));
  };
 }
 /** Where the forms for notes are. Obsidian and Templater keep that in files of their own, and none of them tells when it changes. */
 private templates:string[]=[];
 private async readTemplates(){
  const {adapter,configDir}=this.app.vault,places:string[]=[];
  for(const [file,key] of [['templates.json','folder'],['daily-notes.json','template'],['plugins/templater-obsidian/data.json','templates_folder']] as const){
   try{const path=`${configDir}/${file}`;if(!await adapter.exists(path))continue;const raw:unknown=JSON.parse(await adapter.read(path)),place=isRecord(raw)&&typeof raw[key]==='string'?raw[key].replace(/^\/+|\/+$/g,''):'';if(place)places.push(place);}catch{/* A setting that cannot be read leaves nothing out. */}
  }
  if(places.join('\n')!==this.templates.join('\n')){this.templates=places;this.noteImages.changed();}
 }
 /** A name for this device, for the one file of refusals that it writes. */
 private device():string{const held:unknown=this.app.loadLocalStorage(DEVICE_KEY);if(typeof held==='string'&&/^[\w-]+$/.test(held))return held;const made=newId('device');this.app.saveLocalStorage(DEVICE_KEY,made);return made;}
 planProperty(ids:Iterable<string>,key:string){return this.store.planProperty(ids,key);}
 addProperty(ids:readonly string[],key:string,value:PropertyValue,progress?:(done:number,total:number)=>void,stop:()=>boolean=()=>false){return this.store.addProperty(ids,key,value,progress,()=>!this.alive||stop());}
 noteFront(id:string):NoteFront{return this.store.noteFront(id);}
 /** What a person wrote on one image is finished also when the plugin is switched off at that moment. */
 changeProperty(label:string,changes:readonly PropertyChange[],progress?:(done:number,total:number)=>void,stop:()=>boolean=()=>false){return this.store.changeProperty(label,changes,progress,()=>changes.length>1&&(!this.alive||this.leaving)||stop());}
 subscribe(callback:()=>void){this.listeners.add(callback);return()=>{this.listeners.delete(callback);};}
 subscribeJobs(callback:()=>void){this.jobListeners.add(callback);return()=>{this.jobListeners.delete(callback);};}
 private notifyJobs(){if(this.jobTimer!==undefined||!this.alive)return;this.jobTimer=this.window.setTimeout(()=>{this.jobTimer=undefined;if(this.alive)for(const listener of this.jobListeners)listener();},120);}
 imageUrl(image:ImageRecord){const file=this.app.vault.getAbstractFileByPath(image.path);return file instanceof TFile?this.app.vault.getResourcePath(file):'';}
 thumbnail(image:ImageRecord,ready:()=>void,pixels=256){const get:(image:ImageRecord,ready:()=>void,pixels?:number)=>CanvasImageSource|null=this.thumbnails.get.bind(this.thumbnails);return get(image,ready,pixels);}
 overviewThumbnail(image:ImageRecord,ready:()=>void){return this.overviewCache.get(image,ready);}
 jobState(){return this.jobs?.current??null;}
 stopJobs(){this.jobs?.stop();}
 resumeJobs(){if(!this.jobs?.stopped)return;this.jobs.resume();this.overviewCache?.sync(this.getSnapshot().images);this.sizes?.sync(this.getSnapshot().images);}
 async updateImage(image:ImageRecord){await this.store.upsertImage(image);}
 async updateImages(images:readonly ImageRecord[]){await this.store.upsertImages(images);}
 async unpinImages(ids?:readonly string[]){return this.store.unpinImages(ids);}
 undo(id?:number){return this.travel('undo',id);}
 redo(id?:number){return this.travel('redo',id);}
 nextStep(direction:Direction){return this.store.nextStep(direction);}
 /** One press, one step, in the order of the presses. Each is shown what the one before it left. */
 private travel(direction:Direction,id?:number){
  const questions=this.questions,turn=this.travels.then(async()=>{if(this.alive&&questions===this.questions)await this.step(direction,id);});
  this.travels=turn.catch(()=>undefined);return turn;
 }
 private async step(direction:Direction,id?:number){
  await this.started;
  // The index of the other plugin can also have changed a moment ago, and a connection can end at a region of it.
  if(this.reloadAnnotations)await this.syncAnnotations();
  let pressed;
  // A press with no answer looks like one that was not felt.
  const waits=`${direction==='undo'?'Undo':'Redo'} waits until the write before it has ended.`,timer=this.window.setTimeout(()=>say(waits,{stays:'turn',ms:120000}),WAITS_MS),began=()=>{this.window.clearTimeout(timer);unsay(waits);};
  try{
   pressed=await this.store.press(direction,{id,began});
   if(pressed&&!pressed.taken){
    const {step}=pressed;
    this.questions++;
    const yes=await new Promise<boolean>(answer=>{this.question=new UndoModal(this.app,step,direction,answer);this.question.open();});
    this.questions++;this.question=null;
    if(!yes||!this.alive)return;
    pressed=await this.store.press(direction,{id:step.id,agreed:true});
   }
  }finally{began();this.sizes?.republish();}// It reads the store again, and that forgets the widths.
  if(!pressed){say(`Nothing to ${direction}.`);return;}
  const {step,left}=pressed,one=left.length===1;
  say(`${direction==='undo'?'Undid':'Redid'}: ${step.label} (${step.what})${step.when==='just now'?'':direction==='undo'?`, made ${step.when}`:`, undone ${step.when}`}.${left.length?` ${left.length.toLocaleString()} ${one?'note was':'notes were'} left alone, because ${one?'it':'they'} changed since then or ${one?'is':'are'} not there any more: ${listNames(left)}.`:''}`,left.length?{ms:15000}:{});
 }
 async saveRegion(region:RegionRecord){await this.store.upsertRegion(region);}
 async deleteRegion(id:string){await this.store.removeRegion(id);}
 async saveEdge(edge:EdgeRecord){await this.store.upsertEdge(edge);}
 async deleteEdge(id:string){await this.store.removeEdge(id);}
 async readMetadata(id:string){return this.store.readMetadata(id);}
 async saveMetadata(id:string,properties:Properties,shown?:Properties){await this.store.writeMetadata(id,properties,shown);}
 async openCompanion(id:string){const file=await this.store.ensureCompanion(id);await this.app.workspace.getLeaf('tab').openFile(file);}
 async openImage(id:string){const image=this.getSnapshot().images.find(i=>i.id===id);const file=image&&this.app.vault.getAbstractFileByPath(image.path);if(!(file instanceof TFile))throw new Error('The image file is missing.');await this.app.workspace.getLeaf('tab').openFile(file);}
 regionNote(id:string){return this.regionNotes.get(id);}
 async openRegionNote(id:string){const note=this.regionNotes.get(id);if(!note)throw new Error('This region has no note.');await openNote(this.app,note);}
 annotationAvailable(){return annotationPlugin(this.app)!==null;}
 async openInAnnotation(regionId:string){const id=annotationId(regionId),plugin=annotationPlugin(this.app);if(!id)throw new Error('This region was drawn here, not in Image Annotation.');if(!plugin)throw new Error('Image Annotation is not loaded.');plugin.openRegion(id);}
 async annotateInAnnotation(imageId:string){const image=this.getSnapshot().images.find(i=>i.id===imageId),plugin=annotationPlugin(this.app);if(!image)throw new Error('The image is missing.');if(!plugin)throw new Error('Image Annotation is not loaded.');await plugin.openImage({value:image.path,label:image.path.split('/').pop()??image.path});}
 async exportCanvas(frame:ViewFrame){const file=await this.exporter.canvas(this.getSnapshot(),frame);say(`Canvas saved: ${file.path}${this.exportGap()}`);return file;}
 async exportVisual(frame:ViewFrame,source?:HTMLCanvasElement){const file=await this.exporter.visual(this.getSnapshot(),frame,source);say(`Visual snapshot saved: ${file.path}${this.exportGap()}`);return file;}
 private exportGap(){const n=this.damagedFiles().length;return n?`. It leaves out what ${n===1?'a damaged data file holds':`${n} damaged data files hold`}.`:'';}
 /** Open the workspace and put one image in the middle of it. */
 /**
  * Append a block to a note the owner picks. Choosing a file and writing it is vault work, so
  * it lives here; the view only knows what the block should say.
  */
 async insertNoteBlock(block:string):Promise<string>{
  const notes=this.app.vault.getMarkdownFiles();
  if(!notes.length)throw new Error('This vault has no notes to insert into.');
  const file=await new Promise<TFile|null>(resolve=>{
   const picker=new NotePicker(this.app,notes,resolve);
   picker.open();
  });
  if(!file)return '';
  // The person's text stays, to its last space. A byte that is not text would not survive a write.
  if(!(await readMarked(this.app,file)).exact)throw new Error(`Some letters in “${file.basename}” cannot be read, so nothing was written to it. Copy the block instead.`);
  await this.app.vault.process(file,current=>{const end=current.includes('\r\n')?'\r\n':'\n';return `${current}${!current.trim()||/\n\r?\n$/.test(current)?'':current.endsWith('\n')?end:end+end}${block.split('\n').join(end)}${end}`;});
  await this.app.workspace.getLeaf('tab').openFile(file);
  return file.path;
 }
 showInExplorer(imageId:string):void{const image=this.getSnapshot().images.find(i=>i.id===imageId),file=image&&this.app.vault.getAbstractFileByPath(image.path);if(file instanceof TFile)mirrorInExplorer(this.app,file);}
 private async twinsAt(path:string):Promise<void>{
  const view=await this.openGraph(),image=this.getSnapshot().images.find(i=>i.path===path);
  if(!image){say('That image is not in the graph yet. It is added when the catalog next refreshes.');return;}
  view.findTwins(image.id);
 }
 imageFacts(image:ImageRecord):ImageFacts|null{
  const file=this.app.vault.getAbstractFileByPath(image.path);if(!(file instanceof TFile))return null;
  const {metadataCache}=this.app,notes=Object.entries(metadataCache.resolvedLinks).filter(([note,links])=>links[image.path]&&!isOwnNote(note,metadataCache.getCache(note)?.frontmatter)).length;
  return{pixels:this.sizes.of(image.path),bytes:file.stat.size,changed:file.stat.mtime,notes};
 }
 pixelsOf(image:ImageRecord):number{const size=this.sizes.of(image.path);return size?size.width*size.height:0;}
 private async revealPath(path:string):Promise<void>{
  const view=await this.openGraph(),image=this.getSnapshot().images.find(i=>i.path===path);
  if(!image){say('That image is not in the graph yet. It is added when the catalog next refreshes.');return;}
  view.reveal(image.id);
 }
 async openGraph():Promise<ImageGraphView>{
  const existing=this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];const leaf=existing??this.app.workspace.getLeaf('tab');
  if(!existing)await leaf.setViewState({type:VIEW_TYPE,active:true});await this.app.workspace.revealLeaf(leaf);
  if(!(leaf.view instanceof ImageGraphView))throw new Error('The image graph could not open.');return leaf.view;
 }
 async seedDemo():Promise<void>{
  if(this.seeding)return this.seeding;
  this.seeding=this.createExampleConnections();try{await this.seeding;}finally{this.seeding=null;}
 }
 private async createExampleConnections(){
  if(this.damagedFiles().length)throw new Error('Repair the damaged data files before you create example connections.');
  const snapshot=this.getSnapshot(),images=snapshot.images.filter(i=>!i.missing).slice(0,12);
  if(images.length<2)throw new Error('Add at least two images to create example connections.');
  const regionIds=new Set(snapshot.regions.map(r=>r.id)),edgeIds=new Set(snapshot.edges.map(e=>e.id));
  for(const image of images)for(const side of [0,1]){const id=`demo-${image.id}-${side}`;if(regionIds.has(id))continue;await this.saveRegion({id,imageId:image.id,label:side?'Example detail B':'Example detail A',shape:{type:'rect',x:side?.56:.14,y:side?.52:.18,width:.28,height:.28},properties:{example:true}});}
  const links:Array<[number,number,string,EdgeRecord['direction']]>=[[0,1,'resembles','both'],[0,2,'shares palette','none'],[1,3,'echoes shape','forward'],[1,4,'contrasts with','none'],[2,5,'inspired by','reverse'],[3,6,'repeats motif','forward'],[4,7,'resembles','both'],[5,8,'echoes shape','none'],[3,4,'shares palette','none'],[6,9,'inspired by','forward'],[7,10,'contrasts with','none'],[8,11,'repeats motif','both']];
  for(const [index,[a,b,relation,direction]]of links.entries()){if(!images[a]||!images[b])continue;const id=`demo-edge-${images[a].id}-${images[b].id}`;if(edgeIds.has(id))continue;await this.saveEdge({id,source:{imageId:images[a].id,...(index%3?{regionId:`demo-${images[a].id}-1`}:{})},target:{imageId:images[b].id,regionId:`demo-${images[b].id}-0`},direction,properties:{relation,example:true,notes:'Illustrative connection for exploring the interface; not an inferred claim about the images.'}});}
  await this.store.flush();say('Example connections are ready. Their properties mark them as illustrative.');const view=await this.openGraph();view.exploreImage(images[0].id);
 }
 async extractRegion(id:string):Promise<void>{
  const snapshot=this.getSnapshot(),region=snapshot.regions.find(r=>r.id===id),image=region&&snapshot.images.find(i=>i.id===region.imageId);
  if(!region||!image)throw new Error('The region or source image is missing.');
  const doc=this.app.workspace.containerEl.ownerDocument,source=this.app.vault.getAbstractFileByPath(image.path);if(!(source instanceof TFile))throw new Error('The source image is missing.');
  // From its bytes: Obsidian serves a vault picture from another origin, and a canvas that has drawn one cannot be saved.
  const img=detached(doc,'img'),url=URL.createObjectURL(new Blob([await this.app.vault.readBinary(source)],source.extension.toLowerCase()==='svg'?{type:'image/svg+xml'}:{}));
  try{img.src=url;await img.decode();}finally{URL.revokeObjectURL(url);}
  const crop=regionCrop(region.shape,img.naturalWidth,img.naturalHeight);
  const canvas=detached(doc,'canvas');canvas.width=crop.width;canvas.height=crop.height;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Image drawing is unavailable.');
  if(region.shape.type==='polygon'){ctx.beginPath();region.shape.points.forEach((p,i)=>{const px=(p.x*img.naturalWidth-crop.sourceX)*crop.scale,py=(p.y*img.naturalHeight-crop.sourceY)*crop.scale;if(i)ctx.lineTo(px,py);else ctx.moveTo(px,py);});ctx.closePath();ctx.clip();}
  ctx.drawImage(img,crop.sourceX,crop.sourceY,crop.sourceWidth,crop.sourceHeight,0,0,crop.width,crop.height);
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('Image encoding failed.')),'image/png'));
  await ensureFolder(this.app,EXTRACTED_ROOT);
  const path=normalizePath(extractionPath(region.label,image.path,candidate=>!!this.app.vault.getAbstractFileByPath(candidate)||this.store.isBlocked('images',this.store.idAt(candidate))||this.store.isBlocked('edges',extractionEdgeId(this.store.idAt(candidate),region.id))));
  // Asked before the picture is written: a refusal after it would leave a picture with no record of its source.
  await this.store.assertSavable({images:[this.store.idAt(path)],edges:[extractionEdgeId(this.store.idAt(path),region.id)],notes:[image.id]});
  await this.app.vault.createBinary(path,await blob.arrayBuffer());await this.store.refreshCatalog();
  const extracted=this.getSnapshot().images.find(i=>i.path===path);if(!extracted)throw new Error('The extracted image was not added to the catalog.');
  const dimensions=exploreSize({width:crop.sourceWidth,height:crop.sourceHeight},240);
  const position=findExtractionPosition(this.getSnapshot().images, image, dimensions.width, dimensions.height,extracted.id);
  // Placed beside the picture it came from, so it keeps that place rather than the rows'.
  await this.updateImage({...extracted,...dimensions,...position,pinned:true});
  // An extracted crop remembers its region's note, when Image Annotation drew the region.
  const note=this.regionNotes.get(region.id);
  await this.saveMetadata(extracted.id,{source_image:`[[${image.path}]]`,source_region:region.id,...(note?{region_note:regionNoteLink(note,region.label)}:{})});
  await this.ensureExtractionEdge(extracted, image, region);
  await this.store.flush();
  const view=await this.openGraph();
  view.revealExtracted(extracted.id,image.id);
  say(`Created ${path}`);
 }

 private async ensureExtractionEdge(extracted:ImageRecord,parent:ImageRecord,region:RegionRecord){
  const id=extractionEdgeId(extracted.id,region.id),existing=this.getSnapshot().edges.find(edge=>edge.id===id);if(existing)return;
  await this.saveEdge({id,source:{imageId:extracted.id},target:{imageId:parent.id,regionId:region.id},direction:'forward',properties:{relation:'derived from'}});
 }
}

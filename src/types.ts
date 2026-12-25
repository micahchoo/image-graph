import type {TFile} from 'obsidian';
import type {JobState} from './jobs';
import type {DamageReport, RepairResult} from './damage';
import type {StepView} from './history';
import type {ExplorationNotes} from './explorations';
import type {Drafts} from './drafts';
import type {Kept, LeftExplorations} from './exploration-session';
import type {FindIndex, SlicedReading} from './find-index';
import type {Refusals} from './refusals';
import type {NotePlaces} from './suggestions';
import type {Twins} from './twins';
import type {Statement} from './board';
import type {BoardReading} from './board-source';
import type {PixelSize} from './dimensions';

/** Everything a companion note's frontmatter can hold. `properties.ts` is the only parser. */
export type PropertyValue = string | number | boolean | null | PropertyValue[] | {[key: string]: PropertyValue};
export type Properties = Record<string, PropertyValue>;
export interface Point {x:number;y:number}
export interface Rect {x:number;y:number;width:number;height:number}
export type RegionShape = ({type:'rect'} & Rect) | {type:'polygon';points:Point[]};
/** `pinned` is set where the owner placed the image. The whole-vault grid is otherwise
 * derived — one height, each width the picture's own — and repacks when a width changes. */
export interface ImageRecord extends Rect {id:string;path:string;metadataPath?:string;missing?:boolean;pinned?:boolean}
/** `origin` names the plugin that owns a region this one only shows. Never written to a shard. */
export interface RegionRecord {id:string;imageId:string;label:string;shape:RegionShape;properties:Properties;origin?:string}
export interface Endpoint {imageId:string;regionId?:string}
/** One note, or one paragraph of it, that Image Annotation attached a foreign region to. */
export type Direction = 'none'|'forward'|'reverse'|'both';
export interface EdgeRecord {id:string;source:Endpoint;target:Endpoint;direction:Direction;properties:Properties}
export interface GraphSnapshot {images:ImageRecord[];regions:RegionRecord[];edges:EdgeRecord[]}
export interface Camera {x:number;y:number;scale:number}
export interface ViewFrame {imageIds:string[];edgeIds?:string[];positions:Record<string,Rect>;camera:Camera;width:number;height:number}
/**
 * What the workspace may ask of the plugin, in roles rather than one list of thirty-three.
 *
 * `GraphHost` was a single interface that grew a member for every capability, and it had come
 * to mirror the plugin's public surface rather than the workspace's need: `imageUrl`,
 * `resumeJobs` and `updateImage` were on it although nothing across the seam ever called them.
 * A feature cost a member here, a method in `main.ts` and a call in the view before any of it
 * did anything.
 *
 * Split by what a collaborator is FOR, so a part of the workspace can take the one role it
 * needs and be handed a stub in a test. The roles are disjoint, and `GraphHost` is still their
 * union, so the plugin implements one thing and nothing downstream had to move.
 */

/** Reading the graph, and hearing when it changes. */
export interface GraphData {
 getSnapshot():GraphSnapshot;
 subscribe(callback:()=>void):()=>void;
}

/** Changing it. Every one of these is a vault write. Undo covers images, regions and connections, not `saveMetadata`: a note has its own. */
export interface GraphEdits {
 updateImages(images:readonly ImageRecord[]):Promise<void>;
 unpinImages(ids?:readonly string[]):Promise<number>;
 /** An id that can be saved: never one whose data file is damaged. */
 freshId(kind:'regions'|'edges'):string;
 saveRegion(region:RegionRecord):Promise<void>;
 deleteRegion(id:string):Promise<void>;
 saveEdge(edge:EdgeRecord):Promise<void>;
 deleteEdge(id:string):Promise<void>;
 readMetadata(imageId:string):Promise<Properties>;
 /** `shown`: what the person began with. What changed in the note since then stays. */
 saveMetadata(imageId:string,properties:Properties,shown?:Properties):Promise<void>;
 /** With an id, that step or none: a menu can have been open while the graph changed. */
 undo(id?:number):Promise<void>;
 redo(id?:number):Promise<void>;
 /** The step the next undo or redo takes, so that a person sees it before they press. */
 nextStep(direction:'undo'|'redo'):StepView|null;
}

/** What adding one property would do. `add` are the images that would get it, `noNote` how many of those get a note for it. */
export interface PropertyPlan {add: string[]; has: number; noNote: number;
 /** Notes that cannot be read now, or that are not there although the graph knows them. */
 cannot: number}
export interface PropertyAdded {added: number; had: number; /** Images whose notes could not take it, by name. */ cannot: string[]; /** Images it did not come to, because it was told to stop. */ stopped?: number}
/** `none` is an image without a note, `lost` one whose file is not in the vault. */
export type NoteFront = {state:'read'; front:Readonly<Record<string,unknown>>} | {state:'none'|'unread'|'broken'|'gone'|'lost'; /** Why nothing is written, when there is more to say. */ why?:string};
/** One property of one image: what the person saw there, and what it is to be. Absent is a note without it. `key` is the name as that note writes it. */
export interface PropertyChange {id:string; key:string; before?:PropertyValue; after?:PropertyValue}
/** What came of changes, by the ids of the images. */
export interface PropertyChanged {done:string[];
 /** The note said something else than the person saw, so it stays. */ moved:string[];
 /** The note, or the lines of the property, cannot be changed for certain. */ cannot:string[];
 /** Images it did not come to, because it was told to stop. */ stopped?:number}
/** A line that a person accepted, from the first image to the other. Without a direction it has no arrow. */
export interface PairWish {pair:readonly [string,string]; properties:Properties; direction?:Direction;
 /** What an arrow on a Canvas says. It can stand beside other lines of the two images. Without it, any line between them is enough. */ says?:Statement}
/** `had` is a pair with a line by then, `gone` one with an image that is not in the vault. */
export interface PairsMade {made:number; had:number; gone:number}
/** What the notes of a person suggest, and what the person says to it. Nothing is written before that. */
export interface NoteSuggestions {
 readonly noteImages: SlicedReading<NotePlaces>;
 readonly refusals: Refusals;
 connectPairs(wishes:readonly PairWish[]):Promise<PairsMade>;
}
/** What a person needs to choose between two copies. */
export interface ImageFacts {pixels:PixelSize|null; bytes:number; changed:number; /** Notes that show or link it, without those of the plugin. */ notes:number}
/** Images that are one picture. */
export interface Twinning {
 readonly twins: Twins;
 imageFacts(image:ImageRecord):ImageFacts|null;
 pixelsOf(image:ImageRecord):number;
}
/** One property of many images. `addProperty` never writes over one that is there, and `changeProperty` only over a value that was seen. */
export interface ManyProperties {
 /** What the note of an image says, as Obsidian has read it. */
 noteFront(imageId:string):NoteFront;
 changeProperty(label:string,changes:readonly PropertyChange[],progress?:(done:number,total:number)=>void,stop?:()=>boolean):Promise<PropertyChanged>;
 planProperty(imageIds:Iterable<string>,key:string):PropertyPlan;
 addProperty(imageIds:readonly string[],key:string,value:PropertyValue,progress?:(done:number,total:number)=>void,stop?:()=>boolean):Promise<PropertyAdded>;
}

/** Pixels to draw with. Neither loads: they answer with what is cached and call back later. */
export interface ImageAssets {
 thumbnail(image:ImageRecord,ready:()=>void,pixels?:number):CanvasImageSource|null;
 overviewThumbnail(image:ImageRecord,ready:()=>void):{source:CanvasImageSource;x:number;y:number;width:number;height:number}|null;
}

/** Long work, watched and stoppable. Progress only — never the graph: a redraw, not a reload. */
export interface BackgroundJobs {
 subscribeJobs(callback:()=>void):()=>void;
 jobState():JobState|null;
 stopJobs():void;
 /** Does nothing when nothing was stopped. */
 resumeJobs():void;
}

/** Data files that could not be read, and the ways back from that. */
export interface GraphRepair {
 /** Paths, cheap enough to ask every frame. */
 damagedFiles():readonly string[];
 /** Changes when the damage does. */
 damageSignature():string;
 damageReport():Promise<DamageReport>;
 /** Read every file again, for a restore the vault did not announce. */
 rereadData():Promise<void>;
 /** Write files again from what can be read, each after a verified copy of it. `list` names the connections that were lost. */
 repairFiles(paths:readonly string[]):Promise<RepairResult&{list?:string}>;
 showDamage():void;
}

/** Ways out of the canvas and into the vault. All of them open or create something, except
 * the last, which only points the file explorer. */
export interface VaultDoors {
 openCompanion(imageId:string):Promise<void>;
 /** Highlight the image in the file explorer as it highlights the open note. Never focuses it. */
 showInExplorer(imageId:string):void;
 openImage(imageId:string):Promise<void>;
 extractRegion(regionId:string):Promise<void>;
 /** Append a block to a note the owner picks. Returns the note, or '' if they cancelled. */
 insertNoteBlock(block:string):Promise<string>;
 exportCanvas(frame:ViewFrame):Promise<TFile>;
 exportVisual(frame:ViewFrame,source?:HTMLCanvasElement):Promise<TFile>;
 seedDemo():Promise<void>;
}

/** Explorations a person named, one note each. */
export interface SavedExplorations {
 readonly explorations: ExplorationNotes;
 /** The explorations a person left without a save, in any tab. */
 readonly leftOnes: LeftExplorations;
 /** Texts of Describe that are in no note yet, and the message that counts them. */
 readonly drafts: Drafts;
 tellDrafts(): void;
 /** Say what was left, with one button. Nothing is said while the plugin goes. */
 tellLeft(text:string,label:string,action:()=>unknown):void;
 /** Go back to one of them, in the graph tab that is open or in a new one. */
 goBack(kept:Kept):Promise<void>;
 /** Settles when the graph has been read from a vault that is listed. Before that every image looks gone. */
 whenRead():Promise<void>;
}

/** The facts of the graph for a search. Shared by every tab and block that asks, and held only while one does. */
export interface Finding {
 readonly findIndex: FindIndex;
}

/** Image Annotation, which may not be installed. Every door here is checked before it is shown. */
export interface AnnotationBridge {
 /** Where Image Annotation attached a foreign region. Empty for one of ours. */
 /** The note Image Annotation keeps for one of its regions, when the index names one. */
 regionNote(regionId:string):string|undefined;
 openRegionNote(regionId:string):Promise<void>;
 /** True while Image Annotation is loaded, so the view can offer its editor. */
 annotationAvailable():boolean;
 openInAnnotation(regionId:string):Promise<void>;
 annotateInAnnotation(imageId:string):Promise<void>;
}

/** A Canvas of the person, read and never written. */
export interface CanvasReading {
 readBoard(path:string,heard:()=>void):BoardReading;
 /** The Canvas that is open, or one that the person chooses. */
 pickBoard():Promise<void>;
}

export interface GraphHost extends GraphData,GraphEdits,GraphRepair,ImageAssets,BackgroundJobs,VaultDoors,AnnotationBridge,SavedExplorations,ManyProperties,Finding,NoteSuggestions,Twinning,CanvasReading {}

export function newId(prefix:string):string{return `${prefix}-${crypto.randomUUID()}`;}

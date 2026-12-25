import type {App} from 'obsidian';
import {detached} from './dom';
import {isFile, THUMBNAILS_ROOT, ensureFolder} from './folders';
import {readImageSize} from './dimensions';
import {greyOf} from './likeness';
import type {Jobs} from './jobs';
import type {OverviewAtlas} from './overview';
import type {TwinSource} from './twins';
import type {ImageRecord} from './types';

const FILE = `${THUMBNAILS_ROOT}/twins.json`, SIDE = 256, /** A long strip has at least so many pixels on its short side. */ SHORT = 86;
/** The longer side of a picture that is turned by its own data is not known before it is decoded, so it can be a third longer. A strip of a kilometre is not worth its pixels. */
const MOST = 1024;

/** The search for twins in this vault: the tiles of the overview, one decode for each picture that is worth it, and one file of answers. */
export function twinSource(app: App, win: Window, {images, atlas, jobs}: {images: () => readonly ImageRecord[]; atlas: OverviewAtlas; jobs: Jobs}): TwinSource {
 const fileAt = (path: string) => { const file = app.vault.getAbstractFileByPath(path); return file && isFile(file) ? file : null; };
 let canvas: HTMLCanvasElement | null = null;
 return {
  images, now: () => win.performance.now(), breathe: () => new Promise(done => { win.setTimeout(done, 0); }), wait: ms => new Promise(done => { win.setTimeout(done, ms); }),
  stamp: path => { const file = fileAt(path); return file ? `${file.stat.mtime}:${file.stat.size}` : null; },
  page: id => atlas.pageOf(id), tiles: (page, retry) => atlas.tiles(page, retry), job: (name, total) => jobs.start(name, total),
  grey: async path => {
   const file = fileAt(path); if (!file) throw new Error('Image missing');
   const bytes = await app.vault.readBinary(file), size = readImageSize(bytes), wide = !size || size.width >= size.height, side = size ? Math.min(MOST, Math.max(SIDE, Math.round(SHORT * Math.max(size.width, size.height) / Math.min(size.width, size.height)))) : SIDE;
   const bitmap = await win.createImageBitmap(new Blob([bytes]), {...(wide ? {resizeWidth: side} : {resizeHeight: side}), resizeQuality: 'high'});
   try {
    if (Math.max(bitmap.width, bitmap.height) > MOST) throw new Error('Image too narrow');
    canvas ??= detached(win.document, 'canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height; const context = canvas.getContext('2d', {willReadFrequently: true}); if (!context) throw new Error('Image drawing unavailable');
    context.drawImage(bitmap, 0, 0); return greyOf(context.getImageData(0, 0, bitmap.width, bitmap.height).data, bitmap.width, bitmap.height);
   } finally { bitmap.close(); }
  },
  load: async () => { const file = fileAt(FILE); return file ? app.vault.read(file) : null; },
  save: async text => { await ensureFolder(app, THUMBNAILS_ROOT); const file = fileAt(FILE); if (file) await app.vault.modify(file, text); else await app.vault.create(FILE, text); },
 };
}

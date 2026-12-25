import type {Camera, Rect} from './types';
import {groupTitle, type Group} from './groups';
import {overlaps} from './geometry';
import {shortenLabel, type Palette} from './presentation';

/** The size of a title on the screen: as large as its strip allows, and no larger than a heading. */
const MOST = 15, LEAST = 8;
/** The height of a number, in sizes of its letters, and the lowest strip on the screen that has room for one. */
const DIGIT = .72, LOWEST = 6;

/** The frame and the title of each group, and where each title is. The canvas, the picture in a note and a snapshot all draw them here. The context is in world units. */
export function drawGroups(ctx: CanvasRenderingContext2D, groups: readonly Group[], strip: number, nameOf: (id: string) => string, {scale: s}: Pick<Camera, 'scale'>, palette: Palette, view: Rect): Rect[] {
 const titles: Rect[] = []; if (!groups.length) return titles;
 const size = Math.min(MOST, Math.max(LEAST, strip * s * .8)), line = size / s, under = line > strip * .8 ? (strip - line * DIGIT) / 2 : Math.max(strip * .2, (strip - line) / 2);
 ctx.save();
 for (const group of groups) {
  const {box} = group; if (!overlaps(box, view)) continue;
  ctx.globalAlpha = .28; ctx.strokeStyle = palette.fg; ctx.lineWidth = 1 / s; ctx.strokeRect(box.x, box.y, box.width, box.height);
  if (strip * s < LOWEST) continue;
  ctx.globalAlpha = 1; ctx.fillStyle = palette.fg; ctx.font = `bold ${size / s}px ${palette.font}`;
  // The title of a group that begins outside the view follows it in, as long as its images are there.
  const pad = 8 / s, x = Math.max(box.x, view.x) + pad, width = box.x + box.width - x - pad, measure = (text: string) => ctx.measureText(text).width;
  const texts = groupTitle(group, nameOf), text = texts.find(one => measure(one) <= width) ?? shortenLabel(texts.at(-1)!, width, measure);
  if (!text) continue;
  ctx.fillText(text, x, box.y + strip - under); titles.push({x: x - pad / 2, y: box.y, width: Math.min(width, measure(text)) + pad, height: strip});
 }
 ctx.restore();
 return titles;
}

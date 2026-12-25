/**
 * Whether two pictures are one picture, from their pixels alone. Nothing here knows Obsidian.
 *
 * It goes in two steps, because the small tiles of the overview cannot decide. In 32 by 32 pixels two
 * pages of one book are the same grey stripes, and a page and its smaller copy differ more than that.
 * So the tiles only say which few pictures are worth a look (`Look`), and the thumbnails decide
 * (`compare`): the one picture is laid on the other, and every part of it has to fit.
 */

/** Light and dark of a picture, row by row. */
export interface Grey {width: number; height: number; data: Float32Array}
/** A quarter turn clockwise, as many times as the number says. */
export type Turn = 0 | 1 | 2 | 3;
/** Where the second picture lies on the first: its left and top edge and its width, as shares of the first one, how it is turned, and how crooked it is, in radians. */
export interface Lay {x: number; y: number; width: number; turn: Turn; tilt: number}

/** The side of a tile of the overview, and the side of the square of cells that is looked at first. */
export const TILE = 32;
const SIDE = 16, CELLS = SIDE * SIDE;
/** Under this spread of grey a picture is a plain surface. Every plain surface is like every other one, and that says nothing. */
export const PLAIN = 2.5;

export const greyOf = (rgba: ArrayLike<number>, width: number, height: number, from = 0, stride = width): Grey => {
 const data = new Float32Array(width * height);
 // What is transparent lies on white, as on a page.
 for (let y = 0, at = 0; y < height; y++) for (let x = 0, p = (from + y * stride) * 4; x < width; x++, p += 4) { const alpha = rgba[p + 3] / 255; data[at++] = (rgba[p] * .299 + rgba[p + 1] * .587 + rgba[p + 2] * .114) * alpha + 255 * (1 - alpha); }
 return {width, height, data};
};

/** How many numbers say where a picture is light and dark, the coarsest first. */
export const WAVES = 62;
/** Eight waves along a side, from one that is half a turn long. A turned picture has the same numbers in other places, some with another sign. */
const WAVE = Array.from({length: 8}, (_, k) => Array.from({length: SIDE}, (_, n) => Math.sqrt((k ? 2 : 1) / SIDE) * Math.cos(Math.PI * k * (2 * n + 1) / 2 / SIDE)));
const ORDER = Array.from({length: 63}, (_, n) => [(n + 1) % 8, (n + 1) >> 3] as const).sort((a, b) => a[0] + a[1] - b[0] - b[1]).slice(0, WAVES);
const TURNS = ([0, 1, 2, 3] as const).map(turn => ORDER.map(([u, v]) => { const swap = turn % 2 === 1, odd = turn === 1 ? u : turn === 2 ? u + v : turn === 3 ? v : 0; return {from: ORDER.findIndex(([p, q]) => swap ? p === v && q === u : p === u && q === v), sign: odd % 2 ? -1 : 1}; }));

/** What is kept of one picture for a search: where it is light and dark, as 62 numbers with a length of 1, its colour in 4 by 4, and the grey of its tile. */
export interface Look {form: Float32Array; spread: number; colour: Uint8Array; tile: Uint8Array}

export function lookOf(rgba: ArrayLike<number>, from = 0, stride = TILE): Look {
 const tile = greyOf(rgba, TILE, TILE, from, stride).data, cells = new Float32Array(CELLS), colour = new Uint8Array(48), sums = new Float32Array(48);
 for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
  cells[(y >> 1) * SIDE + (x >> 1)] += tile[y * TILE + x] / 4;
  const p = (from + y * stride + x) * 4, at = ((y >> 3) * 4 + (x >> 3)) * 3, alpha = rgba[p + 3] / 255; for (let c = 0; c < 3; c++) sums[at + c] += (rgba[p + c] * alpha + 255 * (1 - alpha)) / 64;
 }
 for (let n = 0; n < 48; n++) colour[n] = Math.round(sums[n]);
 const spread = levelled(cells, 0, CELLS), rows = new Float32Array(SIDE * 8), form = new Float32Array(WAVES);
 for (let y = 0; y < SIDE; y++) for (let u = 0; u < 8; u++) { let sum = 0; for (let x = 0; x < SIDE; x++) sum += cells[y * SIDE + x] * WAVE[u][x]; rows[y * 8 + u] = sum; }
 ORDER.forEach(([u, v], n) => { let sum = 0; for (let y = 0; y < SIDE; y++) sum += rows[y * 8 + u] * WAVE[v][y]; form[n] = sum; });
 return {form, spread, colour, tile: Uint8Array.from(tile, Math.round)};
}
/** The numbers of the same picture after quarter turns. */
export const turnedForm = (form: Float32Array, turn: Turn): Float32Array => turn ? Float32Array.from(TURNS[turn], ({from, sign}) => form[from] * sign) : form;
/** Whether there is enough in a picture to compare it. */
export const isPlain = (look: Look): boolean => look.spread < PLAIN;
/** Take the mean away and make the length 1. The answer is the spread there was. */
function levelled(data: Float32Array, from: number, size: number): number {
 let sum = 0, square = 0; for (let n = from; n < from + size; n++) sum += data[n];
 const mean = sum / size; for (let n = from; n < from + size; n++) { data[n] -= mean; square += data[n] * data[n]; }
 const length = Math.sqrt(square); if (length > 1e-6) for (let n = from; n < from + size; n++) data[n] /= length;
 return length / Math.sqrt(size);
}
/** From -1 to 1: how far light and dark have the same places. */
function match(a: Float32Array, b: Float32Array, at = 0): number { let sum = 0; for (let n = 0; n < a.length; n++) sum += a[n] * b[at + n]; return sum; }

// ---- parts ------------------------------------------------------------------------------------

/** A window on a picture is seen in this many cells each way. */
const PANE = 10;
/** The smallest part of a side that is looked for, and the steps to the whole of it. */
const SHARES = [.4, .47, .55, .64, .74, .85];
/** Sums of all cells above and to the left, so that the mean of any window costs four of them. */
function summed({width, height, data}: Grey): Float64Array {
 const out = new Float64Array((width + 1) * (height + 1));
 for (let y = 0; y < height; y++) { let row = 0; for (let x = 0; x < width; x++) { row += data[y * width + x]; out[(y + 1) * (width + 1) + x + 1] = out[y * (width + 1) + x + 1] + row; } }
 return out;
}
/** Windows of one form on a picture, each levelled, one behind the other. */
interface Windows {panes: Float32Array; places: Array<{x: number; y: number; width: number; height: number}>}
/** Windows whose width is `form` times their height, both as shares of the picture. */
function windowsOf(picture: Grey, form: number, cells = PANE, step = .055, shares: readonly number[] = SHARES): Windows {
 const {width: w, height: h} = picture, sums = summed(picture), row = w + 1, places: Windows['places'] = [], found: Float32Array[] = [], size = cells * cells;
 for (const share of shares) {
  const width = form >= 1 ? share : share * form, height = form >= 1 ? share / form : share; if (width < .25 || height < .25) continue;
  const across = Math.max(1, Math.round((1 - width) / step)), down = Math.max(1, Math.round((1 - height) / step));
  for (let j = 0; j <= down; j++) for (let i = 0; i <= across; i++) {
   const x = (1 - width) * i / across, y = (1 - height) * j / down, pane = new Float32Array(size);
   for (let v = 0; v < cells; v++) {
    const y0 = Math.min(h - 1, Math.round((y + height * v / cells) * h)), y1 = Math.max(y0 + 1, Math.round((y + height * (v + 1) / cells) * h));
    for (let u = 0; u < cells; u++) { const x0 = Math.min(w - 1, Math.round((x + width * u / cells) * w)), x1 = Math.max(x0 + 1, Math.round((x + width * (u + 1) / cells) * w)); pane[v * cells + u] = (sums[y1 * row + x1] - sums[y0 * row + x1] - sums[y1 * row + x0] + sums[y0 * row + x0]) / ((x1 - x0) * (y1 - y0)); }
   }
   if (levelled(pane, 0, size) < PLAIN * 2) continue;
   places.push({x, y, width, height}); found.push(pane);
  }
 }
 const panes = new Float32Array(found.length * size); found.forEach((pane, n) => panes.set(pane, n * size));
 return {panes, places};
}
function paneOf(picture: Grey, cells = PANE): Float32Array | null {
 const {width: w, height: h, data} = picture, out = new Float32Array(cells * cells);
 for (let v = 0; v < cells; v++) for (let u = 0; u < cells; u++) {
  const x0 = Math.floor(u * w / cells), x1 = Math.max(x0 + 1, Math.floor((u + 1) * w / cells)), y0 = Math.floor(v * h / cells), y1 = Math.max(y0 + 1, Math.floor((v + 1) * h / cells)); let sum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += data[y * w + x];
  out[v * cells + u] = sum / ((x1 - x0) * (y1 - y0));
 }
 return levelled(out, 0, out.length) < PLAIN ? null : out;
}
/** The window that is most like a whole picture. */
function bestWindow(whole: Float32Array, {panes, places}: Windows): {score: number; place: Windows['places'][number]} | null {
 let best = -1, at = -1; for (let n = 0; n < places.length; n++) { const score = match(whole, panes, n * whole.length); if (score > best) { best = score; at = n; } }
 return at < 0 ? null : {score: best, place: places[at]};
}

// ---- one picture on another -------------------------------------------------------------------

/** A picture and halves of it, down to a few pixels. */
export interface Sharp {levels: Grey[]; ratio: number}
export function sharpOf(picture: Grey): Sharp {
 const levels = [picture];
 for (let at = picture; Math.min(at.width, at.height) >= 16; levels.push(at)) {
  const width = at.width >> 1, height = at.height >> 1, data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const p = y * 2 * at.width + x * 2; data[y * width + x] = (at.data[p] + at.data[p + 1] + at.data[p + at.width] + at.data[p + at.width + 1]) / 4; }
  at = {width, height, data};
 }
 return {levels, ratio: picture.width / picture.height};
}
function turnedGrey({width, height, data}: Grey, turn: Turn): Grey {
 if (!turn) return {width, height, data};
 const w = turn === 2 ? width : height, h = turn === 2 ? height : width, out = new Float32Array(data.length);
 for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = data[turn === 1 ? (height - 1 - x) * width + y : turn === 2 ? (height - 1 - y) * width + width - 1 - x : x * width + width - 1 - y];
 return {width: w, height: h, data: out};
}
/** The level on which a step of a sample is about one pixel. */
const levelFor = ({levels}: Sharp, step: number): Grey => { let n = 0; while (n + 1 < levels.length && 1 / levels[n + 1].width <= step * 1.2) n++; return levels[n]; };
function at({width, height, data}: Grey, u: number, v: number): number {
 const x = Math.max(0, Math.min(width - 1.001, u * width - .5)), y = Math.max(0, Math.min(height - 1.001, v * height - .5)), i = x | 0, j = y | 0, fx = x - i, fy = y - j, p = j * width + i, right = i + 1 < width ? 1 : 0, down = j + 1 < height ? width : 0;
 return (data[p] * (1 - fx) + data[p + right] * fx) * (1 - fy) + (data[p + down] * (1 - fx) + data[p + down + right] * fx) * fy;
}
interface Samples {a: Float32Array; b: Float32Array; across: number; down: number; /** The share of the smaller picture that lies on the other one. */ over: number; left: number; top: number; stepX: number; stepY: number}
const MOST = 192;
/** The rim of a picture is left out at the end: a frame around it, or a tilt, is no difference in the picture. */
const EDGE = .025;
/** The two pictures where they lie on each other, in the same grid. Null when that is too little to say anything. */
function samples(a: Sharp, b: Sharp, {x, y, width, tilt}: Lay, fine: number, edge = 0): Samples | null {
 const height = width * a.ratio / b.ratio, inX = edge * Math.min(1, width), inY = edge * Math.min(1, height), left = Math.max(0, x) + inX, top = Math.max(0, y) + inY, right = Math.min(1, x + width) - inX, low = Math.min(1, y + height) - inY; if (right - left < .1 || low - top < .1) return null;
 const area = (right - left) * (low - top), over = area / Math.min(1, width * height), wide = (right - left) * a.ratio, high = low - top, /* A long strip is seen in more steps, so that its short side has some. */ scale = Math.max(fine / Math.max(wide, high), fine / 3 / Math.min(wide, high)), across = Math.max(8, Math.round(wide * scale)), down = Math.max(8, Math.round(high * scale));
 const stepX = (right - left) / across, stepY = (low - top) / down, one = levelFor(a, stepX), two = levelFor(b, stepX / width), A = new Float32Array(across * down), B = new Float32Array(across * down), cos = Math.cos(tilt), sin = Math.sin(tilt);
 for (let j = 0, n = 0; j < down; j++) for (let i = 0; i < across; i++, n++) {
  const u = left + (i + .5) * stepX, v = top + (j + .5) * stepY, du = ((u - x) / width - .5) * b.ratio, dv = (v - y) / height - .5;
  A[n] = at(one, u, v); B[n] = at(two, (du * cos - dv * sin) / b.ratio + .5, du * sin + dv * cos + .5);
 }
 return {a: A, b: B, across, down, over, left, top, stepX, stepY};
}
/** How well two rows of numbers go up and down together, from -1 to 1. */
function together(a: Float32Array, b: Float32Array): number {
 let sa = 0, sb = 0, aa = 0, bb = 0, ab = 0; const n = a.length; for (let i = 0; i < n; i++) { const p = a[i], q = b[i]; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q; }
 const va = aa - sa * sa / n, vb = bb - sb * sb / n; return va < n || vb < n ? 0 : (ab - sa * sb / n) / Math.sqrt(va * vb);
}
/** Solve four equations. Null when they do not say one thing. */
function solved(rows: number[][]): number[] | null {
 for (let n = 0; n < 4; n++) {
  let top = n; for (let r = n + 1; r < 4; r++) if (Math.abs(rows[r][n]) > Math.abs(rows[top][n])) top = r;
  if (Math.abs(rows[top][n]) < 1e-9) return null;
  [rows[n], rows[top]] = [rows[top], rows[n]];
  for (let r = 0; r < 4; r++) { if (r === n) continue; const by = rows[r][n] / rows[n][n]; for (let c = n; c < 5; c++) rows[r][c] -= by * rows[n][c]; }
 }
 return rows.map((row, n) => row[4] / row[n]);
}
/** From a coarse grid to a fine one. A step of the grid is how far off the one before may be. */
const GRIDS: readonly number[] = [20, 40, 80, 160];
/**
 * Move, stretch and turn the one picture on the other until they fit. The slopes of light in the one
 * and the difference between the two say in which direction and how far, so a few steps are enough.
 */
function settle(a: Sharp, b: Sharp, from: Lay, least: number, grids = GRIDS): {lay: Lay; score: number} {
 let lay = from, score = -1;
 for (const fine of grids) {
  let found = samples(a, b, lay, fine); if (!found || found.over < .55) return {lay, score: -1};
  score = together(found.a, found.b);
  if (fine >= 80 && score < least) break;
  for (let round = 0; round < 8; round++) {
   const step = towards(found, lay, a.ratio, b.ratio); if (!step) break;
   const next = samples(a, b, step, fine); if (!next || next.over < .55 || Math.abs(step.tilt) > .08) break;
   const better = together(next.a, next.b); if (better <= score + 1e-5) break;
   const small = better - score < 2e-4; lay = step; found = next; score = better; if (small) break;
  }
 }
 return {lay, score};
}
function towards({a, b, across, down, left, top, stepX, stepY}: Samples, lay: Lay, ratioA: number, ratioB: number): Lay | null {
 const n = a.length; let ma = 0, mb = 0, va = 0, vb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n; for (let i = 0; i < n; i++) { va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2; }
 if (vb < n || va < n) return null;
 // In one unit for both directions, the height of the first picture, from the middle of the second.
 const gain = Math.sqrt(va / vb), midX = (lay.x + lay.width / 2) * ratioA, midY = lay.y + lay.width * ratioA / ratioB / 2, dx = stepX * ratioA, dy = stepY, rows = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], by = [0, 0, 0, 0];
 for (let j = 1; j < down - 1; j++) for (let i = 1; i < across - 1; i++) {
  const p = j * across + i, gx = (b[p + 1] - b[p - 1]) / 2 / dx * gain, gy = (b[p + across] - b[p - across]) / 2 / dy * gain, u = (left + (i + .5) * stepX) * ratioA - midX, v = top + (j + .5) * stepY - midY, off = a[p] - ma - (b[p] - mb) * gain;
  by[0] = -gx; by[1] = -gy; by[2] = -(u * gx + v * gy); by[3] = u * gy - v * gx;
  for (let r = 0; r < 4; r++) { for (let c = r; c < 4; c++) rows[r][c] += by[r] * by[c]; rows[r][4] += by[r] * off; }
 }
 for (let r = 1; r < 4; r++) for (let c = 0; c < r; c++) rows[r][c] = rows[c][r];
 const found = solved(rows); if (!found) return null;
 const limit = Math.max(1, Math.abs(found[0]) / dx / 3, Math.abs(found[1]) / dy / 3, Math.abs(found[2]) / .15, Math.abs(found[3]) / .05), [x, y, grow, tilt] = found.map(value => value / limit), width = lay.width * (1 + grow);
 return {...lay, width, x: (midX + x) / ratioA - width / 2, y: midY + y - width * ratioA / ratioB / 2, tilt: lay.tilt + tilt};
}
/** Only what is small stays: letters, edges and grain. Light from one side, and colour that has faded, go. */
const detail = (data: Float32Array, across: number, down: number): Float32Array => without(data, across, down, 2);
/** What is left when each place loses the mean of what is around it. */
function without(data: Float32Array, across: number, down: number, reach: number): Float32Array {
 const sums = summed({width: across, height: down, data}), row = across + 1, out = new Float32Array(data.length);
 for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) { const x0 = Math.max(0, x - reach), x1 = Math.min(across, x + reach + 1), y0 = Math.max(0, y - reach), y1 = Math.min(down, y + reach + 1); out[y * across + x] = data[y * across + x] - (sums[y1 * row + x1] - sums[y0 * row + x1] - sums[y1 * row + x0] + sums[y0 * row + x0]) / ((x1 - x0) * (y1 - y0)); }
 return out;
}
/** How the second picture fits on the first, in its best place. */
export interface Fit {lay: Lay; /** All of the detail together, from -1 to 1. */ whole: number; /** How much of the detail is in blocks that do not fit, from 0 to 1. */ odd: number; /** Whether there is a place where the two show other things. */ other: boolean}
/** The side of a block, how well a block has to fit, and how much there has to be in it. */
const BLOCK = 12, FITS = .6, LEAST = 2;
/** How the detail of the two fits, block by block. Two receipts of one shop fit everywhere but in the numbers. */
function check(a: Sharp, b: Sharp, lay: Lay): Fit | null {
 const found = samples(a, b, lay, MOST, EDGE); if (!found) return null;
 const {across, down} = found, A = detail(found.a, across, down), B = detail(found.b, across, down), blocks: Array<{ab: number; aa: number; bb: number}> = []; let AA = 0, BB = 0, AB = 0;
 for (let y = 0; y + BLOCK <= down; y += BLOCK) for (let x = 0; x + BLOCK <= across; x += BLOCK) {
  let ab = 0, aa = 0, bb = 0; for (let j = y; j < y + BLOCK; j++) for (let i = x; i < x + BLOCK; i++) { const p = A[j * across + i], q = B[j * across + i]; ab += p * q; aa += p * p; bb += q * q; }
  blocks.push({ab, aa, bb}); AA += aa; BB += bb; AB += ab;
 }
 if (!blocks.length || !AA || !BB) return null;
 const gain = AA / BB; let all = 0, odd = 0, there = 0;
 for (const {ab, aa, bb} of blocks) { const most = Math.max(aa, bb * gain); all += most; if (most > BLOCK * BLOCK * LEAST) { there++; if (ab < FITS * Math.sqrt(aa * bb)) odd += most; } }
 // A soft picture has no detail that could fit. Then the same light at each place is the only sign, and it has to be the same.
 if (there < 3) return found.a.every((value, n) => Math.abs(value - found.b[n]) < 3) ? {lay, whole: 1, odd: 0, other: false} : null;
 return {lay, whole: AB / Math.sqrt(AA * BB), odd: odd / all, other: showsOther(found)};
}
/** Shapes of this size are looked at, in blocks of this side: larger than letters and grain, smaller than light from one side. */
const LARGE = 8, PLACE = 16;
/** How much of a block may be left over, as a share of what there is in the picture, and how strongly it may show another thing, in steps of grey. See the ledger of 0.11.0. */
const LEFT = .5, STRONG = 2.5;
/**
 * The place where two pictures are most unlike. Two screens of one app are the same in all their
 * letters and lines, which are most of the detail, and have another photograph in the middle.
 */
function showsOther({a, b, across, down}: Samples): boolean {
 const middle = (data: Float32Array) => { const fine = detail(data, across, down), wide = without(data, across, down, LARGE); return wide.map((value, n) => value - fine[n]); }, A = middle(a), B = middle(b), size = PLACE * PLACE;
 let AA = 0, BB = 0; for (let n = 0; n < A.length; n++) { AA += A[n] * A[n]; BB += B[n] * B[n]; } if (!BB) return AA > 0;
 const gain = Math.sqrt(AA / BB), usual = AA / A.length + 4;
 for (let y = 0; y + PLACE <= down; y += PLACE / 2) for (let x = 0; x + PLACE <= across; x += PLACE / 2) {
  let off = 0, aa = 0, bb = 0, ab = 0; for (let j = y; j < y + PLACE; j++) for (let i = x; i < x + PLACE; i++) { const p = A[j * across + i], q = B[j * across + i] * gain; off += (p - q) ** 2; aa += p * p; bb += q * q; ab += p * q; }
  const most = Math.max(aa, bb) / size; if (off / size / usual > LEFT || most > 9 && Math.sqrt(most) * (1 - ab / Math.sqrt(aa * bb + 1)) > STRONG) return true;
 }
 return false;
}
/** Lay the second picture on the first, beginning at each of these places, and say how the best one fits. */
function compare(a: Sharp, b: Sharp, starts: readonly Lay[]): Fit | null {
 let best: Fit | null = null;
 for (const start of starts) {
  const two = start.turn ? sharpOf(turnedGrey(b.levels[0], start.turn)) : b, {lay, score} = settle(a, two, start, .5); if (score < .5) continue;
  const found = check(a, two, lay); if (found && (!best || found.whole > best.whole)) best = found;
 }
 return best;
}
/** All of the one on all of the other. */
const wholeLay = (a: Sharp, b: Sharp, turn: Turn): Lay => { const ratio = turn % 2 ? 1 / b.ratio : b.ratio, height = a.ratio / ratio, width = height > 1 ? 1 / height : 1; return {x: (1 - width) / 2, y: (1 - width * height) / 2, width, turn, tilt: 0}; };

/** Places to begin when the one is a part of the other, the likeliest first. `b` lies on `a`. */
function partLays(a: Sharp, b: Sharp, most = 3): Lay[] {
 const cells = 14, whole = paneOf(middle(b), cells); if (!whole) return [];
 const {panes, places} = windowsOf(middle(a), b.ratio / a.ratio, cells, .035, [.4, .45, .5, .56, .63, .7, .78, .87, .95, 1]), scored = places.map((place, n) => ({place, score: match(whole, panes, n * cells * cells)})).sort((p, q) => q.score - p.score), out: Array<Windows['places'][number]> = [];
 for (const {place, score} of scored) { if (out.length === most || score < .4) break; if (out.every(one => Math.abs(one.x - place.x) + Math.abs(one.y - place.y) + Math.abs(one.width - place.width) > .12)) out.push(place); }
 return out.map(({x, y, width}) => ({x, y, width, turn: 0, tilt: 0}));
}
/** About 64 pixels on the longer side. */
const middle = ({levels}: Sharp): Grey => levels.find(({width, height}) => Math.max(width, height) <= 90) ?? levels[levels.length - 1];


// ---- the answer -------------------------------------------------------------------------------

/** What two pictures are to each other. `inner` is the part, and `frame` is its place on the other one, in shares of that. */
export type Verdict = {kind: 'same'; turn: Turn} | {kind: 'part'; inner: 'a' | 'b'; frame: {x: number; y: number; width: number; height: number}};
/** Measured on invented vaults: see the ledger of 0.11.0. Below this, two pages of one book are one picture. */
const WHOLE = .8, ODD = .03;
/** As much of a picture as has to be on the other one. A scan has a rim. */
const ALL = .9;
function verdictOf(a: Sharp, b: Sharp, {lay, whole, odd, other}: Fit): Verdict | null {
 if (whole < WHOLE || odd > ODD || other) return null;
 const height = lay.width * a.ratio / (lay.turn % 2 ? 1 / b.ratio : b.ratio), over = Math.max(0, Math.min(1, lay.x + lay.width) - Math.max(0, lay.x)) * Math.max(0, Math.min(1, lay.y + height) - Math.max(0, lay.y)), ofB = over / lay.width / height;
 if (over >= ALL && ofB >= ALL) return {kind: 'same', turn: lay.turn};
 if (lay.turn) return null;
 if (ofB >= ALL) return {kind: 'part', inner: 'b', frame: {x: lay.x, y: lay.y, width: lay.width, height}};
 return over >= ALL ? {kind: 'part', inner: 'a', frame: {x: -lay.x / lay.width, y: -lay.y / height, width: 1 / lay.width, height: 1 / height}} : null;
}
/** Whether two pictures are one, when their tiles say that they can be. `turn` is how the second one lies. */
export function judge(a: Sharp, b: Sharp, turn: Turn): Verdict | null { const fit = compare(a, b, [wholeLay(a, b, turn)]); return fit && verdictOf(a, b, fit); }
/** The same with every place that one can have on the other. It takes ten times as long, so it stops for a key or a frame. */
export function* judgeParts(a: Sharp, b: Sharp, turn: Turn): Generator<void, Verdict | null> {
 const whole = judge(a, b, turn); if (whole) return whole; yield;
 const on = yield* best(a, b), found = on && verdictOf(a, b, on); if (found) return found; yield;
 const under = yield* best(b, a), other = under && verdictOf(b, a, under);
 return other?.kind === 'part' ? {...other, inner: other.inner === 'a' ? 'b' : 'a'} : other;
}
function* best(a: Sharp, b: Sharp): Generator<void, Fit | null> {
 let held: Fit | null = null; for (const lay of partLays(a, b, 2)) { yield; const fit = compare(a, b, [lay]); if (fit && (!held || fit.whole > held.whole)) held = fit; }
 return held;
}
/** A copy in another size or light has .9 and more, and a crooked scan .72. */
const TILES = .6;
const greyTile = ({tile}: Look): Grey => ({width: TILE, height: TILE, data: Float32Array.from(tile)});
/** How well the detail of two tiles fits, from 0 to 1, or 0 when that is not worth a look at the thumbnails. Without this, each page of a book would be decoded for each other page. */
export function tilesFit(a: Look, b: Look, turn: Turn): number {
 const one = sharpOf(greyTile(a)), two = sharpOf(turnedGrey(greyTile(b), turn)), {lay, score} = settle(one, two, {x: 0, y: 0, width: 1, turn: 0, tilt: 0}, .5, [20, TILE]); if (score < .9) return 0;
 const found = samples(one, two, lay, TILE, EDGE); if (!found) return 0;
 const fit = together(detail(found.a, found.across, found.down), detail(found.b, found.across, found.down)); return fit > TILES ? fit : 0;
}

export interface Near {/** How far the whole of both is light and dark in the same places, up to 1. */ whole: number; turn: Turn; /** How far the colours are from each other, from 0 to 1. */ tint: number}
/** One picture that a person asks about, and how near every other one is by its tile alone. */
export class Asked {
 private readonly forms: Float32Array[]; private readonly mine: Grey; private readonly few: Float32Array | null;
 private readonly windows = new Map<number, Windows>();
 constructor(private readonly look: Look, private readonly sharp: Sharp) { this.forms = ([0, 1, 2, 3] as const).map(turn => turnedForm(look.form, turn)); this.mine = middle(sharp); this.few = paneOf(this.mine, 6); }
 near(other: Look): Near {
  let whole = -1, turn: Turn = 0, tint = 0;
  // The other one is turned to lie as the asked one does, so the asked one is turned the other way.
  for (const n of [0, 1, 2, 3] as const) { const score = match(other.form, this.forms[n]); if (score > whole) { whole = score; turn = ((4 - n) % 4) as Turn; } }
  const mine = this.look.colour; for (let n = 0; n < 48; n++) tint += Math.abs(mine[n] - other.colour[n]) / 48 / 255;
  return {whole, turn, tint};
 }
 /** How far the best part of one is light and dark in the same places as the whole of the other, up to 1. Some hundred times the work of `near`. */
 part(other: Look, ratio: number): number {
  const form = ratio / this.sharp.ratio, bucket = Math.round(Math.log(form) / .06); let places = this.windows.get(bucket);
  if (!places) this.windows.set(bucket, places = windowsOf(this.mine, Math.exp(bucket * .06)));
  const grey = greyTile(other), pane = paneOf(grey), of = pane && bestWindow(pane, places), on = this.few && bestWindow(this.few, windowsOf(grey, 1 / form, 6, .08));
  return Math.max(of?.score ?? -1, on?.score ?? -1);
 }
}

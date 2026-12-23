import {Notice} from 'obsidian';

export interface Saying {
 /** How long it stands, in ms. */
 ms?: number;
 /** One button. When its work fails, the reason is said and the button is there again. */
 label?: string; action?: () => unknown;
 /** Stands above whatever is said after it, until its own time is over or another one of this name comes. */
 stays?: string;
}
interface Part extends Saying {text: string; until: number}
/** Messages of one moment stand together: nobody can have read the first of them yet. */
const TOGETHER_MS = 400;
let parts: Part[] = [], notice: Notice | null = null, shown: HTMLElement | null = null, last = 0;

/**
 * Every message of the plugin, in one notice. Two notices are two boxes in a column, and when the
 * upper one goes away the button in the lower one moves from under the pointer.
 */
export function say(text: string, more: Saying = {}): void {
 const now = Date.now(), held = now - last < TOGETHER_MS;
 // The person closed it, so none of it comes back.
 if (!shown?.isConnected) parts = [];
 // Said twice, as for a second save that had nothing to write: the button is still true.
 const same = parts.find(part => part.text === text), {ms, ...rest} = more.label || !same ? more : same;
 const part = {...rest, text, until: now + (ms ?? (rest.label ? 12000 : 5000))};
 parts = [...parts.filter(old => old.text !== text && old.until > now && (held || old.stays) && (!part.stays || old.stays !== part.stays)), part];
 parts.sort((a, b) => Number(!!b.stays) - Number(!!a.stays));
 last = now; draw();
}
/** Take back what is not true any more: one text or one name of `stays`, or everything. */
export function unsay(what?: string): void { const before = parts.length; parts = what === undefined ? [] : parts.filter(part => part.text !== what && part.stays !== what); if (parts.length !== before) draw(); }

export const reasonOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

function draw(): void {
 notice?.hide(); notice = shown = null;
 if (!parts.length) return;
 const body = createFragment();
 for (const part of parts) {
  shown = body.createDiv({text: part.text});
  const {label, action} = part;
  if (!label || !action) continue;
  const button = body.createEl('button', {cls: 'image-graph-notice-button', text: label});
  let used = false;
  const act = () => {
   if (used) return;
   used = true; unsay(part.text);
   void (async () => { try { await action(); } catch (error) { say(`Image Graph: ${reasonOf(error)}`, {...part, ms: undefined}); } })();
  };
  button.onclick = act;
  // Obsidian has its own notices, and one of those can go away between the press and the release.
  button.onpointerdown = down => {
   const view = button.win, up = (event: PointerEvent) => { stop(); if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 12) act(); }, stop = () => { view.removeEventListener('pointerup', up, true); view.removeEventListener('pointercancel', stop, true); };
   if (down.button === 0) { view.addEventListener('pointerup', up, true); view.addEventListener('pointercancel', stop, true); }
  };
 }
 notice = new Notice(body, Math.max(...parts.map(part => part.until)) - Date.now());
}

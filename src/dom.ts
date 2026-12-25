/** Obsidian exposes its detached-element helper as a global in each workspace window. */
export function detached<K extends keyof HTMLElementTagNameMap>(doc:Document,tag:K):HTMLElementTagNameMap[K]{
 const owner=doc.defaultView;
 if(!owner)throw new Error('The image workspace window is closed.');
 return owner.createEl(tag);
}
/** A held Enter opens a window with one button, and must not press the button that has the focus there. */
export function ignoreHeld(el:HTMLElement):void{
 el.addEventListener('keydown',event=>{if(event.repeat&&(event.key==='Enter'||event.key===' ')&&['BUTTON','SUMMARY'].includes((event.target as HTMLElement|null)?.tagName??''))event.preventDefault();});
}

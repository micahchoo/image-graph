import {expect, it} from 'vitest';
import {ignoreHeld} from '../src/dom';

it('a key that is held presses a button once, and the button that comes next not at all', () => {
 const el = new EventTarget(), seen: string[] = [], key = (name: string, repeat: boolean, tag = 'BUTTON') => { const event = Object.assign(new Event('keydown', {cancelable: true}), {key: name, repeat}); Object.defineProperty(event, 'target', {value: {tagName: tag}}); el.dispatchEvent(event); return event.defaultPrevented; };
 ignoreHeld(el as HTMLElement); el.addEventListener('keydown', event => seen.push((event as KeyboardEvent).key));
 expect([key('Enter', false), key('Enter', true), key(' ', true), key('ArrowDown', true), key('Tab', true), key(' ', true, 'INPUT-TEXT'), key('Enter', true, 'SUMMARY'), key('Enter', false, 'SUMMARY')]).toEqual([false, true, true, false, false, false, true, false]);
});

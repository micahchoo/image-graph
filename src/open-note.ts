import type {App} from 'obsidian';
import {say} from './say';

/**
 * Open a note or a Canvas in a new tab, by its path or as a link names it. Obsidian makes an empty file when
 * a link leads to none, and that file then stands where the renamed one had been. So this looks first.
 */
export async function openNote(app: App, link: string): Promise<boolean> {
 const file = app.vault.getFileByPath(link);
 if (file) { await app.workspace.getLeaf('tab').openFile(file); return true; }
 if (app.metadataCache.getFirstLinkpathDest(link.split('#')[0], '')) { await app.workspace.openLinkText(link, '', true); return true; }
 const canvas = /\.canvas$/i.test(link); say(`There is no ${canvas ? 'Canvas' : 'note'} “${link.replace(/\.(md|canvas)$/i, '')}” in the vault any more. It was renamed or deleted.`); return false;
}

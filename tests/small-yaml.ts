/** Enough of YAML for the notes in these tests: values as JSON or plain text, and lists of one level. What it does not know, it refuses. */
export function parseYaml(text: string): Record<string, unknown> | null {
 const front: Record<string, unknown> = {}; let list: unknown[] | null = null, key = '';
 const read = (value: string): unknown => { const bare = value.match(/^"(?:[^"\\]|\\.)*"/)?.[0] ?? value.replace(/\s+#.*$/, '').trim(); try { return JSON.parse(bare); } catch { return /^'.*'$/.test(bare) ? bare.slice(1, -1).replace(/''/g, "'") : bare; } };
 if (/^\{|\t/m.test(text)) { if (text.trimEnd().endsWith('}')) return {flow: true}; throw new Error('bad'); }
 for (const line of text.split(/\r?\n/)) {
  if (!line.trim() || /^\s*#/.test(line)) continue;
  const item = line.match(/^\s*- (.*)$/); if (item) { if (!list) throw new Error('bad'); front[key] = list; list.push(read(item[1])); continue; }
  const pair = line.match(/^("[^"]+"|[^\s:][^:]*):(?:\s+(.*)|$)/); if (!pair) throw new Error('bad');
  key = pair[1].replace(/^"|"$/g, ''); if (Object.hasOwn(front, key)) throw new Error('twice');
  const value = (pair[2] ?? '').replace(/^#.*$/, '');
  if (value) { front[key] = read(value); list = null; } else { front[key] = null; list = []; }
 }
 return Object.keys(front).length ? front : null;
}
export const stringifyYaml = (value: Record<string, unknown>): string => Object.entries(value).map(([key, item]) => Array.isArray(item) && item.length ? `${key}:\n${item.map(one => `  - ${JSON.stringify(one)}\n`).join('')}` : `${key}: ${JSON.stringify(item)}\n`).join('');
/** The properties as Obsidian's cache has them: none when they cannot be read. */
export function frontmatterOf(text: string): Record<string, unknown> | undefined {
 const block = text.match(/^\uFEFF?---\r?\n([\s\S]*?)^---[ \t]*\r?$/m)?.[1]; if (block === undefined) return undefined;
 try { return parseYaml(block) ?? undefined; } catch { return undefined; }
}

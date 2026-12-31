export const scopes = ['All', 'Actions', 'Labels', 'Templates', 'History'] as const;
export type Scope = typeof scopes[number];
export type Group = Exclude<Scope, 'All'>;

type NavigationKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

export function navigationStep(event: NavigationKey) {
  if (event.key === 'ArrowDown') return 1;
  if (event.key === 'ArrowUp') return -1;
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return 0;
  const key = event.key.toLowerCase();
  return key === 'n' ? 1 : key === 'p' ? -1 : 0;
}

export type SearchItem = {
  id: string;
  group: Group;
  title: string;
  detail?: string;
  hint?: string;
};

// Keep offsets in the original string, including surrogate pairs and combining accents.
function fold(value: string) {
  return value.replace(/[^\x00-\x7f]/g, (char) => {
    const base = char.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    return base.length === 1 ? base : char;
  }).replace(/[A-Z]/g, (char) => char.toLowerCase());
}

function match(text: string, query: string) {
  const target = fold(text);
  const start = target.indexOf(query);
  const positions: number[] = [];
  let score = target === query ? 1000 : start === 0 ? 600 : start >= 0 ? 400 : 0;
  let cursor = Math.max(start, 0);
  for (let i = 0; i < query.length; i++) {
    const index = target.indexOf(query[i], cursor);
    if (index < 0) return null;
    if (!index || /[\s_/{}-]/.test(target[index - 1])) score += 5;
    if (index === cursor) score += 3;
    score -= Math.min(index - cursor, 20) / 10;
    positions.push(index);
    cursor = index + 1;
  }
  return { positions, score };
}

export function searchCommands<T extends SearchItem>(items: T[], input: string, scope: Scope) {
  const query = fold(input.trim().replace(/\s+/g, ' '));
  const groups = new Map<Group, { item: T; title: number[]; detail: number[]; score: number }[]>();
  for (const item of items) {
    if (scope !== 'All' && scope !== item.group) continue;
    const title = query ? match(item.title, query) : null;
    const detail = query && item.detail ? match(item.detail, query) : null;
    if (query && !title && !detail) continue;
    const score = Math.max(title ? title.score + 80 : -Infinity, detail?.score ?? 0);
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group)!.push({
      item, score, title: title?.positions ?? [], detail: detail?.positions ?? []
    });
  }
  const ranked = [...groups.values()];
  if (query) {
    for (const rows of ranked) rows.sort((a, b) => b.score - a.score);
    ranked.sort((a, b) => b[0].score - a[0].score);
  }
  return ranked.flatMap((rows) => scope === 'All' ? rows.slice(0, query ? 8 : 4) : rows);
}

export function fragments(text: string, positions: number[]) {
  const parts: { text: string; marked: boolean }[] = [];
  let cursor = 0;
  for (const index of positions) {
    if (index > cursor) parts.push({ text: text.slice(cursor, index), marked: false });
    if (parts.at(-1)?.marked) parts[parts.length - 1].text += text[index];
    else parts.push({ text: text[index], marked: true });
    cursor = index + 1;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), marked: false });
  return parts;
}

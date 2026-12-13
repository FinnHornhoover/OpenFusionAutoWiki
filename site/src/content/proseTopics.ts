import type { ProseContributor, ProseDocument, ProseSection } from './document';

export const PROSE_TOPIC_TYPES = ['npcs', 'monsters', 'missions', 'items', 'item-sets', 'nanos', 'areas', 'instances', 'infected-zones', 'codes', 'topics'] as const;

export interface ProseEditInfo { editedBy?: ProseContributor; updatedAt?: string }
export interface ProseTopicEntry extends ProseEditInfo { type: string; route: string; title: string }

export function canonicalProseType(type: string) {
  return type === 'other-information' ? 'topics' : type;
}

export function canonicalTopicLink(destination: string) {
  return destination.replace(/^wiki:other-information\//, 'wiki:topics/')
    .replace(/^wiki-build:\/other-information(?=\/|[?#]|$)/, 'wiki-build:/topics');
}

export function proseEditInfo(document: ProseDocument): ProseEditInfo {
  const author = document.editedBy;
  const editedBy = author && Number.isSafeInteger(author.id) && typeof author.login === 'string' && /^[a-z0-9-]{1,39}$/i.test(author.login)
    ? { id: author.id, login: author.login } : undefined;
  let newest = 0;
  function dates(sections: ProseSection[]) {
    for (const section of sections) {
      const date = Date.parse(section.updatedAt);
      if (Number.isFinite(date)) newest = Math.max(newest, date);
      dates(section.sections);
    }
  }
  const recorded = typeof document.updatedAt === 'string' ? Date.parse(document.updatedAt) : NaN;
  if (Number.isFinite(recorded)) newest = recorded;
  else dates(document.sections);
  return { ...(editedBy && { editedBy }), ...(newest > 0 && { updatedAt: new Date(newest).toISOString() }) };
}

export function isProseTopicType(value: string): boolean {
  return (PROSE_TOPIC_TYPES as readonly string[]).includes(canonicalProseType(value));
}

export function normalizeProseTitle(value: string) {
  return value.replace(/[\r\n\t]+/g, ' ').trim().replace(/^:?\s*Category\s*:\s*/i, '').trim();
}

export function proseTopicRoute(title: string) {
  return normalizeProseTitle(title).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 128).replace(/-$/, '');
}

export function proseTopicTitle(route: string) {
  return route.split(/[-_]+/).filter(Boolean).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

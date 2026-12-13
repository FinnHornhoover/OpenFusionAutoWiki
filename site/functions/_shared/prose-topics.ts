import { isValidElement } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { sectionsForBuild, type ProseDocument, type ProseSection, type ProseTopic } from '../../src/content/document';
import { canonicalProseType, isProseTopicType, normalizeProseTitle, proseEditInfo, proseTopicTitle, type ProseEditInfo, type ProseTopicEntry } from '../../src/content/proseTopics';

export const segment = /^[a-z0-9][a-z0-9_-]{0,127}$/i;
export const catalogPath = 'prose-catalog.json';

export type CatalogTopic = ProseTopic & ProseEditInfo & { general: string };
export interface ProseCatalog {
  version: 1;
  topics: Record<string, CatalogTopic>;
}

export function isProsePageType(type: string) {
  return type === 'listings' || isProseTopicType(type);
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validTitle(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 250 && !!value.trim() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}

function validTopic(value: unknown): value is ProseTopic {
  return record(value)
    && typeof value.type === 'string' && isProsePageType(value.type)
    && typeof value.route === 'string' && segment.test(value.route)
    && validTitle(value.title)
    && (value.availability === 'all-builds' || value.availability === 'matched-builds')
    && (value.matchedBuilds === undefined || (Array.isArray(value.matchedBuilds)
      && value.matchedBuilds.every((build) => typeof build === 'string' && segment.test(build))))
    && (value.wikiImages === undefined || (record(value.wikiImages) && Object.values(value.wikiImages).every((src) => typeof src === 'string')));
}

export function parseProseCatalog(data: unknown): ProseCatalog {
  if (!record(data) || data.version !== 1 || !record(data.topics)) throw new Error('Invalid prose catalog');
  for (const [address, topic] of Object.entries(data.topics)) {
    if (!record(topic) || typeof topic.general !== 'string' || !segment.test(topic.general)
      || !validTopic(topic) || address !== topic.type + '/' + topic.route) throw new Error('Invalid prose catalog topic');
  }
  return data as unknown as ProseCatalog;
}

export function catalogTopic(catalog: ProseCatalog, type: string, route: string) {
  const category = canonicalProseType(type);
  const address = category + '/' + route;
  if (Object.hasOwn(catalog.topics, address)) return catalog.topics[address];
  const previous = 'other-information/' + route;
  return category === 'topics' && Object.hasOwn(catalog.topics, previous) ? catalog.topics[previous] : undefined;
}

export function listProseTopics(catalog: ProseCatalog, build: string, type?: string): ProseTopicEntry[] {
  const entries = new Map<string, ProseTopicEntry>();
  // Prefer a canonical entry if both names exist in an older catalog.
  for (const row of Object.values(catalog.topics).sort((a, b) => Number(a.type === canonicalProseType(a.type)) - Number(b.type === canonicalProseType(b.type)))) {
    const { route, title, availability, matchedBuilds, editedBy, updatedAt } = row;
    const category = canonicalProseType(row.type);
    if (!isProseTopicType(category) || (type !== undefined && canonicalProseType(type) !== category)) continue;
    if (availability === 'matched-builds' && !matchedBuilds?.includes(build)) {
      if (row.type === category) entries.delete(category + '/' + route);
      continue;
    }
    entries.set(category + '/' + route, { type: category, route, title, ...proseEditInfo({ version: 1, sections: [], editedBy, updatedAt }) });
  }
  return [...entries.values()].sort((a, b) => a.title.localeCompare(b.title) || a.type.localeCompare(b.type) || a.route.localeCompare(b.route));
}

export function topicTitle(route: string, hint: unknown) {
  const title = typeof hint === 'string' ? normalizeProseTitle(hint) : undefined;
  return validTitle(title) ? title : proseTopicTitle(route);
}

function hasVisibleText(node: unknown): boolean {
  if (typeof node === 'string') return /[^\s\p{Cf}]/u.test(node);
  if (Array.isArray(node)) return node.some(hasVisibleText);
  return isValidElement<{ children?: unknown }>(node) && hasVisibleText(node.props.children);
}

function hasProseBody(sections: ProseSection[]): boolean {
  return sections.some(({ blocks, sections: children }) => blocks.some((block) => block.kind === 'image'
    || (block.kind === 'markdown' && hasVisibleText(Markdown({
      children: block.source,
      remarkPlugins: [remarkGfm],
      skipHtml: true,
      disallowedElements: ['img', 'input', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    })))) || hasProseBody(children));
}

export function requireTopicBody(document: ProseDocument, builds: Set<string>) {
  for (const build of builds) {
    if (hasProseBody(sectionsForBuild(document.sections, build))) return;
  }
  throw new Error('Add prose or an image to the page before saving.');
}

export function newTopic(type: string, route: string, hint: unknown): ProseTopic {
  return { type: canonicalProseType(type), route, title: topicTitle(route, hint), availability: 'all-builds', matchedBuilds: [], wikiImages: {} };
}

export function registerProseTopic(catalog: ProseCatalog, page: ProseTopic | undefined, type: string, general: string, document: ProseDocument) {
  if (!validTopic(page) || canonicalProseType(page.type) !== canonicalProseType(type)) return undefined;
  const existing = catalogTopic(catalog, type, page.route);
  if (existing && existing.general !== general) return undefined;
  const address = (existing?.type ?? canonicalProseType(type)) + '/' + page.route;
  const topic = { ...(existing ?? { ...page, general }), ...proseEditInfo(document) };
  if (JSON.stringify(topic) === JSON.stringify(existing)) return undefined;
  return { ...catalog, topics: { ...catalog.topics, [address]: topic } };
}

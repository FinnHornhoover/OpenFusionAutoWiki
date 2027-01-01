import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import type { AvatarAppearanceCatalog, ModelPreview, OutfitCatalog, PreviewMeta, PreviewVariant } from '../../../shared/objects';
import { composeOutfit } from '../../../shared/outfits.js';
import { previewJson, previewUrl } from '../objects/data';
import { chunkFor } from '../data/useEntity';
import { readCharacterRoster } from '../data/characterRoster';
import { ignKey, plannerCharacters } from '../data/inventoryCharacters';
import { plannerAppearanceId, type PlannerState } from '../data/inventoryPlanner';
import { applyPlayerAppearance } from '../data/playerPreview';
import type { EditorPlayer } from '../data/playerEditor';
import { PlannerButton } from './PlannerUi';
import './ModelPreview.css';
const ModelCanvas = lazy(() => import('./ModelCanvas'));

/** Read-only armor, weapon and backpack lookup. Transfers and editor documents remain independent. */
export function plannerWornItems(build: string, name: string): string[] {
  try {
    const plan = JSON.parse(localStorage.getItem(`inventory-planner:v2:${build}`) ?? 'null') as PlannerState | null;
    if (!plan?.slots) return [];
    const characters = plannerCharacters(plan);
    const rosterId = readCharacterRoster(build).characters.find(c => ignKey(c.name) === ignKey(name))?.id;
    const byId = characters.find(c => c.id === rosterId);
    const matches = byId ? [byId] : characters.filter(c => ignKey(c.name) === ignKey(name));
    if (matches.length !== 1) return [];
    const state = { ...matches[0], staging: [] };
    return (state.slots.equipment ?? []).flatMap((_, index) => {
      const id = plannerAppearanceId(state, 'equipment', index);
      return id && /^[0-36]-/.test(id) ? [id] : [];
    });
  } catch { return []; }
}
export default function PlayerPreview({ build, name, appearance }: { build: string; name: string; appearance: EditorPlayer['appearance'] }) {
  const [source, setSource] = useState<{ meta: PreviewMeta; catalog: OutfitCatalog; appearance: AvatarAppearanceCatalog } | null>(null);
  const [outfit, setOutfit] = useState<PreviewVariant | null>(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const [worn, setWorn] = useState(() => JSON.stringify(plannerWornItems(build, name)));
  const gender = appearance?.Gender === 2 ? 'f' : 'm';
  useEffect(() => {
    const refresh = () => setWorn(JSON.stringify(plannerWornItems(build, name)));
    const storage = (event: StorageEvent) => { if (event.key === `inventory-planner:v2:${build}` || event.key === null) refresh(); };
    refresh(); window.addEventListener('storage', storage); window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('storage', storage); window.removeEventListener('focus', refresh); };
  }, [build, name]);
  useEffect(() => {
    let alive = true; setSource(null); setError('');
    void (async () => {
      const meta = await previewJson<PreviewMeta>(`/data/${build}/previews/meta.json`);
      if (!meta) throw new Error('Character previews are unavailable for this build.');
      const [catalog, appearance] = await Promise.all([previewJson<OutfitCatalog>(previewUrl(build, 'outfits.json', meta)), previewJson<AvatarAppearanceCatalog>(previewUrl(build, 'appearance.json', meta))]);
      if (!catalog?.defaults.length) throw new Error('Character previews are unavailable for this build.');
      if (!appearance) throw new Error('Appearance preview data is unavailable. Rebuild the model data for this build.');
      if (alive) setSource({ meta, catalog, appearance });
    })().catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [build, attempt]);
  useEffect(() => {
    let alive = true; setOutfit(null);
    if (!source) return;
    const { catalog, meta } = source;
    const base = catalog.defaults.find(v => v.gender === gender);
    if (!base) return;
    const slots = new Set<string>();
    const selected = (JSON.parse(worn) as string[]).flatMap(id => {
      const item = catalog.items.find(i => i.id === id && i.genders.includes(gender));
      if (!item || !['shirt', 'pants', 'shoes', 'weapon', 'back'].includes(item.slot) || slots.has(item.slot)) return [];
      slots.add(item.slot); return [item];
    });
    setError('');
    void Promise.all(selected.map(async item => {
      const recipes = await previewJson<Record<string, ModelPreview>>(previewUrl(build, `items/${chunkFor('items', item.id)}.json`, meta));
      return recipes?.[item.id]?.variants.find(v => v.gender === gender);
    })).then(items => {
      if (alive) setOutfit(composeOutfit(base, items.filter((v): v is PreviewVariant => Boolean(v))));
    }).catch(e => { if (alive) { setOutfit(base); setError(e.message); } });
    return () => { alive = false; };
  }, [source, worn, gender, build]);
  const look = JSON.stringify(appearance);
  const variant = useMemo(() => {
    const base = source?.catalog.defaults.find(v => v.gender === gender);
    return outfit && base && source?.appearance ? applyPlayerAppearance(outfit, base, source.appearance, JSON.parse(look), build) : null;
  }, [outfit, source, gender, look, build]);
  return <div className="model-preview player-editor-preview" role="region" aria-label="Character preview">
    {variant && source ? <Suspense fallback={<p role="status">Loading viewer…</p>}><ModelCanvas variant={variant} baseUrl={source.meta.baseUrl} showControls={false} frameAction={false} preserveView /></Suspense> : !error && <p role="status">Loading character preview…</p>}
    {error && <p role="alert">{error} <PlannerButton type="button" onClick={() => setAttempt(v => v + 1)}>Retry preview</PlannerButton></p>}
  </div>;
}

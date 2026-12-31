import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import CraftingRecipeView from '../../components/CraftingRecipeView';
import EntityIndexSkeleton from '../../components/EntityIndexSkeleton';
import InfiniteScroll from '../../components/InfiniteScroll';
import type { CraftingRecipe } from '../../data/types';
import { useDelayedFlag } from '../../data/useDelayedFlag';
import { craftingRecipeName, isCombinedCraftingRecipe } from '../../data/crafting';
import { useIndexSort } from '../../data/useIndexSort';

const PAGE_SIZE = 50;
export default function CraftingIndex({ rows, loading }: { rows: CraftingRecipe[]; loading: boolean }) {
  const [query, setQuery] = useState(''), [page, setPage] = useState(0);
  const showSkeleton = useDelayedFlag(loading), { hash } = useLocation();
  const visibleRows = useMemo(() => rows.filter(recipe => !isCombinedCraftingRecipe(recipe)), [rows]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return visibleRows.filter(recipe => !needle || String(recipe.id) === needle || craftingRecipeName(recipe).toLowerCase().includes(needle))
      .sort((a, b) => craftingRecipeName(a).localeCompare(craftingRecipeName(b)) || a.id - b.id);
  }, [visibleRows, query]);
  const { sortedRows, sortHeader, resetSortButton } = useIndexSort(filtered, { name: craftingRecipeName }, () => setPage(0));
  const target = /^#recipe-(\d+)$/.exec(hash)?.[1];
  const targetIndex = target ? sortedRows.findIndex(recipe => String(recipe.id) === target) : -1;
  const shown = Math.max((page + 1) * PAGE_SIZE, targetIndex + 1), rendered = sortedRows.slice(0, shown);
  useEffect(() => {
    if (!loading && target) document.getElementById(`recipe-${target}`)?.scrollIntoView({ block: 'start' });
  }, [loading, target, rows]);
  return <>
    <p className="muted">{filtered.length.toLocaleString()} of {visibleRows.length.toLocaleString()}</p>
    <div className="index-controls">{resetSortButton}<input type="search" placeholder="Filter by recipe or item…" aria-label="Filter crafting recipes" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} style={{ width: '100%', maxWidth: 360 }} /></div>
    {loading && showSkeleton && <EntityIndexSkeleton />}
    {!loading && !filtered.length && <p className="muted">{visibleRows.length ? 'No matches.' : 'No crafting recipes available.'}</p>}
    {!loading && filtered.length > 0 && <>
      <div className="table-scroll"><table className="location-table source-table entity-index-table crafting-index-table">
        <thead><tr>{sortHeader('name', 'Recipe')}</tr></thead>
        <tbody>{rendered.map(recipe => <tr key={recipe.id} id={`recipe-${recipe.id}`}><td><CraftingRecipeView recipe={recipe} /></td></tr>)}</tbody>
      </table></div>
      <InfiniteScroll hasMore={rendered.length < filtered.length} shown={rendered.length} total={filtered.length} onLoadMore={() => setPage(current => current + 1)} />
    </>}
  </>;
}

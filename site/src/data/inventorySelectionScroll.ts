type Bounds = { left: number; right: number; top: number; bottom: number };

/** Visible canvas area, excluding clipped ancestors and the sticky page/tool headers. */
export function selectionScrollBounds(surface: HTMLElement, toolbar: HTMLElement | null): Bounds {
  const rect = surface.getBoundingClientRect();
  const bounds = { left: Math.max(0, rect.left + surface.clientLeft), right: Math.min(innerWidth, rect.left + surface.clientLeft + surface.clientWidth),
    top: Math.max(0, rect.top + surface.clientTop), bottom: Math.min(innerHeight, rect.top + surface.clientTop + surface.clientHeight) };
  for (let parent = surface.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
    if (style.overflowX !== 'visible') {
      bounds.left = Math.max(bounds.left, clip.left + parent.clientLeft);
      bounds.right = Math.min(bounds.right, clip.left + parent.clientLeft + parent.clientWidth);
    }
    if (style.overflowY !== 'visible') {
      bounds.top = Math.max(bounds.top, clip.top + parent.clientTop);
      bounds.bottom = Math.min(bounds.bottom, clip.top + parent.clientTop + parent.clientHeight);
    }
  }
  for (const header of [document.querySelector<HTMLElement>('.site-header'), toolbar]) {
    if (!header || header.contains(surface)) continue;
    const clip = header.getBoundingClientRect();
    if (clip.left < bounds.right && clip.right > bounds.left && clip.top <= bounds.top && clip.bottom > bounds.top) bounds.top = clip.bottom;
  }
  return bounds;
}

/** Scroll a captured selection while the pointer stays at an edge, without leaving its canvas. */
export function scrollSelectionEdges(surface: HTMLElement, x: number, y: number, milliseconds: number, toolbar: HTMLElement | null): boolean {
  const bounds = selectionScrollBounds(surface, toolbar);
  if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) return false;
  const speed = (point: number, start: number, end: number) => {
    const margin = Math.min(40, (end - start) / 3);
    const amount = point < start + margin ? -Math.min(1, (start + margin - point) / margin)
      : point > end - margin ? Math.min(1, (point - end + margin) / margin) : 0;
    return amount * 800 * milliseconds / 1000;
  };
  const dx = speed(x, bounds.left, bounds.right), dy = speed(y, bounds.top, bounds.bottom);
  const viewport = surface.closest<HTMLElement>('.planner-staging, .planner-grid-scroll') ?? surface;
  const left = viewport.scrollLeft, top = viewport.scrollTop;
  viewport.scrollLeft += dx; viewport.scrollTop += dy;
  let changed = viewport.scrollLeft !== left || viewport.scrollTop !== top;
  // Staging owns its scrolling. Storage canvases also extend down the document.
  if (!viewport.matches('.planner-staging')) {
    const rect = surface.getBoundingClientRect(), pageTop = window.scrollY;
    if (dy < 0 && rect.top < bounds.top - 1 || dy > 0 && rect.bottom > bounds.bottom + 1) window.scrollBy(0, dy);
    changed ||= window.scrollY !== pageTop;
  }
  return changed;
}

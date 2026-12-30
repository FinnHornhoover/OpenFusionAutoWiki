import { useEffect } from 'react';

const shadowScrolls = '.planner-scroll, .planner-staging, .planner-grid-scroll, .table-scroll, details.dropdown > .dropdown-body';

/** Preserve native wheel directions, translating them when only the other axis scrolls. */
export function useShadowScroll(): void {
  useEffect(() => {
    const wheel = (event: WheelEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || !(event.target instanceof Element)) return;
      let viewport = event.target.closest<HTMLElement>(shadowScrolls);
      while (viewport) {
        const horizontal = viewport.scrollWidth > viewport.clientWidth + 1;
        const vertical = viewport.scrollHeight > viewport.clientHeight + 1;
        const line = parseFloat(getComputedStyle(viewport).lineHeight) || 16;
        let x = event.deltaX * (event.deltaMode === 1 ? line : event.deltaMode === 2 ? viewport.clientWidth : 1);
        let y = event.deltaY * (event.deltaMode === 1 ? line : event.deltaMode === 2 ? viewport.clientHeight : 1);
        if (event.shiftKey && !x) { x = y; y = 0; }
        if (horizontal && !vertical) { x ||= y; y = 0; }
        else if (vertical && !horizontal) { y ||= x; x = 0; }
        const left = viewport.scrollLeft, top = viewport.scrollTop;
        viewport.scrollLeft += x; viewport.scrollTop += y;
        if (viewport.scrollLeft !== left || viewport.scrollTop !== top) { event.preventDefault(); return; }
        viewport = viewport.parentElement?.closest<HTMLElement>(shadowScrolls) ?? null;
      }
    };
    document.addEventListener('wheel', wheel, { passive: false });
    return () => document.removeEventListener('wheel', wheel);
  }, []);
}

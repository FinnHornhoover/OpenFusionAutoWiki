import { type ReactNode, useEffect, useRef, useState } from 'react';

interface IndexFilterDropdownProps {
  summary: ReactNode;
  children: ReactNode;
  closeOnPointerDown?: boolean;
}

export default function IndexFilterDropdown({ summary, children, closeOnPointerDown = true }: IndexFilterDropdownProps) {
  const ref = useRef<HTMLDetailsElement | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;

    const onOutside = (event: Event) => {
      const root = ref.current;
      if (!root || root.contains(event.target as Node)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    const outsideEvent = closeOnPointerDown ? 'pointerdown' : 'click';
    document.addEventListener(outsideEvent, onOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener(outsideEvent, onOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, closeOnPointerDown]);

  return (
    <details ref={ref} className="index-filter-dropdown" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{summary}</summary>
      <div className="index-filter-menu">{children}</div>
    </details>
  );
}

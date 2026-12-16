import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { plannerStorageTargets, type PlannerContainer, type PlannerState } from '../data/inventoryPlanner';

interface Props {
  containers: PlannerContainer[];
  plan: PlannerState;
  selectedIndices?: readonly number[];
  initialDestination: string;
  opener: HTMLElement;
  onMove: (destination: string) => void;
  onCancel: () => void;
}

export default function InventoryMoveDialog({ containers, plan, selectedIndices, initialDestination, opener, onMove, onCancel }: Props) {
  const [destination, setDestination] = useState(initialDestination);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal(); picker.current?.focus({ preventScroll: true });
    return () => { modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);
  const free = (container: PlannerContainer): number => plan.slots[container.id].filter((id) => id === null).length;
  const selected = new Set(selectedIndices?.filter((index) => plan.staging[index]));
  const count = Math.min(selected.size || plan.staging.length, plannerStorageTargets(containers, destination).reduce((sum, container) => sum + free(container), 0));

  return createPortal(<dialog ref={dialog} className="planner-sort-dialog planner-move-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onCancel(); }} onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled)');
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === event.currentTarget)) {
        event.preventDefault(); first?.focus();
      }
    }}>
    <form onSubmit={(event) => { event.preventDefault(); if (count) onMove(destination); }}>
      <h2 id={titleId}>{selected.size > 0 && selected.size < plan.staging.length ? 'Move selected staging items' : 'Move staging items'}</h2>
      <label>Destination<select className="styled-select" ref={picker} value={destination} onChange={(event) => setDestination(event.target.value)}>
        {plannerStorageTargets(containers, 'all').map((container) => <option key={container.id} value={container.id}>
          {container.name} ({container.size - free(container)}/{container.size})
        </option>)}
        <option value="all">Every container</option>
      </select></label>
      <div className="planner-sort-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={!count}>Move {count} {count === 1 ? 'item' : 'items'}</button>
      </div>
    </form>
  </dialog>, document.body);
}

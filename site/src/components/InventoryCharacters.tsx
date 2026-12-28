import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PlannerCharacter } from '../data/inventoryPlanner';

interface Props {
  characters: PlannerCharacter[];
  active: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}

function DeleteCharacterDialog({ character, opener, onCancel, onConfirm }: {
  character: PlannerCharacter; opener: HTMLElement; onCancel: () => void; onConfirm: () => void;
}) {
  const [step, setStep] = useState(1), dialog = useRef<HTMLDialogElement>(null), cancel = useRef<HTMLButtonElement>(null), title = useId();
  useLayoutEffect(() => {
    const modal = dialog.current!; modal.showModal();
    return () => { modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);
  useLayoutEffect(() => { cancel.current?.focus({ preventScroll: true }); }, [step]);
  return createPortal(<dialog ref={dialog} className="planner-clear-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onCancel(); }} onKeyDown={event => event.stopPropagation()}>
    <h2 id={title}>{step === 1 ? `Delete ${character.name}?` : `Delete all worn items, inventory and banks for ${character.name}?`}</h2>
    <div className="planner-clear-actions">
      <button ref={cancel} type="button" onClick={onCancel}>Cancel</button>
      <button type="button" className="planner-clear-confirm" onClick={() => step === 1 ? setStep(2) : onConfirm()}>
        {step === 1 ? 'Delete character' : 'Confirm deletion'}
      </button>
    </div>
  </dialog>, document.body);
}

function RenameCharacterDialog({ character, opener, onCancel, onRename }: {
  character: PlannerCharacter; opener: HTMLElement; onCancel: () => void; onRename: Props['onRename'];
}) {
  const [name, setName] = useState(character.name), [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), title = useId(), errorId = useId();
  useLayoutEffect(() => {
    const modal = dialog.current!; modal.showModal(); input.current?.focus({ preventScroll: true }); input.current?.select();
    return () => { modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);
  return createPortal(<dialog ref={dialog} className="planner-sort-dialog planner-character-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onCancel(); }} onKeyDown={event => event.stopPropagation()}>
    <form onSubmit={event => {
      event.preventDefault();
      try { onRename(character.id, name); onCancel(); }
      catch (error) { setError(error instanceof Error ? error.message : 'Could not change IGN.'); }
    }}>
      <h2 id={title}>Edit character name</h2>
      <label>IGN<input ref={input} aria-label="Character IGN" value={name} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
        onChange={event => { setName(event.target.value); setError(''); }} /></label>
      {error && <p id={errorId} role="alert">{error}</p>}
      <div className="planner-sort-actions"><button type="button" onClick={onCancel}>Cancel</button><button type="submit">Save</button></div>
    </form>
  </dialog>, document.body);
}

export default function InventoryCharacters({ characters, active, onSelect, onAdd, onRename, onDelete }: Props) {
  const character = characters.find(character => character.id === active)!;
  const [request, setRequest] = useState<{ type: 'rename' | 'delete'; opener: HTMLElement } | null>(null);
  useEffect(() => { setRequest(null); }, [character.id]);
  return <section className="planner-characters" aria-label="Planner characters">
    <div className="planner-character-buttons">
      <button type="button" className="planner-character-add" aria-label="Add character" title="Add character" onClick={onAdd}>
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </button>
      <button type="button" className="planner-character-edit" aria-label="Edit character name" title="Edit character name" onClick={event => setRequest({ type: 'rename', opener: event.currentTarget })}>
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m16 3 5 5M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z" /></svg>
      </button>
      <select className="styled-select planner-character-select" aria-label="Character" aria-controls="planner-character-storage" value={active}
        onChange={event => onSelect(event.target.value)}>
        {characters.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select>
      <button type="button" className="planner-trash-button" aria-label="Delete character" title="Delete character" onClick={event => setRequest({ type: 'delete', opener: event.currentTarget })}>
        <img src="/ui/trash.png" width="33" height="32" alt="" className="planner-trash-normal" draggable={false} />
        <img src="/ui/trash_hover.png" width="33" height="32" alt="" className="planner-trash-hover" draggable={false} />
      </button>
    </div>
    {request?.type === 'rename' && <RenameCharacterDialog character={character} opener={request.opener} onCancel={() => setRequest(null)} onRename={onRename} />}
    {request?.type === 'delete' && <DeleteCharacterDialog character={character} opener={request.opener} onCancel={() => setRequest(null)} onConfirm={() => { onDelete(character.id); setRequest(null); }} />}
  </section>;
}

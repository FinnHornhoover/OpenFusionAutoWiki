import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PlannerCharacterControls, PlannerDialog, PlannerIconButton, PlannerTrashButton } from './PlannerUi';
import { characterName } from '../data/characterName';
import type { PlannerCharacter } from '../data/inventoryPlanner';

interface Props {
  characters: Pick<PlannerCharacter, 'id' | 'name'>[];
  deleteDescription?: string;
  controls?: string;
  active: string;
  onSelect: (id: string) => void;
  onAdd: (copyFrom?: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}

function AddCharacterDialog({ characters, opener, onCancel, onAdd }: {
  characters: Props['characters']; opener: HTMLElement; onCancel: () => void; onAdd: Props['onAdd'];
}) {
  const [source, setSource] = useState(''), [error, setError] = useState('');
  return <PlannerDialog title="Add character" className="planner-character-dialog" opener={opener} onClose={onCancel}>
    <form onSubmit={event => {
      event.preventDefault();
      try { onAdd(source || undefined); onCancel(); }
      catch (error) { setError(error instanceof Error ? error.message : 'Could not add character.'); }
    }}>
      <div className="planner-fields"><label>Copy from<select className="styled-select" aria-label="Copy character from" value={source} onChange={event => { setSource(event.target.value); setError(''); }}>
        <option value="">None — New character</option>
        {characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
      </select></label></div>
      {error && <p role="alert">{error}</p>}
      <div className="planner-sort-actions"><button type="button" onClick={onCancel}>Cancel</button><button type="submit">Add character</button></div>
    </form>
  </PlannerDialog>;
}

function DeleteCharacterDialog({ character, description, opener, onCancel, onConfirm }: {
  character: Pick<PlannerCharacter, 'id' | 'name'>; description?: string; opener: HTMLElement; onCancel: () => void; onConfirm: () => void;
}) {
  const [step, setStep] = useState(1), dialog = useRef<HTMLDialogElement>(null), cancel = useRef<HTMLButtonElement>(null), title = useId();
  useLayoutEffect(() => {
    const modal = dialog.current!; modal.showModal();
    return () => { modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);
  useLayoutEffect(() => { cancel.current?.focus({ preventScroll: true }); }, [step]);
  return createPortal(<dialog ref={dialog} className="planner-clear-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onCancel(); }} onKeyDown={event => event.stopPropagation()}>
    <h2 id={title}>{step === 1 ? `Delete ${character.name}?` : (description ?? `Delete all worn items, inventory and banks for ${character.name}?`)}</h2>
    <div className="planner-clear-actions">
      <button ref={cancel} type="button" onClick={onCancel}>Cancel</button>
      <button type="button" className="planner-clear-confirm" onClick={() => step === 1 ? setStep(2) : onConfirm()}>
        {step === 1 ? 'Delete character' : 'Confirm deletion'}
      </button>
    </div>
  </dialog>, document.body);
}

function RenameCharacterDialog({ character, opener, onCancel, onRename }: {
  character: Pick<PlannerCharacter, 'id' | 'name'>; opener: HTMLElement; onCancel: () => void; onRename: Props['onRename'];
}) {
  const [first, ...last] = character.name.split(' ');
  const [firstName, setFirstName] = useState(first), [lastName, setLastName] = useState(last.join(' ')), [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), title = useId(), errorId = useId();
  useLayoutEffect(() => {
    const modal = dialog.current!; modal.showModal(); input.current?.focus({ preventScroll: true }); input.current?.select();
    return () => { modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);
  return createPortal(<dialog ref={dialog} className="planner-sort-dialog planner-character-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onCancel(); }} onKeyDown={event => event.stopPropagation()}>
    <form onSubmit={event => {
      event.preventDefault();
      try { onRename(character.id, characterName(firstName, lastName)); onCancel(); }
      catch (error) { setError(error instanceof Error ? error.message : 'Could not change IGN.'); }
    }}>
      <h2 id={title}>Edit character name</h2>
      <div className="planner-fields">
        <label>First name<input ref={input} aria-label="Character first name" required maxLength={8} autoComplete="off" value={firstName} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
          onChange={event => { setFirstName(event.target.value); setError(''); }} /></label>
        <label>Last name<input aria-label="Character last name" required maxLength={16} autoComplete="off" value={lastName} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
          onChange={event => { setLastName(event.target.value); setError(''); }} /></label>
      </div>
      {error && <p id={errorId} role="alert">{error}</p>}
      <div className="planner-sort-actions"><button type="button" onClick={onCancel}>Cancel</button><button type="submit" disabled={!firstName.trim() || !lastName.trim()}>Save</button></div>
    </form>
  </dialog>, document.body);
}

export default function InventoryCharacters({ characters, active, onSelect, onAdd, onRename, onDelete, deleteDescription, controls = 'planner-character-storage' }: Props) {
  const character = characters.find(character => character.id === active)!;
  const [request, setRequest] = useState<{ type: 'add' | 'rename' | 'delete'; opener: HTMLElement } | null>(null);
  useEffect(() => { setRequest(null); }, [character.id]);
  return <section className="planner-characters" aria-label="Planner characters">
    <PlannerCharacterControls characters={characters} active={active} onSelect={onSelect} onAdd={event => setRequest({ type: 'add', opener: event.currentTarget })} controls={controls}
      beforeSelect={<PlannerIconButton icon="edit" label="Edit character name" className="planner-character-edit"
        onClick={event => setRequest({ type: 'rename', opener: event.currentTarget })} />}
      afterSelect={<PlannerTrashButton label="Delete character" onClick={event => setRequest({ type: 'delete', opener: event.currentTarget })} />} />
    {request?.type === 'add' && <AddCharacterDialog characters={characters} opener={request.opener} onCancel={() => setRequest(null)} onAdd={onAdd} />}
    {request?.type === 'rename' && <RenameCharacterDialog character={character} opener={request.opener} onCancel={() => setRequest(null)} onRename={onRename} />}
    {request?.type === 'delete' && <DeleteCharacterDialog description={deleteDescription} character={character} opener={request.opener} onCancel={() => setRequest(null)} onConfirm={() => { onDelete(character.id); setRequest(null); }} />}
  </section>;
}

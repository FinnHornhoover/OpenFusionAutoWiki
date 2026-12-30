import { useEffect, useId, useRef, useState } from 'react';
import { PlannerButton } from './PlannerUi';
import { chooseDatabaseFile, databaseFilePickerSupported, forgetDatabaseLocation, inspectDatabaseLocation, rememberDatabaseLocation, reopenDatabaseLocation, watchDatabaseLocation, type DatabaseFileHandle, type DatabaseLocation, type DatabaseSelection } from '../data/databaseLocation';
interface Props {
  build: string;
  label: string;
  disabled?: boolean;
  autoLoad?: boolean;
  remember?: boolean;
  onSelect: (file: File, handle?: DatabaseFileHandle) => Promise<boolean>;
}
/** Shared default for both tools, with the original input retained when file handles aren't supported. */
export default function DatabaseFilePicker({
  build,
  label,
  disabled = false,
  autoLoad = false,
  remember = true,
  onSelect
}: Props) {
  const id = useId(),
    supported = databaseFilePickerSupported();
  const [location, setLocation] = useState<DatabaseLocation | null>(null),
    [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [selected, setSelected] = useState('');
  const [native, setNative] = useState(!supported);
  const alive = useRef(false),
    attempted = useRef(''),
    selection = useRef(0);
  const current = useRef({
    disabled,
    autoLoad,
    remember,
    onSelect
  });
  current.current = {
    disabled,
    autoLoad,
    remember,
    onSelect
  };
  const accept = async (value: DatabaseSelection) => {
    const generation = ++selection.current;
    attempted.current = build;
    setPending(true);
    setError('');
    try {
      const accepted = await current.current.onSelect(value.file, value.handle);
      if (!alive.current || generation !== selection.current) return;
      if (accepted) {
        setSelected(value.file.name);
        if (value.handle && current.current.remember) await rememberDatabaseLocation(build, value.handle);
      }
    } catch (error) {
      if (alive.current) setError(error instanceof Error ? error.message : 'Could not open the database.');
    } finally {
      if (alive.current) setPending(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    setSelected('');
    setError('');
    setLocation(null);
    attempted.current = '';
    let generation = 0;
    const refresh = async () => {
      const version = ++generation,
        result = supported ? await inspectDatabaseLocation(build) : null;
      if (!alive.current || version !== generation) return;
      setLocation(result);
      if (result?.file && current.current.autoLoad && !current.current.disabled && attempted.current !== build) await accept({
        file: result.file,
        handle: result.handle
      });
    };
    void refresh();
    const unwatch = watchDatabaseLocation(build, () => void refresh());
    return () => {
      alive.current = false;
      generation++;
      selection.current++;
      unwatch();
    };
  }, [build, supported]);
  const choose = async () => {
    attempted.current = build;
    const generation = selection.current;
    setPending(true);
    setError('');
    try {
      const value = await chooseDatabaseFile(build);
      if (alive.current && generation === selection.current && value) await accept(value);
    } catch (error) {
      if (alive.current) {
        setError(error instanceof Error ? error.message : 'Use the file chooser to select the database.');
        setNative(true);
      }
    } finally {
      if (alive.current) setPending(false);
    }
  };
  const reopen = async () => {
    attempted.current = build;
    const generation = selection.current;
    setPending(true);
    setError('');
    try {
      const value = await reopenDatabaseLocation(build);
      if (alive.current && generation === selection.current) await accept(value);
    } catch (error) {
      if (alive.current) setError(error instanceof Error ? error.message : 'Choose your database again.');
    } finally {
      if (alive.current) setPending(false);
    }
  };
  return <div className="planner-database-file-picker">
    <span id={id}>{label}</span>
    <div className="planner-database-file-actions" role="group" aria-labelledby={id}>
      {supported && !native && <PlannerButton type="button" disabled={disabled || pending} onClick={() => void choose()}>Choose database…</PlannerButton>}
      <input type="file" hidden={!native} accept=".db,.sqlite,.sqlite3,application/vnd.sqlite3,application/x-sqlite3" aria-label={label} disabled={disabled || pending} onChange={event => {
        const file = event.target.files?.[0];
        if (file) void accept({
          file
        });
        event.target.value = '';
      }} />
      {location && <><PlannerButton type="button" disabled={disabled || pending} onClick={() => void reopen()}>{location.status === 'permission' ? 'Reconnect' : 'Use'} {location.handle.name}</PlannerButton>
        <PlannerButton type="button" title="Forget the remembered database for this build" disabled={disabled || pending} onClick={() => {
          setSelected('');
          void forgetDatabaseLocation(build);
        }}>Forget</PlannerButton></>}
    </div>
    {selected && <small className="planner-database-note">{selected}</small>}
    {location?.status === 'missing' && <small className="planner-database-note">Remembered database unavailable. Choose it again.</small>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

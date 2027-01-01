import { useEffect, useId, useRef, useState } from 'react';
import { PlannerButton } from './PlannerUi';
import { chooseDatabaseFile, databaseFileAccessBlocked, databaseFilePickerSupported, databaseOperationCanceled, forgetDatabaseLocation, inspectDatabaseLocation, rememberDatabaseLocation, reopenDatabaseLocation, watchDatabaseLocation, type DatabaseFileHandle, type DatabaseLocation, type DatabaseSelection } from '../data/databaseLocation';
// Do not repeat a platform-blocked picker on each dialog opening in this session.
const standardPickerBuilds = new Set<string>();
interface Props {
  build: string;
  label: string;
  disabled?: boolean;
  autoLoad?: boolean;
  remember?: boolean;
  onSelect: (file: File, handle?: DatabaseFileHandle) => Promise<boolean>;
}
/** Shared file input for both tools, retaining remembered file handles when supported. */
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
  const [native, setNative] = useState(() => !supported || standardPickerBuilds.has(build));
  const fileInput = useRef<HTMLInputElement>(null);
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
  const pickerFailed = (reason: unknown) => {
    if (databaseOperationCanceled(reason)) return;
    setNative(true);
    if (databaseFileAccessBlocked(reason)) {
      standardPickerBuilds.add(build);
      setLocation(null);
      setError('Your browser blocked direct file access. Select the database again using the file chooser.');
      void forgetDatabaseLocation(build);
    } else setError(reason instanceof Error ? reason.message : 'Select the database again using the file chooser.');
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
        if (value.handle && fileInput.current) {
          try {
            const files = new DataTransfer();
            files.items.add(value.file);
            fileInput.current.files = files.files;
          } catch { /* The selected filename is also displayed below. */ }
        }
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
      if (alive.current) pickerFailed(error);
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
      if (alive.current) pickerFailed(error);
    } finally {
      if (alive.current) setPending(false);
    }
  };
  return <div className="planner-database-file-picker">
    <span id={id}>{label}</span>
    <div className="planner-database-file-actions" role="group" aria-labelledby={id}>
      <input ref={fileInput} type="file" accept=".db,.sqlite,.sqlite3,application/vnd.sqlite3,application/x-sqlite3" aria-label={label} disabled={disabled || pending} onClick={event => {
        if (supported && !native) {
          event.preventDefault();
          void choose();
        }
      }} onChange={event => {
        const file = event.target.files?.[0];
        if (file) void accept({
          file
        });
      }} />
      {location && <>{!native && <PlannerButton type="button" disabled={disabled || pending} onClick={() => void reopen()}>{location.status === 'permission' ? 'Reconnect' : 'Use'} {location.handle.name}</PlannerButton>}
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

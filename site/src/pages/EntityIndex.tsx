import { Link, useParams } from 'react-router-dom';

import ErrorState from '../components/ErrorState';
import PlayerProse from '../content/PlayerProse';
import { ENTITY_TITLES } from '../data/entityTitles';
import type { AreaIndexEntry, CodeIndexEntry, CraftingRecipe, InfectedZoneIndexEntry, InstanceIndexEntry, ItemIndexEntry, ItemSetIndexEntry, MissionIndexEntry, MobIndexEntry, NanoIndexEntry, NpcIndexEntry } from '../data/types';
import { useBuildEntry } from '../data/useBuildEntry';
import { useBuildMeta } from '../data/useBuildMeta';
import { TITLE_SEPARATOR, useDocumentTitle } from '../data/useDocumentTitle';
import { useIndex } from '../data/useIndex';
import AreaIndex from './index/AreaIndex';
import CodeIndex from './index/CodeIndex';
import CraftingIndex from './index/CraftingIndex';
import InfectedZoneIndex from './index/InfectedZoneIndex';
import InstanceIndex from './index/InstanceIndex';
import ItemIndex from './index/ItemIndex';
import ItemSetIndex from './index/ItemSetIndex';
import MissionIndex from './index/MissionIndex';
import MobIndex from './index/MobIndex';
import NanoIndex from './index/NanoIndex';
import NpcIndex from './index/NpcIndex';

export default function EntityIndex() {
  const { build, type } = useParams();
  const entry = useBuildEntry(build);
  const meta = useBuildMeta(build);
  const supported = meta?.builtTypes?.includes(type ?? '') ?? false;
  const { rows, loading, error } = useIndex<CraftingRecipe | MissionIndexEntry | NpcIndexEntry | ItemIndexEntry | ItemSetIndexEntry | CodeIndexEntry | MobIndexEntry | AreaIndexEntry | InstanceIndexEntry | InfectedZoneIndexEntry | NanoIndexEntry>(
    supported ? build : undefined,
    supported ? type : undefined,
  );

  const buildLabel = entry ? entry.displayName : build;
  const heading = ENTITY_TITLES[type ?? ''] ?? type ?? '';
  const buildLink = build ? <Link to={`/${build}`}>{buildLabel}</Link> : buildLabel;
  useDocumentTitle(`${heading}${TITLE_SEPARATOR}${buildLabel ?? ''}`.trim());

  if (!supported || !build || !type) {
    return (
      <section>
        <p className="breadcrumb muted">{buildLink}</p>
        <h1>{heading}</h1>
        <div className="placeholder">
          {heading} aren't normalized yet for this build. Coming in a later phase.
        </div>
      </section>
    );
  }

  const body = (() => {
    if (!build) return null;
    if (error) {
      return (
        <ErrorState
          title={`Couldn't load ${heading}`}
          message="The index file failed to load."
          detail={error}
        />
      );
    }
    if (type === 'missions') {
      return <MissionIndex build={build} rows={(rows ?? []) as MissionIndexEntry[]} loading={loading} />;
    }
    if (type === 'npcs') {
      return <NpcIndex build={build} rows={(rows ?? []) as NpcIndexEntry[]} loading={loading} />;
    }
    if (type === 'items') {
      return <ItemIndex build={build} rows={(rows ?? []) as ItemIndexEntry[]} loading={loading} />;
    }
    if (type === 'item-sets') {
      return <ItemSetIndex build={build} rows={(rows ?? []) as ItemSetIndexEntry[]} loading={loading} />;
    }
    if (type === 'crafting') {
      return <CraftingIndex rows={(rows ?? []) as CraftingRecipe[]} loading={loading} />;
    }
    if (type === 'codes') {
      return <CodeIndex build={build} rows={(rows ?? []) as CodeIndexEntry[]} loading={loading} />;
    }
    if (type === 'monsters') {
      return <MobIndex build={build} rows={(rows ?? []) as MobIndexEntry[]} loading={loading} />;
    }
    if (type === 'areas') {
      return <AreaIndex build={build} rows={(rows ?? []) as AreaIndexEntry[]} loading={loading} />;
    }
    if (type === 'instances') {
      return <InstanceIndex build={build} rows={(rows ?? []) as InstanceIndexEntry[]} loading={loading} />;
    }
    if (type === 'infected-zones') {
      return <InfectedZoneIndex build={build} rows={(rows ?? []) as InfectedZoneIndexEntry[]} loading={loading} />;
    }
    if (type === 'nanos') {
      return <NanoIndex build={build} rows={(rows ?? []) as NanoIndexEntry[]} loading={loading} />;
    }
    return <div className="placeholder">Index renderer for {heading} isn't built yet.</div>;
  })();

  return (
    <PlayerProse build={build} type="listings" route={type} name={heading}>
      {({ prose }) => (
        <section>
          <p className="breadcrumb muted">{buildLink}</p>
          <h1>{heading}</h1>
          {prose}
          {body}
        </section>
      )}
    </PlayerProse>
  );
}

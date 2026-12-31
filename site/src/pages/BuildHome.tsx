import { Link, useParams } from 'react-router-dom';
import { buildPageSubtitle, buildPageTitle, useBuildEntry } from '../data/useBuildEntry';
import { useDocumentTitle } from '../data/useDocumentTitle';

const INFORMATION_LINKS = [
  { type: 'map', label: 'World Map' },
  { type: 'topics', label: 'Topics' },
  { type: 'player-stats', label: 'Player Stats' },
  { type: 'missions', label: 'Missions' },
  { type: 'npcs', label: 'NPCs' },
  { type: 'monsters', label: 'Monsters' },
  { type: 'items', label: 'Items' },
  { type: 'item-sets', label: 'Item Sets' },
  { type: 'codes', label: 'Codes' },
  { type: 'areas', label: 'Areas' },
  { type: 'instances', label: 'Instances' },
  { type: 'infected-zones', label: 'Infected Zones' },
  { type: 'nanos', label: 'Nanos' },
  { type: 'crafting', label: 'Crafting' },
];

const TOOL_LINKS = [
  { type: 'combinations', label: 'Combinations' },
  { type: 'outfits', label: 'Outfit Picker' },
  { type: 'inventory-planner', label: 'Inventory Planner' },
  { type: 'player-editor', label: 'Player Editor' },
];

const NAV_SECTIONS = [
  { id: 'information', label: 'Information', links: INFORMATION_LINKS },
  { id: 'tools', label: 'Tools', links: TOOL_LINKS },
];

export default function BuildHome() {
  const { build } = useParams();
  const entry = useBuildEntry(build);
  useDocumentTitle(entry ? buildPageTitle(entry) : build ?? null);
  if (!build) return null;

  return (
    <section className="build-home-page">
      <h1>{entry ? buildPageTitle(entry) : build}</h1>
      {entry && <p className="build-subtitle muted">{buildPageSubtitle(entry)}</p>}
      {NAV_SECTIONS.map((section) => <section key={section.id} aria-labelledby={`build-${section.id}-title`}>
        <h2 id={`build-${section.id}-title`}>{section.label}</h2>
        <ul className="home-link-list build-nav-list">
          {section.links.filter(({ type }) => type !== 'crafting' || build === 'retrobution').map(({ type, label }) => (
            <li key={type}>
              <Link className="home-link-card" to={`/${build}/${type}`}>
                <span className="home-link-title">{label}</span>
              </Link>
            </li>
          ))}
          {section.id === 'tools' && build === 'retrobution' && <li>
            <a className="home-link-card home-link-card-external" href="https://retrobution-shoplist.pages.dev/" target="_blank" rel="noopener noreferrer">
              <span className="home-link-title">Shoplist</span>
              <svg className="home-link-external-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                <path d="M15 3h6v6M10 14 21 3M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6" />
              </svg>
            </a>
          </li>}
        </ul>
      </section>)}
    </section>
  );
}

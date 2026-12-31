import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Ref } from '../data/types';
import Dropdown from './Dropdown';
import EntityLink from './EntityLink';
import Icon from './Icon';

interface ItemGroup {
  key: string | number;
  title: string;
  href?: string;
  content: ReactNode;
}

/** Shared presentation for grouped item lists on item pages. */
export default function ItemGroupDropdown({ summary, groups, className = '' }: { summary: ReactNode; groups: ItemGroup[]; className?: string }) {
  if (!groups.length) return null;
  return <Dropdown summary={summary} className={`similar-items-dropdown ${className}`} open={groups.length <= 3}>
    <div className="similar-items-wrap">
      <table className="location-table source-table similar-items-table">
        <tbody>{groups.map(group => <tr key={group.key}><td>
          {group.href ? <Link className="similar-items-source-title similar-items-source-link" to={group.href}>{group.title}</Link> : <strong className="similar-items-source-title">{group.title}</strong>}
          <div className="item-group-cards">{group.content}</div>
        </td></tr>)}</tbody>
      </table>
    </div>
  </Dropdown>;
}

export function ItemGroupItem({ entity, current = false, muted = false }: { entity: Ref; current?: boolean; muted?: boolean }) {
  if (!current) return <span className={`item-group-item${muted ? ' similar-items-muted' : ''}`}><EntityLink entity={entity} iconSize={64} /></span>;
  return <span className={`item-group-item similar-items-current entity-link${muted ? ' similar-items-muted' : ''}`} aria-current="page">
    <span className="entity-link-body">
      {entity.icon ? <Icon src={entity.icon} alt={entity.name} size={64} className="icon-item" /> : null}
      <span className="entity-link-name">{entity.name}</span>
    </span>
  </span>;
}

import { TABS, type TabId } from '../lib/tabs';

interface Props {
  active: TabId;
}

/** Tab bar. Each tab is a plain link to its hash, so the browser keeps the tab on refresh. */
export function Tabs({ active }: Props) {
  return (
    <nav className="tabs" role="tablist" aria-label="Sections">
      {TABS.map((t) => (
        <a
          key={t.id}
          href={`#${t.id}`}
          role="tab"
          aria-selected={t.id === active}
          className={`tabs__tab${t.id === active ? ' tabs__tab--active' : ''}`}
        >
          {t.label}
        </a>
      ))}
    </nav>
  );
}

import type { ThemeChoice } from '../lib/theme';
import type { HealthState } from '../lib/useHealth';
import { HealthBadge } from './HealthBadge';
import { ThemeToggle } from './ThemeToggle';

interface Props {
  health: HealthState;
  themeChoice: ThemeChoice;
  onThemeChange: (next: ThemeChoice) => void;
}

export function Header({ health, themeChoice, onThemeChange }: Props) {
  return (
    <header className="topbar">
      <div className="topbar__inner">
        <div className="brand">
          <img src="/favicon.svg" alt="" width={24} height={24} />
          <span>KhmerVox</span>
        </div>
        <div className="topbar__right">
          <HealthBadge state={health} />
          <ThemeToggle choice={themeChoice} onChange={onThemeChange} />
        </div>
      </div>
    </header>
  );
}

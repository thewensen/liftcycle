import { CalendarDays, Footprints, LineChart, Play, RefreshCw, Settings } from 'lucide-react';

export type Tab = 'today' | 'cycle' | 'runs' | 'progress' | 'settings';

const TABS: { id: Tab; label: string; Icon: typeof CalendarDays }[] = [
  { id: 'today', label: 'Today', Icon: CalendarDays },
  { id: 'cycle', label: 'Cycle', Icon: RefreshCw },
  { id: 'runs', label: 'Cardio', Icon: Footprints },
  { id: 'progress', label: 'Progress', Icon: LineChart },
  { id: 'settings', label: 'Settings', Icon: Settings },
];

export function TabBar({ tab, onResume }: { tab: Tab; onResume?: () => void }) {
  return (
    <>
      {onResume && tab !== 'today' && (
        <button type="button" className="resume-pill" onClick={onResume}><Play size={18} aria-hidden />Session in progress · Resume</button>
      )}
      <nav className="tabbar" aria-label="Main">
        <div className="inner">
          {TABS.map(({ id, label, Icon }) => (
            <a key={id} className="tab" href={`#/${id}`} aria-current={tab === id ? 'page' : undefined}>
              <Icon aria-hidden size={24} />{label}
            </a>
          ))}
        </div>
      </nav>
    </>
  );
}

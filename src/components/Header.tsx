import React from 'react';
import { Moon, Sun, Plus } from 'lucide-react';
import { TurtleWatchLogo } from './TurtleWatchLogo';
import { UserRole } from '../types';

export type AppTab = 'participant' | 'dashboard' | 'explainability' | 'integrations' | 'admin';

interface HeaderProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  onNewSession: () => void;
  isDark: boolean;
  setIsDark: (dark: boolean) => void;
  userRole: UserRole;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  onNewSession,
  isDark,
  setIsDark,
  userRole,
}) => {
  const navItemsByRole: Record<UserRole, Array<{ id: AppTab; label: string }>> = {
    participant: [{ id: 'participant', label: 'Assessment' }],
    researcher: [
      { id: 'dashboard', label: 'Registry' },
      { id: 'explainability', label: 'ML & What-If Lab' },
      { id: 'participant', label: 'Assessment' },
      { id: 'integrations', label: 'Hardware' },
    ],
    admin: [
      { id: 'admin', label: 'Admin Console' },
      { id: 'dashboard', label: 'Registry' },
      { id: 'explainability', label: 'ML & What-If Lab' },
      { id: 'integrations', label: 'Hardware' },
    ],
  };

  const navItems = navItemsByRole[userRole];

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#101D16]/95 backdrop-blur-md border-b border-[#DCE5DE] dark:border-[#21382B] transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-8 h-[68px]">
          {/* Zone 1: Single-line Turtle-Watch brand wordmark */}
          <button
            type="button"
            onClick={() =>
              setActiveTab(
                userRole === 'admin'
                  ? 'admin'
                  : userRole === 'researcher'
                    ? 'dashboard'
                    : 'participant'
              )
            }
            className="flex items-center gap-3 shrink-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3E29] rounded-lg"
          >
            <TurtleWatchLogo className="w-9 h-9 shrink-0" />
            <span className="text-xl font-bold tracking-tight text-[#1E3E29] dark:text-white whitespace-nowrap shrink-0">
              Turtle-Watch Studio
            </span>
          </button>

          {/* Zone 2: Clean single-line navigation links scoped by FR-01 Role */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-8 text-[15px] font-medium text-[#53685B] dark:text-slate-300"
          >
            {navItems.map(item => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1.5 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                    isActive
                      ? 'border-[#3F7D35] dark:border-[#34D399] text-[#1E3E29] dark:text-white font-semibold'
                      : 'border-transparent hover:text-[#1E3E29] dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Theme switch + 1 primary action */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark(!isDark)}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label="Toggle theme"
              className="p-2.5 text-[#53685B] hover:text-[#1E3E29] dark:text-slate-400 dark:hover:text-white rounded-xl border border-[#DCE5DE] dark:border-[#21382B] hover:bg-[#F6F8F6] dark:hover:bg-[#172A20] transition-colors"
            >
              {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={onNewSession}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#1E3E29] hover:bg-[#152E1E] dark:bg-[#3F7D35] dark:hover:bg-[#5A9E47] rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>New Session</span>
            </button>
          </div>
        </div>
      </div>

      {/* Mobile navigation strip */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden flex items-center justify-around gap-2 px-4 py-2.5 border-t border-[#DCE5DE] dark:border-[#21382B] bg-white dark:bg-[#101D16] text-sm font-medium text-[#53685B] dark:text-slate-300 overflow-x-auto"
      >
        {navItems.map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`px-2.5 py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
              activeTab === item.id
                ? 'border-[#3F7D35] dark:border-[#34D399] text-[#1E3E29] dark:text-white font-semibold'
                : 'border-transparent'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>
    </header>
  );
};

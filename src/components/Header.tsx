import React from 'react';
import { Moon, Sun, Plus, LogOut, LogIn } from 'lucide-react';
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
  isAuthenticated: boolean;
  onLogout: () => void;
  onOpenSignIn: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  onNewSession,
  isDark,
  setIsDark,
  userRole,
  isAuthenticated,
  onLogout,
  onOpenSignIn,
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
        <div className="flex items-center justify-between gap-2 sm:gap-5 lg:gap-8 h-[68px]">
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
            className="flex min-w-0 items-center gap-2 sm:gap-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3E29] rounded-lg"
          >
            <TurtleWatchLogo className="w-8 h-8 sm:w-9 sm:h-9 shrink-0" />
            <span className="truncate text-base sm:text-xl font-bold tracking-tight text-[#1E3E29] dark:text-white">
              Turtle-Watch Studio
            </span>
          </button>

          {/* Zone 2: Clean single-line navigation links scoped by FR-01 Role */}
          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-6 xl:gap-8 text-[15px] font-medium text-[#53685B] dark:text-slate-300"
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

          {/* Zone 3: Theme switch + Auth control + 1 primary action */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark(!isDark)}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label="Toggle theme"
              className="p-2.5 text-[#53685B] hover:text-[#1E3E29] dark:text-slate-400 dark:hover:text-white rounded-xl border border-[#DCE5DE] dark:border-[#21382B] hover:bg-[#F6F8F6] dark:hover:bg-[#172A20] transition-colors"
            >
              {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            {isAuthenticated ? (
              <button
                type="button"
                onClick={onLogout}
                title="Sign out"
                aria-label="Sign out"
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium text-[#53685B] hover:text-rose-600 dark:text-slate-300 dark:hover:text-rose-400 rounded-xl border border-[#DCE5DE] dark:border-[#21382B] hover:bg-[#F6F8F6] dark:hover:bg-[#172A20] transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="w-4 h-4" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenSignIn}
                aria-label="Choose workspace"
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium text-[#1E3E29] dark:text-[#A7F3D0] rounded-xl border border-[#DCE5DE] dark:border-[#21382B] hover:bg-[#F6F8F6] dark:hover:bg-[#172A20] transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-4 h-4" />
                <span className="hidden sm:inline">Choose Workspace</span>
              </button>
            )}

            <button
              type="button"
              onClick={onNewSession}
              aria-label="New session"
              className="inline-flex items-center gap-2 px-2.5 sm:px-4 py-2.5 text-sm font-semibold text-white bg-[#1E3E29] hover:bg-[#152E1E] dark:bg-[#3F7D35] dark:hover:bg-[#5A9E47] rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">New Session</span>
            </button>
          </div>
        </div>
      </div>

      {/* Mobile navigation strip */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden flex items-center justify-between sm:justify-around gap-1 sm:gap-2 px-3 sm:px-4 py-2.5 border-t border-[#DCE5DE] dark:border-[#21382B] bg-white dark:bg-[#101D16] text-xs leading-5 sm:text-sm font-medium text-[#53685B] dark:text-slate-300 overflow-x-auto"
      >
        {navItems.map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`px-1.5 sm:px-2.5 py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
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

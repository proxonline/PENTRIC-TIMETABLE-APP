import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useThemeMode } from '../services/themeMode';

interface ThemeToggleProps {
  className?: string;
  isDarkOverride?: boolean;
  onToggleOverride?: () => void;
  compact?: boolean;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({
  className = '',
  isDarkOverride,
  onToggleOverride,
  compact = false,
}) => {
  const { isDark: globalIsDark, toggleMode } = useThemeMode();
  const isDark = typeof isDarkOverride === 'boolean' ? isDarkOverride : globalIsDark;
  const handleClick = onToggleOverride || toggleMode;

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-pressed={isDark}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      className={`studio-btn-ghost inline-flex items-center justify-center gap-2 min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer active:scale-95 ${className}`}
    >
      <span className={`w-5 h-5 rounded-lg flex items-center justify-center transition-colors ${isDark ? 'bg-amber-400/15 text-amber-300' : 'bg-indigo-600/10 text-indigo-600'}`}>
        {isDark ? (
          <Sun size={13} className="shrink-0" />
        ) : (
          <Moon size={13} className="shrink-0" />
        )}
      </span>
      {!compact && (
        <span className="hidden sm:inline">
          {isDark ? 'Light' : 'Dark'}
        </span>
      )}
    </button>
  );
};

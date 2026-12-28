import type { ReactElement } from 'react';

interface CoachAvatarProps {
  size?: number;
  className?: string;
}

/**
 * Local fallback robot avatar matching the FUN CODE Indigo/Lavender theme.
 * Swap to `AiRobotIcon` from `@fun-code/ui` once exported by the UI package.
 */
export function CoachAvatar({
  size = 36,
  className = '',
}: CoachAvatarProps): ReactElement {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-2xl bg-fc-primary-soft border border-fc-border ${className}`.trim()}
      style={{ width: size, height: size }}
      aria-label="FUN CODE AI Coach avatar"
    >
      <svg
        width={Math.round(size * 0.68)}
        height={Math.round(size * 0.68)}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <line x1="16" y1="3" x2="16" y2="8" stroke="#6C5CE7" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="16" cy="3" r="2.2" fill="#FFB800" />
        <rect x="6" y="9" width="20" height="16" rx="6" fill="#6C5CE7" />
        <rect x="9" y="13" width="14" height="8" rx="3" fill="#EFEBFD" />
        <circle cx="13" cy="17" r="1.6" fill="#6C5CE7" />
        <circle cx="19" cy="17" r="1.6" fill="#6C5CE7" />
        <path d="M13 20C14.5 21.2 17.5 21.2 19 20" stroke="#6C5CE7" strokeWidth="1.4" strokeLinecap="round" />
        <rect x="3" y="14" width="3" height="6" rx="1.5" fill="#A29BFE" />
        <rect x="26" y="14" width="3" height="6" rx="1.5" fill="#A29BFE" />
      </svg>
    </span>
  );
}

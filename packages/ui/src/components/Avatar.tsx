import { type ReactElement, useState } from 'react';

export type AvatarSize = 'sm' | 'md' | 'lg';
export type AvatarStatus = 'online' | 'busy' | 'offline';

export interface AvatarProps {
  name: string;
  src?: string | null;
  alt?: string;
  size?: AvatarSize;
  status?: AvatarStatus;
  className?: string;
}

const SIZE_CLASSES: Record<AvatarSize, string> = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-9 w-9 text-xs',
  lg: 'h-11 w-11 text-sm',
};

const STATUS_CLASSES: Record<AvatarStatus, string> = {
  online: 'bg-fc-success',
  busy: 'bg-fc-warning',
  offline: 'bg-fc-ink-muted',
};

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  const firstPart = parts[0];
  if (!firstPart) {
    return 'FC';
  }
  const lastPart = parts[parts.length - 1];
  if (parts.length === 1 || !lastPart) {
    return firstPart.slice(0, 2).toUpperCase();
  }
  return `${firstPart.charAt(0)}${lastPart.charAt(0)}`.toUpperCase();
}

export function Avatar({
  name,
  src,
  alt = '',
  size = 'md',
  status,
  className = '',
}: AvatarProps): ReactElement {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const trimmedSrc = src?.trim() ?? '';
  const showImage = trimmedSrc.length > 0 && failedSrc !== trimmedSrc;

  return (
    <span
      className={`relative inline-flex shrink-0 select-none items-center justify-center rounded-full border border-fc-border bg-fc-primary-soft font-display font-bold text-fc-primary ${SIZE_CLASSES[size]} ${className}`.trim()}
    >
      {showImage ? (
        <img
          src={trimmedSrc}
          alt={alt}
          onError={() => {
            setFailedSrc(trimmedSrc);
          }}
          className="h-full w-full rounded-full object-cover"
        />
      ) : (
        <span aria-hidden={alt === '' ? true : undefined}>
          {getInitials(name)}
        </span>
      )}
      {status ? (
        <span
          aria-hidden="true"
          className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-2 ring-fc-card ${STATUS_CLASSES[status]}`}
        />
      ) : null}
    </span>
  );
}

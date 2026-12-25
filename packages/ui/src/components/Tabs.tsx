import {
  createContext,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';

interface TabsContextValue {
  activeValue: string;
  setActiveValue: (value: string) => void;
  baseId: string;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext(): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) {
    throw new Error('Tabs subcomponents must be used within <Tabs>');
  }
  return ctx;
}

export interface TabsProps {
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  children: ReactNode;
  className?: string;
}

export function Tabs({
  defaultValue = '',
  value,
  onValueChange,
  children,
  className = '',
}: TabsProps): ReactElement {
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue);
  const baseId = useId();
  const activeValue = value !== undefined ? value : uncontrolledValue;

  const setActiveValue = useCallback(
    (nextValue: string): void => {
      if (value === undefined) {
        setUncontrolledValue(nextValue);
      }
      onValueChange?.(nextValue);
    },
    [value, onValueChange],
  );

  const contextValue = useMemo<TabsContextValue>(
    () => ({ activeValue, setActiveValue, baseId }),
    [activeValue, setActiveValue, baseId],
  );

  return (
    <TabsContext.Provider value={contextValue}>
      <div className={className}>{children}</div>
    </TabsContext.Provider>
  );
}

export interface TabsListProps {
  children: ReactNode;
  ariaLabel?: string;
  className?: string;
}

export function TabsList({
  children,
  ariaLabel,
  className = '',
}: TabsListProps): ReactElement {
  const listRef = useRef<HTMLDivElement>(null);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const isNavKey =
      event.key === 'ArrowRight' ||
      event.key === 'ArrowLeft' ||
      event.key === 'Home' ||
      event.key === 'End';
    if (!isNavKey) {
      return;
    }

    const list = listRef.current;
    if (!list) {
      return;
    }

    const tabs = Array.from(
      list.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'),
    );
    if (tabs.length === 0) {
      return;
    }

    const currentIndex = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIndex === -1) {
      return;
    }

    event.preventDefault();
    let nextIndex = currentIndex;
    if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1;
    } else {
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      nextIndex = (currentIndex + delta + tabs.length) % tabs.length;
    }

    const target = tabs[nextIndex];
    target?.focus();
    target?.click();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={`inline-flex flex-wrap items-center gap-1 rounded-xl border border-fc-border bg-fc-canvas p-1 ${className}`.trim()}
    >
      {children}
    </div>
  );
}

export interface TabsTriggerProps {
  value: string;
  children: ReactNode;
  disabled?: boolean;
  className?: string;
}

export function TabsTrigger({
  value,
  children,
  disabled = false,
  className = '',
}: TabsTriggerProps): ReactElement {
  const { activeValue, setActiveValue, baseId } = useTabsContext();
  const isSelected = activeValue === value;
  const tabId = `${baseId}-tab-${value}`;
  const panelId = `${baseId}-panel-${value}`;

  return (
    <button
      id={tabId}
      type="button"
      role="tab"
      aria-selected={isSelected}
      aria-controls={panelId}
      tabIndex={isSelected ? 0 : -1}
      disabled={disabled}
      onClick={() => {
        setActiveValue(value);
      }}
      className={`inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 font-display text-xs font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 disabled:pointer-events-none disabled:opacity-50 ${
        isSelected
          ? 'bg-fc-card text-fc-primary shadow-sm'
          : 'text-fc-ink-secondary hover:bg-fc-surface-hover hover:text-fc-ink'
      } ${className}`.trim()}
    >
      {children}
    </button>
  );
}

export interface TabsContentProps {
  value: string;
  children: ReactNode;
  className?: string;
}

export function TabsContent({
  value,
  children,
  className = '',
}: TabsContentProps): ReactElement | null {
  const { activeValue, baseId } = useTabsContext();
  const isSelected = activeValue === value;

  if (!isSelected) {
    return null;
  }

  return (
    <div
      id={`${baseId}-panel-${value}`}
      role="tabpanel"
      aria-labelledby={`${baseId}-tab-${value}`}
      tabIndex={0}
      className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 rounded-xl ${className}`.trim()}
    >
      {children}
    </div>
  );
}

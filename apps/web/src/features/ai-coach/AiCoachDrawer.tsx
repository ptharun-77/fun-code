import { Button } from '@fun-code/ui';
import { X } from 'lucide-react';
import type { ReactElement } from 'react';
import type { AiPolicyLevel, AiTaskMode } from './aiCoach.types';
import { AiCoachPanel } from './AiCoachPanel';

export interface AiCoachDrawerProps {
  open: boolean;
  onClose: () => void;
  problemId?: string;
  taskMode?: AiTaskMode;
  policyLevel?: AiPolicyLevel;
  tenantId?: string;
  accessToken?: string;
}

/**
 * Reusable embeddable AI Coach slide-over Drawer for the IDE workspace.
 */
export function AiCoachDrawer({
  open,
  onClose,
  problemId,
  taskMode,
  policyLevel,
  tenantId,
  accessToken,
}: AiCoachDrawerProps): ReactElement | null {
  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="AI Coach Drawer"
    >
      <div className="flex h-full w-full max-w-lg flex-col bg-fc-canvas p-3 shadow-2xl">
        <div className="mb-2 flex items-center justify-end">
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            aria-label="Close AI Coach"
          >
            <X className="h-4 w-4" />
            Close
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          <AiCoachPanel
            problemId={problemId}
            taskMode={taskMode}
            policyLevel={policyLevel}
            tenantId={tenantId}
            accessToken={accessToken}
            compact
          />
        </div>
      </div>
    </div>
  );
}

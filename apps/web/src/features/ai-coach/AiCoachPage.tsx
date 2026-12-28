import type { ReactElement } from 'react';
import type { AiPolicyLevel, AiTaskMode } from './aiCoach.types';
import { AiCoachPanel } from './AiCoachPanel';

export interface AiCoachPageProps {
  problemId?: string;
  taskMode?: AiTaskMode;
  policyLevel?: AiPolicyLevel;
  tenantId?: string;
  accessToken?: string;
}

export function AiCoachPage(props: AiCoachPageProps): ReactElement {
  return (
    <main className="min-h-screen bg-fc-canvas p-4 md:p-6">
      <div className="mx-auto max-w-6xl">
        <AiCoachPanel {...props} />
      </div>
    </main>
  );
}

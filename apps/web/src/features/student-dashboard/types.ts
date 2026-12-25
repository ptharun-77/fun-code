import type {
  Assignment,
  Certificate,
  Contest,
  Submission,
} from '@fun-code/contracts';

export interface StudentDashboardData {
  assignments?: readonly Assignment[];
  submissions?: readonly Submission[];
  contests?: readonly Contest[];
  certificates?: readonly Certificate[];
  skills?: readonly string[];
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

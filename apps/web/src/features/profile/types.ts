import type {
  ActivityEvent,
  Certificate,
  GrowthEvent,
  ProgrammingLanguage,
  SkillSnapshot,
  StudentProfile,
  Submission,
} from '@fun-code/contracts';

export interface PlacementReadinessCategory {
  id:
    | 'dsa'
    | 'core_cs'
    | 'languages'
    | 'assessments'
    | 'projects'
    | 'interviews'
    | 'communication';
  label: string;
  score?: number;
  evidenceSummary?: string;
  gapSummary?: string;
}

export interface StudentBadge {
  id: string;
  title: string;
  description: string;
  earnedAt: string;
}

export interface Student360Data {
  studentProfile?: StudentProfile | null;
  skillSnapshot?: SkillSnapshot | null;
  submissions?: readonly Submission[];
  activityEvents?: readonly ActivityEvent[];
  growthEvents?: readonly GrowthEvent[];
  certificates?: readonly Certificate[];
  badges?: readonly StudentBadge[];
  placementCategories?: readonly PlacementReadinessCategory[];
  globalRank?: number | null;
  contestRating?: number | null;
  problemsSolved?: number | null;
  githubUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  learningGoals?: readonly string[];
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export interface ProfileUpdateInput {
  displayName: string;
  rollNumber?: string;
  department?: string;
  batch?: string;
  graduationYear?: number;
  preferredLanguage?: ProgrammingLanguage;
  bio?: string;
  learningGoals?: string;
  githubUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
}

export interface NotificationPreferences {
  assignments: boolean;
  contests: boolean;
  aiMentor: boolean;
  announcements: boolean;
  inAppChannel: boolean;
  emailChannel: boolean;
}

export interface PrivacySettings {
  publicProfile: boolean;
  leaderboardVisible: boolean;
}

export interface SettingsCallbacks {
  initialProfile?: Partial<ProfileUpdateInput>;
  initialNotifications?: Partial<NotificationPreferences>;
  initialPrivacy?: Partial<PrivacySettings>;
  onSaveProfile?: (values: ProfileUpdateInput) => Promise<void>;
  onSaveNotifications?: (values: NotificationPreferences) => Promise<void>;
  onSavePrivacy?: (values: PrivacySettings) => Promise<void>;
  onRequestDataExport?: () => Promise<void>;
  onRequestAccountDeletion?: () => Promise<void>;
}

import { ProgrammingLanguage } from '@fun-code/contracts';
import {
  Button,
  Card,
  Input,
  PageHeader,
  Select,
  Switch,
} from '@fun-code/ui';
import {
  AlertCircle,
  Download,
  Lock,
  LogOut,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { type FormEvent, type ReactElement, useState } from 'react';
import { AppShell } from '../../components/layout';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { revokeUserSessions } from './profileApi';
import type {
  NotificationPreferences,
  PrivacySettings,
  SettingsCallbacks,
} from './types';

export type SettingsPageProps = SettingsCallbacks;

const LANGUAGE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: ProgrammingLanguage.PYTHON, label: 'Python' },
  { value: ProgrammingLanguage.JAVASCRIPT, label: 'JavaScript' },
  { value: ProgrammingLanguage.TYPESCRIPT, label: 'TypeScript' },
  { value: ProgrammingLanguage.CPP, label: 'C++' },
  { value: ProgrammingLanguage.JAVA, label: 'Java' },
];

const LANGUAGE_MAP: Readonly<Record<string, ProgrammingLanguage>> = {
  [ProgrammingLanguage.PYTHON]: ProgrammingLanguage.PYTHON,
  [ProgrammingLanguage.JAVASCRIPT]: ProgrammingLanguage.JAVASCRIPT,
  [ProgrammingLanguage.TYPESCRIPT]: ProgrammingLanguage.TYPESCRIPT,
  [ProgrammingLanguage.CPP]: ProgrammingLanguage.CPP,
  [ProgrammingLanguage.JAVA]: ProgrammingLanguage.JAVA,
};

export function SettingsContent({
  initialProfile,
  initialNotifications,
  initialPrivacy,
  onSaveProfile,
  onSaveNotifications,
  onSavePrivacy,
  onRequestDataExport,
  onRequestAccountDeletion,
}: SettingsPageProps): ReactElement {
  const { firebaseUser, user } = useAuth();
  const { success: toastSuccess, error: toastError } = useToast();

  // Profile form state
  const [displayName, setDisplayName] = useState(
    initialProfile?.displayName ?? user?.displayName ?? '',
  );
  const [rollNumber, setRollNumber] = useState(initialProfile?.rollNumber ?? '');
  const [department, setDepartment] = useState(initialProfile?.department ?? '');
  const [batch, setBatch] = useState(initialProfile?.batch ?? '');
  const [graduationYear, setGraduationYear] = useState(
    initialProfile?.graduationYear ? String(initialProfile.graduationYear) : '',
  );
  const [preferredLanguage, setPreferredLanguage] = useState<ProgrammingLanguage>(
    initialProfile?.preferredLanguage ?? ProgrammingLanguage.PYTHON,
  );
  const [bio, setBio] = useState(initialProfile?.bio ?? '');
  const [learningGoals, setLearningGoals] = useState(
    initialProfile?.learningGoals ?? '',
  );
  const [githubUrl, setGithubUrl] = useState(initialProfile?.githubUrl ?? '');
  const [linkedinUrl, setLinkedinUrl] = useState(
    initialProfile?.linkedinUrl ?? '',
  );
  const [portfolioUrl, setPortfolioUrl] = useState(
    initialProfile?.portfolioUrl ?? '',
  );
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);

  // Notification preferences state
  const [notifications, setNotifications] = useState<NotificationPreferences>({
    assignments: initialNotifications?.assignments ?? true,
    contests: initialNotifications?.contests ?? true,
    aiMentor: initialNotifications?.aiMentor ?? true,
    announcements: initialNotifications?.announcements ?? true,
    inAppChannel: initialNotifications?.inAppChannel ?? true,
    emailChannel: initialNotifications?.emailChannel ?? false,
  });
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifNotice, setNotifNotice] = useState<string | null>(null);

  // Privacy settings state (SRS §7.6)
  const [privacy, setPrivacy] = useState<PrivacySettings>({
    publicProfile: initialPrivacy?.publicProfile ?? false,
    leaderboardVisible: initialPrivacy?.leaderboardVisible ?? true,
  });
  const [privacySaving, setPrivacySaving] = useState(false);
  const [privacyNotice, setPrivacyNotice] = useState<string | null>(null);

  // Session revocation & data rights state
  const [revokingSessions, setRevokingSessions] = useState(false);
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);
  const [dataNotice, setDataNotice] = useState<string | null>(null);

  const handleProfileSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setProfileError(null);
    setProfileNotice(null);

    if (displayName.trim().length < 2) {
      setProfileError('Full name must be at least 2 characters.');
      return;
    }

    if (graduationYear.trim()) {
      const yr = Number(graduationYear.trim());
      if (!Number.isInteger(yr) || yr < 1990 || yr > 2100) {
        setProfileError('Enter a valid graduation year (1990–2100).');
        return;
      }
    }

    if (!onSaveProfile) {
      setProfileNotice(
        'Profile persistence endpoint is not yet connected on the backend API. Changes were not saved.',
      );
      return;
    }

    setProfileSaving(true);
    try {
      await onSaveProfile({
        displayName: displayName.trim(),
        rollNumber: rollNumber.trim() || undefined,
        department: department.trim() || undefined,
        batch: batch.trim() || undefined,
        graduationYear: graduationYear.trim()
          ? Number(graduationYear.trim())
          : undefined,
        preferredLanguage,
        bio: bio.trim() || undefined,
        learningGoals: learningGoals.trim() || undefined,
        githubUrl: githubUrl.trim() || undefined,
        linkedinUrl: linkedinUrl.trim() || undefined,
        portfolioUrl: portfolioUrl.trim() || undefined,
      });
      toastSuccess('Profile updated', 'Your academic profile has been saved.');
    } catch (err: unknown) {
      setProfileError(
        err instanceof Error ? err.message : 'Unable to save profile.',
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const handleSaveNotifications = async (): Promise<void> => {
    setNotifNotice(null);
    if (!onSaveNotifications) {
      setNotifNotice(
        'Notification preferences API is not yet connected on the backend. Changes were not persisted.',
      );
      return;
    }
    setNotifSaving(true);
    try {
      await onSaveNotifications(notifications);
      toastSuccess(
        'Preferences saved',
        'Notification preferences updated.',
      );
    } catch (err: unknown) {
      toastError(
        'Save failed',
        err instanceof Error
          ? err.message
          : 'Unable to save notification preferences.',
      );
    } finally {
      setNotifSaving(false);
    }
  };

  const handleSavePrivacy = async (): Promise<void> => {
    setPrivacyNotice(null);
    if (!onSavePrivacy) {
      setPrivacyNotice(
        'Privacy visibility endpoint is not yet connected on the backend. Changes were not persisted.',
      );
      return;
    }
    setPrivacySaving(true);
    try {
      await onSavePrivacy(privacy);
      toastSuccess('Privacy updated', 'Visibility preferences saved.');
    } catch (err: unknown) {
      toastError(
        'Save failed',
        err instanceof Error ? err.message : 'Unable to save privacy settings.',
      );
    } finally {
      setPrivacySaving(false);
    }
  };

  const handleRevokeSessions = async (): Promise<void> => {
    setSessionMessage(null);
    if (!firebaseUser) {
      setSessionMessage('Sign in first to revoke active refresh tokens.');
      return;
    }
    setRevokingSessions(true);
    try {
      const token = await firebaseUser.getIdToken();
      await revokeUserSessions(token);
      setSessionMessage(
        'All refresh tokens have been revoked. Other sessions will be required to sign in again.',
      );
      toastSuccess('Sessions revoked', 'All refresh tokens invalidated.');
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to revoke sessions.';
      setSessionMessage(message);
      toastError('Revocation failed', message);
    } finally {
      setRevokingSessions(false);
    }
  };

  const handleDataExport = async (): Promise<void> => {
    setDataNotice(null);
    if (!onRequestDataExport) {
      setDataNotice(
        'Self-service data export endpoint is not yet connected on the backend API.',
      );
      return;
    }
    await onRequestDataExport();
  };

  const handleDeletionRequest = async (): Promise<void> => {
    setDataNotice(null);
    if (!onRequestAccountDeletion) {
      setDataNotice(
        'Account deletion / anonymization endpoint is not yet connected. Contact your institution administrator.',
      );
      return;
    }
    await onRequestAccountDeletion();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Account & Workspace Settings"
        description="Manage your academic profile, notification channels, privacy visibility, and session security."
      />

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Profile Editing Card */}
        <Card className="p-6 lg:col-span-7">
          <h2 className="font-display text-lg font-bold text-fc-ink">
            Profile &amp; Academic Details
          </h2>
          <p className="mt-1 text-xs text-fc-ink-secondary">
            Keep your academic cohort metadata and portfolio links accurate.
          </p>

          {profileError ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-fc-danger"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{profileError}</span>
            </div>
          ) : null}

          {profileNotice ? (
            <div
              role="status"
              className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
            >
              {profileNotice}
            </div>
          ) : null}

          <form
            noValidate
            onSubmit={(e) => {
              void handleProfileSubmit(e);
            }}
            className="mt-5 space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Full name"
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                }}
              />
              <Input
                label="Roll / Register number"
                placeholder="e.g., 23CS1042"
                value={rollNumber}
                onChange={(e) => {
                  setRollNumber(e.target.value);
                }}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Input
                label="Department"
                placeholder="Computer Science"
                value={department}
                onChange={(e) => {
                  setDepartment(e.target.value);
                }}
              />
              <Input
                label="Batch / Section"
                placeholder="2026-A"
                value={batch}
                onChange={(e) => {
                  setBatch(e.target.value);
                }}
              />
              <Input
                label="Graduation year"
                type="number"
                placeholder="2027"
                value={graduationYear}
                onChange={(e) => {
                  setGraduationYear(e.target.value);
                }}
              />
            </div>

            <Select
              label="Preferred programming language"
              value={preferredLanguage}
              options={LANGUAGE_OPTIONS}
              onChange={(e) => {
                const next = LANGUAGE_MAP[e.target.value];
                if (next) {
                  setPreferredLanguage(next);
                }
              }}
            />

            <div className="space-y-1.5">
              <label
                htmlFor="settings-bio"
                className="block text-xs font-semibold tracking-tight text-fc-ink-secondary"
              >
                Bio
              </label>
              <textarea
                id="settings-bio"
                rows={3}
                value={bio}
                onChange={(e) => {
                  setBio(e.target.value);
                }}
                placeholder="Tell mentors and peers about your coding interests..."
                className="w-full rounded-xl border border-fc-border bg-fc-card p-3 text-sm text-fc-ink focus:border-fc-primary focus:outline-none focus:ring-2 focus:ring-fc-primary/20"
              />
            </div>

            <Input
              label="Learning goals"
              placeholder="e.g., Master graphs, dynamic programming, and system design"
              value={learningGoals}
              onChange={(e) => {
                setLearningGoals(e.target.value);
              }}
            />

            <div className="grid gap-4 sm:grid-cols-3">
              <Input
                label="GitHub URL"
                type="url"
                placeholder="https://github.com/username"
                value={githubUrl}
                onChange={(e) => {
                  setGithubUrl(e.target.value);
                }}
              />
              <Input
                label="LinkedIn URL"
                type="url"
                placeholder="https://linkedin.com/in/username"
                value={linkedinUrl}
                onChange={(e) => {
                  setLinkedinUrl(e.target.value);
                }}
              />
              <Input
                label="Portfolio URL"
                type="url"
                placeholder="https://portfolio.dev"
                value={portfolioUrl}
                onChange={(e) => {
                  setPortfolioUrl(e.target.value);
                }}
              />
            </div>

            <div className="flex justify-end pt-1">
              <Button type="submit" isLoading={profileSaving}>
                Save Profile Changes
              </Button>
            </div>
          </form>
        </Card>

        {/* Right Column: Notifications, Privacy, Sessions & Integrity Notice */}
        <div className="space-y-6 lg:col-span-5">
          <Card className="space-y-4 p-6">
            <div>
              <h2 className="font-display text-base font-bold text-fc-ink">
                Notification Preferences
              </h2>
              <p className="text-xs text-fc-ink-secondary">
                Choose which categories and delivery channels you receive.
              </p>
            </div>

            {notifNotice ? (
              <div
                role="status"
                className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
              >
                {notifNotice}
              </div>
            ) : null}

            <div className="space-y-3">
              <Switch
                label="Assignment deadlines & feedback"
                checked={notifications.assignments}
                onCheckedChange={(checked) => {
                  setNotifications((prev) => ({ ...prev, assignments: checked }));
                }}
              />
              <Switch
                label="Contests & rated rounds"
                checked={notifications.contests}
                onCheckedChange={(checked) => {
                  setNotifications((prev) => ({ ...prev, contests: checked }));
                }}
              />
              <Switch
                label="AI Mentor & guidance updates"
                checked={notifications.aiMentor}
                onCheckedChange={(checked) => {
                  setNotifications((prev) => ({ ...prev, aiMentor: checked }));
                }}
              />
              <Switch
                label="Campus announcements"
                checked={notifications.announcements}
                onCheckedChange={(checked) => {
                  setNotifications((prev) => ({ ...prev, announcements: checked }));
                }}
              />
            </div>

            <div className="space-y-3 border-t border-fc-border pt-3">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fc-ink-muted">
                Delivery Channels
              </p>
              <Switch
                label="In-app notifications"
                checked={notifications.inAppChannel}
                onCheckedChange={(checked) => {
                  setNotifications((prev) => ({ ...prev, inAppChannel: checked }));
                }}
              />
              <Switch
                label="Email notifications"
                checked={notifications.emailChannel}
                onCheckedChange={(checked) => {
                  setNotifications((prev) => ({ ...prev, emailChannel: checked }));
                }}
              />
            </div>

            <Button
              variant="secondary"
              size="sm"
              isLoading={notifSaving}
              onClick={() => {
                void handleSaveNotifications();
              }}
            >
              Save Notification Preferences
            </Button>
          </Card>

          <Card className="space-y-4 p-6">
            <div className="flex items-center gap-2">
              <Lock aria-hidden="true" className="h-4 w-4 text-fc-primary" />
              <h2 className="font-display text-base font-bold text-fc-ink">
                Privacy Controls
              </h2>
            </div>

            {privacyNotice ? (
              <div
                role="status"
                className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
              >
                {privacyNotice}
              </div>
            ) : null}

            <div className="space-y-3">
              <Switch
                label="Public profile visibility"
                description="Allow verified peers to view your Student 360 summary."
                checked={privacy.publicProfile}
                onCheckedChange={(checked) => {
                  setPrivacy((prev) => ({ ...prev, publicProfile: checked }));
                }}
              />
              <Switch
                label="Leaderboard participation"
                description="Display your handle and score on cohort leaderboards."
                checked={privacy.leaderboardVisible}
                onCheckedChange={(checked) => {
                  setPrivacy((prev) => ({
                    ...prev,
                    leaderboardVisible: checked,
                  }));
                }}
              />
            </div>

            <Button
              variant="secondary"
              size="sm"
              isLoading={privacySaving}
              onClick={() => {
                void handleSavePrivacy();
              }}
            >
              Save Privacy Settings
            </Button>
          </Card>

          {/* Session Security & Data / Integrity Transparency */}
          <Card className="space-y-4 p-6">
            <div className="flex items-center gap-2">
              <ShieldCheck
                aria-hidden="true"
                className="h-4 w-4 text-fc-primary"
              />
              <h2 className="font-display text-base font-bold text-fc-ink">
                Security, Data Export &amp; Transparency
              </h2>
            </div>

            <p className="text-xs leading-relaxed text-fc-ink-secondary">
              FUN CODE collects only in-editor paste size buckets and permitted
              learning signals—never raw clipboard contents or activity outside
              your coding workspace.
            </p>

            {sessionMessage ? (
              <div
                role="status"
                className="rounded-xl border border-fc-border bg-fc-canvas p-3 text-xs text-fc-ink"
              >
                {sessionMessage}
              </div>
            ) : null}

            {dataNotice ? (
              <div
                role="status"
                className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
              >
                {dataNotice}
              </div>
            ) : null}

            <div className="flex flex-col gap-2.5">
              <Button
                variant="secondary"
                size="sm"
                isLoading={revokingSessions}
                leftIcon={<LogOut aria-hidden="true" className="h-3.5 w-3.5" />}
                onClick={() => {
                  void handleRevokeSessions();
                }}
              >
                Revoke All Active Sessions
              </Button>
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<Download aria-hidden="true" className="h-3.5 w-3.5" />}
                onClick={() => {
                  void handleDataExport();
                }}
              >
                Request Data Export
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-fc-danger hover:bg-red-50"
                leftIcon={<Trash2 aria-hidden="true" className="h-3.5 w-3.5" />}
                onClick={() => {
                  void handleDeletionRequest();
                }}
              >
                Request Account Deletion / Correction
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage(props: SettingsPageProps): ReactElement {
  return (
    <AppShell topNavTitle="Settings" topNavSubtitle="Account & Privacy">
      <SettingsContent {...props} />
    </AppShell>
  );
}

export default SettingsPage;

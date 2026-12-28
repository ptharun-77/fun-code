import { Role } from '@fun-code/contracts';
import type { ReactElement } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { RosterImportPage } from '../features/admin/RosterImportPage';
import { MentorDashboardPage } from '../features/mentor/MentorDashboardPage';
import {
  isGlobalAdminRole,
  resolveActiveTenantIdForRoles,
} from '../lib/apiClient';

export function AdminUsersRouteView(): ReactElement {
  const { user, memberships } = useAuth();
  const isAdminOrCoordinator =
    isGlobalAdminRole(user) ||
    resolveActiveTenantIdForRoles(user, memberships, [
      Role.COLLEGE_ADMIN,
      Role.COLLEGE_COORDINATOR,
    ]) !== null;

  if (isAdminOrCoordinator) {
    return <RosterImportPage />;
  }

  return <MentorDashboardPage />;
}

export default AdminUsersRouteView;

import { AccountStatus } from '@fun-code/contracts';
import { FirebaseError } from 'firebase/app';
import type { AuthErrorState } from '../../contexts/AuthContext';

const FIREBASE_ERROR_MESSAGES: Record<string, string> = {
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/user-disabled': 'This account has been disabled. Contact your administrator.',
  'auth/user-not-found': 'Invalid email or password.',
  'auth/wrong-password': 'Invalid email or password.',
  'auth/invalid-credential': 'Invalid email or password.',
  'auth/email-already-in-use': 'An account with this email already exists.',
  'auth/weak-password': 'Password must be at least 8 characters.',
  'auth/too-many-requests':
    'Too many attempts. Please wait a moment and try again.',
  'auth/network-request-failed':
    'Network error. Check your connection and try again.',
  'auth/operation-not-allowed':
    'Email/password authentication is currently disabled.',
  'auth/popup-closed-by-user':
    'Google sign-in was closed before completing. Please try again.',
  'auth/popup-blocked':
    'Your browser blocked the sign-in popup. Allow popups for this site and try again.',
  'auth/cancelled-popup-request':
    'Google sign-in was cancelled because another sign-in request started.',
  'auth/account-exists-with-different-credential':
    'An account already exists with this email using a different sign-in method.',
};

export function formatFirebaseAuthError(error: unknown): string {
  if (error instanceof FirebaseError) {
    return (
      FIREBASE_ERROR_MESSAGES[error.code] ??
      'Authentication failed. Please check your credentials and try again.'
    );
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  return 'An unexpected authentication error occurred.';
}

export function formatBackendAuthError(error: AuthErrorState): string {
  switch (error.code) {
    case 'USER_NOT_FOUND':
      return 'Your Firebase account is signed in, but your FUN CODE workspace profile has not been provisioned yet. Ask your administrator or accept a cohort invitation, then retry.';
    case 'AUTH_UNAUTHORIZED':
      return 'Your session could not be verified by the backend. Please sign in again.';
    case 'AUTH_FORBIDDEN':
      return 'Your account does not currently have active workspace access.';
    case 'NETWORK_ERROR':
      return 'Unable to reach the FUN CODE API to load your profile. Check your connection and retry.';
    default:
      return error.message || 'Unable to verify your workspace profile.';
  }
}

export function formatAccountStatusError(status: AccountStatus): {
  title: string;
  message: string;
} {
  switch (status) {
    case AccountStatus.SUSPENDED:
      return {
        title: 'Account suspended',
        message:
          'Your FUN CODE account is currently suspended. Contact your institution administrator for assistance.',
      };
    case AccountStatus.LOCKED:
      return {
        title: 'Account locked',
        message:
          'Your FUN CODE account is temporarily locked. Contact your institution administrator or support to restore access.',
      };
    case AccountStatus.INVITED:
      return {
        title: 'Invitation pending activation',
        message:
          'Your FUN CODE account is still in invited status and has not been activated yet.',
      };
    case AccountStatus.DELETED:
      return {
        title: 'Account unavailable',
        message:
          'This FUN CODE account is no longer active. Contact your administrator if you believe this is an error.',
      };
    default:
      return {
        title: 'Workspace access restricted',
        message:
          'Your FUN CODE account does not currently have active workspace access.',
      };
  }
}

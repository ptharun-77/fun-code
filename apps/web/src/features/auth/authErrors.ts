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

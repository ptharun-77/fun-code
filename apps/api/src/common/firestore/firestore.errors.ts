export class TenantIsolationError extends Error {
  public readonly code = 'TENANT_ISOLATION_VIOLATION';

  constructor(message: string) {
    super(message);
    this.name = 'TenantIsolationError';
  }
}

export class EntityNotFoundError extends Error {
  public readonly code = 'ENTITY_NOT_FOUND';

  constructor(collectionName: string, id: string) {
    super(`Document "${id}" was not found in "${collectionName}"`);
    this.name = 'EntityNotFoundError';
  }
}

export class InvalidCursorError extends Error {
  public readonly code = 'INVALID_CURSOR';

  constructor(message = 'Pagination cursor is malformed or invalid') {
    super(message);
    this.name = 'InvalidCursorError';
  }
}

export class FirestoreNotConfiguredError extends Error {
  public readonly code = 'FIRESTORE_NOT_CONFIGURED';

  constructor() {
    super(
      'Firebase project ID is not configured; cannot initialize Firestore client',
    );
    this.name = 'FirestoreNotConfiguredError';
  }
}

import { AccountStatus, Role } from '@fun-code/contracts';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as admin from 'firebase-admin';
import { FirestoreService } from '../../../common/firestore/firestore.service';
import type { AppRequest } from '../../../common/types/request-context';
import { FirebaseAdminService } from '../../../firebase/firebase-admin.service';
import {
  ALLOW_UNPROVISIONED_AUTH_KEY,
  IS_PUBLIC_KEY,
  OPTIONAL_AUTH_KEY,
} from '../decorators/auth.decorators';

interface UserDocumentData {
  email?: string;
  displayName?: string;
  status?: AccountStatus;
  globalRole?: Role;
  defaultTenantId?: string;
}

@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly firebaseAdmin: FirebaseAdminService,
    private readonly firestore: FirestoreService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const isOptionalAuth = this.reflector.getAllAndOverride<boolean>(
      OPTIONAL_AUTH_KEY,
      [context.getHandler(), context.getClass()],
    );

    const request = context.switchToHttp().getRequest<AppRequest>();
    const token = this.extractBearerToken(request.header('authorization'));

    if (!token) {
      if (isOptionalAuth) {
        return true;
      }
      throw new UnauthorizedException({
        code: 'AUTH_TOKEN_MISSING',
        message: 'Bearer authentication token is required',
      });
    }

    const app = this.firebaseAdmin.getApp();
    if (!app) {
      throw new ServiceUnavailableException({
        code: 'FIREBASE_AUTH_UNAVAILABLE',
        message: 'Authentication provider is not configured',
      });
    }

    let decoded: admin.auth.DecodedIdToken;
    try {
      decoded = await admin.auth(app).verifyIdToken(token, true);
    } catch (error: unknown) {
      const code =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof error.code === 'string'
          ? error.code
          : 'AUTH_TOKEN_INVALID';

      throw new UnauthorizedException({
        code:
          code === 'auth/id-token-revoked'
            ? 'AUTH_TOKEN_REVOKED'
            : 'AUTH_TOKEN_INVALID',
        message:
          code === 'auth/id-token-revoked'
            ? 'Authentication token has been revoked'
            : 'Invalid or expired authentication token',
      });
    }

    const allowUnprovisioned = this.reflector.getAllAndOverride<boolean>(
      ALLOW_UNPROVISIONED_AUTH_KEY,
      [context.getHandler(), context.getClass()],
    );

    const userSnap = await this.firestore
      .collection('users')
      .doc(decoded.uid)
      .get();

    if (!userSnap.exists) {
      if (allowUnprovisioned) {
        request.auth = {
          uid: decoded.uid,
          email: decoded.email ?? '',
          displayName: decoded.email ?? decoded.uid,
          accountStatus: AccountStatus.INVITED,
          emailVerified: decoded.email_verified === true,
          isProvisioned: false,
        };
        return true;
      }
      throw new UnauthorizedException({
        code: 'USER_NOT_FOUND',
        message: 'Authenticated user profile does not exist',
      });
    }

    const userData = userSnap.data() as UserDocumentData | undefined;
    const status = userData?.status ?? AccountStatus.ACTIVE;

    if (
      status === AccountStatus.SUSPENDED ||
      status === AccountStatus.LOCKED ||
      status === AccountStatus.DELETED
    ) {
      throw new ForbiddenException({
        code: `ACCOUNT_${status}`,
        message: `Account access denied because status is ${status}`,
      });
    }

    request.auth = {
      uid: decoded.uid,
      email: userData?.email ?? decoded.email ?? '',
      displayName: userData?.displayName ?? decoded.email ?? decoded.uid,
      accountStatus: status,
      emailVerified: decoded.email_verified === true,
      isProvisioned: true,
      globalRole: userData?.globalRole,
      defaultTenantId: userData?.defaultTenantId,
    };

    return true;
  }

  private extractBearerToken(headerValue: string | undefined): string | null {
    if (!headerValue) {
      return null;
    }
    const [scheme, token] = headerValue.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token?.trim()) {
      return null;
    }
    return token.trim();
  }
}

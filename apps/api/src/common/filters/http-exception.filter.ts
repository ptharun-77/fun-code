import type { ApiErrorEnvelope } from '@fun-code/contracts';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ZodError } from 'zod';
import {
  EntityNotFoundError,
  FirestoreNotConfiguredError,
  InvalidCursorError,
  TenantIsolationError,
} from '../firestore/firestore.errors';
import type { AppRequest } from '../types/request-context';

interface HttpErrorPayload {
  code?: string;
  message?: string | string[];
  details?: Record<string, unknown>;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<AppRequest>();
    const requestId = request.requestId || 'unknown';

    const { status, body } = this.normalizeException(exception, requestId);

    if (status >= 500) {
      this.logger.error(
        JSON.stringify({
          requestId,
          code: body.code,
          status,
          message:
            exception instanceof Error ? exception.message : 'Internal error',
        }),
      );
    }

    response.status(status).json(body);
  }

  private normalizeException(
    exception: unknown,
    requestId: string,
  ): { status: number; body: ApiErrorEnvelope } {
    if (exception instanceof ZodError) {
      return {
        status: HttpStatus.BAD_REQUEST,
        body: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: {
            issues: exception.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
              code: issue.code,
            })),
          },
          requestId,
        },
      };
    }

    if (exception instanceof TenantIsolationError) {
      return {
        status: HttpStatus.FORBIDDEN,
        body: {
          code: exception.code,
          message: exception.message,
          details: {},
          requestId,
        },
      };
    }

    if (exception instanceof EntityNotFoundError) {
      return {
        status: HttpStatus.NOT_FOUND,
        body: {
          code: exception.code,
          message: exception.message,
          details: {},
          requestId,
        },
      };
    }

    if (exception instanceof InvalidCursorError) {
      return {
        status: HttpStatus.BAD_REQUEST,
        body: {
          code: exception.code,
          message: exception.message,
          details: {},
          requestId,
        },
      };
    }

    if (exception instanceof FirestoreNotConfiguredError) {
      return {
        status: HttpStatus.SERVICE_UNAVAILABLE,
        body: {
          code: exception.code,
          message: 'Database service is not configured',
          details: {},
          requestId,
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const raw = exception.getResponse();

      if (typeof raw === 'string') {
        return {
          status,
          body: {
            code: this.defaultCodeForStatus(status),
            message: raw,
            details: {},
            requestId,
          },
        };
      }

      const payload = raw as HttpErrorPayload;
      const message = Array.isArray(payload.message)
        ? payload.message.join('; ')
        : (payload.message ?? exception.message);

      return {
        status,
        body: {
          code: payload.code ?? this.defaultCodeForStatus(status),
          message,
          details: payload.details ?? {},
          requestId,
        },
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal error occurred',
        details: {},
        requestId,
      },
    };
  }

  private defaultCodeForStatus(status: number): string {
    switch (status) {
      case 400:
        return 'BAD_REQUEST';
      case 401:
        return 'UNAUTHORIZED';
      case 403:
        return 'FORBIDDEN';
      case 404:
        return 'NOT_FOUND';
      case 409:
        return 'CONFLICT';
      case 429:
        return 'RATE_LIMIT_EXCEEDED';
      default:
        return status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'HTTP_ERROR';
    }
  }
}

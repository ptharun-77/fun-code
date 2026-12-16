import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { AppRequest } from '../types/request-context';

const SAFE_REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{8,128}$/;

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: AppRequest, res: Response, next: NextFunction): void {
    const incomingHeader =
      req.header('x-request-id') ?? req.header('x-correlation-id');
    const requestId =
      incomingHeader && SAFE_REQUEST_ID_PATTERN.test(incomingHeader)
        ? incomingHeader
        : randomUUID();

    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startedAt = Date.now();
    res.on('finish', () => {
      const logEntry = {
        level: res.statusCode >= 500 ? 'error' : 'info',
        timestamp: new Date().toISOString(),
        requestId,
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
        actorId: req.auth?.uid,
        tenantId: req.tenantContext?.tenantId,
      };
      console.info(JSON.stringify(logEntry));
    });

    next();
  }
}

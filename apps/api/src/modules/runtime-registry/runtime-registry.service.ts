import { type LanguageRuntimeConfig, Role } from '@fun-code/contracts';
import {
  languageRuntimeConfigSchema,
  type LanguageRuntimeConfigInput,
  type UpdateRuntimeStatusInput,
} from '@fun-code/validation';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreNotConfiguredError } from '../../common/firestore/firestore.errors';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type { VerifiedAuthContext } from '../../common/types/request-context';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { DEFAULT_LANGUAGE_RUNTIMES } from './default-runtimes';

export interface PublicRuntimeMetadata {
  languageId: string;
  displayName: string;
  version: string;
  memoryMb: number;
  timeoutMs: number;
  enabled: boolean;
  starterTemplate: string;
}

@Injectable()
export class RuntimeRegistryService {
  private readonly logger = new Logger(RuntimeRegistryService.name);
  private readonly collectionName = 'languageRuntimes';
  private readonly localRegistry = new Map<string, LanguageRuntimeConfig>(
    Object.entries(DEFAULT_LANGUAGE_RUNTIMES),
  );

  constructor(
    private readonly firestore: FirestoreService,
    private readonly auditLogService: AuditLogService,
  ) {}

  toPublicMetadata(runtime: LanguageRuntimeConfig): PublicRuntimeMetadata {
    return {
      languageId: runtime.languageId,
      displayName: runtime.displayName,
      version: runtime.version,
      memoryMb: runtime.memoryMb,
      timeoutMs: runtime.timeoutMs,
      enabled: runtime.enabled,
      starterTemplate: runtime.starterTemplate,
    };
  }

  async listRuntimes(options?: {
    includeDisabled?: boolean;
  }): Promise<LanguageRuntimeConfig[]> {
    const merged = new Map<string, LanguageRuntimeConfig>(this.localRegistry);

    try {
      const snap = await this.firestore.collection(this.collectionName).get();
      for (const docSnap of snap.docs) {
        const parsed = this.parseFirestoreRuntime(docSnap.data());
        if (parsed) {
          merged.set(parsed.languageId, parsed);
          this.localRegistry.set(parsed.languageId, parsed);
        }
      }
    } catch (error: unknown) {
      if (!(error instanceof FirestoreNotConfiguredError)) {
        this.logger.warn(
          `Failed loading runtimes from Firestore; serving cached registry: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      }
    }

    const includeDisabled = options?.includeDisabled ?? false;
    return Array.from(merged.values())
      .filter((runtime) => includeDisabled || runtime.enabled)
      .sort((a, b) => a.languageId.localeCompare(b.languageId));
  }

  async getRuntime(languageId: string): Promise<LanguageRuntimeConfig> {
    const normalizedId = languageId.trim();
    if (!normalizedId || normalizedId.includes('/')) {
      throw new NotFoundException({
        code: 'RUNTIME_NOT_FOUND',
        message: `Language runtime "${languageId}" was not found`,
      });
    }

    try {
      const snap = await this.firestore
        .collection(this.collectionName)
        .doc(normalizedId)
        .get();
      if (snap.exists) {
        const parsed = this.parseFirestoreRuntime(snap.data());
        if (parsed) {
          this.localRegistry.set(parsed.languageId, parsed);
          return parsed;
        }
      }
    } catch (error: unknown) {
      if (!(error instanceof FirestoreNotConfiguredError)) {
        this.logger.warn(
          `Failed reading runtime "${normalizedId}" from Firestore: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      }
    }

    const local = this.localRegistry.get(normalizedId);
    if (!local) {
      throw new NotFoundException({
        code: 'RUNTIME_NOT_FOUND',
        message: `Language runtime "${normalizedId}" was not found`,
      });
    }
    return local;
  }

  async getEnabledRuntimeOrThrow(
    languageId: string,
  ): Promise<LanguageRuntimeConfig> {
    const runtime = await this.getRuntime(languageId);
    if (!runtime.enabled) {
      throw new BadRequestException({
        code: 'RUNTIME_DISABLED',
        message: `Language runtime "${runtime.languageId}" is currently disabled`,
      });
    }
    return runtime;
  }

  async registerRuntime(
    actor: VerifiedAuthContext,
    input: LanguageRuntimeConfigInput,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<LanguageRuntimeConfig> {
    const validated = languageRuntimeConfigSchema.parse(input);
    this.localRegistry.set(validated.languageId, validated);

    await this.persistRuntimeIfConfigured(validated);
    await this.recordAuditIfConfigured({
      tenantId: 'global',
      actorId: actor.uid,
      actorRole: actor.globalRole ?? Role.PLATFORM_ADMIN,
      action: 'RUNTIME_REGISTERED',
      targetType: 'languageRuntime',
      targetId: validated.languageId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        version: validated.version,
        dockerImage: validated.dockerImage,
        enabled: validated.enabled,
        timeoutMs: validated.timeoutMs,
        memoryMb: validated.memoryMb,
      },
    });

    return validated;
  }

  async updateRuntimeStatus(
    languageId: string,
    actor: VerifiedAuthContext,
    input: UpdateRuntimeStatusInput,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<LanguageRuntimeConfig> {
    const existing = await this.getRuntime(languageId);
    const updated: LanguageRuntimeConfig = {
      ...existing,
      enabled: input.enabled,
    };

    this.localRegistry.set(updated.languageId, updated);
    await this.persistRuntimeIfConfigured(updated);

    await this.recordAuditIfConfigured({
      tenantId: 'global',
      actorId: actor.uid,
      actorRole: actor.globalRole ?? Role.PLATFORM_ADMIN,
      action: 'RUNTIME_STATUS_CHANGED',
      targetType: 'languageRuntime',
      targetId: updated.languageId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        previousEnabled: existing.enabled,
        enabled: updated.enabled,
        reason: input.reason,
      },
    });

    return updated;
  }

  private parseFirestoreRuntime(
    raw: Record<string, unknown> | undefined,
  ): LanguageRuntimeConfig | null {
    if (!raw) {
      return null;
    }

    const candidate: Record<string, unknown> = {
      languageId: raw['languageId'],
      displayName: raw['displayName'],
      version: raw['version'],
      dockerImage: raw['dockerImage'],
      compileCmd: raw['compileCmd'] ?? null,
      runCmd: raw['runCmd'],
      cpuLimit: raw['cpuLimit'],
      memoryMb: raw['memoryMb'],
      timeoutMs: raw['timeoutMs'],
      enabled: raw['enabled'],
      starterTemplate: raw['starterTemplate'],
    };

    const parsed = languageRuntimeConfigSchema.safeParse(candidate);
    return parsed.success ? parsed.data : null;
  }

  private async persistRuntimeIfConfigured(
    runtime: LanguageRuntimeConfig,
  ): Promise<void> {
    try {
      const serverTs = this.firestore.serverTimestamp();
      await this.firestore
        .collection(this.collectionName)
        .doc(runtime.languageId)
        .set(
          {
            ...runtime,
            updatedAt: serverTs,
            createdAt: serverTs,
          },
          { merge: true },
        );
    } catch (error: unknown) {
      if (!(error instanceof FirestoreNotConfiguredError)) {
        throw error;
      }
    }
  }

  private async recordAuditIfConfigured(
    input: Parameters<AuditLogService['record']>[0],
  ): Promise<void> {
    try {
      await this.auditLogService.record(input);
    } catch (error: unknown) {
      if (!(error instanceof FirestoreNotConfiguredError)) {
        throw error;
      }
    }
  }
}

import {
  AcademicEntityStatus,
  AccountStatus,
  type AcademicYear,
  type Batch,
  type Campus,
  type Department,
  type MentorAssignment,
  MentorAssignmentScope,
  type Program,
  Role,
  type Section,
  type StudentRecord,
  type StudentTransferHistory,
  TenantStatus,
} from '@fun-code/contracts';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type * as admin from 'firebase-admin';
import { randomUUID } from 'node:crypto';
import {
  EntityNotFoundError,
  TenantIsolationError,
} from '../../common/firestore/firestore.errors';
import { FirestoreService } from '../../common/firestore/firestore.service';

export type AcademicSubcollection =
  | 'campuses'
  | 'departments'
  | 'programs'
  | 'academicYears'
  | 'batches'
  | 'sections';

export interface AcademicTenantEntity {
  id: string;
  tenantId: string;
  status?: AcademicEntityStatus;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class AcademicsRepository {
  constructor(
    @Inject(FirestoreService) private readonly firestore: FirestoreService,
  ) {}

  private assertTenantId(tenantId: string): string {
    const trimmed = tenantId.trim();
    if (!trimmed || trimmed.includes('/')) {
      throw new TenantIsolationError(
        'A valid non-empty tenantId is required for academics operations',
      );
    }
    return trimmed;
  }

  private assertDocId(collectionName: string, id: string): string {
    const trimmed = id.trim();
    if (!trimmed || trimmed.includes('/')) {
      throw new EntityNotFoundError(collectionName, id);
    }
    return trimmed;
  }

  private tenantDoc(tenantId: string): admin.firestore.DocumentReference {
    return this.firestore
      .collection('tenants')
      .doc(this.assertTenantId(tenantId));
  }

  private subCol(
    tenantId: string,
    subcollection: string,
  ): admin.firestore.CollectionReference {
    return this.tenantDoc(tenantId).collection(subcollection);
  }

  private stripUndefined(
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      if (v !== undefined) {
        out[k] = v;
      }
    }
    return out;
  }

  private mapEntity(
    tenantId: string,
    collectionName: string,
    snap: admin.firestore.DocumentSnapshot,
  ): Record<string, unknown> {
    const data = snap.data();
    if (!data) {
      throw new EntityNotFoundError(collectionName, snap.id);
    }
    if (data['tenantId'] !== tenantId) {
      throw new TenantIsolationError(
        `Cross-tenant access denied for "tenants/${tenantId}/${collectionName}/${snap.id}"`,
      );
    }
    return {
      ...data,
      id: snap.id,
      tenantId,
      createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
    };
  }

  async assertActiveTenant(tenantId: string): Promise<void> {
    const validTenantId = this.assertTenantId(tenantId);
    const snap = await this.tenantDoc(validTenantId).get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'TENANT_NOT_FOUND',
        message: `Tenant "${validTenantId}" does not exist`,
      });
    }
    const data = snap.data();
    const rawStatus: unknown = data?.['status'];
    const activeStatus: string = TenantStatus.ACTIVE;
    const statusStr =
      typeof rawStatus === 'string' ? rawStatus : activeStatus;
    if (statusStr !== activeStatus) {
      throw new ForbiddenException({
        code: `TENANT_${statusStr}`,
        message: `Academic mutations are blocked because tenant "${validTenantId}" is ${statusStr}`,
      });
    }
  }

  async listAcademicEntities<T extends AcademicTenantEntity>(
    tenantId: string,
    subcollection: AcademicSubcollection,
  ): Promise<T[]> {
    const validTenantId = this.assertTenantId(tenantId);
    const snap = await this.subCol(validTenantId, subcollection).get();
    return snap.docs.map(
      (doc) => this.mapEntity(validTenantId, subcollection, doc) as unknown as T,
    );
  }

  async findAcademicEntityById<T extends AcademicTenantEntity>(
    tenantId: string,
    subcollection: AcademicSubcollection,
    id: string,
  ): Promise<T | null> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocId(subcollection, id);
    const snap = await this.subCol(validTenantId, subcollection)
      .doc(validId)
      .get();
    if (!snap.exists) {
      return null;
    }
    return this.mapEntity(validTenantId, subcollection, snap) as unknown as T;
  }

  async assertActiveParentEntity<T extends AcademicTenantEntity>(
    tenantId: string,
    subcollection: AcademicSubcollection,
    id: string,
    label: string,
  ): Promise<T> {
    const entity = await this.findAcademicEntityById<T>(
      tenantId,
      subcollection,
      id,
    );
    if (!entity) {
      throw new NotFoundException({
        code: 'PARENT_ENTITY_NOT_FOUND',
        message: `${label} "${id}" does not exist in tenant "${tenantId}"`,
      });
    }
    if (entity.status !== AcademicEntityStatus.ACTIVE) {
      throw new BadRequestException({
        code: 'PARENT_ENTITY_INACTIVE',
        message: `${label} "${id}" is not ACTIVE`,
      });
    }
    return entity;
  }

  async createAcademicEntity<T extends AcademicTenantEntity>(
    tenantId: string,
    subcollection: AcademicSubcollection,
    input: Omit<T, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>,
    uniqueCode?: string,
  ): Promise<T> {
    const validTenantId = this.assertTenantId(tenantId);
    const col = this.subCol(validTenantId, subcollection);

    if (uniqueCode) {
      const existing = await col
        .where('code', '==', uniqueCode)
        .limit(1)
        .get();
      if (existing.docs.length > 0) {
        throw new ConflictException({
          code: 'ACADEMIC_CODE_CONFLICT',
          message: `${subcollection} with code "${uniqueCode}" already exists in tenant "${validTenantId}"`,
        });
      }
    }

    const docRef = col.doc();
    const now = this.firestore.serverTimestamp();
    const payload = this.stripUndefined({
      ...(input as Record<string, unknown>),
      id: docRef.id,
      tenantId: validTenantId,
      createdAt: now,
      updatedAt: now,
    });

    await docRef.set(payload);
    const created = await docRef.get();
    return this.mapEntity(validTenantId, subcollection, created) as unknown as T;
  }

  async updateAcademicEntity<T extends AcademicTenantEntity>(
    tenantId: string,
    subcollection: AcademicSubcollection,
    id: string,
    patch: Partial<Omit<T, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<T> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocId(subcollection, id);
    const docRef = this.subCol(validTenantId, subcollection).doc(validId);
    const sanitized = this.stripUndefined(patch);

    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new EntityNotFoundError(subcollection, validId);
      }
      const data = snap.data();
      if (data?.['tenantId'] !== validTenantId) {
        throw new TenantIsolationError(
          `Cross-tenant access denied for "tenants/${validTenantId}/${subcollection}/${validId}"`,
        );
      }
      tx.update(docRef, {
        ...sanitized,
        updatedAt: this.firestore.serverTimestamp(),
      });
    });

    const updated = await docRef.get();
    return this.mapEntity(validTenantId, subcollection, updated) as unknown as T;
  }

  async findStudentRecord(
    tenantId: string,
    studentId: string,
  ): Promise<StudentRecord | null> {
    const validTenantId = this.assertTenantId(tenantId);
    const validStudentId = this.assertDocId('students', studentId);
    const snap = await this.subCol(validTenantId, 'students')
      .doc(validStudentId)
      .get();
    if (snap.exists) {
      return this.mapEntity(
        validTenantId,
        'students',
        snap,
      ) as unknown as StudentRecord;
    }

    // Fallback to student membership if student record wasn't materialized yet
    const memberSnap = await this.subCol(validTenantId, 'memberships')
      .doc(validStudentId)
      .get();
    if (!memberSnap.exists) {
      return null;
    }
    const memberData = memberSnap.data() as Record<string, unknown>;
    if (memberData['role'] !== Role.STUDENT) {
      return null;
    }
    return {
      id: validStudentId,
      tenantId: validTenantId,
      userId: validStudentId,
      registerNo:
        typeof memberData['registerNo'] === 'string'
          ? memberData['registerNo']
          : validStudentId,
      email: typeof memberData['email'] === 'string' ? memberData['email'] : '',
      displayName:
        typeof memberData['displayName'] === 'string'
          ? memberData['displayName']
          : validStudentId,
      batchId:
        typeof memberData['batch'] === 'string'
          ? memberData['batch']
          : undefined,
      sectionId:
        typeof memberData['section'] === 'string'
          ? memberData['section']
          : undefined,
      status:
        (memberData['status'] as AccountStatus | undefined) ??
        AccountStatus.ACTIVE,
      createdAt: this.firestore.normalizeTimestamp(memberData['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(memberData['updatedAt']),
    };
  }

  async transferStudentTransaction(
    tenantId: string,
    student: StudentRecord,
    params: {
      toBatchId: string;
      toSectionId?: string;
      reason: string;
      transferredBy: string;
    },
  ): Promise<{ student: StudentRecord; history: StudentTransferHistory }> {
    const validTenantId = this.assertTenantId(tenantId);
    const studentRef = this.subCol(validTenantId, 'students').doc(student.id);
    const membershipRef = this.subCol(validTenantId, 'memberships').doc(
      student.id,
    );
    const transferRef = studentRef.collection('transfers').doc();
    const transferredAt = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    await this.firestore.runTransaction(async (tx) => {
      const [studentSnap, membershipSnap] = await Promise.all([
        tx.get(studentRef),
        tx.get(membershipRef),
      ]);

      const nextStudentBase: Record<string, unknown> = {
        ...(studentSnap.exists ? (studentSnap.data() ?? {}) : {}),
        id: student.id,
        tenantId: validTenantId,
        userId: student.userId,
        registerNo: student.registerNo,
        email: student.email,
        displayName: student.displayName,
        campusId: student.campusId,
        departmentId: student.departmentId,
        programId: student.programId,
        academicYearId: student.academicYearId,
        batchId: params.toBatchId,
        status: student.status,
        createdAt: studentSnap.exists
          ? (studentSnap.data()?.['createdAt'] ?? serverTs)
          : serverTs,
        updatedAt: serverTs,
      };
      if (params.toSectionId !== undefined) {
        nextStudentBase['sectionId'] = params.toSectionId;
      } else {
        delete nextStudentBase['sectionId'];
      }
      const nextStudentPayload = this.stripUndefined(nextStudentBase);

      tx.set(studentRef, nextStudentPayload);

      if (membershipSnap.exists) {
        const nextMembership: Record<string, unknown> = {
          ...(membershipSnap.data() ?? {}),
          batch: params.toBatchId,
          updatedAt: serverTs,
        };
        if (params.toSectionId !== undefined) {
          nextMembership['section'] = params.toSectionId;
        } else {
          delete nextMembership['section'];
        }
        tx.set(membershipRef, nextMembership);
      }

      // Immutable append-only transfer history entry
      tx.set(
        transferRef,
        this.stripUndefined({
          id: transferRef.id,
          tenantId: validTenantId,
          studentId: student.id,
          fromBatchId: student.batchId,
          toBatchId: params.toBatchId,
          fromSectionId: student.sectionId,
          toSectionId: params.toSectionId,
          reason: params.reason,
          transferredBy: params.transferredBy,
          transferredAt,
          createdAt: serverTs,
          updatedAt: serverTs,
        }),
      );
    });

    const [updatedStudentSnap, historySnap] = await Promise.all([
      studentRef.get(),
      transferRef.get(),
    ]);

    return {
      student: this.mapEntity(
        validTenantId,
        'students',
        updatedStudentSnap,
      ) as unknown as StudentRecord,
      history: this.mapEntity(
        validTenantId,
        'transfers',
        historySnap,
      ) as unknown as StudentTransferHistory,
    };
  }

  async listStudentTransfers(
    tenantId: string,
    studentId: string,
  ): Promise<StudentTransferHistory[]> {
    const validTenantId = this.assertTenantId(tenantId);
    const validStudentId = this.assertDocId('students', studentId);
    const snap = await this.subCol(validTenantId, 'students')
      .doc(validStudentId)
      .collection('transfers')
      .orderBy('transferredAt', 'desc')
      .get();

    return snap.docs.map(
      (doc) =>
        this.mapEntity(
          validTenantId,
          'transfers',
          doc,
        ) as unknown as StudentTransferHistory,
    );
  }

  async getActiveMembership(
    tenantId: string,
    userId: string,
  ): Promise<{ role: Role; status: AccountStatus } | null> {
    const validTenantId = this.assertTenantId(tenantId);
    const validUid = this.assertDocId('memberships', userId);
    const snap = await this.subCol(validTenantId, 'memberships')
      .doc(validUid)
      .get();
    if (!snap.exists) {
      return null;
    }
    const data = snap.data() as Record<string, unknown>;
    if (data['status'] !== AccountStatus.ACTIVE) {
      return null;
    }
    const role = Object.values(Role).find((r) => r === data['role']);
    if (!role) {
      return null;
    }
    return { role, status: AccountStatus.ACTIVE };
  }

  async createMentorAssignment(
    tenantId: string,
    input: {
      mentorUid: string;
      scopeType: MentorAssignmentScope;
      targetId: string;
      assignedBy: string;
    },
  ): Promise<MentorAssignment> {
    const validTenantId = this.assertTenantId(tenantId);
    const col = this.subCol(validTenantId, 'mentorAssignments');

    const existingSnap = await col
      .where('mentorUid', '==', input.mentorUid)
      .where('scopeType', '==', input.scopeType)
      .where('targetId', '==', input.targetId)
      .where('active', '==', true)
      .limit(1)
      .get();

    if (existingSnap.docs[0]?.exists) {
      return this.mapEntity(
        validTenantId,
        'mentorAssignments',
        existingSnap.docs[0],
      ) as unknown as MentorAssignment;
    }

    const docRef = col.doc();
    const serverTs = this.firestore.serverTimestamp();
    await docRef.set({
      id: docRef.id,
      tenantId: validTenantId,
      mentorUid: input.mentorUid,
      scopeType: input.scopeType,
      targetId: input.targetId,
      active: true,
      assignedBy: input.assignedBy,
      createdAt: serverTs,
      updatedAt: serverTs,
    });

    const snap = await docRef.get();
    return this.mapEntity(
      validTenantId,
      'mentorAssignments',
      snap,
    ) as unknown as MentorAssignment;
  }

  async endMentorAssignment(
    tenantId: string,
    assignmentId: string,
    endedBy: string,
  ): Promise<MentorAssignment> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocId('mentorAssignments', assignmentId);
    const docRef = this.subCol(validTenantId, 'mentorAssignments').doc(validId);
    const endedAt = new Date().toISOString();

    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new EntityNotFoundError('mentorAssignments', validId);
      }
      const data = snap.data();
      if (data?.['tenantId'] !== validTenantId) {
        throw new TenantIsolationError(
          `Cross-tenant access denied for "tenants/${validTenantId}/mentorAssignments/${validId}"`,
        );
      }
      tx.update(docRef, {
        active: false,
        endedBy,
        endedAt,
        updatedAt: this.firestore.serverTimestamp(),
      });
    });

    const updated = await docRef.get();
    return this.mapEntity(
      validTenantId,
      'mentorAssignments',
      updated,
    ) as unknown as MentorAssignment;
  }

  async listMentorAssignments(
    tenantId: string,
    filters: {
      mentorUid?: string;
      scopeType?: MentorAssignmentScope;
      targetId?: string;
      activeOnly?: boolean;
    },
  ): Promise<MentorAssignment[]> {
    const validTenantId = this.assertTenantId(tenantId);
    let query: admin.firestore.Query = this.subCol(
      validTenantId,
      'mentorAssignments',
    );
    if (filters.mentorUid) {
      query = query.where('mentorUid', '==', filters.mentorUid);
    }
    if (filters.scopeType) {
      query = query.where('scopeType', '==', filters.scopeType);
    }
    if (filters.targetId) {
      query = query.where('targetId', '==', filters.targetId);
    }
    if (filters.activeOnly) {
      query = query.where('active', '==', true);
    }

    const snap = await query.get();
    return snap.docs.map(
      (doc) =>
        this.mapEntity(
          validTenantId,
          'mentorAssignments',
          doc,
        ) as unknown as MentorAssignment,
    );
  }

  async getExistingRosterIdentifiers(
    tenantId: string,
  ): Promise<{ emails: Set<string>; registerNos: Set<string> }> {
    const validTenantId = this.assertTenantId(tenantId);
    const [studentsSnap, membershipsSnap] = await Promise.all([
      this.subCol(validTenantId, 'students').get(),
      this.subCol(validTenantId, 'memberships').get(),
    ]);

    const emails = new Set<string>();
    const registerNos = new Set<string>();

    for (const doc of studentsSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      if (typeof data['email'] === 'string' && data['email'].trim()) {
        emails.add(data['email'].trim().toLowerCase());
      }
      if (typeof data['registerNo'] === 'string' && data['registerNo'].trim()) {
        registerNos.add(data['registerNo'].trim().toLowerCase());
      }
    }

    for (const doc of membershipsSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      if (typeof data['email'] === 'string' && data['email'].trim()) {
        emails.add(data['email'].trim().toLowerCase());
      }
      if (typeof data['registerNo'] === 'string' && data['registerNo'].trim()) {
        registerNos.add(data['registerNo'].trim().toLowerCase());
      }
    }

    return { emails, registerNos };
  }

  async claimOrGetQueuedImport(
    tenantId: string,
    input: {
      importId: string;
      actorId: string;
      idempotencyKey: string;
      payloadHash: string;
      jobId: string;
      fileName: string;
      byteSize: number;
      totalRows: number;
    },
  ): Promise<{
    alreadyExisted: boolean;
    claimToken?: string;
    record: Record<string, unknown>;
  }> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocId('rosterImports', input.importId);
    const globalRef = this.firestore.collection('rosterImports').doc(validId);
    const tenantRef = this.subCol(validTenantId, 'rosterImports').doc(validId);
    const serverTs = this.firestore.serverTimestamp();
    const claimToken = randomUUID();

    return this.firestore.runTransaction(async (tx) => {
      const [tenantSnap, globalSnap] = await Promise.all([
        tx.get(tenantRef),
        tx.get(globalRef),
      ]);

      const existingSnap = tenantSnap.exists
        ? tenantSnap
        : globalSnap.exists
          ? globalSnap
          : null;

      if (existingSnap) {
        const existing = existingSnap.data() ?? {};
        if (existing['tenantId'] !== validTenantId) {
          throw new TenantIsolationError(
            `Cross-tenant access denied for roster import "${validId}"`,
          );
        }
        if (
          typeof existing['payloadHash'] === 'string' &&
          existing['payloadHash'] !== input.payloadHash
        ) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_KEY_CONFLICT',
            message:
              'Idempotency-Key was previously used with a different request payload',
          });
        }
        if (existing['status'] === 'RESERVING') {
          throw new ConflictException({
            code: 'IDEMPOTENCY_IN_PROGRESS',
            message:
              'A request with this Idempotency-Key is currently in progress',
          });
        }
        return {
          alreadyExisted: true,
          record: existing,
        };
      }

      const record = {
        id: validId,
        tenantId: validTenantId,
        actorId: input.actorId,
        idempotencyKey: input.idempotencyKey,
        payloadHash: input.payloadHash,
        claimToken,
        jobId: input.jobId,
        fileName: input.fileName,
        byteSize: input.byteSize,
        totalRows: input.totalRows,
        status: 'RESERVING',
        createdAt: serverTs,
        updatedAt: serverTs,
      };

      tx.set(globalRef, record);
      tx.set(tenantRef, record);

      return {
        alreadyExisted: false,
        claimToken,
        record,
      };
    });
  }

  async finalizeQueuedImport(
    tenantId: string,
    importId: string,
    jobId: string,
    claimToken: string,
  ): Promise<void> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocId('rosterImports', importId);
    const globalRef = this.firestore.collection('rosterImports').doc(validId);
    const tenantRef = this.subCol(validTenantId, 'rosterImports').doc(validId);
    const serverTs = this.firestore.serverTimestamp();

    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(tenantRef);
      const data = snap.data() ?? {};
      if (snap.exists && data['claimToken'] === claimToken) {
        const patch = {
          jobId,
          status: 'QUEUED',
          updatedAt: serverTs,
        };
        tx.set(globalRef, patch, { merge: true });
        tx.set(tenantRef, patch, { merge: true });
      }
    });
  }

  async releaseQueuedImportReservation(
    tenantId: string,
    importId: string,
    claimToken: string,
  ): Promise<void> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocId('rosterImports', importId);
    const globalRef = this.firestore.collection('rosterImports').doc(validId);
    const tenantRef = this.subCol(validTenantId, 'rosterImports').doc(validId);

    await this.firestore.runTransaction(async (tx) => {
      const [tenantSnap, globalSnap] = await Promise.all([
        tx.get(tenantRef),
        tx.get(globalRef),
      ]);
      const data = tenantSnap.data() ?? globalSnap.data() ?? {};
      if (
        (tenantSnap.exists || globalSnap.exists) &&
        data['status'] === 'RESERVING' &&
        data['claimToken'] === claimToken
      ) {
        tx.delete(tenantRef);
        tx.delete(globalRef);
      }
    });
  }

  async updateQueuedImportJobId(
    tenantId: string,
    importId: string,
    jobId: string,
  ): Promise<void> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocId('rosterImports', importId);
    const patch = {
      jobId,
      updatedAt: this.firestore.serverTimestamp(),
    };
    await Promise.all([
      this.firestore
        .collection('rosterImports')
        .doc(validId)
        .set(patch, { merge: true }),
      this.subCol(validTenantId, 'rosterImports')
        .doc(validId)
        .set(patch, { merge: true }),
    ]);
  }

  async recordQueuedImport(
    tenantId: string,
    input: {
      importId: string;
      actorId: string;
      idempotencyKey: string;
      fileName: string;
      byteSize: number;
      totalRows: number;
    },
  ): Promise<void> {
    const validTenantId = this.assertTenantId(tenantId);
    const serverTs = this.firestore.serverTimestamp();
    const record = {
      id: input.importId,
      tenantId: validTenantId,
      actorId: input.actorId,
      idempotencyKey: input.idempotencyKey,
      fileName: input.fileName,
      byteSize: input.byteSize,
      totalRows: input.totalRows,
      status: 'QUEUED',
      createdAt: serverTs,
      updatedAt: serverTs,
    };

    await Promise.all([
      this.firestore.collection('rosterImports').doc(input.importId).set(record),
      this.subCol(validTenantId, 'rosterImports')
        .doc(input.importId)
        .set(record),
    ]);
  }

  async findImportRecord(
    tenantId: string,
    importId: string,
  ): Promise<Record<string, unknown> | null> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocId('rosterImports', importId);
    const tenantSnap = await this.subCol(validTenantId, 'rosterImports')
      .doc(validId)
      .get();
    if (tenantSnap.exists) {
      return tenantSnap.data() as Record<string, unknown>;
    }
    const globalSnap = await this.firestore
      .collection('rosterImports')
      .doc(validId)
      .get();
    if (!globalSnap.exists) {
      return null;
    }
    const data = globalSnap.data() as Record<string, unknown>;
    if (data['tenantId'] !== validTenantId) {
      throw new TenantIsolationError(
        `Cross-tenant access denied for roster import "${validId}"`,
      );
    }
    return data;
  }
}

export type AcademicEntityUnion =
  | Campus
  | Department
  | Program
  | AcademicYear
  | Batch
  | Section;

import {
  AccountStatus,
  type AcademicYear,
  type Batch,
  type Campus,
  type CsvPreviewRowIssue,
  type CsvPreviewValidRow,
  type Department,
  type MentorAssignment,
  MentorAssignmentScope,
  type Program,
  Role,
  type RosterImportJobPayload,
  type Section,
  type StudentCsvPreviewReport,
  type StudentRecord,
  type StudentTransferHistory,
} from '@fun-code/contracts';
import {
  type CreateAcademicYearInput,
  type CreateBatchInput,
  type CreateCampusInput,
  type CreateDepartmentInput,
  type CreateMentorAssignmentInput,
  type CreateProgramInput,
  type CreateSectionInput,
  type ListMentorAssignmentsQueryInput,
  rosterImportCsvRowSchema,
  type StudentTransferInput,
  type UpdateAcademicYearInput,
  type UpdateBatchInput,
  type UpdateCampusInput,
  type UpdateDepartmentInput,
  type UpdateProgramInput,
  type UpdateSectionInput,
} from '@fun-code/validation';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { STORAGE_PORT, type StoragePort } from '../../common/ports/storage.port';
import { QueueService } from '../../queue/queue.service';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { TenantQuotaService } from '../tenants/tenant-quota.service';
import { AcademicsRepository } from './academics.repository';
import {
  parseRosterCsvRows,
  validateCsvUploadContent,
  validateCsvUploadMetadata,
} from './csv-parser.util';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
  requestId?: string;
}

export interface StudentImportCommitResult {
  importId: string;
  jobId: string;
  tenantId: string;
  status: 'QUEUED';
  totalRows: number;
  idempotencyKey: string;
}

const PRIVILEGED_ROSTER_ROLES: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.PLATFORM_ADMIN,
  Role.COLLEGE_ADMIN,
]);

const ALLOWED_ROSTER_ROLES: ReadonlySet<Role> = new Set([
  Role.STUDENT,
  Role.MENTOR,
  Role.CONTENT_REVIEWER,
  Role.CONTEST_MANAGER,
  Role.COLLEGE_COORDINATOR,
]);

@Injectable()
export class AcademicsService {
  constructor(
    @Inject(AcademicsRepository)
    private readonly repo: AcademicsRepository,
    @Inject(TenantQuotaService)
    private readonly tenantQuotaService: TenantQuotaService,
    @Inject(AuditLogService)
    private readonly auditLogService: AuditLogService,
    @Inject(QueueService)
    private readonly queueService: QueueService,
    @Inject(STORAGE_PORT)
    private readonly storagePort: StoragePort,
  ) {}

  // ==================== 1. Academic Hierarchy CRUD ====================

  async listCampuses(tenantId: string): Promise<Campus[]> {
    return this.repo.listAcademicEntities<Campus>(tenantId, 'campuses');
  }

  async createCampus(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: CreateCampusInput,
    meta?: RequestMeta,
  ): Promise<Campus> {
    await this.repo.assertActiveTenant(tenantId);
    const created = await this.repo.createAcademicEntity<Campus>(
      tenantId,
      'campuses',
      input,
      input.code,
    );
    await this.audit(tenantId, actorId, actorRole, 'CAMPUS_CREATED', 'campus', created.id, meta, {
      code: created.code,
      name: created.name,
    });
    return created;
  }

  async updateCampus(
    tenantId: string,
    campusId: string,
    actorId: string,
    actorRole: Role,
    input: UpdateCampusInput,
    meta?: RequestMeta,
  ): Promise<Campus> {
    await this.repo.assertActiveTenant(tenantId);
    const updated = await this.repo.updateAcademicEntity<Campus>(
      tenantId,
      'campuses',
      campusId,
      input,
    );
    await this.audit(tenantId, actorId, actorRole, 'CAMPUS_UPDATED', 'campus', updated.id, meta, input);
    return updated;
  }

  async listDepartments(tenantId: string): Promise<Department[]> {
    return this.repo.listAcademicEntities<Department>(tenantId, 'departments');
  }

  async createDepartment(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: CreateDepartmentInput,
    meta?: RequestMeta,
  ): Promise<Department> {
    await this.repo.assertActiveTenant(tenantId);
    if (input.campusId) {
      await this.repo.assertActiveParentEntity<Campus>(
        tenantId,
        'campuses',
        input.campusId,
        'Campus',
      );
    }
    const created = await this.repo.createAcademicEntity<Department>(
      tenantId,
      'departments',
      input,
      input.code,
    );
    await this.audit(tenantId, actorId, actorRole, 'DEPARTMENT_CREATED', 'department', created.id, meta, {
      code: created.code,
      campusId: created.campusId,
    });
    return created;
  }

  async updateDepartment(
    tenantId: string,
    departmentId: string,
    actorId: string,
    actorRole: Role,
    input: UpdateDepartmentInput,
    meta?: RequestMeta,
  ): Promise<Department> {
    await this.repo.assertActiveTenant(tenantId);
    if (input.campusId) {
      await this.repo.assertActiveParentEntity<Campus>(
        tenantId,
        'campuses',
        input.campusId,
        'Campus',
      );
    }
    const updated = await this.repo.updateAcademicEntity<Department>(
      tenantId,
      'departments',
      departmentId,
      input,
    );
    await this.audit(tenantId, actorId, actorRole, 'DEPARTMENT_UPDATED', 'department', updated.id, meta, input);
    return updated;
  }

  async listPrograms(tenantId: string): Promise<Program[]> {
    return this.repo.listAcademicEntities<Program>(tenantId, 'programs');
  }

  async createProgram(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: CreateProgramInput,
    meta?: RequestMeta,
  ): Promise<Program> {
    await this.repo.assertActiveTenant(tenantId);
    await this.repo.assertActiveParentEntity<Department>(
      tenantId,
      'departments',
      input.departmentId,
      'Department',
    );
    const created = await this.repo.createAcademicEntity<Program>(
      tenantId,
      'programs',
      input,
      input.code,
    );
    await this.audit(tenantId, actorId, actorRole, 'PROGRAM_CREATED', 'program', created.id, meta, {
      code: created.code,
      departmentId: created.departmentId,
    });
    return created;
  }

  async updateProgram(
    tenantId: string,
    programId: string,
    actorId: string,
    actorRole: Role,
    input: UpdateProgramInput,
    meta?: RequestMeta,
  ): Promise<Program> {
    await this.repo.assertActiveTenant(tenantId);
    if (input.departmentId) {
      await this.repo.assertActiveParentEntity<Department>(
        tenantId,
        'departments',
        input.departmentId,
        'Department',
      );
    }
    const updated = await this.repo.updateAcademicEntity<Program>(
      tenantId,
      'programs',
      programId,
      input,
    );
    await this.audit(tenantId, actorId, actorRole, 'PROGRAM_UPDATED', 'program', updated.id, meta, input);
    return updated;
  }

  async listAcademicYears(tenantId: string): Promise<AcademicYear[]> {
    return this.repo.listAcademicEntities<AcademicYear>(
      tenantId,
      'academicYears',
    );
  }

  async createAcademicYear(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: CreateAcademicYearInput,
    meta?: RequestMeta,
  ): Promise<AcademicYear> {
    await this.repo.assertActiveTenant(tenantId);
    const created = await this.repo.createAcademicEntity<AcademicYear>(
      tenantId,
      'academicYears',
      input,
    );
    await this.audit(tenantId, actorId, actorRole, 'ACADEMIC_YEAR_CREATED', 'academicYear', created.id, meta, {
      label: created.label,
    });
    return created;
  }

  async updateAcademicYear(
    tenantId: string,
    academicYearId: string,
    actorId: string,
    actorRole: Role,
    input: UpdateAcademicYearInput,
    meta?: RequestMeta,
  ): Promise<AcademicYear> {
    await this.repo.assertActiveTenant(tenantId);
    const updated = await this.repo.updateAcademicEntity<AcademicYear>(
      tenantId,
      'academicYears',
      academicYearId,
      input,
    );
    await this.audit(tenantId, actorId, actorRole, 'ACADEMIC_YEAR_UPDATED', 'academicYear', updated.id, meta, input);
    return updated;
  }

  async listBatches(tenantId: string): Promise<Batch[]> {
    return this.repo.listAcademicEntities<Batch>(tenantId, 'batches');
  }

  async createBatch(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: CreateBatchInput,
    meta?: RequestMeta,
  ): Promise<Batch> {
    await this.repo.assertActiveTenant(tenantId);
    await this.repo.assertActiveParentEntity<Program>(
      tenantId,
      'programs',
      input.programId,
      'Program',
    );
    if (input.academicYearId) {
      await this.repo.assertActiveParentEntity<AcademicYear>(
        tenantId,
        'academicYears',
        input.academicYearId,
        'AcademicYear',
      );
    }
    const created = await this.repo.createAcademicEntity<Batch>(
      tenantId,
      'batches',
      input,
    );
    await this.audit(tenantId, actorId, actorRole, 'BATCH_CREATED', 'batch', created.id, meta, {
      name: created.name,
      programId: created.programId,
    });
    return created;
  }

  async updateBatch(
    tenantId: string,
    batchId: string,
    actorId: string,
    actorRole: Role,
    input: UpdateBatchInput,
    meta?: RequestMeta,
  ): Promise<Batch> {
    await this.repo.assertActiveTenant(tenantId);
    if (input.programId) {
      await this.repo.assertActiveParentEntity<Program>(
        tenantId,
        'programs',
        input.programId,
        'Program',
      );
    }
    if (input.academicYearId) {
      await this.repo.assertActiveParentEntity<AcademicYear>(
        tenantId,
        'academicYears',
        input.academicYearId,
        'AcademicYear',
      );
    }
    const updated = await this.repo.updateAcademicEntity<Batch>(
      tenantId,
      'batches',
      batchId,
      input,
    );
    await this.audit(tenantId, actorId, actorRole, 'BATCH_UPDATED', 'batch', updated.id, meta, input);
    return updated;
  }

  async listSections(tenantId: string): Promise<Section[]> {
    return this.repo.listAcademicEntities<Section>(tenantId, 'sections');
  }

  async createSection(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: CreateSectionInput,
    meta?: RequestMeta,
  ): Promise<Section> {
    await this.repo.assertActiveTenant(tenantId);
    await this.repo.assertActiveParentEntity<Batch>(
      tenantId,
      'batches',
      input.batchId,
      'Batch',
    );
    const created = await this.repo.createAcademicEntity<Section>(
      tenantId,
      'sections',
      input,
    );
    await this.audit(tenantId, actorId, actorRole, 'SECTION_CREATED', 'section', created.id, meta, {
      name: created.name,
      batchId: created.batchId,
    });
    return created;
  }

  async updateSection(
    tenantId: string,
    sectionId: string,
    actorId: string,
    actorRole: Role,
    input: UpdateSectionInput,
    meta?: RequestMeta,
  ): Promise<Section> {
    await this.repo.assertActiveTenant(tenantId);
    if (input.batchId) {
      await this.repo.assertActiveParentEntity<Batch>(
        tenantId,
        'batches',
        input.batchId,
        'Batch',
      );
    }
    const updated = await this.repo.updateAcademicEntity<Section>(
      tenantId,
      'sections',
      sectionId,
      input,
    );
    await this.audit(tenantId, actorId, actorRole, 'SECTION_UPDATED', 'section', updated.id, meta, input);
    return updated;
  }

  // ==================== 2. Student Transfer (FR-ORG-002) ====================

  async transferStudent(
    tenantId: string,
    studentId: string,
    actorId: string,
    actorRole: Role,
    input: StudentTransferInput,
    meta?: RequestMeta,
  ): Promise<{ student: StudentRecord; history: StudentTransferHistory }> {
    await this.repo.assertActiveTenant(tenantId);

    const student = await this.repo.findStudentRecord(tenantId, studentId);
    if (!student) {
      throw new NotFoundException({
        code: 'STUDENT_NOT_FOUND',
        message: `Student "${studentId}" was not found in tenant "${tenantId}"`,
      });
    }

    await this.repo.assertActiveParentEntity<Batch>(
      tenantId,
      'batches',
      input.toBatchId,
      'Batch',
    );

    if (input.toSectionId) {
      const section = await this.repo.assertActiveParentEntity<Section>(
        tenantId,
        'sections',
        input.toSectionId,
        'Section',
      );
      if (section.batchId !== input.toBatchId) {
        throw new BadRequestException({
          code: 'SECTION_BATCH_MISMATCH',
          message: `Section "${input.toSectionId}" does not belong to target batch "${input.toBatchId}"`,
        });
      }
    }

    const result = await this.repo.transferStudentTransaction(tenantId, student, {
      toBatchId: input.toBatchId,
      toSectionId: input.toSectionId,
      reason: input.reason,
      transferredBy: actorId,
    });

    await this.audit(
      tenantId,
      actorId,
      actorRole,
      'STUDENT_TRANSFERRED',
      'student',
      studentId,
      meta,
      {
        transferId: result.history.id,
        fromBatchId: result.history.fromBatchId,
        toBatchId: result.history.toBatchId,
        fromSectionId: result.history.fromSectionId,
        toSectionId: result.history.toSectionId,
        reason: input.reason,
      },
    );

    return result;
  }

  async listStudentTransfers(
    tenantId: string,
    studentId: string,
  ): Promise<StudentTransferHistory[]> {
    return this.repo.listStudentTransfers(tenantId, studentId);
  }

  // ==================== 3. Mentor Assignments (SRS §4.3) ====================

  async listMentorAssignments(
    tenantId: string,
    query: ListMentorAssignmentsQueryInput,
  ): Promise<MentorAssignment[]> {
    return this.repo.listMentorAssignments(tenantId, query);
  }

  async assignMentor(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: CreateMentorAssignmentInput,
    meta?: RequestMeta,
  ): Promise<MentorAssignment> {
    await this.repo.assertActiveTenant(tenantId);

    const mentorMembership = await this.repo.getActiveMembership(
      tenantId,
      input.mentorUid,
    );
    if (!mentorMembership || mentorMembership.role !== Role.MENTOR) {
      throw new BadRequestException({
        code: 'INVALID_MENTOR_TARGET',
        message: `User "${input.mentorUid}" does not hold an active MENTOR membership in tenant "${tenantId}"`,
      });
    }

    if (input.scopeType === MentorAssignmentScope.STUDENT) {
      const student = await this.repo.findStudentRecord(
        tenantId,
        input.targetId,
      );
      if (!student || student.status !== AccountStatus.ACTIVE && student.status !== AccountStatus.INVITED) {
        throw new NotFoundException({
          code: 'STUDENT_NOT_FOUND',
          message: `Student "${input.targetId}" does not exist in tenant "${tenantId}"`,
        });
      }
    } else if (input.scopeType === MentorAssignmentScope.SECTION) {
      await this.repo.assertActiveParentEntity<Section>(
        tenantId,
        'sections',
        input.targetId,
        'Section',
      );
    } else {
      await this.repo.assertActiveParentEntity<Batch>(
        tenantId,
        'batches',
        input.targetId,
        'Batch',
      );
    }

    const assignment = await this.repo.createMentorAssignment(tenantId, {
      mentorUid: input.mentorUid,
      scopeType: input.scopeType,
      targetId: input.targetId,
      assignedBy: actorId,
    });

    await this.audit(
      tenantId,
      actorId,
      actorRole,
      'MENTOR_ASSIGNED',
      'mentorAssignment',
      assignment.id,
      meta,
      {
        mentorUid: assignment.mentorUid,
        scopeType: assignment.scopeType,
        targetId: assignment.targetId,
      },
    );

    return assignment;
  }

  async endMentorAssignment(
    tenantId: string,
    assignmentId: string,
    actorId: string,
    actorRole: Role,
    meta?: RequestMeta,
  ): Promise<MentorAssignment> {
    await this.repo.assertActiveTenant(tenantId);
    const updated = await this.repo.endMentorAssignment(
      tenantId,
      assignmentId,
      actorId,
    );

    await this.audit(
      tenantId,
      actorId,
      actorRole,
      'MENTOR_ASSIGNMENT_ENDED',
      'mentorAssignment',
      updated.id,
      meta,
      {
        mentorUid: updated.mentorUid,
        scopeType: updated.scopeType,
        targetId: updated.targetId,
      },
    );

    return updated;
  }

  /**
   * Authoritative mentor-student visibility guard (SRS §4.3).
   * Immediately denies access if the mentor membership is inactive,
   * the assignment has ended, or the student transferred to another batch/section.
   */
  async assertMentorCanAccessStudent(
    tenantId: string,
    mentorUid: string,
    studentId: string,
  ): Promise<StudentRecord> {
    const mentorMembership = await this.repo.getActiveMembership(
      tenantId,
      mentorUid,
    );
    if (!mentorMembership) {
      throw new ForbiddenException({
        code: 'MENTOR_MEMBERSHIP_INACTIVE',
        message: 'Mentor does not hold an active membership in this tenant',
      });
    }

    const student = await this.repo.findStudentRecord(tenantId, studentId);
    if (!student) {
      throw new ForbiddenException({
        code: 'MENTOR_STUDENT_ACCESS_DENIED',
        message: 'Mentor is not assigned to this student',
      });
    }

    const activeAssignments = await this.repo.listMentorAssignments(tenantId, {
      mentorUid,
      activeOnly: true,
    });

    const authorized = activeAssignments.some((assignment) => {
      if (assignment.scopeType === MentorAssignmentScope.STUDENT) {
        return assignment.targetId === studentId;
      }
      if (assignment.scopeType === MentorAssignmentScope.SECTION) {
        return Boolean(
          student.sectionId && assignment.targetId === student.sectionId,
        );
      }
      return Boolean(student.batchId && assignment.targetId === student.batchId);
    });

    if (!authorized) {
      throw new ForbiddenException({
        code: 'MENTOR_STUDENT_ACCESS_DENIED',
        message: 'Mentor does not have an active assignment covering this student',
      });
    }

    return student;
  }

  // ==================== 4. Bulk CSV Student Import ====================

  async previewStudentCsvImport(
    tenantId: string,
    input: {
      csvContent: string;
      fileName: string;
      mimeType: string;
      byteSize: number;
      sendInvitationEmails?: boolean;
      defaultBatchId?: string;
      defaultSectionId?: string;
    },
  ): Promise<StudentCsvPreviewReport> {
    const evaluated = await this.evaluateStudentCsvImport(tenantId, input);
    return evaluated.report;
  }

  private async evaluateStudentCsvImport(
    tenantId: string,
    input: {
      csvContent: string;
      fileName: string;
      mimeType: string;
      byteSize: number;
      sendInvitationEmails?: boolean;
      defaultBatchId?: string;
      defaultSectionId?: string;
    },
  ): Promise<{
    parsedRowsLength: number;
    report: StudentCsvPreviewReport;
    quotaLimit: number;
  }> {
    await this.repo.assertActiveTenant(tenantId);
    validateCsvUploadMetadata({
      fileName: input.fileName,
      mimeType: input.mimeType,
      byteSize: input.byteSize,
    });
    validateCsvUploadContent(input.csvContent);

    const defaultBatchId = input.defaultBatchId?.trim() || undefined;
    const defaultSectionId = input.defaultSectionId?.trim() || undefined;
    const sendInvitationEmails = input.sendInvitationEmails ?? true;

    if (defaultBatchId) {
      await this.repo.assertActiveParentEntity<Batch>(
        tenantId,
        'batches',
        defaultBatchId,
        'Batch',
      );
    }
    if (defaultSectionId) {
      const section = await this.repo.assertActiveParentEntity<Section>(
        tenantId,
        'sections',
        defaultSectionId,
        'Section',
      );
      if (defaultBatchId && section.batchId !== defaultBatchId) {
        throw new BadRequestException({
          code: 'SECTION_BATCH_MISMATCH',
          message: `Section "${defaultSectionId}" does not belong to batch "${defaultBatchId}"`,
        });
      }
    }

    const parsedRows = parseRosterCsvRows(input.csvContent);
    const existing = await this.repo.getExistingRosterIdentifiers(tenantId);
    const quotaSnapshot = await this.tenantQuotaService.getUsageSnapshot(tenantId);

    const seenEmailsInFile = new Set<string>();
    const seenRegistersInFile = new Set<string>();

    const validRows: CsvPreviewValidRow[] = [];
    const duplicateEmails: CsvPreviewRowIssue[] = [];
    const duplicateRegisterNos: CsvPreviewRowIssue[] = [];
    const malformedRows: CsvPreviewRowIssue[] = [];

    for (const row of parsedRows) {
      if (row.columnMismatch) {
        malformedRows.push({
          rowNumber: row.rowNumber,
          email: row.record['email'] || undefined,
          registerNo: row.record['registerNo'] || undefined,
          reason: 'Malformed CSV row: column count does not match header',
        });
        continue;
      }

      const candidate: Record<string, unknown> = {
        registerNo: row.record['registerNo'] || undefined,
        email: row.record['email'] ?? '',
        displayName: row.record['displayName'] ?? '',
        role: row.record['role'] ? row.record['role'].toUpperCase() : Role.STUDENT,
        ...(row.record['department'] ? { department: row.record['department'] } : {}),
        ...(row.record['program'] ? { program: row.record['program'] } : {}),
        ...(row.record['academicYear'] ? { academicYear: row.record['academicYear'] } : {}),
        ...(row.record['campus'] ? { campus: row.record['campus'] } : {}),
        ...(row.record['batch']
          ? { batch: row.record['batch'] }
          : defaultBatchId
            ? { batch: defaultBatchId }
            : {}),
        ...(row.record['section']
          ? { section: row.record['section'] }
          : defaultSectionId
            ? { section: defaultSectionId }
            : {}),
      };

      const registerNo =
        typeof candidate['registerNo'] === 'string'
          ? candidate['registerNo'].trim()
          : '';
      if (!registerNo) {
        malformedRows.push({
          rowNumber: row.rowNumber,
          email: typeof candidate['email'] === 'string' ? candidate['email'] : undefined,
          reason: 'registerNo is required for student roster import',
        });
        continue;
      }

      const validated = rosterImportCsvRowSchema.safeParse(candidate);
      if (!validated.success) {
        malformedRows.push({
          rowNumber: row.rowNumber,
          email: typeof candidate['email'] === 'string' ? candidate['email'] : undefined,
          registerNo,
          reason: validated.error.issues.map((i) => i.message).join('; '),
        });
        continue;
      }

      const parsed = validated.data;
      if (
        PRIVILEGED_ROSTER_ROLES.has(parsed.role) ||
        !ALLOWED_ROSTER_ROLES.has(parsed.role)
      ) {
        malformedRows.push({
          rowNumber: row.rowNumber,
          email: parsed.email.toLowerCase(),
          registerNo,
          reason: `Role "${parsed.role}" cannot be granted via student CSV import`,
        });
        continue;
      }

      const normalizedEmail = parsed.email.toLowerCase();
      const normalizedReg = registerNo.toLowerCase();

      if (seenEmailsInFile.has(normalizedEmail) || existing.emails.has(normalizedEmail)) {
        duplicateEmails.push({
          rowNumber: row.rowNumber,
          email: normalizedEmail,
          registerNo,
          reason: seenEmailsInFile.has(normalizedEmail)
            ? 'Duplicate email within CSV file'
            : 'Email already exists in tenant roster',
        });
        continue;
      }

      if (seenRegistersInFile.has(normalizedReg) || existing.registerNos.has(normalizedReg)) {
        duplicateRegisterNos.push({
          rowNumber: row.rowNumber,
          email: normalizedEmail,
          registerNo,
          reason: seenRegistersInFile.has(normalizedReg)
            ? 'Duplicate registerNo within CSV file'
            : 'registerNo already exists in tenant roster',
        });
        continue;
      }

      seenEmailsInFile.add(normalizedEmail);
      seenRegistersInFile.add(normalizedReg);

      validRows.push({
        rowNumber: row.rowNumber,
        registerNo,
        email: normalizedEmail,
        displayName: parsed.displayName,
        role: parsed.role,
        department: parsed.department,
        program: parsed.program,
        batch: parsed.batch,
        section: parsed.section,
      });
    }

    const activeUsersCurrent = quotaSnapshot.usage.activeUsersCount;
    const activeUsersLimit = quotaSnapshot.quotas.activeUsers;
    const remainingSeats = Math.max(0, activeUsersLimit - activeUsersCurrent);
    const contentSha256 = createHash('sha256')
      .update(input.csvContent, 'utf8')
      .digest('hex');

    return {
      parsedRowsLength: parsedRows.length,
      quotaLimit: activeUsersLimit,
      report: {
        tenantId,
        fileName: input.fileName,
        mimeType: input.mimeType,
        byteSize: input.byteSize,
        totalRows: parsedRows.length,
        validCount: validRows.length,
        duplicateEmailCount: duplicateEmails.length,
        duplicateRegisterNoCount: duplicateRegisterNos.length,
        malformedCount: malformedRows.length,
        validRows,
        duplicateEmails,
        duplicateRegisterNos,
        malformedRows,
        appliedOptions: {
          ...(defaultBatchId ? { defaultBatchId } : {}),
          ...(defaultSectionId ? { defaultSectionId } : {}),
          sendInvitationEmails,
        },
        contentSha256,
        quota: {
          activeUsersCurrent,
          activeUsersLimit,
          remainingSeats,
          exceedsQuota: validRows.length > remainingSeats,
        },
      },
    };
  }

  async commitStudentCsvImport(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: {
      csvContent: string;
      fileName: string;
      mimeType: string;
      byteSize: number;
      sendInvitationEmails: boolean;
      defaultBatchId?: string;
      defaultSectionId?: string;
      batchSize?: number;
      idempotencyKey: string;
      onReplay?: () => void;
    },
    meta?: RequestMeta,
  ): Promise<StudentImportCommitResult> {
    const evaluated = await this.evaluateStudentCsvImport(tenantId, input);
    const { parsedRowsLength, report, quotaLimit } = evaluated;

    if (report.validCount === 0) {
      throw new BadRequestException({
        code: 'NO_VALID_ROSTER_ROWS',
        message:
          'CSV upload contains zero valid new student rows to import',
      });
    }

    const importId = `imp_${createHash('sha256')
      .update(`${tenantId}:${input.idempotencyKey}`)
      .digest('hex')
      .slice(0, 24)}`;
    const deterministicJobId = `roster-${tenantId}-${createHash('sha256')
      .update(input.idempotencyKey)
      .digest('hex')
      .slice(0, 24)}`;
    const payloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          csvContent: input.csvContent,
          fileName: input.fileName,
          mimeType: input.mimeType,
          sendInvitationEmails: input.sendInvitationEmails,
          defaultBatchId: input.defaultBatchId?.trim() || null,
          defaultSectionId: input.defaultSectionId?.trim() || null,
          batchSize: input.batchSize ?? 50,
        }),
      )
      .digest('hex');

    try {
      await this.tenantQuotaService.assertWithinQuota(
        tenantId,
        'activeUsers',
        report.validCount,
      );
    } catch (quotaError) {
      const existing = await this.repo.findImportRecord(tenantId, importId);
      if (!existing || existing['payloadHash'] !== payloadHash) {
        throw quotaError;
      }
    }

    const claim = await this.repo.claimOrGetQueuedImport(tenantId, {
      importId,
      actorId,
      idempotencyKey: input.idempotencyKey,
      payloadHash,
      jobId: deterministicJobId,
      fileName: input.fileName,
      byteSize: input.byteSize,
      totalRows: parsedRowsLength,
    });

    if (claim.alreadyExisted) {
      input.onReplay?.();
      const existingJobId =
        typeof claim.record['jobId'] === 'string'
          ? claim.record['jobId']
          : deterministicJobId;
      return {
        importId,
        jobId: existingJobId,
        tenantId,
        status: 'QUEUED',
        totalRows: Number(claim.record['totalRows'] ?? parsedRowsLength),
        idempotencyKey: input.idempotencyKey,
      };
    }

    const jobPayload: RosterImportJobPayload = {
      importId,
      tenantId,
      actorId,
      actorRole,
      csvContent: input.csvContent,
      fileName: input.fileName,
      mimeType: input.mimeType,
      defaultRole: Role.STUDENT,
      defaultBatchId: input.defaultBatchId?.trim() || undefined,
      defaultSectionId: input.defaultSectionId?.trim() || undefined,
      batchSize: input.batchSize ?? 50,
      activeUsersLimit: quotaLimit,
      sendInvitationEmails: input.sendInvitationEmails,
      correlationId: meta?.requestId ?? importId,
      idempotencyKey: input.idempotencyKey,
    };

    let resolvedJobId = deterministicJobId;
    try {
      const job = await this.queueService.rosterImportsQueue.add(
        'import-students',
        jobPayload,
        {
          jobId: deterministicJobId,
        },
      );

      resolvedJobId = job.id ?? deterministicJobId;
      if (claim.claimToken) {
        await this.repo.finalizeQueuedImport(
          tenantId,
          importId,
          resolvedJobId,
          claim.claimToken,
        );
      }

      await this.audit(
        tenantId,
        actorId,
        actorRole,
        'STUDENT_IMPORT_QUEUED',
        'rosterImport',
        importId,
        meta,
        {
          fileName: input.fileName,
          totalRows: parsedRowsLength,
          validCount: report.validCount,
          duplicateCount:
            report.duplicateEmailCount + report.duplicateRegisterNoCount,
          malformedCount: report.malformedCount,
          defaultBatchId: input.defaultBatchId?.trim() || null,
          defaultSectionId: input.defaultSectionId?.trim() || null,
          sendInvitationEmails: input.sendInvitationEmails,
          idempotencyKey: input.idempotencyKey,
          jobId: resolvedJobId,
        },
      );
    } catch (error) {
      if (claim.claimToken) {
        await this.repo
          .releaseQueuedImportReservation(tenantId, importId, claim.claimToken)
          .catch(() => undefined);
      }
      throw error;
    }

    return {
      importId,
      jobId: resolvedJobId,
      tenantId,
      status: 'QUEUED',
      totalRows: parsedRowsLength,
      idempotencyKey: input.idempotencyKey,
    };
  }

  async getImportStatus(
    tenantId: string,
    importId: string,
  ): Promise<Record<string, unknown>> {
    const record = await this.repo.findImportRecord(tenantId, importId);
    if (!record) {
      throw new NotFoundException({
        code: 'IMPORT_NOT_FOUND',
        message: `Roster import "${importId}" was not found`,
      });
    }

    const errorCsvKey =
      typeof record['errorCsvKey'] === 'string'
        ? record['errorCsvKey']
        : undefined;
    const summaryJsonKey =
      typeof record['summaryJsonKey'] === 'string'
        ? record['summaryJsonKey']
        : undefined;

    const [errorCsvUrl, summaryJsonUrl] = await Promise.all([
      errorCsvKey
        ? this.storagePort.getSignedReadUrl(errorCsvKey, 900).catch(() => null)
        : Promise.resolve(null),
      summaryJsonKey
        ? this.storagePort.getSignedReadUrl(summaryJsonKey, 900).catch(() => null)
        : Promise.resolve(null),
    ]);

    return {
      ...record,
      ...(errorCsvUrl ? { errorCsvUrl } : {}),
      ...(summaryJsonUrl ? { summaryJsonUrl } : {}),
    };
  }

  private async audit(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    action: string,
    targetType: string,
    targetId: string,
    meta: RequestMeta | undefined,
    changes: Record<string, unknown>,
  ): Promise<void> {
    await this.auditLogService.record({
      tenantId,
      actorId,
      actorRole,
      action,
      targetType,
      targetId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes,
    });
  }
}

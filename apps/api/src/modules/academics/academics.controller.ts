import {
  type AcademicYear,
  type Batch,
  type Campus,
  type Department,
  type MentorAssignment,
  type Program,
  Role,
  type Section,
  type StudentCsvPreviewReport,
  type StudentRecord,
  type StudentTransferHistory,
} from '@fun-code/contracts';
import {
  createAcademicYearSchema,
  type CreateAcademicYearInput,
  createBatchSchema,
  type CreateBatchInput,
  createCampusSchema,
  type CreateCampusInput,
  createDepartmentSchema,
  type CreateDepartmentInput,
  createMentorAssignmentSchema,
  type CreateMentorAssignmentInput,
  createProgramSchema,
  type CreateProgramInput,
  createSectionSchema,
  type CreateSectionInput,
  listMentorAssignmentsQuerySchema,
  type ListMentorAssignmentsQueryInput,
  studentCsvImportBodySchema,
  type StudentCsvImportBodyInput,
  studentTransferSchema,
  type StudentTransferInput,
  updateAcademicYearSchema,
  type UpdateAcademicYearInput,
  updateBatchSchema,
  type UpdateBatchInput,
  updateCampusSchema,
  type UpdateCampusInput,
  updateDepartmentSchema,
  type UpdateDepartmentInput,
  updateProgramSchema,
  type UpdateProgramInput,
  updateSectionSchema,
  type UpdateSectionInput,
} from '@fun-code/validation';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Idempotent } from '../../common/interceptors/idempotency.interceptor';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  AllowGlobalRoles,
  RequirePermissions,
  RequireRoles,
  RequireTenant,
} from '../identity-auth/decorators/auth.decorators';
import { Permission } from '../identity-auth/rbac/permissions';
import {
  AcademicsService,
  type RequestMeta,
  type StudentImportCommitResult,
} from './academics.service';

export interface UploadedCsvFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const ADMIN_ACADEMIC_ROLES = [
  Role.SUPER_ADMIN,
  Role.PLATFORM_ADMIN,
  Role.COLLEGE_ADMIN,
  Role.COLLEGE_COORDINATOR,
] as const;

@ApiTags('academics')
@ApiBearerAuth()
@RequireTenant()
@AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
@Controller('tenants/:tenantId')
export class AcademicsController {
  constructor(
    @Inject(AcademicsService)
    private readonly academicsService: AcademicsService,
  ) {}

  // ==================== Campuses ====================

  @Get('academics/campuses')
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({ summary: 'List tenant campuses' })
  @ApiOkResponse({ description: 'Campuses list' })
  async listCampuses(@Param('tenantId') tenantId: string): Promise<Campus[]> {
    return this.academicsService.listCampuses(tenantId);
  }

  @Post('academics/campuses')
  @Idempotent()
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Create a tenant campus' })
  async createCampus(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createCampusSchema)) body: CreateCampusInput,
  ): Promise<Campus> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.createCampus(
      tenantId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  @Patch('academics/campuses/:campusId')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Update a tenant campus' })
  async updateCampus(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Param('campusId') campusId: string,
    @Body(new ZodValidationPipe(updateCampusSchema)) body: UpdateCampusInput,
  ): Promise<Campus> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.updateCampus(
      tenantId,
      campusId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  // ==================== Departments ====================

  @Get('academics/departments')
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({ summary: 'List tenant departments' })
  async listDepartments(
    @Param('tenantId') tenantId: string,
  ): Promise<Department[]> {
    return this.academicsService.listDepartments(tenantId);
  }

  @Post('academics/departments')
  @Idempotent()
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Create a tenant department' })
  async createDepartment(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createDepartmentSchema))
    body: CreateDepartmentInput,
  ): Promise<Department> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.createDepartment(
      tenantId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  @Patch('academics/departments/:departmentId')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Update a tenant department' })
  async updateDepartment(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Param('departmentId') departmentId: string,
    @Body(new ZodValidationPipe(updateDepartmentSchema))
    body: UpdateDepartmentInput,
  ): Promise<Department> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.updateDepartment(
      tenantId,
      departmentId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  // ==================== Programs ====================

  @Get('academics/programs')
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({ summary: 'List tenant programs' })
  async listPrograms(
    @Param('tenantId') tenantId: string,
  ): Promise<Program[]> {
    return this.academicsService.listPrograms(tenantId);
  }

  @Post('academics/programs')
  @Idempotent()
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Create a tenant program' })
  async createProgram(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createProgramSchema)) body: CreateProgramInput,
  ): Promise<Program> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.createProgram(
      tenantId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  @Patch('academics/programs/:programId')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Update a tenant program' })
  async updateProgram(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Param('programId') programId: string,
    @Body(new ZodValidationPipe(updateProgramSchema)) body: UpdateProgramInput,
  ): Promise<Program> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.updateProgram(
      tenantId,
      programId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  // ==================== Academic Years ====================

  @Get('academics/academic-years')
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({ summary: 'List tenant academic years' })
  async listAcademicYears(
    @Param('tenantId') tenantId: string,
  ): Promise<AcademicYear[]> {
    return this.academicsService.listAcademicYears(tenantId);
  }

  @Post('academics/academic-years')
  @Idempotent()
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Create a tenant academic year' })
  async createAcademicYear(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createAcademicYearSchema))
    body: CreateAcademicYearInput,
  ): Promise<AcademicYear> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.createAcademicYear(
      tenantId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  @Patch('academics/academic-years/:academicYearId')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Update a tenant academic year' })
  async updateAcademicYear(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Param('academicYearId') academicYearId: string,
    @Body(new ZodValidationPipe(updateAcademicYearSchema))
    body: UpdateAcademicYearInput,
  ): Promise<AcademicYear> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.updateAcademicYear(
      tenantId,
      academicYearId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  // ==================== Batches ====================

  @Get('academics/batches')
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({ summary: 'List tenant batches' })
  async listBatches(@Param('tenantId') tenantId: string): Promise<Batch[]> {
    return this.academicsService.listBatches(tenantId);
  }

  @Post('academics/batches')
  @Idempotent()
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Create a tenant batch' })
  async createBatch(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createBatchSchema)) body: CreateBatchInput,
  ): Promise<Batch> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.createBatch(
      tenantId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  @Patch('academics/batches/:batchId')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Update a tenant batch' })
  async updateBatch(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Param('batchId') batchId: string,
    @Body(new ZodValidationPipe(updateBatchSchema)) body: UpdateBatchInput,
  ): Promise<Batch> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.updateBatch(
      tenantId,
      batchId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  // ==================== Sections ====================

  @Get('academics/sections')
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({ summary: 'List tenant sections' })
  async listSections(@Param('tenantId') tenantId: string): Promise<Section[]> {
    return this.academicsService.listSections(tenantId);
  }

  @Post('academics/sections')
  @Idempotent()
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Create a tenant section' })
  async createSection(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createSectionSchema)) body: CreateSectionInput,
  ): Promise<Section> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.createSection(
      tenantId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  @Patch('academics/sections/:sectionId')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({ summary: 'Update a tenant section' })
  async updateSection(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Param('sectionId') sectionId: string,
    @Body(new ZodValidationPipe(updateSectionSchema)) body: UpdateSectionInput,
  ): Promise<Section> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.updateSection(
      tenantId,
      sectionId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  // ==================== Student Transfer ====================

  @Post('students/:studentId/transfer')
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({
    summary:
      'Transfer a student to another batch/section with immutable transfer history',
  })
  async transferStudent(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Param('studentId') studentId: string,
    @Body(new ZodValidationPipe(studentTransferSchema))
    body: StudentTransferInput,
  ): Promise<{ student: StudentRecord; history: StudentTransferHistory }> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.transferStudent(
      tenantId,
      studentId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  @Get('students/:studentId/transfers')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES, Role.MENTOR)
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({ summary: 'List immutable transfer history for a student' })
  async listStudentTransfers(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Param('studentId') studentId: string,
  ): Promise<StudentTransferHistory[]> {
    const { actorId, actorRole } = this.requireActor(request);
    if (actorRole === Role.MENTOR) {
      await this.academicsService.assertMentorCanAccessStudent(
        tenantId,
        actorId,
        studentId,
      );
    }
    return this.academicsService.listStudentTransfers(tenantId, studentId);
  }

  // ==================== Mentor Assignments ====================

  @Get('mentor-assignments')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES, Role.MENTOR)
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({ summary: 'List mentor assignments in tenant' })
  async listMentorAssignments(
    @Param('tenantId') tenantId: string,
    @Query(new ZodValidationPipe(listMentorAssignmentsQuerySchema))
    query: ListMentorAssignmentsQueryInput,
  ): Promise<MentorAssignment[]> {
    return this.academicsService.listMentorAssignments(tenantId, query);
  }

  @Post('mentor-assignments')
  @Idempotent()
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({
    summary: 'Assign a mentor to a student, section, or batch',
  })
  async assignMentor(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createMentorAssignmentSchema))
    body: CreateMentorAssignmentInput,
  ): Promise<MentorAssignment> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.assignMentor(
      tenantId,
      actorId,
      actorRole,
      body,
      meta,
    );
  }

  @Delete('mentor-assignments/:assignmentId')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiOperation({
    summary: 'End/revoke a mentor assignment and immediately revoke student visibility',
  })
  async endMentorAssignment(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Param('assignmentId') assignmentId: string,
  ): Promise<MentorAssignment> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    return this.academicsService.endMentorAssignment(
      tenantId,
      assignmentId,
      actorId,
      actorRole,
      meta,
    );
  }

  // ==================== Bulk CSV Student Import ====================

  @Post('imports/students/preview')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 6 * 1024 * 1024 } }),
  )
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.TENANTS_INVITE, Permission.ACADEMICS_MANAGE)
  @ApiOperation({
    summary:
      'Dry-run CSV upload preview (max 5 MB, MIME & .csv allowlist, duplicates & malformed rows)',
  })
  async previewStudentImport(
    @Param('tenantId') tenantId: string,
    @UploadedFile() file: UploadedCsvFile | undefined,
    @Body(new ZodValidationPipe(studentCsvImportBodySchema))
    body: StudentCsvImportBodyInput,
  ): Promise<StudentCsvPreviewReport> {
    const payload = this.extractCsvPayload(file, body);
    return this.academicsService.previewStudentCsvImport(tenantId, {
      ...payload,
      sendInvitationEmails: body.sendInvitationEmails,
      defaultBatchId: body.defaultBatchId,
      defaultSectionId: body.defaultSectionId,
    });
  }

  @Post('imports/students/commit')
  @HttpCode(HttpStatus.ACCEPTED)
  @Idempotent({ required: true })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 6 * 1024 * 1024 } }),
  )
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.TENANTS_INVITE, Permission.ACADEMICS_MANAGE)
  @ApiOperation({
    summary: 'Enqueue idempotent BullMQ roster-imports job for student CSV upload',
  })
  async commitStudentImport(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @UploadedFile() file: UploadedCsvFile | undefined,
    @Body(new ZodValidationPipe(studentCsvImportBodySchema))
    body: StudentCsvImportBodyInput,
    @Res({ passthrough: true }) response?: Response,
  ): Promise<StudentImportCommitResult> {
    const { actorId, actorRole, meta } = this.requireActor(request);
    const idempotencyKey = request.header('idempotency-key')?.trim();
    if (!idempotencyKey) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key header is required for commit imports',
      });
    }

    const payload = this.extractCsvPayload(file, body);
    return this.academicsService.commitStudentCsvImport(
      tenantId,
      actorId,
      actorRole,
      {
        ...payload,
        sendInvitationEmails: body.sendInvitationEmails,
        defaultBatchId: body.defaultBatchId,
        defaultSectionId: body.defaultSectionId,
        batchSize: body.batchSize,
        idempotencyKey,
        onReplay: () => {
          response?.setHeader('X-Idempotent-Replay', 'true');
        },
      },
      meta,
    );
  }

  @Get('imports/:importId')
  @RequireRoles(...ADMIN_ACADEMIC_ROLES)
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({ summary: 'Get status and downloadable summary/error CSV URLs for an import job' })
  async getImportStatus(
    @Param('tenantId') tenantId: string,
    @Param('importId') importId: string,
  ): Promise<Record<string, unknown>> {
    return this.academicsService.getImportStatus(tenantId, importId);
  }

  private extractCsvPayload(
    file: UploadedCsvFile | undefined,
    body: StudentCsvImportBodyInput,
  ): {
    csvContent: string;
    fileName: string;
    mimeType: string;
    byteSize: number;
  } {
    if (file) {
      return {
        csvContent: file.buffer.toString('utf8'),
        fileName: file.originalname,
        mimeType: file.mimetype,
        byteSize: file.size,
      };
    }

    if (body.csvContent) {
      return {
        csvContent: body.csvContent,
        fileName: body.fileName ?? 'students.csv',
        mimeType: body.mimeType ?? 'text/csv',
        byteSize: Buffer.byteLength(body.csvContent, 'utf8'),
      };
    }

    throw new BadRequestException({
      code: 'CSV_CONTENT_REQUIRED',
      message: 'Provide either a multipart CSV file ("file") or JSON "csvContent"',
    });
  }

  private requireActor(request: AppRequest): {
    actorId: string;
    actorRole: Role;
    meta: RequestMeta;
  } {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authenticated user context is required',
      });
    }
    const actorRole = request.tenantContext?.role ?? request.auth.globalRole;
    if (!actorRole) {
      throw new UnauthorizedException({
        code: 'ROLE_REQUIRED',
        message: 'Verified caller role is required',
      });
    }
    return {
      actorId: request.auth.uid,
      actorRole,
      meta: {
        ipAddress: request.ip,
        userAgent: request.header('user-agent'),
        requestId: request.requestId,
      },
    };
  }
}

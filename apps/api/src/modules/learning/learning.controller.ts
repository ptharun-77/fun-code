import { Role } from '@fun-code/contracts';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  RequireRoles,
  RequireTenant,
} from '../identity-auth/decorators/auth.decorators';
import {
  type CreateCourseInput,
  createCourseSchema,
} from './learning.schemas';
import {
  type CourseRecord,
  type EnrollmentRecord,
  LearningService,
} from './learning.service';

@ApiTags('courses')
@ApiBearerAuth()
@ApiHeader({ name: 'x-tenant-id', required: true })
@RequireTenant()
@Controller('courses')
export class LearningController {
  constructor(private readonly learningService: LearningService) {}

  @Get()
  @ApiOperation({ summary: 'List global and tenant-local courses' })
  @ApiOkResponse({ description: 'Array of courses' })
  async listCourses(@Req() request: AppRequest): Promise<CourseRecord[]> {
    const { tenantId } = this.requireContext(request);
    return this.learningService.listCourses(tenantId);
  }

  @Post()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
  )
  @ApiOperation({ summary: 'Create a course (Admin only)' })
  @ApiOkResponse({ description: 'Created course' })
  async createCourse(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(createCourseSchema))
    body: CreateCourseInput,
  ): Promise<CourseRecord> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.learningService.createCourse(tenantId, auth.uid, body, role);
  }

  @Post(':id/enroll')
  @ApiOperation({ summary: 'Enroll current user in a course' })
  @ApiOkResponse({ description: 'Enrollment record' })
  async enroll(
    @Req() request: AppRequest,
    @Param('id') courseId: string,
  ): Promise<EnrollmentRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.learningService.enroll(tenantId, auth.uid, courseId);
  }

  @Post(':id/lessons/:lessonId/complete')
  @ApiOperation({ summary: 'Mark a lesson as completed' })
  @ApiOkResponse({ description: 'Updated enrollment progress' })
  async completeLesson(
    @Req() request: AppRequest,
    @Param('id') courseId: string,
    @Param('lessonId') lessonId: string,
  ): Promise<EnrollmentRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.learningService.completeLesson(
      tenantId,
      auth.uid,
      courseId,
      lessonId,
    );
  }

  private requireContext(request: AppRequest): {
    auth: NonNullable<AppRequest['auth']>;
    tenantId: string;
    role: Role;
  } {
    if (!request.auth || !request.tenantContext) {
      throw new UnauthorizedException({
        code: 'AUTH_TENANT_CONTEXT_REQUIRED',
        message: 'Verified auth and tenant context are required',
      });
    }
    return {
      auth: request.auth,
      tenantId: request.tenantContext.tenantId,
      role: request.tenantContext.role,
    };
  }
}

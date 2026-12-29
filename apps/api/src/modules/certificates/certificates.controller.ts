import { Role } from '@fun-code/contracts';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  Public,
  RequireRoles,
  RequireTenant,
} from '../identity-auth/decorators/auth.decorators';
import {
  type CertificateTemplateInput,
  certificateTemplateSchema,
  type GenerateCertificateInput,
  generateCertificateSchema,
  type RevokeCertificateInput,
  revokeCertificateSchema,
  type UpdateCertificateTemplateInput,
  updateCertificateTemplateSchema,
} from './certificates.schemas';
import {
  type CertificateRecord,
  CertificatesService,
  type CertificateTemplateRecord,
  type PublicCertificateVerification,
} from './certificates.service';

@ApiTags('certificates')
@Controller()
export class CertificatesController {
  constructor(private readonly certificatesService: CertificatesService) {}

  // --- Template CRUD ---

  @Get('certificate-templates')
  @ApiBearerAuth()
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @RequireTenant()
  @ApiOperation({ summary: 'List reusable certificate templates' })
  async listTemplates(
    @Req() request: AppRequest,
  ): Promise<CertificateTemplateRecord[]> {
    const { tenantId } = this.requireContext(request);
    return this.certificatesService.listTemplates(tenantId);
  }

  @Post('certificate-templates')
  @ApiBearerAuth()
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @RequireTenant()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
  )
  @ApiOperation({ summary: 'Create a certificate template' })
  async createTemplate(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(certificateTemplateSchema))
    body: CertificateTemplateInput,
  ): Promise<CertificateTemplateRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.certificatesService.createTemplate(tenantId, auth.uid, body);
  }

  @Patch('certificate-templates/:id')
  @ApiBearerAuth()
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @RequireTenant()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
  )
  @ApiOperation({ summary: 'Update a certificate template' })
  async updateTemplate(
    @Req() request: AppRequest,
    @Param('id') templateId: string,
    @Body(new ZodValidationPipe(updateCertificateTemplateSchema))
    body: UpdateCertificateTemplateInput,
  ): Promise<CertificateTemplateRecord> {
    const { tenantId } = this.requireContext(request);
    return this.certificatesService.updateTemplate(tenantId, templateId, body);
  }

  // --- Student Certificate Listing / Generate / Revoke / Public Verify ---

  @Get('certificates')
  @ApiBearerAuth()
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @RequireTenant()
  @ApiOperation({ summary: 'List issued certificates for the authenticated user' })
  async listMyCertificates(
    @Req() request: AppRequest,
  ): Promise<CertificateRecord[]> {
    const { auth, tenantId } = this.requireContext(request);
    return this.certificatesService.listCertificatesForUser(tenantId, auth.uid);
  }

  @Post('certificates/generate')
  @ApiBearerAuth()
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @RequireTenant()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
  )
  @ApiOperation({
    summary:
      'Generate a non-guessable certificate ID and enqueue BullMQ PDF/QR job',
  })
  async generateCertificate(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(generateCertificateSchema))
    body: GenerateCertificateInput,
  ): Promise<CertificateRecord> {
    const { tenantId } = this.requireContext(request);
    return this.certificatesService.generateCertificate(tenantId, body);
  }

  @Post('certificates/:certificateId/revoke')
  @ApiBearerAuth()
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @RequireTenant()
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN, Role.COLLEGE_ADMIN)
  @ApiOperation({
    summary: 'Revoke a certificate (Admin-only, requires reason, audited)',
  })
  async revokeCertificate(
    @Req() request: AppRequest,
    @Param('certificateId') certificateId: string,
    @Body(new ZodValidationPipe(revokeCertificateSchema))
    body: RevokeCertificateInput,
  ): Promise<{ certificateId: string; status: 'REVOKED'; revokedAt: string }> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.certificatesService.revokeCertificate(
      tenantId,
      auth,
      role,
      certificateId,
      body,
    );
  }

  @Public()
  @Get('certificates/verify/:certificateId')
  @ApiOperation({
    summary:
      'PUBLIC certificate verification (no login required, returns permitted public fields only)',
  })
  async verifyPublic(
    @Param('certificateId') certificateId: string,
  ): Promise<PublicCertificateVerification> {
    return this.certificatesService.verifyCertificatePublic(certificateId);
  }

  @Public()
  @Get('certificates/verify/:certificateId/pdf')
  @ApiOperation({
    summary:
      'PUBLIC certificate PDF download (only for ACTIVE issued certificates; never exposes storage paths)',
  })
  async downloadPublicPdf(
    @Param('certificateId') certificateId: string,
    @Res() response: Response,
  ): Promise<void> {
    const { buffer, filename } =
      await this.certificatesService.getPublicCertificatePdf(certificateId);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(buffer);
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

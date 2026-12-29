import type { Problem } from '@fun-code/contracts';
import {
  Controller,
  Get,
  Param,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AppRequest } from '../../common/types/request-context';
import { ContentService, type PublicProblemBundle } from './content.service';

@ApiTags('problems')
@ApiBearerAuth()
@ApiHeader({ name: 'x-tenant-id', required: false })
@Controller('problems')
export class ContentController {
  constructor(private readonly contentService: ContentService) {}

  @Get()
  @ApiOperation({ summary: 'List published problems visible to the tenant' })
  async listProblems(
    @Req() request: AppRequest,
    @Query('difficulty') difficulty?: string,
    @Query('search') search?: string,
    @Query('limit') limitRaw?: string,
  ): Promise<{ items: Problem[] }> {
    const tenantId = this.resolveTenantId(request);
    const limit = limitRaw ? Number(limitRaw) : undefined;
    return this.contentService.listProblems(tenantId, {
      difficulty,
      search,
      limit: Number.isFinite(limit) ? limit : undefined,
    });
  }

  @Get(':slugOrId')
  @ApiOperation({ summary: 'Get problem details and active version without hidden tests' })
  async getProblem(
    @Req() request: AppRequest,
    @Param('slugOrId') slugOrId: string,
  ): Promise<PublicProblemBundle> {
    const tenantId = this.resolveTenantId(request);
    return this.contentService.getProblemBundle(tenantId, slugOrId);
  }

  private resolveTenantId(request: AppRequest): string {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    return (
      request.tenantContext?.tenantId ??
      request.header('x-tenant-id')?.trim() ??
      request.auth.defaultTenantId ??
      ''
    );
  }
}

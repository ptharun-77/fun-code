import type { ApiSuccessResponse, HealthCheckPayload } from '@fun-code/contracts';
import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from './modules/identity-auth/decorators/auth.decorators';

@ApiTags('root')
@Controller()
export class AppController {
  @Get()
  @Public()
  @ApiOperation({ summary: 'API root status' })
  @ApiOkResponse({ description: 'Service metadata' })
  getRootStatus(): ApiSuccessResponse<HealthCheckPayload> {
    const timestamp = new Date().toISOString();
    return {
      success: true,
      data: {
        status: 'ok',
        service: 'fun-code-api',
        timestamp,
      },
      timestamp,
    };
  }
}

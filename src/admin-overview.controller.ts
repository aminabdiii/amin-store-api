import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Admin } from './auth/auth.guard';
import { DateRangeQuery } from './common/admin-list';
import { AdminOverviewService } from './admin-overview.service';

@ApiTags('Administration · Reports')
@ApiBearerAuth()
@Admin()
@Controller('admin/overview')
export class AdminOverviewController {
  constructor(private readonly service: AdminOverviewService) {}

  @Get()
  overview(@Query() q: DateRangeQuery) {
    return this.service.overview(q);
  }
}

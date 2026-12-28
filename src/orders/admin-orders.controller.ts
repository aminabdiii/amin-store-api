import { EntityIdPipe } from '../common/http';
import { Body, Controller, HttpCode, Post, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Admin, CurrentUser, Principal } from '../auth/auth.guard';
import { StatusDto, OrderQuery } from './orders.dto';
import { OrdersService } from './orders.service';
@ApiTags('Administration · Orders')
@ApiBearerAuth()
@Admin()
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly service: OrdersService) {}
  @Get()
  list(@Query() q: OrderQuery) {
    return this.service.list(q);
  }
  @Post('search')
  @HttpCode(200)
  search(@Body() q: OrderQuery) {
    return this.service.list(q);
  }
  @Get(':id')
  detail(@Param('id', EntityIdPipe) id: number) {
    return this.service.detail(id);
  }
  @Patch(':id/status')
  status(
    @CurrentUser() u: Principal,
    @Param('id', EntityIdPipe) id: number,
    @Body() dto: StatusDto,
  ) {
    return this.service.status(id, dto.status, u.id);
  }
}

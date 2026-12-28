import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Admin, CurrentUser, Principal } from '../auth/auth.guard';
import { UserAdminDto, UserQuery } from './users.dto';
import { UsersService } from './users.service';
@ApiTags('Administration · Users')
@ApiBearerAuth()
@Admin()
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly service: UsersService) {}
  @Get()
  list(@CurrentUser() u: Principal, @Query() q: UserQuery) {
    return this.service.list(q, u.id);
  }
  @Post('search')
  @HttpCode(200)
  search(@CurrentUser() u: Principal, @Body() q: UserQuery) {
    return this.service.list(q, u.id);
  }
  @Patch(':id')
  update(
    @CurrentUser() u: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UserAdminDto,
  ) {
    return this.service.manage(id, dto, u);
  }
}

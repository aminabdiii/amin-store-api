import { EntityIdPipe } from '../common/http';
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Principal, Public } from '../auth/auth.guard';
import { CartService } from './cart.service';
import { CartItemDto, QuantityDto, GuestCartDto, MergeCartDto } from './cart.dto';
@ApiTags('Cart')
@ApiBearerAuth()
@Controller('cart')
export class CartController {
  constructor(private readonly service: CartService) {}
  @Get()
  get(@CurrentUser() u: Principal) {
    return this.service.get(u.id);
  }
  @Public()
  @Post('preview')
  preview(@Body() dto: GuestCartDto) {
    return this.service.preview(dto.items);
  }
  @Post('merge')
  merge(@CurrentUser() u: Principal, @Body() dto: MergeCartDto) {
    return this.service.merge(u.id, dto);
  }
  @Post('items')
  add(@CurrentUser() u: Principal, @Body() dto: CartItemDto) {
    return this.service.add(u.id, dto);
  }
  @Patch('items/:variantId')
  update(
    @CurrentUser() u: Principal,
    @Param('variantId', EntityIdPipe) id: number,
    @Body() dto: QuantityDto,
  ) {
    return this.service.change(u.id, id, dto.quantity);
  }
  @Delete('items/:variantId')
  remove(@CurrentUser() u: Principal, @Param('variantId', EntityIdPipe) id: number) {
    return this.service.remove(u.id, id);
  }
  @Delete()
  clear(@CurrentUser() u: Principal) {
    return this.service.remove(u.id);
  }
}

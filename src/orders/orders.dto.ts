import { OrderStatus } from '@prisma/client';
import { AdminListQuery } from '../common/admin-list';
import { moneyPattern } from '../common/money';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, Matches, ValidateIf } from 'class-validator';
export class StatusDto {
  @ApiProperty({ enum: ['PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'] })
  @IsIn(['PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'])
  status!: 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED';
}
export class CheckoutDto {}

const sorts = ['newest', 'oldest', 'total-asc', 'total-desc'];
const paymentStatuses = ['LEGACY_UNKNOWN', 'NOT_COLLECTED'];
export class OrderQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: OrderStatus })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsIn(Object.values(OrderStatus))
  status?: OrderStatus;

  @ApiPropertyOptional({ enum: paymentStatuses })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsIn(paymentStatuses)
  paymentStatus?: string;

  @ApiPropertyOptional({ example: '1.00' })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Matches(moneyPattern)
  minTotal?: string;

  @ApiPropertyOptional({ example: '100.00' })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Matches(moneyPattern)
  maxTotal?: string;

  @ApiPropertyOptional({ enum: sorts })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsIn(sorts)
  sort?: string;
}

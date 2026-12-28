import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ArrayUnique,
  IsUUID,
  ValidateNested,
  IsObject,
  IsInt,
  Max,
  Min,
} from 'class-validator';
export class CartItemDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  variantId!: number;
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity!: number;
}
export class QuantityDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity!: number;
}

export class GuestCartDto {
  @ApiProperty({ type: [CartItemDto], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((item: CartItemDto) => item?.variantId)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CartItemDto)
  items!: CartItemDto[];
}

export class MergeCartDto extends GuestCartDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  mergeId!: string;
}

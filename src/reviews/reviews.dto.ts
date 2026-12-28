import { Type } from 'class-transformer';
import { AdminListQuery } from '../common/admin-list';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Matches,
  IsBoolean,
  IsInt,
  IsString,
  Length,
  Max,
  Min,
  IsIn,
  ValidateIf,
} from 'class-validator';
export class ReviewDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  productId!: number;
  @ApiProperty()
  @IsString()
  @Length(3, 5000)
  @Matches(/\S/)
  content!: string;
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;
}
export class ModerateDto {
  @ApiProperty()
  @IsBoolean()
  approved!: boolean;
}

const sorts = ['newest', 'oldest', 'rating-asc', 'rating-desc'];
export class ReviewQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsIn(['true', 'false'])
  approved?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 2147483647 })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  productId?: number;

  @ApiPropertyOptional({ enum: sorts })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsIn(sorts)
  sort?: string;
}

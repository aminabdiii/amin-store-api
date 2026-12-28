import { ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { IsIn, IsString, Length, Matches, ValidateIf } from 'class-validator';
import { fail, PageQuery } from './http';

const day = /^[1-9]\d{3}-\d{2}-\d{2}$/;

export class AdminListQuery extends PageQuery {
  @ApiPropertyOptional({ maxLength: 254 })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsString()
  @Length(1, 254)
  @Matches(/\S/)
  search?: string;

  @ApiPropertyOptional({ format: 'date', description: 'First UTC day, inclusive' })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Matches(day)
  from?: string;

  @ApiPropertyOptional({ format: 'date', description: 'Last UTC day, inclusive' })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Matches(day)
  to?: string;
}

export class DateRangeQuery extends PickType(AdminListQuery, ['from', 'to']) {}

const titleSorts = ['newest', 'oldest', 'title-asc', 'title-desc'];
export class TitleQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: titleSorts })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsIn(titleSorts)
  sort?: string;
}

export function dateRange({ from, to }: DateRangeQuery) {
  function parse(value: string) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
      fail(400, 'INVALID_DATE', 'Invalid UTC calendar date');
    return date;
  }
  if (from && to && from > to) fail(400, 'INVALID_DATE_RANGE', 'Start date exceeds end date');
  const gte = from ? parse(from) : undefined;
  const lte = to ? parse(to) : undefined;
  lte?.setUTCHours(23, 59, 59, 999);
  return { gte, lte };
}

export function contains(search: string) {
  // Prisma uses ILIKE. Search terms such as usernames with underscores are literal.
  return { contains: search.trim().replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
}

export function numericId(search: string) {
  const value = search.trim();
  return /^\d+$/.test(value) && Number(value) <= 2147483647 ? Number(value) : undefined;
}

export function isUserId(search: string) {
  return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(search);
}

export function titleSearch(search?: string) {
  if (!search) return {};
  const id = numericId(search);
  return { OR: [{ title: contains(search) }, ...(id === undefined ? [] : [{ id }])] };
}

export function dateSort(sort?: string) {
  return { createdAt: sort === 'oldest' ? ('asc' as const) : ('desc' as const) };
}

export function titleSort(sort: string) {
  if (sort === 'title-asc') return { title: 'asc' as const };
  if (sort === 'title-desc') return { title: 'desc' as const };
  return dateSort(sort);
}

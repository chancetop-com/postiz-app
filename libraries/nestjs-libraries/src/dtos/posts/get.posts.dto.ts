import {
  IsOptional,
  IsString,
  IsDateString,
  IsInt,
  IsBoolean,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class GetPostsDto {
  @IsDateString()
  startDate: string;

  @IsDateString()
  endDate: string;

  @IsOptional()
  @IsString()
  customer: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.trim() !== '') {
      return Number(value);
    }
    return NaN;
  })
  page?: number;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value
  )
  includeAttachments?: boolean;
}

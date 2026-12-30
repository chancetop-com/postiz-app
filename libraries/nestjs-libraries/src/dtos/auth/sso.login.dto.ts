import { IsString, Matches } from 'class-validator';

export class SsoLoginDto {
  @Matches(/\S/)
  @IsString()
  auth_code: string;
}

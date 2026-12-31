import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';
import { Lower, Match, PASSWORD_MESSAGE, PASSWORD_REGEX, Trim } from '../../common/validation';

export class RegisterDto {
  @Trim() @IsString() @Length(2, 120) fullName: string;

  @Lower() @IsEmail({}, { message: 'Format email tidak valid' }) @MaxLength(160) email: string;

  @IsString() @Matches(PASSWORD_REGEX, { message: PASSWORD_MESSAGE }) password: string;

  @IsString() @Match('password') confirmPassword: string;

  /** opsional; bila kosong dibuat otomatis dari nama */
  @IsOptional() @Lower() @IsString() @Matches(/^[a-z0-9_]{3,30}$/, { message: 'Username 3-30 karakter: huruf kecil, angka, garis bawah' })
  username?: string;

  @IsOptional() @Trim() @IsString() @Matches(/^[0-9+][0-9\s-]{6,23}$/, { message: 'Nomor telepon tidak valid' })
  phone?: string;
}

export class LoginDto {
  @Lower() @IsEmail() email: string;
  @IsString() @MinLength(1) @MaxLength(72) password: string;
}

export class RefreshDto {
  @IsString() @Length(64, 64) refreshToken: string;
}

export class ForgotPasswordDto {
  @Lower() @IsEmail() email: string;
}

export class ResetPasswordDto {
  @IsString() @Length(64, 64) token: string;
  @IsString() @Matches(PASSWORD_REGEX, { message: PASSWORD_MESSAGE }) newPassword: string;
  @IsString() @Match('newPassword') confirmPassword: string;
}

export class ChangePasswordDto {
  @IsString() @MaxLength(72) currentPassword: string;
  @IsString() @Matches(PASSWORD_REGEX, { message: PASSWORD_MESSAGE }) newPassword: string;
  @IsString() @Match('newPassword') confirmPassword: string;
}

export class GoogleLoginDto {
  @IsString() @MaxLength(4096) idToken: string;
}

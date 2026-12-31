import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Module } from '@nestjs/common';
import { PasswordResetToken, RefreshToken, Role, User } from '../../entities/account.entity';
import {
  AuthUser,
  ClientInfo,
  ClientInfoType,
  CurrentUser,
  Public,
  ResponseMessage,
} from '../../common/decorators';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  GoogleLoginDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
} from './auth.dto';

const STRICT = { default: { limit: 10, ttl: 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(STRICT)
  @Post('register')
  register(@Body() dto: RegisterDto, @ClientInfo() c: ClientInfoType) {
    return this.auth.register(dto, c);
  }

  @Public()
  @Throttle(STRICT)
  @HttpCode(200)
  @ResponseMessage('Login berhasil')
  @Post('login')
  login(@Body() dto: LoginDto, @ClientInfo() c: ClientInfoType) {
    return this.auth.login(dto, c);
  }

  @Public()
  @Throttle(STRICT)
  @HttpCode(200)
  @ResponseMessage('Login berhasil')
  @Post('google')
  google(@Body() dto: GoogleLoginDto, @ClientInfo() c: ClientInfoType) {
    return this.auth.googleLogin(dto, c);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @ResponseMessage('Token diperbarui')
  @Post('refresh')
  refresh(@Body() dto: RefreshDto, @ClientInfo() c: ClientInfoType) {
    return this.auth.refresh(dto, c);
  }

  @Public()
  @HttpCode(200)
  @ResponseMessage('Berhasil keluar')
  @Post('logout')
  logout(@Body() dto: RefreshDto) {
    return this.auth.logout(dto);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @ResponseMessage('Jika email terdaftar, instruksi reset telah dikirim')
  @Post('forgot-password')
  forgot(@Body() dto: ForgotPasswordDto, @ClientInfo() c: ClientInfoType) {
    return this.auth.forgotPassword(dto, c);
  }

  @Public()
  @Throttle(STRICT)
  @HttpCode(200)
  @ResponseMessage('Kata sandi berhasil diubah')
  @Post('reset-password')
  reset(@Body() dto: ResetPasswordDto, @ClientInfo() c: ClientInfoType) {
    return this.auth.resetPassword(dto, c);
  }

  @HttpCode(200)
  @ResponseMessage('Kata sandi berhasil diubah')
  @Post('change-password')
  change(@CurrentUser() u: AuthUser, @Body() dto: ChangePasswordDto, @ClientInfo() c: ClientInfoType) {
    return this.auth.changePassword(u.id, dto, c);
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([User, Role, RefreshToken, PasswordResetToken])],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}

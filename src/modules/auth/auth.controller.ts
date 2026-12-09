import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post, UnauthorizedException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { MessageResponseDto } from '../../common/dto/message-response.dto';
import { ChangePasswordDto } from '../users/dto/change-password.dto';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { LegalService } from '../legal/legal.service';
import { AuthService } from './auth.service';
import { TravelerCoreSsoService } from './traveler-core-sso.service';
import { TravelerCoreProfileService } from '../traveler-core/traveler-core-profile.service';
import { CurrentUser, Public } from './decorators';
import { Client } from './decorators/client-info.decorator';
import { ClientInfo } from './tokens.service';
import {
  AuthResponseDto,
  CreateMobileHandoffDto,
  ContinueWithTravelerCoreDto,
  ExchangeMobileHandoffDto,
  ForgotPasswordDto,
  LoginDto,
  SocialLoginDto,
  OrganizationRegisterDto,
  RefreshTokenDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyOtpDto,
  VerifyOtpResponseDto,
} from './dto';
import { ResponseTitle } from '../../common/response/api-response';
import { AUTH_LIMITS, RateLimit } from '../../common/rate-limit/rate-limit.decorator';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly usersService: UsersService,
    private readonly legal: LegalService,
    private readonly travelerCore: TravelerCoreSsoService,
    private readonly sharedProfile: TravelerCoreProfileService,
  ) {}

  @Public()
  @Post('register')
  @RateLimit(AUTH_LIMITS.register, AUTH_LIMITS.sendCodeEmailMinute, AUTH_LIMITS.sendCodeEmailHour)
  @ApiOperation({ summary: 'Sign up as a user' })
  @ApiCreatedResponse({ type: MessageResponseDto })
  @ApiConflictResponse({ description: 'Email already registered' })
  @ResponseTitle('Verification code sent')
  async register(@Body() dto: RegisterDto): Promise<MessageResponseDto> {
    await this.travelerCore.assertNoExistingAccount(dto.email);
    return this.authService.register(dto);
  }

  @Public()
  @Post('register-organization')
  @RateLimit(AUTH_LIMITS.register, AUTH_LIMITS.sendCodeEmailMinute, AUTH_LIMITS.sendCodeEmailHour)
  @ApiOperation({ summary: 'Sign up an organization account' })
  @ApiCreatedResponse({ type: MessageResponseDto })
  @ResponseTitle('Organization verification code sent')
  registerOrganization(@Body() dto: OrganizationRegisterDto): Promise<MessageResponseDto> {
    return this.authService.registerOrganization(dto);
  }

  @Public()
  @Post('verify-registration')
  @RateLimit(AUTH_LIMITS.verifyCode, AUTH_LIMITS.perAccount)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify an email address and activate the new account' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid, expired or locked verification code' })
  @ResponseTitle('Email verified')
  verifyRegistration(
    @Body() dto: VerifyOtpDto,
    @Client() client: ClientInfo,
  ): Promise<AuthResponseDto> {
    // The email code just proved ownership of the email.
    return this.authService.verifyRegistration(dto, client).then(async (result) => {
      await this.authService.provisionSharedFirebaseAccount(dto.email, dto.password);
      return this.travelerCore.share(result, { verifiedEmail: true, password: dto.password });
    });
  }

  @Public()
  @Post('login')
  @RateLimit(AUTH_LIMITS.signIn, AUTH_LIMITS.perAccount)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log in with email and password' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ description: 'Invalid email or password' })
  @ResponseTitle('Login successful')
  async login(@Body() dto: LoginDto, @Client() client: ClientInfo): Promise<AuthResponseDto> {
    // Active GoCity accounts have a verified email (activation code).
    try {
      const result = await this.authService.login(dto, client);
      return this.travelerCore.share(result, { verifiedEmail: true, password: dto.password });
    } catch (error) {
      // A SmartTravel-created shared account has no GoCity row yet: the same
      // verified credential can create it here without a second sign-up.
      if (!(error instanceof UnauthorizedException)) throw error;
      return this.travelerCore.loginWithSharedCredentials(dto.email, dto.password, dto.acceptTerms, client);
    }
  }

  @Public()
  @Post('oauth/login')
  @RateLimit(AUTH_LIMITS.signIn)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log in with a Firebase ID token from Google or Facebook sign-in' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ description: 'The provider token is invalid or the provider is not configured' })
  @ResponseTitle('Login successful')
  oauthLogin(@Body() dto: SocialLoginDto, @Client() client: ClientInfo): Promise<AuthResponseDto> {
    // Google asserts a verified email; Facebook may not, so Facebook sign-ins are not shared.
    return this.authService.oauthLogin(dto, client).then((r) => this.travelerCore.share(r, { verifiedEmail: dto.provider === 'google' }));
  }

  @Public()
  @Post('traveler-core/continue')
  @RateLimit(AUTH_LIMITS.signIn)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Continue with the account signed in to another Traveler app',
    description: 'Send the accessToken from TravelerCore GET /api/sso/continue. Finds the GoCity account by its TravelerCore subject, links an existing account with the same email on first use, or creates one (acceptTerms required).',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ description: 'The shared session is invalid, expired or signed out' })
  @ApiConflictResponse({ description: 'The GoCity account with this email is linked to a different Traveler account' })
  @ResponseTitle('Login successful')
  continueWithTravelerCore(@Body() dto: ContinueWithTravelerCoreDto, @Client() client: ClientInfo): Promise<AuthResponseDto> {
    // Core already holds this session in its cookie (rotated by /sso/continue), so nothing is shared back.
    return this.travelerCore.continueWith(dto.accessToken, dto.acceptTerms, client);
  }

  @Post('mobile-handoff/create')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a one-time code to continue in the other native Traveler app' })
  createMobileHandoff(@CurrentUser('id') userId: number, @Body() dto: CreateMobileHandoffDto) {
    return this.travelerCore.createMobileHandoff(userId, dto.targetClient);
  }

  @Public()
  @Post('mobile-handoff/exchange')
  @RateLimit(AUTH_LIMITS.signIn)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Exchange a one-time code delivered by the SmartTravel App/Universal Link' })
  exchangeMobileHandoff(@Body() dto: ExchangeMobileHandoffDto, @Client() client: ClientInfo): Promise<AuthResponseDto> {
    return this.travelerCore.exchangeMobileHandoff(dto.code, dto.acceptTerms, client);
  }

  @Public()
  @Post('refresh')
  @RateLimit(AUTH_LIMITS.session)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get a new access token with your refresh token',
    description:
      'Call this when a request returns 401 because the access token expired. Returns a new ' +
      'access token AND a new refresh token; the old refresh token stops working, so save the ' +
      'new one. Using an old refresh token again logs that login out everywhere.',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ description: 'Invalid, expired, reused or revoked refresh token' })
  @ResponseTitle('Token refreshed')
  refresh(@Body() dto: RefreshTokenDto, @Client() client: ClientInfo): Promise<AuthResponseDto> {
    return this.authService.refresh(dto.refreshToken, client);
  }

  @Public()
  @Post('logout')
  @RateLimit(AUTH_LIMITS.session)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Log out this device',
    description: 'Revokes the given refresh token. Works even if the access token has expired.',
  })
  @ApiOkResponse({ description: 'response_body is null' })
  @ResponseTitle('Logged out')
  logout(@Body() dto: RefreshTokenDto): Promise<void> {
    return this.authService.logout(dto.refreshToken);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Log out all my devices (revokes every refresh token)' })
  @ApiOkResponse({ description: 'response_body is null' })
  @ResponseTitle('Logged out everywhere')
  logoutAll(@CurrentUser('id') userId: number): Promise<void> {
    return this.authService.logoutAll(userId);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get the logged-in user' })
  @ApiOkResponse({ type: User })
  @ResponseTitle('Current user fetched')
  async me(@CurrentUser('id') userId: number): Promise<User> {
    // Pick up profile changes made in SmartTravel (shared through TravelerCore).
    await this.sharedProfile.pull(userId);
    const user = await this.usersService.findOne(userId);
    user.legal = await this.legal.status(userId);
    return user;
  }

  @Patch('change-password')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Change my password',
    description:
      'Returns a new token pair. All other sessions end: older access tokens stop working and ' +
      'every refresh token is revoked.',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiBadRequestResponse({ description: 'Current password is incorrect' })
  @ResponseTitle('Password changed')
  changePassword(
    @CurrentUser('id') userId: number,
    @Body() dto: ChangePasswordDto,
    @Client() client: ClientInfo,
  ): Promise<AuthResponseDto> {
    return this.authService.changePassword(userId, dto, client);
  }

  @Public()
  @Post('forgot-password')
  @RateLimit(AUTH_LIMITS.sendCodeIp, AUTH_LIMITS.sendCodeEmailMinute, AUTH_LIMITS.sendCodeEmailHour)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset step 1: email a 6-digit code' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ResponseTitle('Verification code sent')
  forgotPassword(@Body() dto: ForgotPasswordDto): Promise<MessageResponseDto> {
    return this.authService.forgotPassword(dto.email);
  }

  @Public()
  @Post('verify-otp')
  @RateLimit(AUTH_LIMITS.verifyCode, AUTH_LIMITS.perAccount)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset step 2: verify the code and get a reset token' })
  @ApiOkResponse({ type: VerifyOtpResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid or expired code, or too many attempts' })
  @ResponseTitle('Code verified')
  verifyOtp(@Body() dto: VerifyOtpDto): Promise<VerifyOtpResponseDto> {
    return this.authService.verifyOtp(dto);
  }

  @Public()
  @Post('reset-password')
  @RateLimit(AUTH_LIMITS.verifyCode, AUTH_LIMITS.perAccount)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset step 3: set a new password with the reset token' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid or expired reset token' })
  @ResponseTitle('Password reset')
  resetPassword(@Body() dto: ResetPasswordDto): Promise<MessageResponseDto> {
    return this.authService.resetPassword(dto);
  }
}

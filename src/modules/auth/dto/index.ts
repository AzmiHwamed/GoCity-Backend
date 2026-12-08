import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsHexadecimal,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  Matches,
} from 'class-validator';
import { IsStrongPassword, ToLowerTrim } from '../../../common/validators';
import { CreateUserDto } from '../../users/dto/create-user.dto';
import { User } from '../../users/entities/user.entity';

/** Public registration creates standard user accounts only. Admins create organizations. */
export class RegisterDto extends OmitType(CreateUserDto, ['role', 'organizationName'] as const) {
  @ApiProperty({ example: true, description: 'Must be true: the user ticked "I agree to the Terms of Use and Privacy Policy". Records the current versions.' })
  @Equals(true, { message: 'You must accept the Terms of Use and Privacy Policy to create an account' })
  acceptTerms: boolean;
}

/** Public registration payload for a business that publishes reusable programs. */
export class OrganizationRegisterDto extends OmitType(CreateUserDto, ['role'] as const) {
  @ApiProperty({ example: true, description: 'Must be true: the organization accepts the Terms of Use and Privacy Policy.' })
  @Equals(true, { message: 'You must accept the Terms of Use and Privacy Policy to create an account' })
  acceptTerms: boolean;
}

export class LoginDto {
  @ApiProperty({ example: 'jane@example.com' })
  @IsEmail()
  @ToLowerTrim()
  email: string;

  @ApiProperty({ example: 'Str0ngPass!' })
  @IsString()
  @IsNotEmpty()
  password: string;

  @ApiPropertyOptional({
    example: true,
    description: 'The user ticked "I agree to the Terms of Use and Privacy Policy". Required when they have not accepted the current versions yet; records the acceptance.',
  })
  @IsOptional()
  @IsBoolean()
  acceptTerms?: boolean;
}

export class SocialLoginDto {
  @ApiProperty({ enum: ['google', 'facebook'] })
  @IsString()
  @Matches(/^(google|facebook)$/)
  provider: 'google' | 'facebook';

  @ApiPropertyOptional({ description: 'Firebase ID token returned after provider sign-in' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  firebaseIdToken?: string;

  @ApiPropertyOptional({ description: 'Google ID token from Google Identity Services' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  googleIdToken?: string;

  @ApiPropertyOptional({ description: 'Facebook access token from Facebook Login' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  facebookAccessToken?: string;

  @ApiPropertyOptional({
    example: true,
    description: 'Required only when this social identity creates a new GoCity account',
  })
  @IsOptional()
  @IsBoolean()
  acceptTerms?: boolean;

  @ApiPropertyOptional({
    description:
      'Go City password of the existing account with this email. Needed once to connect Facebook to an account that was not created with it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  password?: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'jane@example.com' })
  @IsEmail()
  @ToLowerTrim()
  email: string;
}

export class VerifyOtpDto extends ForgotPasswordDto {
  @ApiProperty({ example: '123456', description: '6-digit code from the email' })
  @Matches(/^\d{6}$/, { message: 'otp must be a 6-digit code' })
  otp: string;

  @ApiPropertyOptional({ format: 'password', description: 'Password chosen during sign-up; used only after successful email verification to create the shared Traveler identity.' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  password?: string;
}

export class ResetPasswordDto {
  @ApiProperty({ description: 'Token returned by /auth/verify-otp' })
  @IsHexadecimal()
  @Length(64, 64)
  resetToken: string;

  @ApiProperty({ example: 'NewStr0ngPass', minLength: 8 })
  @IsStrongPassword()
  newPassword: string;
}

export class AuthResponseDto {
  @ApiProperty()
  accessToken: string;

  @ApiProperty({ example: 'Bearer' })
  tokenType: 'Bearer';

  @ApiProperty({ example: '15m', description: 'Access token lifetime' })
  expiresIn: string;

  @ApiProperty({
    example: 'kq0W2m...',
    description: 'Send to POST /auth/refresh when the access token expires. Store it securely.',
  })
  refreshToken: string;

  @ApiProperty()
  refreshTokenExpiresAt: Date;

  @ApiProperty({ type: () => User })
  user: User;

  @ApiPropertyOptional({ description: 'TravelerCore refresh token. The web app posts it to TravelerCore POST /api/sso/session so SmartTravel signs in automatically. Absent when TravelerCore is not configured or unavailable.' })
  travelerCoreRefreshToken?: string;
}

export class ContinueWithTravelerCoreDto {
  @ApiProperty({ description: 'TravelerCore access token returned by GET /api/sso/continue (called by the web app with credentials)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  accessToken: string;

  @ApiPropertyOptional({ example: true, description: 'Required when this creates a new GoCity account or the current terms are not accepted yet' })
  @IsOptional()
  @IsBoolean()
  acceptTerms?: boolean;
}

export class CreateMobileHandoffDto {
  @ApiProperty({ example: 'smarttravel', description: 'Registered TravelerCore target app.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  targetClient: string;
}

export class ExchangeMobileHandoffDto {
  @ApiProperty({ description: 'Single-use code supplied by the verified SmartTravel App/Universal Link.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  code: string;

  @ApiPropertyOptional({ example: true, description: 'Required only if this creates a new GoCity account.' })
  @IsOptional()
  @IsBoolean()
  acceptTerms?: boolean;
}

export class RefreshTokenDto {
  @ApiProperty({ description: 'The refreshToken from login, register or the previous refresh' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  refreshToken: string;
}

export class VerifyOtpResponseDto {
  @ApiProperty({ description: 'Send this to /auth/reset-password' })
  resetToken: string;

  @ApiProperty({ example: 900, description: 'Seconds until the token expires' })
  expiresIn: number;
}

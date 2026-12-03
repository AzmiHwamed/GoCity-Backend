import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsersService } from '../../users/users.service';
import { AuthUser, JwtPayload } from '../interfaces/auth-user.interface';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly usersService: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('auth.jwtSecret'),
    });
  }

  /** Runs on every authenticated request; rejects deleted/disabled users and pre-reset tokens. */
  async validate(payload: JwtPayload): Promise<AuthUser> {
    const user = await this.usersService.findByIdWithTravelerCoreSubject(payload.sub);
    if (!user || !user.isActive) throw new UnauthorizedException();

    if (
      user.passwordChangedAt &&
      (payload.iat ?? 0) < Math.floor(user.passwordChangedAt.getTime() / 1000)
    ) {
      throw new UnauthorizedException('Password was changed, please log in again');
    }

    if (!user.travelerCoreSubject) {
      throw new ForbiddenException({
        code: 'TRAVELER_CORE_LINK_REQUIRED',
        message: 'Finish signing in through Traveler Core before accessing GoCity data.',
      });
    }
    return { id: user.id, email: user.email, role: user.role, travelerCoreSubject: user.travelerCoreSubject };
  }
}

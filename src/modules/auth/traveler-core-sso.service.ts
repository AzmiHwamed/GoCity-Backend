import { BadRequestException, ConflictException, HttpException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { LegalService } from '../legal/legal.service';
import { AuthService } from './auth.service';
import { AuthResponseDto } from './dto';
import { ClientInfo } from './tokens.service';
import { TravelerCoreClient, TravelerCoreTokens } from './traveler-core.client';
import { TravelerCoreProfileService } from '../traveler-core/traveler-core-profile.service';

/**
 * How GoCity authenticated the user. A Core identity is only obtained or created for an email
 * GoCity has verified (activated accounts, the email-code step, Google), never for an unverified
 * one (e.g. Facebook), so linking accounts by email across products stays safe.
 */
export type CoreShareProof = { verifiedEmail: boolean; password?: string };

/**
 * Single sign-on with SmartTravel through TravelerCore.
 * - `share` runs after a GoCity sign-in: it obtains Core tokens for the same person, links the
 *   Core `subject` to the GoCity user and returns the Core refresh token, which the web app stores
 *   in Core's httpOnly cookie (POST {core}/api/sso/session).
 * - `continueWith` turns a Core access token (from GET {core}/api/sso/continue) into a normal
 *   GoCity session, linking an existing account by email or creating one.
 * Core outages never block a normal GoCity sign-in.
 */
@Injectable()
export class TravelerCoreSsoService {
  private readonly logger = new Logger(TravelerCoreSsoService.name);
  constructor(
    private readonly core: TravelerCoreClient,
    private readonly auth: AuthService,
    private readonly users: UsersService,
    private readonly legal: LegalService,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly sharedProfile: TravelerCoreProfileService,
  ) {}

  async share(result: AuthResponseDto, proof: CoreShareProof): Promise<AuthResponseDto> {
    if (!this.core.enabled || !result.user?.isActive) return result;
    try {
      const tokens = await this.coreTokens(result.user, proof);
      if (!tokens) {
        this.logger.log(`Sign-in of user ${result.user.id} not shared with TravelerCore (${proof.verifiedEmail ? 'Core refused to create the identity' : 'email not verified by this sign-in method'})`);
        return result;
      }
      if (!(await this.link(result.user.id, tokens.subject))) return result;
      // Apply profile changes made in SmartTravel, or seed the shared profile from GoCity.
      await this.sharedProfile.pull(result.user.id, true);
      this.logger.log(`Shared sign-in of user ${result.user.id} with TravelerCore`);
      return { ...result, travelerCoreRefreshToken: tokens.refreshToken };
    } catch (error) {
      this.logger.warn(`Could not share the session with TravelerCore: ${(error as Error).message}`);
      return result;
    }
  }

  async assertNoExistingAccount(email: string): Promise<void> {
    if (!this.core.enabled) return;
    if ((await this.core.exists(email)).exists) throw new ConflictException('A TravelerCore account already exists for this email. Sign in instead.');
  }

  async continueWith(accessToken: string, acceptTerms: boolean | undefined, client?: ClientInfo, password?: string): Promise<AuthResponseDto> {
    if (!this.core.enabled) throw new UnauthorizedException('Continuing with another Traveler app is unavailable');
    let traveler;
    try {
      traveler = await this.core.validate(accessToken);
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 401) throw new UnauthorizedException('Your shared Traveler session expired. Please sign in again.');
      throw error;
    }
    const email = traveler.email?.trim().toLowerCase();

    let user = await this.userRepo.findOne({ where: { travelerCoreSubject: traveler.id } });
    if (!user && email) {
      const byEmail = await this.users.findByEmail(email);
      if (byEmail) {
        const linked = await this.userRepo.findOne({ where: { id: byEmail.id }, select: { id: true, travelerCoreSubject: true } });
        if (linked?.travelerCoreSubject && linked.travelerCoreSubject !== traveler.id) {
          throw new ConflictException('This GoCity account is connected to a different Traveler account. Sign in with your GoCity password.');
        }
        // Matching emails only prove ownership when Core says the email was verified. Otherwise anyone
        // could create a Traveler identity with someone else's email and take over their GoCity account.
        if (traveler.emailVerified !== true) {
          throw new ConflictException('A GoCity account with this email already exists. Sign in to it with your GoCity password to connect it to your Traveler account.');
        }
        await this.userRepo.update(byEmail.id, { travelerCoreSubject: traveler.id });
        user = byEmail;
      }
    }
    if (!user) {
      if (!email) throw new BadRequestException('Your other Traveler account has no email address. Please sign up with email.');
      if (!acceptTerms) throw new BadRequestException('Accept the Terms of Use and Privacy Policy to create an account');
      user = await this.users.create({
        email,
        firstName: traveler.firstName || 'Traveller',
        lastName: traveler.lastName || 'User',
        // A direct shared-password sign-in may provision this local account. SSO-only
        // continuation retains an unusable local password.
        password: password ?? randomBytes(32).toString('hex'),
      });
      await this.userRepo.update(user.id, { travelerCoreSubject: traveler.id });
      await this.legal.accept(user.id);
    }
    await this.sharedProfile.pull(user.id, true);
    return this.auth.signInAs(user.id, acceptTerms, client);
  }

  /** Authenticates against the shared identity, then provisions/signs in to GoCity. */
  async loginWithSharedCredentials(email: string, password: string, acceptTerms: boolean | undefined, client?: ClientInfo) {
    if (!this.core.enabled) throw new UnauthorizedException('Invalid email or password');
    const tokens = await this.core.login({ email, password });
    return this.continueWith(tokens.accessToken, acceptTerms, client, password);
  }

  /** Creates a 60-second, single-use code for the other native Traveler app. */
  async createMobileHandoff(userId: number, targetClient: string) {
    if (!this.core.enabled) throw new UnauthorizedException('TravelerCore mobile handoff is unavailable');
    const user = await this.userRepo.findOne({ where: { id: userId }, select: { id: true, travelerCoreSubject: true } });
    if (!user?.travelerCoreSubject) throw new ConflictException('Sign in again before continuing in another Traveler app.');
    return this.core.createMobileHandoff(user.travelerCoreSubject, targetClient);
  }

  /** Redeems a code delivered through SmartTravel's verified App/Universal Link. */
  async exchangeMobileHandoff(code: string, acceptTerms?: boolean, client?: ClientInfo) {
    const tokens = await this.core.exchangeMobileHandoff(code);
    return this.continueWith(tokens.accessToken, acceptTerms, client);
  }

  private async coreTokens(user: User, proof: CoreShareProof): Promise<TravelerCoreTokens | null> {
    if (!proof.verifiedEmail) return null;
    try {
      return await this.core.issue(user.email);
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      // 409: a Traveler identity with this email exists but its email was never verified, so it may
      // belong to someone else. Don't connect to it; the person can link it by signing in to it.
      if (error.getStatus() === 409) return null;
      if (error.getStatus() !== 401) throw error;
    }
    // No Core identity yet. Reuse the GoCity password when we have it; passwordless users never
    // sign in to Core directly, so give theirs an unguessable one.
    const tokens = await this.registerOrSkip({
      email: user.email,
      password: proof.password ?? randomBytes(32).toString('hex'),
      firstName: user.firstName || undefined,
      lastName: user.lastName || undefined,
      // Only reached with a GoCity-verified email (see `proof.verifiedEmail` above).
      emailVerified: true,
    });
    if (tokens) {
      // SmartTravel new accounts start with 30 tokens. Give GoCity-created shared identities the
      // same welcome balance in TravelerCore's shared wallet. The stable local user ID makes a
      // retried registration safe: Core records this grant only once.
      await this.core.walletGrant(tokens.subject, 30, 'GoCity welcome tokens', `gocity:welcome:${user.id}`);
    }
    return tokens;
  }

  private async registerOrSkip(body: { email: string; password: string; firstName?: string; lastName?: string; emailVerified?: boolean }) {
    try {
      return await this.core.register(body);
    } catch (error) {
      // 409: created concurrently; 400: the password does not meet Core's policy.
      if (error instanceof HttpException && [400, 409].includes(error.getStatus())) return null;
      throw error;
    }
  }

  /** Stores the Core subject on first link; refuses to share when the user is linked to someone else. */
  private async link(userId: number, subject: string): Promise<boolean> {
    const stored = await this.userRepo.findOne({ where: { id: userId }, select: { id: true, travelerCoreSubject: true } });
    if (stored?.travelerCoreSubject && stored.travelerCoreSubject !== subject) {
      this.logger.warn(`User ${userId} is linked to a different traveler; not sharing the session`);
      return false;
    }
    if (!stored?.travelerCoreSubject) await this.userRepo.update(userId, { travelerCoreSubject: subject });
    return true;
  }
}

import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { TravelerCoreClient } from '../auth/traveler-core.client';

/** Metered GoCity features and their TravelerCore price names. */
export type MeteredService = 'tripPlan';
const DEFAULT_COST: Record<MeteredService, number> = { tripPlan: 8 };
const PRICE_CACHE_MS = 60_000;

/** A successful charge; pass it to `refund` when the paid operation fails. */
export type TokenCharge = { subject: string; key: string; cost: number; availableTokens: number };

/**
 * GoCity side of the token wallet shared with SmartTravel. Balances live only in TravelerCore;
 * GoCity never stores tokens. Disabled (features stay free) when TravelerCore is not configured.
 */
@Injectable()
export class TravelerCoreWalletService {
  private readonly logger = new Logger(TravelerCoreWalletService.name);
  private prices: { at: number; values: Record<string, number> } | null = null;

  constructor(
    private readonly core: TravelerCoreClient,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  get enabled() {
    return this.core.enabled;
  }

  async cost(service: MeteredService): Promise<number> {
    if (!this.prices || Date.now() - this.prices.at > PRICE_CACHE_MS) {
      try {
        const list = await this.core.walletPrices();
        this.prices = { at: Date.now(), values: Object.fromEntries(list.map((p) => [p.service, p.tokenCost])) };
      } catch (error) {
        this.logger.warn(`Could not load token prices: ${(error as Error).message}`);
        if (!this.prices) return DEFAULT_COST[service];
      }
    }
    return this.prices.values[service] ?? DEFAULT_COST[service];
  }

  /** Balance for the wallet screen. `linked` is false when the user has no shared Traveler account yet. */
  async summary(userId: number) {
    if (!this.enabled) return { enabled: false, linked: false, availableTokens: 0, prices: {} as Record<string, number> };
    const tripPlan = await this.cost('tripPlan');
    const subject = await this.subject(userId);
    if (!subject) return { enabled: true, linked: false, availableTokens: 0, prices: { tripPlan } };
    try {
      const { availableTokens } = await this.core.walletBalance(subject);
      return { enabled: true, linked: true, availableTokens, prices: { tripPlan } };
    } catch (error) {
      // Linked before Core recorded links: shown as "not connected" until the next sign-in.
      if (error instanceof HttpException && error.getStatus() === HttpStatus.FORBIDDEN) return { enabled: true, linked: false, availableTokens: 0, prices: { tripPlan } };
      throw error;
    }
  }

  /**
   * Takes the price of `service` from the user's shared wallet. Returns null when the wallet is
   * disabled (feature stays free). Throws 402 when the user has too few tokens or no shared account.
   */
  async charge(userId: number, service: MeteredService, reason: string): Promise<TokenCharge | null> {
    if (!this.enabled) return null;
    const cost = await this.cost(service);
    if (cost <= 0) return null;
    const notConnected = () => new HttpException({ code: 'TRAVELER_ACCOUNT_REQUIRED', message: 'AI features use Traveler tokens. Sign out and sign in again with your email and password or Google to connect your Traveler account.', requiredTokens: cost, availableTokens: 0 }, HttpStatus.PAYMENT_REQUIRED);
    const subject = await this.subject(userId);
    if (!subject) throw notConnected();
    const key = `gocity:${service}:${userId}:${randomUUID()}`;
    try {
      const { availableTokens } = await this.core.walletSpend(subject, cost, reason, key);
      return { subject, key, cost, availableTokens };
    } catch (error) {
      // Linked before Core recorded links: the next sign-in connects the wallet.
      if (error instanceof HttpException && error.getStatus() === HttpStatus.FORBIDDEN) throw notConnected();
      if (error instanceof HttpException && error.getStatus() === HttpStatus.PAYMENT_REQUIRED) {
        const body = error.getResponse() as { availableTokens?: number };
        throw new HttpException({ code: 'NOT_ENOUGH_TOKENS', message: `Not enough tokens: ${reason} costs ${cost} tokens and you have ${body.availableTokens ?? 0}. Buy more tokens in SmartTravel.`, requiredTokens: cost, availableTokens: body.availableTokens ?? 0 }, HttpStatus.PAYMENT_REQUIRED);
      }
      throw error;
    }
  }

  /** Gives the tokens back after the paid operation failed. Safe to retry; never throws. */
  async refund(charge: TokenCharge | null, reason: string): Promise<void> {
    if (!charge) return;
    try {
      await this.core.walletRefund(charge.subject, charge.key, reason);
    } catch (error) {
      this.logger.error(`Could not refund ${charge.cost} tokens (${charge.key}): ${(error as Error).message}`);
    }
  }

  private async subject(userId: number) {
    const user = await this.users.findOne({ where: { id: userId }, select: { id: true, travelerCoreSubject: true } });
    return user?.travelerCoreSubject ?? null;
  }
}

import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { CurrencyService } from '../currency/currency.service';
import { MoyasarClient, MoyasarInvoice, fromMinorUnits, toMinorUnits } from '../organizations/payments/moyasar.client';
import { TravelerCoreClient } from '../auth/traveler-core.client';
import { TokenPurchase, TokenPurchaseStatus } from './token-purchase.entity';

const MIN_AMOUNT = 100;
const FAILED_INVOICE = new Set(['failed', 'canceled', 'expired', 'voided']);

/**
 * Buying Traveler tokens in GoCity. Packages come from TravelerCore (managed in SmartTravel's
 * admin), payment goes through GoCity's Moyasar account, and a paid purchase is credited to the
 * shared TravelerCore wallet with an idempotency key, so it is added exactly once even when the
 * return page and Moyasar's callback both report it.
 */
@Injectable()
export class TokenPurchasesService {
  private readonly logger = new Logger(TokenPurchasesService.name);

  constructor(
    @InjectRepository(TokenPurchase) private readonly purchases: Repository<TokenPurchase>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly dataSource: DataSource,
    private readonly core: TravelerCoreClient,
    private readonly moyasar: MoyasarClient,
    @Optional() private readonly currency?: CurrencyService,
  ) {}

  /** Packages with their price in the currency GoCity will charge. */
  async packages(userId: number) {
    if (!this.core.enabled) return { available: false, packages: [] };
    const list = await this.core.walletPackages();
    const currency = await this.chargeCurrency(userId);
    const packages = [];
    for (const item of list) {
      const price = await this.convert(item.price, item.currency, currency).catch(() => null);
      if (price == null) continue;
      packages.push({ id: item.id, name: item.name, description: item.description, tokenCount: item.tokenCount, price: Math.round(price * 100) / 100, currency });
    }
    return { available: this.moyasar.enabled, packages };
  }

  /** Creates a Moyasar checkout for one package. The traveler pays on Moyasar's hosted page. */
  async start(userId: number, packageId: string) {
    this.moyasar.assertEnabled();
    const subject = await this.subject(userId);
    if (!subject) {
      throw new HttpException({ code: 'TRAVELER_ACCOUNT_REQUIRED', message: 'Tokens are kept in your Traveler account. Sign out and sign in again with your email and password or Google to connect it, then buy tokens.' }, HttpStatus.PAYMENT_REQUIRED);
    }
    const item = (await this.core.walletPackages()).find((p) => p.id === packageId);
    if (!item) throw new NotFoundException('This token package is no longer available.');
    const currency = await this.chargeCurrency(userId);
    const amount = toMinorUnits(await this.convert(item.price, item.currency, currency), currency);
    if (amount < MIN_AMOUNT) throw new BadRequestException('This amount is too small to pay online.');

    const record = await this.purchases.save(this.purchases.create({
      userId, coreSubject: subject, packageId: item.id, packageName: item.name.slice(0, 150), tokenCount: item.tokenCount,
      amount, currency, status: TokenPurchaseStatus.INITIATED, moyasarInvoiceId: null, coreGrantedAt: null, message: null,
    }));
    const settings = this.moyasar.settings;
    const returnUrl = `${settings.appBaseUrl}/tokens?purchase=${record.id}`;
    let invoice: MoyasarInvoice;
    try {
      invoice = await this.moyasar.createInvoice({
        amount, currency,
        description: `${item.tokenCount} Traveler tokens · ${item.name}`.slice(0, 255),
        successUrl: returnUrl, backUrl: returnUrl,
        callbackUrl: settings.callbackUrl || undefined,
        metadata: { token_purchase_id: String(record.id), user_id: String(userId), package_id: item.id },
      });
    } catch (error) {
      await this.purchases.update(record.id, { status: TokenPurchaseStatus.FAILED, message: 'Could not create the checkout.' });
      throw error;
    }
    await this.purchases.update(record.id, { moyasarInvoiceId: invoice.id });
    return { ...this.view({ ...record, moyasarInvoiceId: invoice.id }), checkoutUrl: invoice.url };
  }

  /** Called by the return page: asks Moyasar for the invoice and applies it. */
  async verify(purchaseId: number, userId: number) {
    const record = await this.purchases.findOne({ where: { id: purchaseId, userId } });
    if (!record) throw new NotFoundException('Purchase not found.');
    if (record.moyasarInvoiceId && (record.status !== TokenPurchaseStatus.PAID || !record.coreGrantedAt)) {
      const invoice = await this.moyasar.fetchInvoice(record.moyasarInvoiceId);
      return this.view(await this.apply(record.id, invoice));
    }
    return this.view(record);
  }

  /** Moyasar callback for an invoice; returns false when the invoice is not a token purchase. */
  async handleCallback(invoiceId: string): Promise<boolean> {
    const record = await this.purchases.findOne({ where: { moyasarInvoiceId: invoiceId } });
    if (!record) return false;
    // Re-fetch rather than trust the callback body: the callback URL is public.
    await this.apply(record.id, await this.moyasar.fetchInvoice(invoiceId));
    return true;
  }

  async history(userId: number) {
    const rows = await this.purchases.find({ where: { userId }, order: { createdAt: 'DESC' }, take: 10 });
    return rows.map((row) => this.view(row));
  }

  private async apply(recordId: number, invoice: MoyasarInvoice): Promise<TokenPurchase> {
    const record = await this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOne(TokenPurchase, { where: { id: recordId }, lock: { mode: 'pessimistic_write' } });
      if (!locked) throw new NotFoundException('Purchase not found.');
      if (locked.status === TokenPurchaseStatus.INITIATED) {
        if (invoice.status === 'paid') {
          if (invoice.amount !== locked.amount || invoice.currency?.toUpperCase() !== locked.currency) {
            locked.status = TokenPurchaseStatus.FAILED;
            locked.message = 'The paid amount does not match this purchase.';
            this.logger.error(`Token purchase ${locked.id}: invoice ${invoice.id} amount/currency mismatch`);
          } else {
            locked.status = TokenPurchaseStatus.PAID;
            locked.message = null;
          }
        } else if (FAILED_INVOICE.has(invoice.status)) {
          locked.status = TokenPurchaseStatus.FAILED;
          locked.message = invoice.payments?.find((p) => p.source?.message)?.source?.message ?? 'The payment did not go through.';
        }
        await manager.save(locked);
      }
      return locked;
    });
    if (record.status === TokenPurchaseStatus.PAID && !record.coreGrantedAt) {
      try {
        await this.core.walletGrant(record.coreSubject, record.tokenCount, `GoCity token purchase · ${record.packageName}`, `gocity:token-purchase:${record.id}`);
        record.coreGrantedAt = new Date();
        await this.purchases.update(record.id, { coreGrantedAt: record.coreGrantedAt });
      } catch (error) {
        // Paid but not credited yet: the next verify/callback retries with the same key.
        this.logger.error(`Could not credit token purchase ${record.id}: ${(error as Error).message}`);
      }
    }
    return record;
  }

  private view(record: TokenPurchase) {
    return {
      id: record.id,
      packageId: record.packageId,
      packageName: record.packageName,
      tokenCount: record.tokenCount,
      amount: fromMinorUnits(record.amount, record.currency),
      currency: record.currency,
      status: record.status,
      credited: Boolean(record.coreGrantedAt),
      message: record.message,
      createdAt: record.createdAt,
    };
  }

  private async subject(userId: number) {
    const user = await this.users.findOne({ where: { id: userId }, select: { id: true, travelerCoreSubject: true } });
    return user?.travelerCoreSubject ?? null;
  }

  /** The first MOYASAR_CURRENCIES entry, or the user's preferred currency when it is accepted too. */
  private async chargeCurrency(userId: number) {
    const accepted = this.moyasar.settings.currencies?.length ? this.moyasar.settings.currencies : ['SAR'];
    if (accepted.length > 1) {
      const user = await this.users.findOne({ where: { id: userId }, select: { id: true, preferredCurrency: true } });
      const preferred = user?.preferredCurrency?.toUpperCase();
      if (preferred && accepted.includes(preferred)) return preferred;
    }
    return accepted[0];
  }

  private async convert(amount: number, from: string, to: string) {
    if (from.toUpperCase() === to.toUpperCase()) return amount;
    if (!this.currency) throw new BadRequestException(`Prices in ${from} are not available.`);
    const { rate } = await this.currency.rate(from, to);
    return amount * rate;
  }
}

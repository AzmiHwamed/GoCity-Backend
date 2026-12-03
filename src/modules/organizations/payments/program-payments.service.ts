import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CurrencyService } from '../../currency/currency.service';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { OrganizationsService } from '../organizations.service';
import {
  OrganizationBooking,
  OrganizationBookingPayment,
  OrganizationBookingStatus,
} from '../entities/organization-booking.entity';
import { OrganizationProgram } from '../entities/organization-program.entity';
import { ProgramPayment, ProgramPaymentStatus } from './program-payment.entity';
import { MoyasarClient, MoyasarInvoice, fromMinorUnits, toMinorUnits } from './moyasar.client';

/** Moyasar's smallest accepted amount, in minor units (1.00 SAR). */
const MIN_AMOUNT = 100;
const DEFAULT_CURRENCY = 'SAR';

/** Adds query parameters to a URL that may already have some. */
const withQuery = (url: string, params: Record<string, string>) => {
  const u = new URL(url);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  return u.toString();
};

/**
 * Program fees paid through Moyasar invoices (Moyasar's hosted checkout: card, Apple Pay, stc pay).
 *
 * 1. `start` checks the user may join, creates a Moyasar invoice with the secret key and returns
 *    its checkout `url`. The app opens it.
 * 2. After paying, Moyasar sends the payer to MOYASAR_RETURN_URL (or the web app's
 *    /payment-result) with `?payment=<id>&program=<id>`; that screen calls `verify`.
 * 3. Moyasar also posts the paid invoice to MOYASAR_CALLBACK_URL (`handleCallback`).
 * Both re-fetch the invoice from Moyasar and never trust what the app or the callback body say.
 * A paid invoice for the expected amount makes the user a participant.
 */
@Injectable()
export class ProgramPaymentsService {
  private readonly logger = new Logger(ProgramPaymentsService.name);

  constructor(
    @InjectRepository(ProgramPayment) private readonly payments: Repository<ProgramPayment>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly organizations: OrganizationsService,
    private readonly moyasar: MoyasarClient,
    @Optional() private readonly currencyService?: CurrencyService,
  ) {}

  /**
   * The currency to charge in: the payer's preferred currency when the Moyasar account accepts
   * it, else the program's, else the account's first currency (SAR by default).
   */
  private async chargeFor(userId: number, programCurrency: string, amount: number) {
    const accepted = this.moyasar.settings.currencies?.length
      ? this.moyasar.settings.currencies
      : [DEFAULT_CURRENCY];
    let currency = accepted[0];
    if (accepted.length > 1) {
      const user = await this.dataSource
        .getRepository(User)
        .findOne({ where: { id: userId }, select: { id: true, preferredCurrency: true } });
      const preferred = user?.preferredCurrency?.toUpperCase();
      if (preferred && accepted.includes(preferred)) currency = preferred;
      else if (accepted.includes(programCurrency)) currency = programCurrency;
    }
    if (currency === programCurrency) return { currency, amount, rate: null as number | null };
    if (!this.currencyService)
      throw new BadRequestException(`Payments in ${programCurrency} are not available.`);
    const { rate } = await this.currencyService.rate(programCurrency, currency);
    return { currency, amount: amount * rate, rate };
  }

  async start(
    programId: number,
    userId: number,
    payment: OrganizationBookingPayment = OrganizationBookingPayment.FULL,
    returnTo: 'app' | 'web' = 'app',
    accommodationIds?: number[],
  ) {
    this.moyasar.assertEnabled();
    const { program, existing, amountPaid, amountDue, accommodation } =
      await this.organizations.prepareJoin(programId, userId, payment, accommodationIds);
    if (existing?.status === OrganizationBookingStatus.JOINED)
      throw new BadRequestException('You already take part in this program.');
    if (amountPaid <= 0)
      throw new BadRequestException('This program is free. Join it without paying.');
    const programCurrency = (program.currency || DEFAULT_CURRENCY).toUpperCase();
    const charge = await this.chargeFor(userId, programCurrency, amountPaid);
    const currency = charge.currency;
    const amount = toMinorUnits(charge.amount, currency);
    if (amount < MIN_AMOUNT)
      throw new BadRequestException('This amount is too small to pay online.');

    const settings = this.moyasar.settings;
    const returnBase =
      returnTo === 'web' || !settings.returnUrl
        ? `${settings.appBaseUrl}/payment-result`
        : settings.returnUrl;

    const record = await this.payments.save(
      this.payments.create({
        programId,
        userId,
        payment,
        amount,
        currency,
        programAmount: amountPaid,
        programCurrency,
        exchangeRate: charge.rate,
        status: ProgramPaymentStatus.INITIATED,
        ...accommodation,
      }),
    );
    const returnUrl = withQuery(returnBase, {
      payment: String(record.id),
      program: String(programId),
    });
    const label = payment === OrganizationBookingPayment.DEPOSIT ? 'deposit' : 'full price';
    let invoice: MoyasarInvoice;
    try {
      invoice = await this.moyasar.createInvoice({
        amount,
        currency,
        description: [
          program.title,
          ...(accommodation.accommodationSelections ?? []).map((s) => s.optionName),
          label,
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 255),
        successUrl: returnUrl,
        backUrl: returnUrl,
        callbackUrl: settings.callbackUrl || undefined,
        metadata: {
          program_payment_id: String(record.id),
          program_id: String(programId),
          user_id: String(userId),
        },
      });
    } catch (error) {
      record.status = ProgramPaymentStatus.FAILED;
      record.message = 'Could not create the checkout.';
      await this.payments.save(record);
      throw error;
    }
    record.moyasarInvoiceId = invoice.id;
    await this.payments.save(record);
    return {
      ...this.view(record),
      checkoutUrl: invoice.url,
      amountDueAfter: amountDue,
      returnUrl,
    };
  }

  /** Called by the payment-result screen: fetch the invoice from Moyasar and apply it. */
  async verify(paymentId: number, userId: number) {
    const record = await this.payments.findOne({ where: { id: paymentId, userId } });
    if (!record) throw new NotFoundException('Payment not found.');
    if (!record.moyasarInvoiceId) return this.view(record);
    const invoice = await this.moyasar.fetchInvoice(record.moyasarInvoiceId);
    return this.view(await this.apply(record.id, invoice));
  }

  /** Moyasar posts the invoice object to MOYASAR_CALLBACK_URL when it is paid. */
  async handleCallback(body: Record<string, unknown>): Promise<boolean> {
    const id = body?.id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return true;
    const record = await this.payments.findOne({ where: { moyasarInvoiceId: id } });
    // Not a program payment: the caller tries token purchases next.
    if (!record) return false;
    // Re-fetch rather than trust the body: the callback URL is public.
    const invoice = await this.moyasar.fetchInvoice(id);
    await this.apply(record.id, invoice);
    return true;
  }

  /** The user's latest payment attempts for a program, newest first. */
  async history(programId: number, userId: number) {
    const records = await this.payments.find({
      where: { programId, userId },
      order: { createdAt: 'DESC' },
      take: 10,
    });
    return records.map((r) => this.view(r));
  }

  /**
   * Applies Moyasar's view of an invoice to our attempt, under a row lock so that the return
   * screen and the callback can't both create the booking.
   */
  private async apply(recordId: number, invoice: MoyasarInvoice) {
    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ProgramPayment);
      const bookings = manager.getRepository(OrganizationBooking);
      const record = await repo.findOne({
        where: { id: recordId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!record) throw new NotFoundException('Payment not found.');
      if (invoice.id !== record.moyasarInvoiceId)
        throw new BadRequestException('This invoice belongs to another checkout.');
      const reversed = invoice.status === 'refunded' || invoice.status === 'voided';
      if (record.status === ProgramPaymentStatus.PAID && !reversed) return record;

      const attempt =
        invoice.payments?.find((p) => p.status === 'paid' || p.status === 'captured') ??
        invoice.payments?.[invoice.payments.length - 1];
      if (attempt) {
        record.moyasarPaymentId = attempt.id;
        record.sourceType = attempt.source?.type?.slice(0, 20) ?? record.sourceType;
        record.message = attempt.source?.message?.slice(0, 255) ?? null;
      }

      if (invoice.status === 'paid') {
        if (
          invoice.amount !== record.amount ||
          invoice.currency?.toUpperCase() !== record.currency
        ) {
          this.logger.error(
            `Invoice ${invoice.id} is ${invoice.amount} ${invoice.currency}, expected ${record.amount} ${record.currency}`,
          );
          record.status = ProgramPaymentStatus.FAILED;
          record.message = 'The amount paid does not match the program fee.';
          return repo.save(record);
        }
        const program = await manager
          .getRepository(OrganizationProgram)
          .findOne({ where: { id: record.programId } });
        if (!program) throw new NotFoundException(`Program #${record.programId} not found`);
        // Bookings are kept in the program's currency, whatever currency was charged.
        const paid = record.programAmount ?? fromMinorUnits(record.amount, record.currency);
        // Program price plus the accommodation fee as it was at checkout.
        const total = (program.price ?? 0) + (record.accommodationFee ?? 0);
        // The place is given even if the program filled up meanwhile: the fee is already paid.
        const booking = await this.organizations.activateBooking(
          program,
          record.userId,
          {
            payment: record.payment,
            amountPaid: paid,
            amountDue: Math.max(0, (total > 0 ? total : paid) - paid),
            receiptNumber: record.moyasarPaymentId ?? invoice.id,
            accommodationSelections: record.accommodationSelections,
            accommodationFee: record.accommodationFee,
          },
          bookings,
        );
        record.status = ProgramPaymentStatus.PAID;
        record.bookingId = booking.id;
        record.paidAt = new Date();
        this.logger.log(
          `Invoice ${invoice.id} paid: user ${record.userId} joined program ${record.programId}`,
        );
      } else if (['failed', 'expired', 'canceled'].includes(invoice.status)) {
        record.status = ProgramPaymentStatus.FAILED;
      } else if (reversed) {
        record.status =
          invoice.status === 'refunded'
            ? ProgramPaymentStatus.REFUNDED
            : ProgramPaymentStatus.VOIDED;
        // A refunded fee gives up the place it paid for.
        if (record.bookingId) {
          const booking = await bookings.findOne({ where: { id: record.bookingId } });
          const receipts = [record.moyasarPaymentId, invoice.id];
          if (
            booking?.status === OrganizationBookingStatus.JOINED &&
            receipts.includes(booking.mockReceiptNumber)
          ) {
            booking.status = OrganizationBookingStatus.LEFT;
            booking.leftAt = new Date();
            await bookings.save(booking);
          }
        }
      }
      // initiated / on_hold: still waiting on the payer.
      return repo.save(record);
    });
  }

  /**
   * Everyone who booked one of the organizer's programs: what they chose, what they paid and what
   * is still due. Participants who left after paying are flagged `needsRefund` until Moyasar shows
   * the payment as refunded (refunds are made in the Moyasar dashboard; opening this list re-checks
   * those payments with Moyasar). Unpaid checkouts from the last 48 hours are listed as pending.
   */
  async programBookings(programId: number, organizationId: number) {
    const program = await this.organizations.ownedProgram(programId, organizationId);
    const bookingRepo = this.dataSource.getRepository(OrganizationBooking);
    const bookings = await bookingRepo.find({
      where: { programId },
      relations: { user: { avatar: true } },
      order: { joinedAt: 'ASC' },
    });
    const loadPayments = () =>
      this.payments.find({ where: { programId }, order: { createdAt: 'DESC', id: 'DESC' } });
    let payments = await loadPayments();
    const settled = [
      ProgramPaymentStatus.PAID,
      ProgramPaymentStatus.REFUNDED,
      ProgramPaymentStatus.VOIDED,
    ];
    const latestSettled = (bookingId: number) =>
      payments.find((p) => p.bookingId === bookingId && settled.includes(p.status));

    // Pick up refunds made in the Moyasar dashboard for people who left after paying.
    if (this.moyasar.enabled) {
      const toCheck = bookings
        .filter((b) => b.status === OrganizationBookingStatus.LEFT && b.amountPaid > 0)
        .map((b) => latestSettled(b.id))
        .filter(
          (p): p is ProgramPayment =>
            p?.status === ProgramPaymentStatus.PAID && !!p.moyasarInvoiceId,
        )
        .slice(0, 10);
      if (toCheck.length) {
        await Promise.all(
          toCheck.map((p) =>
            this.moyasar
              .fetchInvoice(p.moyasarInvoiceId!)
              .then((invoice) => this.apply(p.id, invoice))
              .catch((error) =>
                this.logger.warn(`Could not re-check invoice ${p.moyasarInvoiceId}: ${error}`),
              ),
          ),
        );
        payments = await loadPayments();
      }
    }

    const currency = (program.currency || DEFAULT_CURRENCY).toUpperCase();
    const person = (user?: User | null) =>
      user
        ? {
            id: user.id,
            firstName: user.firstName,
            lastName: user.lastName,
            email: user.email,
            avatar: user.avatar ?? null,
          }
        : null;

    const rows = bookings.map((b) => {
      const last = latestSettled(b.id);
      const refunded =
        last?.status === ProgramPaymentStatus.REFUNDED ||
        last?.status === ProgramPaymentStatus.VOIDED;
      const total = b.amountPaid + b.amountDue;
      const paymentStatus = refunded
        ? 'refunded'
        : total <= 0
          ? 'free'
          : b.amountPaid <= 0
            ? 'pending'
            : b.amountDue > 0
              ? 'partial'
              : 'paid';
      const needsRefund =
        b.status === OrganizationBookingStatus.LEFT && b.amountPaid > 0 && !refunded;
      return {
        id: b.id,
        kind: 'booking' as const,
        user: person(b.user),
        status: b.status,
        accommodations: b.accommodationSelections ?? [],
        accommodationFee: b.accommodationFee,
        payment: b.payment,
        total,
        amountPaid: b.amountPaid,
        amountDue: b.amountDue,
        currency,
        paymentStatus,
        needsRefund,
        refundAmount: needsRefund ? b.amountPaid : 0,
        receipt: last?.moyasarPaymentId ?? (b.amountPaid > 0 ? b.mockReceiptNumber : null),
        moyasarInvoiceId: last?.moyasarInvoiceId ?? null,
        joinedAt: b.joinedAt,
        leftAt: b.leftAt,
      };
    });

    // Checkouts started recently by people with no booking yet.
    const since = new Date(Date.now() - 48 * 3600 * 1000);
    const booked = new Set(bookings.map((b) => b.userId));
    const pendingByUser = new Map<number, ProgramPayment>();
    for (const p of payments)
      if (
        p.status === ProgramPaymentStatus.INITIATED &&
        p.createdAt > since &&
        !booked.has(p.userId) &&
        !pendingByUser.has(p.userId)
      )
        pendingByUser.set(p.userId, p);
    const users = pendingByUser.size
      ? await this.dataSource.getRepository(User).find({
          where: { id: In([...pendingByUser.keys()]) },
          relations: { avatar: true },
        })
      : [];
    const pending = [...pendingByUser.values()].map((p) => {
      // Organizers see the program's own currency, whatever the payer was charged in.
      const amount = p.programAmount ?? fromMinorUnits(p.amount, p.currency);
      return {
        id: -p.id,
        kind: 'checkout' as const,
        user: person(users.find((u) => u.id === p.userId)),
        status: 'checkout' as const,
        accommodations: p.accommodationSelections ?? [],
        accommodationFee: p.accommodationFee,
        payment: p.payment,
        total: null,
        amountPaid: 0,
        amountDue: amount,
        currency: p.programCurrency ?? p.currency,
        paymentStatus: 'pending' as const,
        needsRefund: false,
        refundAmount: 0,
        receipt: null,
        moyasarInvoiceId: p.moyasarInvoiceId,
        joinedAt: p.createdAt,
        leftAt: null,
      };
    });

    const joined = rows.filter((r) => r.status === OrganizationBookingStatus.JOINED);
    const toRefund = rows.filter((r) => r.needsRefund);
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
      programId,
      currency,
      summary: {
        participants: joined.length,
        left: rows.length - joined.length,
        collected: round(
          rows.filter((r) => r.paymentStatus !== 'refunded').reduce((s, r) => s + r.amountPaid, 0),
        ),
        outstanding: round(joined.reduce((s, r) => s + r.amountDue, 0)),
        refundsNeeded: toRefund.length,
        refundAmount: round(toRefund.reduce((s, r) => s + r.refundAmount, 0)),
        pendingCheckouts: pending.length,
      },
      bookings: [...rows, ...pending],
    };
  }

  private view(record: ProgramPayment) {
    return {
      id: record.id,
      programId: record.programId,
      status: record.status,
      payment: record.payment,
      amount: record.amount,
      currency: record.currency,
      displayAmount: fromMinorUnits(record.amount, record.currency),
      programAmount: record.programAmount ?? fromMinorUnits(record.amount, record.currency),
      programCurrency: record.programCurrency ?? record.currency,
      exchangeRate: record.exchangeRate,
      moyasarInvoiceId: record.moyasarInvoiceId,
      moyasarPaymentId: record.moyasarPaymentId,
      sourceType: record.sourceType,
      message: record.message,
      bookingId: record.bookingId,
      accommodationSelections: record.accommodationSelections,
      accommodationFee: record.accommodationFee,
      paidAt: record.paidAt,
      createdAt: record.createdAt,
    };
  }
}

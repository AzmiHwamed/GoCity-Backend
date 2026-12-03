import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  OrganizationBookingPayment,
  OrganizationBookingStatus,
} from '../entities/organization-booking.entity';
import { MoyasarClient, MoyasarInvoice, toMinorUnits } from './moyasar.client';
import { ProgramPaymentStatus } from './program-payment.entity';
import { ProgramPaymentsService } from './program-payments.service';

const settings = {
  baseUrl: 'https://api.moyasar.com/v1',
  secretKey: 'sk_test_x',
  callbackUrl: 'https://api.gocity.example/api/v1/payments/moyasar/callback',
  returnUrl: 'http://localhost:8081/payment-result',
  appBaseUrl: 'http://localhost:5175',
  currencies: ['SAR'],
};

function setup(
  programOverrides: Record<string, unknown> = {},
  opts: { preferredCurrency?: string; rates?: Record<string, number> } = {},
) {
  const program = { id: 7, title: 'Medina walk', price: 150, currency: 'SAR', ...programOverrides };
  const stored = new Map<number, Record<string, unknown>>();
  const payments = {
    create: jest.fn((v) => ({ ...v })),
    save: jest.fn(async (v) => {
      const row = { id: v.id ?? stored.size + 1, createdAt: new Date(), ...v };
      stored.set(row.id, row);
      Object.assign(v, row);
      return row;
    }),
    findOne: jest.fn(async ({ where }) => {
      const rows = [...stored.values()];
      const row = where.id
        ? stored.get(where.id)
        : rows.find((r) => r.moyasarInvoiceId === where.moyasarInvoiceId);
      return row && (!where.userId || row.userId === where.userId) ? { ...row } : null;
    }),
    find: jest.fn(async () => [...stored.values()]),
  };
  const bookings = {
    findOne: jest.fn().mockResolvedValue(null),
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn(async (v) => v),
  };
  const users = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(async () => ({ id: 9, preferredCurrency: opts.preferredCurrency ?? 'USD' })),
  };
  const currency = {
    rate: jest.fn(async (from: string, to: string) => ({
      from,
      to,
      rate: opts.rates?.[`${from}${to}`] ?? 1,
      date: '2026-11-25',
    })),
  };
  const programs = { findOne: jest.fn().mockResolvedValue(program) };
  const manager = {
    getRepository: jest.fn((entity: { name: string }) =>
      entity.name === 'ProgramPayment'
        ? payments
        : entity.name === 'OrganizationBooking'
          ? bookings
          : entity.name === 'User'
            ? users
            : programs,
    ),
  };
  const dataSource = {
    transaction: jest.fn((fn) => fn(manager)),
    getRepository: manager.getRepository,
  };
  const organizations = {
    prepareJoin: jest.fn(
      async (_id: number, _user: number, payment: OrganizationBookingPayment, picks?: number[]) => {
        const room = picks?.[0];
        const fee = room ? 50 : 0;
        const total = (program.price as number) + fee;
        return {
          program,
          existing: null,
          amountPaid: payment === OrganizationBookingPayment.DEPOSIT ? 50 : total,
          amountDue: payment === OrganizationBookingPayment.DEPOSIT ? total - 50 : 0,
          accommodation: room
            ? {
                accommodationSelections: [
                  {
                    groupId: 1,
                    groupName: 'Hotel stays',
                    optionId: room,
                    optionName: 'Double room',
                    fee,
                  },
                ],
                accommodationFee: fee,
              }
            : { accommodationSelections: null, accommodationFee: null },
        };
      },
    ),
    ownedProgram: jest.fn(async () => program),
    activateBooking: jest.fn(async (_p, userId, terms) => ({
      id: 11,
      userId,
      status: OrganizationBookingStatus.JOINED,
      ...terms,
    })),
  };
  const moyasar = new MoyasarClient({ getOrThrow: () => settings } as never);
  const invoice = (over: Partial<MoyasarInvoice> = {}): MoyasarInvoice => ({
    id: 'inv_1',
    status: 'initiated',
    amount: 15000,
    currency: 'SAR',
    url: 'https://checkout.moyasar.com/invoices/inv_1',
    metadata: { program_payment_id: '1' },
    payments: [],
    ...over,
  });
  const createInvoice = jest.spyOn(moyasar, 'createInvoice').mockResolvedValue(invoice());
  const fetchInvoice = jest.spyOn(moyasar, 'fetchInvoice');
  const paidInvoice = (over: Partial<MoyasarInvoice> = {}) =>
    invoice({
      status: 'paid',
      payments: [
        {
          id: 'pay_abc',
          status: 'paid',
          amount: 15000,
          currency: 'SAR',
          source: { type: 'creditcard', message: 'APPROVED' },
        },
      ],
      ...over,
    });
  const service = new ProgramPaymentsService(
    payments as never,
    dataSource as never,
    organizations as never,
    moyasar,
    currency as never,
  );
  return {
    service,
    organizations,
    createInvoice,
    fetchInvoice,
    invoice,
    paidInvoice,
    bookings,
    payments,
    currency,
  };
}

describe('ProgramPaymentsService', () => {
  it('converts amounts to the smallest currency unit', () => {
    expect(toMinorUnits(150, 'SAR')).toBe(15000);
    expect(toMinorUnits(12.5, 'KWD')).toBe(12500);
  });

  it('creates a Moyasar invoice that returns to MOYASAR_RETURN_URL', async () => {
    const { service, createInvoice } = setup();
    const checkout = await service.start(7, 9, OrganizationBookingPayment.DEPOSIT);
    expect(createInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 5000,
        currency: 'SAR',
        successUrl: 'http://localhost:8081/payment-result?payment=1&program=7',
        callbackUrl: settings.callbackUrl,
        metadata: { program_payment_id: '1', program_id: '7', user_id: '9' },
      }),
    );
    expect(checkout).toMatchObject({
      id: 1,
      checkoutUrl: 'https://checkout.moyasar.com/invoices/inv_1',
      moyasarInvoiceId: 'inv_1',
      amountDueAfter: 100,
    });
  });

  it('returns web checkouts to the web app', async () => {
    const { service, createInvoice } = setup();
    await service.start(7, 9, OrganizationBookingPayment.FULL, 'web');
    expect(createInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        successUrl: 'http://localhost:5175/payment-result?payment=1&program=7',
      }),
    );
  });

  it('makes the payer a participant once Moyasar says the invoice is paid', async () => {
    const { service, organizations, fetchInvoice, paidInvoice } = setup();
    await service.start(7, 9);
    fetchInvoice.mockResolvedValue(paidInvoice());
    const result = await service.verify(1, 9);
    expect(fetchInvoice).toHaveBeenCalledWith('inv_1');
    expect(result).toMatchObject({
      status: ProgramPaymentStatus.PAID,
      bookingId: 11,
      moyasarPaymentId: 'pay_abc',
    });
    expect(organizations.activateBooking).toHaveBeenCalledWith(
      expect.objectContaining({ id: 7 }),
      9,
      expect.objectContaining({ amountPaid: 150, amountDue: 0, receiptNumber: 'pay_abc' }),
      expect.anything(),
    );
    // The callback arriving too does nothing more.
    await service.handleCallback({ id: 'inv_1', status: 'paid' });
    expect(organizations.activateBooking).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting while the invoice is unpaid', async () => {
    const { service, organizations, fetchInvoice, invoice } = setup();
    await service.start(7, 9);
    fetchInvoice.mockResolvedValue(invoice());
    await expect(service.verify(1, 9)).resolves.toMatchObject({
      status: ProgramPaymentStatus.INITIATED,
    });
    expect(organizations.activateBooking).not.toHaveBeenCalled();
  });

  it('refuses a paid invoice for the wrong amount', async () => {
    const { service, organizations, fetchInvoice, paidInvoice } = setup();
    await service.start(7, 9);
    fetchInvoice.mockResolvedValue(paidInvoice({ amount: 100 }));
    await expect(service.verify(1, 9)).resolves.toMatchObject({
      status: ProgramPaymentStatus.FAILED,
    });
    expect(organizations.activateBooking).not.toHaveBeenCalled();
  });

  it("does not let someone check another user's payment", async () => {
    const { service } = setup();
    await service.start(7, 9);
    await expect(service.verify(1, 10)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects an invoice that belongs to another checkout', async () => {
    const { service, fetchInvoice, paidInvoice } = setup();
    await service.start(7, 9);
    fetchInvoice.mockResolvedValue(paidInvoice({ id: 'inv_other' }));
    await expect(service.verify(1, 9)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ignores callbacks for invoices it did not create, and re-fetches the rest', async () => {
    const { service, fetchInvoice, paidInvoice } = setup();
    await service.handleCallback({ id: 'inv_unknown', status: 'paid' });
    expect(fetchInvoice).not.toHaveBeenCalled();
    await service.start(7, 9);
    fetchInvoice.mockResolvedValue(paidInvoice());
    await service.handleCallback({ id: 'inv_1', status: 'paid', amount: 1 });
    expect(fetchInvoice).toHaveBeenCalledWith('inv_1');
  });

  it('gives up the place when the invoice is refunded', async () => {
    const { service, fetchInvoice, paidInvoice, bookings } = setup();
    await service.start(7, 9);
    fetchInvoice.mockResolvedValue(paidInvoice());
    await service.verify(1, 9);
    bookings.findOne.mockResolvedValue({
      id: 11,
      status: OrganizationBookingStatus.JOINED,
      mockReceiptNumber: 'pay_abc',
    });
    fetchInvoice.mockResolvedValue(paidInvoice({ status: 'refunded' }));
    await expect(service.verify(1, 9)).resolves.toMatchObject({
      status: ProgramPaymentStatus.REFUNDED,
    });
    expect(bookings.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: OrganizationBookingStatus.LEFT }),
    );
  });

  it('charges the accommodation fee on top and books the chosen room', async () => {
    const { service, organizations, createInvoice, fetchInvoice, paidInvoice } = setup();
    createInvoice.mockResolvedValue(paidInvoice({ amount: 20000 }));
    await service.start(7, 9, OrganizationBookingPayment.FULL, 'app', [21]);
    expect(createInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 20000,
        description: 'Medina walk · Double room · full price',
      }),
    );
    fetchInvoice.mockResolvedValue(paidInvoice({ amount: 20000 }));
    await service.verify(1, 9);
    expect(organizations.activateBooking).toHaveBeenCalledWith(
      expect.anything(),
      9,
      expect.objectContaining({
        amountPaid: 200,
        amountDue: 0,
        accommodationSelections: [expect.objectContaining({ optionId: 21 })],
        accommodationFee: 50,
      }),
      expect.anything(),
    );
  });

  it('lists bookings for the organizer and flags who left after paying', async () => {
    const { service, bookings, fetchInvoice, payments } = setup();
    fetchInvoice.mockResolvedValue({ id: 'inv_9', status: 'paid' } as MoyasarInvoice);
    payments.find.mockResolvedValue([
      {
        id: 5,
        bookingId: 2,
        status: ProgramPaymentStatus.PAID,
        moyasarInvoiceId: 'inv_9',
        moyasarPaymentId: 'pay_9',
      },
    ] as never);
    bookings.find.mockResolvedValue([
      {
        id: 1,
        userId: 3,
        status: OrganizationBookingStatus.JOINED,
        amountPaid: 60,
        amountDue: 140,
        accommodationSelections: [
          {
            groupId: 1,
            groupName: 'Hotel stays',
            optionId: 21,
            optionName: 'Double room',
            fee: 50,
          },
        ],
        user: { id: 3, firstName: 'Ana' },
      },
      {
        id: 2,
        userId: 4,
        status: OrganizationBookingStatus.LEFT,
        amountPaid: 200,
        amountDue: 0,
        mockReceiptNumber: 'pay_9',
        user: { id: 4, firstName: 'Bo' },
      },
    ]);
    const result = await service.programBookings(7, 50);
    expect(result.bookings).toMatchObject([
      {
        id: 1,
        paymentStatus: 'partial',
        needsRefund: false,
        accommodations: [{ optionName: 'Double room' }],
      },
      { id: 2, paymentStatus: 'paid', needsRefund: true, refundAmount: 200, receipt: 'pay_9' },
    ]);
    expect(result.summary).toMatchObject({
      participants: 1,
      left: 1,
      collected: 260,
      outstanding: 140,
      refundsNeeded: 1,
      refundAmount: 200,
    });
    // The paid payment of the person who left is re-checked with Moyasar for a refund.
    expect(fetchInvoice).toHaveBeenCalledWith('inv_9');
  });

  it('stops flagging a refund once Moyasar shows the payment refunded', async () => {
    const { service, bookings, payments } = setup();
    payments.find.mockResolvedValue([
      { id: 5, bookingId: 2, status: ProgramPaymentStatus.REFUNDED, moyasarInvoiceId: 'inv_9' },
    ] as never);
    bookings.find.mockResolvedValue([
      { id: 2, userId: 4, status: OrganizationBookingStatus.LEFT, amountPaid: 200, amountDue: 0 },
    ]);
    const result = await service.programBookings(7, 50);
    expect(result.bookings[0]).toMatchObject({ paymentStatus: 'refunded', needsRefund: false });
    expect(result.summary).toMatchObject({ collected: 0, refundsNeeded: 0 });
  });

  it('answers 503 when MOYASAR_SECRET_KEY is not set', async () => {
    const { service } = setup();
    settings.secretKey = '';
    try {
      await expect(service.start(7, 9)).rejects.toThrow('Online payment is not available');
    } finally {
      settings.secretKey = 'sk_test_x';
    }
  });

  describe('charge currency', () => {
    afterEach(() => (settings.currencies = ['SAR']));

    it('converts a TND program into SAR when the account only takes SAR', async () => {
      const { service, organizations, createInvoice, fetchInvoice, paidInvoice } = setup(
        { price: 50, currency: 'TND' },
        { preferredCurrency: 'EUR', rates: { TNDSAR: 1.2243 } },
      );
      const checkout = await service.start(7, 9);
      expect(createInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 6122, currency: 'SAR' }),
      );
      expect(checkout).toMatchObject({
        currency: 'SAR',
        displayAmount: 61.22,
        programAmount: 50,
        programCurrency: 'TND',
        exchangeRate: 1.2243,
      });
      fetchInvoice.mockResolvedValue(paidInvoice({ amount: 6122, currency: 'SAR' }));
      await service.verify(1, 9);
      // The booking stays in the program's currency.
      expect(organizations.activateBooking).toHaveBeenCalledWith(
        expect.anything(),
        9,
        expect.objectContaining({ amountPaid: 50, amountDue: 0 }),
        expect.anything(),
      );
    });

    it("charges in the payer's preferred currency when the account accepts it", async () => {
      settings.currencies = ['SAR', 'USD'];
      const { service, createInvoice } = setup(
        {},
        { preferredCurrency: 'USD', rates: { SARUSD: 0.2666 } },
      );
      await service.start(7, 9);
      expect(createInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 3999, currency: 'USD' }),
      );
    });

    it("falls back to the program currency when the preferred one isn't accepted", async () => {
      settings.currencies = ['SAR', 'USD'];
      const { service, createInvoice, currency } = setup({}, { preferredCurrency: 'TND' });
      await service.start(7, 9);
      expect(createInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 15000, currency: 'SAR' }),
      );
      expect(currency.rate).not.toHaveBeenCalled();
    });
  });
});

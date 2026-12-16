import { PaymentProvider, PaymentStatus, RefundStatus, RentalStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-request.interface';
import { ContractPdfService } from './contract-pdf.service';
import { RentalsService } from './rentals.service';

describe('RentalsService recordPayment', () => {
  const ownerUser: AuthenticatedUser = {
    id: 'owner-1',
    email: 'owner@example.com',
    fullName: 'Owner User',
    roles: [],
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
  };

  const renterUser: AuthenticatedUser = {
    id: 'renter-1',
    email: 'renter@example.com',
    fullName: 'Renter User',
    roles: [],
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
  };

  const rental = {
    id: 'rental-1',
    assetId: 'asset-1',
    ownerId: ownerUser.id,
    renterId: renterUser.id,
    startAt: new Date('2026-08-20T02:00:00.000Z'),
    endAt: new Date('2026-08-22T02:00:00.000Z'),
    updatedAt: new Date(),
    rentalFee: 600000,
    serviceFee: 30000,
    deliveryFee: 0,
    lateFee: 0,
    totalAmount: 630000,
    currency: 'VND',
    status: RentalStatus.AWAITING_PAYMENT,
    asset: {
      id: 'asset-1',
      title: 'Canon R6',
      images: [],
      serialNumber: 'SERIAL-001',
      pricePerDay: 300000,
    },
    owner: {
      id: ownerUser.id,
      fullName: ownerUser.fullName,
      email: ownerUser.email,
    },
    renter: {
      id: renterUser.id,
      fullName: renterUser.fullName,
      email: renterUser.email,
    },
    contract: null,
    payments: [],
    payout: null,
    handovers: [],
    reviews: [],
  };

  const pendingPayment = {
    id: 'payment-1',
    rentalId: rental.id,
    payerId: renterUser.id,
    provider: PaymentProvider.SANDBOX,
    providerTransactionId: 'intent:SANDBOX:BHRENTAL1',
    amount: rental.totalAmount,
    currency: 'VND',
    status: PaymentStatus.PENDING,
  };

  const prisma = {
    rentalRequest: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    payment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    payout: {
      upsert: jest.fn(),
    },
    refund: { create: jest.fn() },
    rentalContract: {
      upsert: jest.fn(),
    },
    systemConfig: {
      findUnique: jest.fn(),
    },
    user: {
      findMany: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };

  const auditService = {
    create: jest.fn(),
  };
  const analyticsService = {
    track: jest.fn(),
  };
  const chatService = {
    appendSystemMessageForRental: jest.fn(),
  };
  const notificationsService = {
    createMany: jest.fn(),
  };
  const riskService = {
    assessRentalCreation: jest.fn(),
    assessCancellationPattern: jest.fn(),
  };
  const trustScoreService = {
    recalculateUserTrustScore: jest.fn(),
  };
  const configService = {
    get: jest.fn<unknown, [string]>((key: string) => {
      if (key === 'NODE_ENV') return 'development';
      if (key === 'PAYMENT_DEMO_ENABLED') return false;
      return undefined;
    }),
  };

  let service: RentalsService;

  beforeEach(() => {
    jest.clearAllMocks();
    configService.get.mockImplementation((key: string) => {
      if (key === 'NODE_ENV') return 'development';
      if (key === 'PAYMENT_DEMO_ENABLED') return false;
      return undefined;
    });
    prisma.rentalRequest.findUnique.mockImplementation(
      ({ select }: { select?: { status?: boolean } }) =>
        select?.status ? { status: RentalStatus.AWAITING_PAYMENT } : rental,
    );
    prisma.rentalRequest.update.mockResolvedValue({
      ...rental,
      status: RentalStatus.AWAITING_SIGNATURE,
    });
    prisma.payment.findFirst.mockResolvedValue(null);
    prisma.payment.create.mockResolvedValue(pendingPayment);
    prisma.payment.findUnique
      .mockResolvedValueOnce({ rentalId: rental.id, rental: { rentalFee: rental.rentalFee } })
      .mockResolvedValueOnce(pendingPayment);
    prisma.systemConfig.findUnique.mockResolvedValue(null);
    prisma.user.findMany.mockResolvedValue([]);
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => unknown) => callback(prisma),
    );
    service = new RentalsService(
      prisma as never,
      auditService as never,
      analyticsService as never,
      chatService as never,
      notificationsService as never,
      riskService as never,
      trustScoreService as never,
      configService as never,
    );
  });

  it.each([
    { environment: 'development', demoEnabled: false, status: 'UNPAID' },
    { environment: 'development', demoEnabled: true, status: 'SIMULATED_PAID' },
  ])('creates a deferred contract with $status in $environment (demo: $demoEnabled)', async ({ environment, demoEnabled, status }) => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'NODE_ENV') return environment;
      if (key === 'PAYMENT_DEMO_ENABLED') return demoEnabled;
      return undefined;
    });
    const current = { ...rental, updatedAt: new Date() };
    prisma.rentalRequest.findUnique.mockResolvedValue(current);
    prisma.rentalRequest.findUniqueOrThrow.mockResolvedValue(current);
    prisma.rentalRequest.update.mockResolvedValue({
      ...current,
      status: RentalStatus.AWAITING_SIGNATURE,
    });

    await expect(service.continueToContract(rental.id, renterUser)).resolves.toMatchObject({
      status: RentalStatus.AWAITING_SIGNATURE,
      totalAmount: rental.totalAmount,
    });
    expect(prisma.rentalContract.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        snapshot: expect.objectContaining({
          payment: { provider: 'DEFERRED', status },
          rental: expect.objectContaining({
            totalAmount: rental.totalAmount,
            rentalFee: rental.rentalFee,
          }),
        }),
      }),
    }));
    expect(prisma.payment.create).not.toHaveBeenCalled();
    expect(prisma.payment.update).not.toHaveBeenCalled();
    expect(prisma.payout.upsert).not.toHaveBeenCalled();
  });

  it.each(['development', 'production'])('requires online payment for a SePay rental in %s', async (environment) => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'NODE_ENV') return environment;
      if (key === 'SEPAY_ENABLED') return true;
      return undefined;
    });

    await expect(service.continueToContract(rental.id, renterUser)).rejects.toThrow(
      'Đơn thuê cần thanh toán qua SePay trước khi ký hợp đồng.',
    );
    expect(prisma.rentalContract.upsert).not.toHaveBeenCalled();
  });

  it('does not recreate a contract when the renter retries after skipping payment', async () => {
    const current = {
      ...rental,
      status: RentalStatus.AWAITING_SIGNATURE,
      contract: { snapshot: { payment: { provider: 'DEFERRED', status: 'UNPAID' } } },
    };
    prisma.rentalRequest.findUnique.mockResolvedValue(current);
    prisma.rentalRequest.findUniqueOrThrow.mockResolvedValue(current);

    await expect(service.continueToContract(rental.id, renterUser)).resolves.toEqual(current);
    expect(prisma.rentalContract.upsert).not.toHaveBeenCalled();
    expect(notificationsService.createMany).not.toHaveBeenCalled();
  });

  it('rejects the payment shortcut when the caller is not the renter', async () => {
    prisma.rentalRequest.findUnique.mockResolvedValue(rental);

    await expect(service.continueToContract(rental.id, ownerUser)).rejects.toThrow(
      'Only the renter can perform this action',
    );
    expect(prisma.rentalContract.upsert).not.toHaveBeenCalled();
  });

  it('queues a refund for a verified transfer after the rental has already bypassed payment', async () => {
    const current = {
      ...rental,
      status: RentalStatus.AWAITING_SIGNATURE,
      contract: { snapshot: { payment: { provider: 'DEFERRED', status: 'UNPAID' } } },
    };
    const transfer = { ...pendingPayment, provider: PaymentProvider.SEPAY };
    prisma.rentalRequest.findUnique.mockResolvedValue(current);
    prisma.rentalRequest.findUniqueOrThrow.mockResolvedValue(current);
    prisma.payment.findUnique.mockReset()
      .mockResolvedValueOnce({ rentalId: rental.id, rental: { rentalFee: rental.rentalFee } })
      .mockResolvedValueOnce(transfer);

    await service.settleVerifiedPayment(transfer.id, 'sepay:late-transfer');

    expect(prisma.refund.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ paymentId: transfer.id, amount: transfer.amount, status: RefundStatus.PENDING }),
    });
    expect(prisma.payout.upsert).not.toHaveBeenCalled();
    expect(prisma.rentalContract.upsert).not.toHaveBeenCalled();
  });

  it('allows the other rental participant to confirm a pending demo QR', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'NODE_ENV') return 'development';
      if (key === 'PAYMENT_DEMO_ENABLED') return true;
      return undefined;
    });
    prisma.payment.findFirst.mockResolvedValue(pendingPayment);

    await service.confirmDemoPayment(rental.id, ownerUser);

    expect(prisma.payment.update).toHaveBeenCalledWith({
      where: { id: pendingPayment.id },
      data: expect.objectContaining({
        status: PaymentStatus.SUCCESS,
        metadata: {
          sandbox: true,
          confirmedBy: ownerUser.id,
          confirmationType: 'qr-scan-demo',
        },
      }),
    });
    expect(prisma.rentalContract.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        version: 3,
        snapshot: expect.objectContaining({
          version: 3,
          payment: expect.objectContaining({ provider: PaymentProvider.SANDBOX, confirmedAt: expect.any(String) }),
          rental: expect.objectContaining({
            rentalFee: rental.rentalFee, platformFee: rental.serviceFee,
            deliveryFee: rental.deliveryFee, totalAmount: pendingPayment.amount,
          }),
        }),
      }),
    }));
  });

  it('never confirms demo payments in production', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'NODE_ENV') return 'production';
      if (key === 'PAYMENT_DEMO_ENABLED') return true;
      return undefined;
    });

    await expect(service.confirmDemoPayment(rental.id, ownerUser)).rejects.toThrow(
      'Demo payment confirmation is disabled',
    );
  });

  it('does not append another event or notification when an already settled payment is retried', async () => {
    prisma.payment.findUnique.mockReset()
      .mockResolvedValueOnce({ rentalId: rental.id, rental: { rentalFee: rental.rentalFee } })
      .mockResolvedValueOnce({ ...pendingPayment, status: PaymentStatus.SUCCESS });
    await service.settleVerifiedPayment(pendingPayment.id, 'same-provider-transaction');
    expect(chatService.appendSystemMessageForRental).not.toHaveBeenCalled();
    expect(notificationsService.createMany).not.toHaveBeenCalled();
    expect(prisma.payment.update).not.toHaveBeenCalled();
  });

  it('queues one refund and creates no contract when a verified transfer reaches an expired hold', async () => {
    const lateRental = { ...rental, updatedAt: new Date(Date.now() - 31 * 60_000) };
    const expired = { ...lateRental, status: RentalStatus.EXPIRED };
    const bankPayment = { ...pendingPayment, provider: PaymentProvider.SEPAY };
    prisma.rentalRequest.findUnique.mockResolvedValueOnce(lateRental).mockResolvedValueOnce(expired);
    prisma.rentalRequest.update.mockResolvedValue(expired);
    prisma.rentalRequest.findUniqueOrThrow.mockResolvedValue(expired);
    prisma.payment.findUnique.mockReset()
      .mockResolvedValueOnce({ rentalId: rental.id, rental: { rentalFee: rental.rentalFee } })
      .mockResolvedValueOnce(bankPayment)
      .mockResolvedValueOnce({ rentalId: rental.id, rental: { rentalFee: rental.rentalFee } })
      .mockResolvedValueOnce({ ...bankPayment, paidAt: new Date(), status: PaymentStatus.SUCCESS });

    await expect(service.settleVerifiedPayment(bankPayment.id, 'sepay:late'))
      .resolves.toMatchObject({ status: RentalStatus.EXPIRED });
    await service.settleVerifiedPayment(bankPayment.id, 'sepay:late');

    expect(prisma.refund.create).toHaveBeenCalledTimes(1);
    expect(prisma.refund.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      paymentId: bankPayment.id,
      amount: bankPayment.amount,
      status: RefundStatus.PENDING,
    }) });
    expect(prisma.rentalContract.upsert).not.toHaveBeenCalled();
    expect(prisma.payout.upsert).not.toHaveBeenCalled();
  });

  it('settles a sandbox payment once and emits payment and contract notifications', async () => {
    await service.recordPayment(rental.id, renterUser, {
      providerTransactionId: 'sandbox-rental-1',
    });

    expect(prisma.payment.create).toHaveBeenCalledWith({
      data: {
        rentalId: rental.id,
        payerId: renterUser.id,
        provider: PaymentProvider.SANDBOX,
        providerTransactionId: 'intent:SANDBOX:BHRENTAL1',
        amount: rental.totalAmount,
        currency: 'VND',
        status: PaymentStatus.PENDING,
      },
    });
    expect(prisma.payment.update).toHaveBeenCalledWith({
      where: { id: pendingPayment.id },
      data: expect.objectContaining({
        providerTransactionId: 'sandbox:sandbox-rental-1',
        status: PaymentStatus.SUCCESS,
        paidAt: expect.any(Date),
        metadata: { sandbox: true },
      }),
    });
    expect(notificationsService.createMany).toHaveBeenNthCalledWith(
      1,
      [renterUser.id],
      {
        type: 'PAYMENT_SUCCESS',
        title: 'Thanh toán thành công',
        content:
          'Thanh toán cho đơn thuê "Canon R6" đã được ghi nhận thành công.',
        metadata: {
          rentalId: rental.id,
          assetId: rental.assetId,
        },
        referenceType: 'rental',
        referenceId: rental.id,
      },
    );
    expect(notificationsService.createMany).toHaveBeenNthCalledWith(
      2,
      [ownerUser.id, renterUser.id],
      expect.objectContaining({ type: 'CONTRACT_READY' }),
    );
    expect(notificationsService.createMany).toHaveBeenNthCalledWith(
      3,
      [ownerUser.id, renterUser.id],
      expect.objectContaining({ type: 'SIGNATURE_REQUIRED' }),
    );
    expect(analyticsService.track).toHaveBeenCalled();
    expect(chatService.appendSystemMessageForRental).toHaveBeenCalledTimes(1);
    expect(chatService.appendSystemMessageForRental).toHaveBeenCalledWith(
      rental.id,
      renterUser.id,
      expect.stringContaining('Thanh toán'),
    );
  });

  it.each([
    ['Lê Thanh Hà', 'Phạm Quốc Huy', 385_000, 19_250, 30_000],
    ['Vũ Minh Thư', 'Đặng Hoàng Nam', 872_000, 43_600, 55_000],
  ])('uses the paid rental data for %s and %s', async (ownerName, renterName, rent, fee, delivery) => {
    const paidRental = {
      ...rental,
      owner: { ...rental.owner, fullName: ownerName },
      renter: { ...rental.renter, fullName: renterName },
      rentalFee: rent,
      serviceFee: fee,
      deliveryFee: delivery,
      totalAmount: rent + fee + delivery,
    };
    const payment = { ...pendingPayment, provider: PaymentProvider.SEPAY, amount: paidRental.totalAmount };
    prisma.payment.findUnique.mockReset()
      .mockResolvedValueOnce({ rentalId: paidRental.id, rental: { rentalFee: rent } })
      .mockResolvedValueOnce(payment);
    prisma.rentalRequest.findUnique.mockResolvedValue(paidRental);
    prisma.user.findMany.mockResolvedValue([
      {
        id: paidRental.ownerId,
        verification: { verificationStatus: 'VERIFIED', maskedDocumentNumber: '********3812' },
        addresses: [{ addressLine: '22 Nguyễn Trãi', ward: null, district: 'Quận 5', city: 'TP. Hồ Chí Minh' }],
      },
      { id: paidRental.renterId, verification: null, addresses: [] },
    ]);

    await service.settleVerifiedPayment(payment.id, 'sepay:verified-payment');
    const { create } = prisma.rentalContract.upsert.mock.calls[0][0];
    expect(create.contractNumber).toMatch(/^BH-\d{8}-[A-Z0-9]+$/);
    expect(create.snapshot).toEqual(expect.objectContaining({
      bookingId: paidRental.id,
      owner: expect.objectContaining({
        id: paidRental.ownerId, fullName: ownerName, maskedIdentity: '•••• 3812',
        contactAddress: '22 Nguyễn Trãi, Quận 5, TP. Hồ Chí Minh', verificationStatus: 'VERIFIED',
      }),
      renter: expect.objectContaining({ id: paidRental.renterId, fullName: renterName, maskedIdentity: null }),
      payment: expect.objectContaining({
        provider: PaymentProvider.SEPAY, transactionId: 'sepay:verified-payment', confirmedAt: expect.any(String),
      }),
      terms: expect.objectContaining({ fullRefundHours: 24, partialRefundPercent: 50, lateFeeRate: 0 }),
      rental: expect.objectContaining({
        rentalFee: rent, platformFee: fee, deliveryFee: delivery,
        totalAmount: payment.amount, currency: payment.currency,
      }),
    }));

    prisma.rentalRequest.findUnique.mockResolvedValue({
      ...paidRental,
      owner: { ...paidRental.owner, fullName: 'Hồ sơ đã đổi tên' },
      contract: { ...create, createdAt: new Date(), signatures: [] },
    });
    // PDFKit's font dependency is ESM. The preview script runs the real renderer
    // with Node, while this test verifies which persisted data is sent to it.
    const render = jest.spyOn(ContractPdfService.prototype, 'render').mockResolvedValue(Buffer.from('%PDF-'));
    try {
      const pdf = await service.renderContractPdf(paidRental.id, renterUser);
      expect(render).toHaveBeenCalledWith(expect.objectContaining({
        snapshot: create.snapshot,
        contentHash: create.contentHash,
        signatures: [],
      }));
      expect(pdf.fileName).toBe(`${create.contractNumber}.pdf`);
      expect(pdf.contentHash).toBe(create.contentHash);
    } finally {
      render.mockRestore();
    }
  });
});

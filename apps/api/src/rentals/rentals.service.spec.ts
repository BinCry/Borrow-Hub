import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  HandoverStatus,
  HandoverType,
  NotificationType,
  RentalStatus,
  RoleName,
  SignatureMethod,
} from '@prisma/client';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-request.interface';
import { RentalsService } from './rentals.service';

describe('RentalsService QR handover', () => {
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
  const adminUser: AuthenticatedUser = {
    id: 'admin-1',
    email: 'admin@example.com',
    fullName: 'Admin User',
    roles: [RoleName.ADMIN],
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
  };

  const rental = {
    id: 'rental-1',
    assetId: 'asset-1',
    ownerId: ownerUser.id,
    renterId: renterUser.id,
    asset: {
      id: 'asset-1',
      title: 'Canon R6',
      images: [],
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
    status: RentalStatus.READY_FOR_HANDOVER,
  };

  const handover = {
    id: 'handover-1',
    rentalId: rental.id,
    type: HandoverType.DELIVERY,
    status: HandoverStatus.PENDING,
    notes: null,
  };

  const prisma = {
    asset: {
      findUnique: jest.fn(),
    },
    rentalRequest: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    handover: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    evidence: {
      createMany: jest.fn(),
    },
    handoverQrSession: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    payout: {
      update: jest.fn(),
    },
    systemConfig: {
      findUnique: jest.fn(),
    },
    contractSignature: { create: jest.fn(), findMany: jest.fn() },
    rentalContract: { update: jest.fn() },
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

  let service: RentalsService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.rentalRequest.findUnique.mockResolvedValue(rental);
    prisma.handover.findUnique.mockResolvedValue(handover);
    prisma.handover.findUniqueOrThrow.mockResolvedValue({
      ...handover,
      items: [],
      evidences: [],
    });
    prisma.systemConfig.findUnique.mockResolvedValue(null);
    prisma.handoverQrSession.updateMany.mockResolvedValue({ count: 1 });
    prisma.handover.updateMany.mockResolvedValue({ count: 1 });
    prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => unknown) =>
      callback(prisma),
    );
    service = new RentalsService(
      prisma as never,
      auditService as never,
      analyticsService as never,
      chatService as never,
      notificationsService as never,
      riskService as never,
      trustScoreService as never,
    );
  });

  it('notifies the renter when a delivery handover session starts', async () => {
    prisma.handover.create.mockResolvedValue({
      id: handover.id,
      items: [],
      evidences: [],
    });

    const result = await service.startHandover(rental.id, ownerUser, {
      type: HandoverType.DELIVERY,
      notes: 'Meet at the studio lobby',
    });

    expect(prisma.handover.create).toHaveBeenCalled();
    expect(chatService.appendSystemMessageForRental).toHaveBeenCalledWith(
      rental.id,
      ownerUser.id,
      'Phiên bàn giao cho "Canon R6" đã sẵn sàng.',
    );
    expect(notificationsService.createMany).toHaveBeenCalledWith([renterUser.id], {
      type: NotificationType.HANDOVER_READY,
      title: 'Phiên bàn giao đã sẵn sàng',
      content:
        'Chủ tài sản đã bắt đầu phiên bàn giao cho "Canon R6". Vui lòng kiểm tra và xác nhận khi nhận tài sản.',
      metadata: {
        rentalId: rental.id,
        assetId: rental.assetId,
      },
      referenceType: 'rental',
      referenceId: rental.id,
    });
    expect(result.id).toBe(handover.id);
  });

  it.each([
    { signer: ownerUser, recipient: renterUser, bothSigned: false },
    { signer: renterUser, recipient: ownerUser, bothSigned: false },
    { signer: ownerUser, recipient: renterUser, bothSigned: true },
    { signer: renterUser, recipient: ownerUser, bothSigned: true },
  ])('notifies only the other party and records each signature: $signer.id, complete=$bothSigned', async ({ signer, recipient, bothSigned }) => {
    prisma.rentalRequest.findUnique.mockResolvedValue({
      ...rental, status: RentalStatus.AWAITING_SIGNATURE, contract: { id: 'contract-1', status: 'PENDING_SIGNATURE', contentHash: 'a'.repeat(64), signatures: [] },
    });
    prisma.contractSignature.findMany.mockResolvedValue(
      (bothSigned ? [ownerUser, renterUser] : [signer]).map((user) => ({ userId: user.id })),
    );
    await service.signContract(rental.id, signer, { signatureMethod: SignatureMethod.IN_APP, signatureReference: 'a'.repeat(64) });
    expect(notificationsService.createMany).toHaveBeenCalledWith(
      [recipient.id], expect.objectContaining({
        type: bothSigned ? NotificationType.RENTAL_CONFIRMED : NotificationType.CONTRACT_SIGNED,
      }),
    );
    expect(chatService.appendSystemMessageForRental).toHaveBeenCalledTimes(1);
    expect(chatService.appendSystemMessageForRental).toHaveBeenCalledWith(
      rental.id, signer.id, expect.stringContaining('Canon R6'),
    );
  });

  it('records manual delivery confirmation in chat and notifies only the owner', async () => {
    prisma.rentalRequest.update.mockResolvedValue({ ...rental, status: RentalStatus.ONGOING });
    await service.confirmHandover(rental.id, handover.id, renterUser, {});
    expect(notificationsService.createMany).toHaveBeenCalledWith(
      [ownerUser.id], expect.objectContaining({ type: NotificationType.HANDOVER_COMPLETED }),
    );
    expect(chatService.appendSystemMessageForRental).toHaveBeenCalledWith(
      rental.id, renterUser.id, 'Tài sản "Canon R6" đã được bàn giao thành công.',
    );
  });

  it('prevents staff accounts from creating rental requests', async () => {
    await expect(
      service.create(adminUser, {
        assetId: 'asset-1',
        startAt: '2026-08-12T10:00:00.000Z',
        endAt: '2026-08-13T10:00:00.000Z',
      } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.asset.findUnique).not.toHaveBeenCalled();
  });

  it('generates a short-lived QR session for a delivery handover', async () => {
    prisma.handoverQrSession.create.mockResolvedValue({
      id: 'qr-1',
      token: 'token-1',
      expiresAt: new Date('2026-08-12T10:10:00.000Z'),
    });

    const beforeGeneration = Date.now();
    const result = await service.generateHandoverQr(
      rental.id,
      handover.id,
      ownerUser,
    );

    expect(prisma.handoverQrSession.create).toHaveBeenCalled();
    const expiresAt = prisma.handoverQrSession.create.mock.calls[0][0].data.expiresAt.getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(beforeGeneration + 60_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(auditService.create).toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        handoverId: handover.id,
        rentalId: rental.id,
        token: 'token-1',
      }),
    );
  });

  it('generates QR sessions for return handovers', async () => {
    prisma.handover.findUnique.mockResolvedValue({
      ...handover,
      type: HandoverType.RETURN,
    });
    prisma.handoverQrSession.create.mockResolvedValue({
      id: 'qr-return',
      token: 'return-token',
      expiresAt: new Date('2026-08-12T10:10:00.000Z'),
    });

    const result = await service.generateHandoverQr(
      rental.id,
      handover.id,
      ownerUser,
    );

    expect(result.token).toBe('return-token');
  });

  it('rejects expired QR tokens', async () => {
    prisma.handoverQrSession.findUnique.mockResolvedValue({
      id: 'qr-2',
      token: 'expired-token',
      usedAt: null,
      expiresAt: new Date('2026-08-12T09:00:00.000Z'),
      handover,
      rental,
    });

    await expect(
      service.confirmHandoverByQr(renterUser, {
        token: 'expired-token',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('confirms handover through QR and marks the session used', async () => {
    prisma.handoverQrSession.findUnique.mockResolvedValue({
      id: 'qr-3',
      token: 'active-token',
      usedAt: null,
      expiresAt: new Date('2099-01-01T12:00:00.000Z'),
      handover,
      rental,
    });
    prisma.handover.updateMany.mockResolvedValue({ count: 1 });
    prisma.rentalRequest.update.mockResolvedValue({
      ...rental,
      status: RentalStatus.ONGOING,
    });

    const result = await service.confirmHandoverByQr(renterUser, {
      token: 'active-token',
      notes: 'Scanned via QR',
    });

    expect(prisma.handoverQrSession.updateMany).toHaveBeenCalled();
    expect(prisma.handover.updateMany).toHaveBeenCalled();
    expect(result.status).toBe(RentalStatus.ONGOING);
    expect(notificationsService.createMany).toHaveBeenCalledWith(
      [ownerUser.id],
      expect.objectContaining({ type: NotificationType.HANDOVER_COMPLETED }),
    );
    expect(chatService.appendSystemMessageForRental).toHaveBeenCalledWith(
      rental.id,
      renterUser.id,
      'Tài sản "Canon R6" đã được xác nhận bàn giao bằng QR.',
    );
  });

  it('prevents staff accounts from confirming handover as the renter', async () => {
    prisma.handoverQrSession.findUnique.mockResolvedValue({
      id: 'qr-4',
      token: 'active-token',
      usedAt: null,
      expiresAt: new Date('2099-01-01T12:00:00.000Z'),
      handover,
      rental,
    });

    await expect(
      service.confirmHandoverByQr(adminUser, {
        token: 'active-token',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.handoverQrSession.updateMany).not.toHaveBeenCalled();
  });

  it('throws when QR session is missing', async () => {
    prisma.handoverQrSession.findUnique.mockResolvedValue(null);

    await expect(
      service.confirmHandoverByQr(renterUser, { token: 'missing' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

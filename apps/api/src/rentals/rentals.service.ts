import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import {
  AnalyticsEventType,
  AssetStatus,
  AvailabilityType,
  ContractStatus,
  DisputeEventType,
  DisputeStatus,
  HandoverStatus,
  HandoverType,
  NotificationType,
  PaymentProvider,
  PaymentStatus,
  PayoutStatus,
  Prisma,
  RefundStatus,
  RentalStatus,
  ReviewStatus,
  RoleName,
  VerificationStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { ChatService } from '../chat/chat.service';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RiskService } from '../risk/risk.service';
import { TrustScoreService } from '../trust-score/trust-score.service';
import { ContractPdfService, isPaymentDeferred, RENTAL_CONTRACT_VERSION, type ContractSnapshot } from './contract-pdf.service';
import { contractV3LegalBasis } from './contract-pdf-v3-terms';
import {
  ApproveRentalDto,
  CancelRentalDto,
  ConfirmHandoverDto,
  ConfirmHandoverQrDto,
  CreateRentalRequestDto,
  DeclineRentalDto,
  MarkAssetNotReturnedDto,
  RecordPaymentDto,
  RentalListQueryDto,
  ReportIssueDto,
  SignContractDto,
  StartHandoverDto,
  UploadRentalEvidenceDto,
} from './rentals.dto';

const RESERVED_RENTAL_STATUSES: RentalStatus[] = [
  RentalStatus.AWAITING_PAYMENT,
  RentalStatus.AWAITING_SIGNATURE,
  RentalStatus.CONFIRMED,
  RentalStatus.READY_FOR_HANDOVER,
  RentalStatus.ONGOING,
  RentalStatus.RETURN_PENDING,
  RentalStatus.OVERDUE,
];

type ContractPayment = {
  provider: PaymentProvider;
  amount: number;
  currency: string;
  transactionId: string;
  paidAt: Date;
};

@Injectable()
export class RentalsService {
  private readonly logger = new Logger(RentalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly analyticsService: AnalyticsService,
    private readonly chatService: ChatService,
    private readonly notificationsService: NotificationsService,
    private readonly riskService: RiskService,
    private readonly trustScoreService: TrustScoreService,
    private readonly configService?: ConfigService,
  ) {}

  async create(currentUser: AuthenticatedUser, dto: CreateRentalRequestDto) {
    this.assertVerifiedUser(currentUser);
    this.assertMarketplaceUser(currentUser);

    const asset = await this.prisma.asset.findUnique({
      where: { id: dto.assetId },
      include: {
        owner: {
          include: {
            verification: true,
          },
        },
      },
    });

    if (!asset || asset.status !== AssetStatus.ACTIVE) {
      throw new NotFoundException('Asset is not available for rental');
    }

    if (asset.ownerId === currentUser.id) {
      throw new ConflictException('You cannot rent your own asset');
    }

    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);

    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
      throw new BadRequestException('Invalid rental time range');
    }

    if (startAt >= endAt) {
      throw new ConflictException('Start time must be before end time');
    }

    const durationInDays = Math.ceil(
      (endAt.getTime() - startAt.getTime()) / (24 * 60 * 60 * 1000),
    );

    if (
      durationInDays < asset.minimumDurationDays ||
      durationInDays > asset.maximumDurationDays
    ) {
      throw new ConflictException(
        'Rental duration is outside the allowed range for this asset',
      );
    }

    const pricing = await this.computePricing(asset.pricePerDay, durationInDays);

    const rental = await this.prisma.$transaction(async (tx) => {
      // Lock the asset row to prevent race conditions during concurrent bookings
      await tx.$queryRaw`SELECT 1 FROM "assets" WHERE id = ${asset.id} FOR UPDATE`;

      const overlapping = await tx.rentalRequest.findFirst({
        where: {
          assetId: asset.id,
          status: { in: RESERVED_RENTAL_STATUSES },
          startAt: { lt: endAt },
          endAt: { gt: startAt },
        },
      });

      if (overlapping) {
        throw new ConflictException('This asset already has an overlapping booking');
      }

      await this.ensureWithinAvailability(asset.id, startAt, endAt, tx);

      return tx.rentalRequest.create({
        data: {
          assetId: asset.id,
          ownerId: asset.ownerId,
          renterId: currentUser.id,
          startAt,
          endAt,
          deliveryMethod: dto.deliveryMethod,
          message: dto.message,
          rentalFee: pricing.rentalFee,
          serviceFee: pricing.serviceFee,
          deliveryFee: pricing.deliveryFee,
          totalAmount: pricing.totalAmount,
          status: RentalStatus.PENDING_OWNER,
        },
        include: this.rentalInclude(),
      });
    });

    await this.notificationsService.createMany([asset.ownerId], {
      type: NotificationType.RENTAL_REQUEST_CREATED,
      title: 'Yêu cầu thuê mới',
      content: `${currentUser.fullName} vừa gửi yêu cầu thuê "${asset.title}".`,
      metadata: {
        rentalId: rental.id,
        assetId: rental.assetId,
      },
      referenceType: 'rental',
      referenceId: rental.id,
    });

    await this.auditService.create({
      actorId: currentUser.id,
      action: 'rental.create',
      entityType: 'rental',
      entityId: rental.id,
      afterData: {
        status: rental.status,
        assetId: rental.assetId,
      },
    });

    await this.riskService.assessRentalCreation({
      rentalId: rental.id,
      renterId: currentUser.id,
      ownerId: asset.ownerId,
      assetId: asset.id,
      assetTitle: asset.title,
      assetEstimatedValue: asset.estimatedValue,
    });

    await this.chatService.appendSystemMessageForRental(
      rental.id,
      currentUser.id,
      `${currentUser.fullName} vừa gửi yêu cầu thuê "${asset.title}".`,
    );

    await this.analyticsService.track({
      eventType: AnalyticsEventType.RENTAL_REQUEST_CREATED,
      userId: currentUser.id,
      entityType: 'rental',
      entityId: rental.id,
      metadata: {
        assetId: rental.assetId,
        ownerId: rental.ownerId,
      },
    });

    return rental;
  }

  async listMine(currentUser: AuthenticatedUser, query: RentalListQueryDto) {
    const where: Prisma.RentalRequestWhereInput = {
      status: query.status as RentalStatus | undefined,
      ...(query.role === 'owner'
        ? { ownerId: currentUser.id }
        : query.role === 'renter'
          ? { renterId: currentUser.id }
          : {
              OR: [{ ownerId: currentUser.id }, { renterId: currentUser.id }],
            }),
    };

    return this.prisma.rentalRequest.findMany({
      where,
      include: this.rentalInclude(),
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async getById(rentalId: string, currentUser: AuthenticatedUser) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    return rental;
  }

  async renderContractPdf(
    rentalId: string,
    currentUser: AuthenticatedUser,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    if (!rental.contract) {
      throw new ConflictException('Rental contract has not been generated');
    }

    const buffer = await new ContractPdfService().render({
      contractNumber: rental.contract.contractNumber,
      version: rental.contract.version,
      status: rental.contract.status,
      contentHash: rental.contract.contentHash,
      createdAt: rental.contract.createdAt,
      activatedAt: rental.contract.activatedAt,
      snapshot: rental.contract.snapshot,
      signatures: rental.contract.signatures,
    });

    return {
      buffer,
      fileName: `${rental.contract.contractNumber}.pdf`,
      contentHash: rental.contract.contentHash,
    };
  }

  async getPaymentIntent(rentalId: string, currentUser: AuthenticatedUser) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    this.assertRenter(rental.renterId, currentUser);
    const paymentProvider = this.getConfiguredPaymentProvider();
    const baseIntent = this.buildPaymentIntent(rental, paymentProvider);

    if (!baseIntent.isPayable) {
      return baseIntent;
    }

    const paymentWindowMinutes = await this.getNumericConfig(
      'payment_window_minutes',
      30,
    );
    const expiresAt = new Date(
      rental.updatedAt.getTime() + paymentWindowMinutes * 60 * 1000,
    );

    if (expiresAt <= new Date()) {
      await this.prisma.rentalRequest.updateMany({
        where: {
          id: rental.id,
          status: RentalStatus.AWAITING_PAYMENT,
        },
        data: { status: RentalStatus.EXPIRED },
      });
      throw new ConflictException('The payment window has expired');
    }

    const paymentCode = this.buildPaymentCode(rental.id);
    const providerTransactionId = `intent:${paymentProvider}:${paymentCode}`;
    const payment = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "rental_requests" WHERE id = ${rental.id} FOR UPDATE`;
      const lockedRental = await tx.rentalRequest.findUnique({
        where: { id: rental.id },
        select: { status: true },
      });

      if (lockedRental?.status !== RentalStatus.AWAITING_PAYMENT) {
        throw new ConflictException('Rental is no longer awaiting payment');
      }

      const existing = await tx.payment.findFirst({
        where: {
          rentalId: rental.id,
          provider: paymentProvider,
          status: {
            in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING],
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (existing) {
        return existing;
      }

      return tx.payment.create({
        data: {
          rentalId: rental.id,
          payerId: rental.renterId,
          provider: paymentProvider,
          providerTransactionId,
          amount: rental.totalAmount,
          currency: rental.currency,
          status: PaymentStatus.PENDING,
        },
      });
    });

    if (paymentProvider === PaymentProvider.SEPAY) {
      const accountNumber = this.configService?.getOrThrow<string>(
        'SEPAY_ACCOUNT_NUMBER',
      );
      const bankName =
        this.configService?.getOrThrow<string>('SEPAY_BANK_NAME');
      const accountName =
        this.configService?.getOrThrow<string>('SEPAY_ACCOUNT_NAME');
      const qrUrl = new URL('https://vietqr.app/img');
      qrUrl.searchParams.set('acc', accountNumber ?? '');
      qrUrl.searchParams.set('bank', bankName ?? '');
      qrUrl.searchParams.set('amount', String(rental.totalAmount));
      qrUrl.searchParams.set('des', paymentCode);
      qrUrl.searchParams.set('template', 'compact');
      qrUrl.searchParams.set('showinfo', 'true');
      qrUrl.searchParams.set('holder', accountName ?? '');

      return {
        ...baseIntent,
        paymentId: payment.id,
        paymentCode,
        expiresAt: expiresAt.toISOString(),
        qrUrl: qrUrl.toString(),
        bankAccount: {
          accountNumber,
          accountName,
          bankName,
        },
      };
    }

    return {
      ...baseIntent,
      paymentId: payment.id,
      paymentCode,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async approve(
    rentalId: string,
    currentUser: AuthenticatedUser,
    dto: ApproveRentalDto,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    this.assertOwner(rental.ownerId, currentUser);
    const paymentWindowMinutes = await this.getNumericConfig(
      'payment_window_minutes',
      30,
    );
    const expiredBefore = new Date(
      Date.now() - paymentWindowMinutes * 60 * 1000,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "assets" WHERE id = ${rental.assetId} FOR UPDATE`;
      await tx.rentalRequest.updateMany({
        where: {
          assetId: rental.assetId,
          status: RentalStatus.AWAITING_PAYMENT,
          updatedAt: { lt: expiredBefore },
        },
        data: { status: RentalStatus.EXPIRED },
      });

      const lockedRental = await tx.rentalRequest.findUnique({
        where: { id: rentalId },
        include: this.rentalInclude(),
      });

      if (!lockedRental) {
        throw new NotFoundException('Rental request not found');
      }

      this.assertOwner(lockedRental.ownerId, currentUser);
      this.assertStatus(lockedRental.status, [RentalStatus.PENDING_OWNER]);

      const overlap = await tx.rentalRequest.findFirst({
        where: {
          id: { not: lockedRental.id },
          assetId: lockedRental.assetId,
          status: { in: RESERVED_RENTAL_STATUSES },
          startAt: { lt: lockedRental.endAt },
          endAt: { gt: lockedRental.startAt },
        },
        select: { id: true },
      });

      if (overlap) {
        throw new ConflictException(
          'Another booking already reserves this asset for the selected period',
        );
      }

      return tx.rentalRequest.update({
        where: { id: lockedRental.id },
        data: {
          status: RentalStatus.AWAITING_PAYMENT,
          message: dto.ownerMessage ?? lockedRental.message,
        },
        include: this.rentalInclude(),
      });
    });

    await this.notificationsService.createMany([rental.renterId], {
      type: NotificationType.RENTAL_REQUEST_APPROVED,
      metadata: {
        rentalId: rental.id,
        assetId: rental.assetId,
      },
      title: 'Yêu cầu thuê đã được chấp nhận',
      content: `Chủ tài sản đã chấp nhận yêu cầu thuê "${rental.asset.title}".`,
      referenceType: 'rental',
      referenceId: rental.id,
    });

    await this.auditService.create({
      actorId: currentUser.id,
      action: 'rental.approve',
      entityType: 'rental',
      entityId: rental.id,
      beforeData: { status: rental.status },
      afterData: { status: updated.status },
    });

    await this.chatService.appendSystemMessageForRental(
      rental.id,
      currentUser.id,
      'Owner approved your request.',
    );

    await this.analyticsService.track({
      eventType: AnalyticsEventType.RENTAL_APPROVED,
      userId: currentUser.id,
      entityType: 'rental',
      entityId: updated.id,
      metadata: {
        renterId: updated.renterId,
      },
    });

    return updated;
  }

  async decline(
    rentalId: string,
    currentUser: AuthenticatedUser,
    dto: DeclineRentalDto,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    this.assertOwner(rental.ownerId, currentUser);
    this.assertStatus(rental.status, [RentalStatus.PENDING_OWNER]);

    const updated = await this.prisma.rentalRequest.update({
      where: { id: rentalId },
      data: {
        status: RentalStatus.DECLINED,
        message: dto.reason ?? rental.message,
      },
      include: this.rentalInclude(),
    });

    await this.notificationsService.createMany([rental.renterId], {
      type: NotificationType.RENTAL_REQUEST_DECLINED,
      metadata: {
        rentalId: rental.id,
        assetId: rental.assetId,
      },
      title: 'Yêu cầu thuê bị từ chối',
      content: `Chủ tài sản đã từ chối yêu cầu thuê "${rental.asset.title}".`,
      referenceType: 'rental',
      referenceId: rental.id,
    });

    return updated;
  }

  async cancel(
    rentalId: string,
    currentUser: AuthenticatedUser,
    dto: CancelRentalDto,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);

    const isOwner = rental.ownerId === currentUser.id;
    const isRenter = rental.renterId === currentUser.id;

    if (!isOwner && !isRenter && !this.isStaff(currentUser)) {
      throw new ForbiddenException('You cannot cancel this rental');
    }

    this.assertStatus(rental.status, [
      RentalStatus.PENDING_OWNER,
      RentalStatus.AWAITING_PAYMENT,
      RentalStatus.AWAITING_SIGNATURE,
      RentalStatus.CONFIRMED,
      RentalStatus.READY_FOR_HANDOVER,
    ]);

    const cancellationOutcome = await this.computeCancellationOutcome(
      rental,
      currentUser,
    );

    const result = await this.prisma.$transaction(async (tx) => {
      let refundSummary:
        | {
            refundId: string;
            amount: number;
            status: PaymentStatus;
          }
        | undefined;

      if (rental.payments.length > 0 && cancellationOutcome.refundAmount > 0) {
        const payment = rental.payments[0];
        const refund = await tx.refund.create({
          data: {
            paymentId: payment.id,
            amount: cancellationOutcome.refundAmount,
            reason:
              dto.reason ??
              (isOwner ? 'Owner cancellation policy refund' : 'Renter cancellation policy refund'),
            status: 'COMPLETED',
            completedAt: new Date(),
          },
        });

        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status:
              cancellationOutcome.refundAmount >= payment.amount
                ? PaymentStatus.REFUNDED
                : PaymentStatus.PARTIALLY_REFUNDED,
          },
        });

        refundSummary = {
          refundId: refund.id,
          amount: refund.amount,
          status:
            cancellationOutcome.refundAmount >= payment.amount
              ? PaymentStatus.REFUNDED
              : PaymentStatus.PARTIALLY_REFUNDED,
        };
      }

      if (rental.payout) {
        await tx.payout.update({
          where: { id: rental.payout.id },
          data: {
            status: cancellationOutcome.payoutStatus,
          },
        });
      }

      if (rental.contract) {
        await tx.rentalContract.update({
          where: { id: rental.contract.id },
          data: {
            status: ContractStatus.CANCELLED,
          },
        });
      }

      if (cancellationOutcome.ownerTrustPenalty > 0) {
        await tx.user.update({
          where: { id: rental.ownerId },
          data: {
            trustScore: {
              decrement: cancellationOutcome.ownerTrustPenalty,
            },
          },
        });
      }

      const updatedRental = await tx.rentalRequest.update({
        where: { id: rental.id },
        data: {
          status: RentalStatus.CANCELLED,
          message: dto.reason ?? rental.message,
        },
        include: this.rentalInclude(),
      });

      return {
        rental: updatedRental,
        refundSummary,
      };
    });

    await this.notificationsService.createMany(
      [rental.ownerId, rental.renterId].filter((userId) => userId !== currentUser.id),
      {
        type: NotificationType.SYSTEM,
        metadata: {
          rentalId: rental.id,
          assetId: rental.assetId,
        },
        title: 'Đơn thuê đã bị hủy',
        content: `${currentUser.fullName} đã hủy đơn thuê "${rental.asset.title}".`,
        referenceType: 'rental',
        referenceId: rental.id,
      },
    );

    await this.auditService.create({
      actorId: currentUser.id,
      action: 'rental.cancel',
      entityType: 'rental',
      entityId: rental.id,
      beforeData: {
        status: rental.status,
      },
      afterData: {
        status: RentalStatus.CANCELLED,
        refundAmount: cancellationOutcome.refundAmount,
        payoutStatus: cancellationOutcome.payoutStatus,
        ownerTrustPenalty: cancellationOutcome.ownerTrustPenalty,
      },
    });

    if (isRenter) {
      await this.riskService.assessCancellationPattern(rental.id, currentUser.id);
    }

    return {
      ...result,
      policy: cancellationOutcome.policy,
    };
  }

  async recordPayment(
    rentalId: string,
    currentUser: AuthenticatedUser,
    dto: RecordPaymentDto,
  ) {
    if (
      this.configService?.get<string>('NODE_ENV') === 'production' ||
      this.getConfiguredPaymentProvider() !== PaymentProvider.SANDBOX
    ) {
      throw new ForbiddenException(
        'Direct payment recording is only available in sandbox environments',
      );
    }

    const rental = await this.findAccessibleRental(rentalId, currentUser);
    this.assertRenter(rental.renterId, currentUser);
    const paymentIntent = await this.getPaymentIntent(rentalId, currentUser);

    if (
      !paymentIntent.isPayable ||
      !('paymentId' in paymentIntent) ||
      !paymentIntent.paymentId
    ) {
      throw new ConflictException('Rental does not require payment');
    }

    const providerTransactionId = `sandbox:${
      dto.providerTransactionId ?? randomBytes(12).toString('hex')
    }`;

    return this.settleVerifiedPayment(
      paymentIntent.paymentId,
      providerTransactionId,
      {
        sandbox: true,
      },
    );
  }

  async confirmDemoPayment(rentalId: string, currentUser: AuthenticatedUser) {
    if (
      this.configService?.get<string>('NODE_ENV') === 'production' ||
      !this.configService?.get<boolean>('PAYMENT_DEMO_ENABLED')
    ) {
      throw new ForbiddenException('Demo payment confirmation is disabled');
    }

    const rental = await this.findAccessibleRental(rentalId, currentUser);
    if (rental.status !== RentalStatus.AWAITING_PAYMENT) {
      throw new ConflictException('Rental is not awaiting payment');
    }
    const payment = await this.prisma.payment.findFirst({
      where: {
        rentalId,
        provider: PaymentProvider.SANDBOX,
        status: PaymentStatus.PENDING,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!payment) {
      throw new NotFoundException('Demo payment QR is unavailable or expired');
    }

    return this.settleVerifiedPayment(payment.id, `demo-scan:${payment.id}`, {
      sandbox: true,
      confirmedBy: currentUser.id,
      confirmationType: 'qr-scan-demo',
    });
  }

  async continueToContract(rentalId: string, currentUser: AuthenticatedUser) {
    if (
      this.configService?.get<string>('NODE_ENV') === 'production' ||
      this.getConfiguredPaymentProvider() !== PaymentProvider.SANDBOX
    ) {
      throw new ForbiddenException('Đơn thuê cần thanh toán qua SePay trước khi ký hợp đồng.');
    }
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    this.assertRenter(rental.renterId, currentUser);
    const paymentWindowMs = await this.getPaymentWindowMs();

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "rental_requests" WHERE id = ${rentalId} FOR UPDATE`;
      const current = await tx.rentalRequest.findUniqueOrThrow({
        where: { id: rentalId },
        include: this.rentalInclude(),
      });
      if (
        current.status === RentalStatus.AWAITING_SIGNATURE &&
        isPaymentDeferred(current.contract?.snapshot)
      ) {
        return { rental: current, created: false };
      }

      this.assertStatus(current.status, [RentalStatus.AWAITING_PAYMENT]);
      const now = new Date();
      if (current.updatedAt.getTime() + paymentWindowMs <= now.getTime()) {
        throw new ConflictException('Đơn đã hết thời gian chuyển sang ký hợp đồng.');
      }
      const hasPaymentActivity = current.payments.some((payment) =>
        payment.paidAt || (payment.status !== PaymentStatus.PENDING && payment.status !== PaymentStatus.FAILED),
      );
      if (current.contract || current.payout || hasPaymentActivity) {
        throw new ConflictException('Đơn này đã có giao dịch cần xử lý.');
      }

      const commission = await this.getOwnerCommissionAmount(current.rentalFee);
      await this.createPendingContract(tx, current, now, commission);
      const updated = await tx.rentalRequest.update({
        where: { id: rentalId },
        data: { status: RentalStatus.AWAITING_SIGNATURE },
        include: this.rentalInclude(),
      });
      return { rental: updated, created: true };
    });

    if (result.created) {
      await Promise.allSettled([
        this.auditService.create({
          actorId: currentUser.id,
          action: 'rental.payment_deferred',
          entityType: 'rental',
          entityId: rentalId,
          afterData: {
            totalAmount: result.rental.totalAmount,
            currency: result.rental.currency,
            status: result.rental.status,
          },
        }),
        this.notificationsService.createMany([result.rental.ownerId, result.rental.renterId], {
          type: NotificationType.CONTRACT_READY,
          metadata: { rentalId, assetId: result.rental.assetId },
          title: 'Hợp đồng điện tử đã sẵn sàng',
          content: `Đơn thuê "${result.rental.asset.title}" đang chờ hai bên ký hợp đồng. Đơn chưa thu tiền.`,
          referenceType: 'rental',
          referenceId: rentalId,
        }),
      ]);
    }
    return result.rental;
  }

  async settleVerifiedPayment(
    paymentId: string,
    providerTransactionId: string,
    paymentMetadata?: Prisma.InputJsonObject,
  ) {
    const paymentForCommission = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        rentalId: true,
        rental: {
          select: {
            rentalFee: true,
          },
        },
      },
    });

    if (!paymentForCommission) {
      throw new NotFoundException('Payment not found');
    }

    const [commissionAmount, paymentWindowMs] = await Promise.all([
      this.getOwnerCommissionAmount(paymentForCommission.rental.rentalFee),
      this.getPaymentWindowMs(),
    ]);
    const settlement = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "rental_requests" WHERE id = ${paymentForCommission.rentalId} FOR UPDATE`;
      await tx.$queryRaw`SELECT 1 FROM "payments" WHERE id = ${paymentId} FOR UPDATE`;
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
      });

      if (!payment) {
        throw new NotFoundException('Payment not found');
      }

      const rental = await tx.rentalRequest.findUnique({
        where: { id: payment.rentalId },
        include: this.rentalInclude(),
      });

      if (!rental) {
        throw new NotFoundException('Rental request not found');
      }

      if (payment.paidAt || payment.status === PaymentStatus.SUCCESS) {
        return { rental, newlySettled: false };
      }

      const deferred = isPaymentDeferred(rental.contract?.snapshot);
      if (
        payment.payerId !== rental.renterId ||
        payment.amount !== rental.totalAmount ||
        payment.currency !== rental.currency
      ) {
        throw new ConflictException('Payment does not match the rental balance');
      }

      const paidAt = new Date();
      const justExpired = rental.status === RentalStatus.AWAITING_PAYMENT &&
        rental.updatedAt.getTime() + paymentWindowMs <= paidAt.getTime();
      if (deferred && payment.provider === PaymentProvider.SANDBOX) {
        throw new ConflictException('Đơn này đã chuyển sang ký hợp đồng trước khi thanh toán.');
      }
      if (deferred || justExpired || rental.status === RentalStatus.EXPIRED || rental.status === RentalStatus.CANCELLED) {
        const expiredRental = justExpired
          ? await tx.rentalRequest.update({
              where: { id: rental.id },
              data: { status: RentalStatus.EXPIRED },
              include: this.rentalInclude(),
            })
          : rental;
        if (payment.provider === PaymentProvider.SANDBOX) {
          return { rental: expiredRental, newlySettled: false, sandboxExpired: true };
        }
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            providerTransactionId,
            status: PaymentStatus.SUCCESS,
            paidAt,
            ...(paymentMetadata ? { metadata: paymentMetadata } : {}),
          },
        });
        await tx.refund.create({
          data: {
            paymentId: payment.id,
            amount: payment.amount,
            reason: deferred
              ? 'Verified transfer received after online payment was skipped'
              : 'Verified transfer received after the rental expired or was cancelled',
            status: RefundStatus.PENDING,
          },
        });
        const rentalWithRefund = await tx.rentalRequest.findUniqueOrThrow({
          where: { id: rental.id },
          include: this.rentalInclude(),
        });
        return { rental: rentalWithRefund, newlySettled: false };
      }

      this.assertStatus(rental.status, [RentalStatus.AWAITING_PAYMENT]);
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          providerTransactionId,
          status: PaymentStatus.SUCCESS,
          paidAt,
          ...(paymentMetadata ? { metadata: paymentMetadata } : {}),
        },
      });

      await tx.payout.upsert({
        where: { rentalId: rental.id },
        update: {
          grossAmount: rental.rentalFee,
          commissionAmount,
          netAmount: rental.rentalFee - commissionAmount,
          status: PayoutStatus.PENDING,
        },
        create: {
          rentalId: rental.id,
          ownerId: rental.ownerId,
          grossAmount: rental.rentalFee,
          commissionAmount,
          netAmount: rental.rentalFee - commissionAmount,
          status: PayoutStatus.PENDING,
        },
      });

      await this.createPendingContract(tx, rental, paidAt, commissionAmount, {
        ...payment,
        transactionId: providerTransactionId,
        paidAt,
      });

      const updatedRental = await tx.rentalRequest.update({
        where: { id: rental.id },
        data: {
          status: RentalStatus.AWAITING_SIGNATURE,
        },
        include: this.rentalInclude(),
      });

      return { rental: updatedRental, newlySettled: true };
    });

    if (settlement.sandboxExpired) {
      throw new ConflictException('The payment window has expired');
    }
    if (!settlement.newlySettled) {
      return settlement.rental;
    }

    const rental = settlement.rental;
    const sideEffects = await Promise.allSettled([
      this.chatService.appendSystemMessageForRental(
        rental.id,
        rental.renterId,
        `Thanh toán cho đơn thuê "${rental.asset.title}" đã thành công. Hợp đồng đã sẵn sàng, đang chờ hai bên ký.`,
      ),
      this.notificationsService.createMany([rental.renterId], {
        type: NotificationType.PAYMENT_SUCCESS,
        metadata: {
          rentalId: rental.id,
          assetId: rental.assetId,
        },
        title: 'Thanh toán thành công',
        content: `Thanh toán cho đơn thuê "${rental.asset.title}" đã được ghi nhận thành công.`,
        referenceType: 'rental',
        referenceId: rental.id,
      }),
      this.notificationsService.createMany(
        [rental.ownerId, rental.renterId],
        {
          type: NotificationType.CONTRACT_READY,
          metadata: {
            rentalId: rental.id,
            assetId: rental.assetId,
          },
          title: 'Hợp đồng điện tử đã sẵn sàng',
          content: `Đơn thuê "${rental.asset.title}" đang chờ hai bên ký hợp đồng.`,
          referenceType: 'rental',
          referenceId: rental.id,
        },
      ),
      this.notificationsService.createMany(
        [rental.ownerId, rental.renterId],
        {
          type: NotificationType.SIGNATURE_REQUIRED,
          metadata: {
            rentalId: rental.id,
            assetId: rental.assetId,
          },
          title: 'Cần ký hợp đồng điện tử',
          content: `Đơn thuê "${rental.asset.title}" đang chờ chữ ký của các bên liên quan.`,
          referenceType: 'rental',
          referenceId: rental.id,
        },
      ),
      this.auditService.create({
        action: 'payment.settled',
        entityType: 'payment',
        entityId: paymentId,
        afterData: {
          rentalId: rental.id,
          providerTransactionId,
          amount: rental.totalAmount,
        },
      }),
      this.analyticsService.track({
        eventType: AnalyticsEventType.PAYMENT_COMPLETED,
        userId: rental.renterId,
        entityType: 'rental',
        entityId: rental.id,
        metadata: {
          totalAmount: rental.totalAmount,
          status: rental.status,
        },
      }),
    ]);

    for (const sideEffect of sideEffects) {
      if (sideEffect.status === 'rejected') {
        const message =
          sideEffect.reason instanceof Error
            ? sideEffect.reason.message
            : 'Unknown side-effect error';
        this.logger.error(`Post-payment side effect failed: ${message}`);
      }
    }

    return rental;
  }

  async signContract(
    rentalId: string,
    currentUser: AuthenticatedUser,
    dto: SignContractDto,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);

    if (![rental.ownerId, rental.renterId].includes(currentUser.id)) {
      throw new ForbiddenException('You cannot sign this contract');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "rental_requests" WHERE id = ${rentalId} FOR UPDATE`;
      const locked = await tx.rentalRequest.findUnique({
        where: { id: rentalId }, include: this.rentalInclude(),
      });
      if (!locked?.contract) throw new ConflictException('Rental contract has not been generated');
      const contract = locked.contract;
      if (dto.signatureMethod !== 'IN_APP' || !dto.signatureReference || dto.signatureReference !== contract.contentHash) {
        throw new ConflictException('Vui lòng tải lại hợp đồng trước khi xác nhận ký.');
      }
      if ((contract.status !== ContractStatus.PENDING_SIGNATURE && contract.status !== ContractStatus.ACTIVE) ||
          locked.status === RentalStatus.CANCELLED || locked.status === RentalStatus.EXPIRED) {
        throw new ConflictException('Hợp đồng không còn cho phép ký.');
      }
      if (contract.signatures.some((signature) => signature.userId === currentUser.id)) {
        return { updated: locked, bothSigned: contract.status === ContractStatus.ACTIVE, repeated: true, contractId: contract.id };
      }
      this.assertStatus(locked.status, [RentalStatus.AWAITING_SIGNATURE]);
      if (contract.status !== ContractStatus.PENDING_SIGNATURE) throw new ConflictException('Contract is not pending signature');
      await tx.contractSignature.create({ data: {
        contractId: contract.id, userId: currentUser.id,
        signatureMethod: dto.signatureMethod, signatureReference: contract.contentHash,
        deviceInfo: dto.deviceInfo,
      } });
      const signatures = await tx.contractSignature.findMany({ where: { contractId: contract.id } });
      const bothSigned = [locked.ownerId, locked.renterId].every((userId) => signatures.some((s) => s.userId === userId));
      if (bothSigned) {
        await tx.rentalContract.update({
          where: { id: contract.id },
          data: {
            status: ContractStatus.ACTIVE,
            activatedAt: new Date(),
          },
        });
      }

      const updated = await tx.rentalRequest.update({
        where: { id: rental.id },
        data: {
          status: bothSigned ? RentalStatus.CONFIRMED : RentalStatus.AWAITING_SIGNATURE,
        },
        include: this.rentalInclude(),
      });
      return { updated, bothSigned, repeated: false, contractId: contract.id };
    });
    const { updated, bothSigned, contractId } = result;
    if (result.repeated) return updated;
    const effects = await Promise.allSettled([
    this.notificationsService.createMany(
      [rental.ownerId, rental.renterId].filter((userId) => userId !== currentUser.id),
      {
        type: bothSigned
          ? NotificationType.RENTAL_CONFIRMED
          : NotificationType.CONTRACT_SIGNED,
        metadata: {
          rentalId: rental.id,
          assetId: rental.assetId,
        },
        title: bothSigned ? 'Đơn thuê đã được xác nhận' : 'Hợp đồng đã có chữ ký mới',
        content: bothSigned
          ? `Hai bên đã ký xong hợp đồng cho "${rental.asset.title}".`
          : `${currentUser.fullName} đã ký hợp đồng cho đơn thuê "${rental.asset.title}".`,
        referenceType: 'rental',
        referenceId: rental.id,
      },
    ),
    this.chatService.appendSystemMessageForRental(
      rental.id,
      currentUser.id,
      bothSigned
        ? `Hai bên đã ký xong hợp đồng cho "${rental.asset.title}".`
        : `${currentUser.fullName} đã ký hợp đồng cho đơn thuê "${rental.asset.title}".`,
    ),
    this.analyticsService.track({
      eventType: AnalyticsEventType.CONTRACT_SIGNED,
      userId: currentUser.id,
      entityType: 'rental_contract',
      entityId: contractId,
      metadata: {
        rentalId: rental.id,
        bothSigned,
      },
    }),
    ]);
    for (const effect of effects) {
      if (effect.status === 'rejected') this.logger.error('Post-signature notification failed', effect.reason);
    }
    return updated;
  }

  async startHandover(
    rentalId: string,
    currentUser: AuthenticatedUser,
    dto: StartHandoverDto,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);

    if (dto.type === HandoverType.DELIVERY) {
      this.assertOwner(rental.ownerId, currentUser);
      this.assertStatus(rental.status, [RentalStatus.CONFIRMED, RentalStatus.READY_FOR_HANDOVER]);
    } else {
      this.assertOwner(rental.ownerId, currentUser);
      this.assertStatus(rental.status, [RentalStatus.RETURN_PENDING]);
    }

    const handover = await this.prisma.$transaction(async (tx) => {
      const created = await tx.handover.create({
        data: {
          rentalId: rental.id,
          type: dto.type,
          status: HandoverStatus.PENDING,
          notes: dto.notes,
          items: dto.items?.length
            ? {
                create: dto.items.map((item) => ({
                  accessoryName: item.accessoryName,
                  expectedQuantity: item.expectedQuantity,
                  actualQuantity: item.actualQuantity,
                  condition: item.condition,
                  note: item.note,
                })),
              }
            : undefined,
        },
        include: {
          items: true,
          evidences: true,
        },
      });

      if (dto.evidences?.length) {
        await tx.evidence.createMany({
          data: dto.evidences.map((evidence) => ({
            rentalId: rental.id,
            handoverId: created.id,
            uploadedBy: currentUser.id,
            type: evidence.type,
            fileUrl: evidence.fileUrl,
            fileKey: evidence.fileKey,
            metadata: evidence.metadata as Prisma.InputJsonValue | undefined,
            fileHash: evidence.fileHash,
          })),
        });
      }

      await tx.rentalRequest.update({
        where: { id: rental.id },
        data: {
          status:
            dto.type === HandoverType.DELIVERY
              ? RentalStatus.READY_FOR_HANDOVER
              : RentalStatus.RETURN_PENDING,
        },
      });
      return tx.handover.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          items: true,
          evidences: true,
        },
      });
    });

    if (dto.type === HandoverType.DELIVERY) {
      await this.notificationsService.createMany([rental.renterId], {
        type: NotificationType.HANDOVER_READY,
        metadata: {
          rentalId: rental.id,
          assetId: rental.assetId,
        },
        title: 'Phiên bàn giao đã sẵn sàng',
        content: `Chủ tài sản đã bắt đầu phiên bàn giao cho "${rental.asset.title}". Vui lòng kiểm tra và xác nhận khi nhận tài sản.`,
        referenceType: 'rental',
        referenceId: rental.id,
      });
    }

    await this.chatService.appendSystemMessageForRental(
      rental.id,
      currentUser.id,
      dto.type === HandoverType.DELIVERY
        ? `Phiên bàn giao cho "${rental.asset.title}" đã sẵn sàng.`
        : `Phiên hoàn trả cho "${rental.asset.title}" đã sẵn sàng.`,
    );

    return handover;
  }

  async confirmHandover(
    rentalId: string,
    handoverId: string,
    currentUser: AuthenticatedUser,
    dto: ConfirmHandoverDto,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    const handover = await this.findRentalHandover(rental.id, handoverId);
    const updated = await this.finalizeHandoverConfirmation(
      rental,
      handover,
      currentUser,
      dto.notes,
    );

    await this.notificationsService.createMany(
      [rental.ownerId, rental.renterId].filter((userId) => userId !== currentUser.id),
      {
        type:
          handover.type === HandoverType.DELIVERY
            ? NotificationType.HANDOVER_COMPLETED
            : NotificationType.RETURN_COMPLETED,
        metadata: {
          rentalId: rental.id,
          assetId: rental.assetId,
        },
        title:
          handover.type === HandoverType.DELIVERY
            ? 'Bàn giao hoàn tất'
            : 'Hoàn trả hoàn tất',
        content:
          handover.type === HandoverType.DELIVERY
            ? `Tài sản "${rental.asset.title}" đã được bàn giao thành công.`
            : `Đơn thuê "${rental.asset.title}" đã hoàn tất hoàn trả.`,
        referenceType: 'rental',
        referenceId: rental.id,
      },
    );

    await this.chatService.appendSystemMessageForRental(
      rental.id,
      currentUser.id,
      handover.type === HandoverType.RETURN
        ? 'Asset marked returned.'
        : `Tài sản "${rental.asset.title}" đã được bàn giao thành công.`,
    );

    await this.analyticsService.track({
      eventType:
        handover.type === HandoverType.DELIVERY
          ? AnalyticsEventType.HANDOVER_COMPLETED
          : AnalyticsEventType.RETURN_COMPLETED,
      userId: currentUser.id,
      entityType: 'handover',
      entityId: handover.id,
      metadata: {
        rentalId: rental.id,
        type: handover.type,
      },
    });

    return updated;
  }

  async generateHandoverQr(
    rentalId: string,
    handoverId: string,
    currentUser: AuthenticatedUser,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    this.assertOwner(rental.ownerId, currentUser);
    const handover = await this.findRentalHandover(rental.id, handoverId);

    if (handover.status !== HandoverStatus.PENDING) {
      throw new ConflictException('Handover QR can only be generated for a pending session');
    }

    const expiresAt = new Date(Date.now() + 60 * 1000);
    const token = randomBytes(24).toString('base64url');

    await this.prisma.handoverQrSession.updateMany({
      where: {
        handoverId: handover.id,
        usedAt: null,
        expiresAt: {
          gt: new Date(),
        },
      },
      data: {
        expiresAt: new Date(),
      },
    });

    const session = await this.prisma.handoverQrSession.create({
      data: {
        rentalId: rental.id,
        handoverId: handover.id,
        generatedById: currentUser.id,
        token,
        expiresAt,
      },
    });

    await this.auditService.create({
      actorId: currentUser.id,
      action: 'handover.qr.generate',
      entityType: 'handover_qr_session',
      entityId: session.id,
      afterData: {
        rentalId: rental.id,
        handoverId: handover.id,
        expiresAt: session.expiresAt.toISOString(),
      },
    });

    return {
      handoverId: handover.id,
      rentalId: rental.id,
      token: session.token,
      expiresAt: session.expiresAt,
      qrPayload: `rentloop://handover/confirm?token=${session.token}`,
    };
  }

  async confirmHandoverByQr(
    currentUser: AuthenticatedUser,
    dto: ConfirmHandoverQrDto,
  ) {
    const session = await this.prisma.handoverQrSession.findUnique({
      where: { token: dto.token },
      include: {
        handover: true,
        rental: {
          include: this.rentalInclude(),
        },
      },
    });

    if (!session) {
      throw new NotFoundException('Handover QR session not found');
    }

    if (session.usedAt) {
      throw new ConflictException('Handover QR has already been used');
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      throw new ConflictException('Handover QR has expired');
    }

    this.assertRenter(session.rental.renterId, currentUser);

    const claim = await this.prisma.handoverQrSession.updateMany({
      where: {
        id: session.id,
        usedAt: null,
        expiresAt: {
          gt: new Date(),
        },
      },
      data: {
        usedAt: new Date(),
      },
    });

    if (claim.count === 0) {
      throw new ConflictException('Handover QR is no longer available');
    }

    let updated: Awaited<ReturnType<RentalsService['finalizeHandoverConfirmation']>>;
    try {
      updated = await this.finalizeHandoverConfirmation(
        session.rental,
        session.handover,
        currentUser,
        dto.notes,
      );
    } catch (error) {
      await this.prisma.handoverQrSession.update({
        where: { id: session.id },
        data: {
          usedAt: null,
        },
      });
      throw error;
    }

    const isReturn = session.handover.type === HandoverType.RETURN;
    await Promise.allSettled([
      this.notificationsService.createMany(
        [session.rental.ownerId].filter((userId) => userId !== currentUser.id),
        {
          type: isReturn
            ? NotificationType.RETURN_COMPLETED
            : NotificationType.HANDOVER_COMPLETED,
          metadata: {
            rentalId: session.rental.id,
            assetId: session.rental.assetId,
          },
          title: isReturn
            ? 'Hoàn trả hoàn tất qua QR'
            : 'Bàn giao hoàn tất qua QR',
          content: isReturn
            ? `Tài sản "${session.rental.asset.title}" đã được xác nhận hoàn trả bằng QR.`
            : `Tài sản "${session.rental.asset.title}" đã được xác nhận bàn giao bằng QR.`,
          referenceType: 'rental',
          referenceId: session.rental.id,
        },
      ),
      this.auditService.create({
        actorId: currentUser.id,
        action: 'handover.qr.confirm',
        entityType: 'handover_qr_session',
        entityId: session.id,
        afterData: {
          rentalId: session.rental.id,
          handoverId: session.handover.id,
          type: session.handover.type,
        },
      }),
      this.analyticsService.track({
        eventType: isReturn
          ? AnalyticsEventType.RETURN_COMPLETED
          : AnalyticsEventType.HANDOVER_COMPLETED,
        userId: currentUser.id,
        entityType: 'handover',
        entityId: session.handover.id,
        metadata: {
          rentalId: session.rental.id,
          type: session.handover.type,
          source: 'qr',
        },
      }),
      this.chatService.appendSystemMessageForRental(
        session.rental.id,
        currentUser.id,
        isReturn
          ? 'Asset marked returned.'
          : `Tài sản "${session.rental.asset.title}" đã được xác nhận bàn giao bằng QR.`,
      ),
    ]);

    return updated;
  }

  async requestReturn(rentalId: string, currentUser: AuthenticatedUser) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    this.assertRenter(rental.renterId, currentUser);
    this.assertStatus(rental.status, [RentalStatus.ONGOING, RentalStatus.OVERDUE]);

    const updated = await this.prisma.rentalRequest.update({
      where: { id: rental.id },
      data: {
        status: RentalStatus.RETURN_PENDING,
      },
      include: this.rentalInclude(),
    });

    await this.notificationsService.createMany([rental.ownerId], {
      type: NotificationType.RETURN_REQUESTED,
      metadata: {
        rentalId: rental.id,
        assetId: rental.assetId,
      },
      title: 'Người thuê yêu cầu hoàn trả',
      content: `Người thuê đã yêu cầu hoàn trả tài sản "${rental.asset.title}".`,
      referenceType: 'rental',
      referenceId: rental.id,
    });

    return updated;
  }

  async uploadEvidence(
    rentalId: string,
    currentUser: AuthenticatedUser,
    dto: UploadRentalEvidenceDto,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);

    const canUpload =
      [rental.ownerId, rental.renterId].includes(currentUser.id) ||
      this.isStaff(currentUser);

    if (!canUpload) {
      throw new ForbiddenException('You cannot upload evidence for this rental');
    }

    const evidence = await this.prisma.evidence.create({
      data: {
        rentalId: rental.id,
        uploadedBy: currentUser.id,
        type: dto.type,
        fileUrl: dto.fileUrl,
        fileKey: dto.fileKey,
        fileHash: dto.fileHash,
        metadata: {
          ...(dto.metadata ?? {}),
          description: dto.description?.trim() || null,
          tag: dto.tag?.trim() || null,
          source: 'rentals.uploadEvidence',
        } as Prisma.InputJsonValue,
      },
    });

    await this.auditService.create({
      actorId: currentUser.id,
      action: 'rental.evidence.create',
      entityType: 'evidence',
      entityId: evidence.id,
      afterData: {
        rentalId: rental.id,
        type: evidence.type,
        tag: dto.tag?.trim() || null,
      },
    });

    return evidence;
  }

  async reportIssue(
    rentalId: string,
    currentUser: AuthenticatedUser,
    dto: ReportIssueDto,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    this.assertOwner(rental.ownerId, currentUser);
    this.assertStatus(rental.status, [RentalStatus.RETURN_PENDING]);

    const evidenceRecords = await this.loadEvidenceForRental(
      rental.id,
      dto.evidenceIds,
      currentUser.id,
    );
    const repairCurrency = dto.repairCurrency?.trim() || rental.currency;
    const damageItems =
      dto.damageItems?.map((item) => item.trim()).filter(Boolean) ?? [];
    const damageSummary =
      damageItems.length > 0
        ? `Hạng mục bị ảnh hưởng: ${damageItems.join(', ')}.`
        : null;
    const estimateSummary =
      dto.repairEstimate !== undefined
        ? `Ước tính sửa chữa: ${dto.repairEstimate} ${repairCurrency}.`
        : null;
    const description = [dto.description.trim(), damageSummary, estimateSummary]
      .filter(Boolean)
      .join(' ');

    return this.createRentalDispute(currentUser, rental, {
      reason: 'RETURN_ISSUE',
      description,
      eventContent: dto.description.trim(),
      renterNotificationTitle: 'Đơn thuê đang có vấn đề cần xử lý',
      renterNotificationContent: `Chủ tài sản đã báo cáo vấn đề với đơn thuê "${rental.asset.title}".`,
      auditAction: 'dispute.create.from-rental',
      analyticsSource: 'rentals.reportIssue',
      initialStatus: DisputeStatus.WAITING_RESPONSE,
      evidenceRecords,
      extraEventPayloads: [
        ...(evidenceRecords.length > 0
          ? [
              {
                eventType: DisputeEventType.EVIDENCE_ATTACHED,
                content: `Đã đính kèm ${evidenceRecords.length} bằng chứng hư hỏng`,
              },
            ]
          : []),
        ...(dto.repairEstimate !== undefined
          ? [
              {
                eventType: DisputeEventType.NOTE,
                content: `Chi phí sửa chữa dự kiến: ${dto.repairEstimate} ${repairCurrency}`,
              },
            ]
          : []),
      ],
      openEventMetadata: {
        source: 'rentals.reportIssue',
        damageItems,
        repairEstimate: dto.repairEstimate ?? null,
        repairCurrency,
      },
      auditMetadata: {
        damageItems,
        repairEstimate: dto.repairEstimate ?? null,
        repairCurrency,
        evidenceCount: evidenceRecords.length,
      },
      analyticsMetadata: {
        damageItems,
        repairEstimate: dto.repairEstimate ?? null,
        repairCurrency,
        evidenceCount: evidenceRecords.length,
      },
    });
  }

  async markAssetNotReturned(
    rentalId: string,
    currentUser: AuthenticatedUser,
    dto: MarkAssetNotReturnedDto,
  ) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    this.assertOwner(rental.ownerId, currentUser);
    this.assertStatus(rental.status, [
      RentalStatus.OVERDUE,
      RentalStatus.RETURN_PENDING,
    ]);

    const description =
      dto.description?.trim() ||
      `Chủ tài sản báo chưa nhận lại "${rental.asset.title}".`;

    const evidenceRecords = await this.loadEvidenceForRental(
      rental.id,
      dto.evidenceIds,
      currentUser.id,
    );

    return this.createRentalDispute(currentUser, rental, {
      reason: 'LOST_ASSET',
      description,
      eventContent: description,
      renterNotificationTitle: 'Chủ tài sản báo chưa nhận lại tài sản',
      renterNotificationContent: `Chủ tài sản đã đánh dấu "${rental.asset.title}" là chưa được hoàn trả và mở tranh chấp để xử lý.`,
      auditAction: 'dispute.create.asset-not-returned',
      analyticsSource: 'rentals.markAssetNotReturned',
      evidenceRecords,
    });
  }

  async listReviewsForRental(rentalId: string, currentUser: AuthenticatedUser) {
    const rental = await this.findAccessibleRental(rentalId, currentUser);
    return this.prisma.review.findMany({
      where: {
        rentalId: rental.id,
      },
      orderBy: [{ createdAt: 'asc' }],
    });
  }

  private async findAccessibleRental(rentalId: string, currentUser: AuthenticatedUser) {
    const rental = await this.prisma.rentalRequest.findUnique({
      where: { id: rentalId },
      include: this.rentalInclude(),
    });

    if (!rental) {
      throw new NotFoundException('Rental request not found');
    }

    const canAccess =
      rental.ownerId === currentUser.id ||
      rental.renterId === currentUser.id ||
      this.isStaff(currentUser);

    if (!canAccess) {
      throw new ForbiddenException('You cannot access this rental');
    }

    return rental;
  }

  private async createRentalDispute(
    currentUser: AuthenticatedUser,
    rental: Awaited<ReturnType<RentalsService['findAccessibleRental']>>,
    options: {
      reason: string;
      description: string;
      eventContent: string;
      renterNotificationTitle: string;
      renterNotificationContent: string;
      auditAction: string;
      analyticsSource: string;
      initialStatus?: DisputeStatus;
      evidenceRecords?: Array<{ id: string }>;
      extraEventPayloads?: Array<{
        eventType: DisputeEventType;
        content: string;
        metadata?: Prisma.InputJsonValue;
      }>;
      openEventMetadata?: Prisma.InputJsonValue;
      auditMetadata?: Prisma.InputJsonValue;
      analyticsMetadata?: Prisma.InputJsonValue;
    },
  ) {
    const existing = await this.prisma.dispute.findFirst({
      where: {
        rentalId: rental.id,
        status: {
          in: [
            DisputeStatus.OPEN,
            DisputeStatus.WAITING_RESPONSE,
            DisputeStatus.UNDER_REVIEW,
          ],
        },
      },
    });

    if (existing) {
      throw new ConflictException('This rental already has an active dispute');
    }

    let dispute: { id: string };
    try {
      dispute = await this.prisma.$transaction(async (tx) => {
        await tx.rentalRequest.update({
          where: { id: rental.id },
          data: {
            status: RentalStatus.DISPUTED,
            message: options.description,
          },
        });

        if (rental.payout) {
          await tx.payout.update({
            where: { id: rental.payout.id },
            data: {
              status: PayoutStatus.BLOCKED,
            },
          });
        }

        return tx.dispute.create({
          data: {
            rentalId: rental.id,
            openedById: currentUser.id,
            reason: options.reason,
            description: options.description,
            status: options.initialStatus ?? DisputeStatus.OPEN,
            events: {
              create: [
                {
                  actorId: currentUser.id,
                  eventType: DisputeEventType.OPENED,
                  content: options.eventContent,
                  metadata:
                    options.openEventMetadata ??
                    ({
                      source: options.analyticsSource,
                    } as Prisma.InputJsonValue),
                },
                ...(
                  options.extraEventPayloads?.map((event) => ({
                    actorId: currentUser.id,
                    eventType: event.eventType,
                    content: event.content,
                    metadata: event.metadata,
                  })) ?? []
                ),
              ],
            },
            evidences: options.evidenceRecords?.length
              ? {
                  create: options.evidenceRecords.map((evidence) => ({
                    evidenceId: evidence.id,
                    uploadedById: currentUser.id,
                  })),
                }
              : undefined,
          },
        });
      });
    } catch (error) {
      if (this.isUniqueConstraintViolation(error)) {
        throw new ConflictException('This rental already has an active dispute');
      }
      throw error;
    }

    await this.notificationsService.createMany([rental.renterId], {
      type: NotificationType.SYSTEM,
      metadata: {
        disputeId: dispute.id,
        rentalId: rental.id,
        assetId: rental.assetId,
      },
      title: options.renterNotificationTitle,
      content: options.renterNotificationContent,
      referenceType: 'dispute',
      referenceId: dispute.id,
    });

    await this.auditService.create({
      actorId: currentUser.id,
      action: options.auditAction,
      entityType: 'dispute',
      entityId: dispute.id,
      afterData: {
        rentalId: rental.id,
        reason: options.reason,
        ...(options.auditMetadata && typeof options.auditMetadata === 'object'
          ? (options.auditMetadata as Record<string, unknown>)
          : {}),
      },
    });

    await this.analyticsService.track({
      eventType: AnalyticsEventType.DISPUTE_OPENED,
      userId: currentUser.id,
      entityType: 'dispute',
      entityId: dispute.id,
      metadata: {
        rentalId: rental.id,
        source: options.analyticsSource,
        ...(options.analyticsMetadata && typeof options.analyticsMetadata === 'object'
          ? (options.analyticsMetadata as Record<string, unknown>)
          : {}),
      },
    });

    await Promise.all([
      this.trustScoreService.recalculateUserTrustScore(rental.ownerId),
      this.trustScoreService.recalculateUserTrustScore(rental.renterId),
    ]);

    return this.prisma.dispute.findUniqueOrThrow({
      where: { id: dispute.id },
      include: {
        openedBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        events: {
          orderBy: [{ createdAt: 'asc' }],
        },
      },
    });
  }

  private async loadEvidenceForRental(
    rentalId: string,
    evidenceIds: string[] | undefined,
    currentUserId: string,
  ) {
    if (!evidenceIds?.length) {
      return [];
    }

    const evidences = await this.prisma.evidence.findMany({
      where: {
        id: {
          in: evidenceIds,
        },
        rentalId,
      },
    });

    if (evidences.length !== evidenceIds.length) {
      throw new BadRequestException(
        'Some evidence items were not found for this rental',
      );
    }

    const unauthorized = evidences.some(
      (evidence) =>
        evidence.uploadedBy !== currentUserId && evidence.handoverId === null,
    );

    if (unauthorized) {
      throw new ForbiddenException(
        'You can only attach your own standalone evidence records',
      );
    }

    return evidences;
  }

  private async findRentalHandover(rentalId: string, handoverId: string) {
    const handover = await this.prisma.handover.findUnique({
      where: { id: handoverId },
    });

    if (!handover || handover.rentalId !== rentalId) {
      throw new NotFoundException('Handover session not found');
    }

    return handover;
  }

  private async finalizeHandoverConfirmation(
    rental: Awaited<ReturnType<RentalsService['findAccessibleRental']>>,
    handover: Awaited<ReturnType<RentalsService['findRentalHandover']>>,
    currentUser: AuthenticatedUser,
    notes?: string,
  ) {
    this.assertRenter(rental.renterId, currentUser);

    const expectedRentalStatus =
      handover.type === HandoverType.DELIVERY
        ? RentalStatus.READY_FOR_HANDOVER
        : RentalStatus.RETURN_PENDING;
    this.assertStatus(rental.status, [expectedRentalStatus]);

    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.handover.updateMany({
        where: {
          id: handover.id,
          status: HandoverStatus.PENDING,
        },
        data: {
          status: HandoverStatus.CONFIRMED,
          confirmedAt: new Date(),
          notes: notes ?? handover.notes,
        },
      });

      if (claimed.count === 0) {
        throw new ConflictException('Handover session has already been confirmed');
      }

      if (handover.type === HandoverType.DELIVERY) {
        return tx.rentalRequest.update({
          where: { id: rental.id },
          data: { status: RentalStatus.ONGOING },
          include: this.rentalInclude(),
        });
      }

      const payout = rental.payout;
      if (payout) {
        await tx.payout.update({
          where: { id: payout.id },
          data: {
            // Returning the asset releases the payout for finance review.
            // Money is marked paid only after an authorized finance user
            // actually transfers it to the owner.
            status: PayoutStatus.PENDING,
            paidAt: null,
          },
        });
      }

      return tx.rentalRequest.update({
        where: { id: rental.id },
        data: { status: RentalStatus.COMPLETED },
        include: this.rentalInclude(),
      });
    });
  }

  private assertOwner(ownerId: string, currentUser: AuthenticatedUser) {
    if (ownerId !== currentUser.id) {
      throw new ForbiddenException('Only the owner can perform this action');
    }
  }

  private assertRenter(renterId: string, currentUser: AuthenticatedUser) {
    if (renterId !== currentUser.id) {
      throw new ForbiddenException('Only the renter can perform this action');
    }
  }

  private assertVerifiedUser(currentUser: AuthenticatedUser) {
    if (currentUser.verificationStatus !== VerificationStatus.VERIFIED) {
      throw new ForbiddenException(
        'Only verified users can create rental requests',
      );
    }
  }

  private assertMarketplaceUser(currentUser: AuthenticatedUser) {
    if (this.isStaff(currentUser)) {
      throw new ForbiddenException('Staff users cannot create rental requests');
    }
  }

  private assertStatus(current: RentalStatus, allowed: RentalStatus[]) {
    if (!allowed.includes(current)) {
      throw new ConflictException(
        `Rental is in status ${current} and cannot perform this action`,
      );
    }
  }


  private async ensureWithinAvailability(
    assetId: string,
    startAt: Date,
    endAt: Date,
    tx?: Prisma.TransactionClient,
  ) {
    const prisma = tx ?? this.prisma;
    const blockedWindow = await prisma.assetAvailability.findFirst({
      where: {
        assetId,
        availabilityType: AvailabilityType.BLOCKED,
        startAt: {
          lt: endAt,
        },
        endAt: {
          gt: startAt,
        },
      },
    });

    if (blockedWindow) {
      throw new ConflictException(
        'This asset is blocked for the selected time range',
      );
    }

    const availableWindowCount = await prisma.assetAvailability.count({
      where: {
        assetId,
        availabilityType: AvailabilityType.AVAILABLE,
      },
    });

    if (availableWindowCount === 0) {
      return;
    }

    const coveringWindow = await prisma.assetAvailability.findFirst({
      where: {
        assetId,
        availabilityType: AvailabilityType.AVAILABLE,
        startAt: {
          lte: startAt,
        },
        endAt: {
          gte: endAt,
        },
      },
    });

    if (!coveringWindow) {
      throw new ConflictException(
        'This asset is not open for the selected time range',
      );
    }
  }

  private async computePricing(pricePerDay: number, durationInDays: number) {
    const rentalFee = pricePerDay * durationInDays;
    const platformFeePercent = await this.getNumericConfig('platform_fee_percent', 5);
    const serviceFee = Math.round((rentalFee * platformFeePercent) / 100);

    return {
      rentalFee,
      serviceFee,
      deliveryFee: 0,
      totalAmount: rentalFee + serviceFee,
    };
  }

  private async getOwnerCommissionAmount(rentalFee: number) {
    const ownerCommissionPercent = await this.getNumericConfig(
      'owner_commission_percent',
      10,
    );
    return Math.round((rentalFee * ownerCommissionPercent) / 100);
  }

  private async getNumericConfig(key: string, fallback: number) {
    const config = await this.prisma.systemConfig.findUnique({
      where: { key },
    });
    return config ? Number(config.value) : fallback;
  }

  private async getPaymentWindowMs() {
    return (await this.getNumericConfig('payment_window_minutes', 30)) * 60_000;
  }

  private async getRentalCancellationPolicy() {
    const [fullRefundHours, partialRefundPercent] = await Promise.all([
      this.getNumericConfig('renter_cancel_full_refund_hours', 24),
      this.getNumericConfig('renter_cancel_partial_refund_percent', 50),
    ]);
    return { fullRefundHours, partialRefundPercent };
  }

  private async computeCancellationOutcome(
    rental: Awaited<ReturnType<RentalsService['findAccessibleRental']>>,
    currentUser: AuthenticatedUser,
  ) {
    const payment = rental.payments[0];
    const now = new Date();
    const hoursUntilStart =
      (rental.startAt.getTime() - now.getTime()) / (60 * 60 * 1000);
    const isOwner = rental.ownerId === currentUser.id;

    if (isOwner) {
      const ownerTrustPenalty = await this.getNumericConfig(
        'owner_cancel_trust_penalty',
        10,
      );

      return {
        refundAmount: payment?.amount ?? 0,
        payoutStatus: PayoutStatus.CANCELLED,
        ownerTrustPenalty,
        policy: {
          actor: 'owner',
          hoursUntilStart,
          refundPercent: payment ? 100 : 0,
          rule: 'Owner cancellation triggers renter refund and owner trust penalty',
        },
      };
    }

    const frozenTerms = (rental.contract?.snapshot as ContractSnapshot | undefined)?.terms;
    const { fullRefundHours, partialRefundPercent } = frozenTerms ?? await this.getRentalCancellationPolicy();

    if (!payment) {
      return {
        refundAmount: 0,
        payoutStatus: PayoutStatus.CANCELLED,
        ownerTrustPenalty: 0,
        policy: {
          actor: 'renter',
          hoursUntilStart,
          refundPercent: 0,
          rule: 'No payment recorded yet',
        },
      };
    }

    const refundPercent =
      hoursUntilStart >= fullRefundHours ? 100 : partialRefundPercent;
    const refundAmount = Math.round((payment.amount * refundPercent) / 100);

    return {
      refundAmount,
      payoutStatus:
        refundPercent === 100 ? PayoutStatus.CANCELLED : PayoutStatus.BLOCKED,
      ownerTrustPenalty: 0,
      policy: {
        actor: 'renter',
        hoursUntilStart,
        refundPercent,
        rule:
          refundPercent === 100
            ? `Renter cancelled at least ${fullRefundHours} hours before start`
            : 'Renter cancelled close to start time so only partial refund applies',
      },
    };
  }

  private generateContractNumber(rentalId: string) {
    const now = new Date();
    const yyyy = now.getUTCFullYear();
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(now.getUTCDate()).padStart(2, '0');
    const suffix = rentalId.replace(/[^a-z0-9]/gi, '').slice(-10).toUpperCase();
    return `BH-${yyyy}${mm}${dd}-${suffix}`;
  }

  private async createPendingContract(
    tx: Prisma.TransactionClient,
    rental: Awaited<ReturnType<RentalsService['findAccessibleRental']>>,
    createdAt: Date,
    commissionAmount: number,
    payment?: ContractPayment,
  ) {
    const contractNumber = this.generateContractNumber(rental.id);
    const [parties, cancellation, lateFeeRate] = await Promise.all([
      tx.user.findMany({
        where: { id: { in: [rental.ownerId, rental.renterId] } },
        select: {
          id: true,
          verification: { select: { verificationStatus: true, maskedDocumentNumber: true } },
          addresses: {
            where: { isDefault: true },
            orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
            take: 1,
            select: { addressLine: true, ward: true, district: true, city: true },
          },
        },
      }),
      this.getRentalCancellationPolicy(),
      this.getNumericConfig('late_fee_rate', 0),
    ]);
    const identity = new Map(parties.map((party) => {
      const lastDigits = party.verification?.maskedDocumentNumber?.replace(/\D/g, '').slice(-4);
      const address = party.addresses[0];
      return [party.id, {
        verificationStatus: party.verification?.verificationStatus ?? 'NOT_STARTED',
        maskedIdentity: lastDigits?.length === 4 ? `•••• ${lastDigits}` : null,
        contactAddress: address ? [address.addressLine, address.ward, address.district, address.city].filter(Boolean).join(', ') : null,
      }] as const;
    }));
    const contractSnapshot = this.buildContractSnapshot(
      rental,
      contractNumber,
      commissionAmount,
      createdAt,
      payment,
      identity,
      { ...cancellation, lateFeeRate, listingCancellationPolicy: rental.asset.cancellationPolicy },
    );
    const contractHash = createHash('sha256')
      .update(JSON.stringify(contractSnapshot))
      .digest('hex');

    await tx.rentalContract.upsert({
      where: { rentalId: rental.id },
      update: {
        contractNumber,
        version: contractSnapshot.version,
        snapshot: contractSnapshot,
        contentHash: contractHash,
        status: ContractStatus.PENDING_SIGNATURE,
      },
      create: {
        rentalId: rental.id,
        contractNumber,
        version: contractSnapshot.version,
        snapshot: contractSnapshot,
        contentHash: contractHash,
        status: ContractStatus.PENDING_SIGNATURE,
      },
    });
  }

  private buildContractSnapshot(
    rental: Awaited<ReturnType<RentalsService['findAccessibleRental']>>,
    contractNumber: string,
    ownerCommissionAmount: number,
    createdAt: Date,
    payment: ContractPayment | undefined,
    identity: ReadonlyMap<string, Pick<ContractSnapshot['owner'], 'verificationStatus' | 'maskedIdentity' | 'contactAddress'>>,
    terms: NonNullable<ContractSnapshot['terms']>,
  ) {
    const latestPassport = rental.asset.passports?.[0] ?? null;
    const durationInDays = Math.ceil(
      (rental.endAt.getTime() - rental.startAt.getTime()) /
        (24 * 60 * 60 * 1000),
    );
    const routingMode =
      rental.deliveryMethod?.toUpperCase() === 'PARTNER'
        ? 'HIGH_RISK_CERTIFIED_PARTNER'
        : 'LOW_RISK_SELF_HANDOFF';
    const demoPaymentEnabled =
      this.configService?.get<string>('NODE_ENV') !== 'production' &&
      this.configService?.get<boolean>('PAYMENT_DEMO_ENABLED') === true;

    return {
      contractCode: contractNumber,
      version: RENTAL_CONTRACT_VERSION,
      bookingId: rental.id,
      createdAtTimestamp: createdAt.toISOString(),
      legalBasis: contractV3LegalBasis,
      owner: {
        id: rental.owner.id,
        fullName: rental.owner.fullName,
        dateOfBirth: rental.owner.dateOfBirth?.toISOString() ?? null,
        email: rental.owner.email,
        phone: rental.owner.phone,
        ...identity.get(rental.owner.id),
      },
      renter: {
        id: rental.renter.id,
        fullName: rental.renter.fullName,
        dateOfBirth: rental.renter.dateOfBirth?.toISOString() ?? null,
        email: rental.renter.email,
        phone: rental.renter.phone,
        ...identity.get(rental.renter.id),
      },
      platform: {
        name: 'RentLoop',
        role: 'Nền tảng kết nối, quản trị rủi ro và lưu trữ bằng chứng; không phải bên trực tiếp cho thuê tài sản.',
        certifiedPartner: rental.deliveryMethod?.toUpperCase() === 'PARTNER',
        legalEntityName: this.configService?.get<string>('PLATFORM_LEGAL_NAME') ?? null,
        businessRegistrationNumber: this.configService?.get<string>('PLATFORM_BUSINESS_ID') ?? null,
        legalEntityAddress: this.configService?.get<string>('PLATFORM_LEGAL_ADDRESS') ?? null,
        supportEmail: this.configService?.get<string>('SUPPORT_EMAIL') ?? null,
        supportPhone: this.configService?.get<string>('SUPPORT_PHONE') ?? null,
        partnerLegalName: null,
        partnerTaskId: null,
      },
      asset: {
        id: rental.asset.id,
        title: rental.asset.title,
        brand: rental.asset.brand,
        model: rental.asset.model,
        serialNumber: rental.asset.serialNumber,
        condition: rental.asset.condition,
        estimatedFmv: rental.asset.estimatedValue,
        usageInstructions: rental.asset.usageInstructions,
        accessories: (rental.asset.accessories ?? []).map((accessory) => ({
          name: accessory.name,
          quantity: accessory.quantity,
          description: accessory.description,
        })),
        assetPassport: latestPassport
          ? {
              id: latestPassport.id,
              version: latestPassport.version,
              conditionSnapshot: latestPassport.conditionSnapshot,
              createdAt: latestPassport.createdAt.toISOString(),
            }
          : null,
      },
      rental: {
        startAt: rental.startAt.toISOString(),
        endAt: rental.endAt.toISOString(),
        totalDays: durationInDays,
        rentalFee: rental.rentalFee,
        ownerNetEarnings: rental.rentalFee - ownerCommissionAmount,
        partnerTaskFee:
          rental.deliveryMethod?.toUpperCase() === 'PARTNER'
            ? rental.deliveryFee
            : 0,
        platformFee: rental.serviceFee,
        deliveryFee: rental.deliveryFee,
        lateFee: rental.lateFee,
        depositAmount: rental.depositAmount,
        totalAmount: payment?.amount ?? rental.totalAmount,
        currency: payment?.currency ?? rental.currency,
        deliveryMethod: rental.deliveryMethod,
        routingMode,
        pickupLocation: [rental.asset.meetingPoint, rental.asset.ward, rental.asset.district, rental.asset.city].filter(Boolean).join(', ') || null,
        settlement: rental.payout ? {
          status: rental.payout.status,
          scheduledAt: rental.payout.scheduledAt?.toISOString() ?? null,
          paidAt: rental.payout.paidAt?.toISOString() ?? null,
        } : undefined,
      },
      payment: payment ? {
        provider: payment.provider,
        transactionId: payment.transactionId,
        confirmedAt: payment.paidAt.toISOString(),
        status: 'SUCCESS',
      } : {
        provider: 'DEFERRED',
        status: demoPaymentEnabled ? 'SIMULATED_PAID' : 'UNPAID',
      },
      terms: {
        ...terms,
        cancellationPolicyName: rental.asset.cancellationPolicy
          ? 'Chính sách hủy theo bài đăng'
          : 'Chính sách hủy và hoàn tiền RentLoop',
        cancellationPolicyVersion: 'Cấu hình tại thời điểm tạo hợp đồng',
        damagePolicyName: 'Chính sách hư hỏng và mất mát RentLoop',
        damagePolicyVersion: 'Theo Điều 7 và Phụ lục 4',
        snapshotTimestamp: createdAt.toISOString(),
        snapshotId: contractNumber,
      },
      chainOfCustody: {
        checkpointIds: (rental.handovers ?? []).map((handover) => handover.id),
        requiredStages: ['T0', 'T1', 'T2', 'T3', 'T4'],
        evidenceCount: (rental.evidences ?? []).length,
        confirmedEvents: (rental.handovers ?? []).flatMap((handover) =>
          handover.status === HandoverStatus.CONFIRMED && handover.confirmedAt ? [{
            stage: handover.type === HandoverType.DELIVERY ? 'T1' : 'T4',
            id: handover.id,
            at: handover.confirmedAt.toISOString(),
            evidenceIds: handover.evidences.map((evidence) => evidence.id),
            fromTo: handover.type === HandoverType.DELIVERY
              ? `${rental.owner.fullName} → ${rental.renter.fullName}`
              : `${rental.renter.fullName} → ${handover.partnerId ? `Certified Partner (${handover.partnerId})` : rental.owner.fullName}`,
            location: [rental.asset.meetingPoint, rental.asset.ward, rental.asset.district, rental.asset.city].filter(Boolean).join(', ') || null,
          }] : [],
        ),
      },
      riskPolicy: {
        naturalWearExcluded: true,
        preExistingDefectsExcluded: true,
        evidenceRequired: true,
        noBetterment: true,
        fairMarketValueForTotalLoss: rental.asset.estimatedValue,
        humanReviewRequired: true,
      },
      electronicSignature: {
        method: 'IN_APP',
        requiresBothParties: true,
        records: ['timestamp', 'device_info', 'content_hash'],
      },
    };
  }

  private buildPaymentIntent(
    rental: Awaited<ReturnType<RentalsService['findAccessibleRental']>>,
    paymentProvider = this.getConfiguredPaymentProvider(),
  ) {
    const completedPaymentStatuses: PaymentStatus[] = [
      PaymentStatus.SUCCESS,
      PaymentStatus.PARTIALLY_REFUNDED,
      PaymentStatus.REFUNDED,
    ];
    const hasCompletedPayment = rental.payments.some((payment) =>
      completedPaymentStatuses.includes(payment.status),
    );
    const amountDue =
      rental.status === RentalStatus.AWAITING_PAYMENT && !hasCompletedPayment
        ? rental.totalAmount
        : 0;

    return {
      rentalId: rental.id,
      assetId: rental.assetId,
      status: rental.status,
      paymentProvider,
      currency: rental.currency,
      amountDue,
      totalAmount: rental.totalAmount,
      rentalFee: rental.rentalFee,
      serviceFee: rental.serviceFee,
      deliveryFee: rental.deliveryFee,
      lateFee: rental.lateFee,
      isPayable: amountDue > 0,
    };
  }

  private buildPaymentCode(rentalId: string) {
    const suffix = rentalId.replace(/[^a-z0-9]/gi, '').slice(-12).toUpperCase();
    return `BH${suffix}`;
  }

  private getConfiguredPaymentProvider() {
    if (
      this.configService?.get<boolean>('PAYMENT_DEMO_ENABLED') &&
      this.configService?.get<string>('NODE_ENV') !== 'production'
    ) {
      return PaymentProvider.SANDBOX;
    }
    return this.configService?.get<boolean>('SEPAY_ENABLED')
      ? PaymentProvider.SEPAY
      : PaymentProvider.SANDBOX;
  }

  private isUniqueConstraintViolation(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  private rentalInclude() {
    return {
      asset: {
        include: {
          images: {
            orderBy: [{ sortOrder: 'asc' as const }],
          },
          accessories: {
            orderBy: [{ createdAt: 'asc' as const }],
          },
          passports: {
            orderBy: [{ version: 'desc' as const }],
            take: 1,
          },
        },
      },
      owner: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          dateOfBirth: true,
        },
      },
      renter: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          dateOfBirth: true,
        },
      },
      contract: {
        include: {
          signatures: true,
        },
      },
      payments: {
        include: {
          refunds: true,
        },
        orderBy: [{ createdAt: 'asc' as const }],
      },
      payout: true,
      handovers: {
        include: {
          items: true,
          evidences: true,
        },
      },
      evidences: true,
      reviews: {
        where: {
          status: ReviewStatus.PUBLISHED,
        },
      },
    } satisfies Prisma.RentalRequestInclude;
  }

  private isStaff(currentUser: AuthenticatedUser) {
    const staffRoles: RoleName[] = [
      RoleName.MODERATOR,
      RoleName.CUSTOMER_SUPPORT,
      RoleName.DISPUTE_OFFICER,
      RoleName.ADMIN,
      RoleName.SUPER_ADMIN,
    ];

    return currentUser.roles.some((role) => staffRoles.includes(role));
  }
}

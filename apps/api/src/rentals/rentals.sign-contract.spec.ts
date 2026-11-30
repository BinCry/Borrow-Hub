import { ConflictException, ForbiddenException } from '@nestjs/common';
import { SignatureMethod } from '@prisma/client';
import { RentalsService } from './rentals.service';

describe('contract signing consistency', () => {
  const hash = 'a'.repeat(64);
  const dto = { signatureMethod: SignatureMethod.IN_APP, signatureReference: hash };
  const user = (id: string) => ({ id, fullName: id, roles: [], status: 'ACTIVE' }) as never;
  let state: any;
  let service: RentalsService;
  let tx: any;
  let notifications: any;
  let queue: Promise<unknown>;
  beforeEach(() => {
    state = { id: 'rental', ownerId: 'owner', renterId: 'renter', assetId: 'asset',
      asset: { title: 'Camera' }, status: 'AWAITING_SIGNATURE',
      contract: { id: 'contract', status: 'PENDING_SIGNATURE', contentHash: hash, signatures: [] } };
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      rentalRequest: { findUnique: jest.fn(async () => structuredClone(state)),
        update: jest.fn(async ({ data }) => { Object.assign(state, data); return structuredClone(state); }) },
      contractSignature: { create: jest.fn(async ({ data }) => { state.contract.signatures.push({ ...data, signedAt: new Date() }); }),
        findMany: jest.fn(async () => structuredClone(state.contract.signatures)) },
      rentalContract: { update: jest.fn(async ({ data }) => { Object.assign(state.contract, data); }) },
    };
    queue = Promise.resolve();
    const prisma = { ...tx, $transaction: (fn: any) => {
      // Model the per-rental database lock; callers queue and re-read committed state.
      const pending = queue.then(() => fn(tx)); queue = pending.catch(() => undefined); return pending;
    } };
    notifications = { createMany: jest.fn().mockResolvedValue(undefined) };
    service = new RentalsService(prisma as never, {} as never, { track: jest.fn() } as never,
      { appendSystemMessageForRental: jest.fn() } as never, notifications, {} as never, {} as never);
  });
  it('serializes both signatures and only confirms after the second', async () => {
    await Promise.all([service.signContract('rental', user('owner'), dto), service.signContract('rental', user('renter'), dto)]);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(state.contract.signatures).toHaveLength(2);
    expect(state.contract.status).toBe('ACTIVE');
    expect(state.status).toBe('CONFIRMED');
    expect(tx.rentalRequest.update.mock.calls.map(([arg]: [{ data: { status: string } }]) => arg.data.status)).toEqual(['AWAITING_SIGNATURE', 'CONFIRMED']);
  });
  it('does not replace or notify again for duplicate signatures', async () => {
    await service.signContract('rental', user('owner'), dto);
    const before = structuredClone(state.contract.signatures);
    await service.signContract('rental', user('owner'), dto);
    expect(state.contract.signatures).toEqual(before);
    expect(notifications.createMany).toHaveBeenCalledTimes(1);
    await service.signContract('rental', user('renter'), dto);
    await service.signContract('rental', user('owner'), dto);
    expect(tx.contractSignature.create).toHaveBeenCalledTimes(2);
  });
  it.each([undefined, '', 'b'.repeat(64)])('rejects missing/stale content hashes: %s', async (reference) => {
    await expect(service.signContract('rental', user('owner'), { ...dto, signatureReference: reference } as never)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.contractSignature.create).not.toHaveBeenCalled();
  });
  it('rejects cancellation discovered after locking', async () => {
    tx.rentalRequest.findUnique.mockResolvedValueOnce(structuredClone(state));
    state.contract.status = 'CANCELLED'; state.status = 'CANCELLED';
    await expect(service.signContract('rental', user('owner'), dto)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.contractSignature.create).not.toHaveBeenCalled();
  });
  it('rejects a third party', async () => {
    await expect(service.signContract('rental', user('other'), dto)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('returns success for a committed signature even when notification delivery fails', async () => {
    notifications.createMany.mockRejectedValue(new Error('offline'));
    const result = await service.signContract('rental', user('owner'), dto);
    expect(result.contract?.signatures).toHaveLength(1);
  });
});

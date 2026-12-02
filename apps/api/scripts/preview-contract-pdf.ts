// Synthetic fixtures only. Run from apps/api: pnpm exec tsx scripts/preview-contract-pdf.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { ContractPdfService, RENTAL_CONTRACT_VERSION } from '../src/rentals/contract-pdf.service';
import { contractV3LegalBasis } from '../src/rentals/contract-pdf-v3-terms';

async function main() {
  const output = resolve('../../tmp/pdfs');
  mkdirSync(output, { recursive: true });
  const time = new Date('2026-11-29T10:00:00Z');
  const snapshot = {
    version: RENTAL_CONTRACT_VERSION,
    bookingId: 'TEST-ONLY',
    createdAtTimestamp: time.toISOString(),
    owner: { id: 'owner', fullName: 'Nguyễn Văn An', email: 'owner@example.com', phone: '0900000001', verificationStatus: 'VERIFIED' },
    renter: { id: 'renter', fullName: 'Trần Thị Bình', email: 'renter@example.com', phone: '0900000002', verificationStatus: 'VERIFIED' },
    legalBasis: contractV3LegalBasis,
    platform: { name: 'RentLoop', role: 'Nền tảng kết nối, quản trị rủi ro và lưu trữ bằng chứng; không phải bên trực tiếp cho thuê tài sản.', certifiedPartner: false, supportEmail: 'support@rentloop.local' },
    asset: { id: 'CAM-001', title: 'Máy ảnh Canon EOS R50 (mẫu)', brand: 'Canon', model: 'EOS R50', serialNumber: 'DEMO-R50-001', condition: 'GOOD', estimatedFmv: 15000000, usageInstructions: 'Không để thiết bị tiếp xúc với nước.', accessories: [{ name: 'Pin', quantity: 2 }, { name: 'Sạc pin', quantity: 1 }] },
    rental: { startAt: time.toISOString(), endAt: '2026-12-01T10:00:00Z', totalDays: 2, rentalFee: 500000, ownerNetEarnings: 450000, platformFee: 25000, partnerTaskFee: 0, deliveryFee: 0, lateFee: 0, depositAmount: 0, totalAmount: 525000, currency: 'VND', deliveryMethod: 'PICKUP', routingMode: 'LOW_RISK_SELF_HANDOFF', pickupLocation: 'Quận 1, TP. Hồ Chí Minh' },
    payment: { provider: 'SANDBOX', transactionId: 'sandbox-preview', confirmedAt: time.toISOString(), status: 'SUCCESS' },
    terms: { fullRefundHours: 24, partialRefundPercent: 50, lateFeeRate: 0, cancellationPolicyName: 'Chính sách hủy và hoàn tiền RentLoop', cancellationPolicyVersion: 'v1', damagePolicyName: 'Chính sách hư hỏng và mất mát RentLoop', damagePolicyVersion: 'v1', snapshotTimestamp: time.toISOString(), snapshotId: 'TEST-ONLY' },
    chainOfCustody: { checkpointIds: [], requiredStages: ['T0', 'T1', 'T2', 'T3', 'T4'], evidenceCount: 0, confirmedEvents: [] },
    electronicSignature: { method: 'IN_APP', requiresBothParties: true, records: ['timestamp', 'device_info', 'content_hash'] },
  };
  const contentHash = () => createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  for (const count of [0, 1, 2]) {
    const pdf = await new ContractPdfService().render({
      contractNumber: 'HD-TEST', version: RENTAL_CONTRACT_VERSION, status: count === 2 ? 'ACTIVE' : 'PENDING_SIGNATURE',
      contentHash: contentHash(), snapshot, createdAt: time, activatedAt: count === 2 ? time : null,
      signatures: ['owner', 'renter'].slice(0, count).map((userId) => ({ userId, signatureMethod: 'IN_APP', signedAt: time, deviceInfo: 'RentLoop android' })),
    });
    writeFileSync(resolve(output, `contract-${count}-signatures.pdf`), pdf);
  }

  const sepaySnapshot = {
    ...snapshot,
    bookingId: 'BH-20261129-4K7M',
    asset: {
      ...snapshot.asset,
      id: 'PROJ-001',
      title: 'Máy chiếu Epson EB-X06',
      brand: 'Epson',
      model: 'EB-X06',
      serialNumber: 'EP-X06-184',
      accessories: [{ name: 'Dây nguồn', quantity: 1 }],
    },
    owner: { ...snapshot.owner, fullName: 'Lê Thanh Hà' },
    renter: { ...snapshot.renter, fullName: 'Phạm Quốc Huy' },
    payment: { provider: 'SEPAY' },
    rental: {
      ...snapshot.rental,
      rentalFee: 385_000,
      ownerNetEarnings: 346_500,
      platformFee: 19_250,
      deliveryFee: 30_000,
      totalAmount: 434_250,
    },
    terms: { ...snapshot.terms, snapshotId: 'BH-20261129-4K7M' },
  };
  const sepayPdf = await new ContractPdfService().render({
    contractNumber: 'BH-20261129-4K7M', version: RENTAL_CONTRACT_VERSION, status: 'PENDING_SIGNATURE',
    snapshot: sepaySnapshot, createdAt: time, signatures: [],
    contentHash: createHash('sha256').update(JSON.stringify(sepaySnapshot)).digest('hex'),
  });
  writeFileSync(resolve(output, 'contract-sepay-format.pdf'), sepayPdf);

  snapshot.owner.fullName = 'Nguyễn Thị Hoàng Minh Anh '.repeat(4);
  snapshot.owner.email = `${'long-address-'.repeat(8)}@example.com`;
  snapshot.rental.depositAmount = 2000000;
  writeFileSync(resolve(output, 'contract-long-fields.pdf'), await new ContractPdfService().render({
    contractNumber: 'HD-LONG', version: RENTAL_CONTRACT_VERSION, status: 'ACTIVE', contentHash: contentHash(), snapshot, createdAt: time, activatedAt: time,
    signatures: ['owner', 'renter'].map((userId) => ({ userId, signatureMethod: 'IN_APP', signedAt: time, deviceInfo: 'Thiết bị thử nghiệm '.repeat(12) })),
  }));
  console.log(`PDF previews: ${output}`);
}
void main();

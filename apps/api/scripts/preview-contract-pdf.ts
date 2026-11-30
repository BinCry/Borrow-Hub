// Synthetic fixtures only. Run from apps/api: pnpm exec tsx scripts/preview-contract-pdf.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { ContractPdfService, RENTAL_CONTRACT_VERSION } from '../src/rentals/contract-pdf.service';

async function main() {
  const output = resolve('../../tmp/pdfs');
  mkdirSync(output, { recursive: true });
  const time = new Date('2026-11-29T10:00:00Z');
  const snapshot = {
    version: RENTAL_CONTRACT_VERSION,
    bookingId: 'TEST-ONLY', owner: { id: 'owner', fullName: 'Nguyễn Văn An', email: 'owner@example.com', phone: '0900000001' },
    renter: { id: 'renter', fullName: 'Trần Thị Bình', email: 'renter@example.com', phone: '0900000002' },
    legalBasis: ['Bộ luật Dân sự số 91/2015/QH13', 'Luật Giao dịch điện tử số 20/2023/QH15'],
    asset: { id: 'CAM-001', title: 'Máy ảnh Canon EOS R50 (mẫu)', serialNumber: 'DEMO-R50-001', condition: 'GOOD', estimatedFmv: 15000000, accessories: [{ name: 'Pin', quantity: 2 }, { name: 'Sạc pin', quantity: 1 }] },
    rental: { startAt: time.toISOString(), endAt: '2026-12-01T10:00:00Z', totalDays: 2, rentalFee: 500000, platformFee: 25000, deliveryFee: 0, depositAmount: 0, totalAmount: 525000, currency: 'VND', deliveryMethod: 'PICKUP' },
    payment: { provider: 'SANDBOX' },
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
    asset: { ...snapshot.asset, title: 'Máy chiếu Epson EB-X06', serialNumber: 'EP-X06-184' },
    owner: { ...snapshot.owner, fullName: 'Lê Thanh Hà' },
    renter: { ...snapshot.renter, fullName: 'Phạm Quốc Huy' },
    payment: { provider: 'SEPAY' },
    rental: { ...snapshot.rental, rentalFee: 385_000, platformFee: 19_250, deliveryFee: 30_000, totalAmount: 434_250 },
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

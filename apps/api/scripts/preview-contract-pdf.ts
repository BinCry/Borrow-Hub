// Synthetic fixtures only. Run from apps/api: pnpm exec tsx scripts/preview-contract-pdf.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ContractPdfService } from '../src/rentals/contract-pdf.service';

async function main() {
  const output = resolve('../../tmp/pdfs');
  mkdirSync(output, { recursive: true });
  const time = new Date('2026-11-29T10:00:00Z');
  const snapshot = {
    bookingId: 'TEST-ONLY', owner: { id: 'owner', fullName: 'Nguyễn Văn An', email: 'owner@example.com', phone: '0900000001' },
    renter: { id: 'renter', fullName: 'Trần Thị Bình', email: 'renter@example.com', phone: '0900000002' },
    asset: { id: 'camera', title: 'Máy ảnh thử nghiệm', estimatedFmv: 15000000, accessories: [{ name: 'Pin', quantity: 2 }] },
    rental: { startAt: time.toISOString(), endAt: '2026-12-01T10:00:00Z', totalDays: 2, rentalFee: 500000, depositAmount: 2000000, totalAmount: 2500000 },
    electronicSignature: { method: 'IN_APP', requiresBothParties: true, records: ['timestamp', 'device_info', 'content_hash'] },
  };
  for (const count of [0, 1, 2]) {
    const pdf = await new ContractPdfService().render({
      contractNumber: 'HD-TEST', version: 1, status: count === 2 ? 'ACTIVE' : 'PENDING_SIGNATURE',
      contentHash: 'a'.repeat(64), snapshot, createdAt: time, activatedAt: count === 2 ? time : null,
      signatures: ['owner', 'renter'].slice(0, count).map((userId) => ({ userId, signatureMethod: 'IN_APP', signedAt: time, deviceInfo: 'RentLoop android' })),
    });
    writeFileSync(resolve(output, `contract-${count}-signatures.pdf`), pdf);
  }
  snapshot.owner.fullName = 'Nguyễn Thị Hoàng Minh Anh '.repeat(4);
  snapshot.owner.email = `${'long-address-'.repeat(8)}@example.com`;
  writeFileSync(resolve(output, 'contract-long-fields.pdf'), await new ContractPdfService().render({
    contractNumber: 'HD-LONG', version: 1, status: 'ACTIVE', contentHash: 'a'.repeat(64), snapshot, createdAt: time,
    signatures: ['owner', 'renter'].map((userId) => ({ userId, signatureMethod: 'IN_APP', signedAt: time, deviceInfo: 'Thiết bị thử nghiệm '.repeat(12) })),
  }));
  console.log(`PDF previews: ${output}`);
}
void main();

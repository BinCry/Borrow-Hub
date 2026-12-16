import { Injectable } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { drawContractV2 } from './contract-pdf-v2';
import { drawContractV3 } from './contract-pdf-v3';

export const RENTAL_CONTRACT_VERSION = 3;

export function isPaymentDeferred(snapshot: unknown): boolean {
  return (snapshot as { payment?: { provider?: string } } | null)?.payment?.provider === 'DEFERRED';
}

type ContractParty = {
  id: string;
  fullName: string;
  dateOfBirth?: string | null;
  email?: string;
  phone?: string;
  verificationStatus?: string | null;
  maskedIdentity?: string | null;
  contactAddress?: string | null;
};

export type ContractSnapshot = {
  contractCode?: string;
  version?: number;
  bookingId?: string;
  createdAtTimestamp?: string;
  legalBasis?: string[];
  owner: ContractParty;
  renter: ContractParty;
  platform?: {
    name?: string;
    role: string;
    certifiedPartner: boolean;
    legalEntityName?: string | null;
    businessRegistrationNumber?: string | null;
    legalEntityAddress?: string | null;
    supportEmail?: string | null;
    supportPhone?: string | null;
    partnerLegalName?: string | null;
    partnerTaskId?: string | null;
  };
  asset: {
    id: string;
    title: string;
    brand?: string | null;
    model?: string | null;
    serialNumber?: string | null;
    condition?: string;
    estimatedFmv?: number;
    usageInstructions?: string | null;
    accessories?: { name: string; quantity: number; description?: string | null }[];
    assetPassport?: {
      id: string;
      version: number;
      conditionSnapshot: unknown;
      createdAt?: string;
    } | null;
  };
  rental: {
    startAt: string;
    endAt: string;
    totalDays?: number;
    rentalFee: number;
    ownerNetEarnings?: number;
    partnerTaskFee?: number;
    platformFee?: number;
    deliveryFee?: number;
    lateFee?: number;
    depositAmount?: number;
    totalAmount: number;
    currency?: string;
    deliveryMethod?: string | null;
    routingMode?: string;
    pickupLocation?: string | null;
    settlement?: {
      status?: string | null;
      scheduledAt?: string | null;
      paidAt?: string | null;
    };
  };
  payment?: {
    provider: string;
    transactionId?: string;
    confirmedAt?: string;
    status?: string;
  };
  terms?: {
    fullRefundHours: number;
    partialRefundPercent: number;
    lateFeeRate: number;
    listingCancellationPolicy?: string | null;
    cancellationPolicyName?: string | null;
    cancellationPolicyVersion?: string | null;
    damagePolicyName?: string | null;
    damagePolicyVersion?: string | null;
    snapshotTimestamp?: string | null;
    snapshotId?: string | null;
  };
  chainOfCustody?: {
    checkpointIds: string[];
    requiredStages: string[];
    evidenceCount: number;
    confirmedEvents?: {
      stage: string;
      id: string;
      at: string;
      evidenceIds: string[];
      fromTo?: string | null;
      location?: string | null;
    }[];
  };
  riskPolicy?: {
    naturalWearExcluded: boolean;
    preExistingDefectsExcluded: boolean;
    evidenceRequired: boolean;
    noBetterment: boolean;
    fairMarketValueForTotalLoss?: number;
    humanReviewRequired: boolean;
  };
  electronicSignature?: {
    method: string;
    requiresBothParties: boolean;
    records: string[];
  };
};

export type ContractPdfInput = {
  contractNumber: string;
  version: number;
  status: string;
  contentHash: string;
  createdAt: Date;
  activatedAt?: Date | null;
  snapshot: unknown;
  signatures: {
    id?: string;
    userId: string;
    signatureMethod: string;
    signedAt: Date;
    deviceInfo?: string | null;
  }[];
};

@Injectable()
export class ContractPdfService {
  async render(contract: ContractPdfInput): Promise<Buffer> {
    // Load PDFKit lazily so the normal API/test paths do not need to transform
    // its ESM-only fontkit dependency.
    const PDFDocument = require('pdfkit') as any;
    const snapshot = contract.snapshot as ContractSnapshot;
    // Keep Vietnamese precomposed glyphs intact. Noto's ccmp substitutions
    // produce empty Unicode mappings in PDFKit, breaking copy/search in PDFs.
    class ContractDocument extends PDFDocument {
      constructor(options: Record<string, unknown>) { super(options); }
      text(text: string, xOrOptions?: number | Record<string, unknown>, y?: number, options = {}) {
        const features = { ccmp: false, liga: false };
        const normalized = String(text).normalize('NFC');
        return typeof xOrOptions === 'number'
          ? super.text(normalized, xOrOptions, y, { ...options, features })
          : super.text(normalized, { ...xOrOptions, features });
      }
    }
    const document = new ContractDocument({
      size: 'A4',
      margins: { top: 48, bottom: 54, left: 52, right: 52 },
      bufferPages: true,
      info: {
        Title: `Hợp đồng thuê tài sản điện tử ${contract.contractNumber}`,
        Author: 'RentLoop',
        Subject: 'Digital Rental Agreement',
      },
    });

    const regularFont = this.resolveFont('noto-sans-400-subset.ttf');
    const boldFont = this.resolveFont('noto-sans-700-subset.ttf');
    document.registerFont('RentLoop-Regular', regularFont);
    document.registerFont('RentLoop-Bold', boldFont);

    const chunks: Buffer[] = [];
    const pdf = new Promise<Buffer>((resolve, reject) => {
      document.on('data', (chunk: Buffer) => chunks.push(chunk));
      document.on('end', () => resolve(Buffer.concat(chunks)));
      document.on('error', reject);
    });

    if (contract.version === 3) {
      drawContractV3(document, contract, snapshot);
      document.end();
      return pdf;
    }

    // The version on each issued contract controls its original terms.
    if (contract.version === 2) {
      drawContractV2(document, contract, snapshot);
      document.end();
      return pdf;
    }

    const money = (value: number | undefined) =>
      `${new Intl.NumberFormat('vi-VN').format(value ?? 0)} VNĐ`;
    const date = (value: string | Date | null | undefined) => {
      if (!value) return 'Chưa cập nhật';
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime())
        ? 'Chưa cập nhật'
        : new Intl.DateTimeFormat('vi-VN', {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: 'Asia/Ho_Chi_Minh',
          }).format(parsed);
    };
    const value = (input: unknown) =>
      input === null || input === undefined || input === ''
        ? 'Chưa cập nhật'
        : String(input);
    const routing =
      snapshot.rental.routingMode === 'HIGH_RISK_CERTIFIED_PARTNER'
        ? 'Luồng High-risk qua Certified Partner'
        : 'Luồng Low-risk Self-handoff theo checklist trên ứng dụng';

    const title = (text: string) => {
      document.font('RentLoop-Bold').fontSize(13).fillColor('#183b63').text(text, {
        paragraphGap: 4,
      });
      document.moveDown(0.35);
    };
    const section = (heading: string) => {
      if (document.y > 700) document.addPage();
      title(heading);
    };
    const paragraph = (text: string) => {
      document.font('RentLoop-Regular').fontSize(9.2).fillColor('#202a35').text(text, {
        align: 'justify',
        lineGap: 3,
        paragraphGap: 5,
      });
    };
    const bullet = (text: string) => {
      document.font('RentLoop-Regular').fontSize(9.2).fillColor('#202a35').text(`• ${text}`, {
        indent: 12,
        lineGap: 2.5,
        paragraphGap: 3,
      });
    };
    const field = (label: string, text: string) => {
      document.font('RentLoop-Bold').fontSize(9).fillColor('#26384a').text(`${label}: `, {
        continued: true,
      });
      document.font('RentLoop-Regular').text(text, { lineGap: 2.5, paragraphGap: 3 });
    };
    const signatureBlock = (
      x: number,
      y: number,
      label: string,
      signer: ContractSnapshot['owner'] | ContractSnapshot['renter'],
    ) => {
      const width = 235;
      const signed = contract.signatures.find((item) => item.userId === signer.id);
      document.font('RentLoop-Bold').fontSize(10).fillColor('#183b63').text(label, x, y, { width });
      y += 18;
      const row = (name: string, text: string) => {
        document.font('RentLoop-Regular').fontSize(8.5).fillColor('#26384a')
          .text(`${name}: ${text}`, x, y, { width, lineGap: 2 });
        y = document.y + 5;
      };
      row('Họ và tên', value(signer.fullName));
      row('Email/SĐT', `${value(signer.email)} / ${value(signer.phone)}`);
      y += 10;
      document.font('RentLoop-Regular').fontSize(8.2).fillColor('#526274').text('(Ký rõ họ tên bằng phương thức điện tử)', x, y, { width });
      y = document.y + 12;
      if (signed) {
        document.font('RentLoop-Bold').fontSize(14).fillColor('#1e65b7')
          .text(value(signer.fullName), x, y, { width });
        y = document.y + 8;
        row('Trạng thái', 'Đã xác nhận ký');
        row('Phương thức', signed.signatureMethod === 'IN_APP' ? 'Xác nhận trong ứng dụng' : value(signed.signatureMethod));
        row('Thời điểm ký', date(signed.signedAt));
        row('Thiết bị', value(signed.deviceInfo).slice(0, 200));
      } else {
        row('Trạng thái', 'Chưa ký');
      }
      return y;
    };

    document.font('RentLoop-Bold').fontSize(10).fillColor('#233b59').text('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', {
      align: 'center',
    });
    document.font('RentLoop-Regular').fontSize(9.5).text('Độc lập - Tự do - Hạnh phúc', { align: 'center' });
    document.moveDown(0.2);
    document.font('RentLoop-Regular').fontSize(9).text('---o0o---', { align: 'center' });
    document.moveDown(0.75);
    document.font('RentLoop-Bold').fontSize(16).fillColor('#1e65b7').text('HỢP ĐỒNG THUÊ TÀI SẢN ĐIỆN TỬ', { align: 'center' });
    document.font('RentLoop-Regular').fontSize(10).text('(DIGITAL RENTAL AGREEMENT)', { align: 'center' });
    document.moveDown(0.45);
    document.font('RentLoop-Bold').fontSize(9.5).text(`Mã hợp đồng: ${contract.contractNumber} | Phiên bản: ${contract.version} | Mã đơn đặt thuê: ${value(snapshot.bookingId)}`, { align: 'center' });
    document.moveDown(0.8);

    section('CĂN CỨ PHÁP LÝ');
    for (const item of snapshot.legalBasis ?? []) bullet(item);
    paragraph(`Hôm nay, vào lúc ${date(snapshot.createdAtTimestamp ?? contract.createdAt)}, thông qua nền tảng giao dịch RentLoop, các bên thống nhất ký kết hợp đồng thuê tài sản điện tử với các điều khoản dưới đây.`);

    section('BÊN A (BÊN CHO THUÊ - OWNER)');
    field('Họ và tên', value(snapshot.owner.fullName));
    field('Email/SĐT', `${value(snapshot.owner.email)} / ${value(snapshot.owner.phone)}`);
    field('Mã định danh người dùng', value(snapshot.owner.id));
    paragraph('Bên A xác nhận là cá nhân trưởng thành từ đủ 18 tuổi trở lên và có đầy đủ năng lực hành vi dân sự theo thông tin xác thực trên nền tảng.');

    section('BÊN B (BÊN THUÊ - RENTER)');
    field('Họ và tên', value(snapshot.renter.fullName));
    field('Email/SĐT', `${value(snapshot.renter.email)} / ${value(snapshot.renter.phone)}`);
    field('Mã định danh người dùng', value(snapshot.renter.id));
    paragraph('Bên B xác nhận là cá nhân trưởng thành từ đủ 18 tuổi trở lên và có đầy đủ năng lực hành vi dân sự theo thông tin xác thực trên nền tảng.');

    document.addPage();
    section('VAI TRÒ CỦA NỀN TẢNG RENTLOOP & ĐỐI TÁC KIỂM ĐỊNH');
    paragraph(snapshot.platform?.role ?? 'RentLoop cung cấp hạ tầng kết nối công nghệ, quản trị rủi ro và lưu trữ bằng chứng; không phải chủ sở hữu hay bên trực tiếp cho thuê tài sản.');
    field('Đối tác kiểm định', snapshot.platform?.certifiedPartner ? 'Có áp dụng luồng High-risk' : 'Không áp dụng');

    section('ĐIỀU 1: ĐỐI TƯỢNG THUÊ VÀ HỒ SƠ TÀI SẢN (ASSET PASSPORT)');
    field('Tên thiết bị/Mã tài sản', `${value(snapshot.asset.title)} / ${value(snapshot.asset.id)}`);
    field('Số serial', value(snapshot.asset.serialNumber));
    field('Giá trị thị trường tham chiếu', money(snapshot.asset.estimatedFmv));
    field('Asset Passport', snapshot.asset.assetPassport ? `${snapshot.asset.assetPassport.id} - phiên bản ${snapshot.asset.assetPassport.version}` : 'Chưa có phiên bản');
    field('Phụ kiện', snapshot.asset.accessories?.length ? snapshot.asset.accessories.map((item) => `${item.name} x${item.quantity}`).join(', ') : 'Không ghi nhận');
    paragraph('Tình trạng ban đầu được tham chiếu trực tiếp tới hồ sơ Asset Passport, bao gồm hình ảnh ngoại quan và các lỗi có sẵn được ghi nhận tại thời điểm bàn giao.');

    section('ĐIỀU 2: THỜI HẠN THUÊ VÀ NGUYÊN TẮC TÍNH GIỜ');
    field('Thời gian thuê', `Từ ${date(snapshot.rental.startAt)} đến ${date(snapshot.rental.endAt)} (${value(snapshot.rental.totalDays)} ngày)`);
    paragraph('Thời gian tính phí thuê của Bên B chính thức bắt đầu từ Mốc T1 - thời điểm Bên B xác nhận đã nhận thiết bị trên ứng dụng. Khoảng thời gian kiểm định trước đó tại Mốc T0 không tính vào thời gian thuê của Bên B.');

    section('ĐIỀU 3: GIÁ THUÊ, PHÍ VẬN HÀNH VÀ KHOẢN ĐẶT CỌC');
    field('Tiền thuê tài sản', money(snapshot.rental.rentalFee));
    field('Thu nhập ròng của Owner', money(snapshot.rental.ownerNetEarnings));
    field('Phí tác vụ Partner', money(snapshot.rental.partnerTaskFee));
    field('Phí dịch vụ nền tảng', money(snapshot.rental.platformFee));
    field('Tổng giá trị thanh toán', money(snapshot.rental.totalAmount));
    field('Khoản tiền đặt cọc', money(snapshot.rental.depositAmount));
    paragraph('Khoản đặt cọc được quản lý tách biệt qua trung gian thanh toán hợp pháp và được hoàn trả sau khi hoàn tất Mốc T4 mà không phát sinh tranh chấp, theo điều kiện giao dịch đã công bố.');

    document.addPage();
    section('ĐIỀU 4: QUY TRÌNH BÀN GIAO, HOÀN TRẢ VÀ CHUỖI KIỂM SOÁT');
    field('Chế độ định tuyến', routing);
    field('Mã các mốc đã ghi nhận', snapshot.chainOfCustody?.checkpointIds.length ? snapshot.chainOfCustody.checkpointIds.join(', ') : 'Chưa phát sinh');
    field('Các mốc bắt buộc', (snapshot.chainOfCustody?.requiredStages ?? ['T0', 'T1', 'T2', 'T3', 'T4']).join(' -> '));
    field('Bằng chứng đính kèm', `${snapshot.chainOfCustody?.evidenceCount ?? 0} mục`);
    paragraph('Hồ sơ Asset Passport, danh sách bằng chứng hình ảnh và lịch sử trao đổi trên ứng dụng là dữ liệu cấu trúc được lưu giữ tại Evidence Vault và là phần đính kèm không thể tách rời của hợp đồng.');

    section('ĐIỀU 5: QUYỀN, NGHĨA VỤ CÁC BÊN VÀ CHÍNH SÁCH XỬ LÝ THIỆT HẠI');
    bullet('Bên B bảo quản tài sản cẩn thận, sử dụng đúng mục đích và hoàn trả đúng thời hạn; Bên A bàn giao đúng mô tả và tình trạng đã cam kết.');
    bullet('Hao mòn tự nhiên và lỗi có sẵn trong Asset Passport không làm phát sinh trách nhiệm của Bên B.');
    bullet('Yêu cầu bồi thường hư hại mới phải dựa trên dữ liệu đối chiếu hình ảnh trước và sau thuê trong Evidence Vault.');
    bullet('Nguyên tắc No-betterment: mức bồi thường chỉ tính chi phí sửa chữa hợp lý để khôi phục trạng thái ban đầu.');
    bullet(`Mất mát hoặc hư hỏng toàn bộ tham chiếu theo Fair Market Value: ${money(snapshot.riskPolicy?.fairMarketValueForTotalLoss ?? snapshot.asset.estimatedFmv)}.`);
    bullet('Công cụ AI chỉ hỗ trợ phát hiện bất thường; quyết định xử lý tranh chấp cần có Human Review và quyền phản hồi của các bên.');

    document.addPage();
    section('ĐIỀU 6: BẢO VỆ DỮ LIỆU CÁ NHÂN VÀ PHÂN QUYỀN HIỂN THỊ');
    paragraph('Việc xử lý dữ liệu cá nhân của các bên được giới hạn trong phạm vi thực hiện hợp đồng, lưu trữ bằng chứng và giải quyết tranh chấp. Dữ liệu nhạy cảm được áp dụng cơ chế Role-based Disclosure và được ẩn một phần trên giao diện thông thường.');
    field('Thông tin được lưu vết', 'Asset Passport, bằng chứng hình ảnh, lịch sử trao đổi, trạng thái thanh toán và chữ ký điện tử');
    field('Mã phiên bản hợp đồng', `v${snapshot.version ?? contract.version}`);

    section('ĐIỀU 7: HIỆU LỰC VÀ GIÁ TRỊ PHÁP LÝ CỦA CHỮ KÝ ĐIỆN TỬ');
    paragraph('Hợp đồng có hiệu lực ràng buộc kể từ thời điểm cả Bên A và Bên B hoàn tất ký kết điện tử trên ứng dụng RentLoop. Phương thức ký ghi nhận thời điểm ký, phương thức xác thực và thông tin thiết bị theo dữ liệu hệ thống.');
    field('Phương thức xác nhận', 'Xác nhận ký bằng tài khoản trong ứng dụng');
    field('Trạng thái hợp đồng', ({ ACTIVE: 'Đã có hiệu lực', PENDING_SIGNATURE: 'Chờ đủ chữ ký', CANCELLED: 'Đã hủy', SUPERSEDED: 'Đã được thay thế', DRAFT: 'Bản nháp' } as Record<string, string>)[contract.status] ?? contract.status);
    field('Thời điểm kích hoạt', date(contract.activatedAt));

    // Keep the signature table and verification hash together instead of
    // allowing the last rows to spill into the footer or a new page.
    document.addPage();
    document.moveDown(0.5);
    document.lineWidth(0.6).strokeColor('#bdc8d4').moveTo(52, document.y).lineTo(543, document.y).stroke();
    document.moveDown(0.6);
    const signatureY = document.y;
    document.font('RentLoop-Bold').fontSize(10).fillColor('#183b63').text('ĐẠI DIỆN BÊN A (OWNER)', 52, signatureY, { width: 235 });
    document.font('RentLoop-Bold').text('ĐẠI DIỆN BÊN B (RENTER)', 305, signatureY, { width: 235 });
    const leftEnd = signatureBlock(52, signatureY + 18, 'Bên A', snapshot.owner);
    const rightEnd = signatureBlock(305, signatureY + 18, 'Bên B', snapshot.renter);
    document.x = 52;
    document.y = Math.max(leftEnd, rightEnd) + 12;

    document.font('RentLoop-Bold').fontSize(9).fillColor('#183b63').text('MÃ XÁC THỰC HỢP ĐỒNG');
    document.font('RentLoop-Regular').fontSize(8.5).fillColor('#526274').text('Mã SHA-256 dưới đây xác định nội dung đã chốt của hợp đồng, không phải mã băm của file PDF. Thời gian hiển thị theo múi giờ Việt Nam (UTC+7).');
    document.font('RentLoop-Bold').fontSize(8.5).fillColor('#202a35').text(`Contract Hash: ${contract.contentHash}`);
    document.font('RentLoop-Regular').fontSize(7.8).fillColor('#526274').text('Bản PDF được tạo từ nội dung đã chốt và các xác nhận ký được lưu trên RentLoop.');

    const bufferedPages = document.bufferedPageRange();
    for (let pageIndex = 0; pageIndex < bufferedPages.count; pageIndex += 1) {
      document.switchToPage(bufferedPages.start + pageIndex);
      const currentX = document.x;
      const currentY = document.y;
      document
        .font('RentLoop-Regular')
        .fontSize(7.5)
        .fillColor('#6c7a89')
        .text(`RentLoop - Hợp đồng thuê tài sản điện tử | ${pageIndex + 1}/${bufferedPages.count}`, 52, 805, {
          lineBreak: false,
        });
      document.x = currentX;
      document.y = currentY;
    }

    document.end();
    return pdf;
  }

  private resolveFont(fileName: string) {
    const candidates = [
      join(__dirname, '../../assets', fileName),
      join(process.cwd(), 'apps/api/assets', fileName),
      join(process.cwd(), 'assets', fileName),
    ];
    const font = candidates.find((candidate) => existsSync(candidate));
    if (!font) {
      throw new Error(`Contract PDF font not found: ${fileName}`);
    }
    return font;
  }
}

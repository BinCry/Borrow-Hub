import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

type ContractSnapshot = {
  contractCode?: string;
  version?: number;
  bookingId?: string;
  createdAtTimestamp?: string;
  legalBasis?: string[];
  owner: {
    id: string;
    fullName: string;
    dateOfBirth?: string | null;
    email?: string;
    phone?: string;
  };
  renter: {
    id: string;
    fullName: string;
    dateOfBirth?: string | null;
    email?: string;
    phone?: string;
  };
  platform?: {
    role: string;
    certifiedPartner: boolean;
  };
  asset: {
    id: string;
    title: string;
    serialNumber?: string | null;
    estimatedFmv?: number;
    accessories?: { name: string; quantity: number; description?: string | null }[];
    assetPassport?: {
      id: string;
      version: number;
      conditionSnapshot: unknown;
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
    depositAmount?: number;
    totalAmount: number;
    currency?: string;
    deliveryMethod?: string | null;
    routingMode?: string;
  };
  chainOfCustody?: {
    checkpointIds: string[];
    requiredStages: string[];
    evidenceCount: number;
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

type ContractPdfInput = {
  contractNumber: string;
  version: number;
  status: string;
  contentHash: string;
  createdAt: Date;
  activatedAt?: Date | null;
  snapshot: unknown;
  signatures: {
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
    const document = new PDFDocument({
      size: 'A4',
      margins: { top: 48, bottom: 54, left: 52, right: 52 },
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
        document.font('RentLoop-Bold').fontSize(8.5).fillColor('#26384a').text(`${name}: `, x, y, { continued: true, width });
        document.font('RentLoop-Regular').text(text, { width, lineGap: 2 });
        y += 15;
      };
      row('Họ và tên', value(signer.fullName));
      row('Email/SĐT', `${value(signer.email)} / ${value(signer.phone)}`);
      y += 30;
      document.font('RentLoop-Regular').fontSize(8.2).fillColor('#526274').text('(Ký rõ họ tên bằng phương thức điện tử)', x, y, { width });
      y += 28;
      if (signed) {
        row('Phương thức', value(signed.signatureMethod));
        row('Thời điểm ký', date(signed.signedAt));
        row('Thiết bị', value(signed.deviceInfo));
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
    field('Phương thức dự kiến', value(snapshot.electronicSignature?.method ?? 'IN_APP_SIGNATURE_WITH_OTP'));
    field('Trạng thái hợp đồng', value(contract.status));
    field('Thời điểm kích hoạt', date(contract.activatedAt));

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
    document.font('RentLoop-Regular').fontSize(8.5).fillColor('#526274').text('Quét mã xác thực trong ứng dụng hoặc đối chiếu Contract Hash khi cần kiểm tra bản PDF này.');
    document.font('RentLoop-Bold').fontSize(8.5).fillColor('#202a35').text(`Contract Hash: ${contract.contentHash}`);
    document.font('RentLoop-Regular').fontSize(8.5).fillColor('#526274').text(`PDF SHA-256: ${createHash('sha256').update(contract.contentHash).digest('hex')}`);
    document.font('RentLoop-Regular').fontSize(7.8).fillColor('#526274').text('Tài liệu được khởi tạo tự động và lưu trữ nguyên vẹn tại RentLoop Evidence Vault.');

    document.on('pageAdded', () => {
      document.font('RentLoop-Regular').fontSize(7.5).fillColor('#6c7a89').text('RentLoop - Hợp đồng thuê tài sản điện tử', 52, 805, { align: 'left' });
    });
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

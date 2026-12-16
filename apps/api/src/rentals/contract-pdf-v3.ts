import type { ContractPdfInput, ContractSnapshot } from './contract-pdf.service';
import {
  contractV3Articles,
  contractV3ConditionConfirmation,
  contractV3DamageRules,
  contractV3HandoverRules,
  contractV3LegalBasis,
  contractV3PartyConfirmation,
  contractV3SignatureIntroduction,
} from './contract-pdf-v3-terms';

const regular = 'RentLoop-Regular';
const bold = 'RentLoop-Bold';
const navy = '#17365d';
const ink = '#202731';
const muted = '#5b6573';
const border = '#c8d6e5';
const missing = 'Chưa ghi nhận';
const value = (input?: string | null) => input?.trim() || missing;
const labels: Record<string, string> = {
  DRAFT: 'Chưa có hiệu lực', PENDING_SIGNATURE: 'Chờ đủ chữ ký',
  ACTIVE: 'Đã có hiệu lực', CANCELLED: 'Đã hủy', SUPERSEDED: 'Đã được thay thế',
  NOT_STARTED: 'Chưa xác minh', PENDING: 'Đang xác minh', VERIFIED: 'Đã xác minh',
  REQUIRES_REVIEW: 'Chờ rà soát', REJECTED: 'Xác minh bị từ chối',
  NEW: 'Mới', LIKE_NEW: 'Như mới', GOOD: 'Tốt', FAIR: 'Khá', WORN: 'Đã qua sử dụng nhiều',
  PICKUP: 'Bên thuê đến nhận', DELIVERY: 'Giao tài sản',
  BOTH: 'Theo phương án xác nhận trong đơn thuê', PARTNER: 'Giao nhận qua đối tác',
};

const providers: Record<string, [method: string, provider: string]> = {
  SEPAY: ['Chuyển khoản qua VietQR', 'SePay'],
  BANK_TRANSFER: ['Chuyển khoản ngân hàng', missing],
  QR: ['Thanh toán bằng mã QR', missing],
  E_WALLET: ['Ví điện tử', missing],
  SANDBOX: ['Thanh toán thử nghiệm', 'Không áp dụng'],
};

const asRecord = (input: unknown): Record<string, unknown> =>
  input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};

const textValue = (input: unknown, fallback = missing) => {
  if (input == null) return fallback;
  if (Array.isArray(input)) return input.length ? input.map((item) => String(item)).join(', ') : fallback;
  if (typeof input === 'object') return JSON.stringify(input);
  const text = String(input).trim();
  return text || fallback;
};

export function drawContractV3(doc: any, contract: ContractPdfInput, snapshot: ContractSnapshot) {
  const { owner, renter, asset, rental, payment, terms } = snapshot;
  const left: number = doc.page.margins.left;
  const width: number = doc.page.width - left - doc.page.margins.right;
  const bottom: number = doc.page.height - doc.page.margins.bottom;
  const booking = value(snapshot.bookingId);
  const versionId = `${contract.contractNumber}-V${contract.version}`;
  const timestamp = snapshot.createdAtTimestamp ?? contract.createdAt;
  const dateFormat = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
  const timeFormat = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh',
  });
  const date = (input?: string | Date | null, dateOnly = false) => {
    const parsed = input ? new Date(input) : null;
    return parsed && Number.isFinite(parsed.getTime()) ? (dateOnly ? dateFormat : timeFormat).format(parsed) : missing;
  };
  const currency = rental.currency ?? 'VND';
  const number = new Intl.NumberFormat('vi-VN');
  const money = (amount?: number) => amount == null ? missing : `${number.format(amount)} ${currency === 'VND' ? 'đ' : currency}`;
  const rentPeriod = `${date(rental.startAt)} đến ${date(rental.endAt)}`;
  const duration = rental.totalDays == null ? missing : `${rental.totalDays} ngày`;
  const partner = rental.routingMode === 'HIGH_RISK_CERTIFIED_PARTNER';
  const delivery = labels[rental.deliveryMethod?.toUpperCase() ?? ''] ?? missing;
  const route = partner ? 'Giao nhận qua đối tác (Partner)' : 'Hai bên trực tiếp giao nhận (Self-handoff)';
  const paymentDeferred = payment?.provider === 'DEFERRED';
  const simulatedPayment = payment?.status === 'SIMULATED_PAID';
  const [paymentMethod, provider] = simulatedPayment
    ? ['Thanh toán demo', 'Không áp dụng']
    : paymentDeferred
      ? ['Ký trước, thanh toán sau', 'Chưa ghi nhận']
      : (providers[payment?.provider ?? ''] ?? [missing, missing]);
  const paymentStatus = simulatedPayment
    ? 'Đã thu tiền'
    : paymentDeferred
      ? 'Chưa thu tiền'
      : (payment?.confirmedAt ? `Đã ghi nhận lúc ${date(payment.confirmedAt)}` : (payment?.status ?? missing));
  const paymentId = value(payment?.transactionId);
  const platform = snapshot.platform;
  const supportContact = [platform?.supportEmail, platform?.supportPhone].filter(Boolean).join(' / ') || 'Mục Hỗ trợ trên RentLoop';
  const partnerName = partner ? value(platform?.partnerLegalName) : 'Không áp dụng';
  const partnerTaskId = partner ? value(platform?.partnerTaskId) : 'Không áp dụng';
  const passportData = asRecord(asset.assetPassport?.conditionSnapshot);
  const passportValue = (keys: string[], fallback = missing) => {
    for (const key of keys) {
      const candidate = passportData[key];
      if (candidate != null && textValue(candidate, '') !== '') return textValue(candidate);
    }
    return fallback;
  };
  const fields = {
    scheduled_start_datetime: date(rental.startAt),
    scheduled_end_datetime: date(rental.endAt),
    rental_duration: duration,
    payment_method: paymentMethod,
    payment_provider_legal_name: provider,
    payment_transaction_id: paymentId,
  };
  const reserve = (height: number) => {
    if (doc.y + height > bottom) doc.addPage();
  };
  const body = (text: string) => {
    doc.font(regular).fontSize(10.5).fillColor(ink);
    const height = doc.heightOfString(text, { width, lineGap: 2.6 });
    const pageContentHeight = bottom - doc.page.margins.top - 16;
    if (height <= pageContentHeight) reserve(height + 24);
    doc.text(text, left, doc.y, { width, lineGap: 2.6, paragraphGap: 6 });
  };
  const heading = (text: string, main = false) => {
    doc.font(bold).fontSize(main ? 12 : 10.5);
    reserve(doc.heightOfString(text, { width }) + 45);
    if (main) doc.outline.addItem(text);
    doc.fillColor(navy).text(text, left, doc.y + 8, { width, paragraphGap: 6 });
  };
  const table = (rows: string[][], widths: number[], header?: string[]) => {
    const measure = (text: string, index: number, strong: boolean) =>
      doc.font(strong || (!header && index === 0) ? bold : regular).fontSize(9.4)
        .heightOfString(text, { width: width * widths[index] - 16, lineGap: 1.5 });
    const height = (row: string[], strong: boolean) =>
      Math.max(...row.map((text, index) => measure(text, index, strong))) + 13;
    const draw = (row: string[], y: number, rowHeight: number, fill: string, strong: boolean) => {
      let x = left;
      row.forEach((text, index) => {
        const cell = width * widths[index];
        doc.lineWidth(0.45).rect(x, y, cell, rowHeight).fillAndStroke(fill, border);
        doc.font(strong || (!header && index === 0) ? bold : regular).fontSize(9.4)
          .fillColor(strong ? '#ffffff' : index === 0 ? navy : ink)
          .text(text, x + 8, y + 6, { width: cell - 16, lineGap: 1.5 });
        x += cell;
      });
      doc.x = left;
      doc.y = y + rowHeight;
    };
    const headerHeight = header ? height(header, true) : 0;
    const maxRowHeight: number = bottom - doc.page.margins.top - headerHeight;
    const fit = (text: string, index: number) => {
      if (measure(text, index, false) <= maxRowHeight - 13) return text.length;
      let start = 1;
      let end = text.length;
      while (start < end) {
        const middle = Math.ceil((start + end) / 2);
        if (measure(text.slice(0, middle), index, false) <= maxRowHeight - 13) start = middle;
        else end = middle - 1;
      }
      return start;
    };
    if (header) {
      reserve(headerHeight + (rows.length ? Math.min(height(rows[0], false), maxRowHeight) : 0));
      draw(header, doc.y, headerHeight, navy, true);
    }
    rows.forEach((row, index) => {
      let remaining = row;
      do {
        const ends = remaining.map(fit);
        const part = remaining.map((text, column) => text.slice(0, ends[column]));
        const rowHeight = height(part, false);
        if (doc.y + rowHeight > bottom) {
          doc.addPage();
          if (header) draw(header, doc.y, headerHeight, navy, true);
        }
        draw(part, doc.y, rowHeight, index % 2 ? '#ffffff' : '#f3f7fa', false);
        remaining = remaining.map((text, column) => text.slice(ends[column]).trimStart());
      } while (remaining.some(Boolean));
    });
    doc.y += 8;
  };
  const details = (rows: string[][]) => table(rows, [0.36, 0.64]);
  const annex = (number: number, title: string) => {
    if (doc.y > bottom - 160) doc.addPage();
    else doc.y += 12;
    heading(`PHỤ LỤC ${number}. ${title}`, true);
    doc.font(regular).fontSize(9).fillColor(muted)
      .text(`${versionId}-PL${number}  |  Đơn thuê ${booking}  |  Chốt lúc ${date(timestamp)}`, left, doc.y, { width, paragraphGap: 8 });
  };

  doc.font(bold).fontSize(11).fillColor(navy).text('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { align: 'center' });
  doc.font(regular).fontSize(10.5).fillColor(ink).text('Độc lập - Tự do - Hạnh phúc', { align: 'center' });
  doc.y += 12;
  doc.font(bold).fontSize(19).fillColor(navy).text('HỢP ĐỒNG THUÊ TÀI SẢN ĐIỆN TỬ', { align: 'center' });
  doc.font(regular).fontSize(9.4).fillColor(muted).text(
    `Mã hợp đồng: ${contract.contractNumber}  |  Phiên bản: ${contract.version}\nMã đơn thuê: ${booking}  |  Mã phiên bản: ${versionId}\nThời điểm khởi tạo: ${date(timestamp)} (giờ Việt Nam)`,
    { align: 'center', lineGap: 3, paragraphGap: 5 },
  );

  heading('CĂN CỨ GIAO KẾT');
  for (const item of snapshot.legalBasis ?? contractV3LegalBasis) body(`• ${item}`);
  heading('THÔNG TIN CÁC BÊN', true);
  for (const [label, party] of [['BÊN A - BÊN CHO THUÊ (OWNER)', owner], ['BÊN B - BÊN THUÊ (RENTER)', renter]] as const) {
    reserve(156);
    heading(label);
    details([
      ['Họ và tên', value(party.fullName)],
      ['Ngày sinh', date(party.dateOfBirth, true)],
      ['Số định danh rút gọn', value(party.maskedIdentity)],
      ['Địa chỉ liên hệ', value(party.contactAddress)],
      ['Điện thoại / Email', `${value(party.phone)} / ${value(party.email)}`],
      ['Mã tài khoản / Xác minh', `${party.id} / ${labels[party.verificationStatus ?? ''] ?? missing}`],
      ['Người đại diện / thẩm quyền', 'Không áp dụng - thông tin cá nhân trên tài khoản'],
    ]);
  }
  body(contractV3PartyConfirmation);
  heading('THÔNG TIN NỀN TẢNG VÀ ĐỐI TÁC THỰC HIỆN');
  details([
    ['Nền tảng giao dịch', platform?.name ?? 'RentLoop'],
    ['Đơn vị quản lý nền tảng', value(platform?.legalEntityName)],
    ['Mã số doanh nghiệp / địa chỉ', `${value(platform?.businessRegistrationNumber)} / ${value(platform?.legalEntityAddress)}`],
    ['Email / đầu mối hỗ trợ', supportContact],
    ['Phương thức bàn giao', route],
    ['Certified Partner', partnerName],
    ['Mã nhiệm vụ Partner', partnerTaskId],
  ]);
  for (const article of contractV3Articles) {
    heading(article.heading, true);
    article.clauses.forEach((clause) =>
      body(clause.replace(/\{\{(\w+)\}\}/g, (_, key: keyof typeof fields) => fields[key])),
    );
  }

  reserve(210);
  heading('XÁC NHẬN GIAO KẾT HỢP ĐỒNG ĐIỆN TỬ', true);
  body(contractV3SignatureIntroduction);
  const signature = (person: typeof owner) => {
    const record = contract.signatures.find((item) => item.userId === person.id);
    return [
      value(person.fullName),
      record ? 'Đã xác nhận ký trong RentLoop' : 'Chưa xác nhận ký',
      record ? date(record.signedAt) : 'Chờ xác nhận',
      record?.id ?? (record ? missing : 'Chưa phát sinh'),
    ];
  };
  const ownerSignature = signature(owner);
  const renterSignature = signature(renter);
  const rows = ['Họ và tên', 'Xác nhận điện tử', 'Thời điểm ký', 'Mã xác nhận']
    .map((label, index) => [label, ownerSignature[index], renterSignature[index]]);
  table(rows, [0.24, 0.38, 0.38], ['Nội dung', 'BÊN A - OWNER', 'BÊN B - RENTER']);
  body(`Trạng thái hợp đồng: ${labels[contract.status] ?? missing}.${contract.activatedAt ? ` Có hiệu lực lúc ${date(contract.activatedAt)} (giờ Việt Nam).` : ''}`);
  body(`Mã SHA-256 của nội dung hợp đồng đã chốt: ${contract.contentHash}`);

  annex(1, 'ASSET PASSPORT SNAPSHOT');
  body('Hồ sơ tài sản tại thời điểm xác nhận đơn thuê, dùng làm mốc đối chiếu khi giao nhận.');
  const passport = asset.assetPassport;
  details([
    ['Mã hợp đồng / Booking ID', `${contract.contractNumber} / ${booking}`],
    ['Asset ID / Asset Passport ID', `${asset.id} / ${passport ? passport.id : missing}`],
    ['Phiên bản Asset Passport', passport ? String(passport.version) : missing],
    ['Chủ tài sản / Mã tài khoản', `${owner.fullName} / ${owner.id}`],
    ['Tên thiết bị', value(asset.title)],
    ['Thương hiệu / Model', `${value(asset.brand)} / ${value(asset.model)}`],
    ['Serial / IMEI hoặc mã tương đương', value(asset.serialNumber)],
    ['Giá trị thị trường tham chiếu', money(asset.estimatedFmv)],
    ['Ngày giờ ghi nhận baseline', date(passport?.createdAt ?? timestamp)],
    ['Người ghi nhận / phương thức', `${passport ? 'Asset Passport' : 'Bài đăng'} / ${partner ? 'Certified Partner' : 'Self-handoff'}`],
  ]);
  heading('A. DANH MỤC PHỤ KIỆN');
  if (asset.accessories?.length) {
    const passportAccessories = Array.isArray(passportData.accessories) ? passportData.accessories : [];
    table(asset.accessories.map((item, index) => {
      const passportAccessory = asRecord(passportAccessories[index]);
      return [
        String(index + 1),
        item.name,
        String(item.quantity),
        textValue(passportAccessory.condition ?? item.description),
        textValue(passportAccessory.evidenceId ?? passportAccessory.evidence),
      ];
    }), [0.07, 0.24, 0.12, 0.31, 0.26], ['STT', 'Phụ kiện', 'Số lượng', 'Tình trạng khi giao', 'Mã ảnh/bằng chứng']);
  } else body('Đơn thuê chưa ghi nhận phụ kiện.');
  heading('B. TÌNH TRẠNG BAN ĐẦU VÀ BẰNG CHỨNG');
  details([
    ['Ngoại quan thân máy / thiết bị', passportValue(['bodyCondition', 'body_condition'], labels[asset.condition ?? ''] ?? missing)],
    ['Ống kính / màn hình / cổng kết nối', passportValue(['lensScreenPortsCondition', 'lens_screen_ports_condition'])],
    ['Chức năng bật/tắt và vận hành cơ bản', passportValue(['basicFunctionTest', 'basic_function_test'])],
    ['Pin / sạc / nguồn điện', passportValue(['batteryPowerCondition', 'battery_power_condition'])],
    ['Lỗi có sẵn / known defects', passportValue(['knownDefects', 'known_defects'], 'Không ghi nhận trong hồ sơ')],
    ['Giới hạn sử dụng / hướng dẫn an toàn', passportValue(['usageLimitations', 'usage_limitations'], value(asset.usageInstructions))],
    ['Mã ảnh / video / biên bản', passportValue(['evidenceIds', 'evidence_ids'])],
  ]);
  heading('C. XÁC NHẬN TÌNH TRẠNG BAN ĐẦU');
  body(contractV3ConditionConfirmation);

  annex(2, 'HANDOFF & CHAIN OF CUSTODY');
  details([
    ['Lịch giao / hoàn trả dự kiến', `${rentPeriod} (${duration}, giờ Việt Nam)`],
    ['Hình thức giao nhận', delivery],
    ['Điểm nhận tại bài đăng', value(rental.pickupLocation)],
    ['Người nhận hoàn trả', partner ? 'Certified Partner được chỉ định trong đơn thuê' : owner.fullName],
    ['Chế độ định tuyến', route],
  ]);
  heading('A. CÁC MỐC KIỂM SOÁT');
  const milestones = [
    ['T0', 'Ghi nhận tình trạng trước khi giao'],
    ['Verified Condition', 'Bên B xem và phản hồi hồ sơ tình trạng'],
    ['T1', 'Bên B xác nhận đã nhận tài sản'],
    ['T2', 'Bên B giao lại tài sản cho người nhận được chỉ định'],
    ['T3', 'Kiểm tra tình trạng sau thuê'],
    ['T4', 'Bên A xác nhận đã nhận lại tài sản'],
  ];
  table(milestones.map(([stage, detail]) => {
    const events = snapshot.chainOfCustody?.confirmedEvents?.filter((event) => event.stage === stage);
    const event = events?.[0];
    const isBaseline = stage === 'T0' && !event && Boolean(passport?.createdAt);
    return [
      stage,
      detail,
      event?.fromTo ?? (isBaseline ? 'Asset Passport / Bên A' : 'Chưa phát sinh khi lập hợp đồng'),
      event ? date(event.at) : (isBaseline ? date(passport?.createdAt) : 'Chưa phát sinh'),
      event?.location ?? (isBaseline ? value(rental.pickupLocation) : 'Chưa ghi nhận'),
      event?.evidenceIds?.join(', ') ?? (isBaseline ? passportValue(['evidenceIds', 'evidence_ids']) : 'Chưa ghi nhận'),
    ];
  }), [0.10, 0.26, 0.19, 0.14, 0.14, 0.17], ['Mốc', 'Ý nghĩa', 'Người thực hiện / tiếp nhận', 'Thời điểm', 'Địa điểm', 'Evidence ID / Event ID']);
  heading('B. QUY TẮC XÁC NHẬN VÀ CHUYỂN GIAO');
  contractV3HandoverRules.forEach(body);
  heading('C. CHECKLIST KHI GIAO VÀ TRẢ');
  const confirmedStages = new Set((snapshot.chainOfCustody?.confirmedEvents ?? []).map((event) => event.stage));
  const checklistStatus = (stages: string[]) => stages.some((stage) => confirmedStages.has(stage)) ? 'Đã ghi nhận' : 'Chưa ghi nhận';
  table([
    ['Số serial và mã tài sản', checklistStatus(['T0', 'T1']), checklistStatus(['T2', 'T3', 'T4']), 'Đối chiếu theo Asset Passport và mốc bàn giao'],
    ['Danh sách phụ kiện', checklistStatus(['T0', 'T1']), checklistStatus(['T2', 'T3', 'T4']), 'Đối chiếu theo danh mục Phụ lục 1'],
    ['Ảnh ngoại quan các mặt', checklistStatus(['T0', 'T1']), checklistStatus(['T2', 'T3', 'T4']), 'Bằng chứng được lưu trong đơn thuê nếu có'],
    ['Kiểm tra chức năng cơ bản', checklistStatus(['T0', 'T1']), checklistStatus(['T2', 'T3', 'T4']), 'Ghi nhận theo checklist tại thời điểm giao/nhận'],
    ['Sai khác / lỗi phát sinh', checklistStatus(['T0', 'T1']), checklistStatus(['T2', 'T3', 'T4']), 'Không tự suy đoán khi chưa có bằng chứng'],
    ['Xác nhận người giao / nhận', checklistStatus(['T0', 'T1']), checklistStatus(['T2', 'T3', 'T4']), 'Cập nhật theo event bàn giao đã xác nhận'],
  ], [0.27, 0.17, 0.17, 0.39], ['Mục kiểm tra', 'T0 / T1', 'T2 / T3 / T4', 'Ghi chú / bằng chứng']);

  annex(3, 'TRANSACTION & PAYMENT DETAILS');
  details([
    ['Mã Booking / Contract', `${booking} / ${contract.contractNumber}`],
    ['Tài sản / Lịch thuê', `${asset.title} / ${rentPeriod}`],
    ['Đơn vị tiền tệ', currency],
    ['Phương thức thanh toán', paymentMethod],
    ['Nhà cung cấp thanh toán', provider],
    ['Mã giao dịch', paymentId],
    ['Trạng thái thanh toán', paymentStatus],
  ]);
  heading('A. BẢNG KÊ KHOẢN THANH TOÁN');
  const partnerFee = rental.partnerTaskFee ?? 0;
  const priceRows = [
    ['Tiền thuê tài sản', money(rental.rentalFee), `${value(owner.fullName)} / Bên A`, 'Theo điều kiện quyết toán'],
    ['Phí dịch vụ nền tảng', money(rental.platformFee), value(platform?.legalEntityName ?? platform?.name), 'Tại thời điểm thanh toán'],
    ['Phí tác vụ Partner', partnerFee ? money(partnerFee) : `${money(0)} / Không áp dụng`, partnerFee ? partnerName : 'Không áp dụng', 'Theo cấu hình giao nhận'],
    ['Phí giao nhận / vận chuyển', money(rental.deliveryFee == null ? undefined : rental.deliveryFee - partnerFee), 'Theo cấu hình giao nhận', 'Theo đơn thuê'],
    ['Thuế / khoản khác', `${money(0)} / Không áp dụng`, 'Không áp dụng', 'Không ghi nhận'],
  ];
  if (rental.lateFee) priceRows.push(['Phí trả trễ đã ghi nhận', money(rental.lateFee), 'Theo chính sách áp dụng', 'Đã phát sinh trước khi chốt']);
  priceRows.push(['TỔNG BÊN B PHẢI THANH TOÁN', money(rental.totalAmount), '-', '-']);
  table(priceRows, [0.28, 0.17, 0.27, 0.28], ['Khoản mục', 'Số tiền (VND)', 'Bên nhận / đơn vị thu', 'Thời điểm / điều kiện']);
  details([
    ['Tiền thuê ròng của Bên A', money(rental.ownerNetEarnings)],
    ['Trạng thái đối soát', rental.settlement?.status ?? 'Chưa ghi nhận'],
    ['Thời điểm thanh toán cho Bên A', date(rental.settlement?.paidAt ?? rental.settlement?.scheduledAt)],
  ]);
  body(simulatedPayment
    ? 'Hợp đồng này sử dụng dữ liệu mẫu.'
    : paymentDeferred
      ? 'Hợp đồng được lập trước khi thanh toán. Các khoản tiền theo bảng kê vẫn giữ nguyên và chưa được RentLoop ghi nhận đã thu.'
      : 'RentLoop đối soát tiền thuê ròng cho Bên A sau khi hoàn trả và xử lý các vấn đề phát sinh (nếu có). Khoản đối soát này không cộng thêm vào tổng thanh toán của Bên B.');
  heading('B. KHOẢN ĐẶT CỌC');
  const deposit = rental.depositAmount ?? 0;
  const depositNotApplicable = deposit <= 0;
  details([
    ['Mức đặt cọc', deposit ? money(deposit) : `${money(0)} / Không áp dụng`],
    ['Đơn vị tiếp nhận / quản lý', depositNotApplicable ? 'Không áp dụng' : value(platform?.legalEntityName ?? provider)],
    ['Cơ chế quản lý', depositNotApplicable ? 'Không áp dụng' : 'Chưa ghi nhận trong dữ liệu giao dịch'],
    ['Điều kiện hoàn trả', depositNotApplicable ? 'Không áp dụng' : 'Theo Điều 4 và Phụ lục 4'],
    ['Thời hạn dự kiến hoàn', depositNotApplicable ? 'Không áp dụng' : 'Sau T4 khi không có tranh chấp'],
    ['Điều kiện khấu trừ', depositNotApplicable ? 'Không áp dụng' : 'Chỉ theo căn cứ hợp lệ và hồ sơ thiệt hại'],
    ['Cơ chế xử lý phần đang tranh chấp', depositNotApplicable ? 'Không áp dụng' : 'Theo thỏa thuận và pháp luật áp dụng'],
    ['Mã giao dịch đặt cọc', 'Không áp dụng - chưa có giao dịch đặt cọc riêng'],
  ]);
  if (deposit > 0) body('Số tiền đặt cọc được ghi nhận riêng với tổng thanh toán. Việc tiếp nhận, quản lý, khấu trừ và hoàn trả thực hiện theo Điều 4 và thông tin được các bên xác nhận cho đơn thuê này.');

  annex(4, 'CHÍNH SÁCH GIAO DỊCH ÁP DỤNG CHO ĐƠN THUÊ');
  body('Chính sách hủy, hoàn tiền, trả trễ và xử lý thiệt hại dưới đây được lưu cùng phiên bản hợp đồng này.');
  details([
    ['Tên chính sách hủy / hoàn tiền', value(terms?.cancellationPolicyName)],
    ['Phiên bản chính sách', value(terms?.cancellationPolicyVersion)],
    ['Tên chính sách hư hỏng / mất mát', value(terms?.damagePolicyName)],
    ['Phiên bản chính sách', value(terms?.damagePolicyVersion)],
    ['Thời điểm chốt chính sách', date(terms?.snapshotTimestamp)],
    ['Mã nội dung / bản chụp chính sách', value(terms?.snapshotId)],
  ]);
  heading('A. HỦY ĐƠN VÀ HOÀN TIỀN');
  const refundRule = terms
    ? `Hoàn 100% khoản đã thanh toán nếu hủy trước giờ bắt đầu dự kiến ít nhất ${terms.fullRefundHours} giờ. Nếu hủy sát giờ hơn, hoàn ${terms.partialRefundPercent}%.`
    : missing;
  table([
    ['Bên B hủy trước khi Bên A chấp nhận', 'Đơn chưa thanh toán không phát sinh khoản hoàn.'],
    ['Bên B hủy khi đã thanh toán và trước khi nhận tài sản', refundRule],
    ['Bên A hủy đơn', 'Hoàn toàn bộ khoản đã thanh toán.'],
    ['Tài sản sai khác đáng kể hoặc sự cố trong thời gian thuê', 'Hai bên ghi nhận và gửi yêu cầu xử lý theo Điều 7 và Điều 8.'],
    ['Sự cố trong thời gian thuê làm gián đoạn sử dụng', 'Xử lý theo hồ sơ sự cố, thời gian gián đoạn và chính sách áp dụng.'],
  ], [0.42, 0.58], ['Tình huống', 'Khoản hoàn / Điều kiện']);
  if (terms?.listingCancellationPolicy) body(`Thông tin bổ sung từ bài đăng, áp dụng trong phạm vi phù hợp với chính sách trên: ${terms.listingCancellationPolicy}`);
  heading('B. TRẢ TRỄ VÀ GIA HẠN');
  details([
    ['Hạn hoàn trả dự kiến', `${date(rental.endAt)} (giờ Việt Nam)`],
    ['Thời gian gia hạn miễn phí', 'Chưa ghi nhận'],
    ['Phí trả trễ', terms?.lateFeeRate ? `${money(terms.lateFeeRate)}/giờ trễ. Số giờ trễ tính từ hạn trả và được làm tròn lên.` : 'Không áp dụng'],
    ['Mức tối đa / cách tính', terms?.lateFeeRate ? 'Đơn giá theo giờ trễ; mức tối đa chưa được ghi nhận' : 'Không áp dụng'],
    ['Cách yêu cầu gia hạn', 'Hai bên thống nhất và xác nhận trên RentLoop trước khi hết hạn thuê'],
  ]);
  heading('C. QUY TẮC TÍNH THIỆT HẠI');
  contractV3DamageRules.forEach(body);
  heading('D. QUY TRÌNH KHIẾU NẠI');
  table([
    ['Thông báo sự cố', 'Ngay khi phát hiện, thông thường không quá 24 giờ', 'Bên phát hiện'],
    ['Phản hồi ban đầu', '02 ngày làm việc kể từ khi nhận đủ hồ sơ', 'Bên còn lại'],
    ['Human Review', '05 ngày làm việc kể từ khi hồ sơ đầy đủ; có thể gia hạn nếu phức tạp và phải thông báo', 'RentLoop'],
    ['Kết quả hỗ trợ nội bộ', 'Thông báo bằng kênh trong ứng dụng hoặc email', 'RentLoop'],
  ], [0.28, 0.49, 0.23], ['Bước', 'Thời hạn mục tiêu', 'Trách nhiệm']);

  const pages = doc.bufferedPageRange();
  for (let index = 0; index < pages.count; index++) {
    doc.switchToPage(pages.start + index);
    doc.lineWidth(0.45).strokeColor(border).moveTo(left, 797).lineTo(left + width, 797).stroke();
    doc.font(regular).fontSize(8).fillColor(muted)
      .text(`RentLoop  |  ${contract.contractNumber}  |  Trang ${index + 1}/${pages.count}`, left, 804, { lineBreak: false });
  }
}

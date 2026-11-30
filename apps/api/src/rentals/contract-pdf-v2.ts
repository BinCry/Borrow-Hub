import type { ContractPdfInput, ContractSnapshot } from './contract-pdf.service';

const regular = 'RentLoop-Regular';
const bold = 'RentLoop-Bold';
const ink = '#171717';
const muted = '#505050';
const line = '#bdbdbd';

const statuses: Record<string, string> = {
  DRAFT: 'Bản nháp', PENDING_SIGNATURE: 'Chờ đủ chữ ký', ACTIVE: 'Đã có hiệu lực',
  CANCELLED: 'Đã hủy', SUPERSEDED: 'Đã được thay thế',
};
const conditions: Record<string, string> = {
  NEW: 'Mới', LIKE_NEW: 'Như mới', GOOD: 'Tốt', FAIR: 'Khá', WORN: 'Đã qua sử dụng nhiều',
};
const deliveryMethods: Record<string, string> = {
  PICKUP: 'Bên thuê đến nhận', DELIVERY: 'Giao tài sản', BOTH: 'Theo phương án hai bên xác nhận',
  PARTNER: 'Giao nhận qua đối tác',
};
const paymentProviders: Record<string, string> = {
  SEPAY: 'Chuyển khoản qua VietQR (SePay)', SANDBOX: 'Thanh toán thử nghiệm',
  BANK_TRANSFER: 'Chuyển khoản ngân hàng', QR: 'Thanh toán bằng mã QR',
  E_WALLET: 'Ví điện tử',
};

export function drawContractV2(doc: any, contract: ContractPdfInput, snapshot: ContractSnapshot) {
  const { asset, rental } = snapshot;
  const left: number = doc.page.margins.left;
  const width: number = doc.page.width - left - doc.page.margins.right;
  const bottom: number = doc.page.height - doc.page.margins.bottom;
  const value = (input: string | null | undefined) => input?.trim() || 'Chưa ghi nhận';
  const number = new Intl.NumberFormat('vi-VN');
  const currency = rental.currency === 'VND' || !rental.currency ? 'đ' : rental.currency;
  const money = (amount: number | undefined) => amount == null ? 'Chưa ghi nhận' : `${number.format(amount)} ${currency}`;
  const time = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh',
  });
  const date = (input: string | Date | null | undefined) => {
    const parsed = input ? new Date(input) : null;
    return parsed && !Number.isNaN(parsed.getTime()) ? time.format(parsed) : 'Chưa ghi nhận';
  };
  const ensureSpace = (height: number) => { if (doc.y + height > bottom) doc.addPage(); };
  const bodyStyle = { width, lineGap: 3, paragraphGap: 5 };
  const paragraph = (content: string) => {
    doc.font(regular).fontSize(10.5).fillColor(ink).text(content, left, doc.y, bodyStyle);
  };
  const heading = (title: string) => {
    doc.font(bold).fontSize(12).fillColor(ink).text(title, left, doc.y, { width, lineGap: 2 });
    doc.y += 6;
  };
  const article = (title: string, first: string) => {
    ensureSpace(70);
    doc.y += 9;
    doc.outline.addItem(title);
    heading(title);
    paragraph(first);
  };
  const drawParty = (label: string, party: ContractSnapshot['owner']) => {
    ensureSpace(45);
    doc.font(bold).fontSize(10.5).fillColor(ink).text(`${label}: ${value(party.fullName)}`, left, doc.y, { width });
    doc.font(regular).fontSize(9.5).fillColor(muted).text(
      `Điện thoại: ${value(party.phone)}   |   Email: ${value(party.email)}`,
      left, doc.y + 3, { width, lineGap: 2 },
    );
    doc.y += 8;
  };

  doc.font(bold).fontSize(11).fillColor(ink)
    .text('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { align: 'center' });
  doc.font(regular).fontSize(10.5).text('Độc lập - Tự do - Hạnh phúc', { align: 'center' });
  const center = left + width / 2;
  doc.lineWidth(0.7).strokeColor(line).moveTo(center - 48, doc.y + 5).lineTo(center + 48, doc.y + 5).stroke();
  doc.y += 20;
  doc.font(bold).fontSize(18).fillColor(ink).text('HỢP ĐỒNG THUÊ TÀI SẢN', { align: 'center' });
  doc.font(regular).fontSize(10).fillColor(muted)
    .text(`Số ${contract.contractNumber}  |  Phiên bản ${contract.version}`, { align: 'center' });
  doc.y += 14;
  const basis = snapshot.legalBasis?.length ? snapshot.legalBasis : [
    'Bộ luật Dân sự số 91/2015/QH13', 'Luật Giao dịch điện tử số 20/2023/QH15',
  ];
  paragraph(`Căn cứ ${basis.join(' và ')}; căn cứ thông tin đơn thuê và thỏa thuận của hai bên.`);
  paragraph(`Lập trên RentLoop lúc ${date(snapshot.createdAtTimestamp ?? contract.createdAt)} (giờ Việt Nam). Mã đơn thuê: ${value(snapshot.bookingId)}.`);
  doc.y += 4;
  drawParty('BÊN A - BÊN CHO THUÊ', snapshot.owner);
  drawParty('BÊN B - BÊN THUÊ', snapshot.renter);
  paragraph('Hai bên thỏa thuận thuê tài sản theo Điều 1 đến Điều 9 của hợp đồng này.');

  article('Điều 1. Tài sản thuê và phụ kiện',
    `1.1. Bên A giao cho Bên B sử dụng tài sản ${value(asset.title)} (mã tài sản: ${asset.id}). Số sê-ri: ${value(asset.serialNumber)}.`);
  paragraph(`1.2. Tình trạng theo thông tin đăng thuê: ${conditions[asset.condition ?? ''] ?? 'Chưa ghi nhận'}. ${asset.assetPassport ? `Hồ sơ tài sản số ${asset.assetPassport.id}, phiên bản ${asset.assetPassport.version}.` : 'Tình trạng thực tế được ghi nhận khi giao nhận.'}`);
  const accessories = asset.accessories?.map((item) => `${item.name} (SL ${item.quantity})`).join(', ');
  paragraph(`1.3. Phụ kiện: ${accessories || 'Không có phụ kiện trong danh mục đặt thuê'}. Hai bên đối chiếu tài sản và phụ kiện khi bàn giao.`);

  article('Điều 2. Thời hạn và cách giao nhận',
    `2.1. Lịch thuê đã đặt: từ ${date(rental.startAt)} đến ${date(rental.endAt)} (giờ Việt Nam). Số ngày dùng để tính giá khi đặt: ${rental.totalDays ?? 'Chưa ghi nhận'}.`);
  paragraph(`2.2. Hình thức giao nhận: ${deliveryMethods[rental.deliveryMethod?.toUpperCase() ?? ''] ?? 'Theo thông tin giao nhận trên đơn thuê'}. Hai bên thống nhất thời gian và địa điểm thực tế qua đơn thuê hoặc cuộc trao đổi trên RentLoop.`);
  paragraph('2.3. Hai bên ghi nhận thời điểm giao và trả thực tế trong ứng dụng. Nếu cần thay đổi lịch, hai bên phải xác nhận trước khi thực hiện.');

  article('Điều 3. Tiền thuê, phí và thanh toán',
    `3.1. Bên B thanh toán theo số tiền trên đơn thuê. Phương thức ghi nhận: ${paymentProviders[snapshot.payment?.provider ?? ''] ?? 'Theo giao dịch trên đơn thuê'}.`);
  const rows: [string, number | undefined][] = [
    ['Tiền thuê tài sản', rental.rentalFee], ['Phí dịch vụ', rental.platformFee],
    ['Phí giao nhận', rental.deliveryFee],
  ];
  if (rental.lateFee) rows.push(['Phí trễ hạn đã ghi nhận', rental.lateFee]);
  rows.push(['Tổng tiền thanh toán theo đơn', rental.totalAmount]);
  const rowHeight = 22;
  ensureSpace((rows.length + 1) * rowHeight + 10);
  const priceRow = (label: string, amount: string, emphasized = false) => {
    const y: number = doc.y;
    if (emphasized) doc.rect(left, y, width, rowHeight).fill('#f1f1f1');
    doc.font(emphasized ? bold : regular).fontSize(10).fillColor(ink)
      .text(label, left + 9, y + 4, { width: width - 175 });
    doc.text(amount, left + width - 170, y + 4, { width: 161, align: 'right' });
    doc.lineWidth(0.45).strokeColor(line).moveTo(left, y + rowHeight).lineTo(left + width, y + rowHeight).stroke();
    doc.x = left;
    doc.y = y + rowHeight;
  };
  priceRow('Khoản thanh toán', 'Số tiền', true);
  rows.forEach(([label, amount], index) => priceRow(label, money(amount), index === rows.length - 1));
  doc.y += 8;
  paragraph((rental.depositAmount ?? 0) > 0
    ? `3.2. Khoản đặt cọc ghi nhận riêng: ${money(rental.depositAmount)}. Số tiền này không nằm trong tổng thanh toán nêu trên. Hai bên cần ghi nhận việc giao nhận cọc và điều kiện hoàn trả riêng nếu có phát sinh.`
    : '3.2. Đơn thuê này không ghi nhận khoản đặt cọc.');

  article('Điều 4. Quyền và nghĩa vụ của Bên A',
    '4.1. Bên A bảo đảm có quyền cho thuê, giao đúng tài sản và phụ kiện đã thỏa thuận, thông báo lỗi đã biết và hướng dẫn sử dụng an toàn khi cần.');
  paragraph('4.2. Bên A có quyền nhận tiền thuê theo thỏa thuận, nhận lại tài sản đúng hạn và đề nghị xử lý thiệt hại có căn cứ theo Điều 6.');

  article('Điều 5. Quyền và nghĩa vụ của Bên B',
    '5.1. Bên B có quyền kiểm tra khi nhận, ghi nhận sai khác và yêu cầu Bên A phối hợp xử lý nếu tài sản không đúng thỏa thuận.');
  paragraph('5.2. Bên B sử dụng đúng công dụng và hướng dẫn an toàn, bảo quản tài sản, thông báo sự cố kịp thời và không giao cho người khác thuê lại khi chưa có sự đồng ý của Bên A.');
  paragraph('5.3. Bên B hoàn trả đúng hạn cùng các phụ kiện đã nhận. Hai bên kiểm tra và xác nhận kết quả hoàn trả trong ứng dụng.');

  article('Điều 6. Kiểm tra, hư hỏng và mất tài sản',
    '6.1. Hai bên lưu ảnh hoặc biên bản thể hiện tình trạng, phụ kiện và sai khác tại thời điểm giao và trả. Có thể dùng các ghi nhận này để đối chiếu khi phát sinh tranh chấp.');
  paragraph('6.2. Hao mòn tự nhiên và lỗi có sẵn không được tính là hư hỏng mới. Khi có yêu cầu bồi thường, hai bên đối chiếu bằng chứng, trách nhiệm và chi phí hợp lý để khôi phục tình trạng ban đầu.');
  const referenceValue = snapshot.riskPolicy?.fairMarketValueForTotalLoss ?? asset.estimatedFmv;
  paragraph(`6.3. Khi mất hoặc hư hỏng toàn bộ, hai bên đối chiếu giá trị thị trường và tình trạng tài sản trước thuê. ${referenceValue != null ? `Giá trị tham chiếu tại thời điểm đặt: ${money(referenceValue)}. Mức này dùng để đối chiếu và chưa xác định số tiền phải bồi thường.` : 'Hai bên có thể cung cấp tài liệu về giá trị tài sản khi xử lý vụ việc.'}`);

  article('Điều 7. Hủy đơn và giải quyết tranh chấp',
    '7.1. Bên muốn hủy đơn thực hiện trong ứng dụng khi trạng thái đơn cho phép. Số tiền hoàn (nếu có) được xác định theo khoản thực trả, bên yêu cầu hủy và thời điểm hủy theo chính sách áp dụng cho đơn thuê.');
  paragraph('7.2. Nếu có bất đồng, hai bên trao đổi và cung cấp bằng chứng qua đơn thuê. RentLoop tiếp nhận yêu cầu hỗ trợ. Nếu không đạt được thỏa thuận, các bên có thể yêu cầu cơ quan có thẩm quyền giải quyết theo pháp luật áp dụng.');

  article('Điều 8. Vai trò của RentLoop và dữ liệu giao dịch',
    '8.1. RentLoop cung cấp công cụ kết nối, ghi nhận thanh toán, xác nhận ký và lưu hồ sơ giao dịch. Bên A và Bên B là hai bên của hợp đồng thuê tài sản.');
  paragraph('8.2. Thông tin liên hệ, lịch sử xác nhận và tài liệu giao nhận được sử dụng để thực hiện hợp đồng, hỗ trợ giao dịch và xử lý tranh chấp theo chính sách bảo mật và pháp luật áp dụng.');

  article('Điều 9. Hiệu lực và xác nhận ký',
    '9.1. Hai bên đọc nội dung hợp đồng PDF và xác nhận ký bằng tài khoản RentLoop. Hợp đồng có hiệu lực sau khi cả hai bên xác nhận. Ứng dụng mở bước bàn giao khi đơn thuê đã được xác nhận.');
  paragraph('9.2. Mỗi bên có thể xem và tải hợp đồng trong đơn thuê. Họ tên và thời điểm xác nhận được ghi ở phần chữ ký.');
  paragraph(`Trạng thái: ${statuses[contract.status] ?? 'Chưa xác định'}.${contract.activatedAt ? ` Thời điểm có hiệu lực: ${date(contract.activatedAt)} (giờ Việt Nam).` : ''}`);

  const signatures = [snapshot.owner, snapshot.renter].map((party, index) => {
    const signature = contract.signatures.find((entry) => entry.userId === party.id);
    return {
      label: index === 0 ? 'BÊN A - BÊN CHO THUÊ' : 'BÊN B - BÊN THUÊ',
      name: signature ? value(party.fullName) : 'Chưa xác nhận ký',
      detail: signature ? `Đã xác nhận ký trong ứng dụng\n${date(signature.signedAt)} (giờ Việt Nam)` : 'Chờ bên này xác nhận trong ứng dụng',
    };
  });
  const columnWidth = (width - 24) / 2;
  const signatureHeight = Math.max(...signatures.map(({ name }) =>
    doc.font(bold).fontSize(12).heightOfString(name, { width: columnWidth, lineGap: 2 }),
  ));
  ensureSpace(132 + signatureHeight);
  doc.y += 14;
  doc.outline.addItem('Xác nhận của các bên');
  heading('XÁC NHẬN CỦA CÁC BÊN');
  const signatureTop: number = doc.y + 8;
  let signatureBottom = signatureTop;
  signatures.forEach(({ label, name, detail }, index) => {
    const x = left + index * (columnWidth + 24);
    doc.lineWidth(0.6).strokeColor(line).moveTo(x, signatureTop).lineTo(x + columnWidth, signatureTop).stroke();
    doc.font(bold).fontSize(10).fillColor(ink).text(label, x, signatureTop + 9, { width: columnWidth });
    doc.font(bold).fontSize(12).text(name, x, doc.y + 6, { width: columnWidth, lineGap: 2 });
    doc.font(regular).fontSize(9).fillColor(muted).text(detail, x, doc.y + 4, { width: columnWidth, lineGap: 2 });
    signatureBottom = Math.max(signatureBottom, doc.y);
  });
  doc.font(regular).fontSize(8.5).fillColor(muted)
    .text('Mã SHA-256 của nội dung hợp đồng đã chốt:', left, signatureBottom + 13, { width });
  doc.text(contract.contentHash, left, doc.y + 2, { width });

  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i);
    doc.lineWidth(0.45).strokeColor(line).moveTo(left, 795).lineTo(left + width, 795).stroke();
    doc.font(regular).fontSize(8).fillColor(muted)
      .text(`RentLoop  |  ${contract.contractNumber}  |  Trang ${i + 1}/${pages.count}`, left, 802, { lineBreak: false });
  }
}

"""Validate synthetic PDFs after preview-contract-pdf.ts (requires pypdf)."""
from pathlib import Path
import unicodedata
from pypdf import PdfReader

root = Path(__file__).resolve().parents[3] / 'tmp' / 'pdfs'
texts = {}
for count in (0, 1, 2):
    reader = PdfReader(root / f'contract-{count}-signatures.pdf')
    assert len(reader.pages) >= 2
    for page in reader.pages:
        for font in page['/Resources']['/Font'].values():
            cmap = font.get_object().get('/ToUnicode')
            if cmap:
                assert b'<>' not in cmap.get_object().get_data(), 'Empty Unicode glyph mapping'
    texts[count] = unicodedata.normalize('NFC', '\n'.join(page.extract_text() for page in reader.pages))
    assert 'PDF SHA-256:' not in texts[count]
    assert 'IN_APP_SIGNATURE_WITH_OTP' not in texts[count]
    assert 'Nguyễn Văn An' in texts[count]
    assert 'Trần Thị Bình' in texts[count]
    assert texts[count].index('BÊN B - BÊN THUÊ') < texts[count].index('ĐIỀU 1. ĐỐI TƯỢNG')
    for article in range(1, 11):
        assert f'ĐIỀU {article}.' in texts[count]
    for annex in range(1, 5):
        assert f'PHỤ LỤC {annex}.' in texts[count]
    assert '525.000 đ' in texts[count]
    assert 'Họ và tên Nguyễn Văn An Trần Thị Bình' in texts[count]
    statuses = ['Đã xác nhận ký trong RentLoop'] * count + ['Chưa xác nhận ký'] * (2 - count)
    assert 'Xác nhận điện tử ' + ' '.join(statuses) in texts[count]
    assert f'Trang {len(reader.pages)}/{len(reader.pages)}' in texts[count]
long_text = ' '.join(''.join(page.extract_text() for page in PdfReader(root / 'contract-long-fields.pdf').pages).split())
assert '2.000.000 đ' in long_text
assert 'không cộng thêm vào tổng thanh toán' in long_text
sepay_text = ' '.join('\n'.join(page.extract_text() for page in PdfReader(root / 'contract-sepay-format.pdf').pages).split())
for field in ('Lê Thanh Hà', 'Phạm Quốc Huy', '385.000 đ', '19.250 đ', '30.000 đ',
              '434.250 đ', 'Chuyển khoản qua VietQR'):
    assert field in sepay_text, field
for marker in ('HD-TEST', 'TEST-ONLY', 'Thanh toán thử nghiệm', 'Nguyễn Văn An', 'Trần Thị Bình', '525.000 đ'):
    assert marker not in sepay_text, marker
print('PASS: PDF pages, Unicode mappings, signer names and signature states')

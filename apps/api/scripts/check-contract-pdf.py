"""Validate synthetic PDFs after preview-contract-pdf.ts (requires pypdf)."""
from pathlib import Path
import re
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
    first_page = reader.pages[0].extract_text()
    assert first_page.index('BÊN B - BÊN THUÊ') < first_page.index('Điều 1. Tài sản thuê và phụ kiện')
    assert re.findall(r'^Điều ([1-9])\.', texts[count], re.MULTILINE) == list('123456789')
    assert '525.000 đ' in texts[count]
    assert texts[count].count('Chưa xác nhận ký') == 2 - count
    assert f'Trang {len(reader.pages)}/{len(reader.pages)}' in texts[count]
assert texts[2].count('Nguyễn Văn An') > texts[0].count('Nguyễn Văn An')
assert texts[2].count('Trần Thị Bình') > texts[1].count('Trần Thị Bình')
long_text = ' '.join(''.join(page.extract_text() for page in PdfReader(root / 'contract-long-fields.pdf').pages).split())
assert '2.000.000 đ' in long_text
assert 'không nằm trong tổng thanh toán' in long_text
sepay_text = ' '.join('\n'.join(page.extract_text() for page in PdfReader(root / 'contract-sepay-format.pdf').pages).split())
for field in ('BÊN A - BÊN CHO THUÊ: Lê Thanh Hà', 'BÊN B - BÊN THUÊ: Phạm Quốc Huy',
              'Tiền thuê tài sản 385.000 đ', 'Phí dịch vụ 19.250 đ', 'Phí giao nhận 30.000 đ',
              'Tổng tiền thanh toán theo đơn 434.250 đ', 'Chuyển khoản qua VietQR (SePay)'):
    assert field in sepay_text, field
for marker in ('HD-TEST', 'TEST-ONLY', 'Thanh toán thử nghiệm', 'Nguyễn Văn An', 'Trần Thị Bình', '525.000 đ'):
    assert marker not in sepay_text, marker
print('PASS: PDF pages, Unicode mappings, signer names and signature states')

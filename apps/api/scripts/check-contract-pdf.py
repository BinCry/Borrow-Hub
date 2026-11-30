"""Validate synthetic PDFs after preview-contract-pdf.ts (requires pypdf)."""
from pathlib import Path
import unicodedata
from pypdf import PdfReader

root = Path(__file__).resolve().parents[3] / 'tmp' / 'pdfs'
texts = {}
for count in (0, 1, 2):
    reader = PdfReader(root / f'contract-{count}-signatures.pdf')
    assert len(reader.pages) == 5
    for page in reader.pages:
        for font in page['/Resources']['/Font'].values():
            cmap = font.get_object().get('/ToUnicode')
            if cmap:
                assert b'<>' not in cmap.get_object().get_data(), 'Empty Unicode glyph mapping'
    texts[count] = unicodedata.normalize('NFC', ''.join(page.extract_text() for page in reader.pages))
    assert 'PDF SHA-256:' not in texts[count]
    assert 'IN_APP_SIGNATURE_WITH_OTP' not in texts[count]
    assert 'Nguyễn Văn An' in texts[count]
    assert 'Trần Thị Bình' in texts[count]
assert texts[2].count('Nguyễn Văn An') > texts[0].count('Nguyễn Văn An')
assert texts[2].count('Trần Thị Bình') > texts[1].count('Trần Thị Bình')
print('PASS: PDF pages, Unicode mappings, signer names and signature states')

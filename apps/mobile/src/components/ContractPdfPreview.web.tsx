import { useEffect, useState } from 'react';
import type { ContractPdfPreviewProps } from './ContractPdfPreview';

export function ContractPdfPreview({ base64, onLoad, onError }: ContractPdfPreviewProps) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    queueMicrotask(() => setUrl(objectUrl));
    return () => URL.revokeObjectURL(objectUrl);
  }, [base64]);
  return url ? <iframe title="Bản hợp đồng PDF" src={url} onLoad={onLoad} onError={onError}
    style={{ flex: 1, width: '100%', height: '100%', border: 0 }} /> : null;
}

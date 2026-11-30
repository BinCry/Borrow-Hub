import Pdf from 'react-native-pdf';

export type ContractPdfPreviewProps = { base64: string; onLoad: () => void; onError: () => void };

export function ContractPdfPreview({ base64, onLoad, onError }: ContractPdfPreviewProps) {
  return <Pdf source={{ uri: `data:application/pdf;base64,${base64}`, cache: false }}
    style={{ flex: 1, width: '100%' }} trustAllCerts={false}
    onLoadComplete={onLoad} onError={onError} />;
}

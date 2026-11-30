import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Platform, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { ContractPdfPreview } from '../../../components/ContractPdfPreview';
import { useRental } from '../../../hooks/useRentals';
import { apiClient } from '../../../services/api/client';
import { RentalsService } from '../../../services/rentals/rentals.service';
import { colors } from '../../../theme/colors';
import { User } from '../../../types/domain';

const labels: Record<string, string> = {
  DRAFT: 'Bản nháp', PENDING_SIGNATURE: 'Chờ đủ chữ ký', ACTIVE: 'Đã có hiệu lực',
  CANCELLED: 'Đã hủy', SUPERSEDED: 'Đã được thay thế', COMPLETED: 'Đã hoàn tất',
};

export default function ContractScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const rental = useRental(id, true);
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await apiClient.get<User>('/auth/me')).data });
  const contract = rental.data?.contract;
  const revision = JSON.stringify([id, me.data?.id, contract?.id, contract?.contentHash, contract?.status,
    contract?.signatures.map((s) => `${s.id}:${s.signedAt}`).sort()]);
  const [loaded, setLoaded] = useState('');
  const [agreed, setAgreed] = useState('');
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const submitting = useRef(false);
  const pdf = useQuery({
    queryKey: ['contract-pdf', revision], enabled: Boolean(contract && me.data),
    staleTime: 0, gcTime: 0, retry: false,
    queryFn: async () => {
      const response = await apiClient.get<ArrayBuffer>(`/rentals/${id}/contract.pdf`, { responseType: 'arraybuffer' });
      const bytes = new Uint8Array(response.data);
      if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') throw new Error('Tài liệu trả về không phải PDF.');
      const hash = response.headers['x-contract-hash'];
      if (!hash || hash !== contract?.contentHash) throw new Error('Hợp đồng đã thay đổi. Vui lòng tải lại.');
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { base64: globalThis.btoa(binary), hash: String(hash) };
    },
  });
  const documentKey = `${revision}:${pdf.dataUpdatedAt}`;
  const hasSigned = Boolean(contract?.signatures.some((s) => s.userId === me.data?.id));
  const isParty = Boolean(me.data && rental.data && [rental.data.ownerId, rental.data.renterId].includes(me.data.id));
  const canSign = isParty && !hasSigned && rental.data?.status === 'AWAITING_SIGNATURE' && contract?.status === 'PENDING_SIGNATURE';
  const ready = canSign && loaded === documentKey && agreed === documentKey && !pdf.isFetching && !pdf.isError && !rental.isError && !me.isError;
  const sign = useMutation({
    mutationFn: async () => {
      if (!ready || !pdf.data) throw new Error('Vui lòng đọc PDF và đồng ý trước khi ký.');
      return RentalsService.signContract(id, pdf.data.hash, `RentLoop ${Platform.OS}`);
    },
    onSuccess: async (updated) => {
      setLoaded(''); setAgreed(''); setError('');
      client.setQueryData(['rentals', 'detail', id], updated);
      await client.invalidateQueries({ queryKey: ['rentals'] });
      await client.invalidateQueries({ queryKey: ['contract-pdf'] });
    },
    onError: () => {
      setError('Không thể xác nhận ký. Hãy tải lại để kiểm tra trạng thái trước khi thử lại.');
      void client.invalidateQueries({ queryKey: ['rentals'] });
    },
    onSettled: () => { submitting.current = false; },
  });
  const refresh = () => {
    setLoaded(''); setAgreed(''); setError('');
    void rental.refetch(); void me.refetch(); if (contract) void pdf.refetch();
  };
  const exportPdf = async () => {
    if (!pdf.data || pdf.isFetching || pdf.isError || exporting) return;
    setExporting(true);
    try {
      if (Platform.OS === 'web') {
        const bytes = Uint8Array.from(globalThis.atob(pdf.data.base64), (c) => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        const link = document.createElement('a'); link.href = url; link.download = `${contract?.contractNumber ?? 'hop-dong'}.pdf`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } else {
        if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) throw new Error('Sharing unavailable');
        const uri = `${FileSystem.cacheDirectory}contract-${Date.now()}.pdf`;
        try {
          await FileSystem.writeAsStringAsync(uri, pdf.data.base64, { encoding: FileSystem.EncodingType.Base64 });
          await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
        } finally { await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined); }
      }
    } catch { setError('Không thể tải/chia sẻ PDF. Vui lòng thử lại.'); }
    finally { setExporting(false); }
  };

  return <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
    <View className="border-b border-border bg-surface p-4">
      <TouchableOpacity accessibilityRole="button" onPress={() => router.back()}><Text className="font-bold text-primary">Quay lại</Text></TouchableOpacity>
      <Text className="mt-2 text-lg font-extrabold text-text-primary">Hợp đồng điện tử</Text>
      <Text className="text-text-secondary">{contract ? `${contract.contractNumber} · ${labels[contract.status] ?? contract.status}` : 'Hợp đồng chưa sẵn sàng'}</Text>
      <View className="mt-3 flex-row gap-5">
        <TouchableOpacity accessibilityRole="button" disabled={sign.isPending} onPress={refresh}><Text className="font-bold text-primary">Tải lại</Text></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" disabled={!pdf.data || pdf.isFetching || pdf.isError || exporting || sign.isPending} onPress={() => void exportPdf()}><Text className="font-bold text-primary">{exporting ? 'Đang xuất...' : 'Tải / Chia sẻ PDF'}</Text></TouchableOpacity>
      </View>
    </View>
    {pdf.isFetching || rental.isLoading || me.isLoading ? <ActivityIndicator accessibilityLabel="Đang tải PDF" color={colors.primary.DEFAULT} /> : null}
    {error || pdf.isError || rental.isError || me.isError ? <Text accessibilityRole="alert" className="p-4 text-danger">{error || 'Không thể tải hợp đồng. Vui lòng bấm Tải lại.'}</Text> : null}
    <View className="flex-1">
      {pdf.data && !pdf.isError ? <ContractPdfPreview key={documentKey} base64={pdf.data.base64}
        onLoad={() => setLoaded(documentKey)} onError={() => { setLoaded(''); setAgreed(''); setError('Không thể hiển thị PDF. Vui lòng tải lại.'); }} /> : null}
    </View>
    <View className="border-t border-border bg-surface p-4">
      {canSign ? <>
        <Text className="mb-2 text-text-secondary">Khi xác nhận, họ tên của bạn sẽ được ghi vào phần chữ ký trên PDF.</Text>
        <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: agreed === documentKey, disabled: loaded !== documentKey }}
          disabled={loaded !== documentKey || pdf.isFetching || sign.isPending} onPress={() => setAgreed(agreed === documentKey ? '' : documentKey)}>
          <Text className="mb-3 text-text-primary">{agreed === documentKey ? '☑' : '☐'} Tôi đã đọc PDF và đồng ý với nội dung hợp đồng.</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: !ready || sign.isPending }} disabled={!ready || sign.isPending}
          className={`rounded-xl p-4 ${ready && !sign.isPending ? 'bg-primary' : 'bg-gray-300'}`}
          onPress={() => { if (!submitting.current) { submitting.current = true; sign.mutate(); } }}>
          <Text className="text-center font-bold text-white">{sign.isPending ? 'Đang ký...' : 'Xác nhận ký'}</Text>
        </TouchableOpacity>
      </> : <>
        <Text className="mb-3 text-text-primary">{hasSigned ? (contract?.status === 'ACTIVE' ? 'Hai bên đã ký. Bạn có thể tiếp tục quy trình thuê.' : contract?.status === 'PENDING_SIGNATURE' ? 'Bạn đã ký. Đang chờ bên còn lại xác nhận.' : 'Chữ ký của bạn đã được ghi nhận; xem trạng thái hợp đồng ở trên.') : 'Hợp đồng hiện không yêu cầu chữ ký của bạn.'}</Text>
        <TouchableOpacity accessibilityRole="button" className="rounded-xl bg-primary p-4" onPress={() => router.replace(`/rental/${id}`)}><Text className="text-center font-bold text-white">Tiếp tục đến đơn thuê</Text></TouchableOpacity>
      </>}
    </View>
  </SafeAreaView>;
}

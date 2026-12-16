import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AlertCircle, ArrowRight, Check, CheckCircle2, ChevronLeft, Clock, Download, FileSignature, FileText, RefreshCcw } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { ActivityIndicator, Platform, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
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
  const { width } = useWindowDimensions();
  const client = useQueryClient();
  const rental = useRental(id, true);
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await apiClient.get<User>('/auth/me')).data });
  const contract = rental.data?.contract;
  const revision = JSON.stringify([id, me.data?.id, contract?.id, contract?.contentHash, contract?.status,
    contract?.signatures.map((s) => `${s.id}:${s.signedAt}`).sort()]);
  const [loaded, setLoaded] = useState('');
  const [agreed, setAgreed] = useState('');
  const [error, setError] = useState('');
  const [failedPreview, setFailedPreview] = useState('');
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
  const previewFailed = failedPreview === documentKey;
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
    setLoaded(''); setAgreed(''); setError(''); setFailedPreview('');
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

  const active = contract?.status === 'ACTIVE';
  const waiting = contract?.status === 'PENDING_SIGNATURE' && hasSigned;
  const busy = rental.isLoading || me.isLoading || (pdf.isFetching && !pdf.data);
  const dataError = pdf.isError || rental.isError || me.isError;
  const checked = agreed === documentKey;
  const consentDisabled = loaded !== documentKey || pdf.isFetching || dataError || previewFailed || sign.isPending;
  const signDisabled = !ready || sign.isPending;
  const exportDisabled = !pdf.data || pdf.isFetching || pdf.isError || exporting || sign.isPending;
  const signedCount = rental.data && contract
    ? [rental.data.ownerId, rental.data.renterId].filter((userId) => contract.signatures.some((s) => s.userId === userId)).length
    : 0;
  const statusText = contract?.status === 'PENDING_SIGNATURE' && signedCount > 0
    ? `${signedCount}/2 đã ký`
    : contract ? labels[contract.status] ?? contract.status : '';
  const payment = contract?.snapshot?.payment;
  const paymentLabel = payment?.status === 'SIMULATED_PAID' || (payment?.provider === 'SANDBOX' && payment.status === 'SUCCESS')
    ? 'Đã thu tiền'
    : payment?.status === 'UNPAID' ? 'Chưa thu tiền' : null;
  const previewMessage = previewFailed
    ? 'Không thể hiển thị PDF. Vui lòng tải lại.'
    : 'Không thể tải hợp đồng. Vui lòng bấm Tải lại.';

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <View className="border-b border-border bg-surface px-4 pb-3 pt-2">
        <View className="flex-row items-center gap-2">
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Quay lại" onPress={() => router.back()}
            className="h-11 w-11 items-center justify-center rounded-full bg-surface-secondary">
            <ChevronLeft size={22} color={colors.text.primary} />
          </TouchableOpacity>
          <Text accessibilityRole="header" numberOfLines={1}
            className={`flex-1 font-bold text-text-primary ${width < 360 ? 'text-[15px]' : 'text-lg'}`}>Hợp đồng điện tử</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Tải / Chia sẻ PDF" disabled={exportDisabled}
            onPress={() => void exportPdf()} className={`h-11 w-11 items-center justify-center rounded-full border border-border${exportDisabled ? ' opacity-50' : ''}`}>
            {exporting ? <ActivityIndicator size="small" color={colors.primary.dark} /> : <Download size={19} color={colors.primary.dark} />}
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Tải lại" disabled={sign.isPending}
            onPress={refresh} className="h-11 w-11 items-center justify-center rounded-full border border-border">
            <RefreshCcw size={17} color={colors.primary.dark} />
          </TouchableOpacity>
        </View>
        {contract ? (
          <View className="mt-2 flex-row flex-wrap items-center gap-x-3 gap-y-1">
            <Text className="text-xs font-medium text-text-secondary" selectable>{contract.contractNumber}</Text>
            <View className={`flex-row items-center gap-1 rounded-full px-2.5 py-1 ${active ? 'bg-primary-soft' : 'bg-surface-secondary'}`}>
              {active ? <CheckCircle2 size={13} color={colors.primary.dark} /> : <Clock size={13} color={colors.text.secondary} />}
              <Text className={`text-xs font-semibold ${active ? 'text-primary-dark' : 'text-text-secondary'}`}>{statusText}</Text>
            </View>
            {paymentLabel ? (
              <Text className="text-xs font-semibold text-text-secondary">{paymentLabel}</Text>
            ) : null}
          </View>
        ) : null}
      </View>

      {error && !previewFailed && !dataError ? (
        <View className="flex-row items-center gap-2 border-b border-danger/20 bg-danger/10 px-4 py-3">
          <AlertCircle size={18} color={colors.danger} />
          <Text accessibilityRole="alert" className="flex-1 text-sm leading-5 text-text-primary">{error}</Text>
        </View>
      ) : null}

      <View className="flex-1">
        {dataError || previewFailed ? (
          <View className="flex-1 items-center justify-center px-6">
            <View className="w-full max-w-sm items-center rounded-2xl border border-border bg-surface p-6">
              <AlertCircle size={28} color={colors.danger} />
              <Text accessibilityRole="alert" className="mt-3 text-center leading-6 text-text-primary">{previewMessage}</Text>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Thử lại" onPress={refresh}
                className="mt-4 min-h-11 items-center justify-center rounded-xl bg-primary-soft px-5">
                <Text className="font-semibold text-primary-dark">Thử lại</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : busy ? (
          <View className="flex-1 items-center justify-center gap-3">
            <ActivityIndicator accessibilityLabel="Đang tải PDF" color={colors.primary.DEFAULT} />
            <Text className="text-sm text-text-secondary">Đang tải hợp đồng…</Text>
          </View>
        ) : pdf.data ? (
          <ContractPdfPreview key={documentKey} base64={pdf.data.base64}
            onLoad={() => setLoaded(documentKey)}
            onError={() => { setLoaded(''); setAgreed(''); setFailedPreview(documentKey); }} />
        ) : (
          <View className="flex-1 items-center justify-center gap-3 px-6">
            <FileText size={32} color={colors.primary.DEFAULT} />
            <Text className="text-center font-semibold text-text-primary">Hợp đồng chưa sẵn sàng</Text>
          </View>
        )}
      </View>

      <View className="border-t border-border bg-surface px-4 pb-3 pt-3">
        <View className="mx-auto w-full max-w-xl gap-2.5">
          {canSign ? (
            <>
              <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked, disabled: consentDisabled }}
                disabled={consentDisabled} onPress={() => setAgreed(checked ? '' : documentKey)}
                className={`min-h-11 flex-row items-center gap-3 rounded-xl border px-3 py-2 ${checked ? 'border-primary bg-primary-soft' : 'border-border bg-background'}`}>
                <View className={`h-5 w-5 items-center justify-center rounded-md border ${checked ? 'border-primary-dark bg-primary-dark' : 'border-primary bg-surface'}`}>
                  {checked ? <Check size={14} color={colors.surface} /> : null}
                </View>
                <Text className={`flex-1 text-sm font-medium leading-5 ${consentDisabled ? 'text-text-secondary' : 'text-text-primary'}`}>
                  Tôi đã đọc và đồng ý với hợp đồng.
                </Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: signDisabled }} disabled={signDisabled}
                className={`min-h-12 flex-row items-center justify-center gap-2 rounded-xl px-4 ${signDisabled ? 'bg-surface-secondary' : 'bg-primary-dark'}`}
                onPress={() => { if (!submitting.current) { submitting.current = true; sign.mutate(); } }}>
                {sign.isPending ? <ActivityIndicator size="small" color={colors.primary.dark} /> : <FileSignature size={18} color={signDisabled ? colors.text.secondary : colors.surface} />}
                <Text className={`font-bold ${signDisabled ? 'text-text-secondary' : 'text-white'}`}>{sign.isPending ? 'Đang ký...' : 'Xác nhận ký'}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              {hasSigned ? (
                <View className={`flex-row items-center gap-2.5 rounded-xl px-3 py-2.5 ${active ? 'bg-primary-soft' : 'bg-surface-secondary'}`}>
                  {waiting ? <Clock size={20} color={colors.text.secondary} /> : <CheckCircle2 size={20} color={colors.primary.dark} />}
                  <View className="flex-1">
                    <Text className="font-bold text-text-primary">{active ? 'Đã ký đủ hai bên' : 'Bạn đã ký'}</Text>
                    <Text className="mt-0.5 text-xs leading-4 text-text-secondary">
                      {active ? 'Xem bước tiếp theo trong đơn thuê.'
                        : waiting ? 'Đang chờ bên còn lại xác nhận.' : 'Chữ ký của bạn đã được ghi nhận.'}
                    </Text>
                  </View>
                </View>
              ) : contract && !busy ? <Text className="text-sm text-text-secondary">Hợp đồng hiện không yêu cầu chữ ký của bạn.</Text> : null}
              <TouchableOpacity accessibilityRole="button" onPress={() => router.replace(`/rental/${id}`)}
                className={`min-h-12 flex-row items-center justify-center gap-2 rounded-xl border px-4 ${active ? 'border-primary-dark bg-primary-dark' : 'border-border bg-surface'}`}>
                <Text className={`font-bold ${active ? 'text-white' : 'text-primary-dark'}`}>{active ? 'Tiếp tục đến đơn thuê' : 'Về đơn thuê'}</Text>
                <ArrowRight size={17} color={active ? colors.surface : colors.primary.dark} />
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

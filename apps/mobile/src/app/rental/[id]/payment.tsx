import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, CreditCard, RefreshCw } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RentalsService } from '../../../services/rentals/rentals.service';
import { colors } from '../../../theme/colors';
import { getApiErrorMessage } from '../../../utils/apiError';

const currencyFormatter = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

function formatRemaining(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1_000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function PaymentScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const contractRoute = `/rental/${id}/contract` as const;
  const [now, setNow] = useState(Date.now);
  const [isChecking, setIsChecking] = useState(false);
  const [checkMessage, setCheckMessage] = useState<string>();
  const [failedQrUrl, setFailedQrUrl] = useState<string>();
  const intentQuery = useQuery({
    queryKey: ['rentals', 'payment-intent', id],
    queryFn: () => RentalsService.getPaymentIntent(id),
    enabled: Boolean(id),
    refetchInterval: (query) =>
      query.state.data?.paymentProvider === 'SEPAY' && query.state.data.isPayable ? 5_000 : false,
  });
  const intent = intentQuery.data;
  const isSepay = intent?.paymentProvider === 'SEPAY';
  const isReadyToSign = intent?.status === 'AWAITING_SIGNATURE';
  const remaining = intent?.expiresAt ? new Date(intent.expiresAt).getTime() - now : null;
  const expired = remaining !== null && remaining <= 0;

  const continueMutation = useMutation({
    mutationFn: () => RentalsService.continueToContract(id),
    onSuccess: (updated) => {
      queryClient.setQueryData(['rentals', 'detail', id], updated);
      void queryClient.invalidateQueries({ queryKey: ['rentals', 'list'] });
      router.replace(contractRoute);
    },
  });

  useEffect(() => {
    if (!intent?.isPayable) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [intent?.isPayable]);

  useEffect(() => {
    if (!isReadyToSign) return;
    void queryClient.invalidateQueries({ queryKey: ['rentals', 'detail', id] });
    void queryClient.invalidateQueries({ queryKey: ['rentals', 'list'] });
    router.replace(contractRoute);
  }, [contractRoute, id, isReadyToSign, queryClient, router]);

  const checkPayment = async () => {
    setIsChecking(true);
    setCheckMessage(undefined);
    try {
      const result = await intentQuery.refetch();
      if (result.isError) {
        setCheckMessage(getApiErrorMessage(result.error, 'Không thể kiểm tra thanh toán. Vui lòng thử lại.'));
      } else if (result.data?.isPayable) {
        setCheckMessage('Chưa nhận được giao dịch. Trạng thái sẽ tự cập nhật khi SePay xác nhận.');
      }
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <View className="min-h-16 flex-row items-center border-b border-border bg-surface px-4 py-3">
        <TouchableOpacity
          accessibilityLabel="Quay lại"
          className="min-h-11 min-w-11 items-center justify-center rounded-full"
          onPress={() => router.back()}
        >
          <ChevronLeft size={28} color={colors.text.primary} />
        </TouchableOpacity>
        <Text className="flex-1 text-center text-lg font-bold text-text-primary">
          Thanh toán
        </Text>
        <View className="w-11" />
      </View>

      {intentQuery.isLoading || isReadyToSign ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary.DEFAULT} />
        </View>
      ) : !intent || !intent.isPayable || expired ? (
        <View className="flex-1 items-center justify-center px-6">
          <CreditCard size={48} color={colors.text.muted} />
          <Text className="mt-4 text-center text-lg font-bold text-text-primary">
            {expired ? 'Phiên thanh toán đã hết hạn' : intent ? 'Đơn không còn chờ thanh toán' : 'Không thể tạo yêu cầu thanh toán'}
          </Text>
          {!intent && intentQuery.error ? (
            <Text className="mt-2 text-center text-text-secondary">
              {getApiErrorMessage(intentQuery.error, 'Vui lòng kiểm tra kết nối và thử lại.')}
            </Text>
          ) : null}
          <TouchableOpacity
            accessibilityRole="button"
            className="mt-5 min-h-12 items-center justify-center rounded-xl bg-primary px-6"
            onPress={intent ? () => router.back() : () => void intentQuery.refetch()}
          >
            <Text className="font-bold text-white">{intent ? 'Về chi tiết đơn thuê' : 'Thử lại'}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView className="flex-1" contentContainerStyle={{ padding: 20, paddingBottom: 36 }}>
          <View className="mx-auto w-full max-w-md">
            <Text className="text-center text-sm text-text-secondary">Số tiền cần thanh toán</Text>
            <Text className="mt-2 text-center text-3xl font-extrabold text-primary">
              {currencyFormatter.format(intent.amountDue)}
            </Text>
            {isSepay ? (
              <>
                {intent.qrUrl && intent.qrUrl !== failedQrUrl ? (
                  <View className="mt-5 overflow-hidden rounded-2xl border border-border bg-white p-2">
                    <Image
                      accessible
                      accessibilityLabel="Mã QR SePay"
                      source={{ uri: intent.qrUrl }}
                      style={{ width: '100%', aspectRatio: 1 }}
                      contentFit="contain"
                      onError={() => setFailedQrUrl(intent.qrUrl)}
                    />
                  </View>
                ) : null}
                {intent.bankAccount && intent.paymentCode ? (
                  <View className="mt-4 gap-1 rounded-xl border border-border bg-surface p-4">
                    <Text className="font-semibold text-text-primary">Thông tin chuyển khoản</Text>
                    <Text selectable className="text-text-secondary">{intent.bankAccount.bankName} · {intent.bankAccount.accountName}</Text>
                    <Text selectable className="text-text-primary">Số tài khoản {intent.bankAccount.accountNumber}</Text>
                    <Text selectable className="font-semibold text-text-primary">Nội dung {intent.paymentCode}</Text>
                  </View>
                ) : null}
              </>
            ) : null}
            {remaining !== null ? (
              <Text className="mt-4 text-center text-sm text-text-secondary">
                Thời gian còn lại {formatRemaining(remaining)}
              </Text>
            ) : null}
            {checkMessage ? <Text accessibilityRole="alert" className="mt-4 text-center text-text-secondary">{checkMessage}</Text> : null}
            {continueMutation.isError ? (
              <Text accessibilityRole="alert" className="mt-4 text-center text-danger">
                {getApiErrorMessage(continueMutation.error, 'Không thể chuyển sang ký hợp đồng. Vui lòng thử lại.')}
              </Text>
            ) : null}
            <TouchableOpacity
              accessibilityRole="button"
              className="mt-5 min-h-14 w-full flex-row items-center justify-center rounded-xl bg-primary px-4"
              disabled={isChecking || continueMutation.isPending}
              onPress={isSepay ? () => void checkPayment() : () => continueMutation.mutate()}
            >
              {isChecking || continueMutation.isPending ? <ActivityIndicator color="white" /> : <RefreshCw size={18} color="white" />}
              <Text className="ml-2 text-center font-bold text-white">Kiểm tra thanh toán</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

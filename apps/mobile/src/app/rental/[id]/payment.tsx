import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, FileSignature } from 'lucide-react-native';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRental } from '../../../hooks/useRentals';
import { RentalsService } from '../../../services/rentals/rentals.service';
import { colors } from '../../../theme/colors';
import { getApiErrorMessage } from '../../../utils/apiError';

export default function PaymentScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const rentalQuery = useRental(id);
  const rental = rentalQuery.data;
  const contractRoute = `/rental/${id}/contract` as const;
  const hasContract = rental?.status === 'AWAITING_SIGNATURE' && Boolean(rental.contract);
  const canContinue = rental?.status === 'AWAITING_PAYMENT';

  const continueMutation = useMutation({
    mutationFn: () => RentalsService.continueToContract(id),
    onSuccess: (updated) => {
      queryClient.setQueryData(['rentals', 'detail', id], updated);
      void queryClient.invalidateQueries({ queryKey: ['rentals', 'list'] });
      router.replace(contractRoute);
    },
  });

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
          Chuẩn bị hợp đồng
        </Text>
        <View className="w-11" />
      </View>

      <View className="flex-1 items-center justify-center px-6">
        {rentalQuery.isLoading ? (
          <ActivityIndicator size="large" color={colors.primary.DEFAULT} />
        ) : rentalQuery.isError ? (
          <>
            <Text className="text-center font-bold text-text-primary">Không thể tải đơn thuê</Text>
            <TouchableOpacity className="mt-4 p-3" onPress={() => void rentalQuery.refetch()}>
              <Text className="font-bold text-primary">Thử lại</Text>
            </TouchableOpacity>
          </>
        ) : (
          <View className="w-full max-w-sm items-center rounded-2xl border border-border bg-surface p-6">
            <FileSignature size={44} color={colors.primary.DEFAULT} />
            <Text className="mt-4 text-center text-lg font-extrabold text-text-primary">
              {hasContract ? 'Hợp đồng đã sẵn sàng' : canContinue ? 'Ký hợp đồng trước' : 'Đơn không thể chuyển sang ký'}
            </Text>
            {canContinue ? (
              <Text className="mt-2 text-center leading-6 text-text-secondary">
                Bấm Kiểm tra thanh toán để sang ký hợp đồng. Đơn vẫn giữ nguyên giá trị và ở trạng thái chưa thu tiền.
              </Text>
            ) : null}
            {continueMutation.isError ? (
              <Text accessibilityRole="alert" className="mt-4 text-center text-danger">
                {getApiErrorMessage(continueMutation.error, 'Không thể chuyển sang ký hợp đồng. Vui lòng thử lại.')}
              </Text>
            ) : null}
            {canContinue || hasContract ? (
              <TouchableOpacity
                accessibilityRole="button"
                className="mt-6 min-h-12 w-full items-center justify-center rounded-xl bg-primary px-4"
                disabled={continueMutation.isPending}
                onPress={() => hasContract ? router.replace(contractRoute) : continueMutation.mutate()}
              >
                {continueMutation.isPending ? (
                  <ActivityIndicator color="white" />
                ) : (
                  <Text className="font-bold text-white">
                    {hasContract ? 'Xem hợp đồng' : 'Kiểm tra thanh toán'}
                  </Text>
                )}
              </TouchableOpacity>
            ) : null}
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

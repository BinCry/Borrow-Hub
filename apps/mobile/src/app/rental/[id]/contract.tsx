import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { format } from 'date-fns';
import { vi } from 'date-fns/locale';
import * as FileSystem from 'expo-file-system/legacy';
import * as Linking from 'expo-linking';
import * as Sharing from 'expo-sharing';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  CheckCircle,
  ChevronLeft,
  Clock3,
  FileText,
  Landmark,
  Printer,
  Scale,
  Shield,
  ShieldCheck,
} from 'lucide-react-native';
import QRCode from 'react-native-qrcode-svg';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EmptyState } from '../../../components/ui/EmptyState';
import { useRental } from '../../../hooks/useRentals';
import { apiClient } from '../../../services/api/client';
import { User } from '../../../types/domain';
import { colors } from '../../../theme/colors';

const money = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
});

export default function ContractScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [agreed, setAgreed] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const rentalQuery = useRental(id);
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => (await apiClient.get<User>('/auth/me')).data,
  });
  const contract = rentalQuery.data?.contract;
  const hasSigned = Boolean(
    meQuery.data?.id &&
      contract?.signatures.some((signature) => signature.userId === meQuery.data?.id),
  );

  const signMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/rentals/${id}/sign`, {
        signatureMethod: 'IN_APP',
        deviceInfo: 'RentLoop mobile application',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['rentals', 'detail', id] });
      Alert.alert('Đã ký hợp đồng', 'Chữ ký điện tử của bạn đã được ghi nhận.');
    },
    onError: (error) => {
      const message =
        error instanceof AxiosError
          ? (error.response?.data as { message?: string } | undefined)?.message
          : undefined;
      Alert.alert('Không thể ký hợp đồng', message ?? 'Vui lòng thử lại sau.');
    },
  });

  const exportContractPdf = async () => {
    if (!contract) return;

    setIsExporting(true);
    try {
      const response = await apiClient.get<ArrayBuffer>(
        `/rentals/${id}/contract.pdf`,
        { responseType: 'arraybuffer' },
      );
      const base64 = arrayBufferToBase64(response.data);
      const baseDirectory = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
      if (!baseDirectory) {
        throw new Error('Không tìm thấy thư mục lưu file PDF');
      }
      const fileUri = `${baseDirectory}${contract.contractNumber}.pdf`;
      await FileSystem.writeAsStringAsync(fileUri, base64, {
        encoding: FileSystem.EncodingType.Base64,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          mimeType: 'application/pdf',
          dialogTitle: 'Tải hoặc in hợp đồng PDF',
          UTI: 'com.adobe.pdf',
        });
      } else {
        Alert.alert('Đã tạo PDF', `File hợp đồng đã được lưu tại ${fileUri}`);
      }
    } catch (error) {
      const message =
        error instanceof AxiosError
          ? (error.response?.data as { message?: string } | undefined)?.message
          : undefined;
      Alert.alert('Không thể tạo PDF', message ?? 'Vui lòng thử lại sau.');
    } finally {
      setIsExporting(false);
    }
  };

  if (rentalQuery.isLoading) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" color={colors.primary.DEFAULT} />
      </SafeAreaView>
    );
  }

  if (rentalQuery.isError || !contract) {
    return (
      <SafeAreaView className="flex-1 bg-background" edges={['top']}>
        <Header onBack={() => router.back()} />
        <EmptyState
          icon={<FileText size={42} color={colors.text.muted} />}
          title="Hợp đồng chưa sẵn sàng"
          description="Hợp đồng điện tử được tạo sau khi đơn thuê được duyệt và thanh toán thành công."
          buttonText="Quay lại đơn thuê"
          onPress={() => router.back()}
        />
      </SafeAreaView>
    );
  }

  const snapshot = contract.snapshot;
  const contractVerificationUrl = Linking.createURL(`/rental/${id}/contract`);
  const routingLabel =
    snapshot.rental.routingMode === 'HIGH_RISK_CERTIFIED_PARTNER'
      ? 'Luồng rủi ro cao - Certified Partner'
      : 'Luồng rủi ro thấp - Self-handoff';
  const requiredStages = snapshot.chainOfCustody?.requiredStages ?? [
    'T0',
    'T1',
    'T2',
    'T3',
    'T4',
  ];

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <Header onBack={() => router.back()} />
      <ScrollView className="flex-1" contentContainerClassName="px-5 py-6 pb-10">
        <View className="mb-6 items-center">
          <View className="mb-3 h-16 w-16 items-center justify-center rounded-full border border-primary/20 bg-primary-soft">
            <Shield size={32} color={colors.primary.DEFAULT} />
          </View>
          <Text className="text-center text-xl font-extrabold tracking-wider text-text-primary">
            Thỏa thuận thuê tài sản
          </Text>
          <Text className="mt-1 font-semibold text-text-secondary">
            Số {contract.contractNumber} · Phiên bản {contract.version}
          </Text>
          <View className="mt-3 rounded-full bg-success/10 px-3 py-1.5">
            <Text className="text-xs font-extrabold text-success">
              {contract.status === 'ACTIVE' ? 'Đã có hiệu lực' : 'Chờ đủ chữ ký'}
            </Text>
          </View>
          <TouchableOpacity
            className="mt-4 flex-row items-center rounded-xl bg-primary px-4 py-3"
            disabled={isExporting}
            onPress={() => void exportContractPdf()}
            accessibilityRole="button"
            accessibilityLabel="Tải hoặc in hợp đồng PDF"
          >
            {isExporting ? (
              <ActivityIndicator color="white" />
            ) : (
              <Printer size={18} color="white" />
            )}
            <Text className="ml-2 font-extrabold text-white">
              {isExporting ? 'Đang tạo PDF...' : 'Tải / In PDF đầy đủ'}
            </Text>
          </TouchableOpacity>
        </View>

        <ContractSection title="Các bên tham gia">
          <ContractLine label="Chủ sở hữu" value={snapshot.owner.fullName} />
          <ContractLine label="Email chủ tài sản" value={snapshot.owner.email ?? 'Chưa cập nhật'} />
          <ContractLine label="SĐT chủ tài sản" value={snapshot.owner.phone ?? 'Chưa cập nhật'} />
          <ContractLine label="Người thuê" value={snapshot.renter.fullName} />
          <ContractLine label="Email người thuê" value={snapshot.renter.email ?? 'Chưa cập nhật'} />
          <ContractLine label="SĐT người thuê" value={snapshot.renter.phone ?? 'Chưa cập nhật'} />
        </ContractSection>

        <ContractSection title="Vai trò của RentLoop">
          <View className="flex-row items-start">
            <Landmark size={20} color={colors.primary.DEFAULT} />
            <Text className="ml-3 flex-1 leading-6 text-text-secondary">
              {snapshot.platform?.role ??
                'Nền tảng kết nối và lưu trữ bằng chứng; không phải bên trực tiếp cho thuê tài sản.'}
            </Text>
          </View>
          <ContractLine
            label="Đối tác kiểm định"
            value={snapshot.platform?.certifiedPartner ? 'Có áp dụng' : 'Không áp dụng'}
          />
        </ContractSection>

        <ContractSection title="Tài sản và Asset Passport">
          <ContractLine label="Tài sản" value={snapshot.asset.title} />
          {snapshot.asset.serialNumber ? (
            <ContractLine label="Số sê-ri" value={snapshot.asset.serialNumber} />
          ) : null}
          {snapshot.asset.estimatedFmv !== undefined ? (
            <ContractLine
              label="Giá trị thị trường tham chiếu"
              value={money.format(snapshot.asset.estimatedFmv)}
            />
          ) : null}
          {snapshot.asset.assetPassport ? (
            <ContractLine
              label="Asset Passport"
              value={`${snapshot.asset.assetPassport.id} · v${snapshot.asset.assetPassport.version}`}
            />
          ) : null}
          {snapshot.asset.accessories?.length ? (
            <ContractLine
              label="Phụ kiện"
              value={snapshot.asset.accessories
                .map((item) => `${item.name} x${item.quantity}`)
                .join(', ')}
            />
          ) : null}
        </ContractSection>

        <ContractSection title="Thời hạn và chuỗi kiểm soát">
          <ContractLine
            label="Bắt đầu"
            value={format(new Date(snapshot.rental.startAt), 'HH:mm, dd/MM/yyyy', {
              locale: vi,
            })}
          />
          <ContractLine
            label="Kết thúc"
            value={format(new Date(snapshot.rental.endAt), 'HH:mm, dd/MM/yyyy', {
              locale: vi,
            })}
          />
          <ContractLine
            label="Tổng thời lượng"
            value={`${snapshot.rental.totalDays ?? '-'} ngày`}
          />
          <ContractLine label="Định tuyến rủi ro" value={routingLabel} />
          <ContractLine
            label="Mốc bắt buộc"
            value={requiredStages.join(' → ')}
          />
          <ContractLine
            label="Bằng chứng đính kèm"
            value={`${snapshot.chainOfCustody?.evidenceCount ?? 0} mục`}
          />
        </ContractSection>

        <ContractSection title="Giá trị hợp đồng">
          <ContractLine label="Tiền thuê" value={money.format(snapshot.rental.rentalFee)} />
          <ContractLine
            label="Thu nhập ròng của Owner"
            value={money.format(snapshot.rental.ownerNetEarnings ?? snapshot.rental.rentalFee)}
          />
          <ContractLine
            label="Phí nền tảng"
            value={money.format(snapshot.rental.platformFee ?? 0)}
          />
          <ContractLine
            label="Phí tác vụ Partner"
            value={money.format(snapshot.rental.partnerTaskFee ?? 0)}
          />
          <ContractLine
            label="Tiền đặt cọc"
            value={money.format(snapshot.rental.depositAmount ?? 0)}
          />
          <ContractLine
            label="Tổng thanh toán"
            value={money.format(snapshot.rental.totalAmount)}
            emphasized
          />
        </ContractSection>

        <ContractSection title="Chính sách thiệt hại và tranh chấp">
          <PolicyLine
            label="Hao mòn tự nhiên và lỗi có sẵn"
            enabled={snapshot.riskPolicy?.naturalWearExcluded ?? true}
          />
          <PolicyLine
            label="Đối chiếu bằng chứng trước/sau thuê"
            enabled={snapshot.riskPolicy?.evidenceRequired ?? true}
          />
          <PolicyLine
            label="Nguyên tắc No-betterment"
            enabled={snapshot.riskPolicy?.noBetterment ?? true}
          />
          <PolicyLine
            label="Human Review khi xử lý tranh chấp"
            enabled={snapshot.riskPolicy?.humanReviewRequired ?? true}
          />
          {snapshot.riskPolicy?.fairMarketValueForTotalLoss !== undefined ? (
            <ContractLine
              label="Mất mát toàn bộ tham chiếu"
              value={money.format(snapshot.riskPolicy.fairMarketValueForTotalLoss)}
            />
          ) : null}
        </ContractSection>

        <ContractSection title="Dữ liệu cá nhân và chữ ký điện tử">
          <View className="flex-row items-start">
            <ShieldCheck size={20} color={colors.primary.DEFAULT} />
            <Text className="ml-3 flex-1 leading-6 text-text-secondary">
              Dữ liệu chỉ được xử lý trong phạm vi thực hiện hợp đồng, lưu trữ bằng chứng và giải quyết tranh chấp. Thông tin nhạy cảm được hiển thị theo vai trò.
            </Text>
          </View>
          <ContractLine
            label="Phương thức ký"
            value={snapshot.electronicSignature?.method ?? 'IN_APP_SIGNATURE_WITH_OTP'}
          />
          <ContractLine
            label="Hiệu lực"
            value="Sau khi cả Owner và Renter hoàn tất ký"
          />
          <ContractLine
            label="Dấu vết kỹ thuật"
            value={(snapshot.electronicSignature?.records ?? ['timestamp', 'device_id']).join(', ')}
          />
        </ContractSection>

        <ContractSection title="Điều khoản sử dụng">
          <Text className="leading-6 text-text-secondary">
            Người thuê có trách nhiệm sử dụng đúng mục đích, bảo quản và hoàn trả tài sản
            đúng thời hạn trong tình trạng đã ghi nhận khi bàn giao. Chủ sở hữu cam kết tài
            sản hoạt động đúng mô tả. Mọi giao nhận phải được hai bên xác nhận trong ứng
            dụng; hư hỏng, mất mát hoặc bất đồng được xử lý qua quy trình tranh chấp của
            RentLoop và bằng chứng đã lưu trên hệ thống.
          </Text>
        </ContractSection>

        <View className="rounded-2xl border border-border bg-surface p-4">
          <Text className="text-xs font-bold text-text-secondary">
            Mã kiểm tra nội dung
          </Text>
          <Text selectable className="mt-2 font-mono text-xs leading-5 text-text-muted">
            {contract.contentHash}
          </Text>
          <View className="mt-5 items-center border-t border-border pt-5">
            <QRCode value={contractVerificationUrl} size={132} backgroundColor="white" />
            <Text className="mt-3 text-center text-xs text-text-secondary">
              Quét mã để xác thực trạng thái hợp đồng và Asset Passport
            </Text>
          </View>
        </View>

        <ContractSection title="Trạng thái chữ ký">
          {contract.signatures.length ? (
            contract.signatures.map((signature) => (
              <View key={signature.id} className="flex-row items-center border-b border-border py-3 last:border-b-0">
                <CheckCircle size={19} color={colors.success} />
                <View className="ml-3 flex-1">
                  <Text className="font-bold text-text-primary">
                    {signature.userId === snapshot.owner.id ? 'Bên A - Owner' : 'Bên B - Renter'}
                  </Text>
                  <Text className="mt-1 text-xs text-text-secondary">
                    {signature.signatureMethod} · {format(new Date(signature.signedAt), 'HH:mm, dd/MM/yyyy', { locale: vi })}
                  </Text>
                </View>
              </View>
            ))
          ) : (
            <View className="flex-row items-center">
              <Clock3 size={19} color={colors.text.muted} />
              <Text className="ml-3 text-text-secondary">Chưa có bên nào ký.</Text>
            </View>
          )}
        </ContractSection>

        {!hasSigned ? (
          <TouchableOpacity
            className="mt-6 flex-row items-center"
            onPress={() => setAgreed((value) => !value)}
          >
            <View
              className={`mr-3 h-6 w-6 items-center justify-center rounded-md border ${
                agreed ? 'border-primary bg-primary' : 'border-border bg-surface'
              }`}
            >
              {agreed ? <CheckCircle size={16} color="white" /> : null}
            </View>
            <Text className="flex-1 leading-5 text-text-primary">
              Tôi đã đọc, hiểu và đồng ý với toàn bộ nội dung hợp đồng điện tử này.
            </Text>
          </TouchableOpacity>
        ) : (
          <View className="mt-6 flex-row items-center rounded-2xl bg-success/10 p-4">
            <CheckCircle size={22} color={colors.success} />
            <Text className="ml-3 flex-1 font-extrabold text-success">
              Bạn đã ký hợp đồng này
            </Text>
          </View>
        )}
      </ScrollView>

      {!hasSigned ? (
        <View className="border-t border-border bg-surface px-5 py-4">
          <TouchableOpacity
            className={`min-h-14 flex-row items-center justify-center rounded-xl ${
              agreed && !signMutation.isPending ? 'bg-primary' : 'bg-gray-300'
            }`}
            disabled={!agreed || signMutation.isPending}
            onPress={() => signMutation.mutate()}
          >
            {signMutation.isPending ? (
              <ActivityIndicator color="white" />
            ) : (
              <>
                <FileText size={20} color="white" />
                <Text className="ml-2 text-lg font-extrabold text-white">
                  Ký hợp đồng điện tử
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function Header({ onBack }: { onBack: () => void }) {
  return (
    <View className="min-h-16 flex-row items-center justify-between border-b border-border bg-surface px-4 py-3">
      <TouchableOpacity
        accessibilityLabel="Quay lại"
        className="min-h-11 min-w-11 items-center justify-center rounded-full"
        onPress={onBack}
      >
        <ChevronLeft size={28} color={colors.text.primary} />
      </TouchableOpacity>
      <Text className="text-lg font-extrabold text-text-primary">Hợp đồng điện tử</Text>
      <View className="w-11" />
    </View>
  );
}

function PolicyLine({
  label,
  enabled,
}: {
  label: string;
  enabled: boolean;
}) {
  return (
    <View className="flex-row items-center border-b border-border py-2.5 last:border-b-0">
      <Scale size={18} color={enabled ? colors.success : colors.text.muted} />
      <Text className="ml-3 flex-1 text-text-secondary">{label}</Text>
      <Text className="text-xs font-bold text-success">Áp dụng</Text>
    </View>
  );
}

function ContractSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <View className="mb-4 rounded-2xl border border-border bg-surface p-5">
      <Text className="mb-3 text-base font-extrabold tracking-wide text-text-primary">
        {title}
      </Text>
      {children}
    </View>
  );
}

function ContractLine({
  label,
  value,
  emphasized = false,
}: {
  label: string;
  value: string;
  emphasized?: boolean;
}) {
  return (
    <View className="flex-row justify-between border-b border-border py-2.5 last:border-b-0">
      <Text className="mr-4 flex-1 text-text-secondary">{label}</Text>
      <Text
        className={`max-w-[60%] text-right ${
          emphasized ? 'font-extrabold text-primary' : 'font-bold text-text-primary'
        }`}
      >
        {value}
      </Text>
    </View>
  );
}

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)),
    );
  }

  return globalThis.btoa(binary);
}

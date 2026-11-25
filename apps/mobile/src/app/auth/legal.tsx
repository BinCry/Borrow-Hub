import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ExternalLink,
  FileText,
  Info,
  ShieldCheck,
} from 'lucide-react-native';
import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '../../theme/colors';

const LEGAL_VERSION = '1.0';

export default function LegalConsentScreen() {
  const router = useRouter();
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const canContinue = termsAccepted && privacyAccepted;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-5 pb-8 pt-4"
        showsVerticalScrollIndicator={false}
      >
        <Pressable
          className="h-11 w-11 items-center justify-center rounded-2xl bg-surface"
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
        >
          <ArrowLeft size={21} color={colors.text.primary} />
        </Pressable>

        <Text className="mt-8 text-[30px] font-bold leading-9 tracking-[-0.6px] text-text-primary">
          Chào mừng đến với RentLoop
        </Text>
        <Text className="mt-3 text-base leading-6 text-text-secondary">
          Vui lòng xem các điều kiện hoạt động trước khi tạo tài khoản.
        </Text>

        <LegalCard
          icon={<FileText size={22} color={colors.primary.DEFAULT} />}
          title="Điều khoản sử dụng & Quy chế hoạt động"
          description="Quy định về Owner, Renter, đăng tài sản, đặt thuê, phí dịch vụ, bàn giao, hoàn trả và giải quyết tranh chấp."
          onToggle={() => setTermsAccepted((value) => !value)}
          accepted={termsAccepted}
        />
        <LegalCard
          icon={<ShieldCheck size={22} color={colors.primary.DEFAULT} />}
          title="Chính sách quyền riêng tư"
          description="Thông tin dữ liệu thu thập, mục đích sử dụng, bên tiếp nhận, phân quyền hiển thị và quyền của người dùng."
          onToggle={() => setPrivacyAccepted((value) => !value)}
          accepted={privacyAccepted}
        />

        <View className="mt-5 flex-row items-start rounded-2xl border border-primary/20 bg-primary-soft px-4 py-3.5">
          <Info size={20} color={colors.primary.DEFAULT} />
          <Text className="ml-3 flex-1 text-sm leading-5 text-text-secondary">
            Các nội dung về phí, tiền cọc, trách nhiệm tài sản, bằng chứng bàn giao và giải quyết tranh chấp được trình bày trong tài liệu đầy đủ và hợp đồng điện tử của từng giao dịch.
          </Text>
        </View>

        <View className="mt-6 gap-4">
          <ConsentRow
            accepted={termsAccepted}
            label="Tôi xác nhận đã được cung cấp và có thể truy cập Điều khoản sử dụng và Quy chế hoạt động RentLoop (phiên bản 1.0), đã có cơ hội xem xét và đồng ý với các điều khoản này."
            onPress={() => setTermsAccepted((value) => !value)}
          />
          <ConsentRow
            accepted={privacyAccepted}
            label="Tôi xác nhận đã được cung cấp và có thể truy cập Chính sách quyền riêng tư của RentLoop."
            onPress={() => setPrivacyAccepted((value) => !value)}
          />
        </View>

        <Text className="mt-5 text-center text-xs text-text-muted">
          Phiên bản pháp lý: {LEGAL_VERSION}
        </Text>

        <Pressable
          className={`mt-4 h-14 flex-row items-center justify-center rounded-2xl px-5 ${
            canContinue ? 'bg-primary' : 'bg-gray-300'
          }`}
          disabled={!canContinue}
          onPress={() =>
            router.push({
              pathname: '/auth/register',
              params: { legalVersion: LEGAL_VERSION },
            })
          }
          accessibilityRole="button"
          accessibilityLabel="Tiếp tục tạo tài khoản"
          accessibilityState={{ disabled: !canContinue }}
        >
          <Text className="text-base font-bold text-white">
            Tiếp tục tạo tài khoản
          </Text>
          <ArrowRight size={20} color="white" style={{ marginLeft: 10 }} />
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function LegalCard({
  icon,
  title,
  description,
  accepted,
  onToggle,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  accepted: boolean;
  onToggle: () => void;
}) {
  return (
    <View className="mt-5 rounded-2xl border border-border bg-surface p-4">
      <View className="flex-row items-start">
        <View className="h-11 w-11 items-center justify-center rounded-2xl bg-primary-soft">
          {icon}
        </View>
        <View className="ml-3 flex-1">
          <Text className="text-base font-extrabold leading-5 text-text-primary">
            {title}
          </Text>
          <Text className="mt-2 text-sm leading-5 text-text-secondary">
            {description}
          </Text>
          <Pressable
            className="mt-3 flex-row items-center self-start"
            onPress={onToggle}
            accessibilityRole="button"
            accessibilityLabel={`Xác nhận ${title}`}
          >
            <Text className="font-bold text-primary-dark">
              {accepted ? 'Đã xác nhận' : 'Xác nhận mục này'}
            </Text>
            <ExternalLink size={15} color={colors.primary.dark} style={{ marginLeft: 6 }} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function ConsentRow({
  accepted,
  label,
  onPress,
}: {
  accepted: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable className="flex-row items-start" onPress={onPress}>
      <View
        className={`mt-0.5 h-7 w-7 items-center justify-center rounded-full border ${
          accepted ? 'border-primary bg-primary' : 'border-text-muted bg-transparent'
        }`}
      >
        {accepted ? <Check size={17} color="white" strokeWidth={3} /> : null}
      </View>
      <Text className="ml-3 flex-1 text-sm leading-6 text-text-primary">
        {label}
      </Text>
    </Pressable>
  );
}

import { useRouter } from 'expo-router';
import {
  AlertTriangle,
  ChevronLeft,
  Clock3,
  EyeOff,
  RefreshCcw,
  ShieldAlert,
  UserRound,
} from 'lucide-react-native';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Swipeable } from 'react-native-gesture-handler';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { EmptyState } from '../../../components/ui/EmptyState';
import {
  AdminDispute,
  AdminDisputeStatus,
  AdminService,
} from '../../../services/admin/admin.service';
import { HiddenDisputesService } from '../../../services/admin/hidden-disputes.service';
import { apiClient } from '../../../services/api/client';
import { useAuthStore } from '../../../store/authStore';
import { getStatusLabel } from '../../../utils/status-labels';
import { colors } from '../../../theme/colors';
import type { User } from '../../../types/domain';

type DisputeFilter = AdminDisputeStatus | 'ALL';

const filters: { value: DisputeFilter; label: string }[] = [
  { value: 'ALL', label: 'Tất cả' },
  { value: 'OPEN', label: 'Mới mở' },
  { value: 'WAITING_RESPONSE', label: 'Chờ phản hồi' },
  { value: 'UNDER_REVIEW', label: 'Đang xử lý' },
  { value: 'RESOLVED', label: 'Đã giải quyết' },
  { value: 'REJECTED', label: 'Từ chối' },
  { value: 'CLOSED', label: 'Đã đóng' },
];

const statusLabels: Record<AdminDisputeStatus, string> = {
  OPEN: 'Mới mở',
  WAITING_RESPONSE: 'Chờ phản hồi',
  UNDER_REVIEW: 'Đang xử lý',
  RESOLVED: 'Đã giải quyết',
  REJECTED: 'Từ chối',
  CLOSED: 'Đã đóng',
};

function formatDate(value?: string | null) {
  if (!value) return 'Chưa có';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export default function AdminDisputesScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const [filter, setFilter] = useState<DisputeFilter>('ALL');
  const [hiddenDisputeIds, setHiddenDisputeIds] = useState<string[] | null>(null);
  const queryStatus = filter === 'ALL' ? undefined : filter;
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => (await apiClient.get<User>('/auth/me')).data,
    enabled: isAuthenticated,
  });
  const disputesQuery = useQuery({
    queryKey: ['admin', 'disputes', filter],
    queryFn: () => AdminService.listDisputes(queryStatus),
    enabled: isAuthenticated,
  });

  useEffect(() => {
    if (!isAuthenticated || meQuery.isError) {
      setHiddenDisputeIds([]);
      return;
    }
    if (!meQuery.data?.id) {
      setHiddenDisputeIds(null);
      return;
    }

    let cancelled = false;
    void HiddenDisputesService.list(meQuery.data.id)
      .then((ids) => {
        if (!cancelled) setHiddenDisputeIds(ids);
      })
      .catch(() => {
        if (!cancelled) setHiddenDisputeIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, meQuery.data?.id, meQuery.isError]);

  const hideMutation = useMutation({
    mutationFn: (disputeId: string) => AdminService.hideDispute(disputeId),
    onSuccess: (_, disputeId) => {
      if (!meQuery.data?.id) return;
      void HiddenDisputesService.hide(meQuery.data.id, disputeId)
        .then((ids) => {
          setHiddenDisputeIds(ids);
          queryClient.setQueryData(['hidden-disputes', meQuery.data!.id], ids);
        });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'disputes'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'queue-counts'] });
    },
    onError: () => {
      Alert.alert('Không thể ẩn tranh chấp', 'Vui lòng thử lại sau.');
    },
  });

  const confirmHide = (disputeId: string) => {
    if (!meQuery.data?.id) return;
    Alert.alert(
      'Ẩn tranh chấp?',
      'Tranh chấp sẽ được ẩn khỏi admin và cả hai người liên quan. Dữ liệu và lịch sử trên server vẫn được giữ nguyên.',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Ẩn',
          onPress: () => hideMutation.mutate(disputeId),
        },
      ],
    );
  };

  const visibleDisputes = (disputesQuery.data ?? []).filter(
    (dispute) => !hiddenDisputeIds?.includes(dispute.id),
  );

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <View className="min-h-16 flex-row items-center border-b border-border bg-surface px-4 py-3">
        <TouchableOpacity
          accessibilityLabel="Quay lại"
          className="min-h-11 min-w-11 items-center justify-center rounded-full"
          onPress={() => router.back()}
        >
          <ChevronLeft size={28} color={colors.text.primary} />
        </TouchableOpacity>
        <Text className="flex-1 text-center text-lg font-bold text-text-primary">
          Tranh chấp
        </Text>
        <TouchableOpacity
          accessibilityLabel="Tải lại"
          className="min-h-11 min-w-11 items-center justify-center rounded-full"
          onPress={() => void disputesQuery.refetch()}
        >
          <RefreshCcw size={22} color={colors.primary.DEFAULT} />
        </TouchableOpacity>
      </View>

      <View className="border-b border-border bg-surface px-4 py-3">
        <FlatList
          horizontal
          data={filters}
          keyExtractor={(item) => item.value}
          renderItem={({ item }) => (
            <FilterButton
              label={item.label}
              selected={item.value === filter}
              onPress={() => setFilter(item.value)}
            />
          )}
          showsHorizontalScrollIndicator={false}
        />
      </View>

      {disputesQuery.isLoading || meQuery.isLoading || hiddenDisputeIds === null ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary.DEFAULT} />
        </View>
      ) : disputesQuery.isError ? (
        <EmptyState
          title="Không thể tải tranh chấp"
          description="Kiểm tra quyền xử lý tranh chấp hoặc kết nối rồi thử lại."
          buttonText="Thử lại"
          onPress={() => void disputesQuery.refetch()}
        />
      ) : (
        <FlatList
          data={visibleDisputes}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
          refreshControl={
            <RefreshControl
              refreshing={disputesQuery.isRefetching}
              onRefresh={() => void disputesQuery.refetch()}
            />
          }
          ListHeaderComponent={
            <Text className="mb-3 text-sm font-bold text-text-secondary">
              {visibleDisputes.length} tranh chấp
            </Text>
          }
          ListEmptyComponent={
            <EmptyState
              title="Không có tranh chấp"
              description="Các hồ sơ phù hợp bộ lọc sẽ xuất hiện tại đây."
              buttonText="Tải lại"
              onPress={() => void disputesQuery.refetch()}
            />
          }
          renderItem={({ item }) => (
            <DisputeCard
              dispute={item}
              onPress={() => router.push(`/admin/disputes/${item.id}` as any)}
              onHide={() => confirmHide(item.id)}
            />
          )}
        />
      )}
    </SafeAreaView>
  );
}

function FilterButton({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  if (selected) {
    return (
      <TouchableOpacity className="mr-2 rounded-full bg-primary px-4 py-2" onPress={onPress}>
        <Text className="text-sm font-extrabold text-white">{label}</Text>
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      className="mr-2 rounded-full border border-border bg-surface px-4 py-2"
      onPress={onPress}
    >
      <Text className="text-sm font-bold text-text-secondary">{label}</Text>
    </TouchableOpacity>
  );
}

function DisputeCard({
  dispute,
  onPress,
  onHide,
}: {
  dispute: AdminDispute;
  onPress: () => void;
  onHide: () => void;
}) {
  return (
    <Swipeable
      overshootRight={false}
      renderRightActions={() => (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Ẩn tranh chấp"
          className="mb-4 w-24 items-center justify-center rounded-r-2xl bg-surfaceSecondary"
          onPress={onHide}
        >
          <EyeOff size={22} color={colors.text.secondary} />
          <Text className="mt-1 text-xs font-bold text-text-secondary">Ẩn</Text>
        </TouchableOpacity>
      )}
    >
      <TouchableOpacity className="mb-4 rounded-2xl border border-border bg-surface p-4" onPress={onPress}>
        <View className="flex-row items-start">
          <View className="mr-3 h-12 w-12 items-center justify-center rounded-full bg-danger/10">
            <ShieldAlert size={24} color={colors.danger} />
          </View>
          <View className="min-w-0 flex-1">
            <View className="flex-row items-start justify-between">
              <View className="min-w-0 flex-1 pr-3">
                <Text className="text-base font-extrabold text-text-primary" numberOfLines={2}>
                  {dispute.rental.asset.title}
                </Text>
                <Text className="mt-1 text-sm text-text-secondary" numberOfLines={2}>
                  {getStatusLabel(dispute.reason)}: {dispute.description}
                </Text>
              </View>
              <StatusBadge status={dispute.status} />
            </View>

            <View className="mt-4 rounded-xl bg-surface-secondary p-3">
              <InfoLine icon={UserRound} label="Người mở" value={dispute.openedBy.fullName} />
              <InfoLine
                icon={AlertTriangle}
                label="Hai bên"
                value={`${dispute.rental.owner.fullName} / ${dispute.rental.renter.fullName}`}
              />
              <InfoLine icon={Clock3} label="Tạo lúc" value={formatDate(dispute.createdAt)} />
            </View>
          </View>
        </View>
      </TouchableOpacity>
    </Swipeable>
  );
}

function StatusBadge({ status }: { status: AdminDisputeStatus }) {
  const label = statusLabels[status];

  if (status === 'RESOLVED') {
    return (
      <View className="rounded-full bg-success/10 px-3 py-1">
        <Text className="text-xs font-extrabold text-success">{label}</Text>
      </View>
    );
  }

  if (status === 'REJECTED' || status === 'CLOSED') {
    return (
      <View className="rounded-full bg-gray-100 px-3 py-1">
        <Text className="text-xs font-extrabold text-text-secondary">{label}</Text>
      </View>
    );
  }

  if (status === 'UNDER_REVIEW') {
    return (
      <View className="rounded-full bg-warning/10 px-3 py-1">
        <Text className="text-xs font-extrabold text-warning">{label}</Text>
      </View>
    );
  }

  return (
    <View className="rounded-full bg-danger/10 px-3 py-1">
      <Text className="text-xs font-extrabold text-danger">{label}</Text>
    </View>
  );
}

function InfoLine({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof UserRound;
  label: string;
  value: string;
}) {
  return (
    <View className="flex-row items-center py-1">
      <Icon size={15} color={colors.text.secondary} />
      <Text className="ml-2 mr-3 text-sm text-text-secondary">{label}</Text>
      <Text className="min-w-0 flex-1 text-right text-sm font-bold text-text-primary" numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

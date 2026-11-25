import { useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { format } from 'date-fns';
import { useRouter } from 'expo-router';
import { EyeOff, MessageCircle } from 'lucide-react-native';
import { ActivityIndicator, Alert, FlatList, Text, TouchableOpacity, View } from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiClient } from '../../services/api/client';
import { ChatService } from '../../services/chat/chat.service';
import { HiddenConversationsService } from '../../services/chat/hidden-conversations.service';
import { useAuthStore } from '../../store/authStore';
import { colors } from '../../theme/colors';
import { User } from '../../types/domain';
import { useEffect, useState } from 'react';

export default function MessagesScreen() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const logout = useAuthStore((state) => state.logout);
  const router = useRouter();
  const [hiddenConversationIds, setHiddenConversationIds] = useState<string[] | null>(null);
  const conversationsQuery = useQuery({
    queryKey: ['conversations'],
    queryFn: ChatService.listMine,
    enabled: isAuthenticated,
  });
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => (await apiClient.get<User>('/auth/me')).data,
    enabled: isAuthenticated,
  });
  useEffect(() => {
    if (!isAuthenticated) {
      setHiddenConversationIds([]);
      return;
    }
    if (!meQuery.data?.id) {
      setHiddenConversationIds(null);
      return;
    }

    let cancelled = false;
    void HiddenConversationsService.list(meQuery.data.id)
      .then((ids) => {
        if (!cancelled) setHiddenConversationIds(ids);
      })
      .catch(() => {
        if (!cancelled) setHiddenConversationIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, meQuery.data?.id]);

  const confirmHide = (conversationId: string) => {
    if (!meQuery.data?.id) return;
    Alert.alert(
      'Ẩn cuộc trò chuyện?',
      'Cuộc trò chuyện chỉ bị ẩn khỏi danh sách của bạn, dữ liệu và lịch sử tin nhắn vẫn được giữ nguyên.',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Ẩn',
          onPress: () => {
            void HiddenConversationsService.hide(meQuery.data!.id, conversationId)
              .then(setHiddenConversationIds)
              .catch(() => Alert.alert('Không thể ẩn cuộc trò chuyện', 'Vui lòng thử lại sau.'));
          },
        },
      ],
    );
  };

  const goToLogin = () => {
    void logout().finally(() => router.push('/auth/login'));
  };

  if (!isAuthenticated) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-background px-6">
        <MessageCircle size={48} color={colors.text.muted} />
        <Text className="mt-4 text-center text-text-secondary">
          Đăng nhập để xem tin nhắn của bạn.
        </Text>
        <TouchableOpacity
          className="mt-6 min-h-12 w-full items-center justify-center rounded-xl bg-primary"
          onPress={goToLogin}
        >
          <Text className="font-bold text-white">Đăng nhập</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const isLoading = conversationsQuery.isLoading || meQuery.isLoading || hiddenConversationIds === null;
  const hasError = conversationsQuery.isError || meQuery.isError;
  const isUnauthorized =
    (isAxiosError(conversationsQuery.error) &&
      conversationsQuery.error.response?.status === 401) ||
    (isAxiosError(meQuery.error) && meQuery.error.response?.status === 401);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <View className="border-b border-border bg-surface px-5 py-4">
        <Text className="text-2xl font-bold text-text-primary">Tin nhắn</Text>
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary.DEFAULT} />
        </View>
      ) : hasError ? (
        <View className="flex-1 items-center justify-center px-6">
          <MessageCircle size={48} color={colors.text.muted} />
          <Text className="mt-4 text-center font-semibold text-text-primary">
            {isUnauthorized ? 'Phiên đăng nhập đã hết hạn' : 'Không thể tải cuộc trò chuyện'}
          </Text>
          <Text className="mt-2 text-center text-text-secondary">
            {isUnauthorized
              ? 'Bạn đăng nhập lại một lần là xem được tin nhắn.'
              : 'Kiểm tra mạng rồi thử tải lại sau vài giây.'}
          </Text>
          <TouchableOpacity
            className="mt-5 min-h-12 rounded-xl bg-primary px-6 items-center justify-center"
            onPress={
              isUnauthorized
                ? goToLogin
                : () => {
                    void conversationsQuery.refetch();
                    void meQuery.refetch();
                  }
            }
          >
            <Text className="font-bold text-white">
              {isUnauthorized ? 'Đăng nhập lại' : 'Thử lại'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={(conversationsQuery.data ?? []).filter(
            (conversation) => !hiddenConversationIds?.includes(conversation.id),
          )}
          keyExtractor={(item) => item.id}
          refreshing={conversationsQuery.isRefetching}
          onRefresh={() => void conversationsQuery.refetch()}
          contentContainerStyle={{ flexGrow: 1 }}
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center px-6">
              <MessageCircle size={48} color={colors.text.muted} />
              <Text className="mt-4 text-lg font-semibold text-text-primary">
                Chưa có cuộc trò chuyện
              </Text>
              <Text className="mt-1 text-center text-text-secondary">
                Cuộc trò chuyện sẽ xuất hiện khi bạn tạo hoặc nhận một yêu cầu thuê.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const otherUser = item.members.find(
              (member) => member.userId !== meQuery.data?.id,
            )?.user;
            const lastMessage = item.messages[item.messages.length - 1];

            return (
              <Swipeable
                overshootRight={false}
                renderRightActions={() => (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Ẩn cuộc trò chuyện"
                    className="w-24 items-center justify-center bg-surfaceSecondary"
                    onPress={() => confirmHide(item.id)}
                  >
                    <EyeOff size={22} color={colors.text.secondary} />
                    <Text className="mt-1 text-xs font-bold text-text-secondary">Ẩn</Text>
                  </TouchableOpacity>
                )}
              >
                <TouchableOpacity
                  className="min-h-20 flex-row items-center border-b border-border bg-surface px-5 py-4"
                  onPress={() => router.push(`/chat/${item.id}`)}
                >
                  <View className="mr-3 h-12 w-12 items-center justify-center rounded-full bg-primary-soft">
                    <UserAvatar userId={otherUser?.id} avatarUrl={otherUser?.avatarUrl} size={48} />
                  </View>
                  <View className="flex-1">
                    <View className="mb-1 flex-row justify-between">
                      <Text className="font-bold text-text-primary" numberOfLines={1}>
                        {otherUser?.fullName ?? 'RentLoop'}
                      </Text>
                      <Text className="text-xs text-text-muted">
                        {format(new Date(lastMessage?.createdAt ?? item.updatedAt), 'dd/MM')}
                      </Text>
                    </View>
                    <Text className="text-text-secondary" numberOfLines={1}>
                      {lastMessage?.content || (item.rental ? `Trao đổi về ${item.rental.asset.title}` : 'Nhắn tin tư vấn trước khi thuê')}
                    </Text>
                    <Text className="mt-1 text-xs text-text-muted" numberOfLines={1}>
                      Trao đổi và cập nhật các đơn thuê
                    </Text>
                  </View>
                </TouchableOpacity>
              </Swipeable>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}
import { UserAvatar } from '../../components/UserAvatar';

/* global jest, test, expect */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';
import Login from '../src/app/auth/login';
import Rentals from '../src/app/(tabs)/rentals';
import Messages from '../src/app/(tabs)/messages';
import Profile from '../src/app/(tabs)/profile';
import { apiClient } from '../src/services/api/client';
import { useAuthStore } from '../src/store/authStore';
import { canVisitSignedOut } from '../src/utils/guest-routes';

jest.mock('expo-secure-store', () => ({
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

test('guest access is opt-in and excludes private routes', async () => {
  expect(canVisitSignedOut(['auth', 'login'], false)).toBe(true);
  expect(canVisitSignedOut(['(tabs)'], false)).toBe(false);
  expect(canVisitSignedOut(['(tabs)'], true)).toBe(true);
  expect(canVisitSignedOut(['(tabs)', 'discover'], true)).toBe(true);
  expect(canVisitSignedOut(['asset', '[id]'], true)).toBe(true);
  for (const route of [['(tabs)', 'admin-dashboard'], ['rental', '[id]'],
    ['profile', 'kyc'], ['asset', 'create'], ['asset', '[id]', 'book']]) {
    expect(canVisitSignedOut(route, true)).toBe(false);
  }
  useAuthStore.getState().enterGuestMode();
  await useAuthStore.getState().setAuth('access', 'refresh');
  expect(useAuthStore.getState().isGuest).toBe(false);
  await useAuthStore.getState().logout();
  expect(useAuthStore.getState().isGuest).toBe(false);
});

test.each([
  ['rentals', 'Đăng nhập để xem đơn thuê', 'Đăng nhập'],
  ['messages', 'Đăng nhập để xem tin nhắn của bạn.', 'Đăng nhập'],
  ['profile', 'Chưa đăng nhập', 'Đăng nhập/Đăng ký'],
])('guest can open %s and return from login without fetching private data', (tab, title, button) => {
  const get = jest.spyOn(apiClient, 'get');
  const client = new QueryClient();
  useAuthStore.setState({ isGuest: false, isAuthenticated: false, isLoading: false });
  renderRouter({
    _layout: () => (
      <QueryClientProvider client={client}>
        <Stack screenOptions={{ animation: 'none', headerShown: false }} />
      </QueryClientProvider>
    ),
    'auth/login': Login,
    '(tabs)/index': () => <Text>Home</Text>,
    '(tabs)/rentals': Rentals,
    '(tabs)/messages': Messages,
    '(tabs)/profile': Profile,
  }, { initialUrl: '/auth/login' });
  fireEvent.press(screen.getByLabelText('Tiếp tục khám phá không cần đăng nhập'));
  expect(screen.getByText('Home')).toBeTruthy();
  expect(canVisitSignedOut(['(tabs)', tab], useAuthStore.getState().isGuest)).toBe(true);
  act(() => router.push('/' + tab));
  fireEvent.press(screen.getByText(button));
  expect(screen.getByLabelText('Tiếp tục khám phá không cần đăng nhập')).toBeTruthy();
  act(() => router.back());
  expect(screen.getByText(title)).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
});

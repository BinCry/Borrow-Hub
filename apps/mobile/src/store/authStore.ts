import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { create } from 'zustand';

type StoredTokens = {
  accessToken: string | null;
  refreshToken: string | null;
};

const emptyTokens: StoredTokens = {
  accessToken: null,
  refreshToken: null,
};

async function setTokens(accessToken: string, refreshToken: string) {
  if (Platform.OS === 'web') {
    sessionStorage.setItem('accessToken', accessToken);
    sessionStorage.setItem('refreshToken', refreshToken);
    return;
  }

  try {
    await Promise.all([
      SecureStore.setItemAsync('accessToken', accessToken),
      SecureStore.setItemAsync('refreshToken', refreshToken),
    ]);
  } catch (error) {
    await deleteTokens();
    throw error;
  }
}

async function deleteTokens() {
  if (Platform.OS === 'web') {
    sessionStorage.removeItem('accessToken');
    sessionStorage.removeItem('refreshToken');
    return;
  }

  await Promise.all([
    SecureStore.deleteItemAsync('accessToken'),
    SecureStore.deleteItemAsync('refreshToken'),
  ]);
}

async function getTokens(): Promise<StoredTokens> {
  if (Platform.OS === 'web') {
    return {
      accessToken: sessionStorage.getItem('accessToken'),
      refreshToken: sessionStorage.getItem('refreshToken'),
    };
  }

  const [accessToken, refreshToken] = await Promise.all([
    SecureStore.getItemAsync('accessToken'),
    SecureStore.getItemAsync('refreshToken'),
  ]);

  return {
    accessToken,
    refreshToken,
  };
}

interface AuthState extends StoredTokens {
  isAuthenticated: boolean;
  isGuest: boolean;
  enterGuestMode: () => void;
  isLoading: boolean;
  setAuth: (accessToken: string, refreshToken: string) => Promise<void>;
  logout: () => Promise<void>;
  checkSession: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  ...emptyTokens,
  isAuthenticated: false,
  isGuest: false,
  enterGuestMode: () => set({ isGuest: true }),
  isLoading: true,

  setAuth: async (accessToken, refreshToken) => {
    await setTokens(accessToken, refreshToken);
    set({
      accessToken,
      refreshToken,
      isAuthenticated: true,
      isGuest: false,
      isLoading: false,
    });
  },

  logout: async () => {
    try {
      await deleteTokens();
    } finally {
      set({
        ...emptyTokens,
        isAuthenticated: false,
        isGuest: false,
        isLoading: false,
      });
    }
  },

  checkSession: async () => {
    try {
      const tokens = await getTokens();

      if (tokens.accessToken && tokens.refreshToken) {
        set({
          ...tokens,
          isAuthenticated: true,
          isLoading: false,
        });
        return;
      }

      await deleteTokens();
      set({
        ...emptyTokens,
        isAuthenticated: false,
        isLoading: false,
      });
    } catch {
      set({
        ...emptyTokens,
        isAuthenticated: false,
        isLoading: false,
      });
    }
  },
}));

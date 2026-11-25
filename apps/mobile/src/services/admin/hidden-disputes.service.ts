import * as SecureStore from 'expo-secure-store';

const STORAGE_KEY_PREFIX = 'borrow-hub.hidden-disputes.v1';

function storageKey(userId: string) {
  return `${STORAGE_KEY_PREFIX}.${userId}`;
}

async function read(userId: string): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(storageKey(userId));
  if (!raw) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')
      ? parsed
      : [];
  } catch {
    return [];
  }
}

export const HiddenDisputesService = {
  list(userId: string) {
    return read(userId);
  },

  async hide(userId: string, disputeId: string) {
    const current = await read(userId);
    const next = current.includes(disputeId) ? current : [...current, disputeId];
    await SecureStore.setItemAsync(storageKey(userId), JSON.stringify(next));
    return next;
  },
};

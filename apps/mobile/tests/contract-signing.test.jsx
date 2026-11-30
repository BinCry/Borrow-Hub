import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import ContractScreen from '../src/app/rental/[id]/contract';
import { RentalsService } from '../src/services/rentals/rentals.service';
import { apiClient } from '../src/services/api/client';

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ id: 'rental' }), useRouter: () => ({ back: jest.fn(), replace: jest.fn() }) }));
jest.mock('../src/services/rentals/rentals.service', () => ({ RentalsService: { getById: jest.fn(), signContract: jest.fn() } }));
jest.mock('../src/services/api/client', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../src/components/ContractPdfPreview', () => {
  const { Text } = require('react-native');
  return { ContractPdfPreview: ({ onLoad, onError }) => <><Text onPress={onLoad}>PDF rendered</Text><Text onPress={onError}>PDF failed</Text></> };
});
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', EncodingType: { Base64: 'base64' }, writeAsStringAsync: jest.fn(), deleteAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));

let rental;
let currentUser;
let hash;
beforeEach(() => {
  jest.clearAllMocks();
  hash = 'a'.repeat(64); currentUser = 'owner';
  rental = { id: 'rental', ownerId: 'owner', renterId: 'renter', status: 'AWAITING_SIGNATURE',
    contract: { id: 'contract', contractNumber: 'HD-1', contentHash: hash, status: 'PENDING_SIGNATURE', signatures: [] } };
  RentalsService.getById.mockImplementation(async () => structuredClone(rental));
  apiClient.get.mockImplementation(async (url) => url === '/auth/me' ? { data: { id: currentUser } } :
    { data: Uint8Array.from('%PDF-test', (c) => c.charCodeAt(0)).buffer, headers: { 'x-contract-hash': hash } });
  apiClient.post.mockImplementation(async () => {
    rental.contract.signatures.push({ id: 'sig', userId: 'owner', signedAt: '2026-11-29T10:00:00Z' });
    return { data: structuredClone(rental) };
  });
  RentalsService.signContract.mockImplementation(async (id, signatureReference, deviceInfo) =>
    (await apiClient.post(`/rentals/${id}/sign`, { signatureMethod: 'IN_APP', signatureReference, deviceInfo })).data);
});
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  render(<QueryClientProvider client={client}><ContractScreen /></QueryClientProvider>);
  return client;
}
test('requires rendered PDF and consent, signs the viewed hash, and fetches a signed PDF', async () => {
  mount();
  await screen.findByText('PDF rendered');
  fireEvent.press(screen.getByText('Xác nhận ký'));
  expect(apiClient.post).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('PDF rendered'));
  fireEvent.press(screen.getByRole('checkbox'));
  await act(async () => { fireEvent.press(screen.getByText('Xác nhận ký')); });
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/rentals/rental/sign', expect.objectContaining({ signatureReference: hash })));
  await screen.findByText('Bạn đã ký. Đang chờ bên còn lại xác nhận.');
  await waitFor(() => expect(apiClient.get.mock.calls.filter(([url]) => url.endsWith('contract.pdf')).length).toBeGreaterThan(1));
  expect(screen.queryByText('Xác nhận ký')).toBeNull();
});
test.each(['CANCELLED', 'SUPERSEDED', 'DRAFT'])('does not offer signing a %s contract', async (status) => {
  rental.contract.status = status;
  mount(); await screen.findByText('PDF rendered');
  expect(screen.queryByText('Xác nhận ký')).toBeNull();
});
test('does not offer a signature to staff/viewers', async () => {
  currentUser = 'staff'; mount(); await screen.findByText('PDF rendered');
  expect(screen.queryByText('Xác nhận ký')).toBeNull();
});
test('render failure clears consent and prevents signing', async () => {
  mount(); await screen.findByText('PDF rendered');
  fireEvent.press(screen.getByText('PDF rendered')); fireEvent.press(screen.getByRole('checkbox'));
  fireEvent.press(screen.getByText('PDF failed')); fireEvent.press(screen.getByText('Xác nhận ký'));
  expect(apiClient.post).not.toHaveBeenCalled();
});
test('rejects a PDF belonging to a different content hash', async () => {
  hash = 'b'.repeat(64); mount();
  await screen.findByText('Không thể tải hợp đồng. Vui lòng bấm Tải lại.');
  expect(screen.queryByText('PDF rendered')).toBeNull();
  fireEvent.press(screen.getByText('Xác nhận ký'));
  expect(apiClient.post).not.toHaveBeenCalled();
});

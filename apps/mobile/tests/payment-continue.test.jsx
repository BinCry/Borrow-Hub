import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import PaymentScreen from '../src/app/rental/[id]/payment';
import { RentalsService } from '../src/services/rentals/rentals.service';

const mockReplace = jest.fn();
let client;

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'rental' }),
  useRouter: () => ({ back: jest.fn(), replace: mockReplace }),
}));

jest.mock('../src/services/rentals/rentals.service', () => ({
  RentalsService: {
    getById: jest.fn(),
    continueToContract: jest.fn(),
  },
}));

function mountPayment() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <PaymentScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  RentalsService.getById.mockResolvedValue({ id: 'rental', status: 'AWAITING_PAYMENT' });
});

afterEach(() => {
  client?.clear();
});

test('opens the prepared contract after a single press', async () => {
  RentalsService.continueToContract.mockResolvedValue({
    id: 'rental',
    status: 'AWAITING_SIGNATURE',
    contract: { id: 'contract' },
  });
  mountPayment();

  fireEvent.press(await screen.findByRole('button', { name: 'Kiểm tra thanh toán' }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/rental/rental/contract'));
  expect(RentalsService.continueToContract).toHaveBeenCalledTimes(1);
  expect(RentalsService.continueToContract).toHaveBeenCalledWith('rental');
});

test('keeps the current screen when contract preparation fails', async () => {
  RentalsService.continueToContract.mockRejectedValue(new Error('Không thể tạo hợp đồng'));
  mountPayment();

  fireEvent.press(await screen.findByRole('button', { name: 'Kiểm tra thanh toán' }));

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(mockReplace).not.toHaveBeenCalled();
});

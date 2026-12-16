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
    getPaymentIntent: jest.fn(),
    settleSandboxPayment: jest.fn(),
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
  jest.resetAllMocks();
});

afterEach(() => {
  client?.clear();
});

const sepayIntent = {
  status: 'AWAITING_PAYMENT',
  paymentProvider: 'SEPAY',
  isPayable: true,
  amountDue: 100_000,
  qrUrl: 'https://vietqr.app/img?amount=100000&des=BHRENTAL',
  paymentCode: 'BHRENTAL',
  bankAccount: { accountNumber: '0000000000', accountName: 'RentLoop', bankName: 'VCB' },
};

test('shows the rental QR and opens the contract only after SePay confirms payment', async () => {
  RentalsService.getPaymentIntent
    .mockResolvedValueOnce(sepayIntent)
    .mockResolvedValueOnce(sepayIntent)
    .mockResolvedValueOnce({ ...sepayIntent, status: 'AWAITING_SIGNATURE', isPayable: false });
  mountPayment();

  expect(await screen.findByLabelText('Mã QR SePay')).toBeTruthy();
  expect(screen.getByText('Nội dung BHRENTAL')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Kiểm tra thanh toán' }));
  expect(await screen.findByText(/Chưa nhận được giao dịch/)).toBeTruthy();
  expect(mockReplace).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole('button', { name: 'Kiểm tra thanh toán' }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/rental/rental/contract'));
  expect(RentalsService.settleSandboxPayment).not.toHaveBeenCalled();
});

test('records a successful sandbox payment and opens the contract after a single press', async () => {
  RentalsService.getPaymentIntent.mockResolvedValue({ ...sepayIntent, paymentProvider: 'SANDBOX' });
  RentalsService.settleSandboxPayment.mockResolvedValue({
    id: 'rental',
    status: 'AWAITING_SIGNATURE',
    contract: { id: 'contract' },
  });
  mountPayment();

  fireEvent.press(await screen.findByRole('button', { name: 'Kiểm tra thanh toán' }));

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/rental/rental/contract'));
  expect(RentalsService.settleSandboxPayment).toHaveBeenCalledTimes(1);
  expect(RentalsService.settleSandboxPayment).toHaveBeenCalledWith('rental');
});

test('keeps the current screen when contract preparation fails', async () => {
  RentalsService.getPaymentIntent.mockResolvedValue({ ...sepayIntent, paymentProvider: 'SANDBOX' });
  RentalsService.settleSandboxPayment.mockRejectedValue(new Error('Không thể ghi nhận thanh toán'));
  mountPayment();

  fireEvent.press(await screen.findByRole('button', { name: 'Kiểm tra thanh toán' }));

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(mockReplace).not.toHaveBeenCalled();
});

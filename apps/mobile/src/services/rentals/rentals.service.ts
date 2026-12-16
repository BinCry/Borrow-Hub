import { apiClient } from '../api/client';
import { mapAsset } from '../assets/assets.service';
import {
  DeliveryMethod,
  Paginated,
  PaymentIntent,
  Rental,
  RentalContract,
  RentalStatus,
  User,
} from '../../types/domain';

export interface CreateRentalPayload {
  assetId: string;
  startAt: string;
  endAt: string;
  deliveryMethod?: DeliveryMethod;
  message?: string;
}

export interface ReportIssuePayload {
  description: string;
  repairEstimate?: number;
  repairCurrency?: string;
  damageItems?: string[];
  evidenceIds?: string[];
}

type ApiRental = {
  id: string;
  assetId: string;
  ownerId: string;
  renterId: string;
  startAt: string;
  endAt: string;
  rentalFee: number;
  serviceFee: number;
  deliveryFee: number;
  lateFee: number;
  depositAmount: number;
  totalAmount: number;
  currency?: string;
  status: RentalStatus;
  deliveryMethod?: DeliveryMethod | null;
  asset?: Parameters<typeof mapAsset>[0];
  owner?: User;
  renter?: User;
  contract?: RentalContract | null;
  createdAt: string;
  updatedAt: string;
};

function mapRental(rental: ApiRental): Rental {
  return {
    id: rental.id,
    assetId: rental.assetId,
    ownerId: rental.ownerId,
    renterId: rental.renterId,
    startAt: rental.startAt,
    endAt: rental.endAt,
    currency: rental.currency ?? 'VND',
    pricing: {
      rentalFee: rental.rentalFee,
      serviceFee: rental.serviceFee,
      deliveryFee: rental.deliveryFee,
      lateFee: rental.lateFee,
      depositAmount: rental.depositAmount,
      totalAmount: rental.totalAmount,
    },
    status: rental.status,
    deliveryMethod: rental.deliveryMethod ?? null,
    asset: rental.asset ? mapAsset(rental.asset) : undefined,
    owner: rental.owner,
    renter: rental.renter,
    contract: rental.contract ?? null,
    createdAt: rental.createdAt,
    updatedAt: rental.updatedAt,
  };
}

export const RentalsService = {
  async signContract(id: string, signatureReference: string, deviceInfo: string): Promise<Rental> {
    const response = await apiClient.post<ApiRental>(`/rentals/${id}/sign`, {
      signatureMethod: 'IN_APP', signatureReference, deviceInfo,
    });
    return mapRental(response.data);
  },
  async getMyRentals(role: 'renter' | 'owner'): Promise<Paginated<Rental>> {
    const response = await apiClient.get<ApiRental[]>('/rentals/my', {
      params: { role },
    });
    const data = response.data.map(mapRental);

    return {
      data,
      meta: {
        total: data.length,
        page: 1,
        limit: data.length,
        totalPages: data.length ? 1 : 0,
        hasNextPage: false,
      },
    };
  },

  async getById(id: string): Promise<Rental> {
    const response = await apiClient.get<ApiRental>(`/rentals/${id}`);
    return mapRental(response.data);
  },

  async create(payload: CreateRentalPayload): Promise<Rental> {
    const response = await apiClient.post<ApiRental>('/rentals', payload);
    return mapRental(response.data);
  },

  async approve(id: string): Promise<Rental> {
    const response = await apiClient.patch<ApiRental>(`/rentals/${id}/approve`, {});
    return mapRental(response.data);
  },

  async decline(id: string, reason: string): Promise<Rental> {
    const response = await apiClient.patch<ApiRental>(`/rentals/${id}/decline`, {
      reason,
    });
    return mapRental(response.data);
  },

  async cancel(id: string, reason: string): Promise<Rental> {
    const response = await apiClient.post<ApiRental>(`/rentals/${id}/cancel`, {
      reason,
    });
    return mapRental(response.data);
  },

  async getPaymentIntent(id: string): Promise<PaymentIntent> {
    const response = await apiClient.get<PaymentIntent>(
      `/rentals/${id}/payment-intent`,
    );
    return response.data;
  },

  async settleSandboxPayment(id: string): Promise<Rental> {
    const response = await apiClient.post<ApiRental>(`/rentals/${id}/pay`, {});
    return mapRental(response.data);
  },

  async confirmDemoPayment(id: string): Promise<Rental> {
    const response = await apiClient.post<ApiRental>(`/rentals/${id}/pay-demo/confirm`, {});
    return mapRental(response.data);
  },

  async continueToContract(id: string): Promise<Rental> {
    const response = await apiClient.post<ApiRental>(`/rentals/${id}/continue-to-contract`);
    return mapRental(response.data);
  },

  async reportIssue(id: string, payload: ReportIssuePayload): Promise<unknown> {
    const response = await apiClient.post(`/rentals/${id}/report-issue`, payload);
    return response.data;
  },

  async markAssetNotReturned(id: string, description?: string, evidenceIds?: string[]): Promise<unknown> {
    const response = await apiClient.post(`/rentals/${id}/asset-not-returned`, {
      ...(description?.trim() ? { description: description.trim() } : {}),
      ...(evidenceIds?.length ? { evidenceIds } : {}),
    });
    return response.data;
  },

  async uploadEvidence(id: string, payload: {
    fileUrl: string;
    fileKey?: string;
    type?: 'PHOTO' | 'VIDEO' | 'DOCUMENT' | 'REPAIR_QUOTE' | 'OTHER';
    description?: string;
    tag?: string;
  }) {
    const response = await apiClient.post<{ id: string }>(`/rentals/${id}/evidences`, {
      type: payload.type ?? 'PHOTO',
      ...payload,
    });
    return response.data;
  },
};

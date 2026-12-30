import { Price } from '@/src/domain/entities';

export interface PriceLocation {
  latitude: number;
  longitude: number;
  address?: string;
}

export interface PriceEntry extends Omit<Price, 'id'> {
  id: string;
  /** Local acknowledgement; false means retained only for pending photo upload. */
  syncPending?: boolean;
  location?: PriceLocation;
}
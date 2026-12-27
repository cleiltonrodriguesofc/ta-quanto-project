import { SupermarketLocation } from '@/src/domain/entities';

export { SupermarketLocation };

export interface Supermarket {
  id: string | number;
  name: string;
  map_source?: string;
  cityKey?: string;
  cityName?: string;
  stateCode?: string;
  type?: string;
  address?: string;
  location?: SupermarketLocation;
}

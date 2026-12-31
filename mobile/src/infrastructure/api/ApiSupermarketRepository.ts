import { ISupermarketRepository } from '../../domain/repositories/ISupermarketRepository';
import { Supermarket, NewSupermarket } from '../../domain/entities/Supermarket';
import { getActiveRegion } from '@/utils/region';
import { apiClient } from './apiClient';

const fromApi = (s: any): Supermarket => ({ ...s, cityKey: s.city_key || undefined, cityName: s.city_name || undefined,
  stateCode: s.state_code || undefined, municipalityCode: s.municipality_code || undefined, location: s.latitude != null && s.longitude != null ? {latitude:s.latitude,longitude:s.longitude} : undefined });
export class ApiSupermarketRepository implements ISupermarketRepository {
  async getAll(): Promise<Supermarket[]> {
    try {
      const response = await apiClient.get<Supermarket[]>('/api/v1/supermarkets/');
      return response.data.map(fromApi);
    } catch (error) {
      console.error('[ApiSupermarketRepository] Erro ao buscar supermercados:', error);
      return [];
    }
  }

  async add(supermarket: NewSupermarket): Promise<Supermarket> {
    try {
      const city = getActiveRegion();
      const response = await apiClient.post<Supermarket>('/api/v1/supermarkets/', {
        name: supermarket.name, address: supermarket.address, city_name: supermarket.cityName || city?.name,
        state_code: supermarket.stateCode || city?.uf, municipality_code: supermarket.municipalityCode || ((!supermarket.cityName && !supermarket.stateCode) ? city?.ibgeCode : undefined), latitude: supermarket.location?.latitude, longitude: supermarket.location?.longitude
      });
      return fromApi(response.data);
    } catch (error) {
      console.error('[ApiSupermarketRepository] Erro ao adicionar supermercado:', error);
      throw error;
    }
  }

  async getNearest(lat: number, lon: number): Promise<Supermarket | null> {
    try {
      const all = await this.getAll();
      if (all.length === 0) return null;
      const nearest = all.reduce<{ supermarket: Supermarket; dist: number } | null>((acc, s) => {
        if (!s.location) return acc;
        const dist = haversineDistance(lat, lon, s.location.latitude, s.location.longitude);
        if (!acc || dist < acc.dist) return { supermarket: s, dist };
        return acc;
      }, null);
      return nearest?.supermarket ?? null;
    } catch (error) {
      console.error('[ApiSupermarketRepository] Erro ao buscar supermercado mais próximo:', error);
      return null;
    }
  }
}

function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

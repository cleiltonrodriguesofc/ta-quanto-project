import { IPriceRepository } from '../../domain/repositories/IPriceRepository';
import { Price, NewPrice } from '../../domain/entities/Price';
import { readProductPhoto } from '@/utils/productPhoto';
import { apiClient } from './apiClient';

export class ApiPriceRepository implements IPriceRepository {
  private mapToPrice(data: any): Price {
    return {
      id: data.id,
      productName: data.product_name,
      barcode: data.barcode,
      price: data.price,
      supermarket: data.supermarket,
      supermarketId: data.supermarket_id || undefined, cityKey: data.city_key || undefined,
      brand: data.brand,
      imageUrl: data.image_url || data.imageUrl || undefined,
      timestamp: data.created_at,
      userId: data.user_id,
      actorFirstName: data.actor_first_name || undefined, action: data.action || undefined,
      location: (data.latitude && data.longitude) ? {
        latitude: data.latitude,
        longitude: data.longitude
      } : undefined
    };
  }

  async getAll(barcode?: string): Promise<Price[]> {
    if (barcode) {
      const response = await apiClient.get<any[]>(`/api/v1/prices/barcode/${encodeURIComponent(barcode)}`);
      return response.data.map(p => this.mapToPrice(p));
    }
    try {
      const response = await apiClient.get<any[]>('/api/v1/prices/', {
        params: { limit: 100 }
      });
      return response.data.map(p => this.mapToPrice(p));
    } catch (error) {
      console.error('Erro ao buscar preços na API');
      return [];
    }
  }

  // Fetch current quotes from this supermarket, not the latest 100 city-wide reports.
  async getCurrentBySupermarket(name: string, id?: string): Promise<Price[]> {
    const result: Price[] = [];
    const limit = 100;
    for (let offset = 0; ; offset += limit) {
      const response = await apiClient.get<any[]>('/api/v1/prices/current-products', { params: { ...(id ? { supermarket_id: id } : { supermarket: name }), limit, offset } });
      result.push(...response.data.map(p => this.mapToPrice(p)));
      if (response.data.length < limit) return result;
    }
  }

  async getByUser(userId: string): Promise<Price[]> {
    try {
      const response = await apiClient.get<any[]>(`/api/v1/prices/user/${encodeURIComponent(userId)}`);
      return response.data.map(p => this.mapToPrice(p));
    } catch (error) {
      console.error('Erro ao buscar histórico de preços');
      return [];
    }
  }

  async add(price: NewPrice): Promise<Price> {
    try {
      const response = await apiClient.post<any>('/api/v1/prices/', {
        owner_user_id: price.userId,
        client_key: 'id' in price && typeof price.id === 'string' ? price.id : undefined,
        product_name: price.productName || '',
        barcode: price.barcode,
        price: price.price,
        supermarket: price.supermarket,
        supermarket_id: price.supermarketId,
        city_key: price.cityKey,
        brand: price.brand,
        image_url: /^https?:\/\//i.test(price.imageUrl || '') ? price.imageUrl : undefined,
        latitude: price.location?.latitude,
        longitude: price.location?.longitude,
      });
      return this.mapToPrice(response.data);
    } catch (error) {
      console.error('Erro ao registrar preço na API');
      throw error;
    }
  }

  async attachPhoto(priceId: string, uri: string): Promise<Price> {
    const image = await readProductPhoto(uri);
    const response = await apiClient.post(`/api/v1/prices/${encodeURIComponent(priceId)}/photo`, { image }, { timeout: 65000 });
    return this.mapToPrice(response.data);
  }

  async batchUpload(prices: NewPrice[]): Promise<void> {
    const failed: NewPrice[] = [];
    for (const p of prices) {
      try {
        await this.add(p);
      } catch (e) {
        failed.push(p);
      }
    }
    if (failed.length === prices.length && prices.length > 0) {
      throw new Error('Todas as tentativas de upload falharam. Possivelmente offline.');
    }
  }
}

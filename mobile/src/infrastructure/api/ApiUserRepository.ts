import { IUserRepository } from '../../domain/repositories/IUserRepository';
import { User } from '../../domain/entities/User';
import { apiClient } from './apiClient';

interface ProfileResponse {
  id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  joined_date?: string;
  xp: number;
  level: number;
  contributions: number;
  products_contributed?: number;
  supermarkets_contributed?: number;
  saved_amount: number;
  streak_days: number;
  badges?: string[];
  recent_contributions?: {
    id: string; product_name: string; barcode?: string; price: number; supermarket: string; created_at: string;
  }[];
}

export function mapApiProfile(data: ProfileResponse): User {
  return {
    id: data.id,
    displayName: data.name,
    email: data.email,
    avatarId: data.avatar_url || 'avatar1',
    joinedDate: data.joined_date || '',
    points: data.xp || 0,
    level: Math.floor((data.xp || 0) / 50) + 1,
    stats: {
      pricesShared: data.contributions || 0,
      productsContributed: data.products_contributed,
      supermarketsContributed: data.supermarkets_contributed,
      totalSavings: data.saved_amount || 0,
      streakDays: data.streak_days || 0,
      rank: 0,
    },
    settings: { notifications: true, darkMode: false },
    badges: data.badges,
    recentActivity: data.recent_contributions?.map(item => ({
      id: item.id, productName: item.product_name, barcode: item.barcode,
      price: item.price, supermarket: item.supermarket, timestamp: item.created_at, userId: data.id,
    })),
  };
}

export class ApiUserRepository implements IUserRepository {
  async getById(id: string): Promise<User | null> {
    if (!id) return null;
    const response = await apiClient.get<ProfileResponse>('/api/v1/users/me');
    if (response.data.id !== id) throw new Error('Account changed while fetching profile');
    return mapApiProfile(response.data);
  }

  async save(user: User): Promise<void> {
    const response = await apiClient.put<ProfileResponse>('/api/v1/users/me', {
      name: user.displayName,
      avatar_url: user.avatarId,
      expected_user_id: user.id,
    });
    if (response.data.id !== user.id) throw new Error('Account changed while saving profile');
  }

  async uploadAvatar(_userId: string, _localUri: string): Promise<string> {
    throw new Error('Remote avatar upload is not available');
  }
}

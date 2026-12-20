import AsyncStorage from '@react-native-async-storage/async-storage';
import { IUserRepository } from '@/src/domain/repositories';
import { User } from '@/src/domain/entities';

const USER_KEY = 'taquanto_user';
const accountKey = (id: string) => USER_KEY + ':' + id;

export class AsyncStorageUserRepository implements IUserRepository {
  async getById(id: string): Promise<User | null> {
    if (!id) return null;
    try {
      const stored = await AsyncStorage.getItem(accountKey(id));
      const user: User | null = stored ? JSON.parse(stored) : null;
      if (user?.id === id) return user;
      // Migrate a legacy cache only when its owner matches the authenticated account.
      const legacy = await AsyncStorage.getItem(USER_KEY);
      const old: User | null = legacy ? JSON.parse(legacy) : null;
      if (old?.id !== id) return null;
      await this.save(old);
      return old;
    } catch (error) {
      console.error('[AsyncStorageUserRepository] getById error:', error);
      return null;
    }
  }

  async getLocalUser(): Promise<User | null> {
    return null; // Callers must identify the account explicitly.
  }

  async save(user: User): Promise<void> {
    if (!user.id) throw new Error('Profile owner is required');
    await AsyncStorage.setItem(accountKey(user.id), JSON.stringify({ ...user, avatarId: user.avatarId?.startsWith('data:image/jpeg;base64,') ? 'avatar1' : user.avatarId }));
  }

  async uploadAvatar(_userId: string, localUri: string): Promise<string> {
    return localUri;
  }

  async clear(): Promise<void> {
    await AsyncStorage.removeItem(USER_KEY);
  }
}

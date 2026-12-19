import { IUserRepository } from '@/src/domain/repositories';
import { User } from '@/src/domain/entities';

export type ProfileResult = { user: User | null; source: 'server' | 'cache' | 'unavailable' };

export class GetUserProfileUseCase {
  constructor(private remoteUserRepo: IUserRepository, private localUserRepo: IUserRepository) {}

  async executeWithStatus(userId: string): Promise<ProfileResult> {
    if (!userId) return { user: null, source: 'unavailable' };
    try {
      const remoteUser = await this.remoteUserRepo.getById(userId);
      if (remoteUser?.id === userId) {
        try { await this.localUserRepo.save(remoteUser); }
        catch (error) { console.warn('[Profile] Could not update cache:', error); }
        return { user: remoteUser, source: 'server' };
      }
    } catch (error) {
      console.warn('[Profile] Remote unavailable:', error);
    }
    const cached = await this.localUserRepo.getById(userId);
    return cached?.id === userId
      ? { user: cached, source: 'cache' }
      : { user: null, source: 'unavailable' };
  }

  async execute(userId: string): Promise<User | null> {
    return (await this.executeWithStatus(userId)).user;
  }
}

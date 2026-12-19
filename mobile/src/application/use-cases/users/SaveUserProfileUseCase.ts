import { IUserRepository } from '@/src/domain/repositories';
import { User } from '@/src/domain/entities';

export class SaveUserProfileUseCase {
  constructor(private localUserRepo: IUserRepository, private remoteUserRepo: IUserRepository) {}

  async execute(user: User): Promise<void> {
    // Never present an edit as synced when the server did not accept it.
    await this.remoteUserRepo.save(user);
    try { await this.localUserRepo.save(user); }
    catch (error) { console.warn('[Profile] Server saved, cache update failed:', error); }
  }
}

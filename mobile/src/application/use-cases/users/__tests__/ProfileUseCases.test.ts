import { GetUserProfileUseCase } from '../GetUserProfileUseCase';
import { SaveUserProfileUseCase } from '../SaveUserProfileUseCase';
import { IUserRepository } from '@/src/domain/repositories';
import { User } from '@/src/domain/entities';

const makeRepo = (): jest.Mocked<IUserRepository> => ({
  getById: jest.fn(), save: jest.fn(), uploadAvatar: jest.fn(),
});
const user: User = {
  id: 'first', displayName: 'Pessoa', avatarId: 'avatar1', joinedDate: '2026-12-18',
  points: 20, level: 1, stats: { pricesShared: 1, totalSavings: 0, streakDays: 1, rank: 0 },
  settings: { notifications: false, darkMode: false },
};

describe('Profile use cases', () => {
  it('never returns another account on a remote miss', async () => {
    const remote = makeRepo(), local = makeRepo();
    remote.getById.mockResolvedValue(null);
    local.getById.mockResolvedValue(user);
    expect(await new GetUserProfileUseCase(remote, local).executeWithStatus('second')).toEqual({ user: null, source: 'unavailable' });
  });

  it('labels a matching offline profile as cache', async () => {
    const remote = makeRepo(), local = makeRepo();
    remote.getById.mockRejectedValue(new Error('Offline'));
    local.getById.mockResolvedValue(user);
    expect(await new GetUserProfileUseCase(remote, local).executeWithStatus('first')).toEqual({ user, source: 'cache' });
  });

  it('does not claim a failed remote edit was saved', async () => {
    const remote = makeRepo(), local = makeRepo();
    remote.save.mockRejectedValue(new Error('Offline'));
    await expect(new SaveUserProfileUseCase(local, remote).execute(user)).rejects.toThrow('Offline');
    expect(local.save).not.toHaveBeenCalled();
  });
});

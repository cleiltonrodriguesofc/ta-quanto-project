import AsyncStorage from '@react-native-async-storage/async-storage';
import { AsyncStorageUserRepository } from '../AsyncStorageUserRepository';

jest.mock('@react-native-async-storage/async-storage');
const storage = jest.mocked(AsyncStorage);

describe('account profile cache', () => {
  beforeEach(() => jest.clearAllMocks());
  it('refuses to return a legacy cache owned by another user', async () => {
    storage.getItem.mockImplementation(async key => key === 'taquanto_user' ? JSON.stringify({ id: 'other' }) : null);
    expect(await new AsyncStorageUserRepository().getById('current')).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
  });
  it('migrates same-owner cache to an account-specific key', async () => {
    storage.getItem.mockImplementation(async key => key === 'taquanto_user' ? JSON.stringify({ id: 'current', displayName: 'Name' }) : null);
    expect(await new AsyncStorageUserRepository().getById('current')).toMatchObject({ id: 'current' });
    expect(storage.setItem).toHaveBeenCalledWith('taquanto_user:current', expect.any(String));
  });
});

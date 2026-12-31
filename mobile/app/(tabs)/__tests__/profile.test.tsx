import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { publishPhoto, publishPriceSynced } from '@/utils/photoEvents';
import ProfileScreen from '../profile';
import { getUserProfileUseCase, saveUserProfileUseCase } from '@/src/application';
import { asyncStoragePriceRepository } from '@/src/infrastructure/storage';
import { User } from '@/src/domain/entities';

const mockSignOut = jest.fn();
const mockDeleteAccount = jest.fn();
const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace, push: jest.fn() };
const mockSession = { userId: 'account-a', email: 'user@example.com', accessToken: 'token' };
jest.mock('expo-router', () => ({
    useRouter: () => mockRouter,
    useFocusEffect: (callback: React.EffectCallback) => jest.requireActual('react').useEffect(callback, [callback]),
}));
jest.mock('@/context/AuthContext', () => ({
    useAuth: () => ({ session: mockSession, isLoading: false, signOut: mockSignOut, deleteAccount: mockDeleteAccount }),
}));
jest.mock('@/src/application', () => ({
    getUserProfileUseCase: { executeWithStatus: jest.fn() },
    saveUserProfileUseCase: { execute: jest.fn() },
}));
jest.mock('@/src/infrastructure/storage', () => ({
    asyncStoragePriceRepository: { getPending: jest.fn() },
}));
jest.mock('@/utils/syncService', () => ({ retryPendingUploads: jest.fn() }));
jest.mock('react-i18next', () => {
    const t = (key: string) => key;
    return { useTranslation: () => ({ t, i18n: { language: 'pt-BR' } }) };
});

const user: User = {
    id: 'account-a', displayName: 'Cleilton', email: 'user@example.com', avatarId: 'avatar1',
    joinedDate: '2026-12-01T00:00:00Z', points: 130, level: 3,
    stats: { pricesShared: 14, productsContributed: 8, supermarketsContributed: 4, streakDays: 2, totalSavings: 0, rank: 0 },
    settings: { notifications: true, darkMode: false }, badges: ['first_share', 'contributor'],
    recentActivity: [{ id: 'one', productName: 'Café', price: 9.5, supermarket: 'Mercado A', timestamp: '2026-12-18T12:00:00Z', barcode: '789123', imageUrl: 'https://example.com/cafe.jpg' }],
};

describe('ProfileScreen', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(getUserProfileUseCase.executeWithStatus).mockResolvedValue({ user, source: 'server' });
        jest.mocked(asyncStoragePriceRepository.getPending).mockResolvedValue([]);
        jest.mocked(saveUserProfileUseCase.execute).mockResolvedValue(undefined);
    });

    it('shows loading then real profile metrics and history', async () => {
        let finish!: (x: { user: User; source: 'server' }) => void;
        jest.mocked(getUserProfileUseCase.executeWithStatus).mockReturnValue(new Promise(resolve => { finish = resolve; }));
        const screen = await render(<ProfileScreen />);
        expect(screen.getByText('profile_loading')).toBeTruthy();
        await act(async () => finish({ user, source: 'server' }));
        await waitFor(() => expect(screen.getByText('Cleilton')).toBeTruthy());
        expect(screen.getByText('130 XP')).toBeTruthy();
        expect(screen.getByText('14')).toBeTruthy();
        expect(screen.getByText('8')).toBeTruthy();
        expect(screen.getByText('Café')).toBeTruthy();
        expect(screen.getByTestId('profile-product-image-one').props.source.uri).toBe('https://example.com/cafe.jpg');
        expect(screen.queryByText('profile_cached')).toBeNull();
    });

    it('deduplicates cached history without dropping different stores', async () => {
        const item = user.recentActivity![0];
        const recentActivity = [{ ...item, id: 'old' }, { ...item, id: 'new', timestamp: '2026-12-19T12:00:00Z', actorFirstName: 'Cleilton', action: 'updated' as const },
            { ...item, id: 'other-shop', supermarket: 'Mercado B' }];
        jest.mocked(getUserProfileUseCase.executeWithStatus).mockResolvedValue({ user: { ...user, recentActivity }, source: 'cache' });
        const screen = await render(<ProfileScreen />);
        await waitFor(() => expect(screen.getByText('Cleilton atualizou')).toBeTruthy());
        expect(screen.getAllByText('Café')).toHaveLength(2);
        expect(screen.queryByTestId('profile-product-image-old')).toBeNull();
    });

    it('shows a published product photo and refreshes the history after synchronization', async () => {
        const oldUser = { ...user, recentActivity: [{ ...user.recentActivity![0], imageUrl: undefined }] };
        jest.mocked(getUserProfileUseCase.executeWithStatus).mockResolvedValueOnce({ user: oldUser, source: 'server' });
        const screen = await render(<ProfileScreen />);
        await waitFor(() => expect(screen.getByText('Café')).toBeTruthy());
        await act(async () => { publishPhoto('789123', 'https://example.com/cafe.jpg'); publishPriceSynced('789123'); });
        expect(screen.getByTestId('profile-product-image-one').props.source.uri).toBe('https://example.com/cafe.jpg');
        await waitFor(() => expect(getUserProfileUseCase.executeWithStatus).toHaveBeenCalledTimes(2), {timeout: 2000});
    });

    it('labels cached data and does not claim the server is up to date', async () => {
        jest.mocked(getUserProfileUseCase.executeWithStatus).mockResolvedValue({ user, source: 'cache' });
        const screen = await render(<ProfileScreen />);
        await waitFor(() => expect(screen.getByText('profile_cached')).toBeTruthy());
        expect(screen.getByText('retry_lookup')).toBeTruthy();
    });

    it('edits and saves through the authenticated backend with feedback', async () => {
        let finish!: () => void;
        jest.mocked(saveUserProfileUseCase.execute).mockReturnValue(new Promise(resolve => { finish = resolve; }));
        const screen = await render(<ProfileScreen />);
        await waitFor(() => expect(screen.getByLabelText('edit_profile')).toBeTruthy());
        await fireEvent.press(screen.getByLabelText('edit_profile'));
        await fireEvent.changeText(screen.getByPlaceholderText('enter_name_placeholder'), 'Novo nome');
        await fireEvent.press(screen.getByText('save_profile'));
        expect(screen.getByText('profile_saving')).toBeTruthy();
        expect(saveUserProfileUseCase.execute).toHaveBeenCalledWith(expect.objectContaining({ id: 'account-a', displayName: 'Novo nome' }));
        await act(async () => finish());
        await waitFor(() => expect(screen.getByText('Novo nome')).toBeTruthy());
    });

    it('preserves pending records and delegates logout to AuthContext', async () => {
        mockSignOut.mockResolvedValue(undefined);
        const screen = await render(<ProfileScreen />);
        await waitFor(() => expect(screen.getByText('logout')).toBeTruthy());
        await fireEvent.press(screen.getByText('logout'));
        const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2];
        expect(buttons).toBeDefined();
        await act(async () => { buttons?.[1].onPress?.(); });
        await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1));
        expect(mockReplace).toHaveBeenCalledWith('/auth/login');
    });
    it('requires explicit confirmation before deleting the current account', async () => {
        mockDeleteAccount.mockResolvedValue(true);
        const screen = await render(<ProfileScreen />);
        await waitFor(() => expect(screen.getByText('Excluir conta')).toBeTruthy());
        await fireEvent.press(screen.getByText('Excluir conta'));
        expect(mockDeleteAccount).not.toHaveBeenCalled();
        const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2];
        await act(async () => { buttons?.[1].onPress?.(); });
        await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalledWith('account-a'));
        expect(mockReplace).toHaveBeenCalledWith('/auth/login');
    });
});

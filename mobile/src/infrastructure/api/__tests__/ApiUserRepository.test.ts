import { mapApiProfile } from '../ApiUserRepository';

jest.mock('../apiClient', () => ({ apiClient: {} }));

it('maps national product photos and tolerates older profile responses without images', () => {
    const profile = mapApiProfile({
        id: 'user', name: 'User', email: 'user@example.com', avatar_url: null,
        level: 1, xp: 0, contributions: 2, saved_amount: 0, streak_days: 1,
        recent_contributions: [
            { id: 'one', product_name: 'Arroz', barcode: '12345', price: 9, supermarket: 'Loja A', created_at: '2026-12-30T00:00:00Z', image_url: 'https://example.com/arroz.jpg' },
            { id: 'two', product_name: 'Café', barcode: '23456', price: 7, supermarket: 'Loja B', created_at: '2026-12-30T00:00:00Z' },
        ],
    });
    expect(profile.recentActivity?.[0]).toMatchObject({ barcode: '12345', imageUrl: 'https://example.com/arroz.jpg', userId: 'user' });
    expect(profile.recentActivity?.[1].imageUrl).toBeUndefined();
});


import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import ShopScreen from '../(tabs)/shop';
import { useSupermarketSession } from '@/context/SupermarketContext';
import { getProductsBySupermarketName } from '@/utils/supermarketService';
import * as basketService from '@/utils/basketService';


// Mock Dependencies
const mockPush = jest.fn();

jest.mock('expo-router', () => ({
    useRouter: () => ({
        push: mockPush,
        replace: jest.fn(),
        back: jest.fn(),
    }),
    useFocusEffect: (callback: React.EffectCallback) => jest.requireActual('react').useEffect(callback, [callback]),
}));

jest.mock('react-i18next', () => {
    const t = (key: string) => key;
    const stableTranslation = { t };
    return {
        useTranslation: () => stableTranslation,
    };
});

jest.mock('@/context/AuthContext', () => {
    const stableSession = { userId: 'test-user-id', email: 'test@example.com', accessToken: 'mock-token' };
    return {
        useAuth: () => ({
            session: stableSession,
        }),
    };
});

jest.mock('@/context/SupermarketContext', () => ({
    useSupermarketSession: jest.fn(),
    BasketItem: {}, // Mock type if needed, but usually just interfaces
}));

jest.mock('@/utils/basketService');
jest.mock('@/utils/supermarketService');

jest.mock('@/components/SupermarketSelector', () => {
    const { Text } = jest.requireActual('react-native');
    return {
        SupermarketSelector: ({ onSelect }: { onSelect: (name: string) => void }) => (
            <Text onPress={() => onSelect('Mercado Novo')}>Mercado Novo</Text>
        ),
    };
});

// Mock Modal
jest.mock('react-native', () => {
    const RN = jest.requireActual('react-native');
    const MockModal = ({ visible, children }: any) => {
        return visible ? children : null;
    };
    MockModal.displayName = 'Modal';
    RN.Modal = MockModal;
    return RN;
});

// Mock Alert
jest.spyOn(Alert, 'alert');

const mockUseSupermarketSession = useSupermarketSession as jest.Mock;
const mockBasketService = basketService as jest.Mocked<typeof basketService>;

describe('ShopScreen - Saved Lists Management', () => {
    jest.setTimeout(30000);
    
    const mockSetShopMode = jest.fn();
    const mockAddToBasket = jest.fn();
    const mockClearBasket = jest.fn();
    const mockSetSelectedSupermarket = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();

        // Default Context State
        mockUseSupermarketSession.mockReturnValue({
            basket: [],
            removeFromBasket: jest.fn(),
            updateBasketQuantity: jest.fn(),
            setBasketQuantity: jest.fn(),
            clearBasket: mockClearBasket,
            basketTotal: 0,
            isShopMode: true,
            setShopMode: mockSetShopMode,
            selectedSupermarket: 'Test Market',
            setSelectedSupermarket: mockSetSelectedSupermarket,
            addToBasket: mockAddToBasket,
            replaceBasket: jest.fn(),
        });

        // Mock console.log to verify logging requirements
        jest.spyOn(console, 'log').mockImplementation(() => { });
        jest.spyOn(console, 'error').mockImplementation(() => { });
    });

    it('switches supermarkets, opens barcode registration and lets the shopper choose a quantity', async () => {
        const product = {
            id: 'new-price', barcode: '7891000325858', productName: 'Café',
            supermarket: 'Mercado Novo', price: 12, timestamp: '2026-12-16T12:00:00Z',
        };
        jest.mocked(getProductsBySupermarketName).mockResolvedValue([product]);
        const screen = await render(<ShopScreen />);

        await fireEvent.press(screen.getByText('Test Market · change_supermarket'));
        expect(screen.getByText('where_shopping')).toBeTruthy();
        await fireEvent.press(screen.getByText('Mercado Novo'));
        expect(mockSetSelectedSupermarket).toHaveBeenCalledWith('Mercado Novo');

        mockUseSupermarketSession.mockReturnValue({
            ...mockUseSupermarketSession(), selectedSupermarket: 'Mercado Novo',
        });
        await screen.rerender(<ShopScreen />);
        expect(await screen.findByText('Café')).toBeTruthy();
        expect(getProductsBySupermarketName).toHaveBeenLastCalledWith('Mercado Novo');
        await fireEvent.press(screen.getByText('register_store_product'));
        expect(mockPush).toHaveBeenCalledWith({
            pathname: '/scan', params: { shopSupermarket: 'Mercado Novo' },
        });
        expect(mockAddToBasket).not.toHaveBeenCalled();

        await fireEvent.press(screen.getByLabelText('increase_quantity'));
        await fireEvent.press(screen.getByLabelText('add_to_basket'));
        expect(mockAddToBasket).toHaveBeenCalledWith(expect.objectContaining({
            productName: 'Café', supermarket: 'Mercado Novo', quantity: 2,
        }));
    });

    const savedListsMock = [
        {
            id: 'list-1',
            userId: 'test-user-id',
            name: 'Monthly Shopping',
            itemCount: 5,
            totalAmount: 150.00,
            createdAt: new Date().toISOString(),
            supermarket: 'Test Market'
        },
        {
            id: 'list-2',
            userId: 'test-user-id',
            name: 'Weekend BBQ',
            itemCount: 3,
            totalAmount: 85.50,
            createdAt: new Date().toISOString(),
            supermarket: 'Test Market'
        }
    ];

    it('Scenario 1: Check Logs (Fetching Saved Lists)', async () => {
        mockBasketService.fetchUserBaskets.mockResolvedValue(savedListsMock);

        const { getByTestId, findByText } = await render(<ShopScreen />);

        // Navigate to Saved Lists
        await fireEvent.press(getByTestId('btn-saved-lists'));

        await waitFor(() => {
            expect(mockBasketService.fetchUserBaskets).toHaveBeenCalledWith('test-user-id');
        });

        // Use findByText to wait for the element to appear (async)
        expect(await findByText('Monthly Shopping')).toBeTruthy();
        expect(await findByText('Weekend BBQ')).toBeTruthy();
    });

    it('Scenario 2: Rename a List', async () => {
        mockBasketService.fetchUserBaskets.mockResolvedValue(savedListsMock);
        mockBasketService.renameBasketInSupabase.mockResolvedValue({ success: true });

        const { getByTestId, findByText, findByTestId } = await render(<ShopScreen />);

        // Navigate
        await fireEvent.press(getByTestId('btn-saved-lists'));
        await findByText('Monthly Shopping');

        // Press Rename on first list
        const renameBtn = await findByTestId('btn-rename-list-list-1');
        await fireEvent.press(renameBtn);

        // Check modal
        const input = await findByTestId('input-rename-list');
        // Wait for modal transition/state update just in case, though usually synchronous in RN tests without animation mocks
        await fireEvent.changeText(input, 'Monthly Shopping Updated');

        // Save
        await fireEvent.press(await findByTestId('btn-confirm-rename-list'));

        await waitFor(() => {
            expect(mockBasketService.renameBasketInSupabase).toHaveBeenCalledWith(
                'test-user-id',
                'list-1',
                'Monthly Shopping Updated'
            );
            // Should fetch lists again
            expect(mockBasketService.fetchUserBaskets).toHaveBeenCalledTimes(2); // Once for load, once after rename
        });
    });

    it('Scenario 3: Delete a List', async () => {
        mockBasketService.fetchUserBaskets.mockResolvedValue(savedListsMock);
        mockBasketService.deleteBasketFromSupabase.mockResolvedValue({ success: true });

        // Mock Alert to auto-confirm
        (Alert.alert as jest.Mock).mockImplementation((title, message, buttons) => {
            // execute the confirm button onPress
            if (buttons && buttons.length >= 2) {
                buttons[1].onPress();
            }
        });

        const { getByTestId, findByText, findByTestId } = await render(<ShopScreen />);

        await fireEvent.press(getByTestId('btn-saved-lists'));
        await findByText('Monthly Shopping');

        // Press Delete
        const deleteBtn = await findByTestId('btn-delete-list-list-1');
        await fireEvent.press(deleteBtn);

        await waitFor(() => {
            expect(mockBasketService.deleteBasketFromSupabase).toHaveBeenCalledWith('test-user-id', 'list-1');
            expect(console.log).toHaveBeenCalledWith('[Shop] List deleted:', 'list-1');
            expect(mockBasketService.fetchUserBaskets).toHaveBeenCalledTimes(2);
        });
    });

    it('Scenario 4: Load a List', async () => {
        mockBasketService.fetchUserBaskets.mockResolvedValue(savedListsMock);
        mockBasketService.fetchBasketItems.mockResolvedValue([
            { id: 'item-1', basketId: 'list-1', barcode: '111', productName: 'Item 1', price: 10, quantity: 2, imageUrl: '' },
            { id: 'item-2', basketId: 'list-1', barcode: '222', productName: 'Item 2', price: 20, quantity: 1, imageUrl: '' }
        ]);

        // Mock Alert to auto-confirm load
        (Alert.alert as jest.Mock).mockImplementation((title, message, buttons) => {
            if (buttons && buttons.length >= 2) {
                buttons[1].onPress();
            }
        });

        const { getByTestId, findByText, findByTestId } = await render(<ShopScreen />);

        await fireEvent.press(getByTestId('btn-saved-lists'));
        await findByText('Monthly Shopping');

        // Press Load
        const loadBtn = await findByTestId('btn-load-list-list-1');
        await fireEvent.press(loadBtn);

        await waitFor(() => {
            expect(mockBasketService.fetchBasketItems).toHaveBeenCalledWith('list-1');
            expect(mockUseSupermarketSession().replaceBasket).toHaveBeenCalledWith(expect.arrayContaining([
                expect.objectContaining({ productName: 'Item 1', quantity: 2 }),
                expect.objectContaining({ productName: 'Item 2', quantity: 1 })
            ]));
        });
    });

});

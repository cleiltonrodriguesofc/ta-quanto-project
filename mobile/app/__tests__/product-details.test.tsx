import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import ProductDetailsScreen from '../product/[barcode]';
import * as storage from '@/utils/storage';
import { Product } from '@/src/domain/entities';

const mockPush = jest.fn();
const mockBarcode = '7891032014621';

jest.mock('expo-router', () => ({
    useRouter: () => ({ push: mockPush, back: jest.fn() }),
    useLocalSearchParams: () => ({ barcode: mockBarcode, fromBasket: 'true' }),
    useFocusEffect: (callback: () => void | (() => void)) => {
        const React = jest.requireActual('react');
        React.useEffect(callback, [callback]);
    },
}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }));
jest.mock('@/utils/storage');
jest.mock('@/context/AuthContext', () => ({
    useAuth: () => ({ session: { userId: 'test-user-id' } }),
}));
jest.mock('@/context/SupermarketContext', () => ({
    useSupermarketSession: () => ({ selectedSupermarket: 'Mercado', addToBasket: jest.fn() }),
}));

const mockStorage = storage as jest.Mocked<typeof storage>;

describe('ProductDetailsScreen registration action', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockStorage.getLocalPrices.mockResolvedValue([]);
        mockStorage.refreshPricesByBarcode.mockResolvedValue([]);
        mockStorage.getProductByBarcode.mockResolvedValue(null);
    });

    it('offers registration after an unknown barcode lookup completes', async () => {
        const screen = await render(<ProductDetailsScreen />);

        await waitFor(() => expect(screen.getByText('register_product')).toBeTruthy());
        expect(screen.getByText('unknown_product_registration_hint')).toBeTruthy();
        expect(screen.getByText(mockBarcode)).toBeTruthy();
        await fireEvent.press(screen.getByText('register_product'));

        expect(mockPush).toHaveBeenCalledWith({
            pathname: '/register',
            params: expect.objectContaining({
                barcode: mockBarcode,
                fromBasket: 'true',
                fromProduct: 'true',
            }),
        });
    });

    it('does not label the product unknown or show registration while lookup is pending', async () => {
        let finishLookup!: (product: Product | null) => void;
        mockStorage.getProductByBarcode.mockReturnValue(new Promise(resolve => {
            finishLookup = resolve;
        }));
        const screen = await render(<ProductDetailsScreen />);

        expect(screen.getByText('looking_up_product')).toBeTruthy();
        expect(screen.queryByText('unknown_product')).toBeNull();
        expect(screen.queryByText('register_product')).toBeNull();

        await act(async () => {
            finishLookup(null);
        });
        await waitFor(() => expect(screen.getByText('register_product')).toBeTruthy());
    });

    it('keeps the normal add-price action when the catalog identifies the product', async () => {
        mockStorage.getProductByBarcode.mockResolvedValue({
            barcode: mockBarcode,
            name: 'Café',
            createdAt: new Date().toISOString(),
        });
        const screen = await render(<ProductDetailsScreen />);

        await waitFor(() => expect(screen.getByText('Café')).toBeTruthy());
        expect(screen.queryByText('register_product')).toBeNull();
        expect(screen.getByLabelText('add_price')).toBeTruthy();
    });

    it('does not show unknown-product registration if the price history identifies it', async () => {
        mockStorage.refreshPricesByBarcode.mockResolvedValue([{
            id: 'price-1',
            barcode: mockBarcode,
            productName: 'Café',
            supermarket: 'Mercado',
            price: 12.5,
            timestamp: new Date().toISOString(),
        }]);
        const screen = await render(<ProductDetailsScreen />);

        await waitFor(() => expect(screen.getByText('Café')).toBeTruthy());
        expect(screen.queryByText('register_product')).toBeNull();
        expect(screen.getByLabelText('add_price')).toBeTruthy();
    });

    it('allows manual registration even if metadata lookup fails', async () => {
        mockStorage.getProductByBarcode.mockRejectedValue(new Error('Offline'));
        const screen = await render(<ProductDetailsScreen />);

        await waitFor(() => expect(screen.getByText('register_product')).toBeTruthy());
        expect(screen.getByText('unknown_product_registration_hint')).toBeTruthy();
    });
});

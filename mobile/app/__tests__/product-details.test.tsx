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

const foundProduct: Product = {
    barcode: mockBarcode, name: 'Café', createdAt: new Date().toISOString(),
};
const existingPrice = {
    id: 'price-1', barcode: mockBarcode, productName: 'Café', supermarket: 'Mercado',
    price: 12.5, timestamp: '2025-01-01T12:00:00.000Z',
};

describe('ProductDetailsScreen registration and feedback', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockStorage.getLocalPrices.mockResolvedValue([]);
        mockStorage.refreshPricesByBarcode.mockResolvedValue([]);
        mockStorage.getProductByBarcode.mockResolvedValue(null);
    });

    it('allows another account to confirm today', async () => {
        mockStorage.refreshPricesByBarcode.mockResolvedValue([{ ...existingPrice, userId: 'other', timestamp: new Date().toISOString() }]);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByText('confirm_and_add')).toBeTruthy());
    });

    it('keeps basket and corrections available after reporting today', async () => {
        const today = new Date().toISOString();
        mockStorage.refreshPricesByBarcode.mockResolvedValue([
            { ...existingPrice, userId: 'other', timestamp: today },
            { ...existingPrice, id: 'mine', userId: 'test-user-id', timestamp: today },
        ]);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByText('own_price_today')).toBeTruthy());
        expect(screen.queryByText('confirm_and_add')).toBeNull();
        expect(screen.getByText('edit_store_price')).toBeTruthy();
        await fireEvent.press(screen.getByText('add_to_basket'));
        expect(mockStorage.savePriceEntry).not.toHaveBeenCalled();
    });

    it('waits for every lookup before requesting product and price registration', async () => {
        let finishLookup!: (product: Product | null) => void;
        let finishPrices!: (prices: typeof existingPrice[]) => void;
        mockStorage.getProductByBarcode.mockReturnValue(new Promise(resolve => { finishLookup = resolve; }));
        mockStorage.refreshPricesByBarcode.mockReturnValue(new Promise(resolve => { finishPrices = resolve; }));
        const screen = await render(<ProductDetailsScreen />);

        expect(screen.getByText('searching_catalog_and_prices')).toBeTruthy();
        expect(screen.queryByText('unknown_product')).toBeNull();
        expect(screen.queryByText('register_product_and_price')).toBeNull();
        expect(screen.queryByText('register_price')).toBeNull();
        await act(async () => finishLookup(null));
        expect(screen.getByText('searching_registered_prices')).toBeTruthy();
        expect(screen.queryByText('register_product_and_price')).toBeNull();
        await act(async () => finishPrices([]));
        await waitFor(() => expect(screen.getByText('register_product_and_price')).toBeTruthy());
        expect(screen.getByText('unknown_product')).toBeTruthy();
        expect(screen.getByText('unknown_product_registration_hint')).toBeTruthy();
        expect(screen.queryByText(mockBarcode)).toBeNull();

        await fireEvent.press(screen.getByText('register_product_and_price'));
        expect(mockPush).toHaveBeenCalledWith({
            pathname: '/register',
            params: expect.objectContaining({
                barcode: mockBarcode, fromBasket: 'true', fromProduct: 'true',
                lookupComplete: 'true', registrationKind: 'product_and_price', productName: undefined,
            }),
        });
    });

    it('waits for prices when the product is identified, then shows the explicit price button', async () => {
        let finishPrices!: (prices: typeof existingPrice[]) => void;
        mockStorage.getProductByBarcode.mockResolvedValue(foundProduct);
        mockStorage.refreshPricesByBarcode.mockReturnValue(new Promise(resolve => { finishPrices = resolve; }));
        const screen = await render(<ProductDetailsScreen />);

        expect(screen.getByText('Café')).toBeTruthy();
        expect(screen.getByText('searching_registered_prices')).toBeTruthy();
        expect(screen.queryByText('register_price')).toBeNull();
        expect(screen.queryByLabelText('add_price')).toBeNull();
        expect(screen.queryByText('add_price')).toBeNull();
        await act(async () => finishPrices([]));
        await waitFor(() => expect(screen.getByText('add_price')).toBeTruthy());
        expect(screen.queryByText('register_product_and_price')).toBeNull();
        expect(screen.getByText('no_price_registration_hint')).toBeTruthy();
        expect(screen.queryByText('no_prices_recorded')).toBeNull();
        expect(screen.queryByText('supermarket_prices')).toBeNull();
        await fireEvent.press(screen.getByText('add_price'));
        expect(mockPush).toHaveBeenCalledWith({
            pathname: '/register',
            params: expect.objectContaining({
                barcode: mockBarcode, productName: 'Café', registrationKind: 'price', lookupComplete: 'true',
            }),
        });
    });

    it('continues looking up the product when the price search finishes first', async () => {
        let finishLookup!: (product: Product | null) => void;
        mockStorage.getProductByBarcode.mockReturnValue(new Promise(resolve => { finishLookup = resolve; }));
        const screen = await render(<ProductDetailsScreen />);
        expect(screen.getByText('searching_product_sources')).toBeTruthy();
        expect(screen.queryByText('register_product_and_price')).toBeNull();
        expect(screen.queryByText('no_prices_recorded')).toBeNull();
        await act(async () => finishLookup(foundProduct));
        await waitFor(() => expect(screen.getByText('add_price')).toBeTruthy());
    });

    it.each(['Produto Desconhecido', 'Unknown Product', mockBarcode])(
        'requests product and price registration if only a placeholder name %s is returned',
        async placeholder => {
            mockStorage.getProductByBarcode.mockResolvedValue({ ...foundProduct, name: placeholder });
            mockStorage.refreshPricesByBarcode.mockResolvedValue([{ ...existingPrice, productName: placeholder }]);
            const screen = await render(<ProductDetailsScreen />);
            await waitFor(() => expect(screen.getByText('register_product_and_price')).toBeTruthy());
            expect(screen.queryByText('register_price')).toBeNull();
        }
    );

    it('uses the catalog name instead of a placeholder in price history and retains price actions', async () => {
        mockStorage.getProductByBarcode.mockResolvedValue(foundProduct);
        mockStorage.refreshPricesByBarcode.mockResolvedValue([{ ...existingPrice, productName: 'Produto Desconhecido' }]);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByLabelText('add_price')).toBeTruthy());
        expect(screen.getByText('Café')).toBeTruthy();
        expect(screen.queryByText('register_product_and_price')).toBeNull();
        expect(screen.queryByText('register_price')).toBeNull();
    });

    it('does not ask to register the product when price history identifies it', async () => {
        mockStorage.refreshPricesByBarcode.mockResolvedValue([existingPrice]);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByLabelText('add_price')).toBeTruthy());
        expect(screen.getByText('Café')).toBeTruthy();
        expect(screen.queryByText('register_product_and_price')).toBeNull();
        expect(screen.queryByText('register_price')).toBeNull();
        expect(screen.getByText('verify_price')).toBeTruthy();
    });

    it('offers price registration when only other stores have prices', async () => {
        mockStorage.getProductByBarcode.mockResolvedValue(foundProduct);
        mockStorage.refreshPricesByBarcode.mockResolvedValue([{ ...existingPrice, supermarket: 'Outro mercado' }]);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByText('add_price')).toBeTruthy());
        expect(screen.getByText('no_price_for_store_hint')).toBeTruthy();
        expect(screen.getByText('supermarket_prices')).toBeTruthy();
        expect(screen.getAllByText('Outro mercado').length).toBeGreaterThan(0);
        expect(screen.queryByText('register_product_and_price')).toBeNull();
    });

    it('shows error and retry rather than claiming a failed product lookup was a definitive miss', async () => {
        mockStorage.getProductByBarcode.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(foundProduct);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByText('product_lookup_incomplete')).toBeTruthy());
        expect(screen.queryByText('unknown_product')).toBeNull();
        expect(screen.getByText('register_product_and_price')).toBeTruthy();
        await fireEvent.press(screen.getByText('retry_lookup'));
        await waitFor(() => expect(screen.getByText('add_price')).toBeTruthy());
        expect(mockStorage.getProductByBarcode).toHaveBeenCalledTimes(2);
    });

    it('indicates price refresh failure instead of claiming there are no prices', async () => {
        mockStorage.getProductByBarcode.mockResolvedValue(foundProduct);
        mockStorage.refreshPricesByBarcode.mockRejectedValue(new Error('Offline'));
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByText('prices_unavailable')).toBeTruthy());
        expect(screen.getByText('retry_lookup')).toBeTruthy();
        expect(screen.queryByText('no_prices_recorded')).toBeNull();
        expect(screen.getByText('price_lookup_manual_hint')).toBeTruthy();
        expect(screen.getByText('register_price')).toBeTruthy();
        expect(screen.queryByText('no_price_registration_hint')).toBeNull();
    });

    it('shows saving feedback and hides price actions while confirmation is pending', async () => {
        mockStorage.getProductByBarcode.mockResolvedValue(foundProduct);
        mockStorage.refreshPricesByBarcode.mockResolvedValue([existingPrice]);
        let completeSave!: (price: typeof existingPrice) => void;
        mockStorage.savePriceEntry.mockReturnValue(new Promise(resolve => { completeSave = resolve; }));
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByText('confirm_and_add')).toBeTruthy());
        await fireEvent.press(screen.getByText('confirm_and_add'));
        expect(screen.getByText('saving_price')).toBeTruthy();
        expect(screen.queryByText('confirm_and_add')).toBeNull();
        expect(screen.queryByLabelText('add_price')).toBeNull();
        await act(async () => completeSave(existingPrice));
        await waitFor(() => expect(screen.queryByText('saving_price')).toBeNull());
        expect(mockStorage.savePriceEntry).toHaveBeenCalledTimes(1);
    });
});

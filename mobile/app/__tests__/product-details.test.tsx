import React from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import ProductDetailsScreen from '../product/[barcode]';
import * as storage from '@/utils/storage';
import { Product } from '@/src/domain/entities';
import { brl } from '@/utils/brasil';

const mockPush = jest.fn();
const mockBarcode = '7891032014621';
let mockSelectedStore: string | undefined = 'Mercado';
let mockFromBasket = 'true';

jest.mock('expo-router', () => ({
    useRouter: () => ({ push: mockPush, back: jest.fn() }),
    useLocalSearchParams: () => ({ barcode: mockBarcode, fromBasket: mockFromBasket }),
    useFocusEffect: (callback: () => void | (() => void)) => {
        const React = jest.requireActual('react');
        React.useEffect(callback, [callback]);
    },
}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }));
jest.mock('@/utils/storage');
jest.mock('@/src/infrastructure/api/apiClient', () => ({ apiClient: { post: jest.fn(async () => ({data: {}})) } }));
jest.mock('@/context/AuthContext', () => ({
    useAuth: () => ({ session: { userId: 'test-user-id' } }),
}));
jest.mock('@/context/SupermarketContext', () => ({
    useSupermarketSession: () => ({ selectedSupermarket: mockSelectedStore, addToBasket: jest.fn() }),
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
        mockSelectedStore = 'Mercado';
        mockFromBasket = 'true';
        mockStorage.getLocalPrices.mockResolvedValue([]);
        mockStorage.refreshPricesByBarcode.mockResolvedValue([]);
        mockStorage.getProductByBarcode.mockResolvedValue(null);
    });

    it('renders a retained local photo and the shared price as one supermarket quote', async () => {
        mockSelectedStore = 'Other store';
        const sameStore = {...existingPrice, supermarket:'Supermercado União', supermarketId:'market-uuid', cityKey:'xapuri:AC'};
        const legacy = {...sameStore, id:'price_local', supermarketId:undefined, userId:'test-user-id',
            syncPending:false, imageUrl:'file:///photo.jpg', timestamp:'2026-12-30T12:00:00Z'};
        mockStorage.getLocalPrices.mockResolvedValue([legacy]);
        mockStorage.refreshPricesByBarcode.mockResolvedValue([sameStore]);
        mockStorage.getProductByBarcode.mockResolvedValue(foundProduct);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByTestId('supermarket-price-price-1')).toBeTruthy());
        expect(screen.queryByTestId('supermarket-price-price_local')).toBeNull();
        expect(screen.getByText('Foto pendente · tentar enviar')).toBeTruthy();
    });

    it('allows another account to confirm today and identifies the actual previous actor', async () => {
        mockStorage.refreshPricesByBarcode.mockResolvedValue([{ ...existingPrice, userId: 'other', actorFirstName: 'Damires', action: 'confirmed', timestamp: new Date().toISOString() }]);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByText('confirm_and_add')).toBeTruthy());
        expect(screen.getByText(/Damires confirmou/)).toBeTruthy();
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
        expect(screen.getByText('is_price_unchanged')).toBeTruthy();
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


    it('highlights the latest price at the shopping store, lists other stores only and preserves the full comparison', async () => {
        mockSelectedStore = ' mercado ';
        mockStorage.refreshPricesByBarcode.mockResolvedValue([
            { ...existingPrice, id: 'old', price: 10, timestamp: '2024-01-01T12:00:00.000Z' },
            existingPrice,
            { ...existingPrice, id: 'other', supermarket: 'Outro mercado', price: 17.5 },
        ]);

        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByTestId('current-supermarket-price-card')).toBeTruthy());
        const card = within(screen.getByTestId('current-supermarket-price-card'));
        expect(card.getByText('Mercado')).toBeTruthy();
        expect(card.getByText('price_at_current_store')).toBeTruthy();
        expect(card.getByText(brl(12.5))).toBeTruthy();
        expect(card.getByText('confirm_and_add')).toBeTruthy();
        expect(card.getByText('change_current_price')).toBeTruthy();
        expect(screen.queryByTestId('supermarket-price-price-1')).toBeNull();
        expect(screen.queryByTestId('supermarket-price-old')).toBeNull();
        expect(within(screen.getByTestId('supermarket-price-other')).getByText(brl(17.5))).toBeTruthy();
        expect(screen.getByText('other_supermarket_prices')).toBeTruthy();
        expect(screen.getByText(brl(15))).toBeTruthy(); // average includes the shopping store
        await fireEvent.press(card.getByText('change_current_price'));
        expect(mockPush).toHaveBeenCalledWith({
            pathname: '/register',
            params: expect.objectContaining({ initialStore: 'Mercado', registrationKind: 'price' }),
        });
    });

    it('does not show an empty-price message or comparison heading when the shopping store is the only price', async () => {
        mockStorage.refreshPricesByBarcode.mockResolvedValue([existingPrice]);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByTestId('current-supermarket-price-card')).toBeTruthy());
        expect(within(screen.getByTestId('current-supermarket-price-card')).getByText(brl(12.5))).toBeTruthy();
        expect(screen.queryByText('no_prices_recorded')).toBeNull();
        expect(screen.queryByText('supermarket_prices')).toBeNull();
        expect(screen.queryByText('other_supermarket_prices')).toBeNull();
        expect(screen.queryByTestId('supermarket-price-price-1')).toBeNull();
    });

    it('keeps all supermarket prices in the comparison when no shopping store is selected', async () => {
        mockSelectedStore = undefined;
        mockFromBasket = 'false';
        mockStorage.refreshPricesByBarcode.mockResolvedValue([
            existingPrice,
            { ...existingPrice, id: 'other', supermarket: 'Outro mercado', price: 17.5 },
        ]);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByTestId('supermarket-price-price-1')).toBeTruthy());
        expect(screen.getByTestId('supermarket-price-other')).toBeTruthy();
        expect(screen.getByText('supermarket_prices')).toBeTruthy();
        expect(screen.queryByTestId('current-supermarket-price-card')).toBeNull();
        await fireEvent.press(screen.getByTestId('supermarket-price-other'));
        const card = within(screen.getByTestId('selected-price-verification-card'));
        expect(card.getByText('Outro mercado')).toBeTruthy();
        expect(card.getByText('yes')).toBeTruthy();
    });

    it('shows the prominent price even after the user already reported today', async () => {
        mockFromBasket = 'false';
        mockStorage.refreshPricesByBarcode.mockResolvedValue([
            { ...existingPrice, userId: 'test-user-id', timestamp: new Date().toISOString() },
        ]);
        const screen = await render(<ProductDetailsScreen />);
        await waitFor(() => expect(screen.getByTestId('current-supermarket-price-card')).toBeTruthy());
        const card = within(screen.getByTestId('current-supermarket-price-card'));
        expect(card.getByText(brl(12.5))).toBeTruthy();
        expect(card.getByText('own_price_today')).toBeTruthy();
        expect(card.getByText('edit_store_price')).toBeTruthy();
        expect(card.queryByText('confirm_current_price')).toBeNull();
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

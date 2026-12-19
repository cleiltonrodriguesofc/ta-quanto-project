import React from 'react';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import RegisterScreen from '../register';
import { SupermarketProvider } from '@/context/SupermarketContext';
import * as storage from '@/utils/storage';


jest.mock('@/utils/productPhoto', () => ({
  prepareProductPhoto: jest.fn(async (asset) => ({ uri: asset.uri, base64: asset.base64 })),
}));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///photo.jpg', base64: 'abcd' }] })),
}));
jest.mock('@/src/infrastructure/api/apiClient', () => ({
  apiClient: { post: jest.fn(async () => ({ data: { name: 'Extrato de tomate 300 g' } })) },
}));

// Mock dependencies
jest.mock('@/utils/storage');
jest.mock('expo-location');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));


// Mock expo-router
const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: mockBack,
    canGoBack: () => true,
  }),
  useLocalSearchParams: jest.fn(() => ({ barcode: '123456' })),
}));

// Mock AuthContext
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    session: { userId: 'test-user-id', email: 'test@example.com', accessToken: 'mock-token' },
    isAdmin: false,
  }),
}));

// Mock SupermarketSelector to behave like a TextInput for testing
jest.mock('@/components/SupermarketSelector', () => {
  const { TextInput } = jest.requireActual('react-native');
  return {
    SupermarketSelector: ({ onSelect, selectedSupermarket }: any) => (
      <TextInput
        testID="supermarket-selector"
        placeholder="e.g., LocalMart, SuperSave"
        value={selectedSupermarket}
        onChangeText={onSelect}
      />
    ),
  };
});

const mockStorage = storage as jest.Mocked<typeof storage>;
const mockUseLocalSearchParams = jest.requireMock('expo-router').useLocalSearchParams as jest.Mock;

const mockAlert = Alert.alert as jest.Mock;

describe('RegisterScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseLocalSearchParams.mockReturnValue({ barcode: '123456' });
    if (mockStorage.getProductByBarcode) {
      mockStorage.getProductByBarcode.mockResolvedValue(null);
    }
  });

  it('suggests a name after a catalog miss and waits for user review', async () => {
    mockUseLocalSearchParams.mockReturnValue({barcode: '123456', lookupComplete: 'true', registrationKind: 'product_and_price'});
    const screen = await render(<SupermarketProvider><RegisterScreen /></SupermarketProvider>);
    await fireEvent.press(screen.getByText('take_photo'));
    await waitFor(() => expect(screen.getByDisplayValue('Extrato de tomate 300 g')).toBeTruthy());
    expect(mockStorage.savePriceEntry).not.toHaveBeenCalled();
  });

  it('should render register form correctly', async () => {
    const { getByText, getByPlaceholderText } = await render(
      <SupermarketProvider>
        <RegisterScreen />
      </SupermarketProvider>
    );

    expect(getByText('register_product_and_price')).toBeTruthy();
    expect(getByText('product_name *')).toBeTruthy();
    expect(getByPlaceholderText('Ex.: Café torrado 500 g')).toBeTruthy();
    expect(getByPlaceholderText('R$ 0,00')).toBeTruthy();
    expect(getByPlaceholderText('e.g., LocalMart, SuperSave')).toBeTruthy();
    expect(getByText('save')).toBeTruthy();
  });

  it('hides the scanned barcode without filling a placeholder product name', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      barcode: '7891032014621', fromProduct: 'true', productName: 'Produto Desconhecido',
    });
    mockStorage.getProductByBarcode.mockResolvedValue({
      barcode: '7891032014621', name: 'Unknown Product', createdAt: new Date().toISOString(),
    });
    const form = await render(
      <SupermarketProvider>
        <RegisterScreen />
      </SupermarketProvider>
    );
    expect(form.queryByPlaceholderText('789...')).toBeNull();
    expect(form.getByPlaceholderText('Ex.: Café torrado 500 g').props.value).toBe('');
  });

  it('skips another lookup when the product details search is complete and prefills known product information', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      barcode: '7891032014621', fromProduct: 'true', productName: 'Café',
      registrationKind: 'price', lookupComplete: 'true',
    });
    const form = await render(<SupermarketProvider><RegisterScreen /></SupermarketProvider>);
    expect(form.getByText('register_price')).toBeTruthy();
    expect(form.getByLabelText('Tá Quanto aí?')).toBeTruthy();
    const input = form.getByPlaceholderText('R$ 0,00');
    expect(input.props.autoFocus).toBe(true);
    expect(input.props.keyboardType).toBe('number-pad');
    expect(input.props.returnKeyType).toBe('done');
    expect(input.props.showSoftInputOnFocus).not.toBe(false);
    await fireEvent.changeText(input, '499');
    expect(form.getByDisplayValue('R$ 4,99')).toBeTruthy();
    await fireEvent(form.getByDisplayValue('R$ 4,99'), 'submitEditing');
    expect(form.queryByText('1')).toBeNull();
    expect(form.getByTestId('save-footer')).toBeTruthy();
    expect(form.getByText('Foto do produto (opcional)')).toBeTruthy();
    await fireEvent.press(form.getByText('take_photo'));
    await waitFor(() => expect(form.getByLabelText('Trocar foto do produto')).toBeTruthy());
    expect(jest.requireMock('@/src/infrastructure/api/apiClient').apiClient.post).not.toHaveBeenCalled();
    expect(form.queryByPlaceholderText('Ex.: Café torrado 500 g')).toBeNull();
    expect(form.queryByPlaceholderText('Ex.: Melitta')).toBeNull();
    expect(form.getByText('Café')).toBeTruthy();
    expect(mockStorage.getProductByBarcode).not.toHaveBeenCalled();
  });

  it('shows searching feedback for a direct barcode scan and only enables saving after lookup', async () => {
    let completeLookup!: (product: null) => void;
    mockStorage.getProductByBarcode.mockReturnValue(new Promise(resolve => { completeLookup = resolve; }));
    const form = await render(<SupermarketProvider><RegisterScreen /></SupermarketProvider>);
    expect(form.getByText('searching_product_sources')).toBeTruthy();
    await fireEvent.press(form.getByText('save'));
    expect(mockStorage.savePriceEntry).not.toHaveBeenCalled();
    await act(async () => completeLookup(null));
    await waitFor(() => expect(form.queryByText('searching_product_sources')).toBeNull());
    expect(form.getByText('register_product_and_price')).toBeTruthy();
  });

  it('shows saving text until a price is durably saved and reports the correct result', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      barcode: '7891032014621', fromProduct: 'true', productName: 'Café',
      registrationKind: 'price', lookupComplete: 'true',
    });
    const savedPrice = {
      id: 'price-1', barcode: '7891032014621', productName: 'Café',
      price: 12.50, supermarket: 'LocalMart', timestamp: new Date().toISOString(),
    };
    let completeSave!: (price: typeof savedPrice) => void;
    mockStorage.savePriceEntry.mockReturnValue(new Promise(resolve => { completeSave = resolve; }));
    const form = await render(<SupermarketProvider><RegisterScreen /></SupermarketProvider>);
    await fireEvent.changeText(form.getByPlaceholderText('R$ 0,00'), '12,50');
    await fireEvent.changeText(form.getByPlaceholderText('e.g., LocalMart, SuperSave'), 'LocalMart');
    await fireEvent.press(form.getByText('save'));
    expect(form.getByText('saving_price')).toBeTruthy();
    expect(form.queryByText('save')).toBeNull();
    await act(async () => completeSave(savedPrice));
    await waitFor(() => expect(form.getByText('Salvo com sucesso.')).toBeTruthy());
    expect(form.queryByText('saving_price')).toBeNull();
    expect(mockStorage.savePriceEntry).toHaveBeenCalledTimes(1);
  });

  it('shows saving feedback for a newly identified-by-user product and price', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      barcode: '7891032014621', fromProduct: 'true',
      registrationKind: 'product_and_price', lookupComplete: 'true',
    });
    const savedPrice = {
      id: 'price-2', barcode: '7891032014621', productName: 'Café',
      price: 12.50, supermarket: 'LocalMart', timestamp: new Date().toISOString(),
    };
    let completeSave!: (price: typeof savedPrice) => void;
    mockStorage.savePriceEntry.mockReturnValue(new Promise(resolve => { completeSave = resolve; }));
    const form = await render(<SupermarketProvider><RegisterScreen /></SupermarketProvider>);
    await fireEvent.changeText(form.getByPlaceholderText('Ex.: Café torrado 500 g'), 'Café');
    await fireEvent.changeText(form.getByPlaceholderText('R$ 0,00'), '12,50');
    await fireEvent.changeText(form.getByPlaceholderText('e.g., LocalMart, SuperSave'), 'LocalMart');
    await fireEvent.press(form.getByText('save'));
    expect(form.getByText('saving_product_and_price')).toBeTruthy();
    await act(async () => completeSave(savedPrice));
    await waitFor(() => expect(form.getByText('Salvo com sucesso.')).toBeTruthy());
  });

  it('should show validation error for empty required fields', async () => {
    const { getByText } = await render(
      <SupermarketProvider>
        <RegisterScreen />
      </SupermarketProvider>
    );

    await fireEvent.press(getByText('save'));

    await waitFor(() => {
      expect(mockAlert).toHaveBeenCalledWith(
        'missing_info',
        'fill_required'
      );
    });
  });

  it('should save price entry successfully', async () => {
    mockStorage.savePriceEntry.mockResolvedValue({
      id: 'mock-id',
      productName: 'Test Product',
      barcode: '123456',
      price: 4.99,
      supermarket: 'LocalMart',
      timestamp: new Date().toISOString(),
    });

    const { getByPlaceholderText, getByText } = await render(
      <SupermarketProvider>
        <RegisterScreen />
      </SupermarketProvider>
    );

    await fireEvent.changeText(getByPlaceholderText('Ex.: Café torrado 500 g'), 'Milk 1L');
    await fireEvent.changeText(getByPlaceholderText('R$ 0,00'), '4.99');
    await fireEvent.changeText(getByPlaceholderText('e.g., LocalMart, SuperSave'), 'LocalMart');

    await fireEvent.press(getByText('save'));

    await waitFor(() => {
      expect(mockStorage.savePriceEntry).toHaveBeenCalledWith({
        productName: 'Milk 1L',
        price: 4.99,
        supermarket: 'LocalMart',
        barcode: '123456',
        brand: '',
        imageUrl: '',
        timestamp: expect.any(String),
        location: undefined,
      });
    });

    await waitFor(() => {
      expect(getByText('Salvo com sucesso.')).toBeTruthy();
    });
  });

  it('allows manual registration when the barcode is entered', async () => {
    mockUseLocalSearchParams.mockReturnValue({});
    mockStorage.savePriceEntry.mockResolvedValue({
      id: 'manual-id',
      productName: 'Milk 1L',
      barcode: '789123',
      price: 4.99,
      supermarket: 'LocalMart',
      timestamp: new Date().toISOString(),
    });

    const { getByPlaceholderText, getByText } = await render(
      <SupermarketProvider>
        <RegisterScreen />
      </SupermarketProvider>
    );

    await fireEvent.changeText(getByPlaceholderText('Ex.: Café torrado 500 g'), 'Milk 1L');
    await fireEvent.changeText(getByPlaceholderText('789...'), '789123');
    await fireEvent.changeText(getByPlaceholderText('R$ 0,00'), '4,99');
    await fireEvent.changeText(getByPlaceholderText('e.g., LocalMart, SuperSave'), 'LocalMart');
    await fireEvent.press(getByText('save'));

    await waitFor(() => {
      expect(mockStorage.savePriceEntry).toHaveBeenCalledWith(expect.objectContaining({
        productName: 'Milk 1L',
        barcode: '789123',
        price: 4.99,
        supermarket: 'LocalMart',
      }));
    });
  });

  it.each(['0', '-1', '1e3', '4,999', 'abc'])('rejects invalid price %s before saving', async (input) => {
    const { getByPlaceholderText, getByText } = await render(
      <SupermarketProvider>
        <RegisterScreen />
      </SupermarketProvider>
    );

    await fireEvent.changeText(getByPlaceholderText('Ex.: Café torrado 500 g'), 'Milk 1L');
    await fireEvent.changeText(getByPlaceholderText('R$ 0,00'), input);
    await fireEvent.changeText(getByPlaceholderText('e.g., LocalMart, SuperSave'), 'LocalMart');
    await fireEvent.press(getByText('save'));

    await waitFor(() => {
      expect(mockAlert).toHaveBeenCalledWith('invalid_price', 'enter_valid_price');
    });
    expect(mockStorage.savePriceEntry).not.toHaveBeenCalled();
  });

  it('saves a price for the selected store and returns to its list', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      barcode: '7891000325858', shopSupermarket: 'Mercado Novo', fromBasket: 'true',
    });
    const form = await render(
      <SupermarketProvider>
        <RegisterScreen />
      </SupermarketProvider>
    );
    expect(form.queryByTestId('supermarket-selector')).toBeNull();
    expect(form.getByText('Mercado Novo')).toBeTruthy();
    await fireEvent.changeText(form.getByPlaceholderText('Ex.: Café torrado 500 g'), 'Café');
    await fireEvent.changeText(form.getByPlaceholderText('R$ 0,00'), '12,50');
    await fireEvent.press(form.getByText('save'));

    await waitFor(() => {
      expect(mockStorage.savePriceEntry).toHaveBeenCalledWith(expect.objectContaining({
        barcode: '7891000325858', productName: 'Café', supermarket: 'Mercado Novo', price: 12.5,
      }));
      expect(form.getByText('Salvo com sucesso.')).toBeTruthy();
    });
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1), { timeout: 2500 });
  });

  /*
    it('should handle location addition', async () => {
      const mockLocationData = {
        coords: {
          latitude: -23.5505,
          longitude: -46.6333,
        },
      };
      mockExpoLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
      mockExpoLocation.getCurrentPositionAsync.mockResolvedValue(mockLocationData as any);
  
      const { getByText } = await render(
        <SupermarketProvider>
          <RegisterScreen />
        </SupermarketProvider>
      );
  
      await fireEvent.press(getByText('add_location'));
  
      await waitFor(() => {
        expect(mockExpoLocation.getCurrentPositionAsync).toHaveBeenCalled();
      });
  
      await waitFor(() => {
        expect(getByText('location_added')).toBeTruthy();
      });
    });
  */

  it('should handle save error', async () => {
    mockStorage.savePriceEntry.mockRejectedValue(new Error('Save failed'));

    const { getByPlaceholderText, getByText } = await render(
      <SupermarketProvider>
        <RegisterScreen />
      </SupermarketProvider>
    );

    await fireEvent.changeText(getByPlaceholderText('Ex.: Café torrado 500 g'), 'Milk 1L');
    await fireEvent.changeText(getByPlaceholderText('R$ 0,00'), '4.99');
    await fireEvent.changeText(getByPlaceholderText('e.g., LocalMart, SuperSave'), 'LocalMart');

    await fireEvent.press(getByText('save'));

    await waitFor(() => {
      expect(mockAlert).toHaveBeenCalledWith(
        'error',
        'error'
      );
    });
  });
});

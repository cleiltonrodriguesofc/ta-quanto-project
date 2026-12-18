import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import RegisterScreen from '../register';
import { SupermarketProvider } from '@/context/SupermarketContext';
import * as storage from '@/utils/storage';


// Mock dependencies
jest.mock('@/utils/storage');
jest.mock('expo-location');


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

  it('should render register form correctly', async () => {
    const { getByText, getByPlaceholderText } = await render(
      <SupermarketProvider>
        <RegisterScreen />
      </SupermarketProvider>
    );

    expect(getByText('register_price')).toBeTruthy();
    expect(getByText('product_name *')).toBeTruthy();
    expect(getByPlaceholderText('e.g., Coca-Cola 2L')).toBeTruthy();
    expect(getByPlaceholderText('789...')).toBeTruthy();
    expect(getByPlaceholderText('0.00')).toBeTruthy();
    expect(getByPlaceholderText('e.g., LocalMart, SuperSave')).toBeTruthy();
    expect(getByText('save')).toBeTruthy();
  });

  it('prefills and locks the scanned barcode without filling a placeholder product name', async () => {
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
    expect(form.getByPlaceholderText('789...').props.value).toBe('7891032014621');
    expect(form.getByPlaceholderText('789...').props.editable).toBe(false);
    expect(form.getByPlaceholderText('e.g., Coca-Cola 2L').props.value).toBe('');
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

    await fireEvent.changeText(getByPlaceholderText('e.g., Coca-Cola 2L'), 'Milk 1L');
    await fireEvent.changeText(getByPlaceholderText('0.00'), '4.99');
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
      expect(mockAlert).toHaveBeenCalledWith(
        'success',
        'product_registered',
        expect.any(Array)
      );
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

    await fireEvent.changeText(getByPlaceholderText('e.g., Coca-Cola 2L'), 'Milk 1L');
    await fireEvent.changeText(getByPlaceholderText('789...'), '789123');
    await fireEvent.changeText(getByPlaceholderText('0.00'), '4,99');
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

    await fireEvent.changeText(getByPlaceholderText('e.g., Coca-Cola 2L'), 'Milk 1L');
    await fireEvent.changeText(getByPlaceholderText('0.00'), input);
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
    await fireEvent.changeText(form.getByPlaceholderText('e.g., Coca-Cola 2L'), 'Café');
    await fireEvent.changeText(form.getByPlaceholderText('0.00'), '12,50');
    await fireEvent.press(form.getByText('save'));

    await waitFor(() => {
      expect(mockStorage.savePriceEntry).toHaveBeenCalledWith(expect.objectContaining({
        barcode: '7891000325858', productName: 'Café', supermarket: 'Mercado Novo', price: 12.5,
      }));
      expect(mockBack).toHaveBeenCalledTimes(1);
    });
    expect(mockAlert).not.toHaveBeenCalled();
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

    await fireEvent.changeText(getByPlaceholderText('e.g., Coca-Cola 2L'), 'Milk 1L');
    await fireEvent.changeText(getByPlaceholderText('0.00'), '4.99');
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

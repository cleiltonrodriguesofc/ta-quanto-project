import React from 'react';
import { render, waitFor, fireEvent, act, within } from '@testing-library/react-native';
import HomeScreen from '../index';
import * as storage from '@/utils/storage';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { PriceEntry } from '@/types/price';
import { SupermarketProvider } from '@/context/SupermarketContext';

// Mock dependencies
jest.mock('@/utils/storage');
jest.mock('@/src/infrastructure/api/apiClient', () => ({ apiClient: { get: jest.fn() } }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ session: { userId: 'test-user' } }) }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    const React = jest.requireActual('react');
    React.useEffect(callback, [callback]);
  },
}));
jest.mock('react-native', () => ({
  ...jest.requireActual('react-native'),
  Alert: {
    alert: jest.fn(),
  },
}));

const mockStorage = storage as jest.Mocked<typeof storage>;
const mockGetStats = apiClient.get as jest.Mock;
// We need to access the router mock to check calls
const mockRouter = { push: jest.fn() };
(jest.requireMock('expo-router') as any).useRouter = () => mockRouter;

const mockPrices: PriceEntry[] = [
  {
    id: '1',
    productName: 'Milk 1L',
    price: 4.99,
    supermarket: 'LocalMart',
    timestamp: '2024-01-01T10:00:00.000Z',
    location: {
      latitude: -23.5505,
      longitude: -46.6333,
      address: 'São Paulo, SP',
    },
    barcode: '123'
  },
  {
    id: '2',
    productName: 'Bread Loaf',
    price: 2.50,
    supermarket: 'SuperSave',
    timestamp: '2024-01-01T09:00:00.000Z',
    barcode: '456'
  },
];

describe('HomeScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouter.push.mockClear();
    mockGetStats.mockResolvedValue({ data: { prices_count: 0, potential_savings: 0 } });
  });

  const renderHomeScreen = async () => render(
    <SupermarketProvider>
      <HomeScreen />
    </SupermarketProvider>
  );

  it('should render home screen correctly', async () => {
    mockStorage.getStoredPrices.mockResolvedValue([]);

    const screen = await renderHomeScreen();
    const { getByText } = screen;

    expect(getByText('Tá Quanto aí?')).toBeTruthy();
    // Keep the blue title outside the scroll area so it stays attached to the selector bar.
    expect(within(screen.getByTestId('home-scroll-content')).queryByText('Tá Quanto aí?')).toBeNull();
    expect(getByText('home_welcome')).toBeTruthy();

    await waitFor(() => {
      expect(getByText('recent_prices')).toBeTruthy();
    });
  });

  it('opens the existing scanner from the prominent button', async () => {
    mockStorage.getStoredPrices.mockResolvedValue([]);
    const screen = await renderHomeScreen();
    await fireEvent.press(screen.getByText('scan_product'));
    expect(mockRouter.push).toHaveBeenCalledWith('/scan');
  });

  it('shows loading feedback instead of an empty state before prices arrive', async () => {
    let complete!: (prices: PriceEntry[]) => void;
    mockStorage.getStoredPrices.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const screen = await renderHomeScreen();
    expect(screen.getByText('loading')).toBeTruthy();
    expect(screen.queryByText('no_products_found')).toBeNull();
    await act(async () => complete(mockPrices));
    expect(screen.queryByText('loading')).toBeNull();
    expect(screen.getByText('Milk 1L')).toBeTruthy();
  });

  it('should display correct statistics', async () => {
    mockStorage.getStoredPrices.mockResolvedValue(mockPrices);
    mockGetStats.mockResolvedValue({ data: { prices_count: 1250, potential_savings: 42.50 } });

    const { getByText } = await renderHomeScreen();

    await waitFor(() => {
      expect(getByText('R$ 42,50')).toBeTruthy();
      expect(getByText('potential_savings')).toBeTruthy();
      expect(getByText('1.250')).toBeTruthy();
      expect(getByText('prices_shared')).toBeTruthy();
      expect(mockGetStats).toHaveBeenCalledWith('/api/v1/prices/stats');
    });
  });

  it('should show correct empty state when no prices exist', async () => {
    mockStorage.getStoredPrices.mockResolvedValue([]);

    const { getByText } = await renderHomeScreen();

    await waitFor(() => {
      expect(getByText('no_products_found')).toBeTruthy();
    });
  });

  it('should handle storage error gracefully', async () => {
    // Suppress console.error for this test as it expects an error
    const spy = jest.spyOn(console, 'error').mockImplementation(() => { });

    mockStorage.getStoredPrices.mockRejectedValue(new Error('Storage error'));
    mockGetStats.mockRejectedValue(new Error('API offline'));

    const screen = await renderHomeScreen();

    await waitFor(() => {
      expect(screen.getByText('home_prices_unavailable')).toBeTruthy();
      expect(screen.getByText('home_stats_unavailable')).toBeTruthy();
      expect(screen.getAllByText('—')).toHaveLength(2);
      expect(screen.queryByText('no_products_found')).toBeNull();
    });

    spy.mockRestore();
  });

  it('shows the latest report per product and store without changing the price count', async () => {
    mockStorage.getStoredPrices.mockResolvedValue([
      { ...mockPrices[0], id: 'older', timestamp: '2024-01-01T08:00:00Z', price: 4.50 },
      ...mockPrices,
      { ...mockPrices[0], id: 'latest', timestamp: '2024-01-02T10:00:00Z', price: 5.25 },
      { ...mockPrices[1], id: 'third', barcode: '789', productName: 'Rice', price: 8.00 },
    ]);
    mockGetStats.mockResolvedValue({ data: { prices_count: 500, potential_savings: 12 } });
    const screen = await renderHomeScreen();
    await waitFor(() => {
      expect(screen.getAllByText('Milk 1L')).toHaveLength(1);
      expect(screen.getByText('R$ 5,25')).toBeTruthy();
      expect(screen.getByText('Bread Loaf')).toBeTruthy();
      expect(screen.getByText('Rice')).toBeTruthy();
      expect(screen.getByText('500')).toBeTruthy();
      expect(screen.queryByText('R$ 4,50')).toBeNull();
    });
  });

  it('shows up to five latest shared prices from the API, including other stores and users', async () => {
    mockStorage.getStoredPrices.mockResolvedValue(mockPrices);
    const reports = Array.from({ length: 6 }, (_, i) => ({
      id: `remote-${i}`,
      product_name: i < 2 ? 'Community Milk' : `Community product ${i}`,
      barcode: i < 2 ? '111' : `barcode-${i}`,
      supermarket: `Market ${i}`,
      price: 10 + i,
      created_at: `2024-01-02T0${9 - i}:00:00Z`,
      user_id: null,
    }));
    mockGetStats.mockImplementation((path: string) => Promise.resolve({
      data: path.endsWith('/recent-products') ? reports : { prices_count: 100, potential_savings: 10 },
    }));
    const screen = await renderHomeScreen();
    await waitFor(() => {
      expect(screen.getAllByText('Community Milk')).toHaveLength(2);
      expect(screen.getByText('Market 0')).toBeTruthy();
      expect(screen.getByText('Market 1')).toBeTruthy();
      expect(screen.getByText('Community product 4')).toBeTruthy();
      expect(screen.queryByText('Community product 5')).toBeNull();
      expect(screen.queryByText('Milk 1L')).toBeNull();
    });
  });

  it('limits the offline fallback to five quotes and keeps different stores', async () => {
    mockStorage.getStoredPrices.mockResolvedValue([
      ...Array.from({ length: 6 }, (_, i) => ({
        ...mockPrices[0], id: `offline-${i}`, supermarket: `Market ${i}`,
        timestamp: `2024-01-02T0${9 - i}:00:00Z`, price: 10 + i,
      })),
      { ...mockPrices[0], id: 'duplicate', supermarket: 'Market 0', timestamp: '2024-01-01T09:00:00Z' },
    ]);
    const screen = await renderHomeScreen();
    await waitFor(() => {
      expect(screen.getAllByText('Milk 1L')).toHaveLength(5);
      expect(screen.getAllByText('Market 0')).toHaveLength(1);
      expect(screen.getByText('Market 4')).toBeTruthy();
      expect(screen.queryByText('Market 5')).toBeNull();
    });
  });

  it('keeps cached recent products available while server statistics load', async () => {
    mockStorage.getStoredPrices.mockResolvedValue(mockPrices);
    let complete!: (value: unknown) => void;
    mockGetStats.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const screen = await renderHomeScreen();
    await waitFor(() => expect(screen.getByText('Milk 1L')).toBeTruthy());
    expect(screen.getByText('home_stats_loading')).toBeTruthy();
    expect(screen.getAllByText('—')).toHaveLength(2);
    await act(async () => complete({ data: { prices_count: 900, potential_savings: 11 } }));
    expect(screen.getByText('900')).toBeTruthy();
    expect(screen.getByText('R$ 11,00')).toBeTruthy();
  });

  it('does not present local cached prices as server totals when offline', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockStorage.getStoredPrices.mockResolvedValue(mockPrices);
    mockGetStats.mockRejectedValue(new Error('Offline'));
    const screen = await renderHomeScreen();
    await waitFor(() => {
      expect(screen.getByText('home_stats_unavailable')).toBeTruthy();
      expect(screen.getByText('Milk 1L')).toBeTruthy();
      expect(screen.getAllByText('—')).toHaveLength(2);
    });
    spy.mockRestore();
  });
});
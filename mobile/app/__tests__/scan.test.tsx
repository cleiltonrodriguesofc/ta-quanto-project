import { fireEvent, render } from '@testing-library/react-native';
import ScanScreen from '../scan';

const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace }),
  useFocusEffect: jest.fn(),
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ shopSupermarket: 'Mercado Novo' }),
}));

jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [{ granted: false }, jest.fn()],
}));

jest.mock('@/components/SupermarketSessionModal', () => ({
  SupermarketSessionModal: () => null,
}));

it('uses a typed barcode to open registration for the shopping supermarket', async () => {
  const screen = await render(<ScanScreen />);
  await fireEvent.press(screen.getByText('type_barcode'));
  await fireEvent.changeText(screen.getByLabelText('barcode_label'), '7891000325858');
  await fireEvent.press(screen.getByText('find_barcode_product'));

  expect(mockReplace).toHaveBeenCalledWith({
    pathname: '/register',
    params: { barcode: '7891000325858', shopSupermarket: 'Mercado Novo' },
  });
});

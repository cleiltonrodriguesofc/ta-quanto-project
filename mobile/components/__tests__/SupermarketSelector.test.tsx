import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { SupermarketSelector } from '../SupermarketSelector';

const markets = [
  { id:'a', name:'Supermercado 4S', cityKey:'xapuri:AC', address:'Rua A' },
  { id:'b', name:'Supermercado União', cityKey:'xapuri:AC', address:'Rua B' },
];
jest.mock('@/hooks/useSupermarkets', () => ({
  useSupermarkets: () => ({ supermarkets: markets, isLoading:false, addSupermarket:jest.fn() })
}));

it('opens the header selector and changes the active supermarket', async () => {
  const onSelect = jest.fn();
  const view = await render(<SupermarketSelector variant="header" selectedSupermarket="Supermercado 4S" onSelect={onSelect} />);
  await fireEvent.press(view.getByLabelText('change_supermarket: Supermercado 4S'));
  await waitFor(() => expect(view.getByText('Supermercado União')).toBeTruthy());
  await fireEvent.press(view.getByText('Supermercado União'));
  expect(onSelect).toHaveBeenCalledWith('Supermercado União', markets[1]);
});

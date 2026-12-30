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
  expect(view.getByText('4S')).toBeTruthy();
  await fireEvent.press(view.getByLabelText('change_supermarket: Supermercado 4S'));
  await waitFor(() => expect(view.getByText('Supermercado União')).toBeTruthy());
  await fireEvent.press(view.getByText('Supermercado União'));
  expect(onSelect).toHaveBeenCalledWith('Supermercado União', markets[1]);
});

it('keeps the full accessible supermarket name while fitting the compact header', async () => {
  const name = 'Supermercado Uma Loja de Nome Muito Comprido';
  const view = await render(<SupermarketSelector variant="header" selectedSupermarket={name} onSelect={jest.fn()} />);
  expect(view.getByLabelText('change_supermarket: ' + name)).toBeTruthy();
  expect(view.getByText('Uma Loja de Nome Muito Comprido').props.numberOfLines).toBe(1);
});

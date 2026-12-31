import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { CityPicker } from '../CityPicker';
import { getMunicipalities } from '@/utils/municipalities';

const mockChoose = jest.fn(async () => {});
jest.mock('@/context/RegionContext', () => ({useRegion:()=>({city:null,choose:mockChoose})}));
jest.mock('@/utils/municipalities', () => ({
  ...jest.requireActual('@/utils/municipalities'),
  getMunicipalities:jest.fn(),
}));
const ma = [{name:'Buriticupu',uf:'MA',key:'buriticupu:MA',ibgeCode:'2102325'},{name:'São Luís',uf:'MA',key:'sao-luis:MA',ibgeCode:'2111300'}];
const ac = [{name:'Xapuri',uf:'AC',key:'xapuri:AC',ibgeCode:'1200708'}];
const lookup = jest.mocked(getMunicipalities);
beforeEach(()=>{jest.clearAllMocks();lookup.mockImplementation(async uf=>uf==='MA'?ma:ac);});

it('selects state and municipality without typing and keeps official code', async()=>{
  const view = await render(<CityPicker/>);
  await fireEvent.press(view.getByLabelText('Selecionar estado'));
  await fireEvent.press(view.getByText('Maranhão (MA)'));
  await waitFor(()=>expect(view.getByText('Buriticupu')).toBeTruthy());
  await fireEvent.press(view.getByText('Buriticupu'));
  await fireEvent.press(view.getByText('Confirmar cidade'));
  expect(mockChoose).toHaveBeenCalledWith(ma[0]);
});

it('clears the old municipality on UF change and filters accents', async()=>{
  const view = await render(<CityPicker/>);
  await fireEvent.press(view.getByLabelText('Selecionar estado'));
  await fireEvent.press(view.getByText('Maranhão (MA)'));
  await waitFor(()=>expect(view.getByText('São Luís')).toBeTruthy());
  await fireEvent.changeText(view.getByLabelText('Buscar município'),'sao');
  expect(view.queryByText('Buriticupu')).toBeNull();
  await fireEvent.press(view.getByText('São Luís'));
  await fireEvent.press(view.getByLabelText('Selecionar estado'));
  await fireEvent.press(view.getByText('Acre (AC)'));
  await waitFor(()=>expect(view.getByText('Xapuri')).toBeTruthy());
  expect(view.queryByText('São Luís')).toBeNull();
  await fireEvent.press(view.getByLabelText('Voltar'));
  expect(view.getByText('Escolher município')).toBeTruthy();
  await fireEvent.press(view.getByLabelText('Selecionar município'));
  await fireEvent.press(view.getByText('Xapuri'));
  await fireEvent.press(view.getByText('Confirmar cidade'));
  expect(mockChoose).toHaveBeenCalledWith(ac[0]);
});

it('offers retry when the list is unavailable', async()=>{
  lookup.mockRejectedValueOnce(new Error('offline'));
  const view = await render(<CityPicker/>);
  await fireEvent.press(view.getByLabelText('Selecionar estado'));
  await fireEvent.press(view.getByText('Maranhão (MA)'));
  await waitFor(()=>expect(view.getByText('Tentar novamente')).toBeTruthy());
  await fireEvent.press(view.getByText('Tentar novamente'));
  await waitFor(()=>expect(view.getByText('Buriticupu')).toBeTruthy());
});

it('selects a supermarket municipality without changing the shopping region', async()=>{
  const onSelectCity = jest.fn();
  const view = await render(<CityPicker initialCity={ma[0]} onSelectCity={onSelectCity}/>);
  await fireEvent.press(view.getByLabelText('Selecionar estado'));
  await fireEvent.press(view.getByText('Acre (AC)'));
  await waitFor(()=>expect(view.getByText('Xapuri')).toBeTruthy());
  await fireEvent.press(view.getByText('Xapuri'));
  await fireEvent.press(view.getByText('Confirmar cidade'));
  expect(onSelectCity).toHaveBeenCalledWith(ac[0]);
  expect(mockChoose).not.toHaveBeenCalled();
});

import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AppAlertHost } from '../AppAlertHost';
import { Alert } from '@/utils/appAlert';

describe('AppAlertHost', () => {
  it('shows the green check for success and queues the next warning', async () => {
    const screen = await render(<AppAlertHost />);
    const done = jest.fn();
    await act(async () => {
      Alert.alert('Salvo com sucesso', 'Registro salvo.', [{ text: 'OK', onPress: done }]);
      Alert.alert('Foto pendente', 'Vamos tentar novamente.');
    });
    expect(screen.getByTestId('app-alert-success')).toBeTruthy();
    await fireEvent.press(screen.getByText('OK'));
    expect(done).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('app-alert-warning')).toBeTruthy();
    await fireEvent.press(screen.getByText('OK'));
    expect(screen.queryByText('Foto pendente')).toBeNull();
  });
  it('requires explicit confirmation before a destructive action', async () => {
    const screen = await render(<AppAlertHost />);
    const remove = jest.fn();
    await act(async () => Alert.alert('Excluir?', 'Ação definitiva.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Excluir', style: 'destructive', onPress: remove }
    ]));
    expect(screen.getByTestId('app-alert-warning')).toBeTruthy();
    await fireEvent.press(screen.getByText('Cancelar'));
    expect(remove).not.toHaveBeenCalled();
  });
});

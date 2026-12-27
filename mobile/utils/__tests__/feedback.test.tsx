import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import FeedbackScreen from '@/app/feedback';
import { apiClient } from '@/src/infrastructure/api/apiClient';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ session: { userId: 'account-a' }, isLoading: false }) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'a8f1a2c4-1eb5-4d12-8d05-59de2121c275' }));
jest.mock('@/src/infrastructure/api/apiClient', () => ({ apiClient: { post: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));

describe('FeedbackScreen', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sends a private compliment with the active account and shows success', async () => {
    jest.mocked(apiClient.post).mockResolvedValue({ data: { id: 'feedback' } });
    const screen = await render(<FeedbackScreen />);
    await fireEvent.press(screen.getByText('Elogio'));
    await fireEvent.changeText(screen.getByLabelText('Tua mensagem'), '  Gostei do aplicativo! ');
    await fireEvent.press(screen.getByText('Enviar mensagem'));
    await waitFor(() => expect(screen.getByText('Obrigado pela contribuição!')).toBeTruthy());
    expect(apiClient.post).toHaveBeenCalledWith('/api/v1/users/me/feedback', {
      category: 'compliment', message: 'Gostei do aplicativo!', expected_user_id: 'account-a',
      request_id: 'a8f1a2c4-1eb5-4d12-8d05-59de2121c275',
    });
  });

  it('keeps the draft and reuses the request ID after a network failure', async () => {
    jest.mocked(apiClient.post).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { id: 'feedback' } });
    const screen = await render(<FeedbackScreen />);
    await fireEvent.changeText(screen.getByLabelText('Tua mensagem'), 'Melhorar busca');
    await fireEvent.press(screen.getByText('Enviar mensagem'));
    await waitFor(() => expect(screen.getByText(/Não foi possível enviar/)).toBeTruthy());
    expect(screen.getByLabelText('Tua mensagem').props.value).toBe('Melhorar busca');
    await fireEvent.press(screen.getByText('Enviar mensagem'));
    await waitFor(() => expect(screen.getByText('Obrigado pela contribuição!')).toBeTruthy());
    expect(jest.mocked(apiClient.post).mock.calls[0]).toEqual(jest.mocked(apiClient.post).mock.calls[1]);
  });
});

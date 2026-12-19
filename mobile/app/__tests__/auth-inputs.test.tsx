import React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import LoginScreen from '../auth/login';
import RegisterScreen from '../auth/register';
import RecoveryScreen from '../auth/recovery';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({ mode: 'reset' }),
}));
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ signInWithEmail: jest.fn(), signUpWithEmail: jest.fn(), verifyEmail: jest.fn() }),
}));
jest.mock('@/utils/syncService', () => ({ hydrateLocalCache: jest.fn() }));
jest.mock('@/src/infrastructure/api/ApiAuthService', () => ({ VerificationRequiredError: class extends Error {} }));
jest.mock('@/src/infrastructure/api/apiClient', () => ({ apiClient: { post: jest.fn() } }));

describe('Authentication light forms', () => {
  it('keeps all login fields readable regardless of system theme', async () => {
    const screen = await render(<LoginScreen />);
    for (const placeholder of ['E-mail', 'Senha']) {
      const field = screen.getByPlaceholderText(placeholder);
      expect(StyleSheet.flatten(field.props.style).color).toBe('#000000');
      expect(field.props.placeholderTextColor).toBe('#666666');
    }
  });

  it('keeps registration fields and terms text readable', async () => {
    const screen = await render(<RegisterScreen />);
    for (const placeholder of ['Nome', 'E-mail', 'Senha (mínimo 8 caracteres)', 'Confirme a senha']) {
      const field = screen.getByPlaceholderText(placeholder);
      expect(StyleSheet.flatten(field.props.style).color).toBe('#000000');
      expect(field.props.placeholderTextColor).toBe('#666666');
    }
    expect(StyleSheet.flatten(screen.getByText('Aceito os termos de uso e li o aviso de privacidade.').props.style).color).toBe('#000000');
  });

  it('keeps the password recovery email readable', async () => {
    const screen = await render(<RecoveryScreen />);
    const field = screen.getByPlaceholderText('E-mail');
    expect(StyleSheet.flatten(field.props.style).color).toBe('#000000');
    expect(field.props.placeholderTextColor).toBe('#666666');
  });
});

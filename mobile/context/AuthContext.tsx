import React, { createContext, useState, useEffect, useContext } from 'react';
import { authUseCases } from '@/src/application';
import { AuthSession } from '@/src/domain/repositories';

type AuthContextType = {
  session: AuthSession | null;
  isLoading: boolean;
  signOut: () => Promise<void>;
  deleteAccount: (expectedOwner: string) => Promise<boolean>;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, name?: string, acceptedPolicy?: boolean) => Promise<void>;
  verifyEmail: (email: string, password: string, code: string) => Promise<void>;
};

const AuthContext = createContext<AuthContextType>({
  session: null,
  isLoading: true,
  signOut: async () => {},
  deleteAccount: async () => { throw new Error('Sessão indisponível'); },
  signInWithGoogle: async () => {},
  signInWithEmail: async () => {},
  signUpWithEmail: async () => {},
  verifyEmail: async () => {},
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Verifica se há sessão ativa nos tokens do AsyncStorage
    authUseCases.getSession().then((s) => {
      setSession(s);
    }).catch(() => {
      setSession(null);
    }).finally(() => {
      setIsLoading(false);
    });
  }, []);

  const signInWithEmail = async (email: string, password: string) => {
    const s = await authUseCases.signInWithEmail(email, password);
    setSession(s);
  };

  const signUpWithEmail = async (email: string, password: string, name?: string, acceptedPolicy?: boolean) => {
    const s = await authUseCases.signUpWithEmail(email, password, name, acceptedPolicy);
    setSession(s);
  };

  const verifyEmail = async (email: string, password: string, code: string) => {
    setSession(await authUseCases.verifyEmail(email, password, code));
  };

  const signInWithGoogle = async () => {
    setSession(await authUseCases.signInWithGoogle());
  };

  const signOut = async () => {
    await authUseCases.signOut();
    setSession(null);
  };

  const deleteAccount = async (expectedOwner: string): Promise<boolean> => {
    if (!session || session.userId !== expectedOwner) throw new Error('A conta mudou.');
    const { apiClient } = await import('@/src/infrastructure/api/apiClient');
    await apiClient.post('/api/v1/users/me/delete', { expected_user_id: expectedOwner, confirmation: 'EXCLUIR' });
    // The server has committed the deletion. Never keep the screen signed in even if local cleanup fails.
    setSession(null);
    let cleaned = true;
    try {
      const { sessionStorage } = await import('@/src/infrastructure/api/sessionStorage');
      const results = await Promise.allSettled([
        sessionStorage.removeItem('@auth_access_token'), sessionStorage.removeItem('@auth_refresh_token'),
      ]);
      if (results.some(result => result.status === 'rejected')) cleaned = false;
    } catch { cleaned = false; }
    try {
      const { deleteAccountCache } = await import('@/utils/deleteAccountCache');
      await deleteAccountCache(expectedOwner);
    } catch { cleaned = false; }
    return cleaned;
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        isLoading,
        signOut,
        deleteAccount,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        verifyEmail,
      }}>
      {children}
    </AuthContext.Provider>
  );
};

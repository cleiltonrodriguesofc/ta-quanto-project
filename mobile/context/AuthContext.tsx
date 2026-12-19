import React, { createContext, useState, useEffect, useContext } from 'react';
import { authUseCases } from '@/src/application';
import { AuthSession } from '@/src/domain/repositories';

type AuthContextType = {
  session: AuthSession | null;
  isLoading: boolean;
  signOut: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, name?: string, acceptedPolicy?: boolean) => Promise<void>;
  verifyEmail: (email: string, password: string, code: string) => Promise<void>;
};

const AuthContext = createContext<AuthContextType>({
  session: null,
  isLoading: true,
  signOut: async () => {},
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

  return (
    <AuthContext.Provider
      value={{
        session,
        isLoading,
        signOut,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        verifyEmail,
      }}>
      {children}
    </AuthContext.Provider>
  );
};

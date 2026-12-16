import { Redirect } from 'expo-router';
import { useAuth } from '@/context/AuthContext';

export default function AddScreen() {
  const { session, isLoading } = useAuth();

  if (isLoading) return null;
  return <Redirect href={session ? '/scan' : '/auth/login'} />;
}

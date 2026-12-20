import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import type { AxiosRequestConfig } from 'axios';

type OwnerConfig = AxiosRequestConfig & { _authOwner: string };
const ownerConfig = (owner: string): OwnerConfig => ({ _authOwner: owner });
const marker = (owner: string) => 'push-opt-in:' + owner;
export const pushSupported = () => Platform.OS !== 'web' && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
export async function enablePush(owner: string, price: boolean, mission: boolean) {
  if (!pushSupported()) throw new Error('Use um APK ou build nativa; notificações remotas não funcionam no Expo Go.');
  if (!price && !mission) throw new Error('Selecione pelo menos uma categoria.');
  const N = await import('expo-notifications');
  if (Platform.OS === 'android') await N.setNotificationChannelAsync('community', {
    name: 'TáQuanto? — comunidade', importance: N.AndroidImportance.DEFAULT,
  });
  let permission = await N.getPermissionsAsync();
  if (!permission.granted) permission = await N.requestPermissionsAsync();
  if (!permission.granted) throw new Error('Permissão não concedida. Podes ativá-la nas configurações do aparelho.');
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw new Error('Projeto EAS ainda não vinculado. Confira eas init e gere um novo APK.');
  const token = (await N.getExpoPushTokenAsync({ projectId })).data;
  await apiClient.put('/api/v1/notifications/me', {
    token, price_alerts: price, mission_alerts: mission, expected_user_id: owner,
  }, ownerConfig(owner));
  await AsyncStorage.setItem(marker(owner), '1');
}
export async function disablePush(owner: string) {
  await apiClient.delete('/api/v1/notifications/me', ownerConfig(owner));
  await AsyncStorage.removeItem(marker(owner));
}
export async function reconcilePermission(owner: string) {
  if (!pushSupported() || !await AsyncStorage.getItem(marker(owner))) return;
  const N = await import('expo-notifications');
  if (!(await N.getPermissionsAsync()).granted) await disablePush(owner);
}
export async function refreshRotatedToken(owner: string) {
  if (!pushSupported() || !await AsyncStorage.getItem(marker(owner))) return;
  const { data } = await apiClient.get('/api/v1/notifications/me', ownerConfig(owner));
  if (data.user_id !== owner || !(data.price_alerts || data.mission_alerts)) return;
  const N = await import('expo-notifications');
  if (!(await N.getPermissionsAsync()).granted) { await disablePush(owner); return; }
  // No permission dialog when refreshing a token already authorized.
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) return;
  const token = (await N.getExpoPushTokenAsync({ projectId })).data;
  await apiClient.put('/api/v1/notifications/me', {
    token, price_alerts: data.price_alerts, mission_alerts: data.mission_alerts, expected_user_id: owner,
  }, ownerConfig(owner));
}

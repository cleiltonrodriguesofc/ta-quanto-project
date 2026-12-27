// Global error handler — captura erros antes do React renderizar
if (typeof ErrorUtils !== 'undefined') {
  const _origHandler = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error: any, isFatal: any) => {
    console.error('[FATAL ERROR]', error?.message);
    console.error('[STACK]', error?.stack?.slice(0, 500));
    if (_origHandler) _origHandler(error, isFatal);
  });
}

import { useEffect, useState } from 'react';
import '@/utils/i18n';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, Text, StyleSheet, Animated, AppState } from 'react-native';
import { useFrameworkReady } from '@/hooks/useFrameworkReady';
import { useBackendWarmup } from '@/hooks/useBackendWarmup';
import { RegionProvider, useRegion } from '@/context/RegionContext';
import { SupermarketProvider } from '@/context/SupermarketContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddPriceButton } from '@/components/AddPriceButton';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { pushSupported, reconcilePermission, refreshRotatedToken } from '@/utils/pushNotifications';

function WarmupBanner({ status }: { status: string }) {
  const [opacity] = useState(new Animated.Value(0));

  useEffect(() => {
    Animated.timing(opacity, { toValue: 1, duration: 300, useNativeDriver: true }).start();
  }, []);

  useEffect(() => {
    if (status === 'ready') {
      Animated.timing(opacity, {
        toValue: 0, duration: 600, delay: 800, useNativeDriver: true,
      }).start();
    }
  }, [status]);

  if (status === 'loading') {
    return <Animated.View style={[styles.banner, styles.bannerLoading, { opacity }]}>
      <Text style={styles.bannerText}>⏳ Conectando ao servidor...</Text>
    </Animated.View>;
  }
  if (status === 'ready') {
    return <Animated.View style={[styles.banner, styles.bannerReady, { opacity }]}>
      <Text style={styles.bannerText}>✅ Servidor pronto</Text>
    </Animated.View>;
  }
  if (status === 'timeout' || status === 'error') {
    return <Animated.View style={[styles.banner, styles.bannerError, { opacity }]}>
      <Text style={styles.bannerText}>⚠️ Servidor demorando — tente novamente</Text>
    </Animated.View>;
  }
  return null;
}

// Send a minimal, authenticated presence signal while the app is in the foreground.
function ActivityPresence() {
  const { session } = useAuth();
  const userId = session?.userId;
  useEffect(() => {
    if (!userId) return;
    let active = true;
    let lastSent = 0;
    const send = () => {
      if (!active || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      const now = Date.now();
      if (now - lastSent < 60_000) return;
      lastSent = now;
      void import('@/src/infrastructure/api/apiClient').then(({ apiClient }) => {
        if (active) return apiClient.post('/api/v1/activity/heartbeat');
      }).catch(() => undefined);
    };
    send();
    const timer = setInterval(send, 5 * 60_000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') send(); });
    return () => { active = false; clearInterval(timer); subscription.remove(); };
  }, [userId]);
  return null;
}

function GlobalAddPriceButton() {
  const { session } = useAuth();
  const { city } = useRegion();
  const segments: readonly string[] = useSegments();
  const [section, tab] = segments;
  const router = useRouter();
  const { bottom } = useSafeAreaInsets();
  const inTabs = section === '(tabs)';

  const inHome = inTabs && (!tab || tab === 'index');
  if (!session || !city || inHome || (!inTabs && section !== 'supermarket')) return null;

  return <AddPriceButton bottom={inTabs ? 96 : bottom + 16} onPress={() => router.push('/scan')} />;
}

function PushLifecycle() {
  const { session } = useAuth();
  const owner = session?.userId;
  const router = useRouter();
  useEffect(() => {
    if (!owner || !pushSupported()) return;
    let active = true;
    let cleanup: (() => void) | undefined;
    void import('expo-notifications').then(N => {
      if (!active) return;
      N.setNotificationHandler({ handleNotification: async () => ({
        shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false,
      }) });
      const open = (response: Awaited<ReturnType<typeof N.getLastNotificationResponseAsync>>) => {
        if (active && response?.notification.request.content.data?.screen === 'rewards') {
          router.push('/rewards');
          void N.clearLastNotificationResponseAsync().catch(() => {});
        }
      };
      const tap = N.addNotificationResponseReceivedListener(open);
      const token = N.addPushTokenListener(() => { void refreshRotatedToken(owner).catch(() => {}); });
      void N.getLastNotificationResponseAsync().then(open).catch(() => {});
      const appState = AppState.addEventListener('change', state => {
        if (state === 'active') void reconcilePermission(owner).catch(() => {});
      });
      void reconcilePermission(owner).catch(() => {});
      cleanup = () => { tap.remove(); token.remove(); appState.remove(); };
    }).catch(() => {});
    return () => { active = false; cleanup?.(); };
  }, [owner, router]);
  return null;
}

export default function RootLayout() {
  useFrameworkReady();
  const { status: warmupStatus } = useBackendWarmup();
  const [showBanner, setShowBanner] = useState(true);

  useEffect(() => {
    console.log('[DEBUG] App Layout Mounted');
    console.log(`[Warmup] Status inicial: ${warmupStatus}`);
  }, []);

  useEffect(() => {
    if (warmupStatus === 'ready') {
      const t = setTimeout(() => setShowBanner(false), 2000);
      return () => clearTimeout(t);
    }
    if (warmupStatus === 'timeout' || warmupStatus === 'error') {
      const t = setTimeout(() => setShowBanner(false), 5000);
      return () => clearTimeout(t);
    }
  }, [warmupStatus]);

  useEffect(() => {
    const performSync = async () => {
      console.log('[Sync] Starting background sync...');
      try {
        const { syncOfflineData } = await import('@/utils/syncService');
        const result = await syncOfflineData();
        if (result.syncedCount > 0) {
          console.log('[Sync] Synced', result.syncedCount, 'offline prices to server');
        }
      } catch (error) {
        console.error('[Sync] Failed to upload offline prices:');
      }

      try {
        const { syncProductCatalogToDevice } = await import('@/utils/storage');
        const count = await syncProductCatalogToDevice();
        console.log('[Catalog] Cached', count, 'products on device');
      } catch (error) {
        console.warn('[Catalog] Background product sync unavailable:');
      }
    };
    performSync();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        void import('@/utils/syncService').then(({ syncOfflineData }) => syncOfflineData()).catch(() => {});
      }
    });
    const photoRetry = setInterval(() => {
      if (AppState.currentState === 'active') void import('@/utils/syncService').then(m=>m.syncOfflineData()).catch(()=>{});
    }, 60000);
    return () => { subscription.remove(); clearInterval(photoRetry); };
  }, []);

  return (
    <AuthProvider>
      <RegionProvider><SupermarketProvider>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="auth/login" />
          <Stack.Screen name="auth/register" />
          <Stack.Screen name="auth/recovery" />
          <Stack.Screen name="auth/policy" />
          <Stack.Screen name="auth/google" />
          <Stack.Screen name="register" />
          <Stack.Screen name="smart-shopping" />
          <Stack.Screen name="map-supermarkets" />
          <Stack.Screen name="scan" />
          <Stack.Screen name="rewards" />
          <Stack.Screen name="notification-settings" />
          <Stack.Screen name="feedback" />
          <Stack.Screen name="product/[barcode]" />
          <Stack.Screen name="supermarket/[id]" />
          <Stack.Screen name="+not-found" />
        </Stack>
        <ActivityPresence />
        <GlobalAddPriceButton />
        <PushLifecycle />
        <StatusBar style="auto" />
        {showBanner && <WarmupBanner status={warmupStatus} />}
      </SupermarketProvider></RegionProvider>
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute', top: 0, left: 0, right: 0, paddingTop: 48,
    paddingBottom: 12, paddingHorizontal: 16, alignItems: 'center', zIndex: 9999,
  },
  bannerLoading: { backgroundColor: '#1E3A5F' },
  bannerReady: { backgroundColor: '#166534' },
  bannerError: { backgroundColor: '#7F1D1D' },
  bannerText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600', letterSpacing: 0.3 },
});

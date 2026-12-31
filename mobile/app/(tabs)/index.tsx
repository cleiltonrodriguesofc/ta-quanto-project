import { priceActivityLabel } from '@/utils/priceActivity';
import { subscribePhotoPublished, subscribePriceSynced } from '@/utils/photoEvents';
import { ProductImage } from '@/components/ProductImage';
import { PRIMARY_BLUE } from '@/constants/colors';
import { brl } from '@/utils/brasil';
import { searchKey } from '@/utils/productSearch';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Image,
  ActivityIndicator, AppState,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { ScanBarcode, Package, Trophy, ChevronRight, ShoppingCart } from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import { getStoredPrices } from '@/utils/storage';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { PriceEntry } from '@/types/price';
import { useTranslation } from 'react-i18next';

function RecentProductImage({ imageUrl, barcode }: { imageUrl?: string; barcode?: string }) {
  return <ProductImage barcode={barcode} uri={imageUrl} style={styles.activityImage}
    fallback={<View style={styles.placeholderActivityImage}><Package size={22} color="#94A3B8" /></View>} />;
}

export default function HomeScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { session } = useAuth();

  const [stats, setStats] = useState<{ prices_count: number; potential_savings: number } | null>(null);
  const [statsStatus, setStatsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [recentPrices, setRecentPrices] = useState<PriceEntry[]>([]);
  useEffect(()=>subscribePhotoPublished((barcode,uri)=>setRecentPrices(old=>old.map(p=>p.barcode===barcode?{...p,imageUrl:uri}:p))),[]);

  const [refreshVersion, setRefreshVersion] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const remoteRecentLoaded = useRef(false);

  // Recarrega ao voltar do cadastro ou trocar de aba, sem duplicar cotações da mesma loja.
  useFocusEffect(useCallback(() => {
    let active = true;
    setStatus(old => old === 'ready' ? old : 'loading');
    setStatsStatus(old => old === 'ready' ? old : 'loading');
    void (async () => {
      try {
        const { data } = await apiClient.get<{ prices_count: number; potential_savings: number }>('/api/v1/prices/stats');
        if (!Number.isSafeInteger(data.prices_count) || data.prices_count < 0 ||
            !Number.isFinite(data.potential_savings) || data.potential_savings < 0) {
          throw new Error('Resposta de indicadores inválida');
        }
        if (!active) return;
        setStats(data);
        setStatsStatus('ready');
      } catch (error) {
        if (!active) return;
        console.error('[Home] Erro ao carregar indicadores:', error);
        setStats(null);
        setStatsStatus('error');
      }
    })();
    void (async () => {
      try {
        const prices = await getStoredPrices();
        if (!active || remoteRecentLoaded.current) return;
        const sortedPrices = [...prices].sort((a, b) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        );
        const seenQuotes = new Set<string>();
        const uniqueRecent = sortedPrices.filter(price => {
          const barcode = price.barcode?.trim();
          const product = barcode ? `barcode:${barcode}` : `name:${searchKey(price.productName)}`;
          const store = price.supermarketId || searchKey(price.supermarket);
          const key = JSON.stringify([product, store]);
          if (seenQuotes.has(key)) return false;
          seenQuotes.add(key);
          return true;
        });
        setRecentPrices(uniqueRecent.slice(0, 5));
        setStatus('ready');
      } catch (error) {
        if (!active) return;
        if (remoteRecentLoaded.current) return;
        console.warn('[Home] Erro ao carregar preços');
        setStatus('error');
      }
    })();
    // Let the device cache render immediately; refresh with the global latest prices.
    void (async () => {
      try {
        const { data } = await apiClient.get('/api/v1/prices/recent-products');
        if (!active || !Array.isArray(data)) return;
        remoteRecentLoaded.current = true;
        setRecentPrices(data.slice(0, 5).map(row => ({
          id: row.id, productName: row.product_name, barcode: row.barcode,
          price: row.price, supermarket: row.supermarket, brand: row.brand,
          imageUrl: row.image_url, timestamp: row.created_at, userId: row.user_id,
          supermarketId: row.supermarket_id, cityKey: row.city_key,
          actorFirstName: row.actor_first_name, action: row.action,
        })));
        setStatus('ready');
      } catch {
        // Local prices remain available while offline or while the API restarts.
      }
    })();
    const refresh = () => setRefreshVersion(v => v + 1);
    const unsubscribe = subscribePriceSynced(refresh);
    const poll = setTimeout(() => { if (AppState.currentState === 'active') refresh(); }, 45_000);
    const appState = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { active = false; unsubscribe(); clearTimeout(poll); appState.remove(); };
  }, [refreshVersion]));

  return (
    <View style={styles.screen}>
      {/* Keep the blue title joined to the fixed city/store bar when content scrolls. */}
      <View style={styles.header}>
        <View style={styles.brandHeader}>
          <Text accessibilityRole="header" style={styles.title}>Tá Quanto aí?</Text>
          <Image source={require('../../assets/images/icon.png')} style={styles.headerLogo} resizeMode="contain" accessible={false} />
        </View>
        <Text style={styles.subtitle}>{t('home_welcome')}</Text>
      </View>
      <ScrollView testID="home-scroll-content" style={styles.container} showsVerticalScrollIndicator={false} overScrollMode="never" bounces={false}
        contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false}>
      <View style={styles.statsCard}>
        <View style={[styles.statItem, styles.savingsCard]}>
          <Text style={[styles.statLabel, styles.savingsText]}>{t('potential_savings')}</Text>
          <Text style={[styles.statNumber, styles.savingsText]} numberOfLines={1} adjustsFontSizeToFit>{stats ? brl(stats.potential_savings) : '—'}</Text>
        </View>
        <View style={[styles.statItem, styles.pricesCard]}>
          <Text style={[styles.statLabel, styles.pricesText]}>{t('prices_shared')}</Text>
          <Text style={[styles.statNumber, styles.pricesText]} numberOfLines={1} adjustsFontSizeToFit>{stats ? stats.prices_count.toLocaleString('pt-BR') : '—'}</Text>
        </View>
      </View>

      {statsStatus !== 'ready' && (
        <View style={styles.statsFeedback} accessibilityLiveRegion="polite">
          {statsStatus === 'loading' && <ActivityIndicator size="small" color={PRIMARY_BLUE} />}
          <Text style={styles.feedbackText}>{t(statsStatus === 'loading' ? 'home_stats_loading' : 'home_stats_unavailable')}</Text>
        </View>
      )}
      {session && <TouchableOpacity style={styles.scanButton} accessibilityRole="button" onPress={() => router.push('/scan')} activeOpacity={0.85}>
        <ScanBarcode size={26} color="#FFFFFF" />
        <Text style={styles.scanButtonText}>{t('scan_product')}</Text>
      </TouchableOpacity>}

      {session && <TouchableOpacity accessibilityRole="button" onPress={() => router.push('/smart-shopping')} style={{marginHorizontal:20,marginTop:16,padding:16,borderRadius:16,backgroundColor:'#ECFDF5',borderWidth:1,borderColor:'#A7F3D0',flexDirection:'row',alignItems:'center',gap:12}}><ShoppingCart color='#047857' size={28}/><View style={{flex:1}}><Text style={{fontSize:17,fontWeight:'700',color:'#065F46'}}>Lista inteligente</Text><Text style={{color:'#475569',marginTop:4}}>Descubra onde sua compra sai mais barata</Text></View><ChevronRight color='#047857'/></TouchableOpacity>}
      {session && <TouchableOpacity accessibilityRole="button" onPress={() => router.push('/rewards')} style={{marginHorizontal:20,marginTop:16,padding:16,borderRadius:16,backgroundColor:'#EFF6FF',borderWidth:1,borderColor:'#BFDBFE',flexDirection:'row',alignItems:'center',gap:12}}>
        <Trophy color={PRIMARY_BLUE} size={28}/><View style={{flex:1}}><Text style={{fontSize:16,fontWeight:'700',color:'#1E3A8A'}}>Desafios da comunidade</Text><Text style={{color:'#475569',marginTop:4}}>Missões, conquistas e ofertas acompanhadas</Text></View><ChevronRight color={PRIMARY_BLUE}/>
      </TouchableOpacity>}
      <View style={styles.recentActivity}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>{t('recent_prices')}</Text>
        {status === 'loading' && (
          <View style={styles.feedback} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={PRIMARY_BLUE} />
            <Text style={styles.feedbackText}>{t('loading')}</Text>
          </View>
        )}
        {status === 'error' && (
          <View style={styles.feedback} accessibilityLiveRegion="polite">
            <Text style={styles.feedbackText}>{t('home_prices_unavailable')}</Text>
          </View>
        )}
        {recentPrices.length > 0 ? (
          recentPrices.map((price, index) => (
            <TouchableOpacity
              key={`${price.id}-${index}`}
              accessibilityRole="button"
              style={styles.activityCard}
              disabled={!price.barcode?.trim()}
              onPress={() => router.push(`/product/${price.barcode}`)}
            >
              <View style={styles.activityContent}>
                <RecentProductImage key={price.imageUrl || ''} barcode={price.barcode} imageUrl={price.imageUrl} />
                <View style={styles.activityInfo}>
                  <View style={styles.activityHeader}>
                    <Text
                      style={styles.activityProduct}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                    >
                      {price.productName}
                    </Text>
                    <Text style={styles.activityPrice}>{brl(price.price)}</Text>
                  </View>
                  <View style={styles.activityDetails}>
                    <Text style={styles.activitySupermarket}>{price.supermarket}</Text>
                    <Text style={styles.activityTime}>
                      {new Date(price.timestamp).toLocaleDateString('pt-BR')}
                    </Text>
                  </View>
                  {!!priceActivityLabel(price) && <Text style={styles.activityAttribution}>{priceActivityLabel(price)}</Text>}
                </View>
              </View>
            </TouchableOpacity>
          ))
        ) : status === 'ready' ? (
          <View style={styles.emptyActivityCard}>
            <Text style={styles.emptyActivityText}>
              {t('no_products_found')}
            </Text>
          </View>
        ) : null}
      </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: PRIMARY_BLUE },
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    paddingTop: 8,
    paddingHorizontal: 20,
    paddingBottom: 16,
    backgroundColor: PRIMARY_BLUE,
  },
  brandHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  headerLogo: { width: 48, height: 48, borderRadius: 12, backgroundColor: '#FFFFFF' },
  title: {
    flexShrink: 1,
    fontSize: 32,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 16,
    color: '#E0E7FF',
  },
  statsCard: {
    marginHorizontal: 20,
    marginTop: 20,
    flexDirection: 'row',
    gap: 12,
  },
  statItem: {
    flex: 1,
    minWidth: 0,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  savingsCard: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
  pricesCard: { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' },
  savingsText: { color: '#065F46' },
  pricesText: { color: '#1E40AF' },
  statNumber: { fontSize: 24, fontWeight: '700' },
  statLabel: { fontSize: 13, fontWeight: '600' },
  scanButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    marginHorizontal: 20, marginTop: 16, minHeight: 58, borderRadius: 12,
    backgroundColor: PRIMARY_BLUE, gap: 10, padding: 14,
  },
  scanButtonText: { fontSize: 17, color: '#FFFFFF', fontWeight: '700' },
  statsFeedback: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 20, marginTop: 8 },
  feedback: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  feedbackText: { flexShrink: 1, fontSize: 14, color: '#475569' },
  sectionTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#1F2937',
    marginBottom: 16,
  },
  recentActivity: {
    paddingHorizontal: 20,
    marginTop: 24,
    marginBottom: 40,
  },
  activityCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  activityContent: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  activityImage: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  placeholderActivityImage: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityInfo: {
    flex: 1,
  },
  activityHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  activityProduct: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1F2937',
    flex: 1,
    marginRight: 8,
  },
  activityPrice: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#047857',
  },
  activityDetails: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  activitySupermarket: {
    flex: 1,
    marginRight: 8,
    fontSize: 14,
    color: '#6B7280',
  },
  activityAttribution: { fontSize: 12, fontWeight: '600', color: '#475569' },
  activityTime: {
    flexShrink: 0,
    fontSize: 12,
    color: '#6B7280',
  },
  emptyActivityCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  emptyActivityText: {
    fontSize: 16,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 24,
  },
});
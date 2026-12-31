import { Alert } from '@/utils/appAlert';
import { distinctRecentActivity, priceActivityLabel } from '@/utils/priceActivity';
import { PRIMARY_BLUE } from '@/constants/colors';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput,
  Image, ActivityIndicator, RefreshControl,
} from 'react-native';
import { ArrowLeft, Award, Check, ChevronRight, Edit2, Flame, History, List, LogOut, Package, RefreshCw, Shield, Store, Tag, UserRound } from 'lucide-react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';
import { UserProfile, AVATAR_PRESETS } from '@/types/user';
import { getUserProfileUseCase, saveUserProfileUseCase, uploadAvatarUseCase } from '@/src/application';
import { asyncStoragePriceRepository } from '@/src/infrastructure/storage';
import { useAuth } from '@/context/AuthContext';
import { calculateNextLevelProgress } from '@/utils/gamification';
import { retryPendingUploads } from '@/utils/syncService';
import { ProductImage } from '@/components/ProductImage';
import { subscribePriceSynced } from '@/utils/photoEvents';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { inviteFriends } from '@/utils/inviteFriends';

const COLORS: Record<string, string> = {
  avatar1: PRIMARY_BLUE, avatar2: '#10B981', avatar3: '#8B5CF6',
  avatar4: '#F59E0B', avatar5: '#EC4899', avatar6: '#6B7280',
};
const isRemoteAvatar = (id: string) => /^(https?:\/\/|data:image\/jpeg;base64,)/i.test(id);
const availableAvatar = (id?: string) => id && (COLORS[id] || isRemoteAvatar(id)) ? id : 'avatar1';
const initials = (name: string) => name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0].toUpperCase()).join('');

function Avatar({ id, name, size = 88 }: { id: string; name: string; size?: number }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: COLORS[id] || '#DBEAFE' }]}>
      {isRemoteAvatar(id) ? <Image source={{ uri: id }} style={styles.avatarImage} /> : initials(name) ?
        <Text style={[styles.avatarInitials, { fontSize: size * 0.33 }]}>{initials(name)}</Text> :
        <UserRound size={size * 0.5} color="#FFFFFF" />}
    </View>
  );
}

export default function ProfileScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { session, isLoading: authLoading, signOut, deleteAccount } = useAuth();
  const userId = session?.userId;
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [source, setSource] = useState<'server' | 'cache' | 'unavailable'>('unavailable');
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<number | null>(null);
  const [pendingPhotos, setPendingPhotos] = useState<number | null>(null);
  const [legacyCount, setLegacyCount] = useState<number | null>(null);
  const [legacyPending, setLegacyPending] = useState(false);
  const [busy, setBusy] = useState<'save' | 'sync' | 'logout' | 'photo' | 'delete' | null>(null);
  const operation = useRef(false);
  const requestId = useRef(0);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState('avatar1');
  const [showActivity, setShowActivity] = useState(true);
  const current = profile?.id === userId ? profile : null;
  const recentActivity = distinctRecentActivity(current?.recentActivity);

  const loadProfile = useCallback(async () => {
    if (!userId || operation.current) return;
    const request = ++requestId.current;
    setLoading(true);
    try {
      const [result, queued, photos, legacy, orphanPhotos] = await Promise.all([
        getUserProfileUseCase.executeWithStatus(userId),
        asyncStoragePriceRepository.getPending().catch(() => null),
        Promise.resolve(asyncStoragePriceRepository.getPendingPhotos?.() || []).catch(() => null),
        Promise.resolve(asyncStoragePriceRepository.getLegacyUnconfirmed?.(userId) || []).catch(() => null),
        Promise.resolve(asyncStoragePriceRepository.getUnqueuedLocalPhotos?.(userId) || []).catch(() => null),
      ]);
      if (request !== requestId.current) return;
      setProfile(result.user);
      setSource(result.source);
      setPending(queued ? queued.filter(item => item.userId === userId).length : null);
      setLegacyPending(!!queued?.some(item => !item.userId));
      setPendingPhotos(photos && orphanPhotos ? new Set([
        ...photos.filter(item => item.owner === userId).map(item => item.uri),
        ...orphanPhotos.map(item => item.imageUrl).filter(Boolean),
      ]).size : null);
      setLegacyCount(legacy ? legacy.length : null);
    } catch (error) {
      if (request === requestId.current) setSource('unavailable');
      console.warn('[Profile] Loading failed:', error);
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [userId]);

  useFocusEffect(useCallback(() => {
    setEditing(false);
    void loadProfile();
    // Photo publication also emits the price-sync event. Coalesce a batch of
    // uploads into one profile refresh instead of reloading for every photo.
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribePriceSynced(() => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => { void loadProfile(); }, 500);
    });
    return () => { clearTimeout(refreshTimer); unsubscribe(); requestId.current += 1; };
  }, [loadProfile]));

  useEffect(() => {
    if (!authLoading && !userId) router.replace('/auth/login');
  }, [authLoading, userId, router]);

  const startEdit = () => {
    if (!current || busy || loading) return;
    setName(current.displayName);
    setAvatar(availableAvatar(current.avatarId));
    setEditing(true);
  };

  const pickPhoto = async () => {
    if (operation.current || !userId || !current) return;
    operation.current = true;
    setBusy('photo');
    try {
      const result = await launchImageLibraryAsync({ mediaTypes: 'images', allowsEditing: true, aspect: [1,1], quality: 0.8 });
      if (result.canceled) return;
      const saved = await uploadAvatarUseCase.execute(userId, result.assets[0].uri);
      setAvatar(saved);
      setProfile(prev => prev?.id === userId ? { ...prev, avatarId: saved } : prev);
      setSource('server');
      Alert.alert('Foto atualizada', 'A foto é visível apenas na tua conta.');
    } catch {
      Alert.alert('Não foi possível salvar a foto', 'Tente outra imagem ou confira a conexão.');
    } finally { operation.current = false; setBusy(null); }
  };

  const saveProfile = async () => {
    if (operation.current || !current || !userId || current.id !== userId) return;
    const displayName = name.trim();
    if (!displayName || displayName.length > 80) {
      Alert.alert(t('error'), t('profile_name_invalid'));
      return;
    }
    operation.current = true;
    setBusy('save');
    try {
      const updated = { ...current, displayName, avatarId: avatar };
      await saveUserProfileUseCase.execute(updated);
      setProfile(updated);
      setSource('server');
      setEditing(false);
      Alert.alert(t('success'), t('profile_saved'));
    } catch (error) {
      console.warn('[Profile] Save failed:', error);
      Alert.alert(t('error'), t('profile_save_failed'));
    } finally {
      operation.current = false;
      setBusy(null);
    }
  };

  const sync = async () => {
    if (operation.current || loading || !userId) return;
    operation.current = true;
    setBusy('sync');
    try {
      const result = await retryPendingUploads();
      if (result.pendingPhotos || result.pendingPrices || result.photoErrors.length) {
        Alert.alert('Envio pendente', 'Alguns registros ainda aguardam publicação ou verificação. O aplicativo tentará novamente automaticamente.');
      } else if (result.errors.length) {
        Alert.alert(t('error'), t('profile_sync_failed'));
      } else {
        Alert.alert(t('success'), t('profile_sync_complete'));
      }
    } catch {
      Alert.alert(t('error'), t('profile_sync_failed'));
    } finally {
      operation.current = false;
      setBusy(null);
      void loadProfile();
    }
  };

  const logout = () => Alert.alert(t('logout'), t('profile_logout_confirm'), [
    { text: t('cancel'), style: 'cancel' },
    {
      text: t('logout'), style: 'destructive',
      onPress: () => { void (async () => {
        if (operation.current) return;
        operation.current = true;
        requestId.current += 1;
        setBusy('logout');
        try {
          await signOut();
          setProfile(null);
          router.replace('/auth/login');
        } catch {
          Alert.alert(t('error'), t('profile_logout_failed'));
        } finally {
          operation.current = false;
          setBusy(null);
        }
      })(); },
    },
  ]);

  const confirmDelete = () => Alert.alert('Excluir conta definitivamente?',
    'Seu perfil, listas, sessões, histórico de preços e progresso serão excluídos. Esta ação não pode ser desfeita. Dados compartilhados não pessoais do catálogo podem permanecer.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Excluir minha conta', style: 'destructive', onPress: () => { void (async () => {
        if (operation.current || !userId) return;
        operation.current = true;
        requestId.current += 1;
        setBusy('delete');
        try {
          const cleaned = await deleteAccount(userId);
          setProfile(null);
          router.replace('/auth/login');
          Alert.alert('Conta excluída', cleaned ? 'Sua conta foi excluída e todas as sessões encerradas.' :
            'Sua conta foi excluída no servidor. Não foi possível limpar todos os dados locais; limpe os dados do aplicativo nas configurações do aparelho.');
        } catch {
          Alert.alert('Não foi possível confirmar a exclusão', 'Confira sua conexão e tente novamente. Se a conta já tiver sido apagada, não será possível entrar novamente.');
        } finally { operation.current = false; setBusy(null); }
      })(); } },
    ]);

  const locale = 'pt-BR';
  const dateLabel = (value?: string) => {
    const date = value ? new Date(value) : null;
    return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString(locale) : '—';
  };
  const money = (value: number) => value.toLocaleString(locale, { style: 'currency', currency: 'BRL' });

  if (authLoading || !userId || (loading && !current)) {
    return <View style={styles.center} accessibilityLiveRegion="polite"><ActivityIndicator color={PRIMARY_BLUE} size="large" /><Text style={styles.muted}>{t('profile_loading')}</Text></View>;
  }

  if (!current) {
    return <View style={styles.center}>
      <UserRound size={48} color="#94A3B8" />
      <Text style={styles.sectionTitle}>{t('profile_unavailable')}</Text>
      <Text style={styles.muted}>{t('profile_unavailable_hint')}</Text>
      <TouchableOpacity style={styles.primary} onPress={() => { void loadProfile(); }} accessibilityRole="button"><Text style={styles.primaryText}>{t('retry_lookup')}</Text></TouchableOpacity>
      <TouchableOpacity onPress={confirmDelete} disabled={!!busy} accessibilityRole="button"><Text style={styles.danger}>{busy === 'delete' ? 'Excluindo…' : 'Excluir conta'}</Text></TouchableOpacity>
      <TouchableOpacity onPress={logout} disabled={!!busy} accessibilityRole="button"><Text style={styles.danger}>{busy === 'logout' ? t('profile_signing_out') : t('logout')}</Text></TouchableOpacity>
    </View>;
  }

  const progress = calculateNextLevelProgress(current.points || 0);
  const stats = current.stats;
  const badges = current.badges || [];
  const allBadges = [
    { key: 'first_share', label: 'profile_badge_first', icon: Tag },
    { key: 'contributor', label: 'profile_badge_contributor', icon: Award },
    { key: 'explorer', label: 'profile_badge_explorer', icon: Store },
    { key: 'consistent', label: 'profile_badge_consistent', icon: Flame },
  ];

  if (editing) {
    return <View style={styles.container}>
      <View style={styles.editHeader}>
        <TouchableOpacity onPress={() => setEditing(false)} disabled={!!busy} accessibilityLabel={t('cancel')} accessibilityRole="button"><ArrowLeft size={24} color="#FFFFFF" /></TouchableOpacity>
        <Text style={styles.editTitle}>{t('edit_profile')}</Text>
        <View style={{ width: 24 }} />
      </View>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <View style={styles.avatarEdit}><Avatar id={avatar} name={name} /></View>
          <TouchableOpacity style={styles.secondary} disabled={!!busy} onPress={() => { void pickPhoto(); }} accessibilityRole="button"><Text style={styles.link}>{busy === 'photo' ? 'Salvando foto…' : 'Escolher foto de perfil'}</Text></TouchableOpacity>
          <Text style={styles.muted}>A foto é privada. Escolha um avatar abaixo e salve para removê-la.</Text>
          <Text style={styles.label}>{t('choose_avatar')}</Text>
          <View style={styles.avatarOptions}>
            {AVATAR_PRESETS.map(id => <TouchableOpacity key={id} accessibilityRole="radio" accessibilityState={{ selected: avatar === id }} accessibilityLabel={t('profile_avatar_option', { number: id.slice(-1) })} disabled={!!busy} onPress={() => setAvatar(id)} style={[styles.avatarOption, { backgroundColor: COLORS[id] }, avatar === id && styles.avatarSelected]}>
              {avatar === id ? <Check size={22} color="#FFFFFF" /> : <UserRound size={20} color="#FFFFFF" />}
            </TouchableOpacity>)}
          </View>
          <Text style={styles.label}>{t('display_name')}</Text>
          <TextInput style={styles.input} value={name} onChangeText={setName} editable={!busy} maxLength={80} placeholder={t('enter_name_placeholder')} />
          <Text style={styles.label}>{t('profile_email')}</Text>
          <Text style={styles.readOnly}>{current.email || session.email || '—'}</Text>
          <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={!!busy} onPress={() => { void saveProfile(); }} accessibilityRole="button">
            {busy === 'save' && <ActivityIndicator color="#FFFFFF" />}
            <Text style={styles.primaryText}>{t(busy === 'save' ? 'profile_saving' : 'save_profile')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondary} disabled={!!busy} onPress={() => setEditing(false)} accessibilityRole="button"><Text style={styles.link}>{t('cancel')}</Text></TouchableOpacity>
        </View>
      </ScrollView>
    </View>;
  }

  const metrics = [
    { label: 'profile_prices', value: stats?.pricesShared, icon: Tag, color: PRIMARY_BLUE, bg: '#EFF6FF' },
    { label: 'profile_products', value: stats?.productsContributed, icon: Package, color: '#059669', bg: '#ECFDF5' },
    { label: 'profile_stores', value: stats?.supermarketsContributed, icon: Store, color: '#7C3AED', bg: '#F5F3FF' },
    { label: 'profile_streak', value: stats?.streakDays, icon: Flame, color: '#D97706', bg: '#FFFBEB' },
  ];

  return <View style={styles.container}>
    <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { void loadProfile(); }} colors={[PRIMARY_BLUE]} />} contentContainerStyle={{ paddingBottom: 120 }}>
      <LinearGradient colors={[PRIMARY_BLUE, '#1E40AF']} style={styles.header}>
        <View style={styles.headerTop}>
          <Text style={styles.headerTitle}>{t('profile')}</Text>
          <TouchableOpacity style={styles.headerButton} onPress={startEdit} disabled={!!busy || loading} accessibilityLabel={t('edit_profile')} accessibilityRole="button"><Edit2 size={20} color="#FFFFFF" /></TouchableOpacity>
        </View>
        <View style={styles.identity}>
          <Avatar id={availableAvatar(current.avatarId)} name={current.displayName || ''} />
          <Text style={styles.userName}>{current.displayName || t('profile')}</Text>
          <Text style={styles.userEmail}>{current.email || session.email || ''}</Text>
          <Text style={styles.member}>{t('member_since')} {dateLabel(current.joinedDate)}</Text>
        </View>
        <View style={styles.levelCard}>
          <View style={styles.spaceRow}><Text style={styles.levelTitle}>{t('level')} {progress.level}</Text><Text style={styles.levelTitle}>{current.points || 0} XP</Text></View>
          <View style={styles.track}><View style={[styles.fill, { width: `${Math.max(0, Math.min(progress.percent, 1)) * 100}%` }]} /></View>
          <Text style={styles.member}>{t('profile_xp_to_next', { xp: progress.totalNeeded - progress.progress })}</Text>
        </View>
      </LinearGradient>
      <View style={styles.body}>
        {loading && <View style={styles.status} accessibilityLiveRegion="polite"><ActivityIndicator color={PRIMARY_BLUE} /><Text style={styles.statusText}>{t('profile_loading')}</Text></View>}
        {source !== 'server' && <View style={styles.warning}><Text style={styles.statusText}>{t('profile_cached')}</Text><TouchableOpacity disabled={loading || !!busy} onPress={() => { void loadProfile(); }}><Text style={styles.link}>{t('retry_lookup')}</Text></TouchableOpacity></View>}
        <TouchableOpacity style={styles.primary} onPress={() => router.push('/rewards')} accessibilityRole="button"><Award color="#FFFFFF" size={20}/><Text style={styles.primaryText}>Missões, ranking e conquistas</Text></TouchableOpacity>
        <TouchableOpacity style={styles.secondary} onPress={() => { void inviteFriends().catch(() => Alert.alert('Não foi possível compartilhar')); }} accessibilityRole="button"><Text style={styles.link}>Convidar amigos</Text></TouchableOpacity>
        <TouchableOpacity style={styles.secondary} onPress={() => router.push('/notification-settings')} accessibilityRole="button"><Text style={styles.link}>Configurar notificações</Text></TouchableOpacity>
        <TouchableOpacity style={styles.secondary} onPress={() => router.push('/feedback')} accessibilityRole="button"><Text style={styles.link}>Sugestões e elogios</Text></TouchableOpacity>
        <Text style={styles.sectionTitle}>{t('my_contributions')}</Text>
        <View style={styles.metrics}>
          {metrics.map(({ label, value, icon: Icon, color, bg }) => <View key={label} style={styles.metric}>
            <View style={[styles.metricIcon, { backgroundColor: bg }]}><Icon size={21} color={color} /></View>
            <Text style={styles.metricValue}>{value ?? '—'}</Text><Text style={styles.metricLabel}>{t(label)}</Text>
          </View>)}
        </View>
        {!loading && source === 'server' && pending === 0 && pendingPhotos === 0 && legacyCount === 0 && !legacyPending &&
          <View style={styles.status}><Check size={18} color="#059669" /><Text style={styles.statusText}>Contribuições sincronizadas</Text></View>}
        {!loading && (pending === null || pendingPhotos === null || legacyCount === null) &&
          <View style={styles.warning}><Text style={styles.statusText}>Não foi possível verificar todos os envios neste aparelho.</Text></View>}
        {((pending ?? 0) > 0 || (pendingPhotos ?? 0) > 0 || (legacyCount ?? 0) > 0) && <View style={styles.card}>
          {pending !== null && pending > 0 && <Text style={styles.label}>{t('profile_pending_count', { count: pending })}</Text>}
          {(pendingPhotos ?? 0) > 0 && <Text style={styles.label}>{pendingPhotos} foto(s) aguardando publicação</Text>}
          {(legacyCount ?? 0) > 0 && <Text style={styles.label}>{legacyCount} registro(s) antigo(s) aguardando verificação.</Text>}
          <TouchableOpacity style={styles.primary} onPress={() => { void sync(); }} disabled={!!busy || loading} accessibilityRole="button">
            {busy === 'sync' ? <ActivityIndicator color="#FFFFFF" /> : <RefreshCw size={18} color="#FFFFFF" />}
            <Text style={styles.primaryText}>{t(busy === 'sync' ? 'profile_syncing' : 'profile_sync')}</Text>
          </TouchableOpacity>
        </View>}
        {legacyPending && <View style={styles.warning}><Text style={styles.statusText}>{t('profile_legacy_pending')}</Text></View>}

        <Text style={styles.sectionTitle}>{t('profile_achievements')}</Text>
        <View style={styles.card}>
          <View style={styles.badges}>
            {allBadges.map(({ key, label, icon: Icon }) => {
              const earned = badges.includes(key);
              return <View key={key} style={styles.badgeItem} accessibilityLabel={t(label) + ' · ' + t(earned ? 'profile_earned' : 'profile_locked')}>
                <View style={[styles.badgeIcon, { backgroundColor: earned ? '#FEF3C7' : '#F1F5F9' }]}><Icon color={earned ? '#D97706' : '#94A3B8'} size={24} /></View>
                <Text style={styles.badgeLabel}>{t(label)}</Text>
                <Text style={styles.badgeStatus}>{t(earned ? 'profile_earned' : 'profile_locked')}</Text>
              </View>;
            })}
          </View>
        </View>
        <TouchableOpacity style={styles.spaceRow} onPress={() => setShowActivity(value => !value)} accessibilityRole="button" accessibilityState={{ expanded: showActivity }}>
          <View style={styles.inline}><History size={20} color={PRIMARY_BLUE} /><Text style={styles.sectionTitle}>{t('recent_activity')}</Text></View>
          <Text style={styles.link}>{t(showActivity ? 'profile_hide' : 'profile_show')}</Text>
        </TouchableOpacity>
        {showActivity && <View style={styles.card}>
          {recentActivity === undefined ? <Text style={styles.muted}>{t('profile_activity_unavailable')}</Text> :
            recentActivity.length === 0 ? <Text style={styles.muted}>{t('no_contributions')}</Text> :
              recentActivity.map((item, index) => <View key={item.id} style={[styles.activity, index > 0 && styles.divider]}>
                <ProductImage testID={`profile-product-image-${item.id}`} uri={item.imageUrl} barcode={item.barcode} style={styles.activityImage}
                  fallback={<View style={styles.activityIcon}><Package size={20} color={PRIMARY_BLUE} /></View>} />
                <View style={styles.activityInfo}><Text numberOfLines={2} style={styles.activityName}>{item.productName}</Text><Text style={styles.metricLabel}>{item.supermarket} · {dateLabel(item.timestamp)}</Text>{priceActivityLabel(item) && <Text style={styles.metricLabel}>{priceActivityLabel(item)}</Text>}</View>
                <Text style={styles.price}>{money(item.price)}</Text>
              </View>)}
        </View>}

        <Text style={styles.sectionTitle}>{t('profile_account')}</Text>
        <View style={styles.card}>
          <TouchableOpacity style={styles.menu} onPress={() => router.push('/(tabs)/shop')} accessibilityRole="button"><List size={21} color="#475569" /><Text style={styles.menuText}>{t('profile_shopping_lists')}</Text><ChevronRight size={20} color="#94A3B8" /></TouchableOpacity>
          <TouchableOpacity style={[styles.menu, styles.divider]} onPress={startEdit} disabled={!!busy || loading} accessibilityRole="button"><Edit2 size={21} color="#475569" /><Text style={styles.menuText}>{t('edit_profile')}</Text><ChevronRight size={20} color="#94A3B8" /></TouchableOpacity>
          <TouchableOpacity style={[styles.menu, styles.divider]} onPress={() => router.push('/auth/policy')} accessibilityRole="button"><Shield size={21} color="#475569" /><Text style={styles.menuText}>{t('privacy')}</Text><ChevronRight size={20} color="#94A3B8" /></TouchableOpacity>
          <TouchableOpacity style={[styles.menu, styles.divider]} onPress={logout} disabled={!!busy} accessibilityRole="button">
            {busy === 'logout' ? <ActivityIndicator color="#DC2626" /> : <LogOut size={21} color="#DC2626" />}
            <Text style={styles.danger}>{t(busy === 'logout' ? 'profile_signing_out' : 'logout')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.menu, styles.divider]} onPress={confirmDelete} disabled={!!busy} accessibilityRole="button">
            {busy === 'delete' ? <ActivityIndicator color="#DC2626" /> : <UserRound size={21} color="#DC2626" />}
            <Text style={styles.danger}>{busy === 'delete' ? 'Excluindo…' : 'Excluir conta'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16, padding: 24, backgroundColor: '#F8FAFC' },
  header: { paddingTop: 16, paddingHorizontal: 20, paddingBottom: 26, borderBottomLeftRadius: 26, borderBottomRightRadius: 26 },
  headerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerTitle: { fontSize: 23, fontWeight: '700', color: '#FFFFFF' },
  headerButton: { padding: 11, borderRadius: 12, backgroundColor: '#FFFFFF25' },
  identity: { alignItems: 'center', gap: 6, paddingVertical: 12 },
  avatar: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 2, borderColor: '#FFFFFF75' },
  avatarImage: { width: '100%', height: '100%' },
  avatarInitials: { color: '#FFFFFF', fontWeight: '700' },
  userName: { color: '#FFFFFF', fontSize: 22, fontWeight: '700', textAlign: 'center', marginTop: 4 },
  userEmail: { color: '#DBEAFE', fontSize: 14, textAlign: 'center' },
  member: { color: '#DBEAFE', fontSize: 12 },
  levelCard: { padding: 14, gap: 10, borderRadius: 14, backgroundColor: '#FFFFFF20', marginTop: 8 },
  spaceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  levelTitle: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  track: { height: 8, backgroundColor: '#FFFFFF40', borderRadius: 8, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 8, backgroundColor: '#FCD34D' },
  body: { padding: 16, gap: 14 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: '#172B4D' },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metric: { flexBasis: '47%', flexGrow: 1, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 14, padding: 14, gap: 5 },
  metricIcon: { width: 40, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  metricValue: { color: '#0F172A', fontWeight: '700', fontSize: 26 },
  metricLabel: { fontSize: 12, color: '#64748B' },
  card: { backgroundColor: '#FFFFFF', padding: 14, borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', gap: 6 },
  status: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 8, borderRadius: 12, backgroundColor: '#EFF6FF' },
  warning: { padding: 12, gap: 8, borderRadius: 12, backgroundColor: '#FFFBEB', borderColor: '#FDE68A', borderWidth: 1 },
  statusText: { color: '#475569', fontSize: 13, flexShrink: 1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  badgeItem: { alignItems: 'center', flexBasis: '47%', flexGrow: 1, gap: 4, paddingVertical: 8 },
  badgeIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  badgeLabel: { fontSize: 13, fontWeight: '600', color: '#334155', textAlign: 'center' },
  badgeStatus: { color: '#64748B', fontSize: 11 },
  activity: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  activityImage: { width: 48, height: 48, borderRadius: 10, backgroundColor: '#F1F5F9' },
  activityIcon: { width: 48, height: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EFF6FF' },
  activityInfo: { flex: 1, gap: 3 },
  activityName: { color: '#172B4D', fontSize: 14, fontWeight: '600' },
  price: { fontSize: 14, fontWeight: '700', color: '#059669' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E2E8F0' },
  menu: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 49, paddingVertical: 9 },
  menuText: { fontSize: 15, color: '#334155', fontWeight: '500', flex: 1 },
  danger: { fontSize: 15, color: '#DC2626', fontWeight: '600' },
  muted: { color: '#64748B', fontSize: 14, textAlign: 'center' },
  link: { color: PRIMARY_BLUE, fontWeight: '600', fontSize: 13 },
  primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 48, padding: 12, backgroundColor: PRIMARY_BLUE, borderRadius: 10 },
  primaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  disabled: { opacity: 0.65 },
  secondary: { alignItems: 'center', padding: 12 },
  editHeader: { paddingTop: 54, paddingHorizontal: 20, paddingBottom: 18, backgroundColor: PRIMARY_BLUE, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  editTitle: { flex: 1, textAlign: 'center', color: '#FFFFFF', fontSize: 18, fontWeight: '700' },
  avatarEdit: { alignItems: 'center', padding: 14 },
  avatarOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginBottom: 12 },
  avatarOption: { width: 42, height: 42, borderRadius: 21, justifyContent: 'center', alignItems: 'center' },
  avatarSelected: { borderWidth: 3, borderColor: '#1E40AF' },
  label: { fontWeight: '600', fontSize: 14, color: '#334155', marginBottom: 5 },
  input: { borderWidth: 1, borderColor: '#CBD5E1', padding: 13, color: '#0F172A', borderRadius: 10, marginBottom: 10 },
  readOnly: { padding: 13, borderRadius: 10, backgroundColor: '#F1F5F9', color: '#475569', marginBottom: 10 },
});

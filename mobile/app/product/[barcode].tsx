import { Alert } from '@/utils/appAlert';
import { priceActivityLabel } from '@/utils/priceActivity';
import { PRIMARY_BLUE } from '@/constants/colors';
import { subscribePhotoPublished, subscribePriceSynced } from '@/utils/photoEvents';
import { ProductImage } from '@/components/ProductImage';
import { brl } from '@/utils/brasil';
import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import {
    View,
    Text,
    StyleSheet,
    FlatList,

    TouchableOpacity,
    ActivityIndicator,
    AppState, useWindowDimensions,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Plus, MapPin, Clock, TrendingDown, TrendingUp, Check, X, Package } from 'lucide-react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { getLocalPrices, getCachedProductByBarcode, getProductByBarcode, refreshPricesByBarcode, savePriceEntry } from '@/utils/storage';
import { PriceEntry } from '@/types/price';
import { Product } from '@/src/domain/entities';
import { formatTimeAgo } from '@/utils/date';
import { getIdentifiedProductName } from '@/utils/productName';
import { searchKey } from '@/utils/productSearch';
import { formatLocationDisplay } from '@/utils/location';
import { useSupermarketSession } from '@/context/SupermarketContext';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/context/AuthContext';
import { apiClient } from '@/src/infrastructure/api/apiClient';


function businessDay(timestamp: string) {
    const ms = Date.parse(timestamp);
    return Number.isFinite(ms) ? new Date(ms - 3 * 3600000).toISOString().slice(0, 10) : '';
}

export default function ProductDetailsScreen() {
    useKeepAwake();
    const { barcode, fromBasket } = useLocalSearchParams<{ barcode: string, fromBasket?: string }>();
    const isFromBasket = fromBasket === 'true';

    const { session } = useAuth();
    const router = useRouter();
    const { t } = useTranslation();
    const { width } = useWindowDimensions();
    const imageSize = Math.min(152, Math.max(104, Math.round((width - 60) * 0.43)));

    const [prices, setPrices] = useState<PriceEntry[]>([]);
    const [publishedPhoto,setPublishedPhoto]=useState<{barcode:string;uri:string}|null>(null);
    useEffect(() => subscribePhotoPublished((code, uri) => { if (code === barcode) setPublishedPhoto({ barcode: code, uri }); }), [barcode]);
    const [catalogProduct, setCatalogProduct] = useState<Product | null>(null);
    const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [priceStatus, setPriceStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [lookupAttempt, setLookupAttempt] = useState(0);
    const [retryingPhoto, setRetryingPhoto] = useState(false);
    const [isSavingPrice, setIsSavingPrice] = useState(false);
    const savingPrice = useRef(false);
    const [watchBusy, setWatchBusy] = useState(false);
    const viewRef = useRef('');
    useEffect(() => {
        if (!session?.userId || !barcode || priceStatus !== 'ready') return;
        const key = session.userId + ':' + barcode;
        if (viewRef.current === key) return;
        viewRef.current = key;
        // The server checks the viewer's explicit preference; failure never blocks a lookup.
        void Promise.resolve().then(() => apiClient.post('/api/v1/game/view', { barcode })).catch(() => {});
    }, [session?.userId, barcode, priceStatus]);
    const watchProduct = async () => {
        if (watchBusy || !session?.userId) return;
        setWatchBusy(true);
        try {
            await apiClient.post('/api/v1/game/watch', { barcode });
            Alert.alert('Produto acompanhado', 'Veja quedas de preço nos desafios da comunidade.');
        } catch { Alert.alert('Não foi possível acompanhar', 'É necessário ter um preço recente e conexão com a internet.'); }
        finally { setWatchBusy(false); }
    };
    const [selectedPriceStore, setSelectedPriceStore] = useState<string | null>(null);
    const [selectedPriceStoreId, setSelectedPriceStoreId] = useState<string | undefined>();
    const { selectedSupermarket: currentStore, selectedSupermarketId: currentStoreId, addToBasket } = useSupermarketSession();

    useFocusEffect(useCallback(() => {
        let active = true;
        let busy = false;
        const refresh = async () => {
            if (busy) return;
            busy = true;
            try {
                const shared = await refreshPricesByBarcode(barcode);
                const local = await getLocalPrices(barcode);
                if (!active) return;
                const pending = local.filter(p => p.id.startsWith('price_') || /^file:\/\//i.test(p.imageUrl || ''));
                setPrices([...new Map([...shared, ...pending].map(p => [p.id, p])).values()]);
                setPriceStatus('ready');
            } catch { /* Keep the currently displayed quotes on transient failure. */ }
            finally { busy = false; }
        };
        const unsubscribe = subscribePriceSynced(code => { if (code === barcode) void refresh(); });
        const poll = setInterval(() => { if (AppState.currentState === 'active') void refresh(); }, 45_000);
        const appState = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
        return () => { active = false; unsubscribe(); clearInterval(poll); appState.remove(); };
    }, [barcode]));

    useFocusEffect(useCallback(() => {
        let active = true;
        setPrices([]);
        setPriceStatus('loading');
        void (async () => {
            try {
                const cachedPrices = await getLocalPrices(barcode);
                if (!active) return;
                setPrices(cachedPrices);

                const sharedPrices = await refreshPricesByBarcode(barcode);
                if (!active) return;
                // Re-read the pending queue, rather than retaining an old local copy after acknowledgement.
                const latestLocal = await getLocalPrices(barcode);
                if (!active) return;
                const pending = latestLocal.filter(price => price.id.startsWith('price_') ||
                    /^file:\/\//i.test(price.imageUrl || ''));
                setPrices([...new Map([...sharedPrices, ...pending].map(price => [price.id, price])).values()]);
                setPriceStatus('ready');
            } catch (error) {
                if (!active) return;
                console.warn('[Product Detail] Failed to load prices:', error);
                setPriceStatus('error');
            }
        })();
        return () => { active = false; };
    }, [barcode, lookupAttempt]));

    useFocusEffect(useCallback(() => {
        let active = true;
        setCatalogProduct(null);
        setCatalogStatus('loading');
        void Promise.resolve(getCachedProductByBarcode(barcode)).then(product => {
            if (active && product) { setCatalogProduct(product); setCatalogStatus('ready'); }
        }).catch(() => {});
        void getProductByBarcode(barcode, true).then(product => {
            if (!active) return;
            setCatalogProduct(product);
            setCatalogStatus('ready');
        }).catch(error => {
            if (!active) return;
            console.warn('[Product Detail] Product lookup failed:', error);
            setCatalogStatus('error');
        });
        return () => { active = false; };
    }, [barcode, lookupAttempt]));

    const { latestPrices, mostRecent, stats } = useMemo(() => {
        const byStore = new Map<string, PriceEntry>();
        let mostRecent: PriceEntry | undefined;
        const storeName = (p: PriceEntry) => searchKey(p.supermarket);
        const knownIds = new Map<string, Set<string>>();
        for (const price of prices) {
            if (!price.supermarketId) continue;
            const name = storeName(price);
            const ids = knownIds.get(name) || new Set<string>();
            ids.add(price.supermarketId);
            knownIds.set(name, ids);
        }
        for (const price of prices) {
            // Same-city legacy rows without an ID may still represent a
            // verified supermarket. Never merge two distinct verified IDs.
            const ids = knownIds.get(storeName(price));
            const storeKey = price.supermarketId || (ids?.size === 1 ? [...ids][0] : 'name:' + storeName(price));
            const previous = byStore.get(storeKey);
            const newer = !previous || Date.parse(price.timestamp) > Date.parse(previous.timestamp);
            // A retained photo-only row must never replace an online quote.
            if (!previous || (previous.syncPending === false && price.syncPending !== false) ||
                (price.syncPending !== false && newer) ||
                (price.syncPending === false && previous.syncPending === false && newer)) {
                byStore.set(storeKey, price);
            }
            if (getIdentifiedProductName(price.productName, barcode) &&
                (!mostRecent || Date.parse(price.timestamp) > Date.parse(mostRecent.timestamp))) {
                mostRecent = price;
            }
        }
        const latestPrices = [...byStore.values()].sort((a, b) => a.price - b.price);
        const best = latestPrices[0];
        const stats = best ? {
            min: best.price,
            avg: latestPrices.reduce((total, price) => total + price.price, 0) / latestPrices.length,
            minSupermarket: best.supermarket,
        } : null;
        return { latestPrices, mostRecent, stats };
    }, [prices, barcode]);

    const localPhoto = [...prices].filter(p=>!!session?.userId && p.userId===session.userId && /^file:\/\//i.test(p.imageUrl||'')).sort((a,b)=>Date.parse(b.timestamp)-Date.parse(a.timestamp))[0]?.imageUrl;
    const sharedPhoto = [...prices].filter(p=>/^https:\/\//i.test(p.imageUrl||'')).sort((a,b)=>Date.parse(b.timestamp)-Date.parse(a.timestamp))[0]?.imageUrl;
    const productInfo = {
        productName: getIdentifiedProductName(catalogProduct?.name, barcode) ||
            getIdentifiedProductName(mostRecent?.productName, barcode),
        brand: catalogProduct?.brand || mostRecent?.brand,
        imageUrl: localPhoto || (publishedPhoto?.barcode===barcode?publishedPhoto.uri:undefined) || catalogProduct?.imageUrl || sharedPhoto,
    };
    const isSearching = catalogStatus === 'loading' || priceStatus === 'loading';
    const isLookingUpProduct = !productInfo.productName && isSearching;
    const hasLookupError = (!productInfo.productName && catalogStatus === 'error') || priceStatus === 'error';
    const showRegisterProduct = !isSearching && !productInfo.productName;
    const selectedSupermarket = selectedPriceStore ?? currentStore ?? stats?.minSupermarket;
    const activeStoreId = currentStore ? currentStoreId : selectedPriceStoreId;
    const sameStore = (a: PriceEntry, b: PriceEntry) => a.supermarketId && b.supermarketId
        ? a.supermarketId === b.supermarketId : searchKey(a.supermarket) === searchKey(b.supermarket);
    const currentSupermarketPrice = latestPrices.find(price =>
        activeStoreId ? price.supermarketId === activeStoreId :
        price.supermarket.trim().toLowerCase() === (currentStore ?? selectedSupermarket)?.trim().toLowerCase()
    );

    // An existing price in another supermarket does not fill the gap in the selected store.
    const showRegisterPrice = !isSearching && !!productInfo.productName &&
        (currentStore ? !currentSupermarketPrice : latestPrices.length === 0);
    const missingPrice = showRegisterPrice && priceStatus === 'ready';
    // Only an explicitly selected shopping supermarket belongs in the prominent card.
    // Outside shopping mode, keep the full comparison list and its selection behavior.
    const highlightedStorePrice = currentStore && !isSearching && productInfo.productName
        ? currentSupermarketPrice : undefined;
    const listedPrices = highlightedStorePrice
        ? latestPrices.filter(price => price.id !== highlightedStorePrice.id)
        : latestPrices;
    const hideEmptyPriceList = (missingPrice && latestPrices.length === 0) ||
        (!!highlightedStorePrice && listedPrices.length === 0);

    const showPriceActions = !isSearching && !isSavingPrice && !!productInfo.productName;
    const retryLookup = () => {
        setCatalogStatus('loading');
        setPriceStatus('loading');
        setLookupAttempt(attempt => attempt + 1);
    };

    const today = businessDay(new Date().toISOString());
    const myReport = session?.userId && currentSupermarketPrice ? prices
        .filter(entry => entry.userId === session.userId &&
            sameStore(entry, currentSupermarketPrice) &&
            businessDay(entry.timestamp) === today)
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0] : undefined;
    const alreadyReported = !!myReport;
    const samePriceToday = myReport?.price === currentSupermarketPrice?.price;
    const earlierActivity = currentSupermarketPrice ? prices
        .filter(entry => entry.id !== currentSupermarketPrice.id &&
            (entry.supermarketId && currentSupermarketPrice.supermarketId
                ? entry.supermarketId === currentSupermarketPrice.supermarketId
                : searchKey(entry.supermarket) === searchKey(currentSupermarketPrice.supermarket)) &&
            !!priceActivityLabel(entry))
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
        .slice(0, 2) : [];

    const handleConfirmPrice = async () => {
        if (!session) {
            router.push('/auth/login');
            return;
        }
        if (isSearching || savingPrice.current || !currentSupermarketPrice || !productInfo.productName) return;

        savingPrice.current = true;
        setIsSavingPrice(true);
        try {
            if (!alreadyReported) {
                const confirmed = await savePriceEntry({
                    ...currentSupermarketPrice,
                    actorFirstName: undefined, action: undefined,
                    productName: productInfo.productName,
                    timestamp: new Date().toISOString(),
                });

                setPrices(current => [confirmed, ...current]);
            }

            if (isFromBasket) {
                await addToBasket({
                    barcode,
                    productName: productInfo.productName || t('unknown_product'),
                    price: currentSupermarketPrice.price,
                    quantity: 1,
                    supermarket: currentSupermarketPrice.supermarket,
                    imageUrl: productInfo.imageUrl,
                    timestamp: new Date().toISOString(),
                });
            }

            Alert.alert(t('success'), isFromBasket ? t('item_added_to_basket') : 'Confirmação salva. O envio é realizado automaticamente.', [
                {
                    text: isFromBasket ? t('add_more') : 'OK',
                    onPress: () => {
                        console.log('[Product Detail] User chose:', isFromBasket ? 'Add More' : 'OK');
                        if (isFromBasket) {
                            // Pass fromBasket=true back to scan
                            router.replace('/scan?fromBasket=true');
                        }
                    }
                },
                ...(isFromBasket ? [{
                    text: t('view_basket'),
                    onPress: () => {
                        console.log('[Product Detail] User chose: View Basket');
                        router.replace('/(tabs)/shop');
                    }
                }] : [])
            ]);
        } catch (error) {
            console.error('Error confirming price:', error);
            Alert.alert(t('error'), t('confirm_error'));
        } finally {
            savingPrice.current = false;
            setIsSavingPrice(false);
        }
    };

    const handleUpdatePrice = () => {
        if (isSearching || savingPrice.current) return;
        if (!session) {
            router.push('/auth/login');
            return;
        }
        router.push({
            pathname: '/register',
            params: {
                barcode,
                productName: productInfo.productName,
                imageUrl: productInfo.imageUrl,
                brand: productInfo.brand,
                productSource: catalogProduct?.source,
                initialStore: currentSupermarketPrice?.supermarket ?? currentStore ?? undefined,
                ...(currentSupermarketPrice?.supermarketId || currentStoreId ? {initialStoreId: currentSupermarketPrice?.supermarketId || currentStoreId} : {}),
                fromBasket,
                fromProduct: 'true',
                lookupComplete: 'true',
                registrationKind: productInfo.productName ? 'price' : 'product_and_price',
            },
        });
    };

    const renderPriceItem = ({ item }: { item: PriceEntry }) => {
        const isBestPrice = stats && item.price === stats.min;
        const isSelected = activeStoreId ? item.supermarketId === activeStoreId : item.supermarket === selectedSupermarket;

        return (
            <TouchableOpacity
                style={[
                    styles.priceCard,
                    isSelected && styles.priceCardSelected,
                    isBestPrice && styles.priceCardBest
                ]}
                testID={`supermarket-price-${item.id}`}
                onPress={() => { setSelectedPriceStore(item.supermarket); setSelectedPriceStoreId(item.supermarketId); }}
                activeOpacity={0.7}
            >
                <View style={styles.priceHeader}>
                    <View style={styles.supermarketContainer}>
                        <Text style={[styles.supermarket, isBestPrice && styles.supermarketBest]}>
                            {item.supermarket}
                        </Text>
                        {isBestPrice && (
                            <View style={styles.bestPriceBadge}>
                                <Text style={styles.bestPriceText}>{t('best_price')}</Text>
                            </View>
                        )}
                    </View>
                    <Text style={[styles.price, isBestPrice && styles.priceBest]}>
                        {brl(item.price)}
                    </Text>
                </View>
                <View style={styles.priceDetails}>
                    {item.location && (
                        <View style={styles.detailRow}>
                            <MapPin size={14} color={isBestPrice ? "#059669" : "#6B7280"} />
                            <Text style={[styles.detailText, isBestPrice && styles.detailTextBest]}>
                                {formatLocationDisplay(item.location)}
                            </Text>
                        </View>
                    )}
                    <View style={styles.detailRow}>
                        <Clock size={14} color={isBestPrice ? "#059669" : "#6B7280"} />
                        <Text style={[styles.detailText, isBestPrice && styles.detailTextBest]}>
                            {priceActivityLabel(item) ? priceActivityLabel(item) + ' · ' : ''}{formatTimeAgo(new Date(item.timestamp))}
                        </Text>
                    </View>
                </View>
            </TouchableOpacity>
        );
    };

    const verificationCard = !isSearching && productInfo.productName && currentSupermarketPrice ? (
        <View style={[
            styles.verificationCard,
            highlightedStorePrice || alreadyReported ? styles.cardUpdated : styles.cardVerify,
            highlightedStorePrice && styles.currentPriceCard
        ]} testID={highlightedStorePrice ? 'current-supermarket-price-card' : 'selected-price-verification-card'}>
            {highlightedStorePrice && <Text style={styles.currentPriceLabel}>{t('price_at_current_store')}</Text>}
            <Text style={[styles.verificationTitle, highlightedStorePrice && styles.currentPriceTitle]}>{currentSupermarketPrice.supermarket}</Text>
            {highlightedStorePrice ? (
                <>
                    <Text style={styles.currentPriceValue}>{brl(highlightedStorePrice.price)}</Text>
                    <View style={styles.currentPriceDetails}>
                        <Clock size={14} color="#047857" />
                        <Text style={styles.currentPriceDetailText}>{priceActivityLabel(highlightedStorePrice) ? priceActivityLabel(highlightedStorePrice) + ' · ' : ''}{formatTimeAgo(new Date(highlightedStorePrice.timestamp))}</Text>
                    </View>
                    {highlightedStorePrice.location && (
                        <View style={styles.currentPriceDetails}>
                            <MapPin size={14} color="#047857" />
                            <Text style={styles.currentPriceDetailText}>{formatLocationDisplay(highlightedStorePrice.location)}</Text>
                        </View>
                    )}
                </>
            ) : <>
                {!alreadyReported && <Text style={styles.verificationTitle}>{t('verify_price')}</Text>}
                {!!priceActivityLabel(currentSupermarketPrice) && <Text style={styles.detailText}>{priceActivityLabel(currentSupermarketPrice)}</Text>}
            </>}
            {earlierActivity.map(entry => <Text key={entry.id} style={styles.historyText}>
                {priceActivityLabel(entry)} · {formatTimeAgo(new Date(entry.timestamp))}
            </Text>)}
            <Text style={[styles.verificationText, highlightedStorePrice && styles.currentPriceQuestion]}>
                {alreadyReported
                    ? t(samePriceToday ? 'own_price_today' : 'already_reported_today')
                    : highlightedStorePrice ? t('is_price_unchanged') : t('is_price_still', { price: brl(currentSupermarketPrice.price) })
                }
            </Text>
            {alreadyReported && !isSavingPrice && (
                <View style={styles.verificationButtons}>
                    <TouchableOpacity style={[styles.verifyButton, styles.verifyButtonEdit]} onPress={handleUpdatePrice}>
                        <Text style={[styles.verifyButtonText, styles.verifyButtonTextWhite]}>{t('edit_store_price')}</Text>
                    </TouchableOpacity>
                    {isFromBasket && <TouchableOpacity style={[styles.verifyButton, styles.verifyButtonYes]} onPress={handleConfirmPrice}>
                        <Text style={[styles.verifyButtonText, styles.verifyButtonConfirmText]}>{t('add_to_basket')}</Text>
                    </TouchableOpacity>}
                </View>
            )}
            {!alreadyReported && !isSavingPrice && (
                <View style={styles.verificationButtons}>
                    <TouchableOpacity style={[styles.verifyButton, styles.verifyButtonEdit]} onPress={handleUpdatePrice}>
                        <X size={20} color="#FFFFFF" />
                        <Text style={[styles.verifyButtonText, styles.verifyButtonTextWhite]}>{t(highlightedStorePrice ? 'change_current_price' : 'no')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.verifyButton, styles.verifyButtonYes]} onPress={() => { void handleConfirmPrice(); }}>
                        <Check size={20} color="#10B981" />
                        <Text style={[styles.verifyButtonText, styles.verifyButtonConfirmText]}>{isFromBasket ? t('confirm_and_add') : t(highlightedStorePrice ? 'confirm_current_price' : 'yes')}</Text>
                    </TouchableOpacity>
                </View>
            )}
        </View>
    ) : null;

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
                    <ArrowLeft size={24} color="#FFFFFF" />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>{t('product_details')}</Text>
                <View style={{ width: 24 }} />
            </View>

            <FlatList
                data={listedPrices}
                renderItem={renderPriceItem}
                keyExtractor={item => item.id}
                contentContainerStyle={styles.listContent}
                ListHeaderComponent={
                    <>
                        <View style={styles.productCard}>
                            <ProductImage testID="product-detail-image" barcode={barcode} uri={productInfo.imageUrl} style={[styles.productImage, { width: imageSize, height: imageSize }]} fallback={<View style={[styles.placeholderImage, { width: imageSize, height: imageSize }]}><Package size={40} color="#94A3B8" /></View>} />
                            <View style={styles.productInfo}>
                                <Text style={styles.productName}>
                                    {productInfo.productName || t(isLookingUpProduct ? 'looking_up_product' :
                                        catalogStatus === 'error' ? 'product_lookup_unavailable' : 'unknown_product')}
                                </Text>
                                {productInfo.brand && (
                                    <Text style={styles.productBrand}>{productInfo.brand}</Text>
                                )}
                                {!!localPhoto && <TouchableOpacity accessibilityRole="button" disabled={retryingPhoto} onPress={async()=>{
                                    setRetryingPhoto(true);
                                    try {
                                        const { retryPendingUploads } = await import('@/utils/syncService');
                                        const result = await retryPendingUploads(barcode);
                                        setLookupAttempt(n => n + 1);
                                        if (result.pendingPhotos || result.photoErrors.length) {
                                            Alert.alert('Foto pendente', result.photoErrors[0] || 'A foto continua salva no aparelho. Vamos tentar enviá-la novamente.');
                                        } else if (result.pendingPrices) {
                                            Alert.alert('Preço pendente', 'A foto foi enviada, mas existe um preço deste produto ainda não publicado.');
                                        } else {
                                            Alert.alert('Foto enviada', 'A foto está disponível para os usuários do aplicativo.');
                                        }
                                    } catch { Alert.alert('Envio pendente', 'Não foi possível verificar o envio. A foto continua salva no aparelho.'); }
                                    finally { setRetryingPhoto(false); }
                                }}><Text style={{fontSize:12,color:PRIMARY_BLUE}}>{retryingPhoto ? 'Enviando foto…' : 'Foto pendente · tentar enviar'}</Text></TouchableOpacity>}
                            </View>
                        </View>

                        {isSearching && (
                            <View style={styles.registerProductCard} accessibilityLiveRegion="polite">
                                <View style={styles.progressRow} accessibilityRole="progressbar">
                                    <ActivityIndicator color={PRIMARY_BLUE} />
                                    <Text style={styles.progressMessage}>
                                        {t(catalogStatus === 'loading' && priceStatus === 'loading' ? 'searching_catalog_and_prices' :
                                            catalogStatus === 'loading' ? 'searching_product_sources' : 'searching_registered_prices')}
                                    </Text>
                                </View>
                            </View>
                        )}

                        {!isSearching && hasLookupError && (
                            <View style={[styles.registerProductCard, { backgroundColor: "#FFF7ED", borderColor: "#FDBA74" }]} accessibilityLiveRegion="polite">
                                {catalogStatus === 'error' && !productInfo.productName && (
                                    <Text style={styles.registerProductMessage}>{t('product_lookup_incomplete')}</Text>
                                )}
                                {priceStatus === 'error' && (
                                    <Text style={styles.registerProductMessage}>{t('prices_unavailable')}</Text>
                                )}
                                <TouchableOpacity
                                    style={styles.retryButton}
                                    onPress={retryLookup}
                                    disabled={isSavingPrice}
                                    accessibilityRole="button"
                                >
                                    <Text style={styles.registerProductMessage}>{t('retry_lookup')}</Text>
                                </TouchableOpacity>
                            </View>
                        )}

                        {(showRegisterProduct || showRegisterPrice) && (
                            <View style={[styles.registerProductCard, missingPrice && styles.missingPriceCard]}>
                                <Text style={[styles.registerProductMessage, missingPrice && styles.missingPriceMessage]} accessibilityRole={missingPrice ? 'header' : undefined}>
                                    {t(showRegisterProduct ?
                                        (catalogStatus === 'error' ? 'product_lookup_manual_hint' : 'unknown_product_registration_hint') :
                                        (priceStatus === 'error' ? 'price_lookup_manual_hint' :
                                            currentStore && latestPrices.length > 0 ? 'no_price_for_store_hint' : 'no_price_registration_hint'),
                                    { supermarket: currentStore })}
                                </Text>
                                <TouchableOpacity
                                    style={[styles.registerProductButton, missingPrice && styles.missingPriceButton]}
                                    onPress={handleUpdatePrice}
                                    accessibilityRole="button"
                                >
                                    <Plus size={20} color="#FFFFFF" />
                                    <Text style={[styles.verifyButtonTextWhite, missingPrice && styles.missingPriceButtonText]}>
                                        {t(showRegisterProduct ? 'register_product_and_price' : missingPrice ? 'add_price' : 'register_price')}
                                    </Text>
                                </TouchableOpacity>
                            </View>
                        )}

                        {!!highlightedStorePrice && verificationCard}

                        {isSavingPrice && (
                            <View style={styles.registerProductCard} accessibilityLiveRegion="polite">
                                <View style={styles.progressRow} accessibilityRole="progressbar">
                                    <ActivityIndicator color={PRIMARY_BLUE} />
                                    <Text style={styles.progressMessage}>{t('saving_price')}</Text>
                                </View>
                            </View>
                        )}

                        {session && priceStatus === 'ready' && latestPrices.length > 0 && <TouchableOpacity accessibilityRole="button" disabled={watchBusy} onPress={() => { void watchProduct(); }} style={{backgroundColor:'#EFF6FF',marginBottom:12,padding:14,borderRadius:12}}>
                            <Text style={{color:PRIMARY_BLUE,fontWeight:'700',textAlign:'center'}}>{watchBusy?'Salvando…':'Acompanhar quedas de preço'}</Text>
                        </TouchableOpacity>}

                        {stats && (
                            <View style={styles.statsContainer}>
                                <View style={styles.statItem}>
                                    <TrendingDown size={20} color="#10B981" />
                                    <View>
                                        <Text style={styles.statLabel}>{t('best_price')}</Text>
                                        <Text style={[styles.statValue, { color: '#10B981' }]}>
                                            {brl(stats.min)}
                                        </Text>
                                        <Text style={styles.statSupermarket}>{stats.minSupermarket}</Text>
                                    </View>
                                </View>
                                <View style={styles.statDivider} />
                                <View style={styles.statItem}>
                                    <TrendingUp size={20} color={PRIMARY_BLUE} />
                                    <View>
                                        <Text style={styles.statLabel}>{t('average')}</Text>
                                        <Text style={styles.statValue}>{brl(stats.avg)}</Text>
                                    </View>
                                </View>
                            </View>
                        )}

                        {!highlightedStorePrice && verificationCard}

                        {!hideEmptyPriceList && <Text style={styles.sectionTitle}>{t(highlightedStorePrice ? 'other_supermarket_prices' : 'supermarket_prices')}</Text>}

                    </>
                }
                ListEmptyComponent={
                    hideEmptyPriceList ? undefined : <View style={styles.emptyState}>
                        {!isSearching && priceStatus === 'ready' && (
                            <Text style={styles.emptyText}>{t('no_prices_recorded')}</Text>
                        )}
                    </View>
                }
            />

            {showPriceActions && !showRegisterPrice && (
                <TouchableOpacity style={styles.fab} onPress={handleUpdatePrice} accessibilityLabel={t('add_price')} accessibilityRole="button">
                    <Plus size={24} color="#FFFFFF" />
                </TouchableOpacity>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#F8FAFC',
    },
    header: {
        paddingTop: 60,
        paddingHorizontal: 20,
        paddingBottom: 20,
        backgroundColor: PRIMARY_BLUE,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    backButton: {
        padding: 4,
    },
    headerTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    listContent: {
        padding: 16,
        paddingBottom: 100,
    },
    productCard: {
        backgroundColor: '#FFFFFF',
        borderRadius: 12,
        padding: 14,
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 14,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 2,
    },
    productImage: {
        width: 136,
        height: 136,
        borderRadius: 12,
        backgroundColor: '#F1F5F9',
    },
    placeholderImage: {
        alignItems: 'center',
        justifyContent: 'center',
        width: 136,
        height: 136,
        borderRadius: 12,
        backgroundColor: '#F1F5F9',
    },
    productInfo: {
        flex: 1,
        marginLeft: 12,
        minWidth: 0,
        justifyContent: 'center',
    },
    productName: {
        fontSize: 19,
        lineHeight: 24,
        fontWeight: 'bold',
        color: '#1F2937',
        marginBottom: 4,
    },
    productBrand: {
        fontSize: 14,
        color: '#6B7280',
        marginBottom: 4,
    },
    barcode: {
        fontSize: 12,
        color: '#9CA3AF',
        fontFamily: 'monospace',
    },
    registerProductCard: {
        backgroundColor: '#EFF6FF',
        borderColor: '#BFDBFE',
        borderWidth: 1,
        borderRadius: 12,
        padding: 16,
        marginBottom: 20,
        gap: 12,
    },
    missingPriceCard: {
        borderColor: '#93C5FD',
        padding: 14,
        gap: 12,
    },
    missingPriceMessage: {
        fontSize: 17,
        lineHeight: 23,
        fontWeight: '700',
        textAlign: 'center',
    },
    missingPriceButton: {
        minHeight: 52,
    },
    missingPriceButtonText: {
        fontSize: 16,
        fontWeight: '700',
    },
    progressRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    progressMessage: {
        flex: 1,
        fontSize: 14,
        lineHeight: 20,
        color: '#1E3A8A',
    },
    retryButton: {
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 44,
        borderWidth: 1,
        borderColor: '#BFDBFE',
        borderRadius: 8,
    },
    registerProductMessage: {
        fontSize: 14,
        lineHeight: 20,
        color: '#1E3A8A',
    },
    statsContainer: {
        flexDirection: 'row',
        backgroundColor: '#FFFFFF',
        borderRadius: 12,
        padding: 16,
        marginBottom: 16,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 2,
    },
    statItem: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    statDivider: {
        width: 1,
        backgroundColor: '#E5E7EB',
        marginHorizontal: 10,
    },
    statLabel: {
        fontSize: 12,
        color: '#6B7280',
        marginBottom: 2,
    },
    statValue: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#1F2937',
    },
    statSupermarket: {
        fontSize: 12,
        color: '#6B7280',
        marginTop: 2,
    },
    verificationCard: {
        borderRadius: 12,
        padding: 16,
        marginBottom: 20,
        borderWidth: 1,
    },
    cardVerify: {
        backgroundColor: '#EFF6FF',
        borderColor: '#BFDBFE',
    },
    cardUpdated: {
        backgroundColor: '#ECFDF5',
        borderColor: '#A7F3D0',
    },
    cardMissing: {
        backgroundColor: '#FFFBEB',
        borderColor: '#FDE68A',
    },
    verificationTitle: {
        fontSize: 16,
        fontWeight: 'bold',
        color: '#1F2937',
        marginBottom: 8,
    },
    textVerify: { color: '#1E40AF' },
    textUpdated: { color: '#065F46' },
    textMissing: { color: '#92400E' },
    verificationText: {
        fontSize: 16,
        color: '#1E3A8A',
        marginBottom: 12,
    },
    currentPriceCard: {
        padding: 12,
        marginBottom: 14,
    },
    currentPriceLabel: {
        fontSize: 13,
        lineHeight: 17,
        includeFontPadding: false,
        color: '#047857',
        marginBottom: 2,
    },
    currentPriceTitle: {
        color: '#065F46',
        lineHeight: 20,
        includeFontPadding: false,
        marginBottom: 2,
    },
    currentPriceValue: {
        fontSize: 28,
        lineHeight: 33,
        includeFontPadding: false,
        textAlign: 'center',
        fontWeight: '700',
        color: '#065F46',
        marginBottom: 4,
    },
    historyText: { fontSize: 12, lineHeight: 17, color: '#64748B', marginTop: 2 },
    currentPriceDetails: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginBottom: 2,
    },
    currentPriceDetailText: {
        flex: 1,
        fontSize: 13,
        lineHeight: 17,
        includeFontPadding: false,
        color: '#047857',
    },
    currentPriceQuestion: {
        color: '#065F46',
        lineHeight: 20,
        includeFontPadding: false,
        marginTop: 6,
        marginBottom: 8,
    },
    verificationButtons: {
        flexDirection: 'row',
        gap: 12,
    },
    verifyButton: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 10,
        borderRadius: 8,
        borderWidth: 1,
        gap: 6,
    },
    verifyButtonEdit: {
        backgroundColor: PRIMARY_BLUE,
        borderColor: PRIMARY_BLUE,
    },
    verifyButtonYes: {
        backgroundColor: '#ECFDF5',
        borderColor: '#A7F3D0',
    },
    registerProductButton: {
        backgroundColor: PRIMARY_BLUE,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 48,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: 8,
        gap: 8,
    },
    verifyButtonText: {
        fontSize: 14,
        fontWeight: '600',
        color: '#1F2937',
    },
    verifyButtonConfirmText: {
        color: '#065F46',
    },
    verifyButtonTextWhite: {
        fontSize: 14,
        fontWeight: '600',
        color: '#FFFFFF',
    },
    statusRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    statusText: {
        fontSize: 14,
        color: '#059669',
        fontWeight: '500',
    },
    sectionTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#1F2937',
        marginBottom: 12,
    },
    priceCard: {
        backgroundColor: '#FFFFFF',
        borderRadius: 12,
        padding: 16,
        marginBottom: 12,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 2,
        borderWidth: 1,
        borderColor: 'transparent',
    },
    priceCardSelected: {
        borderColor: PRIMARY_BLUE,
        backgroundColor: '#F0F9FF',
    },
    priceCardBest: {
        borderColor: '#10B981',
        backgroundColor: '#ECFDF5',
    },
    priceHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 8,
    },
    supermarketContainer: {
        flex: 1,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
        paddingRight: 8,
    },
    supermarket: {
        flexShrink: 1,
        fontSize: 15,
        fontWeight: '600',
        color: '#1F2937',
    },
    supermarketBest: {
        color: '#059669',
        fontWeight: 'bold',
    },
    bestPriceBadge: {
        backgroundColor: '#10B981',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
    },
    bestPriceText: {
        fontSize: 10,
        color: '#FFFFFF',
        fontWeight: 'bold',
    },
    price: {
        flexShrink: 0,
        fontSize: 17,
        fontWeight: 'bold',
        color: PRIMARY_BLUE,
    },
    priceBest: {
        color: '#059669',
    },
    priceDetails: {
        gap: 4,
    },
    detailRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    detailText: {
        flexShrink: 1,
        fontSize: 12,
        color: '#6B7280',
    },
    detailTextBest: {
        color: '#047857',
    },
    emptyState: {
        alignItems: 'center',
        padding: 20,
    },
    emptyText: {
        color: '#6B7280',
        fontSize: 14,
    },
    fab: {
        position: 'absolute',
        right: 20,
        bottom: 20,
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: PRIMARY_BLUE,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 4,
        elevation: 8,
    },
    toast: {
        position: 'absolute',
        bottom: 90,
        left: 20,
        right: 20,
        backgroundColor: '#10B981',
        borderRadius: 12,
        padding: 16,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.2,
        shadowRadius: 4,
        elevation: 6,
    },
    toastText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: 'bold',
    },
});

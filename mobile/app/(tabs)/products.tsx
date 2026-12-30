import { PRIMARY_BLUE } from '@/constants/colors';
import { subscribePhotoPublished, subscribePriceSynced } from '@/utils/photoEvents';
import { ProductImage } from '@/components/ProductImage';
import { brl } from '@/utils/brasil';
import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
    View,
    Text,
    StyleSheet,
    FlatList,
    TouchableOpacity,
    TextInput,
    RefreshControl,
    ActivityIndicator, AppState,

} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { Package, Search, Tag, TrendingDown } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { Product } from '@/types/product';
import { getProducts, PRODUCT_PAGE_SIZE } from '@/utils/productService';

export default function ProductsScreen() {
    const router = useRouter();
    const { t } = useTranslation();
    const [products, setProducts] = useState<Product[]>([]);
    useEffect(()=>subscribePhotoPublished((barcode,uri)=>setProducts(old=>old.map(p=>p.barcode===barcode?{...p,imageUrl:uri}:p))),[]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');

    const generation = useRef(0);
    const pageBusy = useRef(false);
    const loadedQuery = useRef<string | null>(null);
    const nextOffset = useRef(0);
    const [hasMore, setHasMore] = useState(false);
    const [fetching, setFetching] = useState(false);

    const loadData = async (query: string, append = false) => {
        if (append && (!hasMore || pageBusy.current || loadedQuery.current !== query)) return;
        const request = append ? generation.current : ++generation.current;
        pageBusy.current = true;
        setFetching(true);
        const offset = append ? nextOffset.current : 0;
        try {
            const data = await getProducts(query, offset);
            if (request !== generation.current) return;
            // Offline results have a different order and size; never mix them
            // into an online page (or vice versa).
            if (append && data.some(p => !!p.localPriceUnavailable !== !!products[0]?.localPriceUnavailable)) {
                setHasMore(false);
                return;
            }
            loadedQuery.current = query;
            nextOffset.current = offset + data.length;
            setProducts(previous => append ? [...previous, ...data.filter(p => !previous.some(old => old.barcode === p.barcode))] : data);
            setHasMore(data.length === PRODUCT_PAGE_SIZE);
        } finally {
            if (request === generation.current) {
                pageBusy.current = false;
                setFetching(false);
                setLoading(false);
                setRefreshing(false);
            }
        }
    };

    const loadRef = useRef(loadData);
    const countRef = useRef(products.length);
    useEffect(() => {
        loadRef.current = loadData;
        countRef.current = products.length;
    }, [loadData, products.length]);
    useFocusEffect(useCallback(() => {
        const reload = () => { void loadRef.current(searchQuery); };
        const timer = setTimeout(reload, searchQuery ? 300 : 0);
        const unsubscribe = subscribePriceSynced(() => reload());
        const appState = AppState.addEventListener('change', state => { if (state === 'active') reload(); });
        const poll = setInterval(() => {
            // Do not reset a user who is reading an extended catalogue page.
            if (!pageBusy.current && countRef.current <= PRODUCT_PAGE_SIZE && AppState.currentState === 'active') reload();
        }, 45_000);
        return () => {
            clearTimeout(timer); clearInterval(poll); unsubscribe(); appState.remove();
            generation.current += 1; pageBusy.current = false;
        };
    }, [searchQuery]));

    const onRefresh = () => {
        setRefreshing(true);
        void loadData(searchQuery);
    };

    const renderItem = ({ item }: { item: Product }) => (
        <TouchableOpacity
            style={styles.card}
            accessibilityRole="button"
            onPress={() =>
                router.push({
                    pathname: '/product/[barcode]',
                    params: { barcode: item.barcode, name: item.name },
                })
            }
        >
            <View style={styles.cardContent}>
                <ProductImage barcode={item.barcode} uri={item.imageUrl} style={styles.productImage} fallback={<View style={styles.placeholderImage}>
                        <Package size={24} color="#CBD5E1" />
                    </View>} />
                <View style={styles.cardInfo}>
                    <View style={styles.priceHeader}>
                        <Text style={styles.productName} numberOfLines={2}>{item.name}</Text>
                        {item.bestPrice !== undefined && (
                            <View style={styles.priceContainer}>
                                <View style={styles.bestPriceBadge}>
                                    <TrendingDown size={12} color="#16A34A" />
                                    <Text style={styles.bestPriceLabel}>{t('best_price')}</Text>
                                </View>
                                <Text style={styles.price}>{brl(item.bestPrice)}</Text>
                            </View>
                        )}
                    </View>

                    <View style={styles.priceDetails}>
                        {item.supermarket && (
                            <Text style={styles.supermarket}>{item.supermarket}</Text>
                        )}
                        {item.brand && (
                            <View style={styles.tagContainer}>
                                <Tag size={12} color="#6B7280" />
                                <Text style={styles.brand}>{item.brand}</Text>
                            </View>
                        )}
                    </View>

                    {item.bestPrice === undefined && (
                        <Text style={item.localPriceUnavailable ? styles.unavailablePrice : styles.firstPrice}>
                            {t(item.localPriceUnavailable ? 'catalog_price_unavailable' : 'catalog_first_price')}
                        </Text>
                    )}
                </View>
            </View>
        </TouchableOpacity>
    );

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.title}>{t('products')}</Text>
            </View>

            <View style={styles.searchContainer}>
                <View style={styles.searchInputContainer}>
                    <Search size={20} color="#9CA3AF" style={styles.searchIcon} />
                    <TextInput
                        style={styles.searchInput}
                        placeholder={t('search_placeholder')}
                        value={searchQuery}
                        onChangeText={setSearchQuery}
                        placeholderTextColor="#9CA3AF"
                    />
                </View>
            </View>

            {loading ? (
                <View style={styles.loadingContainer}>
                    <ActivityIndicator size="large" color={PRIMARY_BLUE} />
                </View>
            ) : (
                <FlatList
                    data={products}
                    onEndReached={() => { void loadData(searchQuery, true); }}
                    onEndReachedThreshold={0.4}
                    ListFooterComponent={fetching ? <ActivityIndicator color={PRIMARY_BLUE} accessibilityLabel={t('loading')} /> : undefined}
                    renderItem={renderItem}
                    keyExtractor={(item) => item.barcode}
                    contentContainerStyle={styles.list}
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
                    ListEmptyComponent={
                        <View style={styles.emptyState}>
                            <Text style={styles.emptyText}>{t('no_products_found')}</Text>
                        </View>
                    }
                />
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
        paddingTop: 16,
        paddingHorizontal: 20,
        paddingBottom: 20,
        backgroundColor: PRIMARY_BLUE,
    },
    title: {
        fontSize: 28,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    searchContainer: {
        paddingHorizontal: 20,
        marginTop: 20,
        marginBottom: 10,
    },
    searchInputContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#FFFFFF',
        borderRadius: 12,
        paddingHorizontal: 16,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 2,
    },
    searchIcon: {
        marginRight: 12,
    },
    searchInput: {
        flex: 1,
        height: 48,
        fontSize: 16,
        color: '#1F2937',
    },
    list: {
        padding: 20,
        paddingBottom: 100,
    },
    card: {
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
    cardContent: {
        flexDirection: 'row',
        gap: 12,
    },
    productImage: {
        width: 80,
        height: 80,
        borderRadius: 8,
        backgroundColor: '#F1F5F9',
    },
    placeholderImage: {
        width: 80,
        height: 80,
        borderRadius: 8,
        backgroundColor: '#F1F5F9',
        alignItems: 'center',
        justifyContent: 'center',
    },
    cardInfo: {
        flex: 1,
    },
    priceHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: 4,
    },
    productName: {
        fontSize: 16,
        fontWeight: 'bold',
        color: '#1F2937',
        flex: 1,
        marginRight: 8,
    },
    price: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#16A34A', // Green for best price
    },
    priceContainer: {
        alignItems: 'flex-end',
    },
    bestPriceBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        backgroundColor: '#DCFCE7',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
        marginBottom: 2,
    },
    bestPriceLabel: {
        fontSize: 10,
        fontWeight: 'bold',
        color: '#16A34A',
    },
    priceDetails: {
        flexDirection: 'column', // Stack supermarket and brand
        marginBottom: 8,
        gap: 2,
    },
    supermarket: {
        fontSize: 14,
        color: '#6B7280',
        fontWeight: '600',
    },
    tagContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    brand: {
        fontSize: 12,
        color: '#6B7280',
    },
    firstPrice: {
        color: PRIMARY_BLUE,
        fontSize: 13,
        fontWeight: '600',
    },
    unavailablePrice: {
        color: '#6B7280',
        fontSize: 13,
    },
    barcode: {
        fontSize: 10,
        color: '#9CA3AF',
        backgroundColor: '#F3F4F6',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
        overflow: 'hidden',
    },
    loadingContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    emptyState: {
        padding: 40,
        alignItems: 'center',
    },
    emptyText: {
        color: '#6B7280',
        fontSize: 16,
    },
});

import { Alert } from '@/utils/appAlert';
import { PRIMARY_BLUE } from '@/constants/colors';
import React, { useCallback, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    FlatList,
    TouchableOpacity,
    TextInput,
    RefreshControl,
    ActivityIndicator,
    Modal,
    } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Store, Search, MapPin } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { CityPicker } from '@/components/CityPicker';
import { CityRegion } from '@/utils/region';
import { useRegion } from '@/context/RegionContext';
import { Supermarket } from '@/types/supermarket';
import { createSupermarket, getSupermarkets } from '@/utils/supermarketService';

export default function SupermarketsScreen() {
    const router = useRouter();
    const { t } = useTranslation();
    const { city } = useRegion();
    const [supermarkets, setSupermarkets] = useState<Supermarket[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');

    const [showForm, setShowForm] = useState(false);
    const [name, setName] = useState('');
    const [address, setAddress] = useState('');
    const [saving, setSaving] = useState(false);
    const [registrationCity, setRegistrationCity] = useState<CityRegion | null>(city);
    const [choosingCity, setChoosingCity] = useState(false);

    const saveSupermarket = async () => {
        if (!name.trim() || saving || !registrationCity?.ibgeCode) return;
        setSaving(true);
        try {
            const market = await createSupermarket(name, address, registrationCity);
            if (registrationCity.key === city?.key) {
                setSupermarkets(current => [...current.filter(item => item.id !== market.id), market]
                    .sort((first, second) => first.name.localeCompare(second.name)));
            } else {
                Alert.alert('Supermercado cadastrado', 'Esta unidade aparecerá ao selecionar ' + registrationCity.name + ' (' + registrationCity.uf + ') como cidade de compras.');
            }
            setSearchQuery('');
            setName('');
            setAddress('');
            setShowForm(false);
        } catch {
            Alert.alert(t('error'), t('add_supermarket_error'));
        } finally {
            setSaving(false);
        }
    };

    const loadData = useCallback(async () => {
        try {
            const data = await getSupermarkets();
            setSupermarkets(data);
        } catch (error) {
            console.error('Failed to load supermarkets:', error);
        } finally {
            setLoading(false);
        }
    }, []);

    useFocusEffect(useCallback(() => {
        void loadData();
    }, [loadData]));

    const onRefresh = async () => {
        setRefreshing(true);
        await loadData();
        setRefreshing(false);
    };

    const filteredSupermarkets = supermarkets.filter((market) =>
        market.name.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const renderItem = ({ item }: { item: Supermarket }) => (
        <TouchableOpacity
            style={styles.card}
            onPress={() =>
                router.push({
                    pathname: '/supermarket/[id]',
                    params: { id: item.id, name: item.name },
                })
            }>
            <View style={styles.iconContainer}>
                <Store size={24} color={PRIMARY_BLUE} />
            </View>
            <View style={styles.infoContainer}>
                <Text style={styles.name}>{item.name}</Text>
                {item.address && (
                    <View style={styles.addressContainer}>
                        <MapPin size={12} color="#6B7280" />
                        <Text style={styles.address} numberOfLines={1}>
                            {item.address}
                        </Text>
                    </View>
                )}
                {item.map_source && <Text style={styles.address}>© OpenStreetMap contributors</Text>}
                <Text style={styles.type}>{!item.type || item.type.toLowerCase() === 'supermarket' ? t('supermarket') : item.type}</Text>
            </View>
        </TouchableOpacity>
    );

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.title}>{t('supermarkets')}</Text>
            </View>

            <View style={styles.searchContainer}>
                <View style={styles.searchInputContainer}>
                    <Search size={20} color="#9CA3AF" style={styles.searchIcon} />
                    <TextInput
                        style={styles.searchInput}
                        placeholder="Buscar supermercado..."
                        accessibilityLabel="Buscar supermercado"
                        value={searchQuery}
                        onChangeText={setSearchQuery}
                        placeholderTextColor="#9CA3AF"
                    />
                </View>
            </View>

            <View style={styles.registration}>
                <Modal visible={choosingCity} animationType="slide" onRequestClose={()=>setChoosingCity(false)}>
                    <CityPicker initialCity={registrationCity} onSelectCity={setRegistrationCity} onClose={()=>setChoosingCity(false)}/>
                </Modal>
                <TouchableOpacity accessibilityRole="button" style={styles.registerButton}
                    onPress={() => router.push('/map-supermarkets')}>
                    <Text style={styles.registerButtonText}>Buscar no mapa</Text>
                </TouchableOpacity>
                {showForm ? (
                    <>
                        <Text style={styles.formHeading}>Cadastrar supermercado</Text>
                        <Text style={styles.formLabel}>Município do supermercado *</Text>
                        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Selecionar cidade do supermercado" disabled={saving} onPress={()=>setChoosingCity(true)} style={styles.formInput}>
                            <Text style={styles.formHint}>{registrationCity?.ibgeCode ? registrationCity.name + ' - ' + registrationCity.uf : 'Selecionar estado e município'}</Text>
                        </TouchableOpacity>
                        <Text style={styles.formLabel}>Nome do supermercado *</Text>
                        <TextInput
                            style={styles.formInput}
                            placeholder="Ex.: Supermercado Central"
                            placeholderTextColor="#64748B"
                            accessibilityLabel="Nome do supermercado (obrigatório)"
                            value={name}
                            onChangeText={setName}
                            maxLength={255}
                            editable={!saving}
                        />
                        <Text style={styles.formLabel}>Endereço (opcional)</Text>
                        <TextInput
                            style={styles.formInput}
                            placeholder="Rua, número e bairro"
                            placeholderTextColor="#64748B"
                            accessibilityLabel="Endereço (opcional)"
                            maxLength={500}
                            value={address}
                            onChangeText={setAddress}
                            editable={!saving}
                        />
                        <TouchableOpacity
                            style={[styles.registerButton, (!name.trim() || saving || !registrationCity?.ibgeCode) && styles.disabledButton]}
                            accessibilityRole="button"
                            onPress={saveSupermarket}
                            disabled={!name.trim() || saving || !registrationCity?.ibgeCode}
                        >
                            {saving ? <ActivityIndicator color="#FFFFFF" /> : (
                                <Text style={styles.registerButtonText}>{t('save')}</Text>
                            )}
                        </TouchableOpacity>
                        <TouchableOpacity accessibilityRole="button" disabled={saving} onPress={() => {
                            setShowForm(false);
                            setName('');
                            setAddress('');
                        }}>
                            <Text style={styles.cancelText}>{t('cancel')}</Text>
                        </TouchableOpacity>
                    </>
                ) : (
                    <TouchableOpacity accessibilityRole="button" style={styles.registerButton}
                        onPress={() => { setRegistrationCity(city); setShowForm(true); }} disabled={loading}>
                        <Text style={styles.registerButtonText}>{t('register_supermarket')}</Text>
                    </TouchableOpacity>
                )}
            </View>

            {loading ? (
                <View style={styles.loadingContainer}>
                    <ActivityIndicator size="large" color={PRIMARY_BLUE} />
                </View>
            ) : (
                <FlatList
                    data={filteredSupermarkets}
                    renderItem={renderItem}
                    keyExtractor={(item) => String(item.id)}
                    contentContainerStyle={styles.list}
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
                    ListEmptyComponent={
                        <View style={styles.emptyState}>
                            <Text style={styles.emptyText}>{t('no_supermarkets_found')}</Text>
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
    registration: {
        marginHorizontal: 20,
        gap: 8,
    },
    formHeading: { color: '#1F2937', fontSize: 18, fontWeight: '700', marginTop: 8 },
    formHint: { color: '#475569', fontSize: 13 },
    formLabel: { color: '#1F2937', fontSize: 14, fontWeight: '600' },
    formInput: {
        backgroundColor: '#FFFFFF',
        color: '#111827',
        borderWidth: 1,
        borderColor: '#CBD5E1',
        borderRadius: 8,
        minHeight: 48,
        fontSize: 16,
        padding: 12,
    },
    registerButton: {
        alignItems: 'center',
        backgroundColor: PRIMARY_BLUE,
        borderRadius: 8,
        padding: 12,
    },
    registerButtonText: {
        color: '#FFFFFF',
        fontWeight: '600',
    },
    disabledButton: {
        opacity: 0.5,
    },
    cancelText: {
        textAlign: 'center',
        color: PRIMARY_BLUE,
        padding: 8,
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
        flexDirection: 'row',
        backgroundColor: '#FFFFFF',
        borderRadius: 12,
        padding: 16,
        marginBottom: 12,
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 2,
    },
    iconContainer: {
        width: 48,
        height: 48,
        borderRadius: 24,
        backgroundColor: '#EFF6FF',
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 16,
    },
    infoContainer: {
        flex: 1,
    },
    name: {
        fontSize: 16,
        fontWeight: 'bold',
        color: '#1F2937',
        marginBottom: 4,
    },
    addressContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 4,
        gap: 4,
    },
    address: {
        fontSize: 14,
        color: '#6B7280',
        flex: 1,
    },
    type: {
        fontSize: 12,
        color: '#9CA3AF',
        backgroundColor: '#F3F4F6',
        alignSelf: 'flex-start',
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 4,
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

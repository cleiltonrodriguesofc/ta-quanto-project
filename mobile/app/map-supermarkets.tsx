import { Alert } from '@/utils/appAlert';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ArrowLeft, MapPin } from 'lucide-react-native';
import { PRIMARY_BLUE } from '@/constants/colors';
import { useRegion } from '@/context/RegionContext';
import { apiClient } from '@/src/infrastructure/api/apiClient';

type Candidate = {
    source_id: string; name: string; address: string | null; latitude: number; longitude: number;
    status: 'registered' | 'possible_duplicate' | 'available';
};

export default function MapSupermarketsScreen() {
    const router = useRouter();
    const { city } = useRegion();
    const [rows, setRows] = useState<Candidate[]>([]);
    const [searched, setSearched] = useState(false);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState<string | null>(null);
    const [error, setError] = useState('');
    useEffect(() => { setRows([]); setSearched(false); setError(''); }, [city?.key]);
    const region = city ? { city_name: city.name, state_code: city.uf, municipality_code: city.ibgeCode } : null;
    const search = async () => {
        if (!region || loading || saving) return;
        setLoading(true); setError(''); setSearched(false); setRows([]);
        try {
            const { data } = await apiClient.get<{ results: Candidate[] }>('/api/v1/supermarkets/map/search', { params: region });
            setRows(data.results); setSearched(true);
        } catch {
            setError('Não foi possível consultar o OpenStreetMap agora. Você ainda pode pesquisar no Google Maps.');
        } finally { setLoading(false); }
    };
    const save = async (item: Candidate) => {
        if (!region || saving || loading) return;
        setSaving(item.source_id);
        try {
            await apiClient.post('/api/v1/supermarkets/map/import', { ...region, source_id: item.source_id });
            setRows(current => current.map(row => row.source_id === item.source_id ? { ...row, status: 'registered' } : row));
            Alert.alert('Supermercado cadastrado', 'Agora ele aparece na lista da sua cidade.');
        } catch (e: any) {
            const detail = e?.response?.data?.detail;
            Alert.alert('Não foi possível cadastrar', typeof detail === 'string' ? detail : 'Tente novamente.');
        } finally { setSaving(null); }
    };
    const confirm = (item: Candidate) => Alert.alert('Adicionar supermercado?', item.name + '\nConfira se o estabelecimento é da sua cidade e ainda não está cadastrado.', [
        { text: 'Cancelar', style: 'cancel' }, { text: 'Cadastrar', onPress: () => { void save(item); } },
    ]);
    const openMap = (item: Candidate) => void Linking.openURL('https://www.google.com/maps/search/?api=1&query=' +
        encodeURIComponent(item.latitude + ',' + item.longitude)).catch(() => Alert.alert('Não foi possível abrir o mapa.'));
    const searchGoogleMaps = () => {
        if (!city) return;
        const query = 'supermercados e mercadinhos em ' + city.name + ' - ' + city.uf + ', Brasil';
        void Linking.openURL('https://www.google.com/maps/search/?api=1&query=' +
            encodeURIComponent(query)).catch(() => Alert.alert('Não foi possível abrir o Google Maps.'));
    };
    return (
        <SafeAreaView style={styles.container}>
            <View style={styles.header}>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
                    <ArrowLeft size={25} color="#FFF" />
                </TouchableOpacity>
                <Text style={styles.heading}>Buscar supermercados</Text>
            </View>
            <FlatList
                data={rows}
                keyExtractor={row => row.source_id}
                contentContainerStyle={styles.content}
                ListHeaderComponent={<View style={styles.intro}>
                    <Text style={styles.title}>{city ? city.name + ' - ' + city.uf : 'Escolha sua cidade primeiro'}</Text>
                    <Text style={styles.body}>Busque mercados e mercearias na sua cidade para adicionar ao TáQuanto?.</Text>
                    <TouchableOpacity style={[styles.primary, (!region || loading || !!saving) && styles.disabled]} accessibilityRole="button"
                        disabled={!region || loading || !!saving} onPress={search}>
                        {loading ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryText}>{searched ? 'Buscar novamente no OpenStreetMap' : 'Buscar no OpenStreetMap'}</Text>}
                    </TouchableOpacity>
                    <TouchableOpacity accessibilityRole="link" onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright').catch(() => {})}>
                        <Text style={styles.link}>© OpenStreetMap contributors · ODbL</Text>
                    </TouchableOpacity>
                    {!!error && <Text style={styles.body}>{error}</Text>}
                    {searched && !rows.length && <Text style={styles.body}>Nenhum mercado mapeado foi encontrado nesta cidade. Isso não significa que não existam supermercados.</Text>}
                    <TouchableOpacity accessibilityRole="link" disabled={!region} style={[styles.secondary, !region && styles.disabled]} onPress={searchGoogleMaps}>
                        <Text style={styles.secondaryText}>Pesquisar no Google Maps</Text>
                    </TouchableOpacity>
                    <Text style={styles.body}>Abre a pesquisa de locais no Google Maps. Depois, volte e cadastre manualmente os dados do estabelecimento que você conhece.</Text>
                    <TouchableOpacity accessibilityRole="button" onPress={() => router.back()}>
                        <Text style={styles.link}>Voltar à lista para cadastrar manualmente</Text>
                    </TouchableOpacity>
                </View>}
                renderItem={({ item }) => <View style={styles.card}>
                    <View style={styles.row}><MapPin size={20} color={PRIMARY_BLUE} /><Text style={styles.name}>{item.name}</Text></View>
                    <Text style={styles.body}>{item.address || 'Endereço não informado no mapa'}</Text>
                    <TouchableOpacity accessibilityRole="link" onPress={() => openMap(item)}>
                        <Text style={styles.link}>Abrir no Google Maps</Text>
                    </TouchableOpacity>
                    {item.status === 'available' ? <TouchableOpacity accessibilityRole="button"
                        disabled={!!saving || loading} style={[styles.primary, !!saving && styles.disabled]} onPress={() => confirm(item)}>
                        {saving === item.source_id ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryText}>Adicionar ao TáQuanto?</Text>}
                    </TouchableOpacity> : <Text style={styles.body}>{item.status === 'registered' ? 'Já cadastrado' : 'Possível cadastro existente — confira com o administrador'}</Text>}
                </View>}
            />
        </SafeAreaView>
    );
}
const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#F8FAFC' },
    header: { backgroundColor: PRIMARY_BLUE, padding: 18, flexDirection: 'row', alignItems: 'center', gap: 16 },
    heading: { fontSize: 21, color: '#FFF', fontWeight: '700', flex: 1 },
    content: { padding: 20, gap: 12, paddingBottom: 40 },
    intro: { gap: 12, marginBottom: 12 },
    title: { fontSize: 24, fontWeight: '700', color: '#1F2937' },
    body: { color: '#475569', fontSize: 15, lineHeight: 21 },
    primary: { backgroundColor: PRIMARY_BLUE, borderRadius: 10, padding: 13, alignItems: 'center' },
    primaryText: { color: '#FFF', fontWeight: '700', fontSize: 15 },
    secondary: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: PRIMARY_BLUE, borderRadius: 10, padding: 13, alignItems: 'center' },
    secondaryText: { color: PRIMARY_BLUE, fontWeight: '700', fontSize: 15 },
    disabled: { opacity: 0.55 },
    link: { color: PRIMARY_BLUE, textDecorationLine: 'underline', paddingVertical: 5 },
    card: { backgroundColor: '#FFF', borderRadius: 12, padding: 16, gap: 8, borderWidth: 1, borderColor: '#E2E8F0' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    name: { color: '#1F2937', fontSize: 17, fontWeight: '700', flex: 1 },
});

import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, ScrollView, StyleSheet, ActivityIndicator } from 'react-native';
import { MapPin, LocateFixed } from 'lucide-react-native';
import { PRIMARY_BLUE } from '@/constants/colors';
import { useRegion } from '@/context/RegionContext';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { cityRegion, detectRegion } from '@/utils/region';
export function CityPicker({ onClose }: { onClose?: () => void }) {
  const { city, choose } = useRegion();
  const [name, setName] = useState(city?.name || '');
  const [uf, setUf] = useState(city?.uf || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [detected, setDetected] = useState(false);
  const [suggestions,setSuggestions] = useState<{id:string;name:string;uf:string;key:string}[]>([]);
  const lookup = async (state:string) => (await apiClient.get<{id:string;name:string;uf:string;key:string}[]>('/api/v1/supermarkets/municipalities',{params:{uf:state},timeout:20000})).data;
  const locate = async () => {
    setBusy(true); setError('');
    try {
      const result = await detectRegion();
      if (!result) { setError('Não conseguimos identificar a cidade. Informe manualmente.'); return; }
      setName(result.name); setUf(result.uf); setDetected(true);
    } catch { setError('Localização indisponível. Informe sua cidade manualmente.'); }
    finally { setBusy(false); }
  };
  const save = async () => {
    const result = cityRegion(name, uf);
    if (!result) { setError('Informe o nome da cidade e uma UF válida (ex.: AC).'); return; }
    setBusy(true); setError('');
    try {
      const rows = await lookup(result.uf);
      const official = rows.find(row => row.key === result.key);
      if (!official) { setSuggestions(rows.filter(row => row.name.toLowerCase().includes(name.trim().toLowerCase())).slice(0,8)); setError('Município não encontrado no IBGE. Confira o nome e a UF.'); return; }
      await choose({name:official.name, uf:official.uf, key:official.key, ibgeCode:official.id}); onClose?.();
    } catch { if (city?.key === result.key && city.ibgeCode) { await choose(city); onClose?.(); } else setError('Consulta ao IBGE indisponível. Tente novamente.'); }
    finally { setBusy(false); }
  };
  return <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <MapPin size={42} color={PRIMARY_BLUE}/>
    <Text style={styles.title}>Onde vais fazer compras?</Text>
    <Text style={styles.desc}>Mostraremos apenas preços e supermercados da cidade escolhida. Não armazenamos tua posição exata.</Text>
    <TouchableOpacity disabled={busy} onPress={() => void locate()} style={styles.outline} accessibilityRole="button">
      <LocateFixed color={PRIMARY_BLUE} size={20}/><Text style={styles.blue}>Usar minha localização</Text>
    </TouchableOpacity>
    {detected && <Text style={styles.desc}>Confirme se a cidade identificada está correta.</Text>}
    <Text style={styles.label}>Cidade</Text><TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Ex.: Xapuri" placeholderTextColor="#64748B" maxLength={120} />
    <Text style={styles.label}>UF</Text><TextInput style={styles.input} value={uf} onChangeText={setUf} autoCapitalize="characters" placeholder="Ex.: AC" placeholderTextColor="#64748B" maxLength={2}/>
    {suggestions.map(row => <TouchableOpacity key={row.id} onPress={()=>{setName(row.name);setUf(row.uf);setSuggestions([]);setError('');}} style={styles.outline}><Text style={styles.blue}>{row.name} — {row.uf}</Text></TouchableOpacity>)}
    {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
    <TouchableOpacity disabled={busy} onPress={() => void save()} style={styles.primary} accessibilityRole="button">{busy ? <ActivityIndicator color="#fff"/> : <Text style={styles.white}>Confirmar cidade</Text>}</TouchableOpacity>
    {onClose && city && <TouchableOpacity onPress={onClose} disabled={busy}><Text style={styles.blue}>Cancelar</Text></TouchableOpacity>}
  </ScrollView>;
}
const styles = StyleSheet.create({
  screen:{ flexGrow:1, padding:24, paddingTop:72, paddingBottom:48, gap:14, backgroundColor:'#F8FAFC' },
  title:{ fontSize:28,fontWeight:'800',color:'#172033' }, desc:{fontSize:15,color:'#475569',lineHeight:23},
  label:{fontWeight:'700',color:'#334155'}, input:{backgroundColor:'#fff',color:'#172033',padding:14,borderWidth:1,borderColor:'#CBD5E1',borderRadius:10},
  outline:{backgroundColor:'#EFF6FF',padding:14,borderRadius:12,flexDirection:'row',gap:10,alignItems:'center'}, blue:{color:PRIMARY_BLUE,fontWeight:'700'},
  primary:{backgroundColor:PRIMARY_BLUE,padding:16,borderRadius:12,alignItems:'center'}, white:{color:'#fff',fontWeight:'700'},error:{color:'#B91C1C'}
});

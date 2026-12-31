import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, FlatList, StyleSheet, ActivityIndicator } from 'react-native';
import { MapPin, LocateFixed, ChevronDown, ChevronLeft, Check } from 'lucide-react-native';
import { PRIMARY_BLUE } from '@/constants/colors';
import { useRegion } from '@/context/RegionContext';
import { CityRegion, detectRegion } from '@/utils/region';
import { BRAZILIAN_STATES, getMunicipalities, normalizeSearch } from '@/utils/municipalities';

type CityPickerProps = { onClose?: () => void; initialCity?: CityRegion | null; onSelectCity?: (city: CityRegion) => void | Promise<void> };
export function CityPicker({ onClose, initialCity, onSelectCity }: CityPickerProps) {
  const { city: activeCity, choose } = useRegion();
  const city = initialCity === undefined ? activeCity : initialCity;
  const [uf, setUf] = useState(city?.uf || '');
  const [selected, setSelected] = useState<CityRegion | null>(city?.ibgeCode ? city : null);
  const [panel, setPanel] = useState<'form'|'states'|'cities'>('form');
  const [rows, setRows] = useState<CityRegion[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');
  const [retry, setRetry] = useState(0);
  const [detected, setDetected] = useState<CityRegion | null>(null);
  const autoMatch = useRef<CityRegion | null>(city?.ibgeCode ? null : city);
  useEffect(() => {
    if (!uf) return;
    let active = true;
    setLoading(true); setListError(''); setRows([]);
    void getMunicipalities(uf).then(data => {
      if (!active) return;
      setRows(data);
      const target = autoMatch.current;
      if (target?.uf === uf) {
        const official = data.find(row => row.key === target.key);
        if (official) setSelected(official);
        autoMatch.current = null;
      }
    }).catch(() => { if (active) setListError('Não foi possível carregar os municípios. Tente novamente.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [uf, retry]);
  const selectState = (state: string) => {
    autoMatch.current = null; setDetected(null); setError(''); setQuery('');
    if (state !== uf) { setSelected(null); setRows([]); setListError(''); setLoading(true); setUf(state); }
    setPanel('cities');
  };
  const locate = async () => {
    setBusy(true); setError('');
    try {
      const result = await detectRegion();
      if (!result) { setError('Não conseguimos identificar a cidade. Escolha o estado e o município.'); return; }
      setDetected(result); setSelected(null);
      autoMatch.current = result;
      if (result.uf === uf) setRetry(value => value + 1); else setUf(result.uf);
      setQuery(''); setPanel('cities');
    } catch { setError('Localização indisponível. Escolha o estado e o município.'); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (!selected?.ibgeCode || selected.uf !== uf) return;
    setBusy(true); setError('');
    try { await (onSelectCity ? onSelectCity(selected) : choose(selected)); onClose?.(); }
    catch { setError('Não foi possível salvar a cidade. Tente novamente.'); }
    finally { setBusy(false); }
  };
  if (panel !== 'form') {
    const isStates = panel === 'states';
    const items = isStates
      ? BRAZILIAN_STATES.map(([code, name]) => ({ id:code, label: name + ' (' + code + ')' }))
      : rows.map(row => ({ id:row.ibgeCode!, label:row.name }));
    const filtered = items.filter(item => normalizeSearch(item.label).includes(normalizeSearch(query)));
    return <View style={styles.listScreen}>
      <TouchableOpacity style={styles.back} onPress={() => { setQuery(''); setPanel('form'); }} accessibilityRole="button" accessibilityLabel="Voltar">
        <ChevronLeft color={PRIMARY_BLUE} size={24}/><Text style={styles.blue}>Voltar</Text>
      </TouchableOpacity>
      <Text style={styles.title}>{isStates ? 'Selecione o estado' : 'Selecione o município'}</Text>
      {!isStates && <Text style={styles.desc}>{BRAZILIAN_STATES.find(([code])=>code===uf)?.[1]} ({uf})</Text>}
      {!isStates && detected?.uf === uf && <Text style={styles.desc}>Cidade detectada: {detected.name}. Selecione para confirmar.</Text>}
      <TextInput style={styles.input} value={query} onChangeText={setQuery} placeholder={isStates ? 'Buscar estado' : 'Buscar município'} placeholderTextColor="#64748B" accessibilityLabel={isStates ? 'Buscar estado' : 'Buscar município'}/>
      {!isStates && loading ? <View style={styles.status}><ActivityIndicator color={PRIMARY_BLUE}/><Text style={styles.desc}>Carregando municípios...</Text></View> :
        !isStates && listError ? <View style={styles.status}><Text style={styles.error}>{listError}</Text><TouchableOpacity style={styles.outline} onPress={()=>setRetry(value=>value+1)}><Text style={styles.blue}>Tentar novamente</Text></TouchableOpacity></View> :
        <FlatList data={filtered} keyExtractor={item=>item.id} keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={styles.desc}>Nenhum resultado encontrado.</Text>}
          renderItem={({item})=><TouchableOpacity style={styles.option} accessibilityRole="button" onPress={()=>{
            if (isStates) selectState(item.id);
            else { const row = rows.find(entry=>entry.ibgeCode===item.id); if (row) { setSelected(row); setDetected(null); setQuery(''); setPanel('form'); } }
          }}><Text style={styles.optionText}>{item.label}</Text>{(isStates ? uf === item.id : selected?.ibgeCode === item.id) && <Check color={PRIMARY_BLUE} size={20}/>}</TouchableOpacity>}/>
      }
    </View>;
  }
  return <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <MapPin size={42} color={PRIMARY_BLUE}/>
    <Text style={styles.title}>{onSelectCity ? "Cidade do supermercado" : "Onde vais fazer compras?"}</Text>
    <Text style={styles.desc}>{onSelectCity ? "Escolha o município onde esta unidade está localizada." : "Mostraremos apenas preços e supermercados da cidade escolhida. Não armazenamos tua posição exata."}</Text>
    <TouchableOpacity disabled={busy} onPress={() => void locate()} style={styles.outline} accessibilityRole="button">
      <LocateFixed color={PRIMARY_BLUE} size={20}/><Text style={styles.blue}>Usar minha localização</Text>
    </TouchableOpacity>
    <Text style={styles.label}>Estado (UF)</Text>
    <TouchableOpacity style={styles.select} disabled={busy} accessibilityRole="button" accessibilityLabel="Selecionar estado" onPress={()=>{setQuery('');setPanel('states');}}>
      <Text style={uf ? styles.optionText : styles.placeholder}>{uf ? BRAZILIAN_STATES.find(([code])=>code===uf)?.[1] + ' (' + uf + ')' : 'Escolher estado'}</Text><ChevronDown color={PRIMARY_BLUE} size={20}/>
    </TouchableOpacity>
    <Text style={styles.label}>Município</Text>
    <TouchableOpacity style={[styles.select, !uf && styles.disabled]} disabled={!uf || busy} accessibilityRole="button" accessibilityLabel="Selecionar município" onPress={()=>{setQuery('');setPanel('cities');}}>
      <Text style={selected ? styles.optionText : styles.placeholder}>{selected?.name || 'Escolher município'}</Text><ChevronDown color={PRIMARY_BLUE} size={20}/>
    </TouchableOpacity>
    {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
    <TouchableOpacity disabled={busy || !selected?.ibgeCode} onPress={() => void save()} style={[styles.primary, (busy || !selected?.ibgeCode) && styles.disabled]} accessibilityRole="button">{busy ? <ActivityIndicator color="#fff"/> : <Text style={styles.white}>Confirmar cidade</Text>}</TouchableOpacity>
    {onClose && <TouchableOpacity onPress={onClose} disabled={busy}><Text style={styles.blue}>Cancelar</Text></TouchableOpacity>}
  </ScrollView>;
}
const styles = StyleSheet.create({
  screen:{ flexGrow:1, padding:24, paddingTop:72, paddingBottom:48, gap:14, backgroundColor:'#F8FAFC' },
  listScreen:{ flex:1,padding:24,paddingTop:64,paddingBottom:24,gap:12,backgroundColor:'#F8FAFC' },
  back:{flexDirection:'row',alignItems:'center',gap:6},
  title:{ fontSize:28,fontWeight:'800',color:'#172033' }, desc:{fontSize:15,color:'#475569',lineHeight:23},
  label:{fontWeight:'700',color:'#334155'}, input:{backgroundColor:'#fff',color:'#172033',padding:14,borderWidth:1,borderColor:'#CBD5E1',borderRadius:10},
  select:{backgroundColor:'#fff',padding:14,borderWidth:1,borderColor:'#CBD5E1',borderRadius:10,flexDirection:'row',justifyContent:'space-between',alignItems:'center'},
  option:{backgroundColor:'#fff',paddingVertical:16,paddingHorizontal:12,borderBottomWidth:1,borderColor:'#E2E8F0',flexDirection:'row',justifyContent:'space-between',alignItems:'center'},
  optionText:{fontSize:16,color:'#172033',flexShrink:1},placeholder:{fontSize:16,color:'#64748B'},status:{gap:12,alignItems:'center',padding:16},
  outline:{backgroundColor:'#EFF6FF',padding:14,borderRadius:12,flexDirection:'row',gap:10,alignItems:'center'}, blue:{color:PRIMARY_BLUE,fontWeight:'700'},
  primary:{backgroundColor:PRIMARY_BLUE,padding:16,borderRadius:12,alignItems:'center'}, white:{color:'#fff',fontWeight:'700'},error:{color:'#B91C1C'},disabled:{opacity:0.5}
});

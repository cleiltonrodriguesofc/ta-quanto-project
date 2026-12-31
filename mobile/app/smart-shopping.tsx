import { Alert } from '@/utils/appAlert';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ArrowLeft, Plus, Minus, Trash2, ShoppingCart, Package } from 'lucide-react-native';
import { ProductImage } from '@/components/ProductImage';
import { PRIMARY_BLUE } from '@/constants/colors';
import { useRegion } from '@/context/RegionContext';
import { useAuth } from '@/context/AuthContext';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { Coordinates, estimateTrip, parseNonnegative } from '@/utils/travelEstimate';
import { brl } from '@/utils/brasil';
type Product = {barcode:string; name:string; brand?:string; image_url?:string};
type Item = Product & {quantity:number};
type Line = Item & {store_id:string;store_name:string;address?:string;latitude?:number|null;longitude?:number|null;unit_cents:number;total_cents:number;reported_at:string};
type Plan = {total_cents:number;store_count:number;lines:Line[]};
type Strategy = 'single'|'two'|'split';
type Quote = {quote_id:string|null;plans:Partial<Record<Strategy,Plan|null>>;missing:string[];reference_cents:number|null;pair_skipped:boolean};
type History = {paid_cents:number;difference_cents:number;comparable_count:number;purchase_count:number;purchases:{id:string;paid_cents:number;difference_cents:number|null;created_at:string}[]};
const names:Record<Strategy,string> = {single:'Uma loja',two:'Até duas lojas',split:'Menor preço por item'};
const money = (c:number) => brl(c/100);
export default function SmartShopping() {
  const router=useRouter(); const {city}=useRegion(); const {session}=useAuth();
  const owner=session?.userId;
  const key='taquanto_smart_list:'+owner;
  const [items,setItems]=useState<Item[]>([]);
  const [loadedOwner,setLoadedOwner]=useState<string|undefined>(undefined);
  const loaded=!!owner && loadedOwner===owner;
  const [search,setSearch]=useState(''); const [results,setResults]=useState<Product[]>([]);
  const [searching,setSearching]=useState(false); const [searchError,setSearchError]=useState(false);
  const [age,setAge]=useState(7); const [quote,setQuote]=useState<Quote|null>(null);
  const [strategy,setStrategy]=useState<Strategy>('split'); const [busy,setBusy]=useState(false);
  const [paid,setPaid]=useState(''); const [history,setHistory]=useState<History|null>(null);
  const [error,setError]=useState('');
  const [origin,setOrigin]=useState<Coordinates|null>(null);
  const [locating,setLocating]=useState(false);
  const [travelError,setTravelError]=useState('');
  const [costKm,setCostKm]=useState('');
  const [manualKm,setManualKm]=useState<Partial<Record<Strategy,string>>>({});
  const locate=async()=>{setLocating(true);setTravelError('');try{const L=await import('expo-location');const p=await L.requestForegroundPermissionsAsync();if(p.status!=='granted'){setTravelError('Permissão negada. Informe as distâncias manualmente.');return;}const pos=await L.getCurrentPositionAsync({accuracy:L.Accuracy.Balanced});setOrigin({latitude:pos.coords.latitude,longitude:pos.coords.longitude});}catch{setTravelError('Localização indisponível. Informe as distâncias manualmente.');}finally{setLocating(false);}};
  const estimate=(s:Strategy)=>{const plan=quote?.plans[s];if(!plan)return null;const km=manualKm[s]?.trim()?parseNonnegative(manualKm[s]!):origin?estimateTrip(origin,plan.lines):null;const rate=parseNonnegative(costKm);return km===null?null:{km,travel:rate===null?null:Math.round(km*rate*100), total:rate===null?null:plan.total_cents+Math.round(km*rate*100)};};
  const refreshHistory=()=>apiClient.get<History>('/api/v1/shopping/history').then(r=>setHistory(r.data)).catch(()=>{});
  useEffect(()=>{let active=true; setLoadedOwner(undefined);setItems([]);setQuote(null);setHistory(null);
    if(!owner)return;
    AsyncStorage.getItem(key).then(v=>{if(active && v){const data=JSON.parse(v);if(Array.isArray(data))setItems(data.slice(0,30));}}).catch(()=>{}).finally(()=>{if(active)setLoadedOwner(owner);});
    apiClient.get<History>('/api/v1/shopping/history').then(r=>{if(active)setHistory(r.data);}).catch(()=>{});
    return()=>{active=false;};
  },[owner,key]);
  useEffect(()=>{if(loaded&&owner)void AsyncStorage.setItem(key,JSON.stringify(items)).catch(()=>{});},[items,loaded,owner,key]);
  useEffect(()=>{setQuote(null);setPaid('');setOrigin(null);setManualKm({});},[city?.key]);
  useEffect(()=>{let active=true;setResults([]);setSearchError(false);setSearching(false);
    const q=search.trim();if(q.length<2)return;
    setSearching(true);
    const timer=setTimeout(()=>{apiClient.get<Product[]>('/api/v1/products/catalog',{params:{q,limit:20}}).then(r=>{if(active)setResults(r.data);}).catch(()=>{if(active)setSearchError(true);}).finally(()=>{if(active)setSearching(false);});},350);
    return()=>{active=false;clearTimeout(timer);};
  },[search]);
  const change=(next:Item[])=>{setItems(next);setQuote(null);setError('');setPaid('');};
  const add=(p:Product)=>{if(items.some(i=>i.barcode===p.barcode)||items.length>=30)return;change([...items,{...p,quantity:1}]);setSearch('');};
  const compare=async()=>{if(!city||!items.length||busy)return;setManualKm({});setBusy(true);setError('');setQuote(null);setPaid('');
    try{const {data}=await apiClient.post<Quote>('/api/v1/shopping/compare',{city:city.key,max_age_days:age,items:items.map(({barcode,quantity})=>({barcode,quantity}))});setQuote(data);setStrategy(data.plans.split?'split':data.plans.two?'two':'single');}
    catch{setError('Não foi possível comparar. Verifique sua conexão e tente novamente.');}finally{setBusy(false);}
  };
  const complete=()=>{const clean=paid.trim().replace(/^R\$\s*/,''); const normalized=clean.includes(',')?clean.replace(/\./g,'').replace(',','.'):clean;
    const value=Math.round(Number(normalized)*100);if(!/^\d+(\.\d{1,2})?$/.test(normalized)||!Number.isSafeInteger(value)||value<=0||!quote?.quote_id){setError('Informe o total realmente pago, por exemplo 120,50.');return;}
    Alert.alert('Concluir compra','Confirma que compraste todos os itens da lista pelo total de '+money(value)+'?',[{text:'Cancelar',style:'cancel'},{text:'Confirmar',onPress:async()=>{setBusy(true);setError('');try{await apiClient.post('/api/v1/shopping/complete',{quote_id:quote.quote_id,strategy,paid_cents:value,all_items_purchased:true});change([]);await refreshHistory();Alert.alert('Compra registrada');}catch{setError('Não foi possível registrar. Tente novamente.');}finally{setBusy(false);}}}]);
  };
  const available = (['single','two','split'] as Strategy[]).filter(s=>!!quote?.plans[s]);
  const costs = available.map(s=>({s, total:estimate(s)?.total}));
  const best = costs.length && costs.every(c=>c.total!==null&&c.total!==undefined)
    ? [...costs].sort((a,b)=>a.total!-b.total!)[0] : null;
  const plan=quote?.plans[strategy];const groups:Record<string,Line[]>={};for(const line of plan?.lines||[])(groups[line.store_id]??=[]).push(line);
  return <SafeAreaView style={styles.screen}><View style={styles.header}><TouchableOpacity onPress={()=>router.back()} accessibilityLabel="Voltar"><ArrowLeft color="#fff"/></TouchableOpacity><View style={{flex:1}}><Text style={styles.title}>Lista inteligente</Text><Text style={{color:'#DBEAFE'}}>{city?city.name+' – '+city.uf:'Selecione a cidade na tela inicial'}</Text></View><ShoppingCart color="#fff"/></View>
  <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
  <View style={styles.card}><Text style={styles.heading}>Minha economia neste mês</Text><Text style={styles.total}>{history?.comparable_count?money(history.difference_cents):'—'}</Text><Text style={styles.note}>Diferença entre o menor total em uma loja na comparação e o valor informado como pago. Não inclui transporte.</Text>{history&&<Text style={styles.note}>{history.purchase_count} compras · {money(history.paid_cents)} pagos · {history.comparable_count} comparáveis</Text>}</View>
  <Text style={styles.heading}>O que vais comprar?</Text><TextInput editable={!busy&&loaded} value={search} onChangeText={setSearch} placeholder="Buscar nome, marca ou código" placeholderTextColor="#64748B" style={styles.input}/>
  {searching&&<ActivityIndicator color={PRIMARY_BLUE}/>}
  {searchError&&<Text style={styles.note}>Busca indisponível. Tente novamente.</Text>}
  {results.map(p=><TouchableOpacity disabled={busy||items.some(i=>i.barcode===p.barcode)||items.length>=30} key={p.barcode} onPress={()=>add(p)} style={styles.line}><ProductImage barcode={p.barcode} uri={p.image_url} style={styles.thumbnail} fallback={<View style={styles.thumbPlaceholder}><Package size={20} color="#94A3B8"/></View>}/><View style={{flex:1}}><Text style={styles.label}>{p.name}</Text><Text style={styles.note}>{p.brand||p.barcode}</Text></View><Plus color={PRIMARY_BLUE}/></TouchableOpacity>)}
  {search.trim().length>=2&&!searching&&!searchError&&!results.length&&<Text style={styles.note}>Nenhum produto encontrado.</Text>}
  {!items.length&&<Text style={styles.note}>Adicione produtos do catálogo para montar a lista.</Text>}
  {items.map(item=><View key={item.barcode} style={styles.line}><ProductImage resolveMissing barcode={item.barcode} uri={item.image_url} style={styles.thumbnail} fallback={<View style={styles.thumbPlaceholder}><Package size={20} color="#94A3B8"/></View>}/><View style={{flex:1}}><Text style={styles.label}>{item.name}</Text><Text style={styles.note}>{item.brand||item.barcode}</Text></View><TouchableOpacity disabled={busy||item.quantity<=1} accessibilityLabel="Diminuir quantidade" onPress={()=>change(items.map(i=>i.barcode===item.barcode?{...i,quantity:i.quantity-1}:i))}><Minus color={PRIMARY_BLUE}/></TouchableOpacity><Text style={styles.label}>{item.quantity}</Text><TouchableOpacity disabled={busy||item.quantity>=99} accessibilityLabel="Aumentar quantidade" onPress={()=>change(items.map(i=>i.barcode===item.barcode?{...i,quantity:i.quantity+1}:i))}><Plus color={PRIMARY_BLUE}/></TouchableOpacity><TouchableOpacity disabled={busy} accessibilityLabel="Remover produto" onPress={()=>change(items.filter(i=>i.barcode!==item.barcode))}><Trash2 size={19} color="#B91C1C"/></TouchableOpacity></View>)}
  <Text style={styles.heading}>Atualidade dos preços</Text><View style={styles.row}>{[1,7,30].map(n=><TouchableOpacity key={n} disabled={busy} onPress={()=>{setAge(n);setQuote(null);}} style={[styles.pill,age===n&&styles.selected]}><Text style={{color:age===n?'white':PRIMARY_BLUE,fontWeight:'600'}}>{n===1?'24 horas':n+' dias'}</Text></TouchableOpacity>)}</View>
  <TouchableOpacity disabled={!city||!items.length||busy||!loaded} style={[styles.button,(!city||!items.length||busy||!loaded)&&{opacity:.45}]} onPress={compare}>{busy?<ActivityIndicator color="white"/>:<Text style={styles.buttonText}>Comparar minha compra</Text>}</TouchableOpacity>
  {!!error&&<Text accessibilityLiveRegion="polite" style={{color:'#B91C1C'}}>{error}</Text>}
  {quote&&quote.missing.length>0&&<View style={styles.card}><Text style={styles.heading}>Faltam preços recentes</Text>{quote.missing.map(b=><Text key={b} style={styles.note}>{items.find(i=>i.barcode===b)?.name||b}</Text>)}<Text style={styles.note}>Registre preços ou amplie o período. Não mostramos total incompleto como economia.</Text></View>}
  {quote?.quote_id&&<><Text style={styles.heading}>Onde comprar</Text><View style={styles.card}><Text style={styles.label}>Incluir deslocamento na comparação</Text><Text style={styles.note}>Use o GPS apenas para estimar ida e volta em linha reta, ou informe os km reais de cada opção. Tua posição não sai do aparelho.</Text><TouchableOpacity onPress={locate} disabled={locating} style={styles.pill}><Text style={{color:PRIMARY_BLUE}}>{locating?'Identificando...':origin?'Atualizar ponto de partida':'Usar minha localização'}</Text></TouchableOpacity>{!!travelError&&<Text style={styles.note}>{travelError}</Text>}<TextInput style={styles.input} value={costKm} onChangeText={setCostKm} placeholder="Custo em R$ por km (ex.: 0,80)" placeholderTextColor="#64748B" keyboardType="decimal-pad"/></View>{(['single','two','split'] as Strategy[]).map(s=>{const option=quote.plans[s];const trip=estimate(s);return <TouchableOpacity disabled={!option||busy} key={s} onPress={()=>setStrategy(s)} style={[styles.card,strategy===s&&{borderColor:PRIMARY_BLUE,borderWidth:2}]}><Text style={styles.label}>{names[s]}</Text><Text style={styles.total}>{option?money(option.total_cents):'Indisponível'}</Text>{option&&<><Text style={styles.note}>{option.store_count} estabelecimento(s)</Text><TextInput style={styles.input} value={manualKm[s]||''} onChangeText={v=>setManualKm(old=>({...old,[s]:v}))} placeholder="Km ida/volta (manual)" placeholderTextColor="#64748B" keyboardType="decimal-pad"/>{trip?<><Text style={styles.note}>{trip.km.toFixed(1)} km {manualKm[s]?.trim()?'informados':'estimados em linha reta'}</Text>{trip.travel!==null&&trip.total!==null&&<><Text style={styles.note}>Deslocamento: {money(trip.travel)}</Text><Text style={styles.label}>Total com deslocamento: {money(trip.total)}</Text></>}</>:<Text style={styles.note}>Distância indisponível. Informe km manualmente.</Text>}</>}</TouchableOpacity>;})}
  {best&&<View style={styles.card}><Text style={styles.label}>Menor total entre as opções comparadas</Text><Text style={styles.total}>{names[best.s]} · {money(best.total!)}</Text><Text style={styles.note}>Inclui o deslocamento estimado. As estratégias foram selecionadas pelos preços dos produtos.</Text></View>}
  {quote.pair_skipped&&<Text style={styles.note}>Comparação de duas lojas indisponível nesta consulta: muitos estabelecimentos.</Text>}
  {plan&&<><Text style={styles.heading}>Roteiro de compras</Text>{Object.entries(groups).map(([id,lines])=><View key={id} style={styles.card}><Text style={styles.label}>{lines[0].store_name}</Text>{!!lines[0].address&&<Text style={styles.note}>{lines[0].address}</Text>}{lines.map(line=><View key={line.barcode} style={styles.line}><ProductImage barcode={line.barcode} uri={line.image_url} style={styles.thumbnail} fallback={<View style={styles.thumbPlaceholder}><Package size={20} color="#94A3B8"/></View>}/><View style={{flex:1}}><Text style={styles.label}>{line.quantity} × {line.name}</Text><Text style={styles.note}>{money(line.unit_cents)} por un. · {new Date(line.reported_at).toLocaleDateString('pt-BR')}</Text></View><Text style={styles.label}>{money(line.total_cents)}</Text></View>)}<Text style={styles.label}>Subtotal: {money(lines.reduce((sum,l)=>sum+l.total_cents,0))}</Text></View>)}
  {quote.reference_cents!==null&&<Text style={styles.note}>Economia potencial frente à melhor compra em uma loja: {money(quote.reference_cents-plan.total_cents)}.</Text>}
  <Text style={styles.note}>Preços colaborativos e disponibilidade podem mudar. Os totais com deslocamento são estimativas; a economia mensal continua comparando somente produtos.</Text><Text style={styles.heading}>Quanto pagaste de verdade?</Text><TextInput value={paid} editable={!busy} onChangeText={setPaid} keyboardType="decimal-pad" placeholder="R$ 0,00" placeholderTextColor="#64748B" style={styles.input}/><TouchableOpacity disabled={busy||!paid.trim()} onPress={complete} style={[styles.button,(!paid.trim()||busy)&&{opacity:.45}]}><Text style={styles.buttonText}>Registrar compra concluída</Text></TouchableOpacity></>}</>}
  {!!history?.purchases.length&&<><Text style={styles.heading}>Compras deste mês</Text>{history.purchases.map(p=><View key={p.id} style={styles.card}><Text style={styles.label}>{new Date(p.created_at).toLocaleDateString('pt-BR')} · {money(p.paid_cents)} pagos</Text><Text style={styles.note}>{p.difference_cents===null?'Sem referência comparável':'Diferença: '+money(p.difference_cents)}</Text></View>)}</>}
  </ScrollView></SafeAreaView>;
}
const styles=StyleSheet.create({thumbnail:{width:40,height:40,borderRadius:8,backgroundColor:"#F1F5F9"},thumbPlaceholder:{width:40,height:40,borderRadius:8,backgroundColor:"#F1F5F9",alignItems:"center",justifyContent:"center"},screen:{flex:1,backgroundColor:'#F8FAFC'},header:{backgroundColor:PRIMARY_BLUE,padding:16,flexDirection:'row',alignItems:'center',gap:16},title:{fontSize:22,fontWeight:'700',color:'white'},content:{padding:16,gap:12,paddingBottom:40},card:{padding:15,borderRadius:12,borderColor:'#E2E8F0',borderWidth:1,backgroundColor:'white',gap:6},heading:{fontSize:18,fontWeight:'700',color:'#1E293B'},label:{fontSize:15,fontWeight:'600',color:'#1E293B'},note:{fontSize:13,color:'#475569',lineHeight:19},total:{fontSize:24,fontWeight:'700',color:'#047857'},input:{padding:14,borderRadius:10,borderWidth:1,borderColor:'#CBD5E1',backgroundColor:'white',color:'#111827',fontSize:16},line:{flexDirection:'row',alignItems:'center',gap:12,padding:12,backgroundColor:'white',borderRadius:10,borderWidth:1,borderColor:'#E2E8F0'},row:{flexDirection:'row',gap:8},pill:{padding:10,borderRadius:10,borderWidth:1,borderColor:PRIMARY_BLUE},selected:{backgroundColor:PRIMARY_BLUE},button:{padding:15,backgroundColor:PRIMARY_BLUE,borderRadius:12,alignItems:'center'},buttonText:{fontWeight:'700',color:'white',fontSize:16}});

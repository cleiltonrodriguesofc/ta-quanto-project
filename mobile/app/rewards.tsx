import { Alert } from '@/utils/appAlert';
import { PRIMARY_BLUE } from '@/constants/colors';
import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Award, Bell, ChevronRight, Gift, Share2, Trophy, Users } from 'lucide-react-native';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { useAuth } from '@/context/AuthContext';
import { brl } from '@/utils/brasil';
import { inviteFriends } from '@/utils/inviteFriends';

type Summary = {
  user_id: string; xp: number; level: number; weekly_xp: number; week_ends_at: string;
  ranking: boolean; count_views: boolean; alias: string | null;
  leaders: { alias: string; xp: number; me: boolean }[];
  missions: { key: string; progress: number; goal: number; bonus: number }[];
  impact: { products: number; stores: number; prices: number; confirmations_received: number; views_30d: number };
  room: { code: string; members: number; progress: number; goal: number } | null;
  watches: { barcode: string; name: string; baseline: number; current: number | null; store: string | null }[];
};
const missionTitles: Record<string, string> = { explorer: 'Explorador de preços', confirm: 'De olho nas ofertas', discover: 'Descobridor' };
const missionDescriptions: Record<string, string> = { explorer: 'Compartilhe preços novos ou atualizados', confirm: 'Confirme preços de outros colaboradores', discover: 'Cadastre produtos ainda desconhecidos' };

function Progress({ value, goal }: { value: number; goal: number }) {
  return <View style={s.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: goal, now: Math.min(goal, value) }}><View style={[s.fill, { width: `${Math.min(100, Math.max(0, value / goal * 100))}%` }]} /></View>;
}
export default function RewardsScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const owner = session?.userId;
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [code, setCode] = useState('');
  const generation = useRef(0);
  const current = data?.user_id === owner ? data : null;
  const load = useCallback(async () => {
    const id = ++generation.current;
    if (!owner) { setData(null); setLoading(false); return; }
    setLoading(true); setError(false);
    try {
      const r = await apiClient.get<Summary>('/api/v1/game/me');
      if (id === generation.current && r.data.user_id === owner) setData(r.data);
    } catch { if (id === generation.current) setError(true); }
    finally { if (id === generation.current) setLoading(false); }
  }, [owner]);
  useFocusEffect(useCallback(() => { void load(); return () => { generation.current++; }; }, [load]));
  const action = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); await load(); }
    catch { Alert.alert('Não foi possível concluir', 'Confira sua conexão ou o código e tente novamente.'); }
    finally { setBusy(false); }
  };
  const preference = (ranking: boolean, count_views: boolean) => action(() => apiClient.put('/api/v1/game/preferences', { ranking, count_views }));
  const share = () => { void inviteFriends(current?.room?.code).catch(() => Alert.alert('Não foi possível compartilhar')); };
  const achievements = current ? [
    { title: 'Primeiro preço', done: current.impact.prices > 0 },
    { title: 'Colaborador', done: current.impact.prices >= 10 },
    { title: 'Descobridor', done: current.impact.products >= 2 },
    { title: 'Explorador', done: current.impact.stores >= 3 },
    { title: 'Ajuda à comunidade', done: current.impact.confirmations_received >= 5 },
    { title: 'Mestre da comparação', done: current.impact.prices >= 50 },
  ] : [];
  return <ScrollView style={s.page} contentContainerStyle={{ paddingBottom: insets.bottom + 30 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { void load(); }} />}>
    <View style={[s.hero, { paddingTop: insets.top + 16 }]}>
      <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Voltar"><ArrowLeft color="#fff" size={24}/></Pressable>
      <Text style={s.kicker}>COMUNIDADE TÁQUANTO?</Text><Text style={s.heroTitle}>Cada preço conta.</Text>
      <Text style={s.heroSub}>Economize e ajude outras pessoas a comprar melhor.</Text>
      {current && <View style={s.level}><Trophy color="#FCD34D" size={26}/><View style={{ flex: 1 }}><Text style={s.white}>Nível {current.level} · {current.xp} XP</Text><Progress value={current.xp % 50} goal={50}/><Text style={s.heroSub}>{50-current.xp%50} XP para o próximo nível</Text></View></View>}
    </View>
    <View style={s.body}>
      {!owner && <Pressable style={s.primary} onPress={() => router.push('/auth/login')}><Text style={s.buttonText}>Entrar para participar</Text></Pressable>}
      {loading && !current && <ActivityIndicator color={PRIMARY_BLUE}/>}
      {error && <View style={s.card}><Text style={s.note}>Não foi possível atualizar. Os pontos são confirmados pelo servidor.</Text><Pressable onPress={() => { void load(); }}><Text style={s.link}>Tentar novamente</Text></Pressable></View>}
      {current && <>
        <View style={s.section}><Award color={PRIMARY_BLUE}/><Text style={s.heading}>Missões da semana</Text></View>
        <Text style={s.note}>Renovam na segunda-feira, horário de Brasília. {current.weekly_xp} XP nesta semana.</Text>
        {current.missions.map(m => <View key={m.key} style={s.card}><View style={s.row}><Text style={s.title}>{missionTitles[m.key]}</Text><Text style={s.green}>+{m.bonus} XP</Text></View><Text style={s.note}>{missionDescriptions[m.key]}</Text><Progress value={m.progress} goal={m.goal}/><Text style={s.note}>{Math.min(m.goal,m.progress)}/{m.goal}{m.progress>=m.goal?' · Concluída!':''}</Text></View>)}
        <View style={s.section}><Trophy color={PRIMARY_BLUE}/><Text style={s.heading}>Ranking do piloto</Text></View>
        <View style={s.card}><View style={s.row}><View style={{ flex: 1 }}><Text style={s.title}>Participação opcional</Text><Text style={s.note}>Mostra apenas um apelido aleatório e o XP semanal. Sem nome, foto ou localização.</Text></View><Switch accessibilityLabel="Participar do ranking" value={current.ranking} disabled={busy||loading} onValueChange={v => { void preference(v,current.count_views); }}/></View>
          {current.ranking && <><Text style={s.note}>Teu apelido: {current.alias}</Text>{current.leaders.length ? current.leaders.map((r,i) => <View key={r.alias} style={[s.rank, r.me && { backgroundColor:'#EFF6FF' }]}><Text style={s.title}>{i+1}º</Text><Text style={{ flex:1,color:'#1E293B' }}>{r.me?'Você':r.alias}</Text><Text style={s.green}>{r.xp} XP</Text></View>) : <Text style={s.note}>Ainda não há pontuação nesta semana.</Text>}</>}
        </View>
        <View style={s.section}><Award color={PRIMARY_BLUE}/><Text style={s.heading}>Conquistas</Text></View>
        <View style={s.tiles}>{achievements.map(a=><View key={a.title} style={[s.tile,a.done&&{backgroundColor:'#ECFDF5',borderColor:'#86EFAC'}]}><Award color={a.done?'#15803D':'#94A3B8'} size={26}/><Text style={s.tileText}>{a.title}</Text><Text style={s.note}>{a.done?'Conquistada':'A conquistar'}</Text></View>)}</View>
        <Text style={s.heading}>Teu impacto desde esta atualização</Text>
        <View style={s.tiles}>{[{n:current.impact.prices,t:'Preços compartilhados'},{n:current.impact.products,t:'Produtos descobertos'},{n:current.impact.stores,t:'Mercados cadastrados com endereço'},{n:current.impact.confirmations_received,t:'Confirmações recebidas'},{n:current.impact.views_30d,t:'Consultas voluntárias (30 dias)'}].map(a=><View key={a.t} style={s.tile}><Text style={s.metric}>{a.n}</Text><Text style={s.tileText}>{a.t}</Text></View>)}</View>
        <View style={s.card}><View style={s.row}><View style={{ flex:1 }}><Text style={s.title}>Contabilizar minhas consultas</Text><Text style={s.note}>Ajuda a medir o impacto de outros colaboradores. Contagens únicas por produto, dia e autor; sem mostrar quem consultou.</Text></View><Switch accessibilityLabel="Contabilizar consultas" value={current.count_views} disabled={busy||loading} onValueChange={v=>{void preference(current.ranking,v);}}/></View></View>
        <View style={s.section}><Bell color={PRIMARY_BLUE}/><Text style={s.heading}>Produtos acompanhados</Text></View>
        <Pressable style={s.card} onPress={()=>router.push('/notification-settings')} accessibilityRole="button"><View style={s.row}><Text style={s.title}>Configurar notificações</Text><ChevronRight color={PRIMARY_BLUE}/></View><Text style={s.note}>Avisos de queda de preço e missões concluídas</Text></Pressable>
        <Text style={s.note}>Acompanhe um produto na tela de detalhes. Comparamos o menor preço recente com o valor de início, sem prometer economia.</Text>
        {current.watches.length===0 && <Text style={s.note}>Nenhum produto acompanhado.</Text>}
        {current.watches.map(w=><View key={w.barcode} style={s.card}><Pressable style={s.row} onPress={()=>router.push({pathname:'/product/[barcode]',params:{barcode:w.barcode}})}><Text style={[s.title,{flex:1}]}>{w.name}</Text><ChevronRight color="#64748B"/></Pressable><Text style={s.note}>Ao começar: {brl(w.baseline)}</Text><Text style={w.current!==null&&w.current<w.baseline?s.green:s.note}>{w.current===null?'Sem preço recente':(w.current<w.baseline?'Preço caiu! ':'Menor preço: ')+brl(w.current)+' · '+w.store}</Text><Pressable disabled={busy} onPress={()=>{void action(()=>apiClient.delete('/api/v1/game/watch/'+encodeURIComponent(w.barcode)));}}><Text style={s.link}>Parar de acompanhar</Text></Pressable></View>)}
        <View style={s.section}><Users color={PRIMARY_BLUE}/><Text style={s.heading}>Desafio entre amigos</Text></View>
        <View style={s.card}>{current.room?<><Text style={s.title}>{current.room.members} participantes · meta coletiva</Text><Progress value={current.room.progress} goal={current.room.goal}/><Text style={s.note}>{Math.min(current.room.progress,current.room.goal)}/{current.room.goal} contribuições na semana</Text><Pressable style={s.primary} onPress={share}><Text style={s.buttonText}>Compartilhar convite do grupo</Text></Pressable><Pressable disabled={busy} onPress={()=>{void action(()=>apiClient.delete('/api/v1/game/room'));}}><Text style={s.link}>Sair do desafio</Text></Pressable></>:<><Text style={s.note}>Crie um grupo de amigos e colaborem para alcançar 20 contribuições na semana. Só quem tem o código pode entrar.</Text><Pressable style={s.primary} disabled={busy} onPress={()=>{void action(()=>apiClient.post('/api/v1/game/room',{}));}}><Text style={s.buttonText}>Criar desafio</Text></Pressable><TextInput style={s.input} placeholder="Código recebido" placeholderTextColor="#64748B" autoCapitalize="none" value={code} onChangeText={setCode} maxLength={24}/><Pressable disabled={busy||!code.trim()} onPress={()=>{void action(()=>apiClient.post('/api/v1/game/room',{code:code.trim()}));}}><Text style={s.link}>Entrar com código</Text></Pressable></>}</View>
        <Pressable style={s.primary} onPress={share}><Share2 color="#fff" size={18}/><Text style={s.buttonText}>Convidar pessoas para o TáQuanto?</Text></Pressable>
        <View style={s.card}><View style={s.section}><Gift color="#64748B"/><Text style={s.title}>Recompensas de parceiros</Text></View><Text style={s.note}>Ainda não temos parceiros ou prêmios disponíveis. XP não vale dinheiro.</Text></View>
        <Text style={s.note}>XP por contribuições aceitas: preço +10, confirmação +5, produto inédito +25, mercado com endereço +30. Até 150 XP de ações por dia, além de missões. Preços são informados pela comunidade e não são verificados automaticamente.</Text>
      </>}
    </View>
  </ScrollView>;
}
const s=StyleSheet.create({
  page:{flex:1,backgroundColor:'#F8FAFC'},hero:{paddingHorizontal:20,paddingBottom:24,backgroundColor:PRIMARY_BLUE,gap:10},kicker:{color:'#BFDBFE',fontSize:12,fontWeight:'700'},heroTitle:{color:'#fff',fontSize:32,fontWeight:'800'},heroSub:{color:'#DBEAFE',fontSize:14},white:{color:'#fff',fontWeight:'700',fontSize:18},level:{backgroundColor:'#1E40AF',borderRadius:16,padding:14,flexDirection:'row',alignItems:'center',gap:12},body:{padding:16,gap:12},section:{flexDirection:'row',alignItems:'center',gap:8},heading:{fontSize:20,fontWeight:'700',color:'#0F172A'},card:{backgroundColor:'#fff',borderRadius:14,padding:15,gap:9,borderWidth:1,borderColor:'#E2E8F0'},row:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:8},title:{fontSize:15,fontWeight:'700',color:'#1E293B'},note:{color:'#475569',fontSize:13,lineHeight:19},green:{color:'#15803D',fontWeight:'700'},track:{height:8,backgroundColor:'#E2E8F0',borderRadius:8,overflow:'hidden'},fill:{height:8,backgroundColor:'#22C55E',borderRadius:8},rank:{flexDirection:'row',alignItems:'center',gap:12,padding:8,borderRadius:8},tiles:{flexDirection:'row',flexWrap:'wrap',gap:8},tile:{width:'48%',backgroundColor:'#FFFFFF',borderColor:'#E2E8F0',borderWidth:1,borderRadius:12,padding:12,alignItems:'center',gap:6},tileText:{color:'#334155',textAlign:'center',fontWeight:'600'},metric:{color:PRIMARY_BLUE,fontSize:26,fontWeight:'800'},primary:{padding:13,borderRadius:12,backgroundColor:PRIMARY_BLUE,alignItems:'center',justifyContent:'center',flexDirection:'row',gap:8},buttonText:{color:'#fff',fontWeight:'700'},link:{color:PRIMARY_BLUE,fontWeight:'700',paddingVertical:5},input:{borderColor:'#CBD5E1',borderWidth:1,borderRadius:10,padding:10,color:'#0F172A'}
});

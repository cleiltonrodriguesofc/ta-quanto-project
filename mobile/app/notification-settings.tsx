import { Alert } from '@/utils/appAlert';
import { PRIMARY_BLUE } from '@/constants/colors';
import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Bell, TrendingDown, Trophy } from 'lucide-react-native';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { useAuth } from '@/context/AuthContext';
import { enablePush, disablePush, pushSupported } from '@/utils/pushNotifications';
import type { AxiosRequestConfig } from 'axios';

export default function NotificationSettings() {
  const { session } = useAuth();
  const owner = session?.userId;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [price, setPrice] = useState(false);
  const [mission, setMission] = useState(false);
  const [available, setAvailable] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const id = ++generation.current;
    setLoading(true); setError(false);
    if (!owner) { setLoading(false); setRegistered(false); return; }
    try {
      const cfg: AxiosRequestConfig & { _authOwner: string } = { _authOwner: owner };
      const { data } = await apiClient.get('/api/v1/notifications/me', cfg);
      if (id !== generation.current || data.user_id !== owner) return;
      setPrice(data.price_alerts); setMission(data.mission_alerts);
      setRegistered(data.price_alerts || data.mission_alerts); setAvailable(data.available);
    } catch { if (id === generation.current) setError(true); }
    finally { if (id === generation.current) setLoading(false); }
  }, [owner]);
  useFocusEffect(useCallback(() => { void load(); return () => { generation.current++; }; }, [load]));
  const act = async (kind: 'save' | 'disable' | 'test') => {
    if (!owner || busy) return;
    setBusy(true);
    try {
      if (kind === 'save') await enablePush(owner, price, mission);
      else if (kind === 'disable') await disablePush(owner);
      else {
        const cfg: AxiosRequestConfig & { _authOwner: string } = { _authOwner: owner };
        await apiClient.post('/api/v1/notifications/test', {}, cfg);
        Alert.alert('Envio aceito', 'A Expo aceitou o teste. Confira se o aviso chegou ao aparelho.');
      }
      await load();
    } catch (e) {
      Alert.alert('Não foi possível concluir', e instanceof Error ? e.message : 'Confira a conexão e tente novamente.');
    } finally { setBusy(false); }
  };
  const supported = pushSupported();
  return <ScrollView style={s.page} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
    <View style={[s.header,{paddingTop:insets.top+16}]}><Pressable onPress={()=>router.back()} accessibilityRole="button" accessibilityLabel="Voltar"><ArrowLeft color="#fff"/></Pressable><Bell color="#fff" size={30}/><Text style={s.headerTitle}>Notificações</Text><Text style={s.subtitle}>Receba apenas avisos que te ajudam nas compras.</Text></View>
    <View style={s.body}>
      {!owner && <Text style={s.note}>Entre na tua conta para configurar notificações.</Text>}
      {loading && <ActivityIndicator color={PRIMARY_BLUE}/>}
      {error && <Pressable onPress={()=>{void load();}}><Text style={s.link}>Não foi possível carregar. Tentar novamente.</Text></Pressable>}
      {!supported && <Text style={s.note}>Notificações remotas exigem um APK ou build nativa. Não funcionam no Expo Go para Android.</Text>}
      {!available && !loading && !error && <Text style={s.note}>O servidor ainda não está habilitado para enviar notificações.</Text>}
      <View style={s.card}><TrendingDown color="#15803D"/><View style={s.copy}><Text style={s.title}>Queda de preço</Text><Text style={s.note}>Quando um produto que acompanhas ficar mais barato.</Text></View><Switch accessibilityLabel="Queda de preço" value={price} disabled={!owner||loading||busy||!available||!supported} onValueChange={setPrice}/></View>
      <View style={s.card}><Trophy color="#D97706"/><View style={s.copy}><Text style={s.title}>Missão concluída</Text><Text style={s.note}>Quando conquistares um bônus de missão semanal.</Text></View><Switch accessibilityLabel="Missão concluída" value={mission} disabled={!owner||loading||busy||!available||!supported} onValueChange={setMission}/></View>
      <Pressable style={[s.primary,(!owner||loading||busy||!available||!supported||(!price&&!mission))&&s.disabled]} disabled={!owner||loading||busy||!available||!supported||(!price&&!mission)} onPress={()=>{void act('save');}}><Text style={s.button}>{busy?'Aguarde…':registered?'Salvar preferências':'Ativar notificações'}</Text></Pressable>
      {registered && <><Pressable disabled={busy||loading||!available||!supported} style={s.secondary} onPress={()=>{void act('test');}}><Text style={s.link}>Enviar notificação de teste</Text></Pressable><Pressable disabled={busy||loading} style={s.secondary} onPress={()=>{void act('disable');}}><Text style={s.danger}>Desativar neste aparelho</Text></Pressable></>}
      <Text style={s.note}>No máximo um aviso automático de cada categoria por dia, entre 8h e 21h no horário de Brasília. Sem promoções ou mensagens insistentes. Podes desativar quando quiseres.</Text>
    </View>
  </ScrollView>;
}
const s=StyleSheet.create({page:{flex:1,backgroundColor:'#F8FAFC'},header:{backgroundColor:PRIMARY_BLUE,padding:20,gap:12},headerTitle:{fontWeight:'800',fontSize:28,color:'#fff'},subtitle:{color:'#DBEAFE',fontSize:15},body:{padding:16,gap:14},card:{padding:16,borderRadius:16,backgroundColor:'#fff',borderWidth:1,borderColor:'#E2E8F0',flexDirection:'row',gap:12,alignItems:'center'},copy:{flex:1,gap:4},title:{fontSize:16,fontWeight:'700',color:'#0F172A'},note:{color:'#475569',lineHeight:20,fontSize:14},primary:{backgroundColor:PRIMARY_BLUE,borderRadius:12,padding:15,alignItems:'center'},disabled:{opacity:0.45},button:{fontWeight:'700',color:'#fff'},secondary:{backgroundColor:'#fff',borderRadius:12,padding:15,alignItems:'center',borderWidth:1,borderColor:'#E2E8F0'},link:{fontWeight:'700',color:PRIMARY_BLUE},danger:{fontWeight:'700',color:'#B91C1C'}});

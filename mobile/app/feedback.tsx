import React, { useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ArrowLeft, CheckCircle, Heart, Lightbulb } from 'lucide-react-native';
import { randomUUID } from 'expo-crypto';
import { isAxiosError } from 'axios';
import { PRIMARY_BLUE } from '@/constants/colors';
import { useAuth } from '@/context/AuthContext';
import { apiClient } from '@/src/infrastructure/api/apiClient';

type Category = 'suggestion' | 'compliment';
const options = [
  { value: 'suggestion' as const, title: 'Sugestão', description: 'Conta o que podemos melhorar.', Icon: Lightbulb },
  { value: 'compliment' as const, title: 'Elogio', description: 'Conta o que gostaste no app.', Icon: Heart },
];

function FeedbackForm({ owner }: { owner: string }) {
  const [category, setCategory] = useState<Category>('suggestion');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const request = useRef<{ category: Category; message: string; id: string } | null>(null);
  const send = async () => {
    const clean = message.trim();
    if (sending.current || !clean || message.length > 1000) return;
    sending.current = true;
    setBusy(true); setError('');
    try {
      if (!request.current || request.current.category !== category || request.current.message !== clean) {
        request.current = { category, message: clean, id: randomUUID() };
      }
      await apiClient.post('/api/v1/users/me/feedback', {
        category, message: clean, request_id: request.current.id, expected_user_id: owner,
      });
      setSent(true); setMessage(''); request.current = null;
    } catch (e) {
      const status = isAxiosError(e) ? e.response?.status : undefined;
      setError(status === 429 ? 'Limite de cinco mensagens em 24 horas. Tente mais tarde.' :
        status === 401 || status === 409 ? 'A sessão mudou ou expirou. Entre novamente e tente outra vez.' :
        'Não foi possível enviar. Tente novamente; tua mensagem será preservada nesta tela.');
    } finally {
      sending.current = false; setBusy(false);
    }
  };

  if (sent) return <View style={styles.success}>
    <CheckCircle size={48} color="#059669" />
    <Text style={styles.title}>Obrigado pela contribuição!</Text>
    <Text style={styles.description}>Tua mensagem foi enviada à equipe do TáQuanto?.</Text>
    <TouchableOpacity accessibilityRole="button" style={styles.primary} onPress={() => { setSent(false); setError(''); }}><Text style={styles.white}>Enviar outra mensagem</Text></TouchableOpacity>
  </View>;

  return <>
    <Text style={styles.title}>Queremos te ouvir</Text>
    <Text style={styles.description}>Tua opinião ajuda a construir um aplicativo melhor para todos.</Text>
    {options.map(({ value, title, description, Icon }) => <TouchableOpacity
      key={value} accessibilityRole="radio" accessibilityState={{ selected: category === value, disabled: busy }}
      disabled={busy} onPress={() => { setCategory(value); setError(''); }}
      style={[styles.option, category === value && styles.selected]}>
      <Icon size={26} color={PRIMARY_BLUE} />
      <View style={styles.optionText}><Text style={styles.label}>{title}</Text><Text style={styles.description}>{description}</Text></View>
      {category === value && <CheckCircle size={20} color={PRIMARY_BLUE} />}
    </TouchableOpacity>)}
    <Text style={styles.label}>Tua mensagem</Text>
    <TextInput accessibilityLabel="Tua mensagem" multiline maxLength={1000} editable={!busy}
      placeholder="Escreva aqui..." placeholderTextColor="#64748B" value={message}
      onChangeText={value => { setMessage(value); setError(''); }} style={styles.input} />
    <Text style={styles.counter}>{message.length}/1000</Text>
    <Text style={styles.description}>A mensagem é privada e vinculada à tua conta. Não inclua senhas nem dados pessoais de terceiros.</Text>
    {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
    <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: busy || !message.trim() }}
      disabled={busy || !message.trim()} onPress={() => void send()}
      style={[styles.primary, (busy || !message.trim()) && styles.disabled]}>
      {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.white}>Enviar mensagem</Text>}
    </TouchableOpacity>
  </>;
}

export default function FeedbackScreen() {
  const router = useRouter();
  const { session, isLoading } = useAuth();
  return <SafeAreaView style={styles.screen}>
    <View style={styles.header}>
      <TouchableOpacity accessibilityLabel="Voltar" accessibilityRole="button" onPress={() => router.back()}><ArrowLeft color="#fff" /></TouchableOpacity>
      <Text style={styles.headerText}>Sugestões e elogios</Text>
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      {isLoading ? <ActivityIndicator color={PRIMARY_BLUE} /> : session?.userId ?
        <FeedbackForm key={session.userId} owner={session.userId} /> :
        <Text style={styles.description}>Entre na tua conta para enviar uma mensagem.</Text>}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  header: { backgroundColor: PRIMARY_BLUE, padding: 18, flexDirection: 'row', alignItems: 'center', gap: 14 },
  headerText: { color: '#fff', fontWeight: '700', fontSize: 20 },
  content: { padding: 22, gap: 14, paddingBottom: 44 },
  title: { color: '#172033', fontSize: 27, fontWeight: '800' },
  description: { color: '#475569', fontSize: 15, lineHeight: 22 },
  option: { backgroundColor: '#fff', borderColor: '#CBD5E1', borderWidth: 1, borderRadius: 14, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  selected: { borderColor: PRIMARY_BLUE, backgroundColor: '#EFF6FF' },
  optionText: { flex: 1 },
  label: { color: '#172033', fontSize: 16, fontWeight: '700' },
  input: { minHeight: 150, backgroundColor: '#fff', borderColor: '#CBD5E1', borderWidth: 1, borderRadius: 12, padding: 14, color: '#172033', textAlignVertical: 'top', fontSize: 16 },
  counter: { color: '#475569', textAlign: 'right', fontSize: 12 },
  primary: { backgroundColor: PRIMARY_BLUE, padding: 17, borderRadius: 12, alignItems: 'center' },
  white: { color: '#fff', fontSize: 16, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  error: { color: '#B91C1C', fontSize: 15 },
  success: { alignItems: 'center', paddingVertical: 28, gap: 18 },
});

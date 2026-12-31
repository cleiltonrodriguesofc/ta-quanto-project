import { Alert } from '@/utils/appAlert';
import { PRIMARY_BLUE } from '@/constants/colors';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import axios from 'axios';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { useAuth } from '@/context/AuthContext';
import { hydrateLocalCache } from '@/utils/syncService';

export default function RecoveryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string; email?: string }>();
  const verifying = params.mode === 'verify';
  const { verifyEmail } = useAuth();
  const [email, setEmail] = useState(typeof params.email === 'string' ? params.email : '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [sent, setSent] = useState(verifying);
  const [busy, setBusy] = useState(false);
  const normalized = email.trim().toLowerCase();

  function feedback(error: unknown) {
    const detail = axios.isAxiosError(error) ? error.response?.data?.detail : undefined;
    Alert.alert('Não foi possível continuar', typeof detail === 'string' ? detail : error instanceof Error && !axios.isAxiosError(error) ? error.message : 'Confira os dados e a conexão e tente novamente.');
  }

  async function send() {
    if (busy || !normalized) return;
    setBusy(true);
    try {
      const { data } = await apiClient.post(verifying ? '/api/v1/auth/resend-verification' : '/api/v1/auth/forgot-password', { email: normalized });
      setSent(true);
      Alert.alert('Solicitação recebida', data.message);
    } catch (error) { feedback(error); }
    finally { setBusy(false); }
  }

  async function submit() {
    if (busy || !normalized || !/^\d{8}$/.test(code) || !password) {
      Alert.alert('Atenção', 'Informe o e-mail, o código de 8 dígitos e a senha.');
      return;
    }
    if (!verifying && (password.length < 8 || confirm !== password || Array.from(password).reduce((bytes, char) => { const cp = char.codePointAt(0)!; return bytes + (cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4); }, 0) > 72)) {
      Alert.alert('Atenção', 'Use uma senha de ao menos 8 caracteres (até 72 bytes) e confirme-a.');
      return;
    }
    setBusy(true);
    try {
      if (verifying) {
        await verifyEmail(normalized, password, code);
        void hydrateLocalCache().catch(() => undefined);
        router.replace('/(tabs)');
      } else {
        await apiClient.post('/api/v1/auth/reset-password', { email: normalized, code, password });
        Alert.alert('Senha atualizada', 'Entre com sua nova senha.');
        router.replace('/auth/login');
      }
    } catch (error) { feedback(error); }
    finally { setBusy(false); }
  }

  return <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <TouchableOpacity accessibilityRole="button" onPress={() => router.replace('/auth/login')}><Text style={styles.link}>Voltar ao login</Text></TouchableOpacity>
      <Text style={styles.title}>{verifying ? 'Confirme seu e-mail' : 'Recuperar senha'}</Text>
      <Text style={styles.subtitle}>{verifying ? 'Informe o código recebido e a senha que escolheste no cadastro.' : 'Enviaremos um código para o e-mail cadastrado.'}</Text>
      <TextInput accessibilityLabel="E-mail" style={styles.input} placeholderTextColor="#666666" cursorColor="#000000" placeholder="E-mail" value={email} onChangeText={value => { setEmail(value); setSent(verifying); setCode(''); }} autoCapitalize="none" keyboardType="email-address" editable={!busy} />
      <TouchableOpacity accessibilityRole="button" disabled={busy || !normalized} style={styles.secondary} onPress={send}><Text style={styles.link}>{busy ? 'Aguarde…' : sent ? 'Reenviar código' : 'Enviar código'}</Text></TouchableOpacity>
      {sent && <>
        <TextInput accessibilityLabel="Código de 8 dígitos" style={styles.input} placeholderTextColor="#666666" cursorColor="#000000" placeholder="Código de 8 dígitos" keyboardType="number-pad" maxLength={8} value={code} onChangeText={setCode} editable={!busy} />
        <TextInput accessibilityLabel={verifying ? 'Senha do cadastro' : 'Nova senha'} style={styles.input} placeholderTextColor="#666666" cursorColor="#000000" placeholder={verifying ? 'Senha do cadastro' : 'Nova senha'} secureTextEntry={!show} value={password} onChangeText={setPassword} editable={!busy} />
        {!verifying && <TextInput accessibilityLabel="Confirme a nova senha" style={styles.input} placeholderTextColor="#666666" cursorColor="#000000" placeholder="Confirme a nova senha" secureTextEntry={!show} value={confirm} onChangeText={setConfirm} editable={!busy} />}
        <TouchableOpacity accessibilityRole="button" onPress={() => setShow(value => !value)}><Text style={styles.link}>{show ? 'Ocultar senha' : 'Mostrar senha'}</Text></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={submit} style={[styles.primary, busy && { opacity: 0.5 }]}><Text style={styles.primaryText}>{busy ? 'Aguarde…' : verifying ? 'Confirmar e entrar' : 'Salvar nova senha'}</Text></TouchableOpacity>
      </>}
    </ScrollView>
  </KeyboardAvoidingView>;
}
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 24, paddingTop: 60, gap: 16 },
  title: { fontSize: 30, fontWeight: 'bold', color: '#333' },
  subtitle: { color: '#666', fontSize: 16 },
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, minHeight: 56, paddingHorizontal: 16, color: '#000000', backgroundColor: '#fff' },
  link: { color: PRIMARY_BLUE, fontWeight: '600', fontSize: 16 },
  secondary: { paddingVertical: 10 },
  primary: { borderRadius: 12, backgroundColor: PRIMARY_BLUE, padding: 16, alignItems: 'center' },
  primaryText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
});

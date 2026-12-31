import { Alert } from '@/utils/appAlert';
import { PRIMARY_BLUE } from '@/constants/colors';
import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/AuthContext';
import { hydrateLocalCache } from '@/utils/syncService';

export default function GoogleScreen() {
  const [accepted, setAccepted] = useState(false);
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const { signInWithGoogle } = useAuth();
  async function enter() {
    if (!accepted || loading) return;
    setLoading(true);
    try {
      await signInWithGoogle();
      void hydrateLocalCache().catch(() => undefined);
      router.replace('/(tabs)');
    } catch (error) {
      Alert.alert('Login com Google', error instanceof Error ? error.message : 'Não foi possível entrar.');
    } finally { setLoading(false); }
  }
  return <ScrollView contentContainerStyle={styles.content}>
    <TouchableOpacity accessibilityRole="button" onPress={() => router.replace('/auth/login')}><Text style={styles.link}>Voltar ao login</Text></TouchableOpacity>
    <Text style={styles.title}>Continuar com Google</Text>
    <Text style={styles.body}>Entre com sua conta Google. Se já cadastraste este e-mail com uma senha, use o login por e-mail.</Text>
    <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: accepted }} style={styles.check} onPress={() => setAccepted(value => !value)}>
      <Ionicons name={accepted ? 'checkbox' : 'square-outline'} size={24} color={PRIMARY_BLUE} />
      <Text style={styles.body}>Aceito os termos de uso e li o aviso de privacidade.</Text>
    </TouchableOpacity>
    <TouchableOpacity accessibilityRole="link" onPress={() => router.push('/auth/policy')}><Text style={styles.link}>Ler termos e aviso de privacidade</Text></TouchableOpacity>
    <TouchableOpacity accessibilityRole="button" disabled={!accepted || loading} onPress={enter} style={[styles.button, (!accepted || loading) && { opacity: 0.5 }]}>
      <Text style={styles.buttonText}>{loading ? 'Aguarde…' : 'Continuar com Google'}</Text>
    </TouchableOpacity>
  </ScrollView>;
}
const styles = StyleSheet.create({
  content: { padding: 24, paddingTop: 60, gap: 20, backgroundColor: '#fff', flexGrow: 1 },
  title: { fontSize: 28, fontWeight: 'bold', color: '#222' },
  body: { fontSize: 16, lineHeight: 24, color: '#444', flexShrink: 1 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  link: { color: PRIMARY_BLUE, fontWeight: '600', fontSize: 16 },
  button: { backgroundColor: PRIMARY_BLUE, padding: 16, borderRadius: 12, alignItems: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
});

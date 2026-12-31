import { Alert } from '@/utils/appAlert';
import { PRIMARY_BLUE } from '@/constants/colors';
import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, Image, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '@/context/AuthContext';
import { VerificationRequiredError } from '@/src/infrastructure/api/ApiAuthService';
import { hydrateLocalCache } from '@/utils/syncService';
import { Ionicons } from '@expo/vector-icons';

export default function RegisterScreen() {
    const router = useRouter();
    const { signUpWithEmail } = useAuth();
    const [name, setName] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [accepted, setAccepted] = useState(false);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [loading, setLoading] = useState(false);

    const handleEmailSignUp = async () => {
        if (!name.trim() || !email.trim() || !password || !confirmPassword) {
            Alert.alert('Atenção', 'Preencha todos os campos.');
            return;
        }

        if (password !== confirmPassword) {
            Alert.alert('Atenção', 'As senhas não coincidem.');
            return;
        }

        if (password.length < 8 || Array.from(password).reduce((bytes, char) => { const cp = char.codePointAt(0)!; return bytes + (cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4); }, 0) > 72) {
            Alert.alert('Atenção', 'A senha precisa ter pelo menos 8 caracteres e no máximo 72 bytes.');
            return;
        }

        if (!accepted) {
            Alert.alert('Atenção', 'Aceite os termos de uso e leia o aviso de privacidade.');
            return;
        }
        if (loading) return;
        try {
            setLoading(true);
            await signUpWithEmail(email.trim().toLowerCase(), password, name.trim(), true);
            void hydrateLocalCache().catch(() => undefined);
            router.replace('/(tabs)');
        } catch (error) {
            if (error instanceof VerificationRequiredError) {
                router.replace({ pathname: '/auth/recovery', params: { mode: 'verify', email: email.trim().toLowerCase() } });
            } else {
                Alert.alert('Não foi possível criar a conta', error instanceof Error ? error.message : 'Confira os dados e tente novamente.');
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.container}
        >
            <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.brandBar}>
                    <TouchableOpacity accessibilityLabel="Voltar" hitSlop={12} onPress={() => router.back()}>
                        <Ionicons name="arrow-back" size={24} color="#333" />
                    </TouchableOpacity>
                    <Image source={require('../../assets/images/icon.png')} style={styles.authLogo} resizeMode="contain" accessible={false} />
                </View>

                <View style={styles.header}>
                    <Text style={styles.title}>Criar sua conta</Text>
                    <Text style={styles.subtitle}>Cadastre-se para compartilhar preços</Text>
                </View>

                <View style={styles.form}>
                    <View style={styles.inputContainer}>
                        <Ionicons name="person-outline" size={20} color="#666" style={styles.inputIcon} />
                        <TextInput style={styles.input} placeholderTextColor="#666666" cursorColor="#000000" placeholder="Nome" accessibilityLabel="Nome" value={name} onChangeText={setName} maxLength={255} autoCapitalize="words" />
                    </View>
                    <View style={styles.inputContainer}>
                        <Ionicons name="mail-outline" size={20} color="#666" style={styles.inputIcon} />
                        <TextInput
                            style={styles.input} placeholderTextColor="#666666" cursorColor="#000000"
                            placeholder="E-mail"
                            value={email}
                            onChangeText={setEmail}
                            autoCapitalize="none"
                            keyboardType="email-address"
                        />
                    </View>

                    <View style={styles.inputContainer}>
                        <Ionicons name="lock-closed-outline" size={20} color="#666" style={styles.inputIcon} />
                        <TextInput
                            style={styles.input} placeholderTextColor="#666666" cursorColor="#000000"
                            placeholder="Senha (mínimo 8 caracteres)" accessibilityLabel="Senha"
                            value={password}
                            onChangeText={setPassword}
                            secureTextEntry={!showPassword}
                        />
                    </View>

                    <View style={styles.inputContainer}>
                        <Ionicons name="lock-closed-outline" size={20} color="#666" style={styles.inputIcon} />
                        <TextInput
                            style={styles.input} placeholderTextColor="#666666" cursorColor="#000000"
                            placeholder="Confirme a senha" accessibilityLabel="Confirme a senha"
                            value={confirmPassword}
                            onChangeText={setConfirmPassword}
                            secureTextEntry={!showPassword}
                        />
                    </View>

                    <TouchableOpacity accessibilityRole="button" onPress={() => setShowPassword(current => !current)}>
                        <Text style={styles.registerLinkText}>{showPassword ? 'Ocultar senhas' : 'Mostrar senhas'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: accepted }} onPress={() => setAccepted(value => !value)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                        <Ionicons name={accepted ? 'checkbox' : 'square-outline'} size={24} color={PRIMARY_BLUE} />
                        <Text style={{ flex: 1, color: '#000000' }}>Aceito os termos de uso e li o aviso de privacidade.</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => router.push('/auth/policy')} accessibilityRole="link">
                        <Text style={styles.registerLinkText}>Ler termos e aviso de privacidade</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.loginButton, loading && styles.disabledButton]}
                        onPress={handleEmailSignUp}
                        disabled={loading}
                    >
                        {loading ? (
                            <Text style={styles.loginButtonText}>Criando conta…</Text>
                        ) : (
                            <Text style={styles.loginButtonText}>Criar conta</Text>
                        )}
                    </TouchableOpacity>

                    {Platform.OS !== 'web' && process.env.EXPO_PUBLIC_GOOGLE_SIGN_IN_ENABLED === 'true' && (
                        <TouchableOpacity style={{ alignItems: 'center', padding: 16, borderWidth: 1, borderRadius: 12, borderColor: '#ddd' }} accessibilityRole="button" onPress={() => router.push('/auth/google')}>
                            <Text style={styles.registerLinkText}>Continuar com Google</Text>
                        </TouchableOpacity>
                    )}
                    <View style={styles.registerLink}>
                        <Text style={styles.registerText}>Já tem conta? </Text>
                        <TouchableOpacity onPress={() => router.replace('/auth/login')}>
                            <Text style={styles.registerLinkText}>Entrar</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#fff',
        paddingHorizontal: 20,
    },
    brandBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 60,
        marginBottom: 8,
    },
    authLogo: { width: 36, height: 36, borderRadius: 10 },
    header: {
        marginBottom: 40,
    },
    title: {
        fontSize: 32,
        fontWeight: 'bold',
        color: '#333',
        marginBottom: 10,
    },
    subtitle: {
        fontSize: 16,
        color: '#666',
    },
    form: {
        gap: 20,
    },
    inputContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#ddd',
        borderRadius: 12,
        paddingHorizontal: 15,
        height: 56,
        backgroundColor: '#f9f9f9',
    },
    inputIcon: {
        marginRight: 10,
    },
    input: {
        flex: 1,
        height: '100%',
        fontSize: 16,
        color: '#000000',
    },
    loginButton: {
        backgroundColor: PRIMARY_BLUE,
        borderRadius: 12,
        height: 56,
        justifyContent: 'center',
        alignItems: 'center',
        marginTop: 10,
    },
    loginButtonText: {
        color: '#fff',
        fontSize: 18,
        fontWeight: 'bold',
    },
    disabledButton: {
        opacity: 0.7,
    },
    registerLink: {
        flexDirection: 'row',
        justifyContent: 'center',
        marginTop: 20,
        marginBottom: 40,
    },
    registerText: {
        color: '#666',
        fontSize: 14,
    },
    registerLinkText: {
        color: PRIMARY_BLUE,
        fontSize: 14,
        fontWeight: 'bold',
    },
});

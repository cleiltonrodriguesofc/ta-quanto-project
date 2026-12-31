import { Alert } from '@/utils/appAlert';
import { PRIMARY_BLUE } from '@/constants/colors';
import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, Image, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { VerificationRequiredError } from '@/src/infrastructure/api/ApiAuthService';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { hydrateLocalCache } from '@/utils/syncService';

export default function LoginScreen() {
    const router = useRouter();
    const { signInWithEmail } = useAuth();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);



    const handleEmailSignIn = async () => {
        if (!email || !password) {
            Alert.alert('Atenção', 'Informe o e-mail e a senha.');
            return;
        }

        try {
            setLoading(true);
            await signInWithEmail(email.trim().toLowerCase(), password);

            // Start hydration in background (not blocking redirect)
            // This ensures the user lands on the dashboard immediately.
            hydrateLocalCache().catch(err => console.warn('[Login] Sync error:', err));

            router.replace('/(tabs)');
        } catch (error) {
            if (error instanceof VerificationRequiredError) {
                router.replace({ pathname: '/auth/recovery', params: { mode: 'verify', email: email.trim().toLowerCase() } });
            } else {
                Alert.alert('Não foi possível entrar', error instanceof Error ? error.message : 'Confira os dados e tente novamente.');
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <View style={styles.container}>
            <View style={styles.brandBar}>
                <TouchableOpacity accessibilityLabel="Voltar" hitSlop={12} onPress={() => router.back()}>
                    <Ionicons name="arrow-back" size={24} color="#333" />
                </TouchableOpacity>
                <Image source={require('../../assets/images/icon.png')} style={styles.authLogo} resizeMode="contain" accessible={false} />
            </View>

            <View style={styles.header}>
                <Text style={styles.title}>Que bom te ver de novo!</Text>
                <Text style={styles.subtitle}>Entre para continuar</Text>
            </View>

            <View style={styles.form}>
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
                        placeholder="Senha"
                        value={password}
                        onChangeText={setPassword}
                        secureTextEntry={!showPassword}
                    />
                </View>

                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <TouchableOpacity onPress={() => setShowPassword(value => !value)} accessibilityRole="button">
                        <Text style={styles.registerLinkText}>{showPassword ? 'Ocultar senha' : 'Mostrar senha'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => router.push({ pathname: '/auth/recovery', params: { mode: 'reset', email: email.trim().toLowerCase() } })} accessibilityRole="link">
                        <Text style={styles.registerLinkText}>Esqueci minha senha</Text>
                    </TouchableOpacity>
                </View>
                <TouchableOpacity
                    style={[styles.loginButton, loading && styles.disabledButton]}
                    onPress={handleEmailSignIn}
                    disabled={loading}
                >
                    {loading ? (
                        <Text style={styles.loginButtonText}>Entrando…</Text>
                    ) : (
                        <Text style={styles.loginButtonText}>Entrar</Text>
                    )}
                </TouchableOpacity>

                {Platform.OS !== 'web' && process.env.EXPO_PUBLIC_GOOGLE_SIGN_IN_ENABLED === 'true' && (
                    <TouchableOpacity accessibilityRole="button" style={styles.googleButton} onPress={() => router.push('/auth/google')}>
                        <Text style={styles.googleButtonText}>Entrar com Google</Text>
                    </TouchableOpacity>
                )}
                <View style={styles.registerLink}>
                    <Text style={styles.registerText}>Ainda não tem conta? </Text>
                    <TouchableOpacity onPress={() => router.push('/auth/register')}>
                        <Text style={styles.registerLinkText}>Criar conta</Text>
                    </TouchableOpacity>
                </View>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#fff',
        padding: 20,
    },
    brandBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 40,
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
    divider: {
        flexDirection: 'row',
        alignItems: 'center',
        marginVertical: 20,
    },
    dividerLine: {
        flex: 1,
        height: 1,
        backgroundColor: '#ddd',
    },
    dividerText: {
        marginHorizontal: 10,
        color: '#666',
    },
    googleButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: '#ddd',
        borderRadius: 12,
        height: 56,
        backgroundColor: '#fff',
    },
    googleButtonText: {
        fontSize: 16,
        fontWeight: '600',
        color: '#333',
    },
    buttonIcon: {
        marginRight: 10,
    },
    disabledButton: {
        opacity: 0.7,
    },
    registerLink: {
        flexDirection: 'row',
        justifyContent: 'center',
        marginTop: 20,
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

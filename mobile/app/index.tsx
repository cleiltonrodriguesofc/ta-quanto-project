import { PRIMARY_BLUE } from '@/constants/colors';
import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Image } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';

export default function LandingScreen() {
    console.log('[DEBUG] Landing Screen Rendered');
    const { session, isLoading } = useAuth();
    const router = useRouter();

    if (isLoading) {
        return (
            <View style={styles.loadingContainer}>
                <ActivityIndicator size="large" color={PRIMARY_BLUE} />
            </View>
        );
    }

    if (session) {
        return <Redirect href="/(tabs)" />;
    }

    return (
        <View style={styles.container}>
            <View style={styles.heroSection}>
                <Image source={require('../assets/images/logo.png')} style={styles.brandLogo} resizeMode="contain" accessibilityLabel="TáQuanto?" />
                <Text style={styles.tagline}>
                    Compare preços e acompanhe as melhores ofertas para economizar.
                </Text>
            </View>

            <View style={styles.actionSection}>
                <TouchableOpacity
                    style={styles.emailButton}
                    onPress={() => router.push('/auth/login')}
                >
                    <Ionicons name="mail" size={24} color="#FFFFFF" style={styles.buttonIcon} />
                    <Text style={styles.emailButtonText}>Entrar com e-mail</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.createAccountButton}
                    onPress={() => router.push('/auth/register')}
                >
                    <Text style={styles.createAccountText}>Criar uma conta</Text>
                </TouchableOpacity>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: PRIMARY_BLUE,
    },
    loadingContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: '#FFFFFF',
    },
    heroSection: {
        flex: 3,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 30,
    },
    brandLogo: {
        width: 190,
        height: 190,
        borderRadius: 24,
        backgroundColor: '#FFFFFF',
        marginBottom: 22,
    },
    tagline: {
        fontSize: 18,
        color: '#E0E7FF',
        textAlign: 'center',
        lineHeight: 26,
    },
    actionSection: {
        flex: 2,
        backgroundColor: '#FFFFFF',
        borderTopLeftRadius: 30,
        borderTopRightRadius: 30,
        padding: 30,
        justifyContent: 'center',
        gap: 16,
    },
    googleButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#FFFFFF',
        borderWidth: 1,
        borderColor: '#E5E7EB',
        borderRadius: 16,
        paddingVertical: 16,
        marginBottom: 8,
        elevation: 2,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 4,
    },
    buttonIcon: {
        marginRight: 12,
    },
    googleButtonText: {
        fontSize: 16,
        fontWeight: 'bold',
        color: '#374151',
    },
    emailButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: PRIMARY_BLUE,
        borderRadius: 16,
        paddingVertical: 16,
        elevation: 2,
        shadowColor: PRIMARY_BLUE,
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
    },
    emailButtonText: {
        fontSize: 16,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    createAccountButton: {
        alignItems: 'center',
        paddingVertical: 16,
    },
    createAccountText: {
        fontSize: 16,
        fontWeight: '600',
        color: PRIMARY_BLUE,
    },
});

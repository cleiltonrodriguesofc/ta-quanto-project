import React, { useState, useEffect } from 'react';
import { Modal, View, Text, StyleSheet } from 'react-native';
import { useSupermarketSession } from '@/context/SupermarketContext';
import { SupermarketSelector } from './SupermarketSelector';
import { Supermarket } from '@/types/supermarket';
import { useTranslation } from 'react-i18next';

export const SupermarketSessionModal: React.FC = () => {
    const { t } = useTranslation();
    const { selectedSupermarket, selectedSupermarketId, setSelectedSupermarket, isLoading } = useSupermarketSession();
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        if (!isLoading && !selectedSupermarket) {
            setVisible(true);
        } else {
            setVisible(false);
        }
    }, [isLoading, selectedSupermarket]);

    const handleSelect = (name: string, market?: Supermarket) => {
        setSelectedSupermarket(name, market ? String(market.id) : undefined);
        setVisible(false);
    };

    if (isLoading) return null;

    return (
        <Modal
            visible={visible}
            transparent
            animationType="slide"
            onRequestClose={() => { }} // Prevent closing without selection
        >
            <View style={styles.overlay}>
                <View style={styles.card}>
                    <Text style={styles.title}>{t('where_shopping')}</Text>
                    <Text style={styles.description}>
                        {t('select_supermarket_session_desc')}
                    </Text>

                    <View style={styles.selectorContainer}>
                        <SupermarketSelector
                            selectedSupermarket={selectedSupermarket || ''} selectedSupermarketId={selectedSupermarketId}
                            onSelect={handleSelect}
                        />
                    </View>
                </View>
            </View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.5)',
        justifyContent: 'center',
        padding: 20,
    },
    card: {
        backgroundColor: '#FFFFFF',
        borderRadius: 20,
        padding: 24,
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.25,
        shadowRadius: 4,
        elevation: 5,
    },
    title: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#1F2937',
        marginBottom: 12,
        textAlign: 'center',
    },
    description: {
        fontSize: 16,
        color: '#6B7280',
        textAlign: 'center',
        marginBottom: 24,
        lineHeight: 24,
    },
    selectorContainer: {
        width: '100%',
    },
});

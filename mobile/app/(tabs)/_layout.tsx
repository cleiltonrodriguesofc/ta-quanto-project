import React, { useState } from 'react';
import { ActivityIndicator, View, Text, TouchableOpacity, Modal, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRegion } from '@/context/RegionContext';
import { CityPicker } from '@/components/CityPicker';
import { SupermarketSelector } from '@/components/SupermarketSelector';
import { useSupermarketSession } from '@/context/SupermarketContext';
import { PRIMARY_BLUE } from '@/constants/colors';
import { Tabs } from 'expo-router';
import { Home, Users, MapPin, User, Tag, Store, Package, ShoppingCart, ChevronDown } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';

export default function TabLayout() {
  const { t } = useTranslation();
  const { city, ready } = useRegion();
  const [editing, setEditing] = useState(false);
  const { selectedSupermarket, selectedSupermarketId, setSelectedSupermarket, isLoading } = useSupermarketSession();
  const insets = useSafeAreaInsets();
  if (!ready) return <View style={{flex:1,justifyContent:'center'}}><ActivityIndicator color={PRIMARY_BLUE}/></View>;
  if (!city) return <CityPicker/>;
  return (
    <View style={{flex:1,backgroundColor:PRIMARY_BLUE}}>
    <View style={[styles.locationBar, { paddingTop: insets.top + 6 }]}>
      <TouchableOpacity onPress={() => setEditing(true)} accessibilityRole="button"
        accessibilityLabel={`${t('change_city')}: ${city.name}, ${city.uf}`} style={styles.citySelector} activeOpacity={0.8}>
        <MapPin size={18} color="#FFFFFF" />
        <View style={styles.cityText}>
          <Text style={styles.selectorLabel} numberOfLines={1}>{t('city')}</Text>
          <Text style={styles.selectorValue} numberOfLines={1} ellipsizeMode="tail">{city.name}, {city.uf}</Text>
        </View>
        <ChevronDown size={15} color="#FFFFFF" />
      </TouchableOpacity>
      <SupermarketSelector key={city.key} variant="header" selectedSupermarket={selectedSupermarket || ''} selectedSupermarketId={selectedSupermarketId}
        disabled={isLoading} onSelect={(name, market) => setSelectedSupermarket(name, market ? String(market.id) : undefined)} />
    </View>
    <Modal visible={editing} animationType="slide" onRequestClose={() => setEditing(false)}><CityPicker onClose={() => setEditing(false)}/></Modal>
    <Tabs key={city.key}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: PRIMARY_BLUE },
        tabBarActiveTintColor: PRIMARY_BLUE,
        tabBarInactiveTintColor: '#9CA3AF',
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopWidth: 1,
          borderTopColor: '#E5E7EB',
          paddingBottom: 8,
          paddingTop: 8,
          height: 80,
        },
        tabBarLabelStyle: {
          fontSize: 12,
          fontWeight: '600',
          marginTop: 4,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: t('home'),
          tabBarIcon: ({ size, color }) => (
            <Home size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="shop"
        options={{
          title: t('shop_mode'),
          tabBarIcon: ({ size, color }) => (
            <ShoppingCart size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="social"
        options={{
          href: null,
          title: t('social'),
          tabBarIcon: ({ size, color }) => (
            <Users size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="community"
        options={{
          href: null,
          title: t('community'),
          tabBarIcon: ({ size, color }) => (
            <Tag size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="products"
        options={{
          title: t('products'),
          tabBarIcon: ({ size, color }) => (
            <Package size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="add"
        options={{ href: null }}
      />
      <Tabs.Screen
        name="supermarkets"
        options={{
          title: t('supermarkets'),
          tabBarIcon: ({ size, color }) => (
            <Store size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="routes"
        options={{
          href: null,
          title: t('routes'),
          tabBarIcon: ({ size, color }) => (
            <MapPin size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('profile'),
          tabBarIcon: ({ size, color }) => (
            <User size={size} color={color} />
          ),
        }}
      />
    </Tabs>
    </View>
  );
}

const styles = StyleSheet.create({
  locationBar: {
    backgroundColor: PRIMARY_BLUE, flexDirection: 'row', alignItems: 'stretch',
    paddingHorizontal: 16, paddingBottom: 8, gap: 8,
  },
  citySelector: {
    flex: 1, minWidth: 0, minHeight: 48, borderRadius: 10,
    backgroundColor: '#FFFFFF14', paddingHorizontal: 9, paddingVertical: 7,
    flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  cityText: { flex: 1, minWidth: 0 },
  selectorLabel: { fontSize: 11, color: '#DBEAFE', fontWeight: '600' },
  selectorValue: { fontSize: 13, color: '#FFFFFF', fontWeight: '700' },
});

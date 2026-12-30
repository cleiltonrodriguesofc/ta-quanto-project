import React, { useState } from 'react';
import { ActivityIndicator, View, Text, TouchableOpacity, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRegion } from '@/context/RegionContext';
import { CityPicker } from '@/components/CityPicker';
import { SupermarketSelector } from '@/components/SupermarketSelector';
import { useSupermarketSession } from '@/context/SupermarketContext';
import { PRIMARY_BLUE } from '@/constants/colors';
import { Tabs } from 'expo-router';
import { Home, Users, MapPin, User, Tag, Store, Package, ShoppingCart } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';

export default function TabLayout() {
  const { t } = useTranslation();
  const { city, ready } = useRegion();
  const [editing, setEditing] = useState(false);
  const { selectedSupermarket, setSelectedSupermarket, isLoading } = useSupermarketSession();
  const insets = useSafeAreaInsets();
  if (!ready) return <View style={{flex:1,justifyContent:'center'}}><ActivityIndicator color={PRIMARY_BLUE}/></View>;
  if (!city) return <CityPicker/>;
  return (
    <View style={{flex:1,backgroundColor:PRIMARY_BLUE}}>
    <TouchableOpacity onPress={() => setEditing(true)} accessibilityRole="button" style={{paddingTop:insets.top+6,paddingHorizontal:20,paddingBottom:8,flexDirection:'row',alignItems:'center',gap:8}}>
      <MapPin size={17} color="#fff"/><Text style={{color:'#fff',fontWeight:'700',flex:1}}>{city.name}, {city.uf} · Alterar cidade</Text>
    </TouchableOpacity>
    <SupermarketSelector key={city.key} variant="header" selectedSupermarket={selectedSupermarket || ''}
      disabled={isLoading} onSelect={setSelectedSupermarket} />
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

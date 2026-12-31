import React, { createContext, useContext, useState, useEffect, useMemo, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRegion } from './RegionContext';
import { basketOwnerKey } from '@/utils/region';
import { useAuth } from './AuthContext';
import { manageBasketUseCase } from '@/src/application';
import { BasketItem } from '@/src/domain/entities';

export { BasketItem };

type SupermarketContextType = {
  selectedSupermarket: string | null;
  selectedSupermarketId?: string;
  setSelectedSupermarket: (name: string, id?: string) => void;
  isShopMode: boolean;
  setShopMode: (active: boolean) => void;
  basket: BasketItem[];
  addToBasket: (item: Omit<BasketItem, 'id'>) => void;
  removeFromBasket: (id: string) => void;
  updateBasketQuantity: (id: string, delta: number) => void;
  setBasketQuantity: (id: string, quantity: number) => void;
  clearBasket: () => void;
  replaceBasket: (items: BasketItem[]) => void;
  basketTotal: number;
  isLoading: boolean;
};

const SupermarketContext = createContext<SupermarketContextType | undefined>(undefined);

const STORAGE_KEY_SUPERMARKET = 'taquanto_selected_supermarket';
const STORAGE_KEY_SHOP_MODE = 'taquanto_shop_mode_active';

export const SupermarketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [selectedSupermarket, setSelectedSupermarketState] = useState<string | null>(null);
  const [selectedSupermarketId, setSelectedSupermarketId] = useState<string | undefined>();
  const [isShopMode, setIsShopMode] = useState(false);
  const [basket, setBasket] = useState<BasketItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const { session } = useAuth();
  const { city } = useRegion();
  const owner = basketOwnerKey(session?.userId);
  const selectedKey = STORAGE_KEY_SUPERMARKET + ':' + (owner || 'guest');
  const selectedIdKey = selectedKey + ':id';
  const modeKey = STORAGE_KEY_SHOP_MODE + ':' + (owner || 'guest');
  const [sessionOwner, setSessionOwner] = useState<string | undefined>(undefined);
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const [basketOwner, setBasketOwner] = useState<string | undefined>(owner);
  const visibleBasket = basketOwner === owner ? basket : [];

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setSelectedSupermarketState(null);
    setSelectedSupermarketId(undefined);
    setIsShopMode(false);
    Promise.all([AsyncStorage.getItem(selectedKey), AsyncStorage.getItem(modeKey), AsyncStorage.getItem(selectedIdKey)])
      .then(([selected, mode, id]) => {
        if (active) { setSelectedSupermarketState(selected); setSelectedSupermarketId(id || undefined); setIsShopMode(mode === 'true'); }
      }).catch(() => {}).finally(() => {
        if (active) { setSessionOwner(owner); setIsLoading(false); }
      });
    return () => { active = false; };
  }, [owner, city?.key, selectedKey, selectedIdKey, modeKey]);

  useEffect(() => {
    let active = true;
    setBasket([]);
    setBasketOwner(owner);
    manageBasketUseCase.getItems(owner).then(items => {
      if (active && ownerRef.current === owner) setBasket(items);
    }).catch(() => {});
    return () => { active = false; };
  }, [owner]);

  const setSelectedSupermarket = async (name: string, id?: string) => {
    try {
      setSelectedSupermarketState(name);
      setSelectedSupermarketId(id);
      await AsyncStorage.setItem(selectedKey, name);
      if (id) await AsyncStorage.setItem(selectedIdKey, id);
      else await AsyncStorage.removeItem(selectedIdKey);
    } catch (error) {
      console.error('Failed to save supermarket:', error);
    }
  };

  const setShopMode = async (active: boolean) => {
    try {
      setIsShopMode(active);
      await AsyncStorage.setItem(modeKey, String(active));
    } catch (error) {
      console.error('Failed to save shop mode:', error);
    }
  };

  const addToBasket = async (item: Omit<BasketItem, 'id'>) => {
    const newItem = await manageBasketUseCase.addItem(owner, item);
    if (ownerRef.current === owner) setBasket(prev => [...prev, newItem]);
  };

  const removeFromBasket = async (id: string) => {
    await manageBasketUseCase.removeItem(owner, id);
    if (ownerRef.current === owner) setBasket(prev => prev.filter(item => item.id !== id));
  };

  const updateBasketQuantity = async (id: string, delta: number) => {
    const existing = visibleBasket.find(i => i.id === id);
    if (!existing) return;

    const updated = await manageBasketUseCase.updateQuantity(owner, existing, existing.quantity + delta);
    if (ownerRef.current === owner) setBasket(prev => prev.map(item => (item.id === id ? updated : item)));
  };

  const setBasketQuantity = async (id: string, quantity: number) => {
    const existing = visibleBasket.find(i => i.id === id);
    if (!existing) return;

    const updated = await manageBasketUseCase.updateQuantity(owner, existing, quantity);
    if (ownerRef.current === owner) setBasket(prev => prev.map(item => (item.id === id ? updated : item)));
  };

  const replaceBasket = async (items: BasketItem[]) => {
    setBasket(items);
  };

  const clearBasket = async () => {
    await manageBasketUseCase.clear(owner);
    if (ownerRef.current === owner) setBasket([]);
  };

  const basketTotal = useMemo(() => {
    return visibleBasket.reduce((sum, item) => sum + item.price * item.quantity, 0);
  }, [visibleBasket]);

  return (
    <SupermarketContext.Provider
      value={{
        selectedSupermarket: sessionOwner === owner ? selectedSupermarket : null,
        selectedSupermarketId: sessionOwner === owner ? selectedSupermarketId : undefined,
        setSelectedSupermarket,
        isShopMode: sessionOwner === owner && isShopMode,
        setShopMode,
        basket: visibleBasket,
        addToBasket,
        removeFromBasket,
        updateBasketQuantity,
        setBasketQuantity,
        clearBasket,
        replaceBasket,
        basketTotal,
        isLoading,
      }}>
      {children}
    </SupermarketContext.Provider>
  );
};

export const useSupermarketSession = () => {
  const context = useContext(SupermarketContext);
  if (context === undefined) {
    throw new Error('useSupermarketSession must be used within a SupermarketProvider');
  }
  return context;
};

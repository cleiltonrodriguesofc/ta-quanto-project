import { Alert } from '@/utils/appAlert';
import { PRIMARY_BLUE } from '@/constants/colors';
import { prepareProductPhoto } from '@/utils/productPhoto';
import { maskPrice, priceNumber } from '@/utils/brasil';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  InputAccessoryView,
  AccessibilityInfo, Animated, Keyboard,
  ActivityIndicator,
  Image,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Save, Camera } from 'lucide-react-native';

import {
  launchCameraAsync,
  requestCameraPermissionsAsync
} from 'expo-image-picker';
import { getProductByBarcode, savePriceEntry } from '@/utils/storage';
import { getIdentifiedProductName } from '@/utils/productName';
import { Supermarket } from '@/types/supermarket';
import { SupermarketSelector } from '@/components/SupermarketSelector';
import { useAuth } from '@/context/AuthContext';
import { useSupermarketSession } from '@/context/SupermarketContext';
import { useTranslation } from 'react-i18next';

const SOURCE_ATTRIBUTIONS: Record<string, string> = {
  openfoodfacts: 'Open Food Facts · ODbL/DbCL · CC BY-SA',
  openbeautyfacts: 'Open Beauty Facts · ODbL/DbCL · CC BY-SA',
  openpetfoodfacts: 'Open Pet Food Facts · ODbL/DbCL · CC BY-SA',
  openproductsfacts: 'Open Products Facts · ODbL/DbCL · CC BY-SA',
  prodbr: 'ProdBR · ODbL',
  oscbr: 'OSCBR',
  si5: 'SI5 Global',
};

let globalLastLoggedBarcode: string | null = null;

function Reveal({ children, pop = false }: { children: React.ReactNode; pop?: boolean }) {
  const [progress] = useState(() => new Animated.Value(1));
  useEffect(() => {
    let active = true;
    void Promise.resolve(AccessibilityInfo.isReduceMotionEnabled()).then(reduced => {
      if (!active || reduced) return;
      progress.setValue(0);
      Animated.timing(progress, { toValue: 1, duration: pop ? 260 : 180, useNativeDriver: true }).start();
    }).catch(() => undefined);
    return () => { active = false; progress.stopAnimation(); };
  }, [progress, pop]);
  return <Animated.View style={{ opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }),
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 0.75, 1], outputRange: pop ? [0.86, 1.04, 1] : [1, 1, 1] }) }] }}>
    {children}
  </Animated.View>;
}

export default function RegisterScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const { bottom } = useSafeAreaInsets();
  const params = useLocalSearchParams();
  const fromProduct = params.fromProduct === 'true';
  const shopSupermarket = typeof params.shopSupermarket === 'string' ? params.shopSupermarket : '';
  const { t } = useTranslation();
  const { selectedSupermarket, selectedSupermarketId, setSelectedSupermarket, addToBasket } = useSupermarketSession();
  // Track which barcode we last initialized for, so re-navigating to the same
  // screen with a different barcode (or the same barcode a second time after
  // the component has been kept alive in the Navigator cache) always resets
  // the form with fresh data instead of showing stale values.
  const initializedForBarcode = useRef<string | null>(null);
  const productNameEdited = useRef(false);
  const brandEdited = useRef(false);

  const [productName, setProductName] = useState('');
  const [price, setPrice] = useState('');
  const [supermarket, setSupermarket] = useState('');
  const [selectedMarket, setSelectedMarket] = useState<Supermarket | undefined>();
  const [barcode, setBarcode] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [brand, setBrand] = useState('');
  const [productSource, setProductSource] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const saving = useRef(false);
  const [isLookingUp, setIsLookingUp] = useState(
    typeof params.barcode === 'string' && params.lookupComplete !== 'true'
  );
  const [lookupFailed, setLookupFailed] = useState(false);
  const [identifiedByLookup, setIdentifiedByLookup] = useState(false);
  const registeringPriceOnly = params.registrationKind === 'price' || identifiedByLookup;

  useEffect(() => {
    const incomingBarcode = typeof params.barcode === 'string' ? params.barcode : '';

    if (incomingBarcode && incomingBarcode !== globalLastLoggedBarcode) {
      console.log('Register params:', params);
      globalLastLoggedBarcode = incomingBarcode;
    }

    // Re-initialize whenever the barcode changes. This covers two cases:
    //  1. User scans a different product (new barcode).
    //  2. User is taken back to this screen for the same product after the
    //     component stayed mounted in the Navigator cache.
    if (incomingBarcode && initializedForBarcode.current !== incomingBarcode) {
      setPhotoMessage('');
      setBarcode(incomingBarcode);
      setProductName(getIdentifiedProductName(typeof params.productName === 'string' ? params.productName : undefined, incomingBarcode) || '');
      setImageUrl(typeof params.imageUrl === 'string' ? params.imageUrl : '');
      setBrand(typeof params.brand === 'string' ? params.brand : '');
      setProductSource(typeof params.productSource === 'string' ? params.productSource : '');
      setPrice('');
      productNameEdited.current = false;
      brandEdited.current = false;
      initializedForBarcode.current = incomingBarcode;
    }

    // Keep supermarket in sync with the global session.
    if (shopSupermarket || selectedSupermarket || params.initialStore) {
      setSupermarket(shopSupermarket || selectedSupermarket || (typeof params.initialStore === 'string' ? params.initialStore : ''));
    }
  }, [params, selectedSupermarket, shopSupermarket]);

  useEffect(() => {
    const scannedBarcode = typeof params.barcode === 'string' ? params.barcode : '';
    if (!scannedBarcode || params.lookupComplete === 'true') {
      setIsLookingUp(false);
      setLookupFailed(false);
      setIdentifiedByLookup(false);
      return;
    }
    let active = true;
    setIsLookingUp(true);
    setLookupFailed(false);
    setIdentifiedByLookup(false);

    // Product metadata is useful, but the form and price entry stay usable
    // while the device cache, shared catalog, or providers are being checked.
    void Promise.resolve(getProductByBarcode(scannedBarcode)).then(product => {
      if (!active || !product) return;
      const name = getIdentifiedProductName(product.name, scannedBarcode);
      if (name) setIdentifiedByLookup(true);
      if (!productNameEdited.current) {
        setProductName(current => current || name || '');
      }
      if (!brandEdited.current) {
        setBrand(current => current || product.brand || '');
      }
      setImageUrl(current => current || product.imageUrl || '');
      if (product.source) setProductSource(product.source);
    }).catch(error => {
      if (active) setLookupFailed(true);
      console.warn('[Register] Background product enrichment failed:', error);
    }).finally(() => {
      if (active) setIsLookingUp(false);
    });

    return () => { active = false; };
  }, [params.barcode, params.lookupComplete]);


  const [reading, setReading] = useState(false);
  const [photoMessage, setPhotoMessage] = useState('');
  const canRead = !!barcode && !registeringPriceOnly && !isLookingUp && !lookupFailed;
  const handleTakePhoto = async () => {
    if (reading || isLookingUp || saving.current) return;
    const target = initializedForBarcode.current;
    setPhotoMessage('');
    try {
      const { status } = await requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(t('permission_denied'), t('camera_denied_msg'));
        return;
      }

      const result = await launchCameraAsync({
        mediaTypes: 'images',
        allowsEditing: canRead,
        base64: false,
        aspect: [1, 1],
        quality: 1,
      });

      if (!result.canceled) {
        const asset = result.assets[0];
        if (initializedForBarcode.current !== target) return;
        setReading(true);
        const photo = await prepareProductPhoto(asset, canRead);
        if (initializedForBarcode.current !== target) return;
        setImageUrl(photo.uri);
        if (!canRead) return;
        if (!photo.base64 || photo.base64.length > 5600000) {
          setPhotoMessage('photo_manual');
          return;
        }
        setReading(true);
        const { data } = await apiClient.post<{name?: string; brand?: string}>(
          '/api/v1/products/recognize', { image: photo.base64 }, { timeout: 18000 }
        );
        if (initializedForBarcode.current !== target) return;
        const name = getIdentifiedProductName(data.name, barcode);
        if (name && !productNameEdited.current) setProductName(name);
        if (data.brand && !brandEdited.current) setBrand(data.brand);
        setPhotoMessage(name ? 'photo_review' : 'photo_manual');
      }
    } catch {
      if (initializedForBarcode.current === target) setPhotoMessage('photo_manual');
    } finally {
      setReading(false);
    }
  };

  const handleSupermarketChange = (name: string, market?: Supermarket) => {
    setSelectedMarket(market);
    setSupermarket(name);
    setSelectedSupermarket(name, market ? String(market.id) : undefined); // Update global session
  };

  const returnToShopList = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/shop');
  };

  const [saved, setSaved] = useState(false);
  const basketActions = !shopSupermarket && params.fromBasket === 'true';
  const navigationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (navigationTimer.current) clearTimeout(navigationTimer.current);
  }, []);

  const handleSave = async () => {
    if (saved) return;
    if (!session) { router.push('/auth/login'); return; }
    if (saving.current || isLookingUp || reading) return;
    const productNameValue = getIdentifiedProductName(productName, barcode);
    const supermarketValue = (shopSupermarket || supermarket).trim();
    const barcodeValue = barcode.trim();
    const priceText = price.trim();
    const suppliedId = shopSupermarket ? params.shopSupermarketId : params.initialStore === supermarketValue ? params.initialStoreId : undefined;
    const branchId = selectedMarket?.name === supermarketValue ? String(selectedMarket.id) :
      typeof suppliedId === 'string' ? suppliedId : selectedSupermarket === supermarketValue ? selectedSupermarketId : undefined;

    if (!productNameValue || !priceText || !supermarketValue || !barcodeValue) {
      Alert.alert(t('missing_info'), t('fill_required'));
      return;
    }

    const priceValue = priceNumber(priceText);
    if (!Number.isFinite(priceValue) || priceValue <= 0) {
      Alert.alert(t('invalid_price'), t('enter_valid_price'));
      return;
    }

    saving.current = true;
    setIsLoading(true);
    try {
      await savePriceEntry({
        productName: productNameValue,
        price: priceValue,
        supermarket: supermarketValue,
        ...(branchId ? {supermarketId: branchId, cityKey: selectedMarket?.name === supermarketValue ? selectedMarket.cityKey : undefined} : {}),
        barcode: barcodeValue,
        brand: brand.trim(),
        imageUrl,
        timestamp: new Date().toISOString(),
        location: undefined,
      });

      if (basketActions) {
        await addToBasket({
          barcode: barcodeValue,
          productName: productNameValue,
          price: priceValue,
          quantity: 1, // Default to 1 since we removed quantity input
          supermarket: supermarketValue,
          imageUrl,
          timestamp: new Date().toISOString(),
        });
      }

      Keyboard?.dismiss?.();
      setSaved(true);
      if (!basketActions) {
        navigationTimer.current = setTimeout(() => {
          if (shopSupermarket) returnToShopList();
          else if (fromProduct) router.back();
          else router.replace({ pathname: '/product/[barcode]', params: { barcode: barcodeValue } });
        }, 1200);
      }
    } catch {
      console.warn('Error saving price');
      Alert.alert(t('error'), t('error'));
    } finally {
      saving.current = false;
      setIsLoading(false);
    }
  };

  const priceFirst = registeringPriceOnly && !isLookingUp;
  const priceField = useRef<React.ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (priceFirst) priceField.current?.focus?.();
  }, [priceFirst, params.barcode]);
  const finishPrice = () => {
    priceField.current?.blur?.();
    Keyboard?.dismiss?.();
  };

  const priceFields = (
    <>
          <View style={styles.inputGroup}>
            <Text accessibilityRole="header" accessibilityLabel="Tá Quanto aí?" style={styles.brandQuestion}>Tá <Text style={styles.brandAccent}>Quanto</Text> aí?</Text>
            <TextInput
              style={[styles.input, styles.priceInput]}
              value={price}
              onChangeText={raw => setPrice(old => maskPrice(raw, old))}
              placeholder="R$ 0,00" placeholderTextColor="#568375" accessibilityLabel="Preço em reais"
              ref={priceField}
              keyboardType="number-pad"
              returnKeyType="done"
              returnKeyLabel="Pronto"
              submitBehavior="blurAndSubmit"
              inputAccessoryViewID={Platform.OS === 'ios' ? 'price-done' : undefined}
              onSubmitEditing={finishPrice}
              autoFocus={priceFirst}
            />
          </View>


          <View style={styles.inputGroup}>
            <Text style={styles.label}>{t('supermarket')} *</Text>
            {shopSupermarket ? (
              <Text style={styles.input}>{shopSupermarket}</Text>
            ) : (
              <SupermarketSelector
                selectedSupermarket={supermarket}
                onSelect={handleSupermarketChange}
              />
            )}
          </View>

          {!!price && !(priceNumber(price) > 0) && <Text style={styles.warning} accessibilityRole="alert">Informe um preço válido maior que zero.</Text>}
    </>
  );

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.container}
    >
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => {
            if (shopSupermarket) returnToShopList();
            else if (fromProduct) router.back();
            else router.replace('/(tabs)');
          }}
          style={styles.backButton}
        >
          <ArrowLeft size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.title}>
          {t(params.registrationKind === 'product_and_price' || (!registeringPriceOnly && !isLookingUp) ?
            'register_product_and_price' : 'register_price')}
        </Text>
        <View style={styles.placeholder} />
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" style={styles.content} showsVerticalScrollIndicator={false}>
        <Reveal><View style={styles.formCard}>
          {registeringPriceOnly && !isLookingUp && (
            <Text style={styles.knownProductName}>{productName || 'Produto identificado'}</Text>
          )}
          {priceFirst && priceFields}
          {isLookingUp && (
            <View style={styles.lookupStatus} accessibilityLiveRegion="polite" accessibilityRole="progressbar">
              <ActivityIndicator size="small" color={PRIMARY_BLUE} />
              <Text style={styles.lookupStatusText}>{t('searching_product_sources')}</Text>
            </View>
          )}
          {lookupFailed && (
            <Text style={styles.warning}>{t('product_lookup_manual_hint')}</Text>
          )}
          {!fromProduct && !!params.barcode && !isLookingUp && !lookupFailed && !registeringPriceOnly && (
            <Text style={styles.lookupStatusText}>{t('unknown_product_registration_hint')}</Text>
          )}

          {(canRead || reading || !!photoMessage) && (
            <Reveal key={reading ? "reading" : photoMessage}><Text accessibilityLiveRegion="polite" style={[styles.photoHint, photoMessage === 'photo_manual' && styles.warning, photoMessage === 'photo_review' && styles.success]}>
              {t(reading ? 'photo_reading' : photoMessage || 'photo_hint')}
            </Text></Reveal>
          )}
          <Text style={styles.label}>Foto do produto (opcional)</Text>
          <View style={styles.imageContainer}>
            {imageUrl ? (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Trocar foto do produto" disabled={reading || isLookingUp || isLoading} onPress={handleTakePhoto}>
                <Image source={{ uri: imageUrl }} style={styles.productImage} resizeMode="contain" onError={() => setPhotoMessage('photo_manual')} />
                <View style={styles.editImageBadge}>
                  <Camera size={16} color="#FFFFFF" />
                </View>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity accessibilityRole="button" disabled={reading || isLookingUp || isLoading} style={styles.placeholderImage} onPress={handleTakePhoto}>
                <Camera size={40} color={PRIMARY_BLUE} />
                <Text style={styles.placeholderText}>{t('take_photo')}</Text>
              </TouchableOpacity>
            )}
          </View>

          {SOURCE_ATTRIBUTIONS[productSource] && (
            <Text style={styles.sourceAttribution}>
              {SOURCE_ATTRIBUTIONS[productSource]}
            </Text>
          )}

          {(!priceFirst || !productName) && <>
          <View style={styles.inputGroup}>
            <Text style={styles.label}>{t('product_name')} *</Text>
            <TextInput
              style={styles.input}
              value={productName}
              onChangeText={value => {
                productNameEdited.current = true;
                setProductName(value);
              }}
              placeholder="Ex.: Café torrado 500 g"
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>{t('brand_optional')}</Text>
            <TextInput
              style={styles.input}
              value={brand}
              onChangeText={value => {
                brandEdited.current = true;
                setBrand(value);
              }}
              placeholder="Ex.: Melitta"
            />
          </View>

          </>}
          {!params.barcode && <View style={styles.inputGroup}>
            <Text style={styles.label}>{t('barcode_label')} *</Text>
            <TextInput
              style={styles.input}
              value={barcode}
              onChangeText={setBarcode}
              placeholder="789..."
              autoCapitalize="characters"
              autoCorrect={false}
            />
          </View>}

          {!priceFirst && priceFields}

        </View></Reveal>
      </ScrollView>
      <View testID="save-footer" style={[styles.saveFooter, { paddingBottom: Math.max(bottom, 12) }]}>
          <TouchableOpacity
            style={[styles.saveButton, (isLoading || isLookingUp || reading) && styles.saveButtonDisabled]}
            onPress={() => { void handleSave(); }}
            disabled={isLoading || isLookingUp || reading}
            accessibilityRole="button"
            accessibilityState={{ disabled: isLoading || isLookingUp || reading, busy: isLoading }}
          >
            {isLoading ? (
              <>
                <ActivityIndicator size="small" color="#FFFFFF" />
                <Text style={styles.saveButtonText}>{t(registeringPriceOnly ? 'saving_price' : 'saving_product_and_price')}</Text>
              </>
            ) : (
              <>
                <Save size={20} color="#FFFFFF" />
                <Text style={styles.saveButtonText}>{t('save')}</Text>
              </>
            )}
          </TouchableOpacity>
      </View>
      {Platform.OS === 'ios' && InputAccessoryView && (
        <InputAccessoryView nativeID="price-done">
          <View style={styles.keyboardAccessory}>
            <TouchableOpacity accessibilityRole="button" onPress={finishPrice}>
              <Text style={styles.keyboardDone}>Pronto</Text>
            </TouchableOpacity>
          </View>
        </InputAccessoryView>
      )}
      {saved && <View accessibilityViewIsModal style={styles.backdrop}>
          <Reveal pop>
            <View style={styles.savedCard} accessibilityRole="alert" accessibilityLiveRegion="polite">
              <Text style={styles.tick}>✓</Text>
              <Text style={styles.savedText}>Salvo com sucesso.</Text>
              <Text style={{textAlign:'center',color:'#475569'}}>Compartilhamento iniciado. Se estiver sem internet, enviaremos ao reconectar.</Text>
              {/^file:\/\//i.test(imageUrl) && <Text style={{textAlign:'center',color:'#475569'}}>Foto salva no aparelho. A publicação está sendo feita em segundo plano.</Text>}
              {basketActions && <>
                <TouchableOpacity accessibilityRole="button" style={styles.saveButton} onPress={() => router.replace('/scan?fromBasket=true')}>
                  <Text style={styles.saveButtonText}>{t('add_more')}</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" style={styles.keyRow} onPress={() => router.replace('/(tabs)/shop')}>
                  <Text style={styles.basketLink}>{t('view_basket')}</Text>
                </TouchableOpacity>
              </>}
            </View>
          </Reveal>
        </View>}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, zIndex: 10, elevation: 12, backgroundColor: 'rgba(15,23,42,0.38)', alignItems: 'center', justifyContent: 'center' },
  savedCard: { backgroundColor: 'white', padding: 24, borderRadius: 24, gap: 14, minWidth: 248 },
  tick: { alignSelf: 'center', backgroundColor: '#047857', color: 'white', width: 60, lineHeight: 60, fontSize: 34, borderRadius: 30, overflow: 'hidden', textAlign: 'center' },
  savedText: { color: '#065F46', textAlign: 'center', fontSize: 20, fontWeight: '700' },
  basketLink: { color: PRIMARY_BLUE, fontSize: 16, textAlign: 'center', flex: 1, padding: 12 },
  keyRow: { flexDirection: 'row', gap: 6 },
  keyboardAccessory: { backgroundColor: '#F3F4F6', alignItems: 'flex-end', paddingHorizontal: 16, paddingVertical: 8 },
  keyboardDone: { color: PRIMARY_BLUE, fontSize: 16, fontWeight: '600', padding: 4 },
  knownProductName: { color: '#374151', fontSize: 16, fontWeight: '600', marginBottom: 16, textAlign: 'center' },
  saveFooter: { backgroundColor: '#FFFFFF', paddingTop: 12, paddingHorizontal: 20, borderTopWidth: 1, borderTopColor: '#E5E7EB' },
  brandQuestion: { fontSize: 29, fontWeight: '800', color: '#1E3A8A', letterSpacing: -0.7, marginBottom: 10, textAlign: 'center' },
  brandAccent: { color: '#047857', fontWeight: '900' },
  priceInput: { backgroundColor: '#ECFDF5', color: '#065F46', borderColor: '#059669', fontSize: 27, fontWeight: '700', minHeight: 62 },
  photoHint: { padding: 12, marginBottom: 12, borderRadius: 12, backgroundColor: '#EFF6FF', color: '#1E40AF', lineHeight: 20 },
  success: { backgroundColor: '#ECFDF5', color: '#065F46' },
  warning: { backgroundColor: '#FFF7ED', color: '#9A3412', padding: 12, borderRadius: 12, marginBottom: 12 },
  lookupStatus: {
    padding: 12, backgroundColor: '#EFF6FF', borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 20,
  },
  lookupStatusText: {
    flexShrink: 1,
    color: '#1E3A8A',
    fontSize: 14,
    lineHeight: 20,
  },
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 60,
    paddingHorizontal: 20,
    paddingBottom: 20,
    backgroundColor: PRIMARY_BLUE,
  },
  backButton: {
    padding: 8,
  },
  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: 20,
    fontWeight: 'bold',
    color: '#FFFFFF',
  },
  placeholder: {
    width: 40,
  },
  content: {
    flex: 1,
    padding: 20,
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginBottom: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  imageContainer: {
    alignItems: 'center',
    marginBottom: 24,
  },
  productImage: {
    width: 100,
    height: 90,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  editImageBadge: {
    position: 'absolute',
    bottom: -8,
    right: -8,
    backgroundColor: PRIMARY_BLUE,
    padding: 8,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  placeholderImage: {
    width: '100%',
    height: 90,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#E5E7EB',
    borderStyle: 'dashed',
  },
  placeholderText: {
    marginTop: 8,
    fontSize: 14,
    color: PRIMARY_BLUE,
    fontWeight: '500',
  },
  inputGroup: {
    marginBottom: 20,
  },
  sourceAttribution: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 16,
    textAlign: 'center',
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 8,
  },
  input: {
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 16,
    color: '#1F2937',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  quantityContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    padding: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    justifyContent: 'space-between',
  },
  quantityButton: {
    padding: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  quantityText: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#1F2937',
    marginHorizontal: 20,
  },
  locationSection: {
    marginBottom: 24,
  },
  locationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 8,
  },
  locationButtonActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#10B981',
  },
  locationButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#6B7280',
  },
  locationButtonTextActive: {
    color: '#10B981',
  },
  saveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#047857',
    borderRadius: 12,
    paddingVertical: 16,
    gap: 8,
    shadowColor: PRIMARY_BLUE,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  saveButtonDisabled: {
    backgroundColor: '#475569',
    shadowOpacity: 0,
  },
  saveButtonText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#FFFFFF',
  },
});

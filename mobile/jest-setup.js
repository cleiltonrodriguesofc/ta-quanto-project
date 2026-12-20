// React Native Testing Library provides its own Jest matchers.

// Decorative icon components are not part of the behavior under test.
// Mocking the ESM package keeps Jest's CommonJS test runtime compatible.
jest.mock('lucide-react-native', () => {
  const MockIcon = () => null;
  return new Proxy({}, { get: () => MockIcon });
});

import { Alert } from 'react-native';

// Spy on Alert to mock it safely
jest.spyOn(Alert, 'alert').mockImplementation(() => { });

// Mock AsyncStorage
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

// Mock Expo modules
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    back: jest.fn(),
  }),
  useLocalSearchParams: () => ({}),
  Stack: ({ children }) => children,
  Tabs: ({ children }) => children,
}));

jest.mock('expo-camera', () => ({
  CameraView: 'CameraView',
  useCameraPermissions: () => [
    { granted: true },
    jest.fn(),
  ],
}));

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(() =>
    Promise.resolve({ status: 'granted' })
  ),
  getCurrentPositionAsync: jest.fn(() =>
    Promise.resolve({
      coords: {
        latitude: -23.5505,
        longitude: -46.6333,
      },
    })
  ),
  reverseGeocodeAsync: jest.fn(() =>
    Promise.resolve([
      {
        street: 'Rua Augusta',
        district: 'Consolação',
        city: 'São Paulo',
        region: 'SP',
      },
    ])
  ),
  Accuracy: {
    Balanced: 4,
  },
}));

// Mock react-native modules
// jest.mock('react-native', () => {
//   const RN = jest.requireActual('react-native');
//   return {
//     ...RN,
//     Alert: {
//       alert: jest.fn(),
//     },
//   };
// });

// Mock react-i18next
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key) => key,
    i18n: {
      changeLanguage: () => new Promise(() => { }),
    },
  }),
  initReactI18next: {
    type: '3rdParty',
    init: () => { },
  },
}));

// Mock TurboModuleRegistry to handle DevMenu
jest.mock('react-native/Libraries/TurboModule/TurboModuleRegistry', () => {
  const actual = jest.requireActual('react-native/Libraries/TurboModule/TurboModuleRegistry');
  return {
    ...actual,
    getEnforcing: (name) => {
      // Return a generic mock for any module to prevent crashes
      const genericMock = {
        show: jest.fn(),
        reload: jest.fn(),
        addListener: jest.fn(),
        removeListeners: jest.fn(),
        getConstants: () => ({}),
      };

      try {
        return actual.getEnforcing(name);
      } catch {
        // Fallback if not found
        return genericMock;
      }
    },
  };
});

// Mock Global React Native modules to silence warnings and fix environment
jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter');
jest.mock('react-native/Libraries/EventEmitter/RCTNativeAppEventEmitter');

// Mock Assertions
// Mock Assertions
// jest.mock('react-native' ...) block removed because it caused recursion.
// Individual components are mocked via specific paths above/below.


// Mock internal Keyboard module to ensure imports rely on this mock
jest.mock('react-native/Libraries/Components/Keyboard/Keyboard', () => ({
  addListener: jest.fn(() => ({ remove: jest.fn() })),
  dismiss: jest.fn(),
  removeAllListeners: jest.fn(),
  isVisible: jest.fn(() => false),
}));
// Native encrypted credential store used by the API client.
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///documents/',
  makeDirectoryAsync: jest.fn(async () => {}),
  copyAsync: jest.fn(async () => {}),
  getInfoAsync: jest.fn(async () => ({ exists: true, size: 100 })),
  readAsStringAsync: jest.fn(async () => 'abcd'),
  EncodingType: { Base64: 'base64' },
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async (uri) => ({ uri, width: 100, height: 100, base64: 'abcd' })),
  SaveFormat: { JPEG: 'jpeg' },
}));

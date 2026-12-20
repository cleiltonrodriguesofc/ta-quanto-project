import { PRIMARY_BLUE } from '@/constants/colors';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Plus } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';

export function AddPriceButton({ onPress, bottom }: { onPress: () => void; bottom: number }) {
  const { t } = useTranslation();

  return (
    <TouchableOpacity
      style={[styles.button, { bottom }]}
      accessibilityRole="button"
      accessibilityLabel={t('add_price')}
      onPress={onPress}
    >
      <Plus size={24} color="#FFFFFF" />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: PRIMARY_BLUE,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    zIndex: 10,
  },
});

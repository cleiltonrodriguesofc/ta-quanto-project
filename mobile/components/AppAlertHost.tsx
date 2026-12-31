import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { AlertButton } from 'react-native';
import { Check, TriangleAlert, X, Info } from 'lucide-react-native';
import { alertTone, AppAlertRequest, installAlertPresenter } from '@/utils/appAlert';
import { PRIMARY_BLUE } from '@/constants/colors';

const colors = {
  success: { fg: '#FFFFFF', bg: '#047857', button: '#047857', Icon: Check },
  warning: { fg: '#92400E', bg: '#FEF3C7', button: PRIMARY_BLUE, Icon: TriangleAlert },
  error: { fg: '#B91C1C', bg: '#FEE2E2', button: PRIMARY_BLUE, Icon: X },
  info: { fg: PRIMARY_BLUE, bg: '#DBEAFE', button: PRIMARY_BLUE, Icon: Info },
};

export function AppAlertHost() {
  const [request, setRequest] = useState<AppAlertRequest | null>(null);
  const active = useRef<AppAlertRequest | null>(null);
  const queue = useRef<AppAlertRequest[]>([]);
  useEffect(() => {
    const uninstall = installAlertPresenter(item => {
      if (active.current) queue.current.push(item);
      else { active.current = item; setRequest(item); }
    });
    return () => { uninstall(); active.current = null; queue.current = []; };
  }, []);

  if (!request) return null;
  const tone = alertTone(request);
  const { fg, bg, button, Icon } = colors[tone];
  const finish = (selected?: AlertButton, dismissed = false) => {
    if (active.current !== request) return;
    const next = queue.current.shift() || null;
    active.current = next;
    setRequest(next);
    if (dismissed) request.options?.onDismiss?.();
    else selected?.onPress?.();
  };
  const cancel = () => {
    if (request.options?.cancelable) finish(undefined, true);
    else {
      const cancellation = request.buttons.find(b => b.style === 'cancel');
      if (cancellation) finish(cancellation);
    }
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={cancel} statusBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => request.options?.cancelable && cancel()} accessible={false} />
        <View style={styles.card} accessibilityViewIsModal>
          <View style={[styles.icon, { backgroundColor: bg }]} testID={`app-alert-${tone}`}>
            <Icon size={32} color={fg} strokeWidth={2.5} />
          </View>
          <Text accessibilityRole="header" style={[styles.title, tone === 'success' && { color: '#065F46' }]}>{request.title}</Text>
          {!!request.message && <ScrollView style={styles.messageScroll} bounces={false}><Text style={styles.message}>{request.message}</Text></ScrollView>}
          <View style={styles.buttons}>
            {request.buttons.map((item, i) => {
              const secondary = item.style === 'cancel' || (request.buttons.length > 1 && i < request.buttons.length - 1 && item.style !== 'destructive');
              return <Pressable key={i} accessibilityRole="button" onPress={() => finish(item)}
                style={({ pressed }) => [styles.button, { backgroundColor: secondary ? '#F1F5F9' : item.style === 'destructive' ? '#B91C1C' : button }, pressed && styles.pressed]}>
                <Text style={[styles.buttonText, { color: secondary ? '#334155' : '#FFFFFF' }]}>{item.text || 'OK'}</Text>
              </Pressable>;
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.48)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 420, maxHeight: '88%', backgroundColor: '#FFFFFF', borderRadius: 24, padding: 24, alignItems: 'center', elevation: 8 },
  icon: { width: 64, height: 64, borderRadius: 32, justifyContent: 'center', alignItems: 'center', marginBottom: 14 },
  title: { fontSize: 21, fontWeight: '700', color: '#0F172A', textAlign: 'center', marginBottom: 8 },
  messageScroll: { alignSelf: 'stretch', flexGrow: 0 },
  message: { fontSize: 15, lineHeight: 22, color: '#475569', textAlign: 'center' },
  buttons: { alignSelf: 'stretch', marginTop: 20, gap: 10 },
  button: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 10 },
  buttonText: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  pressed: { opacity: 0.8 },
});

import { Alert as NativeAlert, AlertButton, AlertOptions } from 'react-native';

export type AppAlertRequest = { title: string; message?: string; buttons: AlertButton[]; options?: AlertOptions };
export type AlertTone = 'success' | 'warning' | 'error' | 'info';
let present: ((request: AppAlertRequest) => void) | undefined;

export function installAlertPresenter(presenter: (request: AppAlertRequest) => void) {
  present = presenter;
  return () => { if (present === presenter) present = undefined; };
}

export function alertTone({ title, message, buttons }: AppAlertRequest): AlertTone {
  const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const heading = fold(title);
  if (/pendente|atencao|aviso|invalido|invalida|missing|invalid|warning|denied|permissao|faltam|obrigatorio/.test(heading) ||
      buttons.some(b => b.style === 'destructive' || b.style === 'cancel') || heading.endsWith('?')) return 'warning';
  if (/erro|error|falh|failed|nao foi|nao e possivel|indisponivel|unable|could not/.test(heading)) return 'error';
  if (/sucesso|success|salv[oa]|confirmad[oa]|atualizad[oa]|enviad[oa]|enviado|aceit[oa]|concluid[oa]|cadastrad[oa]|adicionad[oa]|excluid[oa]|recebid[oa]|acompanhad[oa]|sincronizad[oa]/.test(heading)) return 'success';
  if (/nao foi possivel|could not|failed/.test(fold(message || ''))) return 'error';
  return 'info';
}

/** Same calling convention as React Native Alert, with a consistent app-owned presenter. */
export const Alert = {
  alert(...args: Parameters<typeof NativeAlert.alert>) {
    if (!present) { NativeAlert.alert(...args); return; }
    const [title, message, buttons, options] = args;
    present({ title: title ?? "", message: message ?? undefined, buttons: buttons?.length ? buttons : [{ text: 'OK' }], options });
  },
};

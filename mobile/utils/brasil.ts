const currency = new Intl.NumberFormat('pt-BR', {
  style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2,
});
export const brl = (value: number) => currency.format(value).replace(/\s/g, ' ');

// A numeric keypad enters cents. Also accept pasted decimal amounts.
export function maskPrice(raw: string, previous = ''): string {
  const clean = raw.replace(/^R\$\s*/, '').trim();
  if (!clean) return '';
  const editing = previous && (raw.startsWith(previous) || previous.startsWith(raw));
  if (!editing && /^\d{1,3}(?:\.\d{3})+,\d{2}$/.test(clean)) {
    return brl(Number(clean.replace(/\./g, '').replace(',', '.')));
  }
  if (!editing && /^\d+[.,]\d{1,2}$/.test(clean)) return brl(Number(clean.replace(',', '.')));
  if (!editing && !/^\d+$/.test(clean)) return raw;
  const digits = clean.replace(/\D/g, '');
  if (!digits || (previous === 'R$ 0,00' && raw.length < previous.length)) return '';
  if (digits.length > 12) return previous;
  return brl(Number(digits) / 100);
}

export function priceNumber(value: string): number {
  if (!/^R\$ (?:\d{1,3})(?:\.\d{3})*,\d{2}$/.test(value)) return NaN;
  return Number(value.slice(3).replace(/\./g, '').replace(',', '.'));
}

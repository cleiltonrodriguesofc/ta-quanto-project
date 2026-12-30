/** Same accent/case folding for search and sorting, including offline data. */
export const searchKey = (value?: string | null): string =>
  (value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function matchesSearch(query: string, ...values: (string | null | undefined)[]): boolean {
  const key = searchKey(query);
  return !key || values.some(value => searchKey(value).includes(key));
}

export function compareProducts(a: string, b: string, aBarcode = '', bBarcode = ''): number {
  const left = searchKey(a);
  const right = searchKey(b);
  return left < right ? -1 : left > right ? 1 : aBarcode < bBarcode ? -1 : aBarcode > bBarcode ? 1 : 0;
}

import { compareProducts, matchesSearch } from '../productSearch';

describe('Portuguese product search', () => {
  it('finds names and brands independently of case and accents', () => {
    expect(matchesSearch('ACUCAR', 'Açúcar refinado')).toBe(true);
    expect(matchesSearch('sao', 'Café', 'São João')).toBe(true);
    expect(matchesSearch('cafe', 'CAFÉ')).toBe(true);
    expect(matchesSearch('789', 'Arroz', 'Marca', '789012345')).toBe(true);
    expect(matchesSearch('banana', 'Café')).toBe(false);
  });
  it('sorts names ignoring accents before pagination', () => {
    expect(['Zebra', 'Água', 'Açúcar', 'café'].sort(compareProducts)).toEqual(['Açúcar', 'Água', 'café', 'Zebra']);
  });
});

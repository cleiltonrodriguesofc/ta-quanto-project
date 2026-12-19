import { brl, maskPrice, priceNumber } from '../brasil';

test('formats cents, deletion, paste and storage independently of device locale', () => {
  let value = '';
  for (const digit of '123456') value = maskPrice(value + digit, value);
  expect(value).toBe('R$ 1.234,56');
  expect(priceNumber(value)).toBe(1234.56);
  expect(maskPrice(value.slice(0, -1), value)).toBe('R$ 123,45');
  expect(maskPrice('12,50')).toBe(brl(12.5));
  expect(maskPrice('4.99')).toBe('R$ 4,99');
  expect(priceNumber(maskPrice('-10'))).toBeNaN();
});

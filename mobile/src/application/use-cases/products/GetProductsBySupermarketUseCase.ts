import { inActiveRegion } from '@/utils/region';
import { IPriceRepository } from '@/src/domain/repositories';
import { Price } from '@/src/domain/entities';

export class GetProductsBySupermarketUseCase {
  constructor(
    private readonly remotePrices: IPriceRepository,
    private readonly localPrices: IPriceRepository,
  ) {}

  /** Include prices saved on this device while their upload is pending. */
  async execute(supermarketName: string): Promise<Price[]> {
    const [remote, local] = await Promise.allSettled([
      this.remotePrices.getAll(),
      this.localPrices.getAll(),
    ]);
    if (remote.status === 'rejected' && local.status === 'rejected') throw remote.reason;

    const prices = [
      ...(remote.status === 'fulfilled' ? remote.value : []),
      ...(local.status === 'fulfilled' ? local.value : []),
    ];
    const products = new Map<string, Price>();
    for (const price of prices) {
      if (!inActiveRegion(price) || price.supermarket !== supermarketName) continue;
      const key = price.barcode || price.productName;
      const previous = products.get(key);
      if (!previous || Date.parse(price.timestamp) >= Date.parse(previous.timestamp)) {
        products.set(key, price);
      }
    }
    return [...products.values()];
  }
}

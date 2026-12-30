import { inActiveRegion } from '@/utils/region';
import { ISupermarketRepository } from '@/src/domain/repositories';
import { Supermarket } from '@/src/domain/entities';

export class GetSupermarketsUseCase {
  constructor(
    private remoteSupermarketRepo: ISupermarketRepository,
    private localSupermarketRepo: ISupermarketRepository,
  ) {}

  async execute(): Promise<Supermarket[]> {
    const allLocal = await this.localSupermarketRepo.getAll();
    const local = allLocal.filter(inActiveRegion);
    try {
      const remote = (await this.remoteSupermarketRepo.getAll()).filter(inActiveRegion);
      if (remote.length && this.localSupermarketRepo.saveAll) {
        await this.localSupermarketRepo.saveAll([...allLocal.filter(market => !inActiveRegion(market)), ...remote]).catch(() => {});
      }
      const remoteNames = new Set(remote.map(market => market.name.trim().toLowerCase()));
      return [...remote, ...local.filter(market => !remoteNames.has(market.name.trim().toLowerCase()))];
    } catch (error) {
      console.warn('[GetSupermarketsUseCase] Remote fetch error:', error);
    }
    return local;
  }
}

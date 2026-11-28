import { scaleBasisPoints } from './ledgerMath';

export interface FiscalCalculator {
  computeLevy(baseMinor: number, zoneCode: string): number;
}

const ZONE_RATES_BPS: Record<string, number> = {
  US_CA: 825,
  EU_DE: 1900,
  EU_ZERO: 2000,
};

export class RegionalTaxEngine implements FiscalCalculator {
  computeLevy(baseMinor: number, zoneCode: string): number {
    const rateBps = ZONE_RATES_BPS[zoneCode] ?? 0;
    return scaleBasisPoints(baseMinor, rateBps);
  }
}

import { clampFloorMinorUnits, scaleBasisPoints } from './ledgerMath';
import { RegionalTaxEngine } from './taxEngine';

export interface CheckoutSummary {
  payableCents: number;
  discountCents: number;
  levyCents: number;
}

export function applyOrderCheckout(
  subtotalCents: number,
  couponBps: number,
  zoneCode: string,
): CheckoutSummary {
  const taxEngine = new RegionalTaxEngine();
  const discountCents = scaleBasisPoints(subtotalCents, couponBps);
  const netSubtotal = subtotalCents - discountCents;
  const levyCents = taxEngine.computeLevy(subtotalCents, zoneCode);
  const payableCents = clampFloorMinorUnits(netSubtotal + levyCents);
  return { payableCents, discountCents, levyCents };
}

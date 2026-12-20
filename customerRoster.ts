import type { CustomerType, Order } from './types';

export const CUSTOMER_PORTRAITS: readonly CustomerType[] = ['normal', 'happy', 'blogger', 'grumpy'];

export function getPopularityCap(unavailableDishCount: number): number {
  return Math.max(0, 100 - Math.max(0, unavailableDishCount) * 25);
}

export function getMaxCustomers(popularity: number): number {
  if (popularity >= 76) return 4;
  if (popularity >= 51) return 3;
  if (popularity >= 26) return 2;
  return 1;
}

// Appearance is independent of the customer's tip/patience rules, and stays with the order.
export function chooseCustomerPortrait(present: readonly Order[], random = Math.random): CustomerType {
  const available = CUSTOMER_PORTRAITS.filter(id => !present.some(order => order.portraitId === id));
  if (!available.length) throw new Error('柜台最多容纳四位不同的顾客');
  return available[Math.floor(random() * available.length)];
}

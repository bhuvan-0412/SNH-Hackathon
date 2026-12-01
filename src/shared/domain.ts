export const STAGES = ['Needs', 'Allocate', 'Route', 'Review', 'Dispatch'] as const;
export type Stage = (typeof STAGES)[number];
export const ITEMS = ['water', 'food', 'medical'] as const;
export type Item = (typeof ITEMS)[number];
export const ITEM_NAME: Record<Item, string> = {
  water: 'Water (crates)', food: 'Food packs', medical: 'Medical kits',
};

export interface Shelter { id: string; name: string; people: number; need: Record<Item, number> }
export const SHELTERS: Shelter[] = [
  { id: 's1', name: 'Canal Road School', people: 420, need: { water: 90, food: 140, medical: 12 } },
  { id: 's2', name: 'St. Anne Hall', people: 260, need: { water: 60, food: 90, medical: 8 } },
  { id: 's3', name: 'Market Yard', people: 610, need: { water: 130, food: 200, medical: 18 } },
  { id: 's4', name: 'Riverside Stadium', people: 890, need: { water: 190, food: 300, medical: 25 } },
  { id: 's5', name: 'Hill View College', people: 150, need: { water: 35, food: 50, medical: 5 } },
];
export const DEFAULT_STOCK: Record<Item, number> = { water: 400, food: 650, medical: 60 };

export type Role = 'lead' | 'planner' | 'viewer';
export const canEdit = (role: Role) => role !== 'viewer';

/** Stock left if every shelter received `percent` of its need. Pure, so it can be redone on resume. */
export function whatIfLeft(item: Item, percent: number, stock: number): number {
  return stock - SHELTERS.reduce((sum, s) => sum + Math.ceil((s.need[item] * percent) / 100), 0);
}

// Сам код і координати міст лежать у city.js у корені: його ж бере застосунок
import "../../../city.js";
type City = {
  KM: number; key(s: unknown): string; parts(s: unknown): string[]; name(s: unknown): string; known(s: unknown): boolean;
  near(a: unknown, b: unknown): number | null; list(all: string[]): { k: string; name: string; n: number; big: boolean; around: boolean }[];
};
export const { KM, key, parts, name, known, near, list } = (globalThis as unknown as { CITY: City }).CITY;

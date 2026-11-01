import { describe, expect, it } from "vitest";
import { initialKeys, keyBetween } from "../src/fractional.js";

describe("fractional keys", () => {
  it("is strictly between its neighbours", () => {
    expect(keyBetween(null, null) > "").toBe(true);
    const a = keyBetween(null, null);
    const b = keyBetween(a, null);
    const m = keyBetween(a, b);
    expect(a < m && m < b).toBe(true);
    const top = keyBetween(null, a);
    expect(top < a).toBe(true);
  });

  it("survives 1,000 inserts at the same spot without collisions or disorder", () => {
    // worst case: always insert right after the first card
    const keys = initialKeys(2);
    for (let i = 0; i < 1000; i++) keys.splice(1, 0, keyBetween(keys[0]!, keys[1]!));
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(keys);
    expect(Math.max(...keys.map((k) => k.length))).toBeLessThan(200);
  });

  it("random inserts keep a consistent order (property test)", () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const keys: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const at = Math.floor(rnd() * (keys.length + 1));
      keys.splice(at, 0, keyBetween(keys[at - 1] ?? null, keys[at] ?? null));
    }
    expect([...keys].sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => !k.endsWith("0"))).toBe(true);
  });

  it("rejects bad input", () => {
    expect(() => keyBetween("b", "a")).toThrow();
    expect(() => keyBetween("a0", null)).toThrow();
  });
});

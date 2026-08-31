import { describe, expect, it } from "vitest";
import {
  asStringArray,
  extractJson,
  firstBalancedSpan,
  isPopulatedObject,
  JsonParseError,
  stripTrailingCommas,
  toBoundedNumber,
} from "@/lib/json";

describe("extractJson", () => {
  it("parses plain JSON", () => {
    expect(extractJson<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });

  it("unwraps a ```json fence", () => {
    const raw = '```json\n{"questions":[{"q":"x"}]}\n```';
    expect(extractJson<{ questions: unknown[] }>(raw).questions).toHaveLength(1);
  });

  it("recovers JSON wrapped in prose", () => {
    const raw = 'Sure! Here is the object you asked for:\n{"atsScore": 72}\nHope that helps.';
    expect(extractJson<{ atsScore: number }>(raw).atsScore).toBe(72);
  });

  it("handles nested objects and arrays inside strings", () => {
    const raw = 'noise {"summary":"he said } and { ok","list":[1,2]} noise';
    expect(extractJson<{ summary: string; list: number[] }>(raw).list).toEqual([1, 2]);
  });

  it("repairs a trailing comma", () => {
    const raw = '{"a": 1, "b": 2,}';
    expect(extractJson<Record<string, number>>(raw)).toEqual({ a: 1, b: 2 });
  });

  it("parses a top-level array", () => {
    expect(extractJson<number[]>("[1,2,3]")).toEqual([1, 2, 3]);
  });

  it("throws a JsonParseError carrying the raw output", () => {
    expect(() => extractJson("this is not json at all")).toThrow(JsonParseError);
    try {
      extractJson("nope");
    } catch (err) {
      expect((err as JsonParseError).raw).toBe("nope");
    }
  });

  it("throws on empty input", () => {
    expect(() => extractJson("   ")).toThrow();
  });
});

describe("firstBalancedSpan", () => {
  it("ignores braces inside string literals", () => {
    expect(firstBalancedSpan('a {"k":"}"} b')).toBe('{"k":"}"}');
  });

  it("ignores escaped quotes", () => {
    expect(firstBalancedSpan('{"k":"a\\"b"}')).toBe('{"k":"a\\"b"}');
  });

  it("returns null when there is no span", () => {
    expect(firstBalancedSpan("nothing here")).toBeNull();
  });
});

describe("stripTrailingCommas", () => {
  it("removes commas before } and ]", () => {
    expect(stripTrailingCommas('{"a":[1,2,],}')).toBe('{"a":[1,2]}');
  });
});

describe("coercion helpers", () => {
  it("asStringArray drops non-strings and caps the length", () => {
    expect(asStringArray(["a", 1, "  ", "b"], 1)).toEqual(["a"]);
    expect(asStringArray("not an array")).toEqual([]);
  });

  it("toBoundedNumber clamps, coerces strings and falls back", () => {
    expect(toBoundedNumber("7.5", 0, 10, 5)).toBe(7.5);
    expect(toBoundedNumber(99, 0, 10, 5)).toBe(10);
    expect(toBoundedNumber(-3, 0, 10, 5)).toBe(0);
    expect(toBoundedNumber("abc", 0, 10, 5)).toBe(5);
    expect(toBoundedNumber(undefined, 0, 10, 5)).toBe(5);
  });

  it("isPopulatedObject rejects arrays and empties", () => {
    expect(isPopulatedObject({ a: 1 })).toBe(true);
    expect(isPopulatedObject({})).toBe(false);
    expect(isPopulatedObject([])).toBe(false);
    expect(isPopulatedObject(null)).toBe(false);
  });
});

import { SEED_INGREDIENTS } from "./seed";
import type { Ingredient, PriceInfo, Recipe, RecipeItem } from "./types";

const seedByName = new Map(SEED_INGREDIENTS.map((i) => [i.name, i]));

/**
 * 価格の優先順位: 選択中の店舗価格 > ingredientsテーブル > 平均価格（概算）
 */
export function resolvePrice(
  name: string,
  storePrices: Ingredient[],
  baseIngredients: Ingredient[],
): PriceInfo {
  const store = storePrices.find((i) => i.name === name);
  const base = baseIngredients.find((i) => i.name === name);
  const hit = store ?? base;
  if (hit) {
    const price =
      hit.is_on_sale && hit.sale_price != null ? hit.sale_price : hit.normal_price;
    return {
      price,
      unit: hit.unit,
      category: hit.category,
      isSale: hit.is_on_sale && hit.sale_price != null,
      estimated: false,
      updatedAt: hit.updated_at ?? null,
    };
  }
  const seed = seedByName.get(name);
  if (seed) {
    return {
      price: seed.normal_price,
      unit: seed.unit,
      category: seed.category,
      isSale: false,
      estimated: true,
      updatedAt: null,
    };
  }
  // 未知の食材はざっくり150円として概算
  return {
    price: 150,
    unit: "1個",
    category: "その他",
    isSale: false,
    estimated: true,
    updatedAt: null,
  };
}

/** 価格単位とレシピ分量の単位をそろえて金額を出す */
export function itemCost(item: RecipeItem, info: PriceInfo): number {
  const { amount, unit } = item;
  const pu = info.unit;
  if (pu === unit) return Math.round(info.price * amount);
  if (pu === "100g" && unit === "g") return Math.round((info.price * amount) / 100);
  if (pu === "100g" && unit === "kg") return Math.round(info.price * amount * 10);
  if (pu === "1kg" && unit === "g") return Math.round((info.price * amount) / 1000);
  // 「1個」「1本」などの価格単位に対して分量が同じ数え方の場合
  const puSuffix = pu.replace(/^[0-9/]+/, "");
  if (puSuffix && puSuffix === unit) {
    const denom = pu.startsWith("1/") ? 1 / Number(pu.slice(2).replace(/\D/g, "") || 1) : 1;
    return Math.round(info.price * amount * denom);
  }
  if (unit === "g" && pu.endsWith("g")) {
    const grams = Number(pu.replace(/\D/g, "")) || 100;
    return Math.round((info.price * amount) / grams);
  }
  // 単位が合わないものは分量ぶんとして概算
  return Math.round(info.price * Math.max(amount, 0.5));
}

export type CostBreakdown = {
  total: number;
  estimated: boolean;
  saleCount: number;
  latestUpdatedAt: string | null;
  lines: { item: RecipeItem; cost: number; info: PriceInfo }[];
};

export function recipeCost(
  recipe: Recipe,
  storePrices: Ingredient[],
  baseIngredients: Ingredient[],
  fridgeNames: string[] = [],
): CostBreakdown {
  const lines = recipe.items.map((item) => {
    const info = resolvePrice(item.name, storePrices, baseIngredients);
    const inFridge = fridgeNames.some((f) => f && item.name.includes(f));
    return { item, info, cost: inFridge ? 0 : itemCost(item, info) };
  });
  const updated = lines
    .map((l) => l.info.updatedAt)
    .filter((d): d is string => Boolean(d))
    .sort();
  return {
    total: lines.reduce((s, l) => s + l.cost, 0),
    estimated: lines.some((l) => l.info.estimated),
    saleCount: lines.filter((l) => l.info.isSale).length,
    latestUpdatedAt: updated.length ? updated[updated.length - 1] : null,
    lines,
  };
}

export function parseFridge(text: string): string[] {
  return text
    .split(/[,、\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 材料テキスト（1行1材料: 「鶏もも肉 300g」形式）をパース */
export function parseIngredientLines(text: string): RecipeItem[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^(.+?)\s*([0-9]+(?:\.[0-9]+)?)\s*([^\d\s]+)?$/);
      if (m) {
        return { name: m[1].trim(), amount: Number(m[2]), unit: m[3] ?? "個" };
      }
      return { name: line, amount: 1, unit: "個" };
    });
}

export function formatDate(iso: string | null): string {
  if (!iso) return "未登録（平均価格）";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "未登録（平均価格）";
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}更新`;
}

export function cookpadSearchUrl(title: string): string {
  return `https://cookpad.com/search/${encodeURIComponent(title)}`;
}

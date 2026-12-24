import { SEED_INGREDIENTS } from "./seed";
import type { Ingredient, PriceInfo, Recipe, RecipeItem } from "./types";

const seedByName = new Map(SEED_INGREDIENTS.map((i) => [i.name, i]));

export type StorePriceLevel = {
  /** 平均価格に掛ける係数（1 = 標準） */
  factor: number;
  /** 表示用の目安ラベル */
  label: "安め" | "やや安め" | "標準" | "やや高め" | "高め";
};

/**
 * チェーン名から価格水準の目安を推定する。
 * 実店舗価格ではなく、あくまで平均価格を補正する概算用の係数。
 * 手入力で登録された実価格には掛けない（resolvePrice側で制御）。
 */
const STORE_LEVELS: { keywords: string[]; factor: number; label: StorePriceLevel["label"] }[] = [
  // コンビニ（割高）
  {
    keywords: [
      "セブン-イレブン", "セブンイレブン", "ローソン", "ファミリーマート",
      "ミニストップ", "デイリーヤマザキ", "ニューデイズ", "newdays", "コンビニ",
    ],
    factor: 1.25,
    label: "高め",
  },
  // 高級スーパー
  {
    keywords: [
      "成城石井", "明治屋", "イータリー", "eataly", "紀ノ国屋", "クイーンズ伊勢丹",
      "北野エース", "デパ地下", "伊勢丹", "高島屋", "三越", "松屋銀座",
    ],
    factor: 1.2,
    label: "高め",
  },
  {
    keywords: ["カルディ", "kaldi", "ナチュラルハウス", "ビオセボン", "ライフセントラル"],
    factor: 1.12,
    label: "やや高め",
  },
  // ディスカウント系
  {
    keywords: [
      "業務スーパー", "オーケー", "okストア", "ロピア", "ジェーソン", "ドン・キホーテ",
      "ドンキホーテ", "megaドンキ", "トライアル", "ラ・ムー", "ディオ", "サンディ",
      "コストコ", "costco", "ビッグ・エー", "ビッグエー",
    ],
    factor: 0.87,
    label: "安め",
  },
  {
    keywords: ["まいばすけっと", "マックスバリュ", "万代", "コスモス", "ダイレックス", "ザ・ビッグ"],
    factor: 0.94,
    label: "やや安め",
  },
];

export function storePriceLevel(storeName: string | null | undefined): StorePriceLevel {
  if (!storeName) return { factor: 1, label: "標準" };
  const normalized = storeName.replace(/[\s　]/g, "").toLowerCase();
  for (const level of STORE_LEVELS) {
    if (level.keywords.some((k) => normalized.includes(k.replace(/[\s　]/g, "").toLowerCase()))) {
      return { factor: level.factor, label: level.label };
    }
  }
  // イオン/ライフ/マルエツ/西友/サミット/エコス/マルフジ等の一般系・不明店は標準
  return { factor: 1, label: "標準" };
}

/**
 * 価格の優先順位: 選択中の店舗で手入力した実価格 > 平均価格（概算）
 * 平均価格で補う分だけ、お店の価格水準係数（priceFactor）を掛ける。
 * ingredientsテーブルの価格は店舗を特定しない基準価格なので平均価格側として扱う。
 */
export function resolvePrice(
  name: string,
  storePrices: Ingredient[],
  baseIngredients: Ingredient[],
  priceFactor = 1,
): PriceInfo {
  const store = storePrices.find((i) => i.name === name);
  if (store) {
    // 特売として扱うのは、店舗価格（ingredient_prices）に手入力で
    // is_on_sale と実際の特売価格が登録されている場合だけ。
    // 平均価格・店別係数の概算は特売にしない。
    const isManualSale =
      store.is_on_sale && store.sale_price != null && store.sale_price > 0;
    const price = isManualSale ? (store.sale_price as number) : store.normal_price;
    return {
      price,
      unit: store.unit,
      category: store.category,
      isManualSale,
      estimated: false,
      updatedAt: store.updated_at ?? null,
    };
  }
  const base = baseIngredients.find((i) => i.name === name);
  const seed = seedByName.get(name);
  const avg = base ?? seed;
  if (avg) {
    return {
      price: Math.max(1, Math.round(avg.normal_price * priceFactor)),
      unit: avg.unit,
      category: avg.category,
      isManualSale: false,
      estimated: true,
      updatedAt: base?.updated_at ?? null,
    };
  }
  // 未知の食材はざっくり150円として概算
  return {
    price: Math.max(1, Math.round(150 * priceFactor)),
    unit: "1個",
    category: "その他",
    isManualSale: false,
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
  manualSaleCount: number;
  latestUpdatedAt: string | null;
  lines: { item: RecipeItem; cost: number; info: PriceInfo }[];
};

export function recipeCost(
  recipe: Recipe,
  storePrices: Ingredient[],
  baseIngredients: Ingredient[],
  fridgeNames: string[] = [],
  priceFactor = 1,
): CostBreakdown {
  const lines = recipe.items.map((item) => {
    const info = resolvePrice(item.name, storePrices, baseIngredients, priceFactor);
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
    manualSaleCount: lines.filter((l) => l.info.isManualSale).length,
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

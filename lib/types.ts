export type RecipeItem = { name: string; amount: number; unit: string };

export type Recipe = {
  id: string;
  title: string;
  category: string;
  cook_time: number;
  items: RecipeItem[];
  steps: string[];
  emoji?: string | null;
  source_url?: string | null;
  source_name?: string | null;
  image_url?: string | null;
  servings?: number | null;
  tags?: string[] | null;
  external_id?: string | null;
  created_at?: string;
};

export type Ingredient = {
  id?: string;
  name: string;
  category: string;
  unit: string;
  normal_price: number;
  sale_price: number | null;
  is_on_sale: boolean;
  updated_at?: string | null;
  supermarket_id?: string | null;
};

export type Supermarket = {
  id: string;
  name: string;
  address?: string | null;
  lat?: number | null;
  lon?: number | null;
  osm_id?: string | null;
  distance_m?: number;
  is_favorite?: boolean | null; // よく使うお店（ふたり共通、005_favorite_stores.sql）
  flyer_url?: string | null; // 自分で登録したチラシページのURL
};

export type MealPlan = {
  id: string;
  day_label: string;
  recipe_id: string;
  assignee: string;
  sort_order?: number;
};

export type ShoppingItem = {
  id: string;
  name: string;
  category: string;
  amount_text: string;
  estimated_price: number;
  checked: boolean;
};

export type PriceInfo = {
  price: number;
  unit: string;
  category: string;
  isManualSale: boolean; // true = 店頭で見て手入力した特売価格（概算は含まない）
  estimated: boolean; // true = 店舗価格ではなく平均価格で補完
  updatedAt: string | null;
};

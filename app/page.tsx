'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  Check,
  ChefHat,
  ExternalLink,
  Heart,
  Link2,
  MapPin,
  Plus,
  RefreshCw,
  Share2,
  ShoppingCart,
  Shuffle,
  Sparkles,
  Star,
  Store,
  X,
} from "lucide-react";
import { knownFlyerLinks } from "@/lib/stores";
import { isDemoMode, supabase } from "@/lib/supabase";
import { SEED_INGREDIENTS, SEED_RECIPES } from "@/lib/seed";
import {
  cookpadSearchUrl,
  formatDate,
  itemCost,
  parseFridge,
  parseIngredientLines,
  recipeCost,
  resolvePrice,
  storePriceLevel,
} from "@/lib/planner";
import type {
  Ingredient,
  MealPlan,
  Recipe,
  ShoppingItem,
  Supermarket,
} from "@/lib/types";

type Tab = "candidates" | "plan" | "favorites" | "shop" | "super";
const CATEGORIES = ["すべて", "和食", "中華", "洋食", "リンク"];
const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;

type DemoState = {
  recipes: Recipe[];
  favorites: string[];
  plans: MealPlan[];
  shopping: ShoppingItem[];
  stores: Supermarket[];
  storePrices: Record<string, Ingredient[]>;
  selectedStoreId: string | null;
};

const emptyDemo: DemoState = {
  recipes: [],
  favorites: [],
  plans: [],
  shopping: [],
  stores: [{ id: "demo-store", name: "いつものスーパー" }],
  storePrices: {},
  selectedStoreId: "demo-store",
};

/** 数値入力用: 数字だけ残し、先頭ゼロを落とす（全部消して空欄にもできる） */
const sanitizeDigits = (text: string) => text.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "");

/**
 * 価格の手入力欄。入力中は文字列で保持するので0まで全部消せる。
 * 空欄・未変更のまま離れたら保存せず元に戻す（概算表示を実価格として保存しないため）。
 */
function PriceInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (price: number) => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      value={text}
      onChange={(e) => setText(sanitizeDigits(e.target.value))}
      onBlur={() => {
        const parsed = Number(text);
        if (!text || !Number.isFinite(parsed) || parsed <= 0 || parsed === value) {
          setText(String(value));
          return;
        }
        onCommit(parsed);
      }}
      className="w-16 rounded-lg border border-stone-300 px-2 py-1 text-right text-sm font-semibold"
    />
  );
}

/**
 * iPhone Safari向け「ホーム画面に追加」案内。
 * 既にstandalone（ホーム画面から全画面）で開いているときと、
 * 一度閉じたあとは出さない。iOS以外でも出さない。
 */
function InstallHint() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    try {
      const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent);
      const isStandalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true;
      const dismissed = localStorage.getItem("install-hint-dismissed") === "1";
      if (isIos && !isStandalone && !dismissed) setShow(true);
    } catch {
      // localStorageが使えない環境では案内を出さない
    }
  }, []);
  if (!show) return null;
  return (
    <div className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs leading-relaxed text-emerald-900">
      <Share2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
      <p className="min-w-0 flex-1">
        アプリみたいに使えるよ。Safariの下の
        <span className="font-bold">共有ボタン</span>から
        <span className="font-bold">「ホーム画面に追加」</span>
        を押すと、ホーム画面のアイコンから全画面で開けるよ。
      </p>
      <button
        aria-label="案内を閉じる"
        onClick={() => {
          try {
            localStorage.setItem("install-hint-dismissed", "1");
          } catch {
            // 保存できなくても閉じるだけはする
          }
          setShow(false);
        }}
        className="shrink-0 rounded-full p-1 text-emerald-700"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export default function CoupleMealPlanner() {
  const [tab, setTab] = useState<Tab>("candidates");
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(isDemoMode);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [notice, setNotice] = useState("");

  const [dbRecipes, setDbRecipes] = useState<Recipe[]>([]);
  const [baseIngredients, setBaseIngredients] = useState<Ingredient[]>([]);
  const [stores, setStores] = useState<Supermarket[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [storePrices, setStorePrices] = useState<Ingredient[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [plans, setPlans] = useState<MealPlan[]>([]);
  const [shopping, setShopping] = useState<ShoppingItem[]>([]);
  const demoRef = useRef<DemoState>(emptyDemo);

  // 入力中は文字列で保持（0まで全部消して打ち直せるように）。空欄は0円扱い
  const [budgetText, setBudgetText] = useState("3000");
  const budget = Number(budgetText) || 0;
  const [days, setDays] = useState(3);
  const [fridge, setFridge] = useState("");
  const [category, setCategory] = useState("すべて");
  const [maxTime, setMaxTime] = useState(60);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const [draftPlan, setDraftPlan] = useState<Recipe[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // 「この日だけ入れ替え」で自分で選ぶための画面
  const [swapIndex, setSwapIndex] = useState<number | null>(null);
  const [swapQuery, setSwapQuery] = useState("");
  const [swapCategory, setSwapCategory] = useState("すべて");
  const [swapFavOnly, setSwapFavOnly] = useState(false);

  const [linkUrl, setLinkUrl] = useState("");
  const [linkDraft, setLinkDraft] = useState<{
    title: string;
    source_url: string;
    source_name: string;
    image_url: string | null;
    cook_time: number;
    ingredientText: string;
    note: string;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const [nearby, setNearby] = useState<Supermarket[]>([]);
  const [locating, setLocating] = useState(false);
  const [newStoreName, setNewStoreName] = useState("");
  const [toast, setToast] = useState("");

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2600);
  };

  // ---------- デモモード（環境変数なし） ----------
  const saveDemo = useCallback((patch: Partial<DemoState>) => {
    demoRef.current = { ...demoRef.current, ...patch };
    try {
      localStorage.setItem("meal-planner-demo", JSON.stringify(demoRef.current));
    } catch {}
  }, []);

  const loadDemo = useCallback(() => {
    try {
      const raw = localStorage.getItem("meal-planner-demo");
      if (raw) demoRef.current = { ...emptyDemo, ...JSON.parse(raw) };
    } catch {}
    const d = demoRef.current;
    setDbRecipes(d.recipes);
    setFavorites(d.favorites);
    setPlans(d.plans);
    setShopping(d.shopping);
    setStores(d.stores);
    setSelectedStoreId(d.selectedStoreId);
    setStorePrices(d.selectedStoreId ? d.storePrices[d.selectedStoreId] ?? [] : []);
  }, []);

  // ---------- Supabase ----------
  const fetchAll = useCallback(async () => {
    if (!supabase) return;
    const [recipes, ingredients, supermarkets, favs, mealPlans, shoppingItems, settings] =
      await Promise.all([
        supabase.from("recipes").select("*"),
        supabase.from("ingredients").select("*"),
        supabase.from("supermarkets").select("*").order("created_at"),
        supabase.from("favorite_recipes").select("recipe_id"),
        supabase.from("meal_plans").select("*").order("sort_order"),
        supabase.from("shopping_items").select("*").order("created_at"),
        supabase.from("app_settings").select("*").eq("id", 1).maybeSingle(),
      ]);
    if (recipes.data) setDbRecipes(recipes.data as Recipe[]);
    if (ingredients.data) setBaseIngredients(ingredients.data as Ingredient[]);
    if (supermarkets.data) setStores(supermarkets.data as Supermarket[]);
    if (favs.data) setFavorites(favs.data.map((f: { recipe_id: string }) => f.recipe_id));
    if (mealPlans.data) setPlans(mealPlans.data as MealPlan[]);
    if (shoppingItems.data) setShopping(shoppingItems.data as ShoppingItem[]);
    const selected = settings.data?.selected_supermarket_id as string | undefined;
    if (selected) setSelectedStoreId(selected);
    else if (supermarkets.data?.length) setSelectedStoreId(supermarkets.data[0].id);
    if (recipes.error && recipes.error.code !== "PGRST116") {
      setNotice(
        "データを読み込めませんでした。共有メンバーに登録されているか、SQLが適用済みか確認してください。",
      );
    }
  }, []);

  useEffect(() => {
    if (isDemoMode) {
      loadDemo();
      return;
    }
    if (!supabase) return;
    // 前回ログインしたメールを覚えておき、万一セッションが切れても
    // メール入力だけは省けるようにする
    try {
      const lastEmail = localStorage.getItem("futari-gohan-last-email");
      if (lastEmail) setLoginEmail(lastEmail);
    } catch {}
    // セッション確認が終わるまではログイン画面を出さず「読み込み中…」の
    // ままにする（authReady）。保存済みセッションがあれば、そのまま
    // メイン画面に入るので、毎回のログインは不要。
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        setUserEmail(null);
      } else if (session) {
        setUserEmail(session.user.email ?? null);
        fetchAll();
      }
      if (event === "INITIAL_SESSION" || event === "SIGNED_OUT" || session) {
        setAuthReady(true);
      }
    });
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (data.session) {
          setUserEmail(data.session.user.email ?? null);
          fetchAll();
        }
        setAuthReady(true);
      })
      .catch(() => setAuthReady(true));
    // 通信が不安定でセッション確認が長引いても、読み込み表示で
    // 固まらないようにする（後からセッションが届けば自動で入る）
    const fallback = setTimeout(() => setAuthReady(true), 10000);
    // iOSのホーム画面アプリは背面でタイマーが止まり、トークン更新が
    // 遅れることがある。前面に戻るたびに自動更新を起こし直す
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void supabase.auth.startAutoRefresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(fallback);
      document.removeEventListener("visibilitychange", onVisible);
      sub.subscription.unsubscribe();
    };
  }, [fetchAll, loadDemo]);

  // Realtime同期
  useEffect(() => {
    if (!supabase || !userEmail) return;
    const channel = supabase
      .channel("meal-planner-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "meal_plans" }, fetchAll)
      .on("postgres_changes", { event: "*", schema: "public", table: "shopping_items" }, fetchAll)
      .on("postgres_changes", { event: "*", schema: "public", table: "favorite_recipes" }, fetchAll)
      .on("postgres_changes", { event: "*", schema: "public", table: "recipes" }, fetchAll)
      .on("postgres_changes", { event: "*", schema: "public", table: "ingredient_prices" }, () =>
        loadStorePrices(selectedStoreId),
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "supermarkets" }, fetchAll)
      .on("postgres_changes", { event: "*", schema: "public", table: "app_settings" }, fetchAll)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userEmail, fetchAll, selectedStoreId]);

  const loadStorePrices = useCallback(
    async (storeId: string | null) => {
      if (!storeId) {
        setStorePrices([]);
        return;
      }
      if (isDemoMode) {
        setStorePrices(demoRef.current.storePrices[storeId] ?? []);
        return;
      }
      if (!supabase) return;
      const { data } = await supabase
        .from("ingredient_prices")
        .select("*")
        .eq("supermarket_id", storeId);
      if (data) setStorePrices(data as Ingredient[]);
    },
    [],
  );

  useEffect(() => {
    loadStorePrices(selectedStoreId);
  }, [selectedStoreId, loadStorePrices]);

  // ---------- 派生データ ----------
  const allRecipes = useMemo(() => {
    const byTitle = new Map<string, Recipe>();
    for (const r of SEED_RECIPES) byTitle.set(r.title, r);
    for (const r of dbRecipes) {
      const seed = byTitle.get(r.title);
      byTitle.set(r.title, {
        ...r,
        items: r.items ?? [],
        steps: r.steps ?? [],
        image_url: r.image_url || seed?.image_url || null,
        source_url: r.source_url || seed?.source_url || null,
        source_name: r.source_name || seed?.source_name || null,
        emoji: r.emoji || seed?.emoji || null,
      });
    }
    return [...byTitle.values()];
  }, [dbRecipes]);

  const fridgeNames = useMemo(() => parseFridge(fridge), [fridge]);
  const selectedStore = stores.find((s) => s.id === selectedStoreId) ?? null;
  // お店の価格水準（概算用）。手入力の実価格には掛からず、平均価格の補完分だけに効く
  const priceLevel = storePriceLevel(selectedStore?.name);
  const perDayBudget = Math.floor(budget / Math.max(days, 1));

  const costOf = useCallback(
    (recipe: Recipe) =>
      recipeCost(recipe, storePrices, baseIngredients, fridgeNames, priceLevel.factor),
    [storePrices, baseIngredients, fridgeNames, priceLevel.factor],
  );

  // 買い物リストの金額も、選択中のお店・現在の価格で計算し直して表示する
  const shoppingPrice = useCallback(
    (item: ShoppingItem) => {
      const m = item.amount_text.match(/^([0-9]+(?:\.[0-9]+)?)(.+)$/);
      if (!m) return item.estimated_price;
      const info = resolvePrice(item.name, storePrices, baseIngredients, priceLevel.factor);
      return itemCost({ name: item.name, amount: Number(m[1]), unit: m[2] }, info);
    },
    [storePrices, baseIngredients, priceLevel.factor],
  );

  const candidates = useMemo(() => {
    const scored = allRecipes
      .filter((r) => r.items.length > 0) // 材料未入力は予算候補に入れない
      .filter((r) => category === "すべて" || r.category === category)
      .filter((r) => r.cook_time <= maxTime)
      .filter((r) => !onlyFavorites || favorites.includes(r.id) || favorites.includes(`seed:${r.title}`))
      .map((r) => ({ recipe: r, cost: costOf(r) }));
    scored.sort((a, b) => {
      const aIn = a.cost.total <= perDayBudget ? 0 : 1;
      const bIn = b.cost.total <= perDayBudget ? 0 : 1;
      if (aIn !== bIn) return aIn - bIn;
      const aFav = favorites.includes(a.recipe.id) ? 0 : 1;
      const bFav = favorites.includes(b.recipe.id) ? 0 : 1;
      if (aFav !== bFav) return aFav - bFav;
      // 手入力で登録された特売が多い候補を優先（概算は特売に数えない）
      if (b.cost.manualSaleCount !== a.cost.manualSaleCount) return b.cost.manualSaleCount - a.cost.manualSaleCount;
      // シャッフル時は疑似ランダムに並べ替える
      if (shuffleSeed > 0) {
        const ha = Math.sin(shuffleSeed * 997 + a.recipe.title.length * 31 + a.cost.total) ;
        const hb = Math.sin(shuffleSeed * 997 + b.recipe.title.length * 31 + b.cost.total);
        return ha - hb;
      }
      return a.cost.total - b.cost.total;
    });
    return scored;
  }, [allRecipes, category, maxTime, onlyFavorites, favorites, costOf, perDayBudget, shuffleSeed]);

  const wantList = useMemo(
    () => allRecipes.filter((r) => r.items.length === 0),
    [allRecipes],
  );
  const favoriteRecipes = useMemo(
    () =>
      allRecipes.filter(
        (r) => favorites.includes(r.id) || favorites.includes(`seed:${r.title}`),
      ),
    [allRecipes, favorites],
  );
  const draftTotal = draftPlan.reduce((s, r) => s + costOf(r).total, 0);
  const shoppingTotal = shopping.reduce((s, i) => s + shoppingPrice(i), 0);

  // ---------- アクション ----------
  /** seedレシピをDBに登録して実IDを返す（お気に入り・献立保存用） */
  const ensureRecipeId = useCallback(
    async (recipe: Recipe): Promise<string> => {
      if (!recipe.id.startsWith("seed:")) return recipe.id;
      if (isDemoMode) {
        const existing = demoRef.current.recipes.find((r) => r.title === recipe.title);
        if (existing) return existing.id;
        const saved = { ...recipe, id: uid() };
        saveDemo({ recipes: [...demoRef.current.recipes, saved] });
        setDbRecipes(demoRef.current.recipes);
        return saved.id;
      }
      if (!supabase) return recipe.id;
      const { data, error } = await supabase
        .from("recipes")
        .upsert(
          {
            title: recipe.title,
            category: recipe.category,
            cook_time: recipe.cook_time,
            items: recipe.items,
            steps: recipe.steps,
            emoji: recipe.emoji ?? "🍽️",
            image_url: recipe.image_url ?? null,
            servings: recipe.servings ?? 2,
            source_url: recipe.source_url,
            source_name: recipe.source_name,
          },
          { onConflict: "title" },
        )
        .select("id")
        .single();
      if (error || !data) throw new Error(error?.message ?? "レシピ登録に失敗しました");
      await fetchAll();
      return data.id as string;
    },
    [fetchAll, saveDemo],
  );

  const toggleFavorite = async (recipe: Recipe) => {
    try {
      const isFav = favorites.includes(recipe.id) || favorites.includes(`seed:${recipe.title}`);
      if (isDemoMode) {
        const id = await ensureRecipeId(recipe);
        const next = isFav
          ? favorites.filter((f) => f !== id && f !== recipe.id && f !== `seed:${recipe.title}`)
          : [...favorites, id];
        setFavorites(next);
        saveDemo({ favorites: next });
        return;
      }
      if (!supabase) return;
      const id = await ensureRecipeId(recipe);
      if (isFav) {
        await supabase.from("favorite_recipes").delete().eq("recipe_id", id);
        setFavorites((prev) => prev.filter((f) => f !== id));
      } else {
        await supabase
          .from("favorite_recipes")
          .upsert({ recipe_id: id, created_by: userEmail }, { onConflict: "recipe_id" });
        setFavorites((prev) => [...prev, id]);
      }
      showToast(isFav ? "お気に入りから外したよ" : "ふたりのお気に入りに保存したよ ❤️");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "保存できなかったよ");
    }
  };

  const generateDraft = () => {
    const pool = candidates.map((c) => c.recipe);
    if (pool.length === 0) {
      showToast("候補がないよ。条件をゆるめてみてね");
      return;
    }
    const picked: Recipe[] = [];
    let total = 0;
    const usedCategories = new Set<string>();
    // 予算内でジャンルが偏らないように貪欲に選ぶ
    const sorted = [...pool].sort((a, b) => costOf(a).total - costOf(b).total);
    for (let d = 0; d < days; d++) {
      const options = sorted.filter(
        (r) => !picked.some((p) => p.title === r.title) && total + costOf(r).total <= budget,
      );
      const fresh = options.find((r) => !usedCategories.has(r.category));
      const pick = fresh ?? options[0] ?? sorted[d % sorted.length];
      picked.push(pick);
      usedCategories.add(pick.category);
      total += costOf(pick).total;
    }
    setDraftPlan(picked);
    setTab("plan");
  };

  const shuffleDraft = () => {
    setShuffleSeed((s) => s + 1);
    const pool = candidates.map((c) => c.recipe);
    if (!pool.length) return;
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    const picked: Recipe[] = [];
    let total = 0;
    for (const r of shuffled) {
      if (picked.length >= days) break;
      if (total + costOf(r).total <= budget || picked.length === 0) {
        picked.push(r);
        total += costOf(r).total;
      }
    }
    while (picked.length < days) picked.push(shuffled[picked.length % shuffled.length]);
    setDraftPlan(picked);
  };

  // 入れ替え候補は候補タブの絞り込み（ジャンル・時間・お気に入り）に引きずられない。
  // 全レシピ（基本＋お気に入り＋リンク追加）から、予算内を先に・お気に入りを優先して並べる。
  // 予算オーバーも隠さず「予算オーバー」表示で出す。
  const swapOptions = useMemo(() => {
    if (swapIndex === null) return [];
    const q = swapQuery.trim();
    const isFav = (r: Recipe) =>
      favorites.includes(r.id) || favorites.includes(`seed:${r.title}`);
    return allRecipes
      .filter((r) => swapCategory === "すべて" || r.category === swapCategory)
      .filter((r) => !swapFavOnly || isFav(r))
      .filter(
        (r) =>
          !q ||
          r.title.includes(q) ||
          r.category.includes(q) ||
          r.items.some((item) => item.name.includes(q)),
      )
      .map((r) => ({ recipe: r, cost: costOf(r), fav: isFav(r) }))
      .sort((a, b) => {
        // 材料未入力（作りたいリスト）は最後
        const aNoItems = a.recipe.items.length === 0 ? 1 : 0;
        const bNoItems = b.recipe.items.length === 0 ? 1 : 0;
        if (aNoItems !== bNoItems) return aNoItems - bNoItems;
        if (a.fav !== b.fav) return a.fav ? -1 : 1;
        const aIn = a.cost.total <= perDayBudget ? 0 : 1;
        const bIn = b.cost.total <= perDayBudget ? 0 : 1;
        if (aIn !== bIn) return aIn - bIn;
        return a.cost.total - b.cost.total;
      });
  }, [swapIndex, swapQuery, swapCategory, swapFavOnly, allRecipes, favorites, costOf, perDayBudget]);

  const openSwap = (index: number) => {
    setSwapQuery("");
    setSwapCategory("すべて");
    setSwapFavOnly(false);
    setSwapIndex(index);
  };

  const pickForDay = (recipe: Recipe) => {
    if (swapIndex === null) return;
    setDraftPlan((prev) => prev.map((r, i) => (i === swapIndex ? recipe : r)));
    setSwapIndex(null);
    showToast(`${swapIndex + 1}日目を「${recipe.title}」にしたよ`);
  };

  /** おまかせ入れ替え: 全レシピからランダムに（予算内を優先、他の日・今の料理は除く） */
  const randomSwapDay = (index: number) => {
    const current = draftPlan[index];
    const pool = allRecipes.filter(
      (r) =>
        r.items.length > 0 &&
        r.title !== current?.title &&
        !draftPlan.some((p, i) => i !== index && p.title === r.title),
    );
    if (!pool.length) return;
    const inBudget = pool.filter((r) => costOf(r).total <= perDayBudget);
    const from = inBudget.length ? inBudget : pool;
    const next = from[Math.floor(Math.random() * from.length)];
    setDraftPlan((prev) => prev.map((r, i) => (i === index ? next : r)));
  };

  const chooseForPlan = (recipe: Recipe) => {
    setDraftPlan((prev) => {
      if (prev.length < days) return [...prev, recipe];
      const next = [...prev];
      next[next.length - 1] = recipe;
      return next;
    });
    showToast(`「${recipe.title}」を献立に入れたよ`);
    setTab("plan");
  };

  const buildShopping = (recipes: Recipe[]): ShoppingItem[] => {
    const map = new Map<string, { amount: number; unit: string; category: string; price: number }>();
    for (const recipe of recipes) {
      for (const line of costOf(recipe).lines) {
        if (line.cost === 0) continue; // 冷蔵庫にあるもの
        const prev = map.get(line.item.name);
        if (prev && prev.unit === line.item.unit) {
          prev.amount += line.item.amount;
          prev.price += line.cost;
        } else if (!prev) {
          map.set(line.item.name, {
            amount: line.item.amount,
            unit: line.item.unit,
            category: line.info.category,
            price: line.cost,
          });
        } else {
          prev.price += line.cost;
        }
      }
    }
    return [...map.entries()].map(([name, v]) => ({
      id: uid(),
      name,
      category: v.category,
      amount_text: `${Math.round(v.amount * 10) / 10}${v.unit}`,
      estimated_price: v.price,
      checked: false,
    }));
  };

  const savePlan = async () => {
    if (!draftPlan.length) return;
    try {
      const items = buildShopping(draftPlan);
      if (isDemoMode) {
        const newPlans: MealPlan[] = [];
        for (let i = 0; i < draftPlan.length; i++) {
          const id = await ensureRecipeId(draftPlan[i]);
          newPlans.push({
            id: uid(),
            day_label: `${i + 1}日目`,
            recipe_id: id,
            assignee: "ふたりで",
            sort_order: i,
          });
        }
        setPlans(newPlans);
        setShopping(items);
        saveDemo({ plans: newPlans, shopping: items });
        showToast("献立と買い物リストを保存したよ");
        setTab("shop");
        return;
      }
      if (!supabase) return;
      const recipeIds: string[] = [];
      for (const r of draftPlan) recipeIds.push(await ensureRecipeId(r));
      await supabase.from("meal_plans").delete().neq("id", "00000000-0000-0000-0000-000000000000");
      await supabase.from("shopping_items").delete().neq("id", "00000000-0000-0000-0000-000000000000");
      await supabase.from("meal_plans").insert(
        recipeIds.map((recipe_id, i) => ({
          day_label: `${i + 1}日目`,
          recipe_id,
          assignee: "ふたりで",
          sort_order: i,
        })),
      );
      if (items.length) {
        await supabase.from("shopping_items").insert(
          items.map(({ name, category, amount_text, estimated_price, checked }) => ({
            name,
            category,
            amount_text,
            estimated_price,
            checked,
          })),
        );
      }
      await fetchAll();
      showToast("献立と買い物リストを共有したよ");
      setTab("shop");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "保存できなかったよ");
    }
  };

  const toggleShopping = async (item: ShoppingItem) => {
    const next = shopping.map((i) => (i.id === item.id ? { ...i, checked: !i.checked } : i));
    setShopping(next);
    if (isDemoMode) saveDemo({ shopping: next });
    else if (supabase)
      await supabase.from("shopping_items").update({ checked: !item.checked }).eq("id", item.id);
  };

  const setAllShopping = async (checked: boolean) => {
    const next = shopping.map((i) => ({ ...i, checked }));
    setShopping(next);
    if (isDemoMode) saveDemo({ shopping: next });
    else if (supabase)
      await supabase
        .from("shopping_items")
        .update({ checked })
        .neq("id", "00000000-0000-0000-0000-000000000000");
  };

  const copyForLine = async () => {
    const planLines = plans.map((p) => {
      const rec = allRecipes.find((r) => r.id === p.recipe_id);
      return `・${p.day_label}：${rec?.title ?? "未定"}`;
    });
    const shopLines = shopping
      .filter((i) => !i.checked)
      .map((i) => `□ ${i.name}（${i.amount_text} / 約${shoppingPrice(i)}円）`);
    const text = [
      `🍚 献立プラン（${selectedStore?.name ?? "いつものスーパー"}）`,
      ...planLines,
      "",
      `🛒 買い物リスト（合計目安：約${shoppingTotal.toLocaleString()}円）`,
      ...(shopLines.length ? shopLines : ["すべて購入済み！"]),
    ].join("\n");
    try {
      if (navigator.share) await navigator.share({ text });
      else await navigator.clipboard.writeText(text);
      showToast("LINE用にコピーしたよ");
    } catch {}
  };

  // ---------- リンク追加 ----------
  const importLink = async () => {
    if (!linkUrl.trim()) return;
    setImporting(true);
    try {
      const res = await fetch("/api/import-recipe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: linkUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "取り込めなかったよ");
      setLinkDraft({
        title: data.title,
        source_url: data.source_url,
        source_name: data.source_name,
        image_url: data.image_url,
        cook_time: data.cook_time ?? 20,
        ingredientText: (data.ingredient_lines ?? []).join("\n"),
        note: data.note ?? "",
      });
    } catch (e) {
      showToast(e instanceof Error ? e.message : "取り込めなかったよ");
    } finally {
      setImporting(false);
    }
  };

  const saveLinkRecipe = async () => {
    if (!linkDraft) return;
    const items = parseIngredientLines(linkDraft.ingredientText);
    const recipe: Recipe = {
      id: uid(),
      title: linkDraft.title.trim() || "リンクのレシピ",
      category: "リンク",
      cook_time: linkDraft.cook_time,
      items,
      steps: [],
      emoji: "🔗",
      servings: 2,
      source_url: linkDraft.source_url,
      source_name: linkDraft.source_name,
      image_url: linkDraft.image_url,
    };
    try {
      if (isDemoMode) {
        const recipes = [...demoRef.current.recipes, recipe];
        saveDemo({ recipes });
        setDbRecipes(recipes);
      } else if (supabase) {
        const { error } = await supabase.from("recipes").upsert(
          {
            title: recipe.title,
            category: recipe.category,
            cook_time: recipe.cook_time,
            items: recipe.items,
            steps: recipe.steps,
            emoji: recipe.emoji,
            servings: 2,
            source_url: recipe.source_url,
            source_name: recipe.source_name,
            image_url: recipe.image_url,
          },
          { onConflict: "title" },
        );
        if (error) throw new Error(error.message);
        await fetchAll();
      }
      setLinkDraft(null);
      setLinkUrl("");
      showToast(
        items.length
          ? "レシピを追加したよ。候補にも出るよ"
          : "作りたいリストに追加したよ。材料を入れると候補にも出るよ",
      );
      setTab("favorites");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "保存できなかったよ");
    }
  };

  // ---------- スーパー・価格 ----------
  const findNearby = () => {
    if (!navigator.geolocation) {
      showToast("位置情報が使えないみたい");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch(
            `/api/nearby-stores?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}`,
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok)
            throw new Error(
              data.error ??
                "お店の検索に失敗したよ。少し待ってからもう一度試してね",
            );
          setNearby(
            (data.stores ?? []).map((s: Supermarket & { osm_id: string }) => ({
              ...s,
              id: `osm:${s.osm_id}`,
            })),
          );
          if (!data.stores?.length) showToast("近くにスーパーが見つからなかったよ");
        } catch (e) {
          showToast(e instanceof Error ? e.message : "取得できなかったよ");
        } finally {
          setLocating(false);
        }
      },
      (err) => {
        setLocating(false);
        showToast(
          err.code === err.PERMISSION_DENIED
            ? "位置情報が許可されてないよ。iPhoneの設定で許可してね"
            : err.code === err.TIMEOUT
              ? "位置情報の取得に時間がかかってるよ。もう一度試してね"
              : "今いる場所が分からなかったよ。もう一度試してね",
        );
      },
      { timeout: 10000 },
    );
  };

  /** 店を supermarkets に登録して返す（既にあればそれを使う）。基準スーパーは変えない */
  const ensureStore = async (store: Supermarket): Promise<Supermarket | null> => {
    if (isDemoMode) {
      const exists = demoRef.current.stores.find(
        (s) => s.id === store.id || (store.osm_id && s.osm_id === store.osm_id),
      );
      if (exists) return exists;
      const saved = { ...store, id: uid() };
      const storesNext = [...demoRef.current.stores, saved];
      saveDemo({ stores: storesNext });
      setStores(storesNext);
      return saved;
    }
    if (!supabase) return null;
    const existing = stores.find(
      (s) => s.id === store.id || (store.osm_id && s.osm_id === store.osm_id),
    );
    if (existing) return existing;
    const { data, error } = await supabase
      .from("supermarkets")
      .insert({
        name: store.name,
        address: store.address ?? null,
        lat: store.lat ?? null,
        lon: store.lon ?? null,
        osm_id: store.osm_id ?? null,
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data as Supermarket;
  };

  const selectStore = async (store: Supermarket) => {
    try {
      const saved = await ensureStore(store);
      if (!saved) return;
      if (isDemoMode) {
        saveDemo({ selectedStoreId: saved.id });
        setSelectedStoreId(saved.id);
      } else if (supabase) {
        await supabase
          .from("app_settings")
          .upsert({ id: 1, supermarket_name: saved.name, selected_supermarket_id: saved.id });
        setSelectedStoreId(saved.id);
        await fetchAll();
      }
      showToast(`基準スーパーを${saved.name}にしたよ`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "店を選べなかったよ");
    }
  };

  const isMissingColumnError = (message: string) =>
    /is_favorite|flyer_url|column|schema cache/i.test(message);

  /** よく使うお店の登録/解除（ふたり共通）。近くの店・手入力の店どちらでも可 */
  const toggleFavoriteStore = async (store: Supermarket) => {
    try {
      const saved = await ensureStore(store);
      if (!saved) return;
      const next = !saved.is_favorite;
      if (isDemoMode) {
        const storesNext = demoRef.current.stores.map((s) =>
          s.id === saved.id ? { ...s, is_favorite: next } : s,
        );
        saveDemo({ stores: storesNext });
        setStores(storesNext);
      } else if (supabase) {
        const { error } = await supabase
          .from("supermarkets")
          .update({ is_favorite: next })
          .eq("id", saved.id);
        if (error) {
          throw new Error(
            isMissingColumnError(error.message)
              ? "よく使うお店の保存にはSQL（005_favorite_stores.sql）の適用がいるよ"
              : error.message,
          );
        }
        await fetchAll();
      }
      showToast(next ? `${saved.name}をよく使うお店に入れたよ` : `${saved.name}をよく使うお店から外したよ`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "登録できなかったよ");
    }
  };

  /** チラシページのURLを自分で登録する（公式/トクバイ等のリンク） */
  const editFlyerUrl = async (store: Supermarket) => {
    const input = window.prompt(
      `${store.name}のチラシページのURLを貼ってね（空にすると消えるよ）`,
      store.flyer_url ?? "",
    );
    if (input == null) return;
    const url = input.trim();
    if (url && !/^https?:\/\//.test(url)) {
      showToast("URLは https:// から始まる形で入れてね");
      return;
    }
    try {
      if (isDemoMode) {
        const storesNext = demoRef.current.stores.map((s) =>
          s.id === store.id ? { ...s, flyer_url: url || null } : s,
        );
        saveDemo({ stores: storesNext });
        setStores(storesNext);
      } else if (supabase) {
        const { error } = await supabase
          .from("supermarkets")
          .update({ flyer_url: url || null })
          .eq("id", store.id);
        if (error) {
          throw new Error(
            isMissingColumnError(error.message)
              ? "チラシURLの保存にはSQL（005_favorite_stores.sql）の適用がいるよ"
              : error.message,
          );
        }
        await fetchAll();
      }
      showToast(url ? "チラシのリンクを登録したよ" : "チラシのリンクを消したよ");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "保存できなかったよ");
    }
  };

  const favoriteStores = stores.filter((s) => s.is_favorite);
  const flyerLinksOf = (store: Supermarket) => [
    ...(store.flyer_url ? [{ label: "登録したチラシ", url: store.flyer_url }] : []),
    ...knownFlyerLinks(store).filter((l) => l.url !== store.flyer_url),
  ];

  const updatePrice = async (ing: Ingredient, patch: Partial<Ingredient>) => {
    if (!selectedStoreId) return;
    // 店舗価格が未登録の食材は、平均価格（シード/基準価格）の特売フラグや
    // 特売価格を引き継がない。特売は手入力で明示されたときだけ付ける。
    const current =
      storePrices.find((p) => p.name === ing.name) ??
      ({
        ...ing,
        sale_price: null,
        is_on_sale: false,
        supermarket_id: selectedStoreId,
      } as Ingredient);
    const next: Ingredient = {
      ...current,
      ...patch,
      supermarket_id: selectedStoreId,
      updated_at: new Date().toISOString(),
    };
    const nextList = [
      ...storePrices.filter((p) => p.name !== ing.name),
      next,
    ];
    setStorePrices(nextList);
    if (isDemoMode) {
      saveDemo({
        storePrices: { ...demoRef.current.storePrices, [selectedStoreId]: nextList },
      });
      return;
    }
    if (!supabase) return;
    await supabase.from("ingredient_prices").upsert(
      {
        supermarket_id: selectedStoreId,
        name: next.name,
        category: next.category,
        unit: next.unit,
        normal_price: next.normal_price,
        sale_price: next.sale_price,
        is_on_sale: next.is_on_sale,
        updated_at: next.updated_at,
      },
      { onConflict: "supermarket_id,name" },
    );
  };

  /**
   * 特売の手入力。平均価格から割引価格を自動で作ったりはしない。
   * 店頭で見た実際の特売価格を入力したときだけ特売として登録する。
   */
  const toggleManualSale = (ing: Ingredient) => {
    const manual = storePrices.find((p) => p.name === ing.name);
    if (manual?.is_on_sale) {
      updatePrice(ing, { is_on_sale: false, sale_price: null });
      return;
    }
    let normalPrice = manual?.normal_price;
    if (normalPrice == null) {
      const normalInput = window.prompt(
        `${ing.name}の通常価格を店頭で見た値段で入力してね（${ing.unit}あたり・円）`,
      );
      if (normalInput == null) return;
      normalPrice = Number(normalInput.replace(/[^0-9]/g, ""));
      if (!Number.isFinite(normalPrice) || normalPrice <= 0) {
        showToast("通常価格を数字で入れてね");
        return;
      }
    }
    const saleInput = window.prompt(
      `${ing.name}の特売価格を店頭で見た値段で入力してね（${ing.unit}あたり・円）`,
    );
    if (saleInput == null) return;
    const salePrice = Number(saleInput.replace(/[^0-9]/g, ""));
    if (!Number.isFinite(salePrice) || salePrice <= 0) {
      showToast("特売価格を数字で入れてね");
      return;
    }
    if (salePrice >= normalPrice) {
      showToast("特売価格は通常価格より安い値段を入れてね");
      return;
    }
    updatePrice(ing, {
      normal_price: normalPrice,
      sale_price: salePrice,
      is_on_sale: true,
    });
  };

  const priceRows = useMemo(() => {
    const names = new Map<string, Ingredient>();
    for (const i of SEED_INGREDIENTS) names.set(i.name, i);
    for (const i of baseIngredients) names.set(i.name, i);
    for (const i of storePrices) names.set(i.name, i);
    return [...names.values()].sort((a, b) => a.category.localeCompare(b.category, "ja"));
  }, [baseIngredients, storePrices]);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    const email = loginEmail.trim();
    const fn =
      authMode === "login"
        ? supabase.auth.signInWithPassword({ email, password: loginPassword })
        : supabase.auth.signUp({ email, password: loginPassword });
    const { error } = await fn;
    if (error) showToast(error.message);
    else {
      try {
        localStorage.setItem("futari-gohan-last-email", email);
      } catch {}
      showToast(authMode === "login" ? "ログインしたよ" : "登録したよ。確認メールが来たら開いてね");
    }
  };

  // ---------- 表示 ----------
  if (!authReady) {
    // セッション確認中。ログイン画面は出さず、確認できたらそのまま入る
    return (
      <div className="min-h-screen grid place-items-center bg-amber-50 text-stone-500">
        <div className="text-center">
          <div className="text-4xl">🍙</div>
          <p className="mt-2 text-sm">読み込み中…</p>
        </div>
      </div>
    );
  }

  if (!isDemoMode && !userEmail) {
    return (
      <main
        className="min-h-screen bg-gradient-to-b from-amber-50 to-rose-50 px-4 pb-10"
        style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 2.5rem)" }}
      >
        <div className="mx-auto max-w-md rounded-3xl bg-white p-6 shadow-sm border border-amber-100">
          <div className="text-center">
            <div className="text-5xl">🍚</div>
            <h1 className="mt-2 text-xl font-bold text-stone-800">ふたりごはんプランナー</h1>
            <p className="mt-1 text-sm text-stone-500">
              ふたりで同じ献立と買い物リストを共有しよう
            </p>
          </div>
          <form onSubmit={handleAuth} className="mt-6 space-y-3">
            <input
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="メールアドレス"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              className="w-full rounded-xl border border-stone-300 px-3 py-2.5"
            />
            <input
              type="password"
              required
              autoComplete={authMode === "login" ? "current-password" : "new-password"}
              placeholder="パスワード"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              className="w-full rounded-xl border border-stone-300 px-3 py-2.5"
            />
            <button className="w-full rounded-xl bg-emerald-600 py-3 font-bold text-white">
              {authMode === "login" ? "ログイン" : "新規登録"}
            </button>
          </form>
          <button
            onClick={() => setAuthMode(authMode === "login" ? "signup" : "login")}
            className="mt-3 w-full text-center text-sm text-emerald-700 underline"
          >
            {authMode === "login" ? "はじめての人はこちら（新規登録）" : "ログインはこちら"}
          </button>
          <p className="mt-4 text-xs leading-relaxed text-stone-400">
            共有できるのは、登録された2人のアカウントだけだよ。
            一度ログインすれば、この端末では次回から自動で開くよ（毎回のログインはいらないよ）。
            Safariとホーム画面のアプリは保存場所が別々なので、それぞれで一度ずつログインしてね。
          </p>
          {toast && <p className="mt-3 rounded-xl bg-stone-800 px-3 py-2 text-center text-sm text-white">{toast}</p>}
        </div>
        <div className="mx-auto mt-4 max-w-md">
          <InstallHint />
        </div>
      </main>
    );
  }

  const renderRecipeCard = (recipe: Recipe, opts?: { inPlan?: boolean }) => {
    const cost = costOf(recipe);
    const isFav = favorites.includes(recipe.id) || favorites.includes(`seed:${recipe.title}`);
    const expanded = expandedId === recipe.id;
    const inBudget = cost.total <= perDayBudget;
    return (
      <article
        key={recipe.id}
        className="rounded-3xl border border-amber-100 bg-white p-4 shadow-sm"
      >
        <div className="flex items-start gap-3">
          <div className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-amber-100 to-rose-100 text-3xl">
            {recipe.emoji ?? "🍽️"}
            {recipe.image_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={recipe.image_url}
                alt=""
                loading="lazy"
                className="absolute inset-0 h-full w-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
              />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold leading-snug text-stone-800">{recipe.title}</h3>
              <button
                aria-label="お気に入り"
                onClick={() => toggleFavorite(recipe)}
                className={`shrink-0 rounded-full p-1.5 ${isFav ? "text-rose-500" : "text-stone-300"}`}
              >
                <Heart className="h-6 w-6" fill={isFav ? "currentColor" : "none"} />
              </button>
            </div>
            <p className="mt-0.5 text-xs text-stone-500">
              {recipe.category} ・ {recipe.cook_time}分 ・ 2人分
              {recipe.source_name ? ` ・ ${recipe.source_name}` : ""}
            </p>
            {recipe.items.length > 0 ? (
              <p className="mt-1.5">
                <span className="text-lg font-extrabold text-emerald-700">
                  約{cost.total.toLocaleString()}円
                </span>
                <span
                  className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                    inBudget ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-600"
                  }`}
                >
                  {inBudget ? "1日予算内" : "1日予算オーバー"}
                </span>
                {cost.manualSaleCount > 0 && (
                  <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                    手入力の特売{cost.manualSaleCount}品
                  </span>
                )}
              </p>
            ) : (
              <p className="mt-1.5 text-sm font-bold text-amber-600">
                材料未入力（作りたいリスト）
              </p>
            )}
            <p className="text-[11px] text-stone-400">
              {cost.estimated
                ? `平均価格の概算（${selectedStore?.name ?? "いつものスーパー"}は${priceLevel.label}のお店として計算）`
                : `${selectedStore?.name ?? "いつものスーパー"}で手入力した価格`}
              {" ・ "}
              {formatDate(cost.latestUpdatedAt)}
            </p>
          </div>
        </div>

        {expanded && recipe.items.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-2xl bg-amber-50 p-3 text-sm">
            {cost.lines.map((line, i) => (
              <li key={i} className="flex justify-between">
                <span>
                  {line.item.name} {line.item.amount}
                  {line.item.unit}
                  {line.info.isManualSale && <span className="ml-1 text-xs font-bold text-amber-600">手入力の特売</span>}
                  {line.info.estimated && <span className="ml-1 text-xs text-stone-400">概算</span>}
                </span>
                <span className="font-semibold">{line.cost}円</span>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {!opts?.inPlan && recipe.items.length > 0 && (
            <button
              onClick={() => chooseForPlan(recipe)}
              className="rounded-full bg-emerald-600 px-3.5 py-1.5 text-sm font-bold text-white"
            >
              これにする
            </button>
          )}
          {recipe.items.length > 0 && (
            <button
              onClick={() => setExpandedId(expanded ? null : recipe.id)}
              className="rounded-full border border-stone-200 px-3.5 py-1.5 text-sm font-semibold text-stone-600"
            >
              {expanded ? "材料を閉じる" : "材料と内訳"}
            </button>
          )}
          {recipe.source_url ? (
            <a
              href={recipe.source_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-stone-200 px-3.5 py-1.5 text-sm font-semibold text-stone-600"
            >
              元のレシピ <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : (
            <a
              href={cookpadSearchUrl(recipe.title)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-stone-200 px-3.5 py-1.5 text-sm font-semibold text-stone-600"
            >
              クックパッドで見る <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </article>
    );
  };

  const linkForm = (
    <section className="rounded-3xl border border-amber-100 bg-white p-4 shadow-sm">
      <h2 className="flex items-center gap-1.5 font-bold text-stone-700">
        <Link2 className="h-4 w-4 text-emerald-600" /> リンクからレシピ追加
      </h2>
      <p className="mt-1 text-xs text-stone-500">
        クックパッドやレシピサイト、InstagramリールのURLを貼ってね。材料が取れるサイトは自動で入るよ。
      </p>
      <div className="mt-3 flex gap-2">
        <input
          value={linkUrl}
          onChange={(e) => setLinkUrl(e.target.value)}
          placeholder="https://…"
          inputMode="url"
          className="min-w-0 flex-1 rounded-xl border border-stone-300 px-3 py-2 text-sm"
        />
        <button
          onClick={importLink}
          disabled={importing}
          className="shrink-0 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {importing ? "取り込み中…" : "取り込む"}
        </button>
      </div>
      {linkDraft && (
        <div className="mt-3 space-y-2 rounded-2xl bg-amber-50 p-3">
          {linkDraft.note && <p className="text-xs text-stone-500">{linkDraft.note}</p>}
          <input
            value={linkDraft.title}
            onChange={(e) => setLinkDraft({ ...linkDraft, title: e.target.value })}
            placeholder="料理名"
            className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
          />
          <textarea
            value={linkDraft.ingredientText}
            onChange={(e) => setLinkDraft({ ...linkDraft, ingredientText: e.target.value })}
            placeholder={"材料（1行に1つ）\n例：鶏もも肉 300g\n玉ねぎ 1個"}
            rows={4}
            className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <button
              onClick={saveLinkRecipe}
              className="flex-1 rounded-xl bg-rose-500 py-2.5 text-sm font-bold text-white"
            >
              保存する
            </button>
            <button
              onClick={() => setLinkDraft(null)}
              className="rounded-xl border border-stone-300 px-4 py-2.5 text-sm font-semibold text-stone-600"
            >
              やめる
            </button>
          </div>
        </div>
      )}
    </section>
  );

  return (
    <div className="safe-bottom-page min-h-screen bg-gradient-to-b from-amber-50 to-rose-50 text-stone-800">
      <div className="mx-auto max-w-md">
        <header className="safe-top sticky top-0 z-10 bg-emerald-600 px-3 pb-2 text-white shadow">
          <div className="flex items-center justify-between gap-2">
            <h1 className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-base font-bold leading-none">
              <ChefHat className="h-5 w-5 shrink-0" />
              ふたりごはんプランナー
            </h1>
            <span
              className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-emerald-700 px-2 py-0.5 text-[11px] leading-none"
              title={isDemoMode ? "デモモード" : "リアルタイム同期中"}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${isDemoMode ? "bg-amber-300" : "bg-emerald-300"}`}
              />
              {isDemoMode ? "デモ" : "同期中"}
            </span>
          </div>
          <button
            onClick={() => setTab("super")}
            className="mt-1.5 flex w-full items-center gap-1.5 rounded-lg bg-emerald-700/60 px-2.5 py-1 text-left text-xs leading-none"
          >
            <Store className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              基準スーパー：
              <span className="font-semibold underline">{selectedStore?.name ?? "未選択"}</span>
            </span>
            <span className="shrink-0 text-[11px] text-emerald-100">変更 ›</span>
          </button>
          {isDemoMode && (
            <p className="mt-1 text-[10px] leading-tight text-emerald-100">
              Supabase未接続のため、この端末だけに保存されるデモ表示だよ
            </p>
          )}
          {notice && (
            <p className="mt-1.5 rounded-lg bg-rose-500/90 px-2.5 py-1.5 text-[11px] leading-snug">
              {notice}
            </p>
          )}
        </header>

        <main className="space-y-4 p-4">
          <InstallHint />
          {tab === "candidates" && (
            <>
              <section className="rounded-3xl border border-amber-100 bg-white p-4 shadow-sm">
                <h2 className="flex items-center gap-1.5 font-bold text-stone-700">
                  <Sparkles className="h-4 w-4 text-amber-500" /> 予算で献立候補を探す
                </h2>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-xs text-stone-500">予算（円）</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="3000"
                      value={budgetText}
                      onChange={(e) => setBudgetText(sanitizeDigits(e.target.value))}
                      className="w-full rounded-xl border border-stone-300 px-3 py-2 text-lg font-bold text-emerald-700"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs text-stone-500">何日分？（2人分）</span>
                    <select
                      value={days}
                      onChange={(e) => setDays(Number(e.target.value))}
                      className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 font-semibold"
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                        <option key={d} value={d}>
                          {d}日分
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="mt-2 text-xs text-stone-500">
                  1日あたり約{perDayBudget.toLocaleString()}円で探すよ
                </p>
                <input
                  value={fridge}
                  onChange={(e) => setFridge(e.target.value)}
                  placeholder="冷蔵庫にある食材（例：玉ねぎ、卵）"
                  className="mt-2 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
                />
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {CATEGORIES.map((c) => (
                    <button
                      key={c}
                      onClick={() => setCategory(c)}
                      className={`rounded-full px-3 py-1 text-xs font-bold ${
                        category === c ? "bg-emerald-600 text-white" : "bg-stone-100 text-stone-600"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                  <button
                    onClick={() => setOnlyFavorites((v) => !v)}
                    className={`rounded-full px-3 py-1 text-xs font-bold ${
                      onlyFavorites ? "bg-rose-500 text-white" : "bg-stone-100 text-stone-600"
                    }`}
                  >
                    ❤️ お気に入りだけ
                  </button>
                  <select
                    value={maxTime}
                    onChange={(e) => setMaxTime(Number(e.target.value))}
                    className="rounded-full bg-stone-100 px-2 py-1 text-xs font-bold text-stone-600"
                  >
                    <option value={15}>15分以内</option>
                    <option value={30}>30分以内</option>
                    <option value={60}>時間は気にしない</option>
                  </select>
                </div>
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={generateDraft}
                    className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 font-bold text-white shadow"
                  >
                    <Sparkles className="h-4 w-4" /> {days}日分の献立を作る
                  </button>
                  <button
                    onClick={() => setShuffleSeed((s) => s + 1)}
                    className="flex items-center gap-1 rounded-xl border border-stone-200 px-3 py-3 text-sm font-bold text-stone-600"
                  >
                    <Shuffle className="h-4 w-4" /> シャッフル
                  </button>
                </div>
              </section>

              <p className="text-sm font-bold text-stone-600">
                候補 {candidates.length}品（予算内を先に表示）
              </p>
              {candidates.map(({ recipe }) => renderRecipeCard(recipe))}
              {candidates.length === 0 && (
                <p className="rounded-3xl border border-dashed bg-white py-8 text-center text-sm text-stone-400">
                  候補がないよ。予算や条件をゆるめてみてね
                </p>
              )}
              {linkForm}
            </>
          )}

          {tab === "plan" && (
            <>
              <section className="rounded-3xl border border-amber-100 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="font-bold text-stone-700">献立プラン（{days}日分・2人分）</h2>
                  <span className="text-sm font-bold text-emerald-700">
                    約{draftTotal.toLocaleString()}円
                  </span>
                </div>
                <div className="mt-2 h-3 overflow-hidden rounded-full bg-stone-100">
                  <div
                    className={`h-full rounded-full ${draftTotal <= budget ? "bg-emerald-500" : "bg-rose-500"}`}
                    style={{ width: `${Math.min(100, budget ? (draftTotal / budget) * 100 : 0)}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-stone-500">
                  予算{budget.toLocaleString()}円
                  {draftTotal <= budget
                    ? ` ・ あと約${(budget - draftTotal).toLocaleString()}円使えるよ`
                    : ` ・ 約${(draftTotal - budget).toLocaleString()}円オーバー`}
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={generateDraft}
                    className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white"
                  >
                    自動で作る
                  </button>
                  <button
                    onClick={shuffleDraft}
                    className="flex items-center gap-1 rounded-xl border border-stone-200 px-3 py-2.5 text-sm font-bold text-stone-600"
                  >
                    <Shuffle className="h-4 w-4" /> シャッフル
                  </button>
                </div>
              </section>

              {draftPlan.length === 0 && plans.length === 0 && (
                <p className="rounded-3xl border border-dashed bg-white py-8 text-center text-sm text-stone-400">
                  候補タブから「これにする」を押すか、自動で作ってね
                </p>
              )}
              {draftPlan.map((recipe, i) => (
                <div key={`${recipe.title}-${i}`}>
                  <div className="mb-1 flex items-center justify-between px-1">
                    <span className="text-xs font-bold text-emerald-700">
                      {i + 1}日目
                    </span>
                    <span className="flex items-center gap-2">
                      <button
                        onClick={() => openSwap(i)}
                        className="flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white"
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> この日だけ入れ替え
                      </button>
                      <button
                        onClick={() => randomSwapDay(i)}
                        className="flex items-center gap-1 text-xs font-bold text-stone-500"
                      >
                        <Shuffle className="h-3.5 w-3.5" /> おまかせ
                      </button>
                    </span>
                  </div>
                  {renderRecipeCard(recipe, { inPlan: true })}
                </div>
              ))}
              {draftPlan.length > 0 && (
                <button
                  onClick={savePlan}
                  className="w-full rounded-2xl bg-rose-500 py-3.5 font-bold text-white shadow"
                >
                  この献立と買い物リストをふたりで共有する
                </button>
              )}

              {plans.length > 0 && (
                <section className="rounded-3xl border border-amber-100 bg-white p-4 shadow-sm">
                  <h3 className="font-bold text-stone-700">共有中の献立</h3>
                  <ul className="mt-2 space-y-1.5 text-sm">
                    {plans.map((p) => {
                      const rec = allRecipes.find((r) => r.id === p.recipe_id);
                      return (
                        <li key={p.id} className="flex justify-between">
                          <span>
                            {p.day_label}：{rec?.title ?? "未定"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </>
          )}

          {tab === "favorites" && (
            <>
              <h2 className="px-1 font-bold text-stone-700">❤️ ふたりのお気に入り</h2>
              {favoriteRecipes.length === 0 && (
                <p className="rounded-3xl border border-dashed bg-white py-8 text-center text-sm text-stone-400">
                  候補カードのハートを押すと、ここに保存されるよ
                </p>
              )}
              {favoriteRecipes.map((r) => renderRecipeCard(r))}
              <h2 className="px-1 pt-2 font-bold text-stone-700">🔖 作りたいリスト（材料未入力）</h2>
              {wantList.length === 0 && (
                <p className="rounded-3xl border border-dashed bg-white py-6 text-center text-sm text-stone-400">
                  リンクを追加すると、ここにたまるよ
                </p>
              )}
              {wantList.map((r) => renderRecipeCard(r))}
              {linkForm}
            </>
          )}

          {tab === "shop" && (
            <>
              <section className="flex items-center justify-between rounded-3xl border border-amber-100 bg-white p-4 shadow-sm">
                <div>
                  <p className="text-xs text-stone-500">
                    {selectedStore?.name ?? "いつものスーパー"} 買い物目安
                  </p>
                  <p className="text-2xl font-extrabold text-emerald-700">
                    約{shoppingTotal.toLocaleString()}
                    <span className="text-sm font-normal">円</span>
                  </p>
                  <p className="text-[11px] text-stone-400">
                    未購入 約
                    {shopping
                      .filter((i) => !i.checked)
                      .reduce((s, i) => s + shoppingPrice(i), 0)
                      .toLocaleString()}
                    円
                  </p>
                </div>
                <button
                  onClick={copyForLine}
                  className="flex items-center gap-1.5 rounded-xl bg-[#06C755] px-3.5 py-2.5 text-xs font-bold text-white shadow-sm"
                >
                  <Share2 className="h-4 w-4" /> LINE用にコピー
                </button>
              </section>
              <div className="flex gap-2">
                <button
                  onClick={() => setAllShopping(true)}
                  className="flex-1 rounded-xl border border-stone-200 bg-white py-2 text-sm font-bold text-stone-600"
                >
                  全部購入済みにする
                </button>
                <button
                  onClick={() => setAllShopping(false)}
                  className="flex-1 rounded-xl border border-stone-200 bg-white py-2 text-sm font-bold text-stone-600"
                >
                  チェックを全部外す
                </button>
              </div>
              {[...new Set(shopping.map((i) => i.category))].map((cat) => (
                <section key={cat} className="overflow-hidden rounded-3xl border border-amber-100 bg-white shadow-sm">
                  <h3 className="bg-amber-50 px-4 py-2 text-xs font-bold text-stone-500">{cat}</h3>
                  <div className="divide-y">
                    {shopping
                      .filter((i) => i.category === cat)
                      .map((item) => (
                        <button
                          key={item.id}
                          onClick={() => toggleShopping(item)}
                          className="flex w-full items-center justify-between p-3.5 text-left"
                        >
                          <span className="flex items-center gap-3">
                            <span
                              className={`grid h-6 w-6 place-items-center rounded-full border-2 ${
                                item.checked
                                  ? "border-emerald-500 bg-emerald-500 text-white"
                                  : "border-stone-300 text-transparent"
                              }`}
                            >
                              <Check className="h-4 w-4" />
                            </span>
                            <span>
                              <span className={`block font-bold ${item.checked ? "text-stone-400 line-through" : ""}`}>
                                {item.name}
                              </span>
                              <span className="block text-xs text-stone-400">{item.amount_text}</span>
                            </span>
                          </span>
                          <span className="text-sm font-semibold text-stone-600">
                            約{shoppingPrice(item)}円
                          </span>
                        </button>
                      ))}
                  </div>
                </section>
              ))}
              {shopping.length === 0 && (
                <p className="rounded-3xl border border-dashed bg-white py-8 text-center text-sm text-stone-400">
                  買い物リストはまだ空だよ。献立を共有すると作られるよ
                </p>
              )}
            </>
          )}

          {tab === "super" && (
            <>
              <section className="rounded-3xl border border-amber-100 bg-white p-4 shadow-sm">
                <h2 className="flex items-center gap-1.5 font-bold text-stone-700">
                  <Star className="h-4 w-4 text-amber-500" /> よく使うお店
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-stone-500">
                  ふたり共通で登録できるよ。チラシは公式ページやトクバイへのリンクで、
                  価格は自動では取ってきてないよ。チラシを見ながら、下の価格欄に
                  本物の値段を手入力してね。
                </p>
                {favoriteStores.length === 0 ? (
                  <p className="mt-3 rounded-2xl border border-dashed border-stone-200 px-3 py-3 text-xs text-stone-400">
                    まだ無いよ。下の近くのスーパーや登録済みのお店の☆を押すと入るよ。
                    魚力みたいに検索に出ないお店は、店名を手入力して追加してから☆を押してね。
                  </p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {favoriteStores.map((s) => (
                      <div key={s.id} className="rounded-2xl border border-stone-200 px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-bold">{s.name}</span>
                            {s.address && (
                              <span className="block truncate text-xs text-stone-400">{s.address}</span>
                            )}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <button
                              onClick={() => selectStore(s)}
                              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                                s.id === selectedStoreId
                                  ? "bg-emerald-600 text-white"
                                  : "bg-stone-100 text-stone-600"
                              }`}
                            >
                              {s.id === selectedStoreId ? "基準のお店" : "基準にする"}
                            </button>
                            <button
                              onClick={() => toggleFavoriteStore(s)}
                              aria-label={`${s.name}をよく使うお店から外す`}
                              className="rounded-lg bg-amber-100 p-1.5 text-amber-600"
                            >
                              <Star className="h-4 w-4 fill-current" />
                            </button>
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {flyerLinksOf(s).map((l) => (
                            <a
                              key={l.url}
                              href={l.url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700"
                            >
                              <ExternalLink className="h-3 w-3" /> {l.label}
                            </a>
                          ))}
                          <button
                            onClick={() => editFlyerUrl(s)}
                            className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-bold text-stone-500"
                          >
                            チラシURLを登録
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-3xl border border-amber-100 bg-white p-4 shadow-sm">
                <h2 className="flex items-center gap-1.5 font-bold text-stone-700">
                  <MapPin className="h-4 w-4 text-emerald-600" /> 近くのスーパー
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-stone-500">
                  位置情報から近くの店を最大6件出すよ。お店を選ぶと、チェーンの価格水準
                  （安め／標準／高め）で概算が変わるよ。実店舗の価格そのものではないので、
                  店頭で見た価格は下で手入力してね（手入力した価格が優先されるよ）。
                </p>
                <button
                  onClick={findNearby}
                  disabled={locating}
                  className="mt-3 w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                >
                  {locating ? "探してるよ…" : "近くのスーパーを探す"}
                </button>
                <div className="mt-3 space-y-2">
                  {nearby.map((s) => {
                    const registered = stores.find((r) => s.osm_id && r.osm_id === s.osm_id);
                    return (
                      <div
                        key={s.id}
                        className="flex w-full items-center justify-between gap-2 rounded-2xl border border-stone-200 px-3 py-2.5"
                      >
                        <button onClick={() => selectStore(s)} className="min-w-0 flex-1 text-left">
                          <span className="block truncate text-sm font-bold">{s.name}</span>
                          <span className="block truncate text-xs text-stone-400">{s.address}</span>
                        </button>
                        <span className="shrink-0 text-xs font-bold text-emerald-700">
                          {s.distance_m != null ? `約${s.distance_m}m` : ""}
                        </span>
                        <button
                          onClick={() => toggleFavoriteStore(registered ?? s)}
                          aria-label={`${s.name}をよく使うお店に登録`}
                          className={`shrink-0 rounded-lg p-1.5 ${
                            registered?.is_favorite
                              ? "bg-amber-100 text-amber-600"
                              : "bg-stone-100 text-stone-400"
                          }`}
                        >
                          <Star className={`h-4 w-4 ${registered?.is_favorite ? "fill-current" : ""}`} />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 flex gap-2">
                  <input
                    value={newStoreName}
                    onChange={(e) => setNewStoreName(e.target.value)}
                    placeholder="店名を手入力"
                    className="min-w-0 flex-1 rounded-xl border border-stone-300 px-3 py-2 text-sm"
                  />
                  <button
                    onClick={() => {
                      if (!newStoreName.trim()) return;
                      selectStore({ id: uid(), name: newStoreName.trim() });
                      setNewStoreName("");
                    }}
                    className="flex shrink-0 items-center gap-1 rounded-xl border border-stone-200 px-3 py-2 text-sm font-bold text-stone-600"
                  >
                    <Plus className="h-4 w-4" /> 追加
                  </button>
                </div>
                {stores.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {stores.map((s) => (
                      <span key={s.id} className="flex items-center gap-0.5">
                        <button
                          onClick={() => selectStore(s)}
                          className={`rounded-full px-3 py-1 text-xs font-bold ${
                            s.id === selectedStoreId
                              ? "bg-emerald-600 text-white"
                              : "bg-stone-100 text-stone-600"
                          }`}
                        >
                          {s.name}
                        </button>
                        <button
                          onClick={() => toggleFavoriteStore(s)}
                          aria-label={`${s.name}をよく使うお店に登録`}
                          className={`rounded-full p-1 ${
                            s.is_favorite ? "text-amber-500" : "text-stone-300"
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${s.is_favorite ? "fill-current" : ""}`} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-3xl border border-amber-100 bg-white p-4 shadow-sm">
                <h2 className="font-bold text-stone-700">
                  {selectedStore?.name ?? "スーパー"}の価格
                  <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                    {priceLevel.label}のお店（概算）
                  </span>
                </h2>
                {selectedStore && flyerLinksOf(selectedStore).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {flyerLinksOf(selectedStore).map((l) => (
                      <a
                        key={l.url}
                        href={l.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700"
                      >
                        <ExternalLink className="h-3 w-3" /> {l.label}
                      </a>
                    ))}
                  </div>
                )}
                <p className="mt-1 text-xs text-stone-500">
                  チラシを見ながら、価格をタップして本物の値段に直してね。その場で保存されるよ。店頭で特売を見たら
                  「特売を手入力」から実際の特売価格を入れてね。手入力した特売だけ候補で優先されるよ。
                  「概算」と付いた価格は平均価格をお店の水準で調整した目安で、特売ではないよ。
                </p>
                <div className="mt-2 divide-y">
                  {priceRows.map((ing) => {
                    const info = resolvePrice(ing.name, storePrices, baseIngredients, priceLevel.factor);
                    const manual = storePrices.find((p) => p.name === ing.name);
                    const row = manual ?? ing;
                    // 特売表示は手入力で登録された店舗価格だけ（平均価格側のフラグは無視）
                    const isManualSale =
                      !!manual?.is_on_sale &&
                      manual.sale_price != null &&
                      manual.sale_price > 0;
                    return (
                      <div key={ing.name} className="flex items-center justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold">{ing.name}</p>
                          <p className="text-[11px] text-stone-400">
                            {ing.category} / {ing.unit}あたり ・ {formatDate(info.updatedAt)}
                            {info.estimated ? "（概算）" : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <PriceInput
                            // 実価格があればその値、無ければお店の水準で調整した概算を表示
                            value={info.estimated ? info.price : row.normal_price}
                            key={`${ing.name}-${row.normal_price}-${selectedStoreId}-${priceLevel.factor}`}
                            onCommit={(price) => updatePrice(ing, { normal_price: price })}
                          />
                          <span className="text-xs">円</span>
                          <button
                            onClick={() => toggleManualSale(ing)}
                            className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                              isManualSale ? "bg-amber-500 text-white" : "bg-stone-100 text-stone-500"
                            }`}
                          >
                            {isManualSale
                              ? `手入力の特売 ${manual?.sale_price}円`
                              : "特売を手入力"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
              {!isDemoMode && userEmail && (
                <button
                  onClick={() => supabase?.auth.signOut()}
                  className="w-full py-2 text-center text-sm text-stone-400 underline"
                >
                  ログアウト（{userEmail}）
                </button>
              )}
            </>
          )}
        </main>

        {swapIndex !== null && (
          <div className="fixed inset-0 z-30 flex items-end bg-black/40" role="dialog" aria-label="入れ替えを選ぶ">
            <div className="mx-auto flex max-h-[88vh] w-full max-w-md flex-col rounded-t-3xl bg-amber-50 p-4 shadow-xl">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-stone-800">
                  {swapIndex + 1}日目を入れ替える
                </h2>
                <button
                  onClick={() => setSwapIndex(null)}
                  aria-label="閉じる"
                  className="rounded-full bg-white p-1.5 text-stone-500 shadow-sm"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <p className="mt-1 text-xs text-stone-500">
                全{allRecipes.length}品から選べるよ（お気に入り・リンク追加も含む）。予算オーバーも表示するね。
              </p>
              <input
                value={swapQuery}
                onChange={(e) => setSwapQuery(e.target.value)}
                placeholder="料理名・材料で検索（例：鶏、卵、カレー）"
                className="mt-3 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {["すべて", ...Array.from(new Set(allRecipes.map((r) => r.category)))].map((c) => (
                  <button
                    key={c}
                    onClick={() => setSwapCategory(c)}
                    className={`rounded-full px-3 py-1 text-xs font-bold ${
                      swapCategory === c ? "bg-emerald-600 text-white" : "bg-white text-stone-600"
                    }`}
                  >
                    {c}
                  </button>
                ))}
                <button
                  onClick={() => setSwapFavOnly((v) => !v)}
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    swapFavOnly ? "bg-rose-500 text-white" : "bg-white text-stone-600"
                  }`}
                >
                  ❤️ お気に入りだけ
                </button>
              </div>
              <p className="mt-2 text-xs font-bold text-stone-500">{swapOptions.length}品</p>
              <div className="mt-1 flex-1 space-y-2 overflow-y-auto pb-2">
                {swapOptions.map(({ recipe, cost, fav }) => {
                  const isCurrent = draftPlan[swapIndex]?.title === recipe.title;
                  const otherDay = draftPlan.findIndex(
                    (p, i) => i !== swapIndex && p.title === recipe.title,
                  );
                  const inBudget = cost.total <= perDayBudget;
                  return (
                    <div
                      key={recipe.id}
                      className="flex items-center gap-3 rounded-2xl border border-amber-100 bg-white p-3 shadow-sm"
                    >
                      <div className="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-gradient-to-br from-amber-100 to-rose-100 text-2xl">
                        {recipe.emoji ?? "🍽️"}
                        {recipe.image_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={recipe.image_url}
                            alt=""
                            loading="lazy"
                            className="absolute inset-0 h-full w-full object-cover"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-stone-800">
                          {fav && <span className="mr-1 text-rose-500">❤️</span>}
                          {recipe.title}
                        </p>
                        <p className="text-[11px] text-stone-500">
                          {recipe.category} ・ {recipe.cook_time}分
                          {recipe.items.length > 0 ? (
                            <>
                              {" ・ "}約{cost.total.toLocaleString()}円{" "}
                              <span className={inBudget ? "font-bold text-emerald-600" : "font-bold text-rose-500"}>
                                {inBudget ? "予算内" : "予算オーバー"}
                              </span>
                            </>
                          ) : (
                            <span className="font-bold text-amber-600"> ・ 材料未入力</span>
                          )}
                          {otherDay >= 0 && <span> ・ {otherDay + 1}日目と同じ</span>}
                        </p>
                      </div>
                      <button
                        onClick={() => pickForDay(recipe)}
                        disabled={isCurrent}
                        className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${
                          isCurrent
                            ? "bg-stone-100 text-stone-400"
                            : "bg-emerald-600 text-white"
                        }`}
                      >
                        {isCurrent ? "今の料理" : "この日にする"}
                      </button>
                    </div>
                  );
                })}
                {swapOptions.length === 0 && (
                  <p className="rounded-2xl border border-dashed bg-white py-8 text-center text-sm text-stone-400">
                    見つからなかったよ。検索や絞り込みをゆるめてみてね
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div className="safe-bottom-toast fixed left-1/2 z-20 -translate-x-1/2 rounded-full bg-stone-800 px-4 py-2 text-sm text-white shadow">
            {toast}
          </div>
        )}

        <nav className="safe-bottom-nav fixed bottom-0 left-0 right-0 z-10 mx-auto flex max-w-md justify-around border-t border-amber-100 bg-white pt-2">
          {(
            [
              ["candidates", Sparkles, "候補"],
              ["plan", Calendar, "献立"],
              ["favorites", Heart, "お気に入り"],
              ["shop", ShoppingCart, "買い物"],
              ["super", Store, "スーパー"],
            ] as const
          ).map(([key, Icon, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`relative flex flex-col items-center px-3 text-xs font-bold ${
                tab === key ? "text-emerald-600" : "text-stone-400"
              }`}
            >
              <Icon className="mb-0.5 h-5 w-5" />
              {label}
              {key === "shop" && shopping.some((i) => !i.checked) && (
                <span className="absolute right-1 top-0 grid h-4 w-4 place-items-center rounded-full bg-rose-500 text-[10px] text-white">
                  {shopping.filter((i) => !i.checked).length}
                </span>
              )}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}

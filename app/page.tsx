'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import {
  ShoppingCart,
  Calendar,
  Store,
  Sparkles,
  Check,
  Plus,
  Trash2,
  Share2,
  ChefHat,
  Users,
} from 'lucide-react';

type Ingredient = {
  id: string;
  name: string;
  category: string;
  unit: string;
  normal_price: number;
  sale_price: number | null;
  is_on_sale: boolean;
};

type RecipeItem = {
  name: string;
  amount: number;
  unit: string;
};

type Recipe = {
  id: string;
  title: string;
  category: string;
  cook_time: number;
  items: RecipeItem[];
  steps: string[];
};

type MealPlan = {
  id: string;
  day_label: string;
  recipe_id: string;
  assignee: string;
};

type ShoppingItem = {
  id: string;
  name: string;
  category: string;
  amount_text: string;
  estimated_price: number;
  checked: boolean;
};

const ASSIGNEES = ['私担当', '旦那担当', 'ふたりで'];

export default function CoupleMealPlanner() {
  const [tab, setTab] = useState<'plan' | 'shop' | 'super'>('plan');
  const [supermarketName, setSupermarketName] = useState('いつものスーパー');
  const [editingSuper, setEditingSuper] = useState(false);

  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [mealPlans, setMealPlans] = useState<MealPlan[]>([]);
  const [shoppingItems, setShoppingItems] = useState<ShoppingItem[]>([]);

  // 予算シミュレーター用
  const [budget, setBudget] = useState<number>(2500);
  const [days, setDays] = useState<number>(3);
  const [fridgeMemo, setFridgeMemo] = useState<string>('');
  const [copiedToast, setCopiedToast] = useState(false);

  // 新規食材登録用
  const [newIngName, setNewIngName] = useState('');
  const [newIngCat, setNewIngCat] = useState('野菜・果物');
  const [newIngUnit, setNewIngUnit] = useState('1個');
  const [newIngPrice, setNewIngPrice] = useState('');

  // 初期データ取得＆リアルタイム購読
  useEffect(() => {
    fetchAll();

    const channel = supabase
      .channel('realtime-meal-planner')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, () => fetchSettings())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ingredients' }, () => fetchIngredients())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'recipes' }, () => fetchRecipes())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_plans' }, () => fetchMealPlans())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_items' }, () => fetchShoppingItems())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  async function fetchAll() {
    await Promise.all([
      fetchSettings(),
      fetchIngredients(),
      fetchRecipes(),
      fetchMealPlans(),
      fetchShoppingItems(),
    ]);
  }

  async function fetchSettings() {
    const { data } = await supabase.from('app_settings').select('*').eq('id', 1).single();
    if (data) setSupermarketName(data.supermarket_name);
  }

  async function fetchIngredients() {
    const { data } = await supabase.from('ingredients').select('*').order('category');
    if (data) setIngredients(data);
  }

  async function fetchRecipes() {
    const { data } = await supabase.from('recipes').select('*');
    if (data) setRecipes(data);
  }

  async function fetchMealPlans() {
    const { data } = await supabase.from('meal_plans').select('*').order('created_at');
    if (data) setMealPlans(data);
  }

  async function fetchShoppingItems() {
    const { data } = await supabase.from('shopping_items').select('*').order('created_at');
    if (data) setShoppingItems(data);
  }

  // スーパー名保存
  async function saveSupermarketName() {
    setEditingSuper(false);
    await supabase.from('app_settings').update({ supermarket_name: supermarketName }).eq('id', 1);
  }

  // レシピ1品あたりの概算コスト計算
  const getRecipeCost = (recipe: Recipe) => {
    let total = 0;
    for (const item of recipe.items) {
      if (fridgeMemo && fridgeMemo.includes(item.name)) continue; // 冷蔵庫にある食材は0円扱い
      const ing = ingredients.find((i) => i.name === item.name);
      if (!ing) {
        total += 150;
        continue;
      }
      const unitPrice = ing.is_on_sale && ing.sale_price ? ing.sale_price : ing.normal_price;
      if (ing.unit === '100g' && item.unit === 'g') {
        total += Math.round((unitPrice * item.amount) / 100);
      } else {
        total += Math.round(unitPrice * item.amount);
      }
    }
    return total;
  };

  // 予算から献立＆買い物リストを自動生成してDB保存
  async function generatePlanFromBudget() {
    if (recipes.length === 0) return;

    // コスト順にソートしつつ、特売食材を多く使うものを優先
    const scored = recipes
      .map((r) => ({
        recipe: r,
        cost: getRecipeCost(r),
      }))
      .sort((a, b) => a.cost - b.cost);

    const selected: Recipe[] = [];
    let currentTotal = 0;

    for (let d = 0; d < days; d++) {
      // 予算内に収まる候補から選択（重複をなるべく避ける）
      const candidates = scored.filter(
        (s) => currentTotal + s.cost <= budget && !selected.some((sel) => sel.id === s.recipe.id)
      );
      const pick = candidates.length > 0 ? candidates[d % candidates.length] : scored[d % scored.length];
      selected.push(pick.recipe);
      currentTotal += pick.cost;
    }

    // 既存の献立と買い物リストをリセットして保存
    await supabase.from('meal_plans').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await supabase.from('shopping_items').delete().neq('id', '00000000-0000-0000-0000-000000000000');

    const newPlans = selected.map((rec, idx) => ({
      day_label: `${idx + 1}日目`,
      recipe_id: rec.id,
      assignee: idx % 2 === 0 ? '私担当' : '旦那担当',
    }));
    await supabase.from('meal_plans').insert(newPlans);

    // 食材を合算して買い物リスト生成
    const map = new Map<string, { amount: number; unit: string; category: string; price: number }>();
    for (const rec of selected) {
      for (const item of rec.items) {
        if (fridgeMemo && fridgeMemo.includes(item.name)) continue;
        const ing = ingredients.find((i) => i.name === item.name);
        const unitPrice = ing ? (ing.is_on_sale && ing.sale_price ? ing.sale_price : ing.normal_price) : 150;
        const itemCost =
          ing && ing.unit === '100g' && item.unit === 'g'
            ? Math.round((unitPrice * item.amount) / 100)
            : Math.round(unitPrice * item.amount);

        const prev = map.get(item.name);
        if (prev) {
          prev.amount += item.amount;
          prev.price += itemCost;
        } else {
          map.set(item.name, {
            amount: item.amount,
            unit: item.unit,
            category: ing?.category || 'その他',
            price: itemCost,
          });
        }
      }
    }

    const newShopping = Array.from(map.entries()).map(([name, val]) => ({
      name,
      category: val.category,
      amount_text: `${val.amount}${val.unit}`,
      estimated_price: val.price,
      checked: false,
    }));

    if (newShopping.length > 0) {
      await supabase.from('shopping_items').insert(newShopping);
    }

    await fetchAll();
  }

  // 担当ローテーション
  async function cycleAssignee(plan: MealPlan) {
    const nextIdx = (ASSIGNEES.indexOf(plan.assignee) + 1) % ASSIGNEES.length;
    await supabase.from('meal_plans').update({ assignee: ASSIGNEES[nextIdx] }).eq('id', plan.id);
    fetchMealPlans();
  }

  // 買い物リストチェック切り替え
  async function toggleShoppingCheck(item: ShoppingItem) {
    setShoppingItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, checked: !i.checked } : i)));
    await supabase.from('shopping_items').update({ checked: !item.checked }).eq('id', item.id);
  }

  // 特売フラグ切り替え
  async function toggleSale(ing: Ingredient) {
    await supabase.from('ingredients').update({ is_on_sale: !ing.is_on_sale }).eq('id', ing.id);
    fetchIngredients();
  }

  // 通常価格の更新
  async function updateNormalPrice(ing: Ingredient, price: number) {
    await supabase.from('ingredients').update({ normal_price: price }).eq('id', ing.id);
    fetchIngredients();
  }

  // 新しい食材をスーパーマスタに追加
  async function addIngredient(e: React.FormEvent) {
    e.preventDefault();
    if (!newIngName || !newIngPrice) return;
    await supabase.from('ingredients').insert({
      name: newIngName,
      category: newIngCat,
      unit: newIngUnit,
      normal_price: Number(newIngPrice),
      sale_price: Math.round(Number(newIngPrice) * 0.8),
      is_on_sale: false,
    });
    setNewIngName('');
    setNewIngPrice('');
    fetchIngredients();
  }

  // LINE共有テキストコピー
  function copyForLine() {
    const planLines = mealPlans.map((p) => {
      const rec = recipes.find((r) => r.id === p.recipe_id);
      return `・${p.day_label}：${rec?.title || '未定'}（${p.assignee}）`;
    });
    const shopLines = shoppingItems
      .filter((i) => !i.checked)
      .map((i) => `□ ${i.name}（${i.amount_text} / 約${i.estimated_price}円）`);

    const text = [
      `📅 献立プラン（${supermarketName}）`,
      ...planLines,
      '',
      `🛒 買い物リスト（合計目安：約${totalEstimatedCost.toLocaleString()}円）`,
      ...(shopLines.length > 0 ? shopLines : ['すべて購入済み！']),
    ].join('\n');

    navigator.clipboard.writeText(text);
    setCopiedToast(true);
    setTimeout(() => setCopiedToast(false), 2500);
  }

  const totalEstimatedCost = useMemo(
    () => shoppingItems.reduce((sum, item) => sum + item.estimated_price, 0),
    [shoppingItems]
  );

  return (
    <div className="min-h-screen bg-stone-50 text-stone-800 pb-24 max-w-md mx-auto shadow-sm">
      {/* ヘッダー */}
      <header className="bg-emerald-600 text-white px-4 py-4 sticky top-0 z-10 shadow">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ChefHat className="w-6 h-6" />
            <h1 className="font-bold text-lg">ふたりごはんプランナー</h1>
          </div>
          <span className="text-xs bg-emerald-700 px-2.5 py-1 rounded-full flex items-center gap-1">
            <Users className="w-3.5 h-3.5" /> リアルタイム同期中
          </span>
        </div>

        {/* いつものスーパー設定バー */}
        <div className="mt-2 flex items-center gap-2 text-sm bg-emerald-700/60 px-3 py-1.5 rounded-lg">
          <Store className="w-4 h-4 shrink-0" />
          {editingSuper ? (
            <input
              value={supermarketName}
              onChange={(e) => setSupermarketName(e.target.value)}
              onBlur={saveSupermarketName}
              onKeyDown={(e) => e.key === 'Enter' && saveSupermarketName()}
              autoFocus
              className="bg-white text-stone-900 px-2 py-0.5 rounded text-sm w-full"
            />
          ) : (
            <button onClick={() => setEditingSuper(true)} className="text-left w-full truncate">
              基準スーパー：<span className="font-semibold underline">{supermarketName}</span>（タップで変更）
            </button>
          )}
        </div>
      </header>

      {/* メインコンテンツ */}
      <main className="p-4 space-y-4">
        {tab === 'plan' && (
          <>
            {/* 予算入力カード */}
            <section className="bg-white p-4 rounded-2xl shadow-sm border border-stone-200 space-y-3">
              <h2 className="font-bold text-stone-700 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-500" /> 予算から献立を自動作成
              </h2>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-stone-500 block mb-1">今回の予算（円）</label>
                  <input
                    type="number"
                    step={100}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="w-full border border-stone-300 rounded-xl px-3 py-2 font-bold text-lg text-emerald-700"
                  />
                </div>
                <div>
                  <label className="text-xs text-stone-500 block mb-1">何日分の献立？</label>
                  <select
                    value={days}
                    onChange={(e) => setDays(Number(e.target.value))}
                    className="w-full border border-stone-300 rounded-xl px-3 py-2.5 font-semibold bg-white"
                  >
                    {[1, 2, 3, 4, 5, 7].map((d) => (
                      <option key={d} value={d}>
                        {d}日分（2人前）
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs text-stone-500 block mb-1">冷蔵庫にある食材（予算から除外）</label>
                <input
                  type="text"
                  placeholder="例：玉ねぎ, 卵"
                  value={fridgeMemo}
                  onChange={(e) => setFridgeMemo(e.target.value)}
                  className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm"
                />
              </div>

              <button
                onClick={generatePlanFromBudget}
                className="w-full bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold py-3 rounded-xl shadow transition flex items-center justify-center gap-2"
              >
                <Sparkles className="w-4 h-4" /> {supermarketName}の価格で献立を作る
              </button>
            </section>

            {/* 作成された献立一覧 */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-stone-700">共有中の献立リスト</h3>
                <span className="text-xs font-semibold text-emerald-700 bg-emerald-100 px-2.5 py-1 rounded-full">
                  買い物目安：約{totalEstimatedCost.toLocaleString()}円
                </span>
              </div>

              {mealPlans.length === 0 ? (
                <p className="text-sm text-stone-400 text-center py-8 bg-white rounded-2xl border border-dashed">
                  上のボタンから予算を入れて献立を作成してください
                </p>
              ) : (
                mealPlans.map((plan) => {
                  const recipe = recipes.find((r) => r.id === plan.recipe_id);
                  return (
                    <div
                      key={plan.id}
                      className="bg-white p-3.5 rounded-2xl shadow-sm border border-stone-200 flex items-center justify-between gap-3"
                    >
                      <div>
                        <span className="text-xs font-bold text-emerald-600">{plan.day_label}</span>
                        <h4 className="font-bold text-stone-800">{recipe?.title}</h4>
                        <p className="text-xs text-stone-500 mt-0.5">
                          材料：{recipe?.items.map((i) => `${i.name}(${i.amount}${i.unit})`).join(' / ')}
                        </p>
                      </div>
                      <button
                        onClick={() => cycleAssignee(plan)}
                        className={`shrink-0 text-xs font-bold px-3 py-1.5 rounded-full border ${
                          plan.assignee === '旦那担当'
                            ? 'bg-sky-50 text-sky-700 border-sky-200'
                            : plan.assignee === '私担当'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {plan.assignee}
                      </button>
                    </div>
                  );
                })
              )}
            </section>
          </>
        )}

        {tab === 'shop' && (
          <section className="space-y-3">
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-stone-200 flex items-center justify-between">
              <div>
                <p className="text-xs text-stone-500">{supermarketName} 買い物目安</p>
                <p className="text-2xl font-extrabold text-emerald-700">
                  約 {totalEstimatedCost.toLocaleString()} <span className="text-sm font-normal">円</span>
                </p>
              </div>
              <button
                onClick={copyForLine}
                className="bg-[#06C755] text-white text-xs font-bold px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 shadow-sm"
              >
                <Share2 className="w-4 h-4" /> LINE用にコピー
              </button>
            </div>

            {copiedToast && (
              <div className="bg-stone-800 text-white text-xs text-center py-2 rounded-xl">
                LINE送信用の献立＆買い物リストをコピーしました！
              </div>
            )}

            <div className="bg-white rounded-2xl shadow-sm border border-stone-200 divide-y">
              {shoppingItems.length === 0 ? (
                <p className="text-sm text-stone-400 text-center py-8">買い物リストはまだ空です</p>
              ) : (
                shoppingItems.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => toggleShoppingCheck(item)}
                    className="w-full p-3.5 flex items-center justify-between text-left hover:bg-stone-50 transition"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${
                          item.checked ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-stone-300'
                        }`}
                      >
                        {item.checked && <Check className="w-4 h-4" />}
                      </div>
                      <div>
                        <p className={`font-bold ${item.checked ? 'line-through text-stone-400' : 'text-stone-800'}`}>
                          {item.name}
                        </p>
                        <p className="text-xs text-stone-400">
                          {item.category} ・ {item.amount_text}
                        </p>
                      </div>
                    </div>
                    <span className="text-sm font-semibold text-stone-600">約{item.estimated_price}円</span>
                  </button>
                ))
              )}
            </div>
          </section>
        )}

        {tab === 'super' && (
          <section className="space-y-4">
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-stone-200">
              <h2 className="font-bold text-stone-700 mb-2">{supermarketName}の食材価格マスタ</h2>
              <p className="text-xs text-stone-500 mb-3">
                「特売中」をタップしてONにすると、予算献立の自動計算で優先的に選ばれます。
              </p>

              <div className="divide-y">
                {ingredients.map((ing) => (
                  <div key={ing.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm">{ing.name}</p>
                      <p className="text-xs text-stone-400">
                        {ing.category} / {ing.unit}あたり
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        defaultValue={ing.normal_price}
                        onBlur={(e) => updateNormalPrice(ing, Number(e.target.value))}
                        className="w-16 border border-stone-300 rounded-lg px-2 py-1 text-right text-sm font-semibold"
                      />
                      <span className="text-xs">円</span>
                      <button
                        onClick={() => toggleSale(ing)}
                        className={`text-xs font-bold px-2.5 py-1 rounded-lg ${
                          ing.is_on_sale ? 'bg-amber-500 text-white' : 'bg-stone-100 text-stone-500'
                        }`}
                      >
                        {ing.is_on_sale ? `特売 ${ing.sale_price}円` : '通常'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 食材追加フォーム */}
            <form
              onSubmit={addIngredient}
              className="bg-white p-4 rounded-2xl shadow-sm border border-stone-200 space-y-2.5"
            >
              <h3 className="font-bold text-sm text-stone-700 flex items-center gap-1">
                <Plus className="w-4 h-4" /> よく買う食材を追加
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="食材名（例：にんじん）"
                  value={newIngName}
                  onChange={(e) => setNewIngName(e.target.value)}
                  className="border rounded-xl px-3 py-2 text-sm"
                />
                <select
                  value={newIngCat}
                  onChange={(e) => setNewIngCat(e.target.value)}
                  className="border rounded-xl px-3 py-2 text-sm bg-white"
                >
                  <option>野菜・果物</option>
                  <option>お肉・お魚</option>
                  <option>卵・乳製品・大豆</option>
                  <option>調味料・その他</option>
                </select>
                <input
                  placeholder="単位（例：1本, 100g）"
                  value={newIngUnit}
                  onChange={(e) => setNewIngUnit(e.target.value)}
                  className="border rounded-xl px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  placeholder="目安価格（円）"
                  value={newIngPrice}
                  onChange={(e) => setNewIngPrice(e.target.value)}
                  className="border rounded-xl px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                className="w-full bg-stone-800 text-white text-sm font-bold py-2.5 rounded-xl"
              >
                マスタに追加する
              </button>
            </form>
          </section>
        )}
      </main>

      {/* 下部ナビゲーションバー */}
      <nav className="fixed bottom-0 left-0 right-0 max-w-md mx-auto bg-white border-t border-stone-200 flex justify-around py-2 z-20">
        <button
          onClick={() => setTab('plan')}
          className={`flex flex-col items-center text-xs font-bold px-4 py-1 ${
            tab === 'plan' ? 'text-emerald-600' : 'text-stone-400'
          }`}
        >
          <Calendar className="w-5 h-5 mb-0.5" />
          予算で献立
        </button>
        <button
          onClick={() => setTab('shop')}
          className={`flex flex-col items-center text-xs font-bold px-4 py-1 relative ${
            tab === 'shop' ? 'text-emerald-600' : 'text-stone-400'
          }`}
        >
          <ShoppingCart className="w-5 h-5 mb-0.5" />
          買い物リスト
          {shoppingItems.filter((i) => !i.checked).length > 0 && (
            <span className="absolute top-0 right-2 bg-rose-500 text-white text-[10px] w-4 h-4 rounded-full flex items-center justify-center">
              {shoppingItems.filter((i) => !i.checked).length}
            </span>
          )}
        </button>
        <button
          onClick={() => setTab('super')}
          className={`flex flex-col items-center text-xs font-bold px-4 py-1 ${
            tab === 'super' ? 'text-emerald-600' : 'text-stone-400'
          }`}
        >
          <Store className="w-5 h-5 mb-0.5" />
          スーパー価格
        </button>
      </nav>
    </div>
  );
}

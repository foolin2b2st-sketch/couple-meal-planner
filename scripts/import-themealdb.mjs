#!/usr/bin/env node
/**
 * TheMealDB から週次で最大8品を取り込むスクリプト。
 * GitHub Actions（.github/workflows/weekly-recipes.yml）から実行する。
 *
 * 必要な環境変数（サーバー側シークレット。クライアントには入れない）:
 *   SUPABASE_URL              例: https://hukbkzafokjqegburywz.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY Supabase の service_role キー（秘密鍵）
 *
 * - external_id（themealdb:<id>）と title で重複を除く
 * - 分量が3材料以上パースできる料理だけ取り込む（価格は平均価格で概算される）
 */
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const MAX_NEW = 8;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY が必要です");
  process.exit(1);
}

function parseMeasure(measure) {
  const m = String(measure ?? "").trim().match(/^([0-9]+(?:\.[0-9]+)?)\s*([a-zA-Z]+)?/);
  if (!m) return null;
  const amount = Number(m[1]);
  let unit = (m[2] ?? "個").toLowerCase();
  if (unit === "g" || unit === "gram" || unit === "grams") unit = "g";
  else if (unit === "kg") unit = "kg";
  else if (unit === "ml") unit = "ml";
  else if (["tbsp", "tablespoon", "tablespoons"].includes(unit)) unit = "大さじ";
  else if (["tsp", "teaspoon", "teaspoons"].includes(unit)) unit = "小さじ";
  else if (["cup", "cups"].includes(unit)) unit = "カップ";
  else unit = "個";
  return { amount, unit };
}

async function fetchMeals() {
  // ランダム取得を繰り返して候補を集める（無料APIの範囲で控えめに）
  const meals = new Map();
  for (let i = 0; i < 16 && meals.size < 24; i++) {
    const res = await fetch("https://www.themealdb.com/api/json/v1/1/random.php");
    if (!res.ok) continue;
    const data = await res.json();
    const meal = data.meals?.[0];
    if (meal) meals.set(meal.idMeal, meal);
  }
  return [...meals.values()];
}

function toRecipe(meal) {
  const items = [];
  for (let i = 1; i <= 20; i++) {
    const name = meal[`strIngredient${i}`]?.trim();
    const measure = meal[`strMeasure${i}`];
    if (!name) continue;
    const parsed = parseMeasure(measure);
    if (parsed) items.push({ name, ...parsed });
  }
  if (items.length < 3) return null; // 分量を見積もれないものは候補に入れない
  return {
    title: meal.strMeal,
    category: "洋食",
    cook_time: 30,
    items,
    steps: meal.strInstructions
      ? meal.strInstructions.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 8)
      : [],
    emoji: "🍽️",
    servings: 2,
    source_url: meal.strSource || `https://www.themealdb.com/meal/${meal.idMeal}`,
    source_name: "TheMealDB",
    image_url: meal.strMealThumb || null,
    external_id: `themealdb:${meal.idMeal}`,
  };
}

async function main() {
  const meals = await fetchMeals();
  const recipes = meals.map(toRecipe).filter(Boolean);
  console.log(`候補 ${recipes.length}品`);

  const headers = {
    apikey: SERVICE_KEY,
    authorization: `Bearer ${SERVICE_KEY}`,
    "content-type": "application/json",
    prefer: "resolution=ignore-duplicates,return=representation",
  };

  let added = 0;
  for (const recipe of recipes) {
    if (added >= MAX_NEW) break;
    const res = await fetch(`${SUPABASE_URL}/rest/v1/recipes?on_conflict=external_id`, {
      method: "POST",
      headers,
      body: JSON.stringify(recipe),
    });
    if (!res.ok) {
      console.error(`skip ${recipe.title}: HTTP ${res.status} ${await res.text()}`);
      continue;
    }
    const rows = await res.json();
    if (Array.isArray(rows) && rows.length > 0) {
      added++;
      console.log(`added: ${recipe.title}`);
    } else {
      console.log(`duplicate: ${recipe.title}`);
    }
  }
  console.log(`完了: ${added}品追加（上限${MAX_NEW}品）`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

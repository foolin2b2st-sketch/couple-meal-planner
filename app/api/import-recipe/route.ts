import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * レシピリンク取り込み。
 * - schema.org Recipe JSON-LD があれば材料・人数・時間を抽出
 * - なければ OGP のタイトル/画像だけ拾ってリンクカード化
 * - Instagram等のSNSは埋め込み/リンクカード前提で、材料は手入力に回す
 * SSRF対策: http/httpsのみ、プライベートIP宛てホスト名を拒否、サイズ・時間制限。
 */

function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) return true;
  return false;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function metaContent(html: string, property: string): string | null {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)["']`,
    "i",
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property}["']`,
    "i",
  );
  const m = html.match(re) ?? html.match(re2);
  return m ? decodeEntities(m[1]) : null;
}

function parseDuration(iso: unknown): number | null {
  if (typeof iso !== "string") return null;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}

function findRecipeJsonLd(html: string): Record<string, unknown> | null {
  const blocks = html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const block of blocks) {
    try {
      const data = JSON.parse(block[1].trim());
      const candidates: unknown[] = Array.isArray(data)
        ? data
        : Array.isArray(data?.["@graph"])
          ? data["@graph"]
          : [data];
      for (const c of candidates) {
        if (c && typeof c === "object") {
          const type = (c as Record<string, unknown>)["@type"];
          const types = Array.isArray(type) ? type : [type];
          if (types.includes("Recipe")) return c as Record<string, unknown>;
        }
      }
    } catch {
      // 壊れたJSON-LDは無視
    }
  }
  return null;
}

export async function POST(req: NextRequest) {
  let url: string;
  try {
    const body = await req.json();
    url = String(body?.url ?? "").trim();
  } catch {
    return NextResponse.json({ error: "URLが必要です" }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return NextResponse.json({ error: "URLの形式が正しくありません" }, { status: 400 });
  }
  if (!["http:", "https:"].includes(parsed.protocol) || isPrivateHost(parsed.hostname)) {
    return NextResponse.json({ error: "このURLは取り込めません" }, { status: 400 });
  }

  const host = parsed.hostname.replace(/^www\./, "");
  const isInstagram = host === "instagram.com" || host.endsWith(".instagram.com");
  const isSocial =
    isInstagram || ["tiktok.com", "youtube.com", "youtu.be", "x.com", "twitter.com"].some(
      (d) => host === d || host.endsWith(`.${d}`),
    );

  // SNSは材料を取り込まずリンクカードとして返す（材料は手入力）。
  // ただしリンクプレビュー用に og:image / og:title だけは取りに行く
  // （クローラー向けUAでないと返らないことが多い。取れなければ画像なしで保存）。
  if (isSocial) {
    let ogTitle: string | null = null;
    let ogImage: string | null = null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "user-agent":
            "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
        },
      });
      clearTimeout(timer);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        const html = new TextDecoder("utf-8", { fatal: false }).decode(
          buf.slice(0, 1_500_000),
        );
        ogTitle = metaContent(html, "og:title");
        // ログイン画面に飛ばされたときのタイトルは料理名として使わない
        if (ogTitle && /log ?in|ログイン/i.test(ogTitle)) ogTitle = null;
        ogImage = metaContent(html, "og:image") ?? metaContent(html, "twitter:image");
        if (ogImage) {
          try {
            ogImage = new URL(ogImage, parsed).toString();
          } catch {
            ogImage = null;
          }
        }
      }
    } catch {
      // プレビューが取れなくてもリンクカードとしては保存できる
    }
    return NextResponse.json({
      title: ogTitle?.trim() || (isInstagram ? "Instagramのレシピ" : "SNSのレシピ"),
      source_name: host,
      source_url: parsed.toString(),
      image_url: ogImage,
      cook_time: 20,
      servings: 2,
      ingredient_lines: [],
      kind: "link",
      note: "SNSのリンクはカードとして保存します。料理名と材料を入力すると予算計算や買い物リストにも使えます。",
    });
  }

  let html: string;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(parsed.toString(), {
      signal: controller.signal,
      redirect: "follow",
      headers: { "user-agent": "Mozilla/5.0 (compatible; CoupleMealPlanner/1.0)" },
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    html = new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, 1_500_000));
  } catch {
    return NextResponse.json({
      title: host,
      source_name: host,
      source_url: parsed.toString(),
      image_url: null,
      cook_time: 20,
      servings: 2,
      ingredient_lines: [],
      kind: "link",
      note: "ページを取得できなかったので、リンクカードとして保存します。料理名と材料を入力してください。",
    });
  }

  const recipe = findRecipeJsonLd(html);
  const ogTitle = metaContent(html, "og:title");
  let ogImage = metaContent(html, "og:image") ?? metaContent(html, "twitter:image");
  if (ogImage) {
    try {
      ogImage = new URL(ogImage, parsed).toString();
    } catch {
      ogImage = null;
    }
  }
  const titleTag = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];

  if (recipe) {
    const ingredients = Array.isArray(recipe.recipeIngredient)
      ? recipe.recipeIngredient.map((i) => String(i))
      : [];
    const yieldRaw = Array.isArray(recipe.recipeYield)
      ? recipe.recipeYield[0]
      : recipe.recipeYield;
    const servings = Number(String(yieldRaw ?? "").replace(/\D/g, "")) || 2;
    const imageRaw = Array.isArray(recipe.image) ? recipe.image[0] : recipe.image;
    const image =
      typeof imageRaw === "string"
        ? imageRaw
        : typeof imageRaw === "object" && imageRaw
          ? String((imageRaw as Record<string, unknown>).url ?? "")
          : ogImage;
    return NextResponse.json({
      title: String(recipe.name ?? ogTitle ?? titleTag ?? host).trim(),
      source_name: host,
      source_url: parsed.toString(),
      image_url: image || null,
      cook_time:
        parseDuration(recipe.totalTime) ?? parseDuration(recipe.cookTime) ?? 20,
      servings,
      ingredient_lines: ingredients,
      kind: "recipe",
      note:
        ingredients.length > 0
          ? "材料を自動で取り込みました。分量を確認して保存してください。"
          : "材料が見つからなかったので手入力してください。",
    });
  }

  return NextResponse.json({
    title: decodeEntities(ogTitle ?? titleTag ?? host).trim(),
    source_name: host,
    source_url: parsed.toString(),
    image_url: ogImage,
    cook_time: 20,
    servings: 2,
    ingredient_lines: [],
    kind: "link",
    note: "材料の自動取り込みはできませんでした。料理名と材料を入力すると予算候補に入ります。",
  });
}

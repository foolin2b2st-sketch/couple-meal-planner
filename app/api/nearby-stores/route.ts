import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * 近くのスーパー検索（OpenStreetMap Nominatim）。
 * 以前は Overpass API を使っていたが、応答が15〜20秒かかる/タイムアウトする
 * ことが多く実用にならなかったため、viewbox で範囲を絞った Nominatim 検索に
 * 切り替えた（東京駅付近で約1〜2秒で返る）。
 * iPhoneの位置情報はクライアントで取得し、緯度経度だけをここへ送る。
 * 価格データはOSMにないので、店舗名と場所だけを返し、価格はアプリ内で登録する。
 *
 * Nominatim 利用ポリシー配慮:
 * - アプリ名とURLを含む User-Agent を付ける
 * - 追加検索は1秒以上あけて直列に行う（最大1リクエスト/秒）
 * - 同じ場所の結果は10分キャッシュしてリクエストを増やさない
 */

type Store = {
  osm_id: string;
  name: string;
  address: string;
  lat: number;
  lon: number;
  distance_m: number;
};

type NominatimPlace = {
  osm_type?: string;
  osm_id?: number;
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
  category?: string;
  type?: string;
  address?: Record<string, string>;
};

const USER_AGENT =
  "couple-meal-planner/1.0 (https://couple-meal-planner-lemon.vercel.app)";
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; stores: Store[] }>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function haversine(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

async function searchNominatim(
  query: string,
  lat: number,
  lon: number,
  radiusM: number,
): Promise<Store[]> {
  const dLat = radiusM / 111320;
  const dLon = radiusM / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const params = new URLSearchParams({
    q: query,
    format: "jsonv2",
    limit: "40",
    bounded: "1",
    dedupe: "1",
    addressdetails: "1",
    "accept-language": "ja",
    viewbox: `${lon - dLon},${lat + dLat},${lon + dLon},${lat - dLat}`,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?${params.toString()}`,
      {
        signal: controller.signal,
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as NominatimPlace[];

    return data
      .map((place): Store | null => {
        const placeLat = Number(place.lat);
        const placeLon = Number(place.lon);
        const name = place.name?.trim();
        if (!name || !Number.isFinite(placeLat) || !Number.isFinite(placeLon)) {
          return null;
        }
        // address の個別フィールドは日本の住所では欠けたりずれたりするので、
        // display_name から店名・郵便番号・国名を除いた部分を使う
        const address = (place.display_name ?? "")
          .split(",")
          .map((part) => part.trim())
          .slice(1)
          .filter((part) => part && part !== "日本" && !/^\d{3}-\d{4}$/.test(part))
          .reverse()
          .join(" ");
        return {
          osm_id: `${place.osm_type ?? "node"}/${place.osm_id ?? ""}`,
          name,
          address,
          lat: placeLat,
          lon: placeLon,
          distance_m: haversine(lat, lon, placeLat, placeLon),
        };
      })
      .filter((store): store is Store => store !== null)
      // viewbox は四角形なので、円の外側（四隅）を落とす
      .filter((store) => store.distance_m <= radiusM)
      .sort((a, b) => a.distance_m - b.distance_m);
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: NextRequest) {
  const lat = Number(req.nextUrl.searchParams.get("lat"));
  const lon = Number(req.nextUrl.searchParams.get("lon"));
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180 ||
    (lat === 0 && lon === 0)
  ) {
    return NextResponse.json({ error: "緯度経度が必要です" }, { status: 400 });
  }

  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return NextResponse.json({ stores: cached.stores });
  }

  try {
    // まず近く（1.5km）だけ探し、少なければ範囲を広げる。
    // 狭い範囲から探すことで、結果上限に引っかかって近くの店が
    // 漏れるのを防ぐ。
    let supermarkets = await searchNominatim("supermarket", lat, lon, 1500);

    if (supermarkets.length < 3) {
      await sleep(1100);
      const wider = await searchNominatim("supermarket", lat, lon, 4000);
      const seen = new Set(supermarkets.map((s) => s.osm_id));
      supermarkets = [
        ...supermarkets,
        ...wider.filter((s) => !seen.has(s.osm_id)),
      ].sort((a, b) => a.distance_m - b.distance_m);
    }

    let stores = supermarkets.slice(0, 6);

    // スーパーがほとんど無い地域では、コンビニで補う（スーパー優先のまま後ろに付ける）
    if (stores.length < 3) {
      await sleep(1100);
      const convenience = await searchNominatim(
        "convenience store",
        lat,
        lon,
        2000,
      );
      const seen = new Set(stores.map((s) => s.osm_id));
      stores = [
        ...stores,
        ...convenience.filter((s) => !seen.has(s.osm_id)),
      ].slice(0, 6);
    }

    cache.set(cacheKey, { at: Date.now(), stores });
    return NextResponse.json({ stores });
  } catch {
    return NextResponse.json(
      {
        error:
          "近くのスーパーを取得できませんでした。少し待ってからもう一度試すか、手入力で店を追加してください。",
        stores: [],
      },
      { status: 502 },
    );
  }
}

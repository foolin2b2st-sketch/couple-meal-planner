import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * 近くのスーパー検索（OpenStreetMap Overpass API）。
 * iPhoneの位置情報はクライアントで取得し、緯度経度だけをここへ送る。
 * 価格データはOSMにないので、店舗名と場所だけを返し、価格はアプリ内で登録する。
 */
export async function GET(req: NextRequest) {
  const lat = Number(req.nextUrl.searchParams.get("lat"));
  const lon = Number(req.nextUrl.searchParams.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return NextResponse.json({ error: "緯度経度が必要です" }, { status: 400 });
  }

  const radius = 3000;
  const query = `
    [out:json][timeout:15];
    (
      node["shop"~"supermarket|convenience|grocery"](around:${radius},${lat},${lon});
      way["shop"~"supermarket|convenience|grocery"](around:${radius},${lat},${lon});
    );
    out center tags 30;
  `;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `data=${encodeURIComponent(query)}`,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const haversine = (la2: number, lo2: number) => {
      const R = 6371000;
      const dLat = ((la2 - lat) * Math.PI) / 180;
      const dLon = ((lo2 - lon) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat * Math.PI) / 180) *
          Math.cos((la2 * Math.PI) / 180) *
          Math.sin(dLon / 2) ** 2;
      return Math.round(2 * R * Math.asin(Math.sqrt(a)));
    };

    type OsmElement = {
      type: string;
      id: number;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      tags?: Record<string, string>;
    };

    const stores = ((data.elements ?? []) as OsmElement[])
      .map((el) => {
        const elLat = el.lat ?? el.center?.lat;
        const elLon = el.lon ?? el.center?.lon;
        const name = el.tags?.name;
        if (!name || elLat == null || elLon == null) return null;
        return {
          osm_id: `${el.type}/${el.id}`,
          name,
          address: [el.tags?.["addr:city"], el.tags?.["addr:street"], el.tags?.["addr:housenumber"]]
            .filter(Boolean)
            .join(" "),
          lat: elLat,
          lon: elLon,
          distance_m: haversine(elLat, elLon),
        };
      })
      .filter(Boolean)
      .sort((a, b) => (a!.distance_m ?? 0) - (b!.distance_m ?? 0))
      .slice(0, 6);

    return NextResponse.json({ stores });
  } catch {
    return NextResponse.json(
      { error: "近くのスーパーを取得できませんでした。手入力で店を追加してください。", stores: [] },
      { status: 502 },
    );
  }
}

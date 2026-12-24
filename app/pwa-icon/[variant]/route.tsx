import { ImageResponse } from "next/og";

/**
 * PWA用PNGアイコンをImageResponseで生成する。
 * バイナリをリポジトリに置かずに済むよう、192 / 512 / maskable-512 を動的生成する。
 * マニフェスト（public/manifest.webmanifest）から参照される。
 */
const VARIANTS: Record<string, { size: number; emojiRatio: number }> = {
  "192": { size: 192, emojiRatio: 0.72 },
  "512": { size: 512, emojiRatio: 0.72 },
  // maskableは端が切り取られても大丈夫なよう、絵文字を小さめに置く
  "maskable-512": { size: 512, emojiRatio: 0.55 },
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ variant: string }> },
) {
  const { variant } = await params;
  const config = VARIANTS[variant];
  if (!config) {
    return new Response("Not found", { status: 404 });
  }
  const { size, emojiRatio } = config;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#fffbeb",
          fontSize: Math.round(size * emojiRatio),
        }}
      >
        🍙
      </div>
    ),
    {
      width: size,
      height: size,
      headers: {
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    },
  );
}

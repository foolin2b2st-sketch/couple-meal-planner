import type { Supermarket } from "@/lib/types";

export type FlyerLink = { label: string; url: string };

/**
 * 実在を確認できたチラシ／店舗ページへのリンクだけを返す。
 * 価格の自動取得はしていない（各サイトに公開APIが無く、トクバイ等の
 * 利用規約でも通常利用を超える負荷・転載が禁止されているため）。
 * チラシを見ながら価格を手入力する導線として使う。
 *
 * 店名だけでは別店舗のチラシを出してしまうため、住所のキーワードも
 * 合わせて判定する。住所が無い手入力の店はチェーン公式ページのみ。
 */
export function knownFlyerLinks(store: Pick<Supermarket, "name" | "address">): FlyerLink[] {
  const name = store.name ?? "";
  const address = store.address ?? "";
  const links: FlyerLink[] = [];

  // エコス（TAIRAYA拝島店・昭島市松原町3-5-1）※一番よく使うお店
  if (/エコス|TAIRAYA|たいらや/i.test(name)) {
    if (/松原町|拝島/.test(address) || /拝島/.test(name)) {
      links.push(
        {
          label: "公式店舗・チラシ（TAIRAYA拝島店）",
          url: "https://www.eco-s.co.jp/store/%E6%8B%9D%E5%B3%B6%E5%BA%97/",
        },
        { label: "トクバイのチラシ（TAIRAYA拝島店）", url: "https://tokubai.co.jp/TAIRAYA/8685" },
      );
    } else if (!address) {
      // 住所不明の手入力「エコス」は、近くの拝島店として扱う
      links.push(
        {
          label: "公式店舗・チラシ（TAIRAYA拝島店）",
          url: "https://www.eco-s.co.jp/store/%E6%8B%9D%E5%B3%B6%E5%BA%97/",
        },
        { label: "トクバイのチラシ（TAIRAYA拝島店）", url: "https://tokubai.co.jp/TAIRAYA/8685" },
      );
    }
    return links;
  }

  // ジェーソン福生熊川店（福生市熊川265-1）
  if (/ジェーソン/.test(name)) {
    if (/熊川|福生/.test(address) || !address) {
      links.push({
        label: "トクバイのチラシ（ジェーソン福生熊川店）",
        url: "https://tokubai.co.jp/%E3%82%B8%E3%82%A7%E3%83%BC%E3%82%BD%E3%83%B3/31953",
      });
    }
    links.push({ label: "公式店舗一覧（ジェーソン）", url: "https://jason.co.jp/network/" });
    return links;
  }

  // マルフジ（福生店=武蔵野台1-9-8／南田園店=南田園2-15-1）
  // 熊川南店は閉店情報があるため、熊川住所の店には店舗チラシを付けない
  if (/マルフジ/.test(name)) {
    if (/南田園/.test(address) || /南田園/.test(name)) {
      links.push({
        label: "トクバイのチラシ（マルフジ南田園店）",
        url: "https://tokubai.co.jp/%E3%83%9E%E3%83%AB%E3%83%95%E3%82%B8/16437",
      });
    } else if (/武蔵野台/.test(address) || /福生店/.test(name)) {
      links.push({
        label: "トクバイのチラシ（マルフジ福生店）",
        url: "https://tokubai.co.jp/%E3%83%9E%E3%83%AB%E3%83%95%E3%82%B8/16442",
      });
    }
    links.push({ label: "公式サイト（マルフジ）", url: "http://www.marufuji.net" });
    return links;
  }

  // 魚力市場昭島店（昭島市松原町1-7-5）: 鮮魚専門店で近くのスーパー検索に出にくい
  // 公式店舗ページにセール案内が出る。トクバイは店舗ページはあるが掲載が無い日もある
  if (/魚力/.test(name)) {
    if (/松原町|昭島/.test(address) || /昭島/.test(name) || !address) {
      links.push(
        {
          label: "公式店舗ページ（魚力市場昭島店）",
          url: "https://uoriki.co.jp/store_info/uorikimarketakishima/",
        },
        {
          label: "トクバイ（魚力市場昭島店・掲載が無い日もあるよ）",
          url: "https://tokubai.co.jp/%E9%AD%9A%E5%8A%9B%E5%B8%82%E5%A0%B4/118360",
        },
      );
    } else {
      links.push({ label: "公式店舗一覧（魚力）", url: "https://uoriki.co.jp/tenpo/index.html" });
    }
    return links;
  }

  // 業務スーパー: 店舗単位ではなく地域（南関東）単位の月間特売が公式に出る
  if (/業務スーパー/.test(name)) {
    links.push({
      label: "公式の月間特売（南関東）",
      url: "https://www.gyomusuper.jp/bargain/index.php",
    });
    return links;
  }

  return links;
}

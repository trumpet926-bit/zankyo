// パート（楽譜）の並び順と書き方。Daily Score の PartOrder.kt と同じ決まり
// 並び：スコア → 木管（フルート・オーボエ・クラリネット・サックス・ファゴット）→ 金管（ホルン・トランペット・トロンボーン・ユーフォ・チューバ）
//       → 打楽器 → ピアノ・ギター・ベース → 歌 → 弦 → わからないもの → 音源。同じ楽器は 番号なし・1st・2nd・3rd の順
// 書き方：「1stトランペット」「Tp1」「Trumpet in B♭ 2」→「トランペット 1st」「トランペット 2nd」（楽器が先、番号はあと）

(function () {
  const W = (x) => new RegExp('(^|[^a-z])(' + x + ')(?=[^a-z]|$)');
  // [書き方, 並びの番号, 見分け方…]（上から順に調べる＝くわしい名前を先に）
  const TABLE = [
    ['スコア', 0, /スコア|総譜|score|full/],
    ['ピッコロ', 10, /ピッコロ|piccolo|picc/],
    ['フルート', 11, /フルート|flute/, W('fl|flt')],
    ['オーボエ', 12, /オーボエ|oboe/, W('ob')],
    ['イングリッシュホルン', 13, /イングリッシュ|english horn|コールアングレ/],
    ['バスクラリネット', 15, /バスクラ|bass ?clarinet|b\. ?cl|bcl/],
    ['クラリネット', 14, /クラリネット|clarinet/, W('cl|clar')],
    ['ソプラノサックス', 16, /ソプラノ ?サックス|soprano ?sax|s\. ?sax|ssax/],
    ['アルトサックス', 17, /アルト ?サックス|alto ?sax|a\. ?sax|asax/],
    ['テナーサックス', 18, /テナー ?サックス|tenor ?sax|t\. ?sax|tsax/],
    ['バリトンサックス', 19, /バリトン ?サックス|バリサク|bari(tone)? ?sax|b\. ?sax|bsax/],
    ['サックス', 17.5, /サックス|sax/],
    ['ファゴット', 20, /ファゴット|バスーン|bassoon|fagott/, W('fg|bsn')],
    ['フリューゲルホルン', 32, /フリューゲル|flugel|flügel/],
    ['ホルン', 30, /ホルン|horn/, W('hr|hn')],
    ['トランペット', 31, /トランペット|trumpet/, W('tp|tpt|trp')],
    ['コルネット', 31.5, /コルネット|cornet/],
    ['バストロンボーン', 34, /バストロ|bass ?trombone|b\. ?tb/],
    ['トロンボーン', 33, /トロンボーン|trombone/, W('tb|tbn|trb')],
    ['ユーフォニアム', 35, /ユーフォ|euph/],
    ['チューバ', 36, /チューバ|テューバ|tuba/],
    ['ティンパニ', 40, /ティンパニ|timp/],
    ['ドラム', 41, /ドラム|drum/, W('dr|drs')],
    ['グロッケン', 42, /グロッケン|鉄琴|glock/],
    ['シロフォン', 42, /シロフォン|木琴|xylo/],
    ['マリンバ', 42, /マリンバ|marimba/],
    ['ビブラフォン', 42, /ビブラフォン|ヴィブラフォン|vibra/],
    ['パーカッション', 43, /パーカッション|打楽器|percussion|perc/],
    ['ピアノ', 50, /ピアノ|piano/, W('pf|pno')],
    ['キーボード', 51, /キーボード|keyboard|シンセ|synth/, W('key|kb')],
    ['ギター', 52, /ギター|guitar/, W('gt|gtr')],
    ['コントラバス', 72, /コントラバス|contrabass|string ?bass|弦バス|st\. ?b/],
    ['ベース', 53, /ベース|bass/, W('ba|bs')],
    ['ボーカル', 60, /ボーカル|ヴォーカル|歌|コーラス|vocal|chorus/, W('vo|vox')],
    ['バイオリン', 70, /バイオリン|ヴァイオリン|violin/, W('vn|vl')],
    ['ビオラ', 71, /ビオラ|ヴィオラ|viola/, W('va')],
    ['チェロ', 71.5, /チェロ|cello/, W('vc')],
  ];
  const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th'];
  const WORD = { ファースト: 1, セカンド: 2, サード: 3, フォース: 4, first: 1, second: 2, third: 3, fourth: 4 };

  function norm(t) {
    return String(t || '').normalize('NFKC').toLowerCase().replace(/[_\-・／/()（）［］\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function numberOf(s) {
    let m = s.match(/(?:^|[^\d])([1-6]) ?(?:st|nd|rd|th)(?![a-z])/);
    if (m) return Number(m[1]);
    for (const k in WORD) if (s.includes(k)) return WORD[k];
    m = s.match(W('i{1,3}|iv'));
    if (m) return { i: 1, ii: 2, iii: 3, iv: 4 }[m[2]];
    // 1けただけの数（「_05_」のような2けたは楽譜の通し番号なので見ない）
    m = s.match(/(?:^|[^\d])([1-6])(?!\d)(?: ?番)?/);
    return m ? Number(m[1]) : 0;
  }
  // { known, name, rank, num, key }
  function info(raw) {
    // ファイル名「曲名_07_トロンボーン」は、曲名に楽器の名前が入っていることがあるので、まずいちばん後ろだけで見る
    const segs = String(raw || '').split('_').filter((x) => x.trim());
    if (segs.length > 1) {
      const last = info(segs[segs.length - 1]);
      if (last.known) return last;
    }
    const s = norm(raw);
    for (const row of TABLE) {
      if (row.slice(2).some((re) => re.test(s))) {
        const num = row[0] === 'スコア' ? 0 : numberOf(s);
        return { known: true, name: row[0], rank: row[1], num, key: row[0] + '#' + num };
      }
    }
    return { known: false, name: String(raw || ''), rank: 900, num: 0, key: '' };
  }
  function label(raw) {
    const p = info(raw);
    if (!p.known) return String(raw || '');
    return p.num ? `${p.name} ${ORD[p.num] || p.num}` : p.name;
  }
  // list を並べかえた新しい配列。nameOf(x)＝パート名、isAudio(x)＝音源なら最後へ
  function sort(list, nameOf, isAudio) {
    return list.map((x, i) => {
      const raw = nameOf(x);
      const p = info(raw);
      const audio = (isAudio && isAudio(x)) || /^音源/.test(String(raw || ''));
      return { x, i, r: audio ? 999 : p.rank, n: p.num };
    }).sort((a, b) => a.r - b.r || a.n - b.n || a.i - b.i).map((o) => o.x);
  }
  const api = { info, label, sort };
  if (typeof window !== 'undefined') window.PartOrder = api;
  if (typeof module !== 'undefined') module.exports = api;
})();

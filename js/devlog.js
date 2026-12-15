// 開発きろく：残響ノオトを、いつ・どう直したか（みんなが見られる。ホームのいちばん下の「開発きろく」）
// 新しい版を出すときは、いちばん上に足す。kind：new＝できた／fix＝直した（バグの回収）／change＝変えた
// 言葉は、アプリを使うみんなにわかるように（むずかしい仕組みの話は書かない）

const DEVLOG = [
  { date: '2026-12-15', ver: '2026.12.15-1', items: [
    { kind: 'fix', text: '曲目リストに新しい曲を足している途中で、アプリが勝手に読み込み直して閉じてしまうことがあったのを直しました（新しい版に切りかわるタイミングが原因でした）。書いている途中・送っている途中は切りかわりを待ちます。' },
    { kind: 'fix', text: '同じ曲が2つ3つと入ってしまうことがあったのを直しました。保存は「送る箱」に入れてから1つずつ送り、電波が切れても次に開いたときに自動で送り直します。送り直しても二重にはなりません。' },
    { kind: 'new', text: '保存のようすが画面の下に出るようになりました：「保存しています…」→「✓ 保存しました」。送れていないときは「まだ保存できていません」と出ます。' },
    { kind: 'new', text: '同じ名前の曲を足そうとすると「もうあります」と教えて、その曲を開けるようにしました（編成ちがいは、その曲の「＋ 編成を足す」で）。' },
    { kind: 'fix', text: '入力の画面で何か書いたあとは、まわりの暗いところにさわっても閉じないようにしました（× で閉じます）。' },
    { kind: 'change', text: '「お知らせ」を「スレッド」に作りかえました。テーマごとにスレッドを立てて、みんなで返信しながら話を進めます（Teams のスレッドのように）。一覧は新しい書きこみがあった順です。' },
    { kind: 'new', text: 'スレッドの返信にも、写真・ファイルを3つまでつけられるようになりました（Tシャツのデザイン案などに）。書きかけの返信は、閉じても残ります。' },
    { kind: 'new', text: 'この「開発きろく」のページができました（ホームのいちばん下）。' },
    { kind: 'change', text: 'スレッドを、にぎやかな見た目に：テーマごとに色の帯、話している人の色の丸、返信はチャットのふきだし（自分は右に青で）、盛り上がっているスレッドには「🔥 盛り上がり中」、送ると音符が舞います。' },
    { kind: 'change', text: '「タカシに連絡」を、ホームのいちばん下に移しました。' },
  ] },
  { date: '2026-12-14', ver: '2026.12.14-1', items: [
    { kind: 'fix', text: '投稿へのコメントを書いている途中で、文が消えてしまうことがあったのを直しました。長いコメントは欄が広がります。' },
  ] },
  { date: '2026-12-13', ver: '2026.12.13-9', items: [
    { kind: 'change', text: 'アプリの名前を「残響ノオト」に（ノート＋音）。アイコンを波紋（空と海）に。' },
    { kind: 'new', text: 'みんなの投稿を「しまう」（用が済んだものを一覧から外す）。いちばん下の「しまった投稿」で月ごとに見られて、もどせます。' },
    { kind: 'new', text: 'メンバー登録を直せるように（ホームの下の「あなたの登録」）。' },
    { kind: 'fix', text: '出る／出ない・投票・○△× などを押したとき、反応がおそかったのを直しました（押した瞬間に画面に出ます）。' },
    { kind: 'change', text: '画面の色をブルーフェスの空気感（かすんだ空と海の青）に。' },
  ] },
  { date: '2026-12-13', ver: '2026.12.13-2', items: [
    { kind: 'new', text: '残響を「イベント単位」のアプリに作り直しました：ホーム／イベント／道具箱。イベントの中で、出欠・曲えらび（投票と決定）・日程調整（○△×）・予定・曲順と譜割・会計係・練習の録音。終わったイベントは「これまで」に。' },
  ] },
  { date: '2026-12-12', items: [
    { kind: 'change', text: 'コメントもメンバー全員に通知が届くように。通知がオフの人には、画面の上に「通知をオンにする」を出します。' },
    { kind: 'fix', text: 'きのうのコメントが今日まで出なかったことがあったのを直しました（開いたときに読み直します）。' },
  ] },
  { date: '2026-12-05', items: [
    { kind: 'new', text: '残響のページに「思い出のアルバム」（昔の音源と写真を出来事ごとに）。' },
    { kind: 'change', text: 'タブレットの横長の画面で見やすく並べました。' },
  ] },
  { date: '2026-12-04', items: [
    { kind: 'new', text: 'ほかのアプリの「共有」から、残響に文やファイルを送れるように。' },
  ] },
  { date: '2026-12-01', items: [
    { kind: 'new', text: 'お知らせにファイル（PDF・写真）をつけられるように。写真は自動で小さくします。コメントもできるように。' },
  ] },
  { date: '2026-11-28', items: [
    { kind: 'fix', text: 'みんなで合わせる：「基準の台に自動で合わせる」が動かなかったのを直しました。' },
    { kind: 'new', text: '録音したものを、選んでまとめて消せるように。' },
  ] },
  { date: '2026-11-27', items: [
    { kind: 'fix', text: '外付けレコーダー（USB）で録音すると途切れることがあったのを直しました。' },
  ] },
  { date: '2026-11-25', items: [
    { kind: 'new', text: 'お知らせを、名前を入れた人ならだれでも書けるように。' },
  ] },
  { date: '2026-11-24', items: [
    { kind: 'new', text: 'お知らせができました。スマホに通知が届きます。だれが読んだかもわかります。' },
  ] },
  { date: '2026-11-23', items: [
    { kind: 'fix', text: 'みんなで合わせる：拍がずれたままになることがあったのを直しました。' },
    { kind: 'change', text: 'デザインを一新（書のはんこ・クリーム地）。' },
  ] },
];

(function () {
  const KIND = { new: ['できた', 'dl-new'], fix: ['直した', 'dl-fix'], change: ['変えた', 'dl-change'] };
  const days = '日月火水木金土';
  const fmt = (d) => {
    const [y, m, dd] = d.split('-').map(Number);
    const w = new Date(y, m - 1, dd).getDay();
    return `${y}年${m}月${dd}日（${days[w]}）`;
  };
  window.renderDevlog = (box) => {
    if (!box || box.dataset.done) return;
    box.dataset.done = '1';
    DEVLOG.forEach((day) => {
      const sec = document.createElement('section');
      sec.className = 'devlog-day';
      const h = document.createElement('h3');
      h.textContent = fmt(day.date);
      sec.appendChild(h);
      const ul = document.createElement('ul');
      day.items.forEach((it) => {
        const li = document.createElement('li');
        const k = KIND[it.kind] || KIND.change;
        const tag = document.createElement('span');
        tag.className = 'devlog-tag ' + k[1];
        tag.textContent = k[0];
        const t = document.createElement('span');
        t.textContent = it.text;
        li.append(tag, t);
        ul.appendChild(li);
      });
      sec.appendChild(ul);
      box.appendChild(sec);
    });
  };
})();

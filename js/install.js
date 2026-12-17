// ホーム画面への追加の案内と、電波がなくても動くようにする仕組みの登録

(function () {
  const ua = navigator.userAgent;
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/.test(ua);
  const isInAppBrowser = /\bLine\//i.test(ua) || /FBAN|FBAV|Instagram/.test(ua);
  const DISMISS_KEY = 'practice-app-install-dismissed';
  const isSamsung = /SamsungBrowser/.test(ua);
  const appUrl = new URL('./', location.href).href; // 例 https://trumpet926-bit.github.io/zankyo/
  const reinstallUrl = appUrl + '?reinstall=1';
  const isReinstall = /[?&]reinstall=1/.test(location.search);

  // ---------- 入れ直しの手伝い（アイコンを新しくする） ----------
  // アプリの中（ホーム画面から開いたとき）：ブラウザで残響ノオトを開いておく → 古いアイコンを消す → ブラウザに戻って入れる
  // 先にブラウザで開いておくので、消したあとに「アドレスがわからない」にならない
  function browserLink() {
    if (isIOS) return 'x-safari-' + reinstallUrl; // iPhone：Safari で開く
    const u = new URL(reinstallUrl);
    const pkg = isSamsung ? 'com.sec.android.app.sbrowser' : 'com.android.chrome';
    return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=${pkg};end`;
  }
  const browserName = isIOS ? 'Safari' : (isSamsung ? 'Samsung Internet' : 'Chrome');
  window.ZankyoReinstall = {
    available: () => isStandalone && (isIOS || isAndroid),
    sheetHtml() {
      const steps = isIOS
        ? `<li>下のボタンで、<b>Safari</b> に残響ノオトを開いておく</li>
           <li>ホーム画面の残響ノオトを長押し →「<b>Appを削除</b>」</li>
           <li>Safari に戻って、<b>共有ボタン</b>（□に↑）→「<b>ホーム画面に追加</b>」</li>`
        : `<li>下のボタンで、<b>${browserName}</b> に残響ノオトを開いておく</li>
           <li>ホーム画面の残響ノオトのアイコンを長押し →「<b>アンインストール</b>」（または「削除」）</li>
           <li>${browserName} に戻って、「<b>アプリとして入れる</b>」を押す</li>`;
      const note = isIOS
        ? '<p class="cl-mini">※ iPhone は、入れ直すとこのスマホの中のもの（メンバー登録・録音など）が消えます。入れ直したら、メンバー登録で前と同じ名前を入れればつながります。残したい録音は先に保存してください。</p>'
        : '<p class="cl-mini">メンバー登録や書きかけはブラウザの中に残るので、消えません。通知の許可だけ、もう一度聞かれることがあります（「許可」を押してください）。</p>';
      return `<p>古いアイコンのままでも、中身はいつも最新です。気になる人だけどうぞ。</p>
        <ol class="cl-reinstall-steps">${steps}</ol>
        <a class="cl-btn y wide" href="${browserLink()}">🌐 ${browserName} で残響ノオトを開いておく</a>
        ${note}
        <p class="cl-mini">もしアドレスがわからなくなったら：<br><b>${appUrl.replace(/^https:\/\//, '')}</b><br>（タカシに聞いてもOK）</p>`;
    },
  };

  // お試し版（/preview/）では、ホーム画面への追加やファイルの保存はしない（本物のアプリとまざらないように）
  if (/\/preview\//.test(location.pathname)) return;

  // 電波がなくても動くように、ファイルを端末に保存しておく
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // ---------- アイコンの自動更新 ----------
  // アイコンの絵を変えたら、ここと manifest.webmanifest・index.html の ?v= を同じ値に上げる
  // Android：Chrome がアプリの情報（manifest）を見直したときに、ホーム画面のアイコンを自動で替える（数日以内）
  // iPhone：ホーム画面のアイコンは追加したときのまま替わらないので、入れ直しの案内を一度だけ出す
  const ICON_VERSION = '20261213';
  const ICON_KEY = 'practice-app-icon-version';
  if (isStandalone) {
    let seen = null;
    try { seen = localStorage.getItem(ICON_KEY); } catch (e) { seen = ICON_VERSION; }
    const markSeen = () => { try { localStorage.setItem(ICON_KEY, ICON_VERSION); } catch (e) { /* 次回また出るだけ */ } };
    if (seen !== ICON_VERSION) {
      // 新しく入れたばかりの端末は、もう新しいアイコンになっている
      if (!isIOS || (typeof firstRun !== 'undefined' && firstRun)) {
        markSeen();
      } else {
        const banner = document.getElementById('installBanner');
        document.getElementById('installTitle').textContent = 'アプリの名前とアイコンが新しくなりました（残響ノオト）';
        document.getElementById('installBody').innerHTML =
          'iPhone のホーム画面のアイコンは、自動では替わりません。新しいアイコンにするには、入れ直してください。' +
          '<ol><li>ホーム画面のこのアプリを長押しして <b>削除</b></li>' +
          '<li>Safari で <b>trumpet926-bit.github.io/zankyo</b> を開く</li>' +
          '<li><b>共有ボタン</b>（□に↑）→ <b>「ホーム画面に追加」</b></li></ol>' +
          '※ 入れ直したら、メンバー登録で前と同じ名前を入れるとつながります。残したい録音は、先に道具箱の「録音」の「共有・保存」で保存してください。';
        const button = document.getElementById('installButton');
        button.textContent = 'このままでよい';
        button.hidden = false;
        button.addEventListener('click', () => { banner.hidden = true; markSeen(); });
        document.getElementById('installClose').addEventListener('click', () => { banner.hidden = true; markSeen(); });
        banner.hidden = false;
      }
    }
    return;
  }

  if (!(isIOS || isAndroid)) return; // PC

  const banner = document.getElementById('installBanner');
  const title = document.getElementById('installTitle');
  const body = document.getElementById('installBody');
  const button = document.getElementById('installButton');

  function dismissed() {
    try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch (e) { return false; }
  }

  function show(titleText, bodyHtml) {
    title.textContent = titleText;
    body.innerHTML = bodyHtml;
    banner.hidden = false;
  }

  document.getElementById('installClose').addEventListener('click', () => {
    banner.hidden = true;
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch (e) { /* 保存できなくても閉じる */ }
  });

  // LINE などのアプリの中で開いたとき（閉じても次回また出す）
  if (isInAppBrowser) {
    show('ブラウザで開いてください',
      isIOS
        ? '今はLINEの中で開いています。このままではマイクやホーム画面への追加が使えません。<br>右下の <b>︙</b> などのメニューから <b>「Safariで開く」</b>（または「ブラウザで開く」）を選んでください。'
        : '今はLINEの中で開いています。このままではマイクやホーム画面への追加が使えません。<br>右上の <b>︙</b> メニューから <b>「ブラウザで開く」</b>（またはChromeで開く）を選んでください。');
    return;
  }

  if (isReinstall) {
    showReinstallGuide();
    return;
  }

  if (dismissed()) return;

  if (isIOS) {
    // Chrome・Edge・Firefox では共有ボタンがアドレスバーの近くにある
    const isOtherBrowser = /CriOS|EdgiOS|FxiOS/.test(ua);
    const where = isOtherBrowser ? 'アドレスバーの右にある' : '画面下の';
    show('ホーム画面に追加すると、アプリとして使えます',
      `<ol><li>${where} <b>共有ボタン</b>（□に↑のマーク）を押す</li>` +
      '<li><b>「ホーム画面に追加」</b>を選ぶ（見当たらないときは下にスクロール）</li>' +
      '<li>右上の <b>「追加」</b>を押す</li></ol>');
    return;
  }

  function showReinstallGuide() {
    if (isIOS) {
      show('アイコンを新しくする（入れ直し）',
        '<ol><li>ホーム画面の古い残響ノオトを長押しして「<b>Appを削除</b>」</li>' +
        '<li>ここに戻って、<b>共有ボタン</b>（□に↑）→「<b>ホーム画面に追加</b>」→「<b>追加</b>」</li></ol>' +
        '入れたら、メンバー登録で前と同じ名前を入れてください。');
      return;
    }
    let ev = null;
    show('アイコンを新しくする（入れ直し）',
      '<ol><li>ホーム画面の古い残響ノオトのアイコンを長押しして「<b>アンインストール</b>」</li>' +
      '<li>ここに戻って、下の「<b>アプリとして入れる</b>」を押す</li></ol>' +
      '<span id="reinstallMsg"></span>');
    button.textContent = 'アプリとして入れる';
    button.hidden = false;
    const msg = () => document.getElementById('reinstallMsg');
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      ev = e;
      if (sessionStorage.getItem('zankyo-reinstall-tried') && msg()) msg().innerHTML = '<b>準備ができました。もう一度「アプリとして入れる」を押してください。</b>';
    });
    button.addEventListener('click', async () => {
      if (ev) {
        ev.prompt();
        await ev.userChoice;
        ev = null;
        return;
      }
      // まだ古いアプリが入っている、または入れる準備がまだ：読み込み直すと準備ができる
      try { sessionStorage.setItem('zankyo-reinstall-tried', '1'); } catch (e) { /* なくても動く */ }
      if (msg()) msg().innerHTML = '準備しています…（古いアイコンを消してから押してください。うまくいかないときは、右上の <b>︙</b> →「<b>アプリをインストール</b>」でも入れられます）';
      setTimeout(() => location.reload(), 1200);
    });
    window.addEventListener('appinstalled', () => {
      title.textContent = '入れ直しできました 🎉';
      body.innerHTML = 'ホーム画面の新しいアイコンから開いてください。このタブは閉じてOKです。';
      button.hidden = true;
    });
  }

  // Android：Chrome が追加の準備をできたらボタンを出す
  show('ホーム画面に追加すると、アプリとして使えます',
    '右上の <b>︙</b> メニューから <b>「アプリをインストール」</b>（または「ホーム画面に追加」）を選んでください。');
  let installEvent = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e;
    body.textContent = '下のボタンを押すと、ホーム画面に追加されます。';
    button.hidden = false;
  });
  button.addEventListener('click', async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice;
    installEvent = null;
    banner.hidden = true;
  });
  window.addEventListener('appinstalled', () => { banner.hidden = true; });
})();

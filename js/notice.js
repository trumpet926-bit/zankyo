// お知らせ（名前を入れた人ならだれでも書けて、全員に届く）・既読・スマホへの通知・持ち主への連絡（SMS）
// お知らせと既読は、持ち主の Google ドライブの受け取り口（Apps Script、hidden-share.js の SHARE_DRIVE_URL）にためる
// 通知は Firebase Cloud Messaging。受け取った通知は sw.js が画面に出す
// 一覧は端末に1か月とっておき、開いたらまずそれをすぐ出す。そのうえで、前に読んでから5分たっていれば
// うしろでこっそり読み直す（通知が届かなかったコメントもすぐ反映される）。通知が来たとき・自分が書いたとき・
// 「新しいお知らせを確かめる」を押したときは、すぐ読み直す

(function () {
  const NOTICE_URL = SHARE_DRIVE_URL;
  // Firebase のコンソール →「プロジェクトの設定」→「Cloud Messaging」→「ウェブプッシュ証明書」の鍵（公開してよい鍵）
  const NOTICE_VAPID_KEY = 'BJzglBPt9Ws9hSNd9o9aB6bNzsMkIiuTsxnJEEZElcGpwE0YZgEnCBJa7mlWKUrYGB4E82vFqCz8ZpaowJeiRp4';
  const CONTACT_NAME = 'タカシ';
  const CONTACT_SMS = '09049701484';
  const CONTACT_MAIL = 'trumpet926@gmail.com';
  const SEEN_KEY = 'practice-app-notice-seen';
  const READ_QUEUE_KEY = 'practice-app-notice-read-queue'; // 「読みました」をまだ受け取り口へ送れていないお知らせの id
  const TOKEN_KEY = 'practice-app-notice-token';
  const INTRO_KEY = 'practice-app-notice-intro'; // 「お知らせができました」の案内を見終わったか
  const LIST_KEY = 'practice-app-notice-list'; // とっておいた一覧 { items, at }
  const MINE_KEY = 'practice-app-notice-mine'; // 自分が書いたお知らせの id（消せるように）
  const LIST_KEEP = 30 * 86400000; // 1か月（電波がないときは、この間とっておいた一覧を出す）
  const LIST_FRESH = 5 * 60000; // 5分：これより前に読んだ一覧なら、開いたときにうしろで読み直す
  const MINE_COMMENT_KEY = 'practice-app-notice-mine-comments'; // 自分が書いたコメントの id（消せるように）
  const SEEN_COMMENT_KEY = 'practice-app-notice-seen-comments'; // お知らせごとに、見たコメントのいちばん新しい時刻
  const FILE_MAX = 10 * 1024 * 1024; // 添付は1つ10MBまで
  const FILE_COUNT = 3;

  let items = [];
  let reads = {};
  let loadedAt = 0;
  try {
    const saved = JSON.parse(localStorage.getItem(LIST_KEY) || 'null');
    if (saved && Array.isArray(saved.items)) {
      items = saved.items;
      loadedAt = saved.at || 0;
    }
  } catch (e) {
    // とっておいた一覧がなければ、読みに行くだけ
  }

  const isOwner = () => typeof ownerKey === 'function' && !!ownerKey();
  const readerId = () => settings.syncId;

  function seenIds() {
    try {
      return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'));
    } catch (e) {
      return new Set();
    }
  }
  function markSeen(ids) {
    const seen = seenIds();
    ids.forEach((id) => seen.add(id));
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-1000)));
    } catch (e) {
      // 保存できなくても、次に開いたときにもう一度「新着」になるだけ
    }
  }

  async function post(body) {
    const res = await fetch(NOTICE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' }, // 余計な事前確認をさせないため
      body: JSON.stringify(body),
    });
    return res.json();
  }

  function mineIds() {
    try {
      return new Set(JSON.parse(localStorage.getItem(MINE_KEY) || '[]'));
    } catch (e) {
      return new Set();
    }
  }
  function addMine(id) {
    const mine = mineIds();
    mine.add(id);
    try {
      localStorage.setItem(MINE_KEY, JSON.stringify([...mine].slice(-100)));
    } catch (e) {
      // 保存できなくても、消すボタンが出ないだけ
    }
  }

  function mineCommentIds() {
    try {
      return new Set(JSON.parse(localStorage.getItem(MINE_COMMENT_KEY) || '[]'));
    } catch (e) {
      return new Set();
    }
  }
  function addMineComment(id) {
    const mine = mineCommentIds();
    mine.add(id);
    try {
      localStorage.setItem(MINE_COMMENT_KEY, JSON.stringify([...mine].slice(-300)));
    } catch (e) {
      // 保存できなくても、消すボタンが出ないだけ
    }
  }

  function formatSize(bytes) {
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
    return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  }
  function fileIcon(mime) {
    if (/pdf/.test(mime)) return '📄';
    if (/^image\//.test(mime)) return '🖼️';
    if (/^audio\//.test(mime)) return '🎵';
    if (/^video\//.test(mime)) return '🎬';
    return '📎';
  }

  // 添付を開く：受け取り口から読み込んで、端末で開く（読み込んだものは、開いているあいだとっておく）
  const fileBlobs = {}; // 読み込んだ添付（アプリを開いているあいだ）
  async function fileBlob(f) {
    if (!fileBlobs[f.id]) {
      fileBlobs[f.id] = (async () => {
        const res = await fetch(`${NOTICE_URL}?action=notice-file&id=${encodeURIComponent(f.id)}`);
        const data = await res.json();
        if (!data.ok) throw new Error(data.error);
        const bin = atob(data.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: data.mime || f.mime });
      })();
      fileBlobs[f.id].catch(() => delete fileBlobs[f.id]); // 失敗したら、次は読み直す
    }
    return fileBlobs[f.id];
  }

  // ---------- 添付の小さな見本（写真・PDF の1ページ目） ----------
  // 作った見本は端末にとっておく（添付は中身が変わらないので、次からは読み込まずに出せる）
  const THUMB_CACHE = 'zankyo-notice-thumbs';
  const THUMB_WIDTH = 900;
  const canPreview = (f) => /^image\/(jpeg|png|webp|gif)$/.test(f.mime) || /pdf/.test(f.mime);

  async function cachedThumb(id) {
    try {
      if (!window.caches) return null;
      const hit = await (await caches.open(THUMB_CACHE)).match(`thumb/${id}`);
      return hit ? await hit.blob() : null;
    } catch (e) {
      return null;
    }
  }
  async function saveThumb(id, blob) {
    try {
      if (window.caches) await (await caches.open(THUMB_CACHE)).put(`thumb/${id}`, new Response(blob, { headers: { 'Content-Type': 'image/jpeg' } }));
    } catch (e) {
      // とっておけなくても、次にまた作るだけ
    }
  }

  function canvasJpeg(canvas) {
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  }

  async function imageThumb(blob) {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, THUMB_WIDTH / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvasJpeg(canvas);
  }

  // PDF は pdf.js（必要になったときだけ読み込む）で1ページ目を絵にする
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  let pdfjsReady = null;
  function loadPdfjs() {
    if (!pdfjsReady) {
      pdfjsReady = loadScript(`${PDFJS}pdf.min.js`).then(() => {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.js`;
        return window.pdfjsLib;
      });
      pdfjsReady.catch(() => { pdfjsReady = null; });
    }
    return pdfjsReady;
  }
  window.loadPdfjs = loadPdfjs; // 楽譜を見る画面（score-view.js）でも使う
  async function pdfThumb(blob) {
    const pdfjs = await loadPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    try {
      const pageOne = await doc.getPage(1);
      const base = pageOne.getViewport({ scale: 1 });
      const viewport = pageOne.getViewport({ scale: THUMB_WIDTH / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pageOne.render({ canvasContext: ctx, viewport }).promise;
      return { blob: await canvasJpeg(canvas), pages: doc.numPages };
    } finally {
      doc.destroy();
    }
  }

  async function makeThumb(f) {
    const cached = await cachedThumb(f.id);
    if (cached) return cached;
    const blob = await fileBlob(f);
    const thumb = /pdf/.test(f.mime) ? (await pdfThumb(blob)).blob : await imageThumb(blob);
    if (thumb) saveThumb(f.id, thumb);
    return thumb;
  }

  // 画面に見えてきたら見本を作る（スクロールしないと見えないものは、まだ読み込まない）
  const thumbObserver = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        thumbObserver.unobserve(e.target);
        fillThumb(e.target);
      });
    }, { rootMargin: '300px' })
    : null;

  const thumbUrls = {};
  async function fillThumb(box) {
    const f = box._file;
    try {
      if (!thumbUrls[f.id]) thumbUrls[f.id] = URL.createObjectURL(await makeThumb(f));
      const img = document.createElement('img');
      img.alt = f.name;
      img.src = thumbUrls[f.id];
      box.replaceChildren(img);
      box.classList.add('ready');
    } catch (e) {
      box.textContent = '見本を出せませんでした';
      box.classList.add('failed');
    }
  }

  async function openFile(f, button) {
    let url;
    const label = button.querySelector('.notice-file-label') || button;
    const text = label.textContent;
    button.disabled = true;
    if (!fileBlobs[f.id]) label.textContent = '読み込んでいます…';
    try {
      url = URL.createObjectURL(await fileBlob(f));
      label.textContent = text;
    } catch (e) {
      label.textContent = e.message === 'gone' ? 'このファイルはもうありません' : '開けませんでした（もう一度押す）';
      button.disabled = false;
      return;
    }
    button.disabled = false;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    // PDF・写真はそのまま開く。そのほかは保存する
    if (!/pdf|^image\//.test(f.mime)) a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function filesList(files) {
    const ul = document.createElement('ul');
    ul.className = 'notice-files';
    files.forEach((f) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'notice-file';
      if (canPreview(f)) {
        // 見本つき：押すと大きく開く
        b.classList.add('has-thumb');
        const box = document.createElement('span');
        box.className = 'notice-thumb';
        box.textContent = '見本を読み込んでいます…';
        box._file = f;
        b.appendChild(box);
        if (thumbObserver) thumbObserver.observe(box);
        else fillThumb(box);
      }
      const label = document.createElement('span');
      label.className = 'notice-file-label';
      label.textContent = `${fileIcon(f.mime)} ${f.name}（${formatSize(f.size)}）`;
      b.appendChild(label);
      b.addEventListener('click', () => openFile(f, b));
      li.appendChild(b);
      ul.appendChild(li);
    });
    return ul;
  }

  // ---------- コメント ----------
  // まだ見ていないコメント（自分が書いたものは除く）。コメント欄を開くと「見た」になる
  function seenComments() {
    try {
      return JSON.parse(localStorage.getItem(SEEN_COMMENT_KEY) || '{}') || {};
    } catch (e) {
      return {};
    }
  }
  function newComments(n) {
    const seenAt = seenComments()[n.id] || 0;
    const mine = mineCommentIds();
    return (n.comments || []).filter((c) => c.at > seenAt && !mine.has(c.id));
  }
  function markCommentsSeen(n) {
    const last = Math.max(0, ...(n.comments || []).map((c) => c.at));
    if (!last) return;
    const seen = seenComments();
    seen[n.id] = last;
    try {
      localStorage.setItem(SEEN_COMMENT_KEY, JSON.stringify(seen));
    } catch (e) {
      // 覚えられなくても、次に開いたときにもう一度「新しい」と出るだけ
    }
    renderBadge();
  }
  const newCommentTotal = () => (items || []).reduce((sum, n) => sum + newComments(n).length, 0);

  // ---------- スレッド（テーマごとの話し合い。Teams のスレッドのように、みんなが返信を重ねる） ----------
  // 一覧：最後に書きこみがあった順に、テーマ・立てた人・返信の数だけを並べる。押すとそのスレッドが開く
  // 開いたスレッド：最初の書きこみと返信をすべて。返信には写真・ファイルもつけられる
  let openId = null; // 開いているスレッド
  // 名前ごとの色の丸（同じ人はいつも同じ色）
  const AV_COLORS = ['#1450B4', '#E3B514', '#3E86B0', '#E0603A', '#2F9E6A', '#8B5BC4', '#D9478C', '#1B1D21'];
  function hashOf(t) {
    let h = 0;
    for (const ch of String(t || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return h;
  }
  // 人ごとの顔：江戸のキャラクター（edo-faces.js）。頭文字だと「日野」と「ひろみ」のように重なるので、顔で見分ける
  const FACE_ORDER_KEY = 'practice-app-face-order'; // メンバー登録の早い順（クラブを読む前でも同じ顔になるように）
  function assignFaces() {
    if (typeof edoAssign !== 'function') return;
    // 持ち主（タカシ）の端末では、自分の名前をマスター（マエストロの顔）にする
    if (isOwner() && typeof edoAddMasterName === 'function') {
      edoAddMasterName(settings.noticeName || CONTACT_NAME);
      if (window.ClubUI && ClubUI.myName) edoAddMasterName(ClubUI.myName());
    }
    let members = [];
    if (window.ClubUI && ClubUI.loaded && ClubUI.loaded()) {
      members = ClubUI.memberNames();
      try { localStorage.setItem(FACE_ORDER_KEY, JSON.stringify(members)); } catch (e) { /* とっておけなくてもよい */ }
    } else {
      try { members = JSON.parse(localStorage.getItem(FACE_ORDER_KEY) || '[]') || []; } catch (e) { members = []; }
    }
    // メンバーでない名前（古い書きこみの名前など）は、初めて書いた順にあとから
    const others = [];
    items.forEach((n) => {
      others.push({ name: n.name || CONTACT_NAME, at: n.at || 0 });
      (n.comments || []).forEach((c) => others.push({ name: c.name, at: c.at || 0 }));
    });
    others.sort((x, y) => x.at - y.at);
    edoAssign([...members, ...others.map((o) => o.name)]);
  }
  function avatar(name, small) {
    const a = document.createElement('span');
    a.className = 'th-av' + (small ? ' sm' : '');
    a.title = name || '';
    if (typeof edoFaceSvg === 'function') {
      a.classList.add('face');
      a.innerHTML = edoFaceSvg(name || '？', small ? 26 : 34);
      return a;
    }
    const c = AV_COLORS[hashOf(name) % AV_COLORS.length];
    a.style.background = c;
    if (c === '#E3B514') a.style.color = '#1B1D21';
    a.textContent = [...String(name || '？')][0];
    return a;
  }
  // 24時間以内の返信が3つ以上なら「盛り上がり中」
  const isHot = (n) => (n.comments || []).filter((c) => Date.now() - c.at < 86400000).length >= 3;

  // 送れたら、音符がぱっと舞う
  function celebrate() {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const box = document.createElement('div');
    box.className = 'th-confetti';
    const marks = ['♪', '♫', '🎺', '✨', '♪', '🎵', '♬', '✨', '♪', '🎉'];
    marks.forEach((m, i) => {
      const sp = document.createElement('span');
      sp.textContent = m;
      sp.style.left = `${8 + i * 9}%`;
      sp.style.animationDelay = `${(i % 5) * 0.06}s`;
      sp.style.color = AV_COLORS[i % AV_COLORS.length];
      box.appendChild(sp);
    });
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 1600);
  }
  const lastAt = (n) => Math.max(n.at || 0, n.edited || 0, ...(n.comments || []).map((c) => c.at || 0));
  // 書きかけの返信（描き直しても・閉じても消えない）
  const REPLY_DRAFT_KEY = 'practice-app-thread-drafts';
  function replyDrafts() {
    try {
      return JSON.parse(localStorage.getItem(REPLY_DRAFT_KEY) || '{}') || {};
    } catch (e) {
      return {};
    }
  }
  function saveReplyDraft(id, text) {
    const d = replyDrafts();
    if (text) d[id] = text;
    else delete d[id];
    try {
      localStorage.setItem(REPLY_DRAFT_KEY, JSON.stringify(d));
    } catch (e) {}
  }
  let replySending = false;
  const glowReplies = new Set(); // いま光らせている返信

  function replies(n) {
    const comments = n.comments || [];
    const wrap = document.createElement('div');
    wrap.className = 'notice-thread open';
    // 新しい返信は、少しのあいだ光らせて、最初の1つまで動かす
    const freshReplies = newComments(n);
    if (freshReplies.length) {
      markCommentsSeen(n);
      freshReplies.forEach((c) => glowReplies.add(c.id));
      setTimeout(() => {
        const first = document.querySelector(`[data-reply="${CSS.escape(freshReplies[0].id)}"]`);
        if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 350);
      setTimeout(() => freshReplies.forEach((c) => {
        glowReplies.delete(c.id);
        document.querySelectorAll(`[data-reply="${CSS.escape(c.id)}"]`).forEach((el) => el.classList.remove('th-new'));
      }), 10000);
    }
    const mine = mineCommentIds();
    const list = document.createElement('div');
    list.className = 'notice-comments';
    if (!comments.length) {
      const p = document.createElement('p');
      p.className = 'th-empty';
      p.textContent = 'まだ返信はありません。一番乗りでどうぞ！ 🎺';
      list.appendChild(p);
    }
    comments.forEach((c) => {
      const row = document.createElement('div');
      row.className = 'th-row' + (mine.has(c.id) ? ' mine' : '');
      row.appendChild(avatar(c.name));
      const item = document.createElement('div');
      item.className = 'notice-comment th-bubble' + (mine.has(c.id) ? ' mine' : '') + (glowReplies.has(c.id) ? ' th-new' : '');
      item.dataset.reply = c.id;
      row.appendChild(item);
      const head = document.createElement('div');
      head.className = 'notice-comment-head';
      const who = document.createElement('span');
      who.className = 'notice-author';
      who.textContent = c.name;
      const when = document.createElement('span');
      when.className = 'notice-date';
      when.textContent = formatDate(c.at);
      head.append(who, when);
      if (isOwner() || mine.has(c.id)) head.appendChild(commentDelete(n, c));
      item.appendChild(head);
      if (c.body) {
        const body = document.createElement('p');
        body.className = 'notice-comment-body';
        fillWithLinks(body, c.body);
        item.appendChild(body);
      }
      if (c.files && c.files.length) item.appendChild(filesList(c.files));
      list.appendChild(row);
    });
    wrap.appendChild(list);

    if (!writerName()) {
      const p = document.createElement('p');
      p.className = 'note small-note';
      p.textContent = '返信するには、下でお名前を入れてください。';
      wrap.appendChild(p);
      return wrap;
    }
    const form = document.createElement('form');
    form.className = 'notice-comment-form notice-reply-form';
    const input = document.createElement('textarea');
    input.rows = 2;
    input.maxLength = 500;
    input.placeholder = 'ひとこと返信しよう…';
    input.value = replyDrafts()[n.id] || '';
    const row = document.createElement('div');
    row.className = 'notice-reply-row';
    const attach = document.createElement('label');
    attach.className = 'btn small notice-attach-btn';
    attach.textContent = '📷 写真・ファイル';
    const fileIn = document.createElement('input');
    fileIn.type = 'file';
    fileIn.multiple = true;
    fileIn.hidden = true;
    attach.appendChild(fileIn);
    const send = document.createElement('button');
    send.type = 'submit';
    send.className = 'ens-btn gold';
    send.textContent = '送る ➤';
    row.append(attach, send);
    const pickedUl = document.createElement('ul');
    pickedUl.className = 'notice-files notice-picked';
    const note = document.createElement('p');
    note.className = 'note small-note notice-send-note';
    form.append(input, pickedUl, row);
    wrap.append(form, note);
    const grow = () => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 220)}px`;
    };
    if (input.value) setTimeout(grow, 0);
    input.addEventListener('input', () => {
      grow();
      saveReplyDraft(n.id, input.value);
    });

    let files = [];
    const showPicked = () => {
      pickedUl.innerHTML = '';
      files.forEach((f, i) => {
        const li = document.createElement('li');
        const span = document.createElement('span');
        span.className = 'notice-file';
        span.textContent = `${fileIcon(f.type)} ${f.name}（${formatSize(f.size)}）`;
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'notice-unpick';
        x.setAttribute('aria-label', `${f.name} を外す`);
        x.textContent = '×';
        x.addEventListener('click', () => {
          files.splice(i, 1);
          showPicked();
        });
        li.append(span, x);
        pickedUl.appendChild(li);
      });
    };
    fileIn.addEventListener('change', async () => {
      const chosen = [...fileIn.files];
      fileIn.value = '';
      send.disabled = true;
      const notes = [];
      for (const original of chosen) {
        if (files.length >= FILE_COUNT) {
          notes.push(`つけられるのは${FILE_COUNT}つまでです。`);
          break;
        }
        let f = original;
        if (/^image\//.test(f.type)) {
          note.textContent = '写真を小さくしています…';
          f = await shrinkPhoto(f).catch(() => original);
        }
        if (f.size > FILE_MAX) notes.push(`「${f.name}」は大きすぎます（10MBまで）。`);
        else files.push(f);
      }
      note.textContent = [...new Set(notes)].join(' ');
      send.disabled = false;
      showPicked();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (replySending) return; // 2回押しても1回だけ
      const body = input.value.trim();
      if (!body && !files.length) return;
      replySending = true;
      send.disabled = true;
      try {
        const ids = [];
        for (let i = 0; i < files.length; i++) {
          note.textContent = `ファイルを送っています（${i + 1}/${files.length}）…`;
          const up = await post({ action: 'notice-upload', ownerKey: isOwner() ? ownerKey() : undefined, reader: readerId(), fileName: files[i].name, mime: files[i].type || 'application/octet-stream', data: await readBase64(files[i]) });
          if (!up.ok) throw new Error(up.error === 'size' ? 'size' : 'upload');
          ids.push(up.file.id);
        }
        note.textContent = '送っています…';
        const res = await post({ action: 'notice-comment', notice: n.id, ownerKey: isOwner() ? ownerKey() : undefined, reader: readerId(), name: writerName(), body, files: ids });
        if (!res.ok) {
          note.textContent = res.error === 'wait'
            ? '続けて送るときは、少し待ってからにしてください。'
            : res.error === 'gone'
              ? 'このスレッドは消されています。'
              : res.error === 'empty' && files.length
                ? '写真だけの返信は、タカシの準備（受け取り口の貼り直し）が終わるとできるようになります。ひとこと添えて送ってください。'
                : '送れませんでした。もう一度ためしてください。';
          return;
        }
        addMineComment(res.id);
        saveReplyDraft(n.id, '');
        input.value = '';
        n.comments = [...comments, { id: res.id, at: Date.now(), name: writerName(), body, files: [] }];
        if (ids.length && res.files == null) {
          // 古い受け取り口では写真が返信に付かない
          alert('文は送れましたが、写真・ファイルはまだ返信に付けられません（タカシの準備待ち）。');
        }
        files = [];
        celebrate();
        await loadList(true).catch(() => {});
        renderList();
        const all = document.querySelectorAll('#noticeList .notice-comment');
        if (all.length) all[all.length - 1].scrollIntoView({ block: 'center' });
      } catch (err) {
        note.textContent = err && err.message === 'size'
          ? 'ファイルが大きすぎて送れませんでした（10MBまで）。'
          : '送れませんでした。電波のよいところで、もう一度「返信する」を押してください（書いた文は残っています）。';
      } finally {
        replySending = false;
        send.disabled = false;
      }
    });
    return wrap;
  }

  function commentDelete(n, c) {
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'notice-comment-del';
    del.textContent = '消す';
    let armed = false;
    del.addEventListener('click', async () => {
      if (!armed) {
        armed = true;
        del.textContent = 'もう一度押すと消えます';
        setTimeout(() => {
          armed = false;
          del.textContent = '消す';
        }, 3000);
        return;
      }
      del.disabled = true;
      try {
        const res = await post({ action: 'notice-comment-delete', ownerKey: isOwner() ? ownerKey() : undefined, reader: readerId(), id: c.id });
        if (!res.ok) throw new Error(res.error);
        n.comments = (n.comments || []).filter((x) => x.id !== c.id);
        await loadList(true).catch(() => {});
        renderList();
      } catch (e) {
        del.disabled = false;
        del.textContent = '消せませんでした';
      }
    });
    return del;
  }

  // force でなければ、とっておいた一覧（1か月以内）をそのまま使う
  async function loadList(force = false) {
    if (!force && loadedAt && Date.now() - loadedAt < LIST_KEEP) return items;
    const res = await fetch(`${NOTICE_URL}?action=notice-list`);
    const data = await res.json();
    if (!data.ok) throw new Error('list');
    items = data.items || [];
    loadedAt = Date.now();
    try {
      localStorage.setItem(LIST_KEY, JSON.stringify({ items, at: loadedAt }));
    } catch (e) {
      // 保存できなくても、次に開いたときに読み直すだけ
    }
    return items;
  }

  // 前に読んでから5分たったか（サーバー側も一覧をとっておくので、読み直しは軽い）
  const listOld = () => !loadedAt || Date.now() - loadedAt > LIST_FRESH;

  // 持ち主だけ：通知の届き方。「届く人」と「届いていない人」（読んだことはあるのに、通知を受け取る端末がない人）
  async function renderPushStatus() {
    let r;
    try {
      r = await post({ action: 'push-status', ownerKey: ownerKey() });
    } catch (e) {
      return;
    }
    if (!r || !r.ok) return; // 受け取り口がまだ古い版のときは、台数だけ出す
    const box = $('noticeDevices');
    box.textContent = '';
    const on = {};
    const onNames = [];
    const trouble = [];
    r.devices.forEach((d) => {
      const name = d.name || '（名前なし）';
      on[d.name] = true;
      onNames.push(name);
      // 最後に送ったときに届かなかった端末
      if (d.lastError) trouble.push(`${name}（${d.lastError}）`);
    });
    // 今の登録メンバーだけを見る（前の名前・テスト用の名前は、読んだ記録に残っていても出さない）。
    // 名簿がまだ読めていないときだけ、記録にある名前をそのまま出す
    const roster = window.ClubUI && window.ClubUI.loaded() ? window.ClubUI.memberNames() : [];
    const seenAt = r.members || {};
    const off = (roster.length ? roster : Object.keys(seenAt))
      .filter((name) => !on[name])
      .sort((a, b) => (seenAt[b] || 0) - (seenAt[a] || 0));
    const line = (cls, label, names) => {
      const p = document.createElement('p');
      p.className = `notice-status ${cls}`;
      const b = document.createElement('b');
      b.textContent = label;
      p.append(b, names.length ? names.join('、') : 'なし');
      box.appendChild(p);
    };
    line('ok', `通知が届く端末（${onNames.length}台）：`, onNames);
    line(off.length ? 'warn' : 'ok', `通知が届いていない人（${off.length}人）：`, off);
    if (trouble.length) line('warn', '前回、通知が届かなかった端末：', trouble);
    if (off.length) {
      const p = document.createElement('p');
      p.className = 'note small-note';
      p.textContent = '届いていない人は、残響を開くと画面の上に「通知をオンにする」が出ます。iPhone の人は、ホーム画面に追加してから開いてもらってください。';
      box.appendChild(p);
    }
    box.hidden = false;
  }

  // アプリを閉じているあいだに通知が届いていたら（sw.js が印を残す）、読み直す
  async function pushArrived() {
    try {
      if (!window.caches) return false;
      const cache = await caches.open('zankyo-badge');
      if (!(await cache.match('notice-stale'))) return false;
      await cache.delete('notice-stale');
      return true;
    } catch (e) {
      return false;
    }
  }

  // an updated notice counts as new again: it is "seen" per version (id, or id:time of the last update)
  const seenKey = (n) => (n.edited ? `${n.id}:${n.edited}` : n.id);

  // 既読にしたあとも、スレッドの画面を閉じるまでは「新着」の印を残すもの（どれが新しいかわかるように）
  const shownNew = new Set();

  function unreadItems() {
    const seen = seenIds();
    return items.filter((n) => !seen.has(seenKey(n)));
  }
  const unreadIds = () => unreadItems().map((n) => n.id);

  // 上の「お知らせ」ボタンの赤い印と、ホーム画面のアイコンの数字
  function renderBadge() {
    const count = unreadIds().length + newCommentTotal(); // まだ見ていないコメントも数える
    $('noticeDot').hidden = count === 0;
    $('openNotice').classList.toggle('has-new', count > 0); // 読んでいないお知らせがあると、ベルが揺れる
    $('noticeDot').textContent = count > 9 ? '9+' : String(count || '');
    // 下のタブ「お知らせ」にも同じ数を出す（上のお知らせボタンは、下のタブにまとめたので出していない）
    const tabDot = document.getElementById('mtabNoticeBadge');
    if (tabDot) {
      tabDot.hidden = count === 0;
      tabDot.textContent = count > 9 ? '9+' : String(count || '');
    }
    try {
      if (navigator.setAppBadge) {
        if (count) navigator.setAppBadge(count);
        else navigator.clearAppBadge();
      }
      if (window.caches) caches.open('zankyo-badge').then((c) => c.put('count', new Response(String(count)))).catch(() => {});
    } catch (e) {
      // 数字を出せない端末もある
    }
  }

  window.noticeRefreshBadge = renderBadge; // 読んだ印を控えと合わせたとき（keep.js）

  async function refreshBadge(force = false) {
    try {
      const arrived = await pushArrived();
      await loadList(force || arrived || listOld());
      renderBadge();
    } catch (e) {
      // つながらないときは、次の機会に
    }
  }

  // ---------- 画面 ----------
  // 文章の中の https://… を押せるリンクにして入れる（文字はそのまま。HTML としては読まない）
  function fillWithLinks(el, text) {
    el.textContent = '';
    const re = /https?:\/\/[^\s<>"「」『』（）、。]+/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      const url = m[0].replace(/[).,!?:;'\]]+$/, '');
      if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
      const a = document.createElement('a');
      a.href = url;
      a.textContent = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'notice-link';
      a.addEventListener('click', (e) => e.stopPropagation());
      el.appendChild(a);
      last = m.index + url.length;
      re.lastIndex = last;
    }
    if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
  }

  function formatDate(ms) {
    const d = new Date(ms);
    const days = '日月火水木金土';
    return `${d.getMonth() + 1}月${d.getDate()}日（${days[d.getDay()]}）${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function renderList() {
    const box = $('noticeList');
    // 返信を書いている途中なら描き直さない（書いたものが消えないように。書きかけは端末にもとってある）
    const a = document.activeElement;
    if (a && a.tagName === 'TEXTAREA' && box.contains(a) && a.value) return;
    box.innerHTML = '';
    assignFaces();
    const opened = openId ? items.find((x) => x.id === openId) : null;
    if (openId && !opened) openId = null;
    $('noticePageNews').classList.toggle('in-thread', !!opened);
    if (opened) {
      renderThread(opened, box);
      return;
    }
    if (!items.length) {
      box.innerHTML = '<p class="note notice-empty">スレッドはまだありません。「＋ 新しいスレッド」で、話したいテーマを立ててください。</p>';
      return;
    }
    const seen = seenIds();
    [...items].sort((x, y) => lastAt(y) - lastAt(x)).forEach((n) => {
      const card = document.createElement('article');
      card.className = 'notice-item thread-card th-c' + (hashOf(n.id) % 4) + (!seen.has(seenKey(n)) || shownNew.has(seenKey(n)) ? ' fresh' : '') + (isHot(n) ? ' hot' : '');
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      const head = document.createElement('div');
      head.className = 'notice-item-head';
      const author = document.createElement('span');
      author.className = 'notice-author';
      author.textContent = n.name || CONTACT_NAME; // 名前のない古いお知らせは、持ち主が書いたもの
      head.appendChild(author);
      const date = document.createElement('span');
      date.className = 'notice-date';
      date.textContent = formatDate(n.at);
      head.appendChild(date);
      const evTag = eventTag(n);
      if (evTag) head.appendChild(evTag);
      if (card.classList.contains('fresh')) {
        const tag = document.createElement('span');
        tag.className = 'notice-new';
        tag.textContent = n.edited ? '更新' : '新着';
        head.appendChild(tag);
      }
      const fresh = newComments(n).length;
      if (fresh) {
        card.classList.add('has-new-comment');
        const tag = document.createElement('span');
        tag.className = 'notice-new-comment';
        tag.textContent = `💬 新しい返信 ${fresh}`;
        head.appendChild(tag);
      }
      if (isHot(n)) {
        const hot = document.createElement('span');
        hot.className = 'th-hot';
        hot.textContent = '🔥 盛り上がり中';
        head.appendChild(hot);
      }
      card.appendChild(head);
      const h = document.createElement('h3');
      h.className = 'notice-item-title';
      h.textContent = n.title || (n.body || '').split('\n')[0].slice(0, 40) || '（写真）';
      card.appendChild(h);
      const cs = n.comments || [];
      const last = cs[cs.length - 1];
      const preview = document.createElement('p');
      preview.className = 'thread-preview';
      const src = last ? `${last.name}：${last.body || '📎 写真・ファイル'}` : (n.title ? n.body : '');
      preview.textContent = (src || '').replace(/\s+/g, ' ').slice(0, 70);
      if (preview.textContent) card.appendChild(preview);
      const meta = document.createElement('p');
      meta.className = 'thread-meta';
      const clips = (n.files || []).length + cs.reduce((s, c) => s + ((c.files || []).length), 0);
      meta.textContent = `💬 ${cs.length}${clips ? `　📷 ${clips}` : ''}${last ? `　${formatDate(last.at)}` : ''}`;
      // 話している人たち（色の丸を重ねて）
      const foot = document.createElement('div');
      foot.className = 'th-foot';
      const people = document.createElement('span');
      people.className = 'th-people';
      const names = [...new Set([n.name || CONTACT_NAME, ...cs.map((c) => c.name)])];
      names.slice(0, 6).forEach((nm) => people.appendChild(avatar(nm, true)));
      if (names.length > 6) {
        const more = document.createElement('span');
        more.className = 'th-more';
        more.textContent = `+${names.length - 6}`;
        people.appendChild(more);
      }
      foot.append(people, meta);
      card.appendChild(foot);
      const open = (e) => {
        if (e.target.closest('.notice-event-tag')) return;
        openThread(n.id);
      };
      card.addEventListener('click', open);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(e); });
      box.appendChild(card);
    });
  }

  function openThread(id) {
    openId = id;
    $('noticeCompose').hidden = true;
    $('noticeSendNote').textContent = '';
    renderList();
    const v = $('noticeView');
    if (v) v.scrollTop = 0;
  }
  // イベントの画面などから、決まったスレッドを開く
  window.openThreadById = async (id) => {
    await openNotice(id);
    if (openId !== id && items.some((x) => x.id === id)) openThread(id); // 読み直して、はじめて見つかったとき
  };
  function closeThread() {
    openId = null;
    renderList();
    const v = $('noticeView');
    if (v) v.scrollTop = 0;
  }

  function renderThread(n, box) {
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'btn small thread-back';
    back.textContent = '← スレッドの一覧';
    back.addEventListener('click', closeThread);
    box.appendChild(back);
    const mine = mineIds();
    const card = document.createElement('article');
    card.className = 'notice-item thread-open th-c' + (hashOf(n.id) % 4);
    const head = document.createElement('div');
    head.className = 'notice-item-head';
    head.appendChild(avatar(n.name || CONTACT_NAME, true));
    const author = document.createElement('span');
    author.className = 'notice-author';
    author.textContent = n.name || CONTACT_NAME;
    head.appendChild(author);
    const date = document.createElement('span');
    date.className = 'notice-date';
    date.textContent = formatDate(n.at);
    head.appendChild(date);
    const evTag = eventTag(n);
    if (evTag) head.appendChild(evTag);
    card.appendChild(head);
    if (n.title) {
      const h = document.createElement('h3');
      h.className = 'notice-item-title';
      h.textContent = n.title;
      card.appendChild(h);
    }
    if (n.body) {
      const p = document.createElement('p');
      p.className = 'notice-item-body';
      fillWithLinks(p, n.body);
      card.appendChild(p);
    }
    if (n.files && n.files.length) card.appendChild(filesList(n.files));
    if (n.edited) {
      const e = document.createElement('p');
      e.className = 'notice-edited';
      e.textContent = `${formatDate(n.edited)} に更新`;
      card.appendChild(e);
    }
    if (isOwner()) card.appendChild(ownerTools(n));
    else if (mine.has(n.id)) {
      const wrap = document.createElement('div');
      wrap.className = 'notice-mine';
      wrap.appendChild(editButton(n));
      wrap.appendChild(deleteButton(n));
      card.appendChild(wrap);
    }
    box.appendChild(card);
    const h2 = document.createElement('h4');
    h2.className = 'thread-replies-head';
    h2.textContent = `💬 返信 ${(n.comments || []).length}件`;
    box.appendChild(h2);
    box.appendChild(replies(n));
  }

  // 消すボタン（2回押すと消える）。持ち主はどれでも、ほかの人は自分が書いたものだけ
  function deleteButton(n) {
    const del = document.createElement('button');
    del.className = 'btn small notice-del';
    del.textContent = '消す';
    let armed = false;
    del.addEventListener('click', async () => {
      if (!armed) {
        armed = true;
        del.textContent = 'もう一度押すと消えます';
        setTimeout(() => {
          armed = false;
          del.textContent = '消す';
        }, 3000);
        return;
      }
      del.disabled = true;
      try {
        const res = await post({ action: 'notice-delete', ownerKey: isOwner() ? ownerKey() : undefined, reader: readerId(), id: n.id });
        if (!res.ok) throw new Error(res.error);
        await loadList(true).catch(() => {
          items = items.filter((x) => x.id !== n.id);
        });
        renderList();
      } catch (e) {
        del.disabled = false;
        del.textContent = '消せませんでした';
      }
    });
    return del;
  }

  // 持ち主だけ：だれがいつ読んだかと、消すボタン
  function ownerTools(n) {
    const wrap = document.createElement('div');
    wrap.className = 'notice-owner';
    const list = reads[n.id] || [];
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = `既読 ${list.length}人`;
    details.appendChild(summary);
    const ul = document.createElement('ul');
    list.sort((a, b) => a.at - b.at).forEach((r) => {
      const li = document.createElement('li');
      li.textContent = `${r.name || '（名前なし）'}　${formatDate(r.at)}`;
      ul.appendChild(li);
    });
    if (!list.length) {
      const li = document.createElement('li');
      li.textContent = 'まだだれも読んでいません';
      ul.appendChild(li);
    }
    details.appendChild(ul);
    wrap.appendChild(details);
    const tools = document.createElement('div');
    tools.className = 'notice-tools';
    tools.appendChild(editButton(n));
    tools.appendChild(deleteButton(n));
    wrap.appendChild(tools);
    return wrap;
  }

  // なおす：書いた本人（持ち主はどれでも）が、あとから見出しや本文を直したり書き足したりする
  let editingId = null;
  function editButton(n) {
    const b = document.createElement('button');
    b.className = 'btn small notice-edit';
    b.textContent = 'なおす';
    b.addEventListener('click', () => {
      editingId = n.id;
      $('noticeTitleInput').value = n.title || '';
      $('noticeBodyInput').value = n.body || '';
      $('noticeSend').textContent = '更新する';
      fillEventSel(n.id);
      $('noticeAttachBox').hidden = true; // 添付はそのまま（なおすのは見出しと本文だけ）
      $('noticeCompose').hidden = false;
      $('noticeWrite').hidden = true;
      $('noticeSendNote').textContent = '直したら「更新する」を押してください。読んだ人にも、もう一度お知らせします。';
      $('noticeCompose').scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('noticeBodyInput').focus();
    });
    return b;
  }
  function stopEditing() {
    editingId = null;
    $('noticeSend').textContent = '全員に送る';
    $('noticeAttachBox').hidden = false;
  }

  // どのイベントの話か（イベントの札）：メンバー登録した人だけ選べる（club.js）
  function fillEventSel(noticeId) {
    const club = window.ClubUI;
    const ok = !!(club && club.isMember());
    $('noticeEventRow').hidden = !ok;
    if (!ok) return;
    const cur = noticeId ? club.eventOfNotice(noticeId) : null;
    const sel = $('noticeEventSel');
    sel.innerHTML = '';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = '（イベントの話ではない）';
    sel.appendChild(none);
    club.tagChoices().forEach((e) => {
      const o = document.createElement('option');
      o.value = e.id;
      o.textContent = e.title;
      sel.appendChild(o);
    });
    sel.value = cur ? cur.id : '';
  }
  async function saveEventTag(noticeId) {
    const club = window.ClubUI;
    if (!club || !club.isMember() || $('noticeEventRow').hidden) return;
    try {
      await club.tagNotice(noticeId, $('noticeEventSel').value);
    } catch (e) {}
  }
  function eventTag(n) {
    const club = window.ClubUI;
    const ev = club && club.eventOfNotice(n.id);
    if (!ev) return null;
    const b = document.createElement('button');
    b.className = 'notice-event-tag';
    b.textContent = ev.title;
    b.addEventListener('click', () => {
      closeNotice();
      club.openEvent(ev.id);
    });
    return b;
  }

  // 書くときの名前（持ち主は名前を入れていなければ「タカシ」）
  const writerName = () => settings.noticeName || (isOwner() ? CONTACT_NAME : '');

  function renderName() {
    const named = !!settings.noticeName;
    $('noticeNameForm').hidden = named || isOwner();
    $('noticeMe').hidden = !named;
    $('noticeMeName').textContent = settings.noticeName || '';
    // 名前が決まっていれば、だれでも「＋ 書く」が使える
    $('noticeOwnerBar').hidden = !writerName();
  }

  // ---------- 通知 ----------
  function isIos() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  }
  function pushSupported() {
    return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  }

  function renderPush() {
    const card = $('noticePushCard');
    const text = $('noticePushText');
    const button = $('noticePushOn');
    if (!NOTICE_VAPID_KEY) {
      card.hidden = true; // 通知の準備（Firebase の設定）がまだ
      return;
    }
    card.hidden = false;
    button.hidden = true;
    if (!pushSupported()) {
      text.textContent = isIos() && !isStandalone()
        ? 'iPhone は、このアプリをホーム画面に追加して開くと、通知を受け取れるようになります。'
        : 'この端末では、通知を受け取れません。アプリを開いたときに新しい書きこみが出ます。';
      return;
    }
    if (Notification.permission === 'denied') {
      text.textContent = '通知が止められています。受け取るには、端末の設定でこのアプリの通知を許可してください。';
      return;
    }
    if (Notification.permission === 'granted' && localStorage.getItem(TOKEN_KEY)) {
      text.textContent = 'この端末は、スレッドの新しい書きこみを通知で受け取ります。';
      return;
    }
    text.textContent = 'スレッドに新しい書きこみがあったら、スマホに通知でお知らせします。';
    button.hidden = false;
  }

  async function fcmToken() {
    if (!window.firebase || !firebase.messaging) {
      await loadScript(`${FIREBASE_SDK}firebase-app-compat.js`);
      await loadScript(`${FIREBASE_SDK}firebase-messaging-compat.js`);
    }
    if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
    const registration = await navigator.serviceWorker.ready;
    return firebase.messaging().getToken({ vapidKey: NOTICE_VAPID_KEY, serviceWorkerRegistration: registration });
  }

  async function registerPush() {
    const token = await fcmToken();
    if (!token) throw new Error('token');
    // 持ち主の端末だと伝える（どの端末で書いたお知らせのコメントも、持ち主の端末に通知が届くように）
    const res = await post({ action: 'push-register', token, reader: readerId(), name: settings.noticeName || (isOwner() ? CONTACT_NAME : ''), ownerKey: isOwner() ? ownerKey() : undefined });
    if (!res.ok) throw new Error('register');
    localStorage.setItem(TOKEN_KEY, JSON.stringify({ token, at: Date.now(), owner: isOwner() }));
  }

  // 通知をオンにする（お知らせの画面のボタンと、画面の上の「通知をオンにする」の両方から）
  async function enablePush() {
    const permission = await Notification.requestPermission();
    if (permission === 'granted') await registerPush();
    usage.track('push');
    renderPush();
    renderNudge();
  }

  $('noticePushOn').addEventListener('click', async () => {
    const button = $('noticePushOn');
    button.disabled = true;
    try {
      await enablePush();
    } catch (e) {
      $('noticePushText').textContent = '通知の登録ができませんでした。電波のよいところで、もう一度お試しください。';
    }
    button.disabled = false;
  });

  // 残響の連絡はこのアプリだけなので、通知がオフの人には、開くたびに画面の上で知らせる
  function pushOff() {
    if (!NOTICE_VAPID_KEY) return '';
    if (!pushSupported()) return isIos() && !isStandalone() ? 'ios' : '';
    if (Notification.permission === 'denied') return 'denied';
    if (Notification.permission === 'granted') return '';
    return 'off';
  }
  function renderNudge() {
    const state = pushOff();
    const show = !!state && $('noticeIntro').hidden;
    $('noticeNudge').hidden = !show;
    if (!show) return;
    $('noticeNudgeText').textContent = state === 'ios'
      ? '残響からの連絡（スレッド・返信）は通知で届きます。iPhone は、このアプリをホーム画面に追加して、そこから開くと通知を受け取れます。'
      : state === 'denied'
        ? '残響からの連絡（スレッド・返信）が通知で届きません。端末の設定で、このアプリ（またはブラウザ）の通知を「許可」にしてください。'
        : '残響からの連絡（スレッド・返信）は通知で届きます。オンにしないと、新しい連絡に気づけません。';
    $('noticeNudgeOn').hidden = state !== 'off';
  }
  $('noticeNudgeOn').addEventListener('click', async () => {
    if (!settings.noticeName) {
      openNotice(); // 先にお名前を入れてもらう（だれに届くかわかるように）
      return;
    }
    const button = $('noticeNudgeOn');
    button.disabled = true;
    try {
      await enablePush();
    } catch (e) {
      $('noticeNudgeText').textContent = '通知の登録ができませんでした。電波のよいところで、もう一度押してください。';
    }
    button.disabled = false;
  });

  // 通知の宛先は時々変わるので、許可済みの端末は1日に1回だけ確かめ直す
  async function refreshPushToken() {
    if (!NOTICE_VAPID_KEY || !pushSupported() || Notification.permission !== 'granted') return;
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
    } catch (e) {
      saved = null;
    }
    // 持ち主の端末なのに、まだ持ち主として登録していないときは、すぐに登録し直す
    if (saved && Date.now() - saved.at < 86400000 && !!saved.owner === isOwner()) return;
    try {
      await registerPush();
    } catch (e) {
      // 次に開いたときにもう一度
    }
  }

  // ---------- 開く・閉じる ----------
  // 新しい版への切りかえ（update.js）は、スレッドを書いている途中・送っている途中は待ってもらう
  window.noticeBusy = () => replySending || !$('noticeCompose').hidden ||
    [...document.querySelectorAll('#noticeList textarea')].some((t) => t.value.trim());

  // threadId があれば、そのスレッドを開く（通知から。とっておいた一覧にあれば、読み直しを待たずにすぐ出す）
  async function openNotice(threadId) {
    hideIntro();
    shownNew.clear();
    openId = threadId && items.some((x) => x.id === threadId) ? threadId : null; // ふつうは開くたびにスレッドの一覧から
    $('noticeView').hidden = false;
    document.body.style.overflow = 'hidden';
    renderName();
    renderPush();
    $('noticeCompose').hidden = true;
    $('noticeWrite').hidden = false;
    $('noticeSendNote').textContent = '';
    $('noticeDevices').hidden = true;
    showPage('news');
    await showList(false);
  }

  // 一覧を出す。とっておいた一覧があればすぐ出し、読みに行くのは必要なときだけ
  async function showList(force) {
    const arrived = await pushArrived();
    force = force || arrived || listOld();
    const cached = loadedAt && Date.now() - loadedAt < LIST_KEEP;
    let loadFailed = false;
    if (cached) {
      markRead(); // ネットを待たずに、すぐ既読にする
      renderList();
    }
    if (!cached || force) {
      if (!cached) $('noticeList').innerHTML = '<p class="note notice-empty">読み込んでいます…</p>';
      try {
        await loadList(true);
        markRead();
        renderList();
      } catch (e) {
        if (!cached) {
          $('noticeList').innerHTML = '<p class="note notice-empty">スレッドを読み込めませんでした。インターネットにつながっているか確認してください。</p>';
          return false;
        }
        $('noticeSendNote').textContent = 'いまは新しい書きこみを確かめられませんでした。前に読み込んだものを出しています。';
        loadFailed = true;
      }
    }
    // 持ち主だけ：だれが読んだか（これは開くたびに確かめる）
    if (isOwner()) {
      try {
        const r = await post({ action: 'notice-reads', ownerKey: ownerKey() });
        if (r.ok) {
          reads = r.reads || {};
          $('noticeDevices').textContent = `通知を受け取る端末：${r.devices}台`;
          $('noticeDevices').hidden = false;
          renderList();
        }
      } catch (e) {
        // 読んだ人の一覧は、次に開いたときに
      }
      renderPushStatus();
    }
    return !loadFailed;
  }

  // まだ読んでいないお知らせを「読んだ」にする。端末の中ではすぐ既読にして（赤い数字もすぐ減る）、
  // 名前が決まっていれば、読んだことを書いた側に知らせるのは、うしろで送る
  function markRead() {
    const fresh = unreadItems();
    // 持ち主は名前がなくても読んだことにする。ほかの人は名前を入れるまで「新着」のまま
    if (fresh.length && (settings.noticeName || isOwner())) {
      const keys = fresh.map(seenKey);
      keys.forEach((k) => shownNew.add(k));
      if (settings.noticeName) saveReadQueue([...readQueue(), ...fresh.map((n) => n.id)]);
      markSeen(keys);
    }
    renderBadge();
    sendReads();
  }

  function readQueue() {
    try {
      const q = JSON.parse(localStorage.getItem(READ_QUEUE_KEY) || '[]');
      return Array.isArray(q) ? q : [];
    } catch (e) {
      return [];
    }
  }
  function saveReadQueue(ids) {
    try {
      localStorage.setItem(READ_QUEUE_KEY, JSON.stringify([...new Set(ids)].slice(-200)));
    } catch (e) {
      // 保存できない端末では、読んだことが書いた側に伝わらないだけ
    }
  }
  // 送れなかったものは残しておき、次に開いたときにもう一度送る
  let sendingReads = false;
  async function sendReads() {
    if (sendingReads || !settings.noticeName) return;
    sendingReads = true;
    try {
      let ids = readQueue().slice(0, 50); // 受け取り口が一度に受け取るのは50件まで
      while (ids.length) {
        const sent = new Set(ids);
        const res = await post({ action: 'notice-read', reader: readerId(), name: settings.noticeName, ids });
        if (!res.ok) break;
        saveReadQueue(readQueue().filter((id) => !sent.has(id))); // 送っている間に増えたぶんは残す
        ids = readQueue().slice(0, 50);
      }
    } catch (e) {
      // 次に開いたときにもう一度
    }
    sendingReads = false;
  }

  function closeNotice() {
    $('noticeView').hidden = true;
    document.body.style.overflow = '';
    shownNew.clear();
    renderList();
    renderNudge();
  }

  // 新しくできた機能なので、一度お知らせを開くまで、画面の上に案内を出す
  function introDone() {
    try {
      return localStorage.getItem(INTRO_KEY) === '1';
    } catch (e) {
      return false;
    }
  }
  function hideIntro() {
    $('noticeIntro').hidden = true;
    try {
      localStorage.setItem(INTRO_KEY, '1');
    } catch (e) {
      // 保存できなくても、案内がもう一度出るだけ
    }
  }
  if (!isOwner() && !introDone()) $('noticeIntro').hidden = false;
  $('noticeIntroOpen').addEventListener('click', () => {
    usage.track('notice');
    openNotice();
  });

  $('openNotice').addEventListener('click', () => {
    usage.track('notice');
    openNotice();
  });
  $('closeNotice').addEventListener('click', closeNotice);

  $('noticeNameForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('noticeNameInput').value.trim().slice(0, 20);
    if (!name) return;
    // メンバー登録している人は、メンバーの名前もいっしょに変える（イベントの出欠などと同じ名前になるように）
    if (window.ClubUI && ClubUI.renameMe && !(await ClubUI.renameMe(name))) return;
    settings.noticeName = name;
    saveSettings(settings);
    renderName();
    if (sharedPending) applyShared(); // 共有で開いて、名前を入れたところ
    markRead();
    renderList();
    if (localStorage.getItem(TOKEN_KEY)) registerPush().catch(() => {}); // 通知の登録にも名前を入れ直す
  });
  $('noticeRename').addEventListener('click', () => {
    $('noticeNameInput').value = settings.noticeName || '';
    $('noticeNameForm').hidden = false;
    $('noticeNameInput').focus();
  });

  // 新しいお知らせを確かめる（とっておいた一覧を読み直す）
  $('noticeReload').addEventListener('click', async () => {
    const button = $('noticeReload');
    const label = button.textContent;
    const before = new Set(items.map(seenKey));
    button.disabled = true;
    button.textContent = '確かめています…';
    $('noticeSendNote').textContent = '';
    const ok = await showList(true);
    button.disabled = false;
    button.textContent = label;
    // 押したことがわかるように、結果をひとこと出す
    if (ok && !$('noticeSendNote').textContent) {
      const added = items.filter((n) => !before.has(seenKey(n))).length;
      $('noticeSendNote').textContent = added
        ? `新しいスレッドが${added}件ありました。`
        : '確かめました。新しいスレッドはありません。';
    }
  });

  // ---------- 添付を選ぶ ----------
  let picked = [];
  function renderPicked() {
    const ul = $('noticePicked');
    ul.innerHTML = '';
    picked.forEach((f, i) => {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.className = 'notice-file';
      span.textContent = `${fileIcon(f.type)} ${f.name}（${formatSize(f.size)}）`;
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'notice-unpick';
      x.setAttribute('aria-label', `${f.name} を外す`);
      x.textContent = '×';
      x.addEventListener('click', () => {
        picked.splice(i, 1);
        renderPicked();
      });
      li.append(span, x);
      ul.appendChild(li);
    });
  }
  // 写真は、長い辺を2000ピクセルまでに縮めて JPEG にする（小さい写真・動く GIF はそのまま）
  const PHOTO_EDGE = 2000;
  async function shrinkPhoto(file) {
    if (!/^image\//.test(file.type) || /gif|svg/.test(file.type)) return file;
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) {
      return file; // 読めない形式（HEIC など）は、そのまま
    }
    const scale = Math.min(1, PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= 1024 * 1024) {
      bitmap.close();
      return file; // もう十分小さい
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // 透明な部分は白に
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]*$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  }

  $('noticeFileInput').addEventListener('change', async () => {
    const input = $('noticeFileInput');
    const chosen = [...input.files];
    input.value = '';
    await addFiles(chosen);
  });
  async function addFiles(chosen) {
    const notes = [];
    const send = $('noticeSend');
    send.disabled = true;
    for (const original of chosen) {
      if (picked.length >= FILE_COUNT) {
        notes.push(`つけられるのは${FILE_COUNT}つまでです。`);
        break;
      }
      let f = original;
      if (/^image\//.test(f.type)) {
        $('noticeSendNote').textContent = '写真を小さくしています…';
        f = await shrinkPhoto(f).catch(() => original);
      }
      if (f.size > FILE_MAX) notes.push(`「${f.name}」は大きすぎます（10MBまで）。`);
      else picked.push(f);
    }
    send.disabled = false;
    $('noticeSendNote').textContent = [...new Set(notes)].join(' ');
    renderPicked();
    return notes.length === 0;
  }
  function clearPicked() {
    picked = [];
    renderPicked();
  }

  function readBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
  }

  // 選んだ添付を受け取り口に送って、id を集める
  async function uploadPicked() {
    const ids = [];
    for (let i = 0; i < picked.length; i++) {
      const f = picked[i];
      $('noticeSendNote').textContent = `ファイルを送っています（${i + 1}/${picked.length}）…`;
      const res = await post({
        action: 'notice-upload',
        ownerKey: isOwner() ? ownerKey() : undefined,
        reader: readerId(),
        fileName: f.name,
        mime: f.type || 'application/octet-stream',
        data: await readBase64(f),
      });
      if (!res.ok) throw new Error(res.error === 'size' ? 'size' : 'upload');
      ids.push(res.file.id);
    }
    return ids;
  }

  // 名前を入れた人ならだれでも：お知らせを書いて全員に送る
  $('noticeSend').addEventListener('click', async () => {
    const title = $('noticeTitleInput').value.trim();
    const body = $('noticeBodyInput').value.trim();
    if (!title && !body && (editingId || !picked.length)) {
      $('noticeSendNote').textContent = '見出しか本文を書いてください。';
      return;
    }
    $('noticeSend').disabled = true;
    $('noticeSendNote').textContent = '送っています…';
    if (editingId) {
      try {
        const res = await post({ action: 'notice-edit', id: editingId, ownerKey: isOwner() ? ownerKey() : undefined, reader: readerId(), title, body });
        if (!res.ok) throw new Error(res.error);
        markSeen([`${editingId}:${res.edited}`]); // 自分で直したものは「更新」にしない
        await saveEventTag(editingId);
        stopEditing();
        $('noticeTitleInput').value = '';
        $('noticeBodyInput').value = '';
        $('noticeCompose').hidden = true;
        $('noticeWrite').hidden = false;
        $('noticeSendNote').textContent = '更新しました。';
        await loadList(true);
        renderList();
      } catch (e) {
        $('noticeSendNote').textContent = e.message === 'key'
          ? 'まだ準備中です。タカシの作業が終わると、直せるようになります。'
          : '更新できませんでした。インターネットにつながっているか確認してください。';
      }
      $('noticeSend').disabled = false;
      return;
    }
    try {
      let files = [];
      try {
        files = await uploadPicked();
      } catch (e) {
        $('noticeSendNote').textContent = e.message === 'size'
          ? 'ファイルが大きすぎて送れませんでした（10MBまで）。'
          : 'ファイルを送れませんでした。電波のよいところで、もう一度お試しください。';
        $('noticeSend').disabled = false;
        return;
      }
      $('noticeSendNote').textContent = '送っています…';
      const res = await post({ action: 'notice-post', ownerKey: isOwner() ? ownerKey() : undefined, reader: readerId(), name: writerName(), title, body, files });
      if (!res.ok) {
        $('noticeSendNote').textContent = res.error === 'wait'
          ? '続けて送るときは、1分ほど待ってからにしてください。'
          : res.error === 'owner'
            ? 'まだ準備中です。タカシの作業が終わると、みんな書けるようになります。'
            : '送れませんでした。';
        $('noticeSend').disabled = false;
        return;
      }
      addMine(res.id);
      markSeen([res.id]); // 自分が書いたものは「新着」にしない
      openId = res.id; // 立てたスレッドを開いておく
      await saveEventTag(res.id);
      $('noticeTitleInput').value = '';
      $('noticeBodyInput').value = '';
      clearPicked();
      $('noticeCompose').hidden = true;
      $('noticeWrite').hidden = false;
      const push = res.push || {};
      $('noticeSendNote').textContent = push.ready
        ? `送りました。通知：${push.sent}台に届けました${push.failed ? `（${push.failed}台は届きませんでした）` : ''}。`
        : '送りました（通知の準備がまだなので、アプリを開いた人に表示されます）。';
      await loadList(true);
      renderList();
    } catch (e) {
      $('noticeSendNote').textContent = '送れませんでした。インターネットにつながっているか確認してください。';
    }
    $('noticeSend').disabled = false;
  });

  // スレッドの画面を上から見せる（前は「タカシに連絡」との切り替えだった。連絡はホームのいちばん下へ）
  function showPage() {
    const v = $('noticeView');
    if (v) v.scrollTop = 0;
  }

  // 「＋ 書く」で書く欄を開く
  $('noticeWrite').addEventListener('click', () => {
    $('noticeCompose').hidden = false;
    $('noticeWrite').hidden = true;
    $('noticeSendNote').textContent = '';
    fillEventSel(null);
    $('noticeTitleInput').focus();
  });
  // 「📋 コピーした文を貼る」：メールなどの文を、見出しと本文に分けて入れる
  const MAIL_HEADER = /^(差出人|送信者|宛先|送信日時|日付|日時|cc|bcc|from|to|date|sent|reply-to)\s*[:：]/i;
  const MAIL_SUBJECT = /^(件名|subject)\s*[:：]\s*(.*)$/i;
  const MAIL_FORWARD = /^[-–—_=\s]*(forwarded message|転送されたメッセージ|original message|元のメッセージ)[-–—_=\s]*$/i;
  function splitPasted(text) {
    let lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').split('\n')
      .map((l) => l.replace(/\s+$/, ''));
    let subject = '';
    let sender = '';
    // 転送メールの見出し部分（差出人・日付など）は省き、件名は見出しに、差出人は名前だけ残す
    lines = lines.filter((l) => {
      const t = l.trim();
      if (MAIL_FORWARD.test(t)) return false;
      const m = t.match(MAIL_SUBJECT);
      if (m) { if (!subject) subject = m[2].replace(/^((fwd?|転送)\s*[:：]\s*)+/i, '').trim(); return false; }
      const f = t.match(/^(差出人|送信者|from)\s*[:：]\s*(.*)$/i);
      if (f && !sender) {
        // メールアドレスは載せない（名前だけ）
        sender = f[2].replace(/<[^>]*>/g, '').replace(/\S+@\S+/g, '').replace(/["'“”]/g, '').trim();
      }
      return !MAIL_HEADER.test(t);
    });
    while (lines.length && !lines[0].trim()) lines.shift();
    if (!subject && lines.length) subject = lines.shift().trim();
    subject = subject.replace(/^【転送】\s*/, '');
    const body = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    // 転送だと一目でわかるように、見出しに【転送】、本文の頭に差出人を入れる
    const from = `📩 ${sender ? `${sender} から` : ''}届いたメールの転送です`;
    return { title: `【転送】${subject}`, body: [from, body].filter(Boolean).join('\n\n') };
  }
  $('noticePaste').addEventListener('click', async () => {
    const note = $('noticeSendNote');
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch (e) {
      note.textContent = '貼り付けできませんでした。本文の欄を長押しして「貼り付け」を選んでください。';
      $('noticeBodyInput').focus();
      return;
    }
    if (!text.trim()) {
      note.textContent = 'コピーされた文がありません。先にメールの文をコピーしてください。';
      return;
    }
    note.textContent = fillText(text)
      ? '貼りました。見出しと本文を確かめてから送ってね。'
      : '貼りました。長すぎたので、本文の終わりを少し切りました（2000字まで）。';
    usage.track('noticepaste');
  });
  // 見出し・本文の欄に入れる（すでに書いてあれば後ろに足す）。2000字に収まれば true
  function fillText(text) {
    const { title, body } = splitPasted(text);
    const titleEl = $('noticeTitleInput');
    const bodyEl = $('noticeBodyInput');
    let addBody = body;
    if (!titleEl.value.trim()) titleEl.value = title.slice(0, 60);
    else addBody = [title, body].filter(Boolean).join('\n');
    const joined = [bodyEl.value.trim(), addBody].filter(Boolean).join('\n\n');
    bodyEl.value = joined.slice(0, 2000);
    return joined.length <= 2000;
  }

  // ---------- ほかのアプリの「共有」→「残響」で届いたもの（sw.js がとっておく） ----------
  let sharedPending = null;
  async function takeShared() {
    try {
      const cache = await caches.open('zankyo-share');
      const metaRes = await cache.match('share-meta');
      if (!metaRes) return null;
      const meta = await metaRes.json();
      const files = [];
      for (let i = 0; i < (meta.files || []).length; i++) {
        const res = await cache.match(`share-file-${i}`);
        if (!res) continue;
        const info = meta.files[i];
        files.push(new File([await res.blob()], info.name || `file-${i + 1}`, { type: info.type || '' }));
      }
      await caches.delete('zankyo-share');
      return { ...meta, files };
    } catch (e) {
      return null;
    }
  }
  async function applyShared() {
    const s = sharedPending;
    if (!s) return;
    if (!writerName()) {
      $('noticeSendNote').textContent = '共有されたものを書く欄に入れるには、先にお名前を入れてください。';
      return;
    }
    sharedPending = null;
    $('noticeCompose').hidden = false;
    $('noticeWrite').hidden = true;
    const text = [s.text, s.url].filter((v) => v && v.trim()).join('\n');
    // ファイルだけ届いたときは、見出しにファイル名を入れない（自分で書いてもらう）
    if (s.title && !text) $('noticeTitleInput').value ||= s.title.slice(0, 60);
    else if (text) fillText(s.title && !/^(件名|subject)\s*[:：]/im.test(text) ? `件名: ${s.title}\n${text}` : text);
    const ok = s.files.length ? await addFiles(s.files) : true;
    if (ok) $('noticeSendNote').textContent = s.files.length
      ? `ファイルを${Math.min(s.files.length, FILE_COUNT)}つつけました。見出しと本文を書いて送ってね。`
      : '共有された文を入れました。見出しと本文を確かめてから送ってね。';
    usage.track('noticeshare');
  }
  $('noticeCancel').addEventListener('click', () => {
    clearPicked();
    $('noticeCompose').hidden = true;
    $('noticeWrite').hidden = false;
    if (editingId) {
      stopEditing();
      $('noticeTitleInput').value = '';
      $('noticeBodyInput').value = '';
      $('noticeSendNote').textContent = '';
    }
  });

  // 持ち主への連絡（ホームのいちばん下の「タカシに連絡」で使う。club.js）
  window.ZANKYO_CONTACT = { name: CONTACT_NAME, sms: CONTACT_SMS, mail: CONTACT_MAIL };

  // 通知を押して開いたとき（?notice=1）は、すぐにお知らせを出す
  // ?thread=<id> があれば、そのスレッドを開く
  if (new URLSearchParams(location.search).get('notice')) {
    const thread = new URLSearchParams(location.search).get('thread');
    history.replaceState(null, '', location.pathname);
    if (thread) window.openThreadById(thread);
    else openNotice();
  }
  // 「共有」→「残響」で開いたとき（?share=1）は、書く欄を開いて文とファイルを入れる
  if (new URLSearchParams(location.search).get('share')) {
    history.replaceState(null, '', location.pathname);
    (async () => {
      sharedPending = await takeShared();
      await openNotice();
      if (sharedPending) await applyShared();
      else $('noticeSendNote').textContent = '共有されたものを受け取れませんでした。もう一度共有してみてください。';
    })();
  }
  // アプリが開いているときに通知が届いたら（sw.js から）
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'notice-open') openNotice();
      // 通知を押したとき（sw.js）。お知らせ・スレッドの知らせなら、ここで開く（ほかは club.js）
      if (e.data && e.data.type === 'open-link') {
        const q = new URLSearchParams(e.data.search || '');
        if (q.get('notice')) {
          if (q.get('thread')) window.openThreadById(q.get('thread'));
          else openNotice();
        }
      }
      if (e.data && e.data.type === 'notice-new') refreshBadge(true);
    });
  }

  setTimeout(() => refreshBadge(), 1500); // とっておいた一覧で数え、5分以上前のものなら読み直して数え直す
  setTimeout(refreshPushToken, 4000);
  renderNudge();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshBadge();
      renderNudge(); // 端末の設定で通知を許可して戻ってきたとき
      refreshPushToken();
    }
  });
})();

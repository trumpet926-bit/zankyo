// 残響のページ（ロゴを5回たたくと開く）に置くもの
// ・思い出のアルバム：昔の音源と写真を、出来事ごとにまとめて見せる（アルバム＝持ち主の Google ドライブのフォルダ）
// ・今日の練習（旧：聞いてほしい録音）：アルバムに入れずに置いた録音や写真
// 置き場所は持ち主の Google ドライブ（受け取り口）。置く・直す・外すは、時計の登録の番号を持っている端末（持ち主）だけ。
// パソコンからは、Google ドライブの「残響 聞いてほしい録音」の中にフォルダを作ってファイルを入れるだけで、アルバムになる

const SHARE_DRIVE_URL = 'https://script.google.com/macros/s/AKfycbyBRsbow4IEWd_5cUlqTn5QV6GqzOmiVE6MX3zUJQ7sWn3z1AoUiGW4zNcYd01yuFTznA/exec';
const SHARE_MAX_BYTES = 30 * 1024 * 1024; // 受け取り口に一度に送れる大きさの目安
const SHARE_PHOTO_PX = 1600; // 写真は長い辺をこの大きさまで小さくして置く

function ownerKey() {
  try {
    return localStorage.getItem('practice-app-watch');
  } catch (e) {
    return null;
  }
}

function blobToBase64Data(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function sharePost(body) {
  const res = await fetch(SHARE_DRIVE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' }, // 余計な事前確認をさせないため
    body: JSON.stringify({ ownerKey: ownerKey(), ...body }),
  });
  const result = await res.json();
  if (!result.ok) throw new Error(result.error || 'error');
  return result;
}

function base64ToBlob(data, mime) {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

const isImage = (it) => String(it.mime).startsWith('image/');
const isAudio = (it) => String(it.mime).startsWith('audio/') || String(it.mime) === 'video/mp4' || /\.(mp3|m4a|wav|aac|ogg|webm)$/i.test(it.name || '');
const itemTitle = (it) => (it.meta && it.meta.title) || String(it.name || '').replace(/\.[^.]+$/, '') || (isImage(it) ? '写真' : '録音');

// 取り寄せた中身は、ページを開いている間だけ覚えておく
const shareCache = new Map();
async function shareFile(it, thumb = false) {
  const key = `${thumb ? 't' : 'f'}:${it.id}`;
  if (!shareCache.has(key)) {
    shareCache.set(key, (async () => {
      const res = await fetch(`${SHARE_DRIVE_URL}?action=${thumb ? 'share-thumb' : 'share-get'}&id=${encodeURIComponent(it.id)}`);
      const result = await res.json();
      if (!result.ok) throw new Error(result.error);
      return URL.createObjectURL(base64ToBlob(result.data, result.mime));
    })());
    shareCache.get(key).catch(() => shareCache.delete(key));
  }
  return shareCache.get(key);
}

// 押し間違いで消さないよう、2回押したら実行するボタン
function twoStep(button, label, confirmLabel, action) {
  let armed = false;
  button.textContent = label;
  button.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      button.textContent = confirmLabel;
      setTimeout(() => {
        armed = false;
        if (!button.disabled) button.textContent = label;
      }, 3000);
      return;
    }
    button.disabled = true;
    try {
      await action();
    } catch (e) {
      button.disabled = false;
      button.textContent = 'できませんでした';
    }
  });
}

// ---------- 録音の一覧の「残響に置く」：ひとことを書いて置く（今日の練習へ） ----------
function startHiddenShare(item, rec) {
  item.querySelector('.rec-main').hidden = true;
  item.querySelector('.rec-actions').hidden = true;
  const form = document.createElement('form');
  form.className = 'rename-form hidden-share-form';
  form.innerHTML = `
    <p class="note">残響のページ（ロゴを5回たたくと開くページ）の「今日の練習」に置きます。ページを開いた人なら誰でも聞けます。</p>
    <textarea maxlength="300" rows="3" class="rename-input" placeholder="ひとこと（例：新しい曲の練習です。感想ください）"></textarea>
    <p class="note hidden-share-status" hidden></p>
    <div class="rec-actions">
      <button type="button" class="btn small" data-act="cancel">やめる</button>
      <button type="submit" class="btn small primary">置く</button>
    </div>`;
  const status = form.querySelector('.hidden-share-status');
  const submit = form.querySelector('[type="submit"]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submit.disabled = true;
    status.hidden = false;
    status.textContent = '置いています…';
    try {
      await sharePost({
        action: 'share-upload',
        title: displayName(rec),
        comment: form.querySelector('textarea').value.trim(),
        duration: rec.duration,
        fileName: fileNameFor(rec),
        mime: rec.blob.type || 'audio/mp4',
        data: await blobToBase64Data(rec.blob),
      });
      status.textContent = '置きました。残響のページで聞けます。';
      setTimeout(finishRename, 1500);
    } catch (err) {
      status.textContent = '置けませんでした。インターネットにつながっているか確認して、もう一度お試しください。';
      submit.disabled = false;
    }
  });
  form.querySelector('[data-act="cancel"]').addEventListener('click', finishRename);
  item.appendChild(form);
  form.querySelector('textarea').focus();
}

// ---------- 残響のページ ----------
let shareData = { items: [], albums: [] };

// 一覧は Google ドライブから取るので数秒かかる。すぐ開けるよう、
// ・前回の一覧を端末に覚えておき、開いた瞬間はそれを出す（そのあと裏で新しい一覧に差し替える）
// ・ロゴをたたき始めた時点で、一覧を取りに行き始める
const SHARE_LIST_KEY = 'practice-app-share-list';
let shareListRequest = null;

function fetchShareList() {
  if (!shareListRequest) {
    shareListRequest = (async () => {
      const res = await fetch(`${SHARE_DRIVE_URL}?action=share-list`);
      const result = await res.json();
      if (!result.ok) throw new Error(result.error);
      const data = { items: result.items || [], albums: result.albums || [] };
      try {
        localStorage.setItem(SHARE_LIST_KEY, JSON.stringify(data));
      } catch (e) {
        // 覚えられなくても、次に開くときに少し待つだけ
      }
      return data;
    })();
    // 取りに行った結果は少しの間だけ使い回す（たたいている途中と、開いたときで二重に取らない）
    shareListRequest.then(() => setTimeout(() => { shareListRequest = null; }, 20000), () => { shareListRequest = null; });
  }
  return shareListRequest;
}

function cachedShareList() {
  try {
    const data = JSON.parse(localStorage.getItem(SHARE_LIST_KEY) || 'null');
    return data && Array.isArray(data.albums) ? data : null;
  } catch (e) {
    return null;
  }
}

// ロゴを2回たたいたら、取りに行き始める（5回たたき終わるころには届いていることが多い）
(function () {
  let taps = [];
  const logo = document.querySelector('.brand-logo');
  if (!logo) return;
  logo.addEventListener('click', () => {
    const now = Date.now();
    taps = taps.filter((t) => now - t < 3000).concat(now);
    if (taps.length >= 2) fetchShareList().catch(() => {});
  });
})();

function showShareSkeleton() {
  $('zkAlbumSection').hidden = false;
  // 中身が届くまで、アルバムの形の空の枠を出しておく（届いたときに画面がずれないように）
  $('zkAlbums').innerHTML = '<span class="zk-album" style="aspect-ratio:4/4.2;background:var(--panel);cursor:default"></span>'.repeat(2);
  $('zkShared').innerHTML = '<p class="zk-shared-note">読み込んでいます…</p>';
}

async function renderSharedRecordings() {
  const owner = !!ownerKey();
  $('zkPut').hidden = !owner;
  $('zkSharedSection').hidden = false;
  const cached = cachedShareList();
  if (cached) {
    shareData = cached;
    renderAlbums();
    renderLoose();
  } else {
    showShareSkeleton();
  }
  try {
    const fresh = await fetchShareList();
    if ($('zankyoView').hidden) return; // 待っている間に閉じた
    const changed = JSON.stringify(fresh) !== JSON.stringify(shareData);
    shareData = fresh;
    if (changed || !cached) {
      renderAlbums();
      // 再生中の録音を止めないよう、今日の練習は中身が変わったときだけ描き直す
      if (!document.querySelector('#zkShared audio') || changed) renderLoose();
    }
  } catch (e) {
    if (cached) return; // 覚えていた一覧のまま
    $('zkShared').innerHTML = '';
    $('zkSharedSection').hidden = true;
    $('zkAlbumSection').hidden = !owner;
    $('zkAlbums').innerHTML = owner ? '<p class="zk-shared-note">読み込めませんでした。</p>' : '';
  }
}

// 思い出のアルバムの一覧（表紙・題名・中身の数）
function renderAlbums() {
  const owner = !!ownerKey();
  const box = $('zkAlbums');
  box.innerHTML = '';
  $('zkAlbumSection').hidden = !shareData.albums.length && !owner;
  if (!shareData.albums.length) {
    box.innerHTML = '<p class="zk-shared-note">まだアルバムはありません。「＋ 置く」から作れます。</p>';
    return;
  }
  shareData.albums.forEach((album) => {
    const photos = album.items.filter(isImage).length;
    const sounds = album.items.filter(isAudio).length;
    const card = document.createElement('button');
    card.className = 'zk-album';
    card.type = 'button';
    const cover = document.createElement('span');
    cover.className = 'zk-album-cover';
    if (album.cover) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = `data:${album.cover.mime};base64,${album.cover.data}`;
      cover.appendChild(img);
    } else {
      cover.classList.add('empty');
      cover.textContent = sounds ? '♪' : '';
    }
    const title = document.createElement('b');
    title.textContent = album.title;
    const count = document.createElement('span');
    count.className = 'zk-album-count';
    count.textContent = [photos && `写真${photos}`, sounds && `録音${sounds}`].filter(Boolean).join(' ・ ') || 'からっぽ';
    card.append(cover, title, count);
    card.addEventListener('click', () => openAlbum(album.id));
    box.appendChild(card);
  });
}

// 今日の練習（アルバムに入れていないもの）
function renderLoose() {
  const owner = !!ownerKey();
  const box = $('zkShared');
  box.innerHTML = '';
  if (!shareData.items.length) {
    $('zkSharedSection').hidden = !owner; // 持ち主には「まだありません」と見せる
    box.innerHTML = '<p class="zk-shared-note">まだありません。録音の一覧の「残響に置く」や、上の「＋ 置く」から置けます。</p>';
    return;
  }
  shareData.items.forEach((it) => {
    const card = document.createElement('article');
    card.className = 'zk-shared-item';
    const title = document.createElement('h3');
    title.textContent = itemTitle(it);
    const meta = document.createElement('p');
    meta.className = 'zk-shared-meta';
    const d = new Date(it.at);
    meta.textContent = `${d.getMonth() + 1}月${d.getDate()}日${it.meta.duration ? ` ・ ${formatTime(it.meta.duration)}` : ''}`;
    card.append(title, meta);
    if (it.meta.comment) {
      const comment = document.createElement('p');
      comment.className = 'zk-shared-comment';
      comment.textContent = it.meta.comment;
      card.appendChild(comment);
    }
    const row = document.createElement('div');
    row.className = 'zk-shared-row';
    if (isImage(it)) {
      const img = document.createElement('img');
      img.className = 'zk-shared-photo';
      img.alt = itemTitle(it);
      shareFile(it, true).then((url) => { img.src = url; }).catch(() => {});
      img.addEventListener('click', () => openViewer([it], 0, itemTitle(it)));
      card.appendChild(img);
    } else {
      const play = document.createElement('button');
      play.className = 'zk-shared-play';
      play.textContent = '▶ 聞く';
      play.addEventListener('click', () => loadSharedAudio(it, play));
      row.appendChild(play);
    }
    if (owner) {
      const remove = document.createElement('button');
      remove.className = 'zk-shared-remove';
      twoStep(remove, 'ページから外す', 'もう一度押すと外れます', async () => {
        await sharePost({ action: 'share-delete', id: it.id });
        card.remove();
      });
      row.appendChild(remove);
    }
    card.appendChild(row);
    box.appendChild(card);
  });
}

// 聞くときに初めて録音を取り寄せる（開いただけでは読み込まない）
async function loadSharedAudio(it, button) {
  button.disabled = true;
  button.textContent = '読み込んでいます…';
  try {
    const url = await shareFile(it);
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = url;
    button.replaceWith(audio);
    audio.play().catch(() => {});
  } catch (e) {
    button.disabled = false;
    button.textContent = '読み込めませんでした。もう一度押す';
  }
}

// ---------- アルバムを開く ----------
let openAlbumId = null;

function openAlbum(id) {
  const album = shareData.albums.find((a) => a.id === id);
  if (!album) return;
  openAlbumId = id;
  const owner = !!ownerKey();
  $('zkAlbumView').hidden = false;
  $('zkAlbumTitle').textContent = album.title;
  $('zkAlbumComment').textContent = album.comment;
  $('zkAlbumComment').hidden = !album.comment;
  $('zkAlbumEdit').hidden = true;
  $('zkAlbumOwner').hidden = !owner;
  const photos = album.items.filter(isImage);
  renderCarousel($('zkAlbumPhotos'), $('zkAlbumDots'), photos, album.title);
  const tracks = $('zkAlbumTracks');
  tracks.innerHTML = '';
  album.items.filter((it) => !isImage(it)).forEach((it) => tracks.appendChild(trackRow(it, owner)));
  // 写真を外すのは、写真を大きく開いた画面から
  $('zkAlbumView').scrollTop = 0;
}

function trackRow(it, owner) {
  const row = document.createElement('div');
  row.className = 'zk-track';
  const play = document.createElement('button');
  play.className = 'zk-track-play';
  play.setAttribute('aria-label', `${itemTitle(it)}を聞く`);
  const text = document.createElement('div');
  text.className = 'zk-track-text';
  const b = document.createElement('b');
  b.textContent = itemTitle(it);
  text.appendChild(b);
  if (it.meta.duration) {
    const small = document.createElement('small');
    small.textContent = formatTime(it.meta.duration);
    text.appendChild(small);
  }
  if (it.meta.comment) {
    const c = document.createElement('small');
    c.textContent = it.meta.comment;
    text.appendChild(c);
  }
  play.addEventListener('click', async () => {
    play.disabled = true;
    play.classList.add('loading');
    try {
      const url = await shareFile(it);
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.src = url;
      text.appendChild(audio);
      play.remove();
      audio.play().catch(() => {});
    } catch (e) {
      play.disabled = false;
      play.classList.remove('loading');
    }
  });
  row.append(play, text);
  if (owner) {
    const remove = document.createElement('button');
    remove.className = 'zk-shared-remove';
    twoStep(remove, '外す', 'もう一度押す', async () => {
      await sharePost({ action: 'share-delete', id: it.id });
      row.remove();
      dropItem(it.id);
    });
    row.appendChild(remove);
  }
  return row;
}

function dropItem(id) {
  shareData.albums.forEach((a) => { a.items = a.items.filter((x) => x.id !== id); });
  shareData.items = shareData.items.filter((x) => x.id !== id);
}

// 写真を左右にめくる（一覧では小さい見本、あとから大きい写真に差し替える）
function renderCarousel(box, dots, photos, alt) {
  box.innerHTML = '';
  dots.innerHTML = '';
  box.hidden = !photos.length;
  dots.hidden = photos.length < 2;
  photos.forEach((it, i) => {
    const fig = document.createElement('figure');
    fig.className = 'zk-slide';
    const img = document.createElement('img');
    img.alt = itemTitle(it) || alt;
    fig.appendChild(img);
    if (it.meta && (it.meta.title || it.meta.comment)) {
      const cap = document.createElement('figcaption');
      cap.textContent = [it.meta.title, it.meta.comment].filter(Boolean).join('　');
      fig.appendChild(cap);
    }
    fig.addEventListener('click', () => openViewer(photos, i, alt));
    box.appendChild(fig);
    const dot = document.createElement('i');
    dots.appendChild(dot);
    shareFile(it, true).then((url) => { if (!img.src) img.src = url; }).catch(() => {});
  });
  // 大きい写真は、前から順に取り寄せる
  (async () => {
    for (let i = 0; i < photos.length; i++) {
      try {
        const url = await shareFile(photos[i]);
        const img = box.children[i] && box.children[i].querySelector('img');
        if (img) img.src = url;
      } catch (e) {
        // 見本の画像のまま
      }
    }
  })();
  const update = () => {
    const i = Math.round(box.scrollLeft / Math.max(1, box.clientWidth));
    [...dots.children].forEach((d, j) => d.classList.toggle('on', j === i));
  };
  box.onscroll = update;
  update();
}

// 写真を画面いっぱいで見る
let viewerList = [];
let viewerIndex = 0;
function openViewer(photos, index) {
  viewerList = photos;
  viewerIndex = index;
  $('zkViewer').hidden = false;
  showViewer();
}
async function showViewer() {
  const it = viewerList[viewerIndex];
  const img = $('zkViewerImg');
  img.removeAttribute('src');
  $('zkViewerCaption').textContent = [itemTitle(it), it.meta && it.meta.comment].filter(Boolean).join('　');
  $('zkViewerCount').textContent = viewerList.length > 1 ? `${viewerIndex + 1} / ${viewerList.length}` : '';
  $('zkViewerPrev').hidden = viewerList.length < 2;
  $('zkViewerNext').hidden = viewerList.length < 2;
  $('zkViewerRemove').hidden = !ownerKey();
  try {
    img.src = await shareFile(it, true);
    img.src = await shareFile(it);
  } catch (e) {
    // 見本の画像のまま
  }
}
function stepViewer(d) {
  viewerIndex = (viewerIndex + d + viewerList.length) % viewerList.length;
  showViewer();
}

// ---------- 置き口（持ち主だけ） ----------
let putFiles = [];

function openPut(albumId = null) {
  $('zkPutView').hidden = false;
  putFiles = [];
  $('zkPutList').innerHTML = '';
  $('zkPutStatus').textContent = '';
  $('zkPutSend').disabled = true;
  const box = $('zkPutTarget');
  box.innerHTML = '';
  const options = [
    ...shareData.albums.map((a) => ({ value: a.id, label: a.title })),
    { value: 'new', label: '＋ 新しいアルバムを作る' },
    { value: '', label: 'アルバムに入れない（今日の練習）' },
  ];
  options.forEach((o, i) => {
    const label = document.createElement('label');
    label.className = 'zk-put-choice';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'zkPutTarget';
    input.value = o.value;
    input.checked = albumId ? o.value === albumId : i === 0;
    const span = document.createElement('span');
    span.textContent = o.label;
    label.append(input, span);
    box.appendChild(label);
  });
  updatePutNew();
}

function putTarget() {
  const checked = document.querySelector('input[name="zkPutTarget"]:checked');
  return checked ? checked.value : '';
}

function updatePutNew() {
  $('zkPutNew').hidden = putTarget() !== 'new';
}

// 写真は長い辺を SHARE_PHOTO_PX まで小さくして、JPEG にする（向きも直す）
async function shrinkPhoto(file) {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, SHARE_PHOTO_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob || file;
  } catch (e) {
    return file; // 小さくできない形式は、そのまま
  }
}

function addPutFiles(list) {
  [...list].forEach((file) => {
    const photo = file.type.startsWith('image/');
    const sound = file.type.startsWith('audio/') || /\.(mp3|m4a|wav|aac|ogg)$/i.test(file.name);
    if (!photo && !sound) return;
    const row = document.createElement('div');
    row.className = 'zk-put-file';
    const th = document.createElement('span');
    th.className = 'zk-put-thumb';
    if (photo) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = URL.createObjectURL(file);
      th.appendChild(img);
    } else {
      th.textContent = '♪';
    }
    const body = document.createElement('div');
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 60;
    input.value = file.name.replace(/\.[^.]+$/, '');
    input.setAttribute('aria-label', '見出し');
    const bar = document.createElement('div');
    bar.className = 'zk-put-bar';
    bar.innerHTML = '<i></i>';
    const note = document.createElement('small');
    body.append(input, bar, note);
    row.append(th, body);
    const entry = { file, photo, input, bar, note, row, done: false, tooBig: !photo && file.size > SHARE_MAX_BYTES };
    if (entry.tooBig) note.textContent = `大きすぎて置けません（${Math.round(file.size / 1048576)}MB）。MP3 などにして、30MB 以下にしてください。`;
    putFiles.push(entry);
    $('zkPutList').appendChild(row);
  });
  $('zkPutSend').disabled = !putFiles.some((f) => !f.tooBig && !f.done);
}

async function sendPut() {
  const send = $('zkPutSend');
  send.disabled = true;
  let target = putTarget();
  try {
    if (target === 'new') {
      const title = $('zkPutNewTitle').value.trim();
      if (!title) {
        $('zkPutStatus').textContent = '新しいアルバムの題名を書いてください（例：2009 定期演奏会）。';
        send.disabled = false;
        return;
      }
      $('zkPutStatus').textContent = 'アルバムを作っています…';
      const made = await sharePost({ action: 'album-create', title });
      target = made.id;
    }
  } catch (e) {
    $('zkPutStatus').textContent = 'アルバムを作れませんでした。インターネットにつながっているか確認してください。';
    send.disabled = false;
    return;
  }
  const todo = putFiles.filter((f) => !f.done && !f.tooBig);
  let ok = 0;
  for (let i = 0; i < todo.length; i++) {
    const f = todo[i];
    $('zkPutStatus').textContent = `置いています… ${i + 1} / ${todo.length}`;
    f.bar.firstChild.style.width = '30%';
    try {
      const blob = f.photo ? await shrinkPhoto(f.file) : f.file;
      if (blob.size > SHARE_MAX_BYTES) throw new Error('size');
      f.bar.firstChild.style.width = '60%';
      const name = f.photo ? f.file.name.replace(/\.[^.]+$/, '') + '.jpg' : f.file.name;
      await sharePost({
        action: 'share-upload',
        album: target || '',
        title: f.input.value.trim(),
        comment: '',
        duration: 0,
        fileName: name,
        mime: blob.type || f.file.type || 'application/octet-stream',
        data: await blobToBase64Data(blob),
      });
      f.bar.firstChild.style.width = '100%';
      f.done = true;
      f.note.textContent = '置きました';
      ok++;
    } catch (e) {
      f.note.textContent = '置けませんでした';
    }
  }
  $('zkPutStatus').textContent = ok === todo.length ? `${ok}件を置きました。` : `${ok}件を置きました。置けなかったものは、もう一度「置く」を押すと送り直します。`;
  send.disabled = ok === todo.length;
  shareListRequest = null; // 置いたばかりのものが入った、新しい一覧を取り直す
  await renderSharedRecordings();
  if (ok === todo.length) {
    setTimeout(() => {
      $('zkPutView').hidden = true;
      if (target) openAlbum(target);
    }, 900);
  }
}

// ---------- 画面のボタン ----------
(function () {
  $('zkPut').addEventListener('click', () => openPut());
  $('zkPutClose').addEventListener('click', () => { $('zkPutView').hidden = true; });
  $('zkPutTarget').addEventListener('change', updatePutNew);
  $('zkPutPick').addEventListener('click', () => $('zkPutInput').click());
  $('zkPutInput').addEventListener('change', (e) => {
    addPutFiles(e.target.files);
    e.target.value = '';
  });
  $('zkPutSend').addEventListener('click', sendPut);

  $('zkAlbumBack').addEventListener('click', () => { $('zkAlbumView').hidden = true; });
  $('zkAlbumAdd').addEventListener('click', () => openPut(openAlbumId));
  $('zkAlbumEditOpen').addEventListener('click', () => {
    const album = shareData.albums.find((a) => a.id === openAlbumId);
    $('zkAlbumEditTitle').value = album ? album.title : '';
    $('zkAlbumEditComment').value = album ? album.comment : '';
    $('zkAlbumEdit').hidden = false;
  });
  $('zkAlbumEditCancel').addEventListener('click', () => { $('zkAlbumEdit').hidden = true; });
  $('zkAlbumEdit').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('zkAlbumEditTitle').value.trim();
    const comment = $('zkAlbumEditComment').value.trim();
    try {
      await sharePost({ action: 'album-edit', id: openAlbumId, title, comment });
      const album = shareData.albums.find((a) => a.id === openAlbumId);
      if (album) {
        if (title) album.title = title;
        album.comment = comment;
      }
      renderAlbums();
      openAlbum(openAlbumId);
    } catch (err) {
      $('zkAlbumEditCancel').textContent = '直せませんでした';
    }
  });
  twoStep($('zkAlbumDelete'), 'アルバムを消す', 'もう一度押すと、中身ごと消えます', async () => {
    await sharePost({ action: 'album-delete', id: openAlbumId });
    shareData.albums = shareData.albums.filter((a) => a.id !== openAlbumId);
    $('zkAlbumView').hidden = true;
    $('zkAlbumDelete').disabled = false;
    renderAlbums();
  });

  $('zkViewerClose').addEventListener('click', () => { $('zkViewer').hidden = true; });
  $('zkViewerPrev').addEventListener('click', () => stepViewer(-1));
  $('zkViewerNext').addEventListener('click', () => stepViewer(1));
  document.addEventListener('keydown', (e) => {
    if ($('zkViewer').hidden) return;
    if (e.key === 'ArrowLeft') stepViewer(-1);
    if (e.key === 'ArrowRight') stepViewer(1);
    if (e.key === 'Escape') $('zkViewer').hidden = true;
  });
  twoStep($('zkViewerRemove'), 'この写真を外す', 'もう一度押すと外れます', async () => {
    const it = viewerList[viewerIndex];
    await sharePost({ action: 'share-delete', id: it.id });
    dropItem(it.id);
    $('zkViewer').hidden = true;
    $('zkViewerRemove').disabled = false;
    renderAlbums();
    renderLoose();
    if (!$('zkAlbumView').hidden) openAlbum(openAlbumId);
  });
})();

// 残響のページを閉じたら、再生中の録音も止める
function clearSharedRecordings() {
  $('zkShared').innerHTML = '';
  $('zkAlbumView').hidden = true;
  $('zkPutView').hidden = true;
  $('zkViewer').hidden = true;
  document.querySelectorAll('#zkAlbumTracks audio').forEach((a) => a.pause());
}

// イベントの画面の「昔のアルバムを開く」から：残響のページを開いて、題名の合うアルバムを出す（club.js）
window.openZankyoAlbum = async function (title, id) {
  if ($('zankyoView').hidden && typeof window.openZankyo === 'function') window.openZankyo();
  const norm = (s) => String(s || '').replace(/[\s　_]/g, '');
  for (let i = 0; i < 60; i++) {
    const album = shareData.albums.find((a) => a.id === id) || shareData.albums.find((a) => norm(a.title) === norm(title));
    if (album) {
      openAlbum(album.id);
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
};

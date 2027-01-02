// 残響の運営データのやりとり（受け取り口 = Google Apps Script）
// ・club-state：全体を読む（見せてよいところだけ返ってくる）
// ・club-op：操作を1つ送る（投票・日程・会計など）。返事に新しい全体が入っている
// ・club-upload / club-file / club-thumb：写真・楽譜・録音のファイル
// ・アドレスの最後に ?mock=1 をつけると、お試しモード（この端末の中だけで動く。受け取り口には送らない）

const ClubAPI = (function () {
  const URL_ = typeof SHARE_DRIVE_URL === 'string' ? SHARE_DRIVE_URL : '';
  const CACHE_KEY = 'zankyo-club-cache';
  const MOCK_KEY = 'zankyo-club-mock';
  const MOCK_FILES = 'zankyo-club-mock-files';
  const mock = /[?&]mock=1\b/.test(location.search);
  // お試し版（/preview/ に置いたもの）：本物のデータを使うが、みんなへの通知は送らない
  const preview = /\/preview\//.test(location.pathname);
  // 説明書の画面写真を撮るときは「お試しモード」の帯を出さない
  if (mock && localStorage.getItem('zankyo-club-shot') === '1') document.documentElement.classList.add('cl-shot');
  // お試しモードの最初のデータ（曲目リストなど）は公開しない場所（share/）にあるので、手元で開いたときだけ読める
  let seedReady = Promise.resolve();
  if (mock && typeof CLUB_SEED === 'undefined') {
    seedReady = new Promise((resolve) => {
      const sc = document.createElement('script');
      sc.src = 'share/club-seed.js';
      sc.onload = sc.onerror = () => resolve();
      document.head.appendChild(sc);
    });
  }

  const reader = () => (typeof settings === 'object' && settings.syncId) || '';
  const owner = () => (typeof ownerKey === 'function' && ownerKey()) || '';

  // ---------- お試しモード：受け取り口と同じ決まり（ClubCore）を、この端末の中で動かす ----------
  function mockLoad() {
    let s = null;
    try {
      s = JSON.parse(localStorage.getItem(MOCK_KEY) || 'null');
    } catch (e) {}
    if (!s) {
      s = ClubCore.seed(ClubCore.emptyState(), typeof CLUB_SEED === 'object' ? CLUB_SEED : null);
      mockSave(s);
    }
    return s;
  }
  function mockSave(s) {
    localStorage.setItem(MOCK_KEY, JSON.stringify(s));
  }
  function mockActor(s) {
    const m = ClubCore.memberByDevice(s, reader());
    return { member: m ? m.id : '', owner: !!owner(), reader: reader() };
  }
  const newId = () => Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  function mockFiles() {
    try {
      return JSON.parse(localStorage.getItem(MOCK_FILES) || '{}');
    } catch (e) {
      return {};
    }
  }

  // ---------- 受け取り口 ----------
  async function get(params) {
    const q = new URLSearchParams(params).toString();
    const res = await fetch(`${URL_}?${q}`);
    return res.json();
  }
  // 返事が来ないまま待ち続けないよう、90秒で切る（送る箱に残るので、あとで送り直す）
  async function post(body, timeout) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), timeout || 90000) : 0;
    try {
      const res = await fetch(URL_, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(body),
        signal: ctl ? ctl.signal : undefined,
      });
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  }

  function remember(data) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data }));
    } catch (e) {}
  }

  // 前に読んだもの（開いた瞬間に出す）
  function cached() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      return c && c.data ? c.data : null;
    } catch (e) {
      return null;
    }
  }

  async function load() {
    if (mock) {
      await seedReady;
      const s = mockLoad();
      const a = mockActor(s);
      return { ok: true, state: ClubCore.viewFor(s, a.member, a.owner), me: a.member, owner: a.owner, now: Date.now() };
    }
    const data = await get({ action: 'club-state', reader: reader(), ownerKey: owner() });
    if (data && data.ok) remember(data);
    return data;
  }

  async function op(o) {
    if (mock) {
      await seedReady;
      // お試しモードで、受け取り口の返事が遅いときのまね（テスト用）
      const delay = Number(localStorage.getItem('zankyo-club-mock-delay') || 0);
      if (delay) await new Promise((r) => setTimeout(r, delay));
      // 電波がないときのまね（テスト用）
      if (localStorage.getItem('zankyo-club-mock-offline') === '1') throw new Error('offline');
      const s = mockLoad();
      const a = mockActor(s);
      const r = ClubCore.apply(s, o, a, Date.now(), newId);
      if (r.ok) mockSave(s);
      const a2 = mockActor(s);
      return Object.assign({}, r, { state: ClubCore.viewFor(s, a2.member, a2.owner), me: a2.member, owner: a2.owner, now: Date.now() });
    }
    const data = await post({ action: 'club-op', reader: reader(), ownerKey: owner() || undefined, op: o, quiet: preview || undefined });
    if (data && data.state) remember({ ok: true, state: data.state, me: data.me, owner: data.owner, now: data.now });
    return data;
  }

  // 読んだ印と設定の控え（keep.js）。k が null なら読むだけ。返事：{ ok, keep }
  async function keep(k) {
    if (mock) {
      const m = ClubCore.memberByDevice(mockLoad(), reader());
      if (!m) return { ok: false, error: 'member' };
      const all = JSON.parse(localStorage.getItem('zankyo-club-mock-keep') || '{}');
      if (k) {
        all[m.id] = Object.assign(ClubCore.keepMerge(all[m.id], k), { at: Date.now() });
        localStorage.setItem('zankyo-club-mock-keep', JSON.stringify(all));
      }
      return { ok: true, keep: all[m.id] || {} };
    }
    return post({ action: 'club-keep', reader: reader(), keep: k || undefined });
  }

  // ファイルを送る（写真は先に小さくしておく）。返事：{ ok, file: { id, name, mime } }
  async function upload(blob, name) {
    const data = await blobToBase64Data(blob);
    if (mock) {
      const id = 'm' + newId();
      const files = mockFiles();
      // お試しでは、大きいものは中身を置かない（名前だけ）
      files[id] = { name, mime: blob.type, data: data.length < 1500000 ? data : '' };
      try {
        localStorage.setItem(MOCK_FILES, JSON.stringify(files));
      } catch (e) {}
      return { ok: true, file: { id, name, mime: blob.type || 'application/octet-stream' } };
    }
    return post({ action: 'club-upload', reader: reader(), ownerKey: owner() || undefined, fileName: name, mime: blob.type || 'application/octet-stream', data }, 300000);
  }

  // ファイルの中身（Blob）。一度読んだものは、この端末にとっておく
  const blobs = new Map();
  async function file(id, thumb) {
    const key = (thumb ? 't:' : 'f:') + id;
    if (blobs.has(key)) return blobs.get(key);
    let cacheStore = null;
    try {
      cacheStore = await caches.open('zankyo-club-files');
      const hit = await cacheStore.match(key);
      if (hit) {
        const b = await hit.blob();
        blobs.set(key, b);
        return b;
      }
    } catch (e) {}
    let r;
    if (mock) {
      const f = mockFiles()[id];
      r = f && f.data ? { ok: true, mime: f.mime, data: f.data } : { ok: false };
    } else {
      r = await get({ action: thumb ? 'club-thumb' : 'club-file', id, reader: reader(), ownerKey: owner() });
    }
    if (!r || !r.ok) throw new Error((r && r.error) || 'file');
    const bin = atob(r.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const b = new Blob([bytes], { type: r.mime || 'application/octet-stream' });
    blobs.set(key, b);
    try {
      if (cacheStore) await cacheStore.put(key, new Response(b));
    } catch (e) {}
    return b;
  }

  return { load, op, keep, upload, file, cached, mock, preview, reader };
})();

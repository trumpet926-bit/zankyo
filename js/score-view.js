// 楽譜を見ながら音源を聞く画面（曲の「楽譜・音源」から開く）
// 上：パートの切りかえと大きさ、まん中：楽譜（たてに続けて全ページ）、下：音源の再生
// パートを切りかえても、音源は止めない。PDF は pdf.js（notice.js の loadPdfjs）で絵にする
//
// ScoreView.open({ title, files: [{ id, name, label, mine, kind: 'score' | 'audio' }], fileId, openOutside(id, name) })

const ScoreView = (function () {
  const ZOOMS = [1, 1.25, 1.5, 2, 2.5, 3];
  const MAX_PIXELS = 9e6; // 1ページの絵の大きさの上限（大きすぎると、iPhone などで真っ白になる）
  const CMAPS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
  const escHtml = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mmss = (s) => (isFinite(s) && s >= 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');

  let audio = null; // 音の部品は1つだけ作って使い回す
  let view = null; // 開いている画面

  function sharedAudio() {
    if (!audio) {
      audio = typeof useSpeakerFor === 'function' ? useSpeakerFor(new Audio()) : new Audio();
      audio.preload = 'auto';
      ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange'].forEach((n) => audio.addEventListener(n, () => { if (view) view.drawAudio(); }));
    }
    return audio;
  }

  function open(opt) {
    if (view) view.destroy();
    const scores = opt.files.filter((f) => f.kind === 'score');
    const tracks = opt.files.filter((f) => f.kind === 'audio');
    const asked = opt.files.find((f) => f.id === opt.fileId);
    // 音源を押したときは、自分のパート（なければ、いちばん上の楽譜）を出して、その音源を鳴らす
    const firstScore = asked && asked.kind === 'score' ? asked : scores.find((f) => f.mine) || scores[0];
    const firstTrack = asked && asked.kind === 'audio' ? asked : tracks[0];
    const option = (f, on) => `<option value="${escHtml(f.id)}"${f === on ? ' selected' : ''}>${escHtml(f.label)}${f.mine ? '（あなた）' : ''}</option>`;

    const layer = document.createElement('div');
    layer.className = 'sv';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-label', `${opt.title} の楽譜`);
    layer.innerHTML = `
      <div class="sv-top">
        <button class="sv-b" data-sv="close" aria-label="閉じる">×</button>
        <div class="sv-name"><small>${escHtml(opt.title)}</small><select class="sv-part" aria-label="パート">${scores.map((f) => option(f, firstScore)).join('')}</select></div>
        <button class="sv-b" data-sv="out" aria-label="小さく">−</button>
        <button class="sv-b" data-sv="in" aria-label="大きく">＋</button>
        <button class="sv-b" data-sv="outside" aria-label="別の画面で開く（印刷・保存）">↗</button>
      </div>
      <div class="sv-scroll"><div class="sv-pages"></div></div>
      ${tracks.length ? `<div class="sv-audio">
        ${tracks.length > 1 ? `<select class="sv-track" aria-label="音源">${tracks.map((f) => option(f, firstTrack)).join('')}</select>` : ''}
        <div class="sv-ctl">
          <button class="sv-b sv-back" data-sv="back" aria-label="5秒もどる">↺5</button>
          <button class="sv-b sv-play" data-sv="play" aria-label="再生">▶</button>
          <span class="sv-t" data-t="now">0:00</span>
          <input class="sv-seek" type="range" min="0" max="1000" value="0" aria-label="再生する場所">
          <span class="sv-t" data-t="all">0:00</span>
        </div>
        <div class="sv-msg" role="status"></div>
      </div>` : '<div class="sv-audio"><div class="sv-msg">この曲には、まだ音源がありません</div></div>'}`;
    document.body.appendChild(layer);
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const q = (s) => layer.querySelector(s);
    const scroll = q('.sv-scroll');
    const pages = q('.sv-pages');
    let closed = false;
    let score = null;
    let doc = null; // 開いている PDF
    let loadNo = 0; // パートを続けて切りかえたとき、古い読みこみを捨てる
    let zoom = 1;
    let observer = null;
    let imageUrl = null;

    // ---------- 楽譜 ----------
    async function showScore(f) {
      score = f;
      const no = ++loadNo;
      const stale = () => closed || no !== loadNo;
      clearPages();
      pages.innerHTML = '<p class="sv-wait">楽譜を読み込んでいます…</p>';
      scroll.scrollTo(0, 0);
      try {
        const blob = await ClubAPI.file(f.id, false);
        if (stale()) return;
        if (/^image\//.test(blob.type)) {
          imageUrl = URL.createObjectURL(blob);
          pages.innerHTML = '<div class="sv-pg"><img alt=""></div>';
          const img = pages.querySelector('img');
          img.onerror = () => { if (!stale()) failed(); };
          img.src = imageUrl;
          return;
        }
        const pdfjs = await window.loadPdfjs();
        const opened = await pdfjs.getDocument({
          data: new Uint8Array(await blob.arrayBuffer()),
          cMapUrl: `${CMAPS}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${CMAPS}standard_fonts/`,
        }).promise;
        if (stale()) { opened.destroy(); return; }
        doc = opened;
        const list = [];
        for (let n = 1; n <= opened.numPages; n++) {
          const page = await opened.getPage(n);
          if (stale()) return;
          const base = page.getViewport({ scale: 1 });
          const box = document.createElement('div');
          box.className = 'sv-pg';
          box.style.aspectRatio = `${base.width} / ${base.height}`;
          box._page = page;
          list.push(box);
        }
        pages.replaceChildren(...list);
        // 見えているあたりのページだけを絵にする（長いスコアでも重くならないように）
        observer = new IntersectionObserver((entries) => entries.forEach((e) => {
          e.target._near = e.isIntersecting;
          if (e.isIntersecting) draw(e.target);
          else dropPage(e.target);
        }), { root: scroll, rootMargin: '100% 0px' });
        list.forEach((b) => observer.observe(b));
      } catch (e) {
        if (!stale()) failed();
      }
    }
    function failed() {
      pages.innerHTML = '<div class="sv-wait"><p>楽譜を出せませんでした</p><button class="sv-re" data-sv="retry">もう一度</button><button class="sv-re" data-sv="outside">別の画面で開く</button></div>';
    }
    function dropPage(box) {
      if (box._task) { box._task.cancel(); box._task = null; }
      box._w = 0;
      const c = box.querySelector('canvas');
      if (c) { c.width = 0; c.height = 0; c.remove(); }
    }
    async function draw(box) {
      const base = box._page.getViewport({ scale: 1 });
      const cssW = box.clientWidth;
      if (!cssW) return;
      let scale = (cssW / base.width) * Math.min(3, window.devicePixelRatio || 1);
      scale = Math.min(scale, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
      const vp = box._page.getViewport({ scale });
      const w = Math.round(vp.width);
      if (box._w === w) return;
      if (box._task) box._task.cancel();
      box._w = w;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = Math.round(vp.height);
      const task = box._page.render({ canvasContext: c.getContext('2d'), viewport: vp });
      box._task = task;
      try {
        await task.promise;
        if (box._task !== task) return;
        box._task = null;
        const old = box.querySelector('canvas');
        if (old) { old.width = 0; old.height = 0; }
        box.replaceChildren(c); // 描けてから入れかえる（大きさを変えたときに白くならない）
      } catch (e) {
        if (box._task === task) { box._task = null; box._w = 0; }
      }
    }
    function redraw() {
      pages.querySelectorAll('.sv-pg').forEach((b) => { if (b._page && b._near) draw(b); });
    }
    function clearPages() {
      if (observer) observer.disconnect();
      observer = null;
      pages.querySelectorAll('.sv-pg').forEach((b) => { if (b._page) dropPage(b); });
      pages.replaceChildren();
      if (doc) doc.destroy();
      doc = null;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      imageUrl = null;
    }

    // 大きさを変える。(x, y) のところが動かないようにする（なければ画面のまん中）
    let redrawTimer = 0;
    function setZoom(z, x, y) {
      z = Math.max(1, Math.min(3, z));
      const r = scroll.getBoundingClientRect();
      const px = x == null ? r.width / 2 : x - r.left;
      const py = y == null ? r.height / 2 : y - r.top;
      const fx = (scroll.scrollLeft + px) / scroll.scrollWidth;
      const fy = (scroll.scrollTop + py) / scroll.scrollHeight;
      zoom = z;
      pages.style.width = `${z * 100}%`;
      scroll.scrollLeft = fx * scroll.scrollWidth - px;
      scroll.scrollTop = fy * scroll.scrollHeight - py;
      clearTimeout(redrawTimer);
      redrawTimer = setTimeout(redraw, 200);
    }
    // 2本の指でも大きくできる
    let pinch = null;
    const gap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    scroll.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) pinch = { gap: gap(e.touches), zoom };
    }, { passive: true });
    scroll.addEventListener('touchmove', (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const t = e.touches;
      setZoom(pinch.zoom * (gap(t) / pinch.gap), (t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2);
    }, { passive: false });
    ['touchend', 'touchcancel'].forEach((n) => scroll.addEventListener(n, () => { pinch = null; }));
    const onResize = () => { clearTimeout(redrawTimer); redrawTimer = setTimeout(redraw, 200); };
    window.addEventListener('resize', onResize);

    // ---------- 音源 ----------
    const a = sharedAudio();
    let trackNo = 0;
    let trackState = 'none'; // none / loading / ready / error
    let wantPlay = false;
    let track = null;
    let trackUrl = null;
    let dragging = false;
    const msg = (t) => { const m = q('.sv-msg'); if (m) m.textContent = t || ''; };

    async function loadTrack(f, play) {
      const no = ++trackNo;
      track = f;
      wantPlay = play;
      a.pause();
      a.removeAttribute('src');
      a.load();
      if (trackUrl) URL.revokeObjectURL(trackUrl);
      trackUrl = null;
      trackState = 'loading';
      msg('音源を読み込んでいます…');
      drawAudio();
      try {
        const blob = await ClubAPI.file(f.id, false);
        if (closed || no !== trackNo) return;
        trackUrl = URL.createObjectURL(blob);
        a.src = trackUrl;
        trackState = 'ready';
        msg('');
        if (wantPlay) start();
      } catch (e) {
        if (closed || no !== trackNo) return;
        trackState = 'error';
        msg('音源を読み込めませんでした。▶ でもう一度');
      }
      drawAudio();
    }
    function start() {
      a.play().catch((e) => {
        if (closed || (e && e.name === 'AbortError')) return;
        // 読み込みに時間がかかると、iPhone などは自動では鳴らせない
        msg(e && e.name === 'NotAllowedError' ? '▶ を押すと鳴ります' : 'この音源は鳴らせませんでした');
      });
    }
    function togglePlay() {
      if (trackState === 'error') return loadTrack(track, true);
      if (trackState === 'loading') { wantPlay = !wantPlay; return drawAudio(); }
      msg('');
      if (a.paused) start();
      else a.pause();
    }
    function drawAudio() {
      const b = q('.sv-play');
      if (!b) return;
      const on = trackState === 'loading' ? wantPlay : !a.paused;
      b.textContent = on ? '⏸' : '▶';
      b.setAttribute('aria-label', on ? '止める' : '再生');
      const dur = trackState === 'ready' && isFinite(a.duration) ? a.duration : 0;
      q('[data-t="all"]').textContent = mmss(dur);
      if (dragging) return;
      const cur = trackState === 'ready' ? a.currentTime : 0;
      q('[data-t="now"]').textContent = mmss(cur);
      q('.sv-seek').value = dur ? Math.round((cur / dur) * 1000) : 0;
    }
    const seek = q('.sv-seek');
    if (seek) {
      seek.addEventListener('input', () => {
        dragging = true;
        q('[data-t="now"]').textContent = mmss((seek.value / 1000) * (a.duration || 0));
      });
      seek.addEventListener('change', () => {
        dragging = false;
        if (trackState === 'ready' && isFinite(a.duration)) a.currentTime = (seek.value / 1000) * a.duration;
        drawAudio();
      });
    }

    // ---------- ボタン ----------
    layer.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sv]');
      if (!b) return;
      const k = b.dataset.sv;
      if (k === 'close') close();
      else if (k === 'in') setZoom(ZOOMS.find((z) => z > zoom + 0.01) || 3);
      else if (k === 'out') setZoom([...ZOOMS].reverse().find((z) => z < zoom - 0.01) || 1);
      else if (k === 'outside') opt.openOutside(score.id, score.name);
      else if (k === 'retry') showScore(score);
      else if (k === 'play') togglePlay();
      else if (k === 'back' && trackState === 'ready') a.currentTime = Math.max(0, a.currentTime - 5);
    });
    q('.sv-part').addEventListener('change', (e) => showScore(scores.find((f) => f.id === e.target.value)));
    const ts = q('.sv-track');
    if (ts) ts.addEventListener('change', () => loadTrack(tracks.find((f) => f.id === ts.value), !a.paused || wantPlay && trackState === 'loading'));

    // ---------- 開く・閉じる ----------
    // スマホの「戻る」でも、この画面だけが閉じる
    const onPop = () => destroy();
    const onVisible = () => { if (document.visibilityState === 'visible') keepScreenOn(true); };
    history.pushState({ ...(history.state || {}), scoreView: true }, '');
    window.addEventListener('popstate', onPop);
    document.addEventListener('visibilitychange', onVisible);
    keepScreenOn(true);

    function close() {
      if (history.state && history.state.scoreView) history.back(); // popstate で片づける
      else destroy();
    }
    function destroy() {
      if (closed) return;
      closed = true;
      view = null;
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(redrawTimer);
      clearPages();
      a.pause();
      a.removeAttribute('src');
      a.load();
      if (trackUrl) URL.revokeObjectURL(trackUrl);
      layer.remove();
      document.body.style.overflow = bodyOverflow;
      if (!metronome.isRunning) keepScreenOn(false);
    }

    view = { destroy, drawAudio };
    showScore(firstScore);
    if (firstTrack) loadTrack(firstTrack, asked === firstTrack);
  }

  return { open, isOpen: () => !!view };
})();

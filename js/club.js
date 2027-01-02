// 残響の運営：ホーム・イベント・曲目リストの画面
// ・下のタブ：ホーム／イベント／道具箱（今までの練習の道具）／お知らせ
// ・データのやりとりは club-api.js、決まりごとは club-core.js

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`).replace(/\n/g, '<br>');
  const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
  const KIND = { practice: '練習', party: '打ち上げ', concert: '本番', other: '予定' };
  const AV_COLORS = ['#2A7F7A', '#E4572E', '#2F5DC8', '#2E8B57', '#8A6500', '#B0476E', '#5B4BA8'];

  let data = ClubAPI.cached(); // { state, me, owner, now }
  let route = { view: 'home' }; // home | events | event | songs
  let eventsTab = 'next'; // next | past
  let songFilter = 'all';
  let songQuery = '';
  let busy = false;
  let loadedOnce = false;

  // ---------- 小さな道具 ----------
  const S = () => (data && data.state) || { members: {}, songs: {}, events: {}, posts: {} };
  const me = () => (data && data.me) || '';
  const isOwner = () => !!(data && data.owner);
  const isMember = () => !!(me() && S().members[me()]);
  const now = () => Date.now();
  const today = () => ClubCore.today(now());
  const nameOf = (id) => ClubCore.memberName(S(), id);
  const songOf = (id) => S().songs[id];
  const arrOf = (song, arrId) => (song && (song.arrs.find((a) => a.id === arrId) || song.arrs[0])) || null;

  function fmtDate(d, withYear) {
    if (!d) return '日にち未定';
    if (/^\d{4}$/.test(d)) return `${d}年`;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
    if (!m) return d;
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const y = withYear || m[1] !== today().slice(0, 4) ? `${m[1]}年` : '';
    return `${y}${Number(m[2])}月${Number(m[3])}日（${WEEK[dt.getDay()]}）`;
  }
  // 祝日の名前（祝日でなければ何も出さない）
  const holTag = (d) => { const h = Holidays.name(d); return h ? ` <span class="cl-hol">${esc(h)}</span>` : ''; };
  function fmtAgo(t) {
    const s = Math.max(0, (now() - t) / 1000);
    if (s < 60) return 'たった今';
    if (s < 3600) return `${Math.floor(s / 60)}分前`;
    if (s < 86400) return `${Math.floor(s / 3600)}時間前`;
    if (s < 86400 * 7) return `${Math.floor(s / 86400)}日前`;
    const d = new Date(t);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
  function daysUntil(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return null;
    return Math.round((Date.parse(d) - Date.parse(today())) / 86400000);
  }
  function durSec(s) {
    const m = /^(\d+):(\d{2})$/.exec(s || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  }
  function fmtDur(sec) {
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }
  function yen(n) {
    return `${Number(n || 0).toLocaleString()}円`;
  }
  // 人ごとの顔：江戸のキャラクター（スレッドと同じ顔。タカシはマエストロ）
  function avatar(id, px = 32) {
    const name = nameOf(id) || '？';
    if (typeof edoFaceSvg === 'function') return `<span class="cl-av face" style="width:${px}px;height:${px}px">${edoFaceSvg(name, px)}</span>`;
    let h = 0;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return `<span class="cl-av" style="background:${AV_COLORS[h % AV_COLORS.length]}">${esc(name.slice(0, 1))}</span>`;
  }
  // 顔の割りあて（メンバー登録の早い順。スレッドと同じ順なので、同じ人は同じ顔）
  function assignFaces() {
    if (typeof edoAssign !== 'function') return;
    if (isOwner() && isMember() && typeof edoAddMasterName === 'function') edoAddMasterName(S().members[me()].name);
    const names = Object.values(S().members).sort((a, b) => (a.at || 0) - (b.at || 0)).map((m) => m.name);
    if (names.length) {
      try { localStorage.setItem('practice-app-face-order', JSON.stringify(names)); } catch (e) { /* とっておけなくてもよい */ }
    }
    edoAssign(names);
    // 自分でえらんだアイコン
    if (typeof edoSetIcons === 'function') {
      const icons = {};
      Object.values(S().members).forEach((m) => { if (m.icon) icons[m.name] = m.icon; });
      edoSetIcons(icons);
    }
  }
  function toast(msg) {
    let t = $('clToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'clToast';
      t.className = 'cl-toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('show'), 2600);
  }
  const ERRORS = {
    member: '先にメンバー登録をしてください。', perm: 'これを変えられるのは、作った人とタカシだけです。', gone: '見つかりませんでした（消されたかもしれません）。',
    title: '名前を入れてください。', date: '日にちの形がちがいます。', shares: '割る人を1人以上選んでください。', empty: '何か書くか、写真を選んでください。',
    dates: '候補の日を1つ以上入れてください。', name: '名前を入れてください。',
    'dup-song': '同じ名前の曲が、もう曲目リストにあります。',
    decided: 'もう日にちが決まっているので、直せません。',
  };

  // すぐ画面に出してよい軽い操作（出欠・投票・○△×・見たよ・受け取りの印など）：
  // 押した瞬間にこの端末で同じ決まり（ClubCore）を当てて描き直し、受け取り口へはうしろで順に送る
  const QUICK = new Set([
    'attend', 'vote', 'poll-answer', 'post-like', 'money-paid', 'decide', 'program-order', 'part-set', 'notice-tag',
    'cand-add', 'cand-delete', 'song-add', 'song-edit', 'poll-create', 'poll-decide', 'poll-delete', 'poll-edit',
    'sched-add', 'sched-edit', 'sched-delete', 'money-add', 'money-edit', 'money-delete',
    'program-add', 'program-remove', 'event-create', 'event-edit', 'post-comment', 'post-comment-delete', 'post-delete',
    'member-edit', 'member-delete', 'post-archive', 'cands-close', 'song-file-add',
  ]);
  // ---------- 送る箱（outbox）----------
  // 押した操作は、まずこの端末の「送る箱」に入れて（アプリを閉じても残る）、受け取り口へ1つずつ送る。
  // 返事が来たら箱から出す。電波が切れた・返事の前にアプリが閉じた → 次に開いたとき・電波がもどったときに送り直す。
  // 操作ごとに番号（cid）をつけているので、送り直しても受け取り口で2つにはならない（ClubCore.apply）
  const OUTBOX_KEY = 'zankyo-club-outbox';
  const IDMAP_KEY = 'zankyo-club-idmap';
  const loadJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch (e) { return d; } };
  let outbox = loadJson(OUTBOX_KEY, []);
  // 手元で仮につけた番号 → 受け取り口がつけた本当の番号（あとから送る操作の番号を差しかえる）
  const idMap = loadJson(IDMAP_KEY, {});
  function saveOutbox() {
    try {
      localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox));
      // 古い差しかえは捨てる（箱が空のときだけ）
      if (!outbox.length && Object.keys(idMap).length > 200) Object.keys(idMap).forEach((k) => delete idMap[k]);
      localStorage.setItem(IDMAP_KEY, JSON.stringify(idMap));
    } catch (e) {}
  }
  const newCid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const rid = (x) => idMap[x] || x;
  const ID_KEYS = ['id', 'eventId', 'songId', 'pollId', 'commentId', 'member', 'payer'];
  function mapIds(o) {
    const out = Object.assign({}, o);
    ID_KEYS.forEach((k) => { if (typeof out[k] === 'string' && idMap[out[k]]) out[k] = idMap[out[k]]; });
    if (Array.isArray(out.songIds)) out.songIds = out.songIds.map((x) => idMap[x] || x);
    return out;
  }
  const pendingCount = () => outbox.length;

  // 画面の下に「保存しています… → 保存しました ✓」を出す（保存できたかどうかが、いつもわかるように）
  let syncState = '';
  function showSync(state) {
    syncState = state;
    let el = $('clSync');
    if (!el) {
      el = document.createElement('div');
      el.id = 'clSync';
      el.className = 'cl-sync';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
      el.addEventListener('click', () => { if (syncState === 'offline') flush(); });
    }
    clearTimeout(el._h);
    el.className = 'cl-sync show ' + state;
    if (state === 'saving') el.textContent = `保存しています…${outbox.length > 1 ? `（${outbox.length}件）` : ''}`;
    else if (state === 'saved') el.textContent = '✓ 保存しました';
    else if (state === 'offline') el.textContent = `⚠ まだ保存できていません（${outbox.length}件）。電波がもどったら自動で送ります。押すと今すぐ送ります`;
    if (state === 'saved') el._h = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function actQuick(o, okMsg) {
    // 仮の番号（tmp…）は、もう本当の番号がわかっていれば差しかえてから当てる
    // （新しい曲を足してすぐ「曲を出す」とき、ひとことを書いている間に曲の保存が終わると、仮の番号の曲が見つからなくなっていた）
    o = Object.assign({ cid: newCid() }, mapIds(o));
    const copy = JSON.parse(JSON.stringify(data.state));
    const r = ClubCore.apply(copy, o, { member: me(), owner: isOwner(), reader: ClubAPI.reader() }, Date.now(), () => 'tmp' + Math.random().toString(36).slice(2, 10));
    if (!r.ok) {
      toast(ERRORS[r.error] || 'うまくいきませんでした。');
      return Promise.resolve(null);
    }
    data = Object.assign({}, data, { state: copy });
    render();
    if (okMsg) toast(okMsg);
    outbox.push({ o, tmp: r.id || '' });
    saveOutbox();
    flush();
    return Promise.resolve(r);
  }

  // 箱の中身を順に送る（同時に2つは走らせない）
  let flushing = false;
  let retryTimer = 0;
  async function flush() {
    if (flushing || !outbox.length) return;
    flushing = true;
    clearTimeout(retryTimer);
    showSync('saving');
    let last = null;
    while (outbox.length) {
      const item = outbox[0];
      let res;
      try {
        res = await ClubAPI.op(mapIds(item.o));
      } catch (e) {
        res = undefined;
      }
      if (!res || typeof res !== 'object') {
        // つながらなかった：箱に残したまま、少し待って送り直す
        flushing = false;
        showSync('offline');
        retryTimer = setTimeout(flush, 20000);
        return;
      }
      outbox.shift();
      if (item.tmp && res.id && item.tmp !== res.id) {
        idMap[item.tmp] = res.id;
        // 開いている画面が仮の番号なら、本当の番号に差しかえる
        if (route.id === item.tmp) route.id = res.id;
        if (route.pick === item.tmp) route.pick = res.id;
      }
      saveOutbox();
      if (!res.ok) {
        toast(ERRORS[res.error] || '保存できませんでした。もう一度ためしてください。');
      }
      if (res.state) last = res;
      if (outbox.length) showSync('saving');
    }
    flushing = false;
    showSync('saved');
    if (last) {
      data = { state: last.state, me: last.me, owner: last.owner, now: last.now };
      if ($('clSheet')) needsRender = true;
      else if (typing()) renderLater = true;
      else render();
    }
  }
  // 箱に残っている操作を、手元の画面に重ねて出す（開き直したとき、まだ届いていない分も見えるように）
  function overlayOutbox(d) {
    if (!d || !d.state || !outbox.length) return d;
    const copy = JSON.parse(JSON.stringify(d.state));
    outbox.forEach((item) => {
      let used = false;
      ClubCore.apply(copy, mapIds(item.o), { member: d.me || me(), owner: isOwner(), reader: ClubAPI.reader() }, Date.now(),
        () => (!used && item.tmp ? ((used = true), item.tmp) : 'tmp' + Math.random().toString(36).slice(2, 10)));
    });
    return Object.assign({}, d, { state: copy });
  }
  window.addEventListener('online', () => flush());
  // 新しい版への切りかえ（update.js）は、書いている途中・送っている途中は待ってもらう
  window.clubBusy = () => !!$('clSheet') || ScoreView.isOpen() || outbox.length > 0 || typing() || window.clubUploading();

  // 操作を送る。うまくいったら画面を描き直す
  async function act(o, okMsg) {
    if (QUICK.has(o.type) && data && data.state && (isMember() || isOwner())) return actQuick(o, okMsg);
    if (busy) return null;
    busy = true;
    document.body.classList.add('cl-busy');
    try {
      const r = await ClubAPI.op(mapIds(o));
      if (r && r.state) data = { state: r.state, me: r.me, owner: r.owner, now: r.now };
      if (!r || !r.ok) {
        toast(ERRORS[r && r.error] || 'うまくいきませんでした。もう一度ためしてください。');
        render();
        return null;
      }
      if (okMsg) toast(okMsg);
      render();
      return r;
    } catch (e) {
      toast('つながりませんでした。電波のよいところでもう一度。');
      return null;
    } finally {
      busy = false;
      document.body.classList.remove('cl-busy');
    }
  }

  // 文字を書いている途中か（書いている最中に描き直すと、書きかけが消えてしまう）
  function typing() {
    const a = document.activeElement;
    return !!(a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.closest('#clubHome, #clubEvents'));
  }
  let renderLater = false;
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (renderLater && !typing()) { renderLater = false; render(); }
    }, 300);
  });

  async function refresh() {
    if (outbox.length) { flush(); return; } // 送っている途中の操作があるときは、読み直しで画面を戻さない（送り終わると新しい全体が届く）
    try {
      const r = await ClubAPI.load();
      if (r && r.ok) {
        if (outbox.length) return; // 読んでいる間に押した操作がある
        data = r;
        loadedOnce = true;
        if (typing()) renderLater = true; // 書き終わってから描き直す
        else render();
      }
    } catch (e) {
      // 前に読んだものを出したまま
    }
  }

  // ---------- 画面の切り替え（下のタブ） ----------
  const noticeOpen = () => { const v = $('noticeView'); return !!(v && !v.hidden); };
  function setMode(mode, push, keepNotice) {
    if (mode === 'notice') {
      const b = $('openNotice');
      if (b && !noticeOpen()) b.click();
      return;
    }
    // お知らせを開いたまま下のタブを押したら、お知らせを閉じてその画面へ
    if (noticeOpen() && !keepNotice) {
      const c = $('closeNotice');
      if (c) c.click();
    }
    document.body.dataset.mode = mode;
    document.querySelectorAll('.mtab').forEach((b) => b.classList.toggle('active', b.dataset.mode === (noticeOpen() ? 'notice' : mode)));
    if (mode === 'home') route = { view: 'home' };
    if (mode === 'event' && !['events', 'event', 'songs'].includes(route.view)) route = { view: 'events' };
    if (mode !== 'tools') {
      if (push !== false) history.replaceState({ club: route }, '');
      render();
      window.scrollTo(0, 0);
    }
  }
  window.setAppMode = (m) => {
    if (document.body.dataset.mode !== m) setMode(m);
  };

  function go(r) {
    // 仮の番号で開こうとしたときは、本当の番号に差しかえる
    if (r.id && idMap[r.id]) r.id = idMap[r.id];
    if (r.pick && idMap[r.pick]) r.pick = idMap[r.pick];
    route = r;
    document.body.dataset.mode = r.view === 'home' ? 'home' : 'event';
    document.querySelectorAll('.mtab').forEach((b) => b.classList.toggle('active', b.dataset.mode === document.body.dataset.mode));
    history.pushState({ club: r }, '');
    render();
    window.scrollTo(0, 0);
  }
  window.addEventListener('popstate', (e) => {
    if (e.state && e.state.club) {
      route = e.state.club;
      const m = route.view === 'home' ? 'home' : 'event';
      if (document.body.dataset.mode !== 'tools') {
        document.body.dataset.mode = m;
        document.querySelectorAll('.mtab').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
      }
      render();
    }
  });

  // ---------- 描く ----------
  function render() {
    syncNoticeName();
    assignFaces();
    // 書きかけの「ひとこと」（日程調整）を描き直しても残す
    const notes = {};
    document.querySelectorAll('[data-poll] .cl-poll-note').forEach((i) => { notes[i.closest('[data-poll]').dataset.poll] = i.value; });
    renderInner();
    document.querySelectorAll('[data-poll] .cl-poll-note').forEach((i) => {
      const k = i.closest('[data-poll]').dataset.poll;
      if (k in notes) i.value = notes[k];
    });    document.querySelectorAll('.cl-comment-in textarea').forEach((t) => { if (t.value) growBox(t); });
  }
  function renderInner() {
    if (route.id && idMap[route.id]) route.id = idMap[route.id];
    if (route.pick && idMap[route.pick]) route.pick = idMap[route.pick];
    if (document.body.dataset.mode === 'home') renderHome();
    else if (document.body.dataset.mode === 'event') {
      if (route.view === 'event' && S().events[route.id]) renderEvent(S().events[route.id]);
      else if (route.view === 'songs') renderSongs();
      else if (route.view === 'genten') renderGenten();
      else renderEvents();
    }
    updateBadge();
  }

  // 下のタブ「ホーム」に、自分へのおねがいの数
  function updateBadge() {
    const n = isMember() ? asks().length : 0;
    const dot = $('mtabHomeBadge');
    if (dot) {
      dot.textContent = n;
      dot.hidden = !n;
    }
  }

  // 大きなイベント（終わっていないもの）を日付の近い順に
  function upcoming() {
    return Object.values(S().events)
      .filter((e) => !ClubCore.isPast(e, now()))
      .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.at - b.at);
  }
  function pastEvents() {
    return Object.values(S().events)
      .filter((e) => ClubCore.isPast(e, now()))
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.at - a.at);
  }

  // 自分へのおねがい
  function asks() {
    const out = [];
    const m = me();
    upcoming().forEach((e) => {
      if (!e.attend[m]) out.push({ icon: '🙋', tone: 'y', text: `${e.title}に出ますか？`, sub: e.deadline ? `しめきり ${fmtDate(e.deadline)}` : '出る／出ないを答えてください', go: { view: 'event', id: e.id, at: 'attend' } });
      e.polls.forEach((p) => {
        if (!p.decided && !p.answers[m]) out.push({ icon: '🗓', tone: 't', text: `${p.title}の ○△× に答えてください`, sub: `${e.title}${p.deadline ? ' ・ しめきり ' + fmtDate(p.deadline) : ''}`, go: { view: 'event', id: e.id, at: 'polls' } });
      });
      const open = e.candsClosed ? [] : e.cands.filter((c) => !c.decided);
      if (open.length && e.attend[m] === 'yes' && !open.some((c) => c.votes.includes(m))) {
        out.push({ icon: '🎺', tone: 'y', text: '曲えらびに 👍 を付けてください', sub: `${e.title} ・ 候補 ${open.length}曲`, go: { view: 'event', id: e.id, at: 'cands' } });
      }
    });
    Object.values(S().events).forEach((e) => {
      e.money.forEach((x) => {
        if (x.shares && m in x.shares && !x.paid[m] && x.payer !== m) {
          out.push({ icon: '🧾', tone: 'r', text: `会計係から：${x.title}`, sub: `あなたは まだ ／ ${yen(x.shares[m])}（${nameOf(x.payer)} さんへ）`, go: { view: 'event', id: e.id, at: 'money' } });
        }
      });
    });
    return out;
  }

  // つぎの予定（全部のイベントから）
  function nextSchedule(limit) {
    const t = today();
    const items = [];
    upcoming().forEach((e) => {
      e.sched.forEach((s) => {
        if (s.date >= t) items.push({ e, s, kind: s.kind, date: s.date, time: s.time, sortTime: s.time, place: s.place, note: s.note });
      });
      if (/^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.date >= t) items.push({ e, kind: e.kind === 'concert' ? 'concert' : 'other', date: e.date, time: e.gather ? `集合 ${e.gather}` : e.time, sortTime: e.gather || e.time, place: e.place, note: e.title });
    });
    const hm = (x) => { const m = /(\d{1,2}):(\d{2})/.exec(x || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
    items.sort((a, b) => a.date.localeCompare(b.date) || hm(a.sortTime) - hm(b.sortTime));
    return items.slice(0, limit || 99);
  }

  function schedCard(x, showEvent) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(x.date);
    const dt = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    const attend = x.e ? Object.values(x.e.attend).filter((v) => v === 'yes').length : 0;
    const d = daysUntil(x.date);
    return `<div class="cl-card cl-sched" data-go-event="${esc(x.e.id)}">
      <div class="cl-date k-${x.kind}"><span>${m ? Number(m[2]) + '月' : ''}</span><b>${m ? Number(m[3]) : '?'}</b><span>${dt ? WEEK[dt.getDay()] : ''}</span></div>
      <div class="cl-sched-body">
        <div class="cl-kind k-${x.kind}">${KIND[x.kind] || '予定'}${d === 0 ? ' ・ 今日' : d === 1 ? ' ・ あした' : ''}</div>${holTag(x.date)}
        <div class="cl-sched-main">${esc([x.time, x.place].filter(Boolean).join('　') || x.note || '')}</div>
        <div class="cl-muted">${showEvent ? esc(x.e.title) : esc(x.kind === 'concert' ? '' : x.note || '')}${x.kind === 'practice' && attend ? ` ・ 出る ${attend}人` : ''}</div>
      </div></div>`;
  }

  function burst(n, label) {
    return `<div class="cl-burst"><svg viewBox="0 0 100 100" aria-hidden="true"><polygon points="50,2 57,22 75,8 72,30 94,26 80,43 98,55 77,62 88,82 66,78 64,98 50,84 36,98 34,78 12,82 23,62 2,55 20,43 6,26 28,30 25,8 43,22"/></svg><div>${esc(label)}<b>${n}</b>日</div></div>`;
  }

  // ---------- ホーム ----------
  function renderHome() {
    const root = $('clubHome');
    if (!root) return;
    const st = S();
    let html = '';
    if (ClubAPI.mock) html += '<div class="cl-mock">お試しモード：この端末の中だけで動いています（みんなには届きません）</div>';
    if (ClubAPI.preview) html += '<div class="cl-mock">お試し版：データは本物です。みんなへの通知は送りません</div>';
    if (!data) {
      html += '<div class="cl-card cl-center cl-muted">読みこんでいます…</div>';
      root.innerHTML = html;
      return;
    }
    html += newYearCard();
    if (!isMember()) html += registerCard();
    html += cmBand();

    const ev = upcoming()[0];
    const hero = ev ? (() => {
      const d = daysUntil(ev.date);
      return `<div class="cl-hero" data-go-event="${esc(ev.id)}">
        ${d != null && d >= 0 ? burst(d, d === 0 ? '本番は' : '本番まで') : ''}
        <div class="cl-hero-ev">いまのイベント</div>
        <div class="cl-hero-title">${esc(ev.title)}</div>
        <div class="cl-hero-when">${esc(fmtDate(ev.date))}${ev.place ? '　' + esc(ev.place) : ''}</div>
        <div class="cl-hero-go">イベントを開く ›</div>
      </div>`;
    })() : `<div class="cl-hero cl-hero-empty"><div class="cl-hero-ev">いまのイベント</div><div class="cl-hero-title">まだありません</div><div class="cl-hero-when">次の本番が決まったら、イベントを作りましょう</div><button class="cl-btn y" data-act="event-new">＋ イベントを作る</button></div>`;
    html += `<div class="cl-home-grid"><div class="cl-home-main">${hero}`;

    if (isMember()) {
      const list = asks();
      html += `<h2 class="cl-h">あなたへのおねがい</h2>`;
      html += list.length
        ? list.map((a, i) => `<button class="cl-card cl-ask" data-ask="${i}"><span class="cl-ask-ic ${a.tone}">${a.icon}</span><span class="cl-ask-tx">${esc(a.text)}<small>${esc(a.sub)}</small></span><span class="cl-go">›</span></button>`).join('')
        : '<div class="cl-card cl-muted cl-center">いまは、おねがいはありません</div>';
    }
    const sched = nextSchedule(4);
    if (sched.length) html += `<h2 class="cl-h">つぎの予定</h2>${sched.map((x) => schedCard(x, true)).join('')}`;
    html += `</div><div class="cl-home-side">`;

    // みんなの投稿（しまったものは、いちばん下の「しまった投稿」で見る）
    const allPosts = Object.values(st.posts).sort((a, b) => b.at - a.at);
    const archived = allPosts.filter((p) => p.archived);
    if (route.archived) {
      html += `<h2 class="cl-h">しまった投稿</h2><button class="cl-back" data-act="archived-close">‹ みんなの投稿にもどる</button>`;
      // 投稿した月ごとに分けて、新しい順に
      let lastMonth = '';
      html += archived.length ? archived.map((p) => {
        const d = new Date(p.at);
        const month = `${d.getFullYear()}年${d.getMonth() + 1}月`;
        const head = month !== lastMonth ? `<h3 class="cl-h3 cl-month">${month}</h3>` : '';
        lastMonth = month;
        return head + postCard(p);
      }).join('') : '<div class="cl-card cl-muted cl-center">しまった投稿はありません</div>';
    } else {
      const posts = allPosts.filter((p) => !p.archived);
      const shown = posts.slice(0, route.morePosts ? 60 : 8);
      html += `<h2 class="cl-h">みんなの投稿</h2>`;
      if (isMember()) html += `<button class="cl-card cl-compose" data-act="post-new"><span class="cl-compose-in">写真やひとことを投稿…</span><span class="cl-compose-cam">📷</span></button>`;
      // テーマのある話（Tシャツ・新年会の店など）は、スレッドで続けて話す
      if (isMember()) html += `<p class="cl-mini cl-thread-hint">テーマのある相談は <button class="cl-link" data-act="open-notice">スレッド</button> へ</p>`;
      html += shown.length ? shown.map(postCard).join('') : '<div class="cl-card cl-muted cl-center">まだ投稿はありません。練習や打ち上げの写真をどうぞ</div>';
      if (posts.length > shown.length) html += `<button class="cl-btn o wide" data-act="more-posts">もっと見る</button>`;
      if (archived.length) html += `<button class="cl-link cl-archived-link" data-act="archived-open">しまった投稿（${archived.length}件）</button>`;
    }
    html += `</div></div>`;
    // 自分の登録（名前・楽器を直せる）。タカシの端末には、メンバーの一覧も
    if (isMember()) {
      const m = st.members[me()];
      html += `<div class="cl-card cl-me-card">${avatar(me(), 40)}<span class="cl-muted">あなたの登録</span><b>${esc(m.name)}</b>${m.part ? `<span class="cl-muted">${esc(PartOrder.label(m.part))}</span>` : ''}<button class="cl-btn o" data-act="me-edit">直す・アイコン</button></div>`;
    }
    if (isOwner()) html += `<button class="cl-card cl-share-app" data-act="members"><span class="cl-ask-ic">👥</span><span class="cl-ask-tx">メンバーの一覧（タカシだけ）<small>${Object.keys(st.members).length}人 ・ 名前を直す・二重の登録を消す</small></span><span class="cl-go">›</span></button>`;
    // アプリを人に紹介する（QRコードの画面。前は上の帯にあった）
    // タカシに連絡（SMS・メール。前はスレッドの画面にあった）
    html += `<button class="cl-card cl-share-app" data-act="contact"><span class="cl-ask-ic">✉️</span><span class="cl-ask-tx">タカシに連絡<small>SMS かメールで、タカシに直接</small></span><span class="cl-go">›</span></button>`;
    // 開発きろく：アプリをいつ・どう直したか（js/devlog.js）
    html += `<button class="cl-card cl-share-app" data-act="devlog"><span class="cl-ask-ic">🛠</span><span class="cl-ask-tx">開発きろく<small>アプリをいつ・どう直したか</small></span><span class="cl-go">›</span></button>`;
    html += `<button class="cl-card cl-share-app" data-act="share-app"><span class="cl-ask-ic">📱</span><span class="cl-ask-tx">このアプリを人に紹介する<small>QRコードを見せて、スマホに入れてもらえます</small></span><span class="cl-go">›</span></button>`;
    // いちばん下に、そっと：この場所の原点
    html += `<button class="cl-genten-link" data-act="genten"><span class="cl-genten-line"></span>${gentenRipple()}<span class="cl-genten-t">この場所の原点</span></button>`;
    root.innerHTML = html;
    loadThumbs(root);
  }

  // ---------- お正月（2027年1月1日〜3日だけ、ホームのいちばん上。文はタカシの言葉。2027年は未年なので、ひつじがラッパを吹く） ----------
  function newYearCard() {
    const d = new Date();
    if (d.getFullYear() !== 2027 || d.getMonth() !== 0 || d.getDate() > 3) return '';
    const colors = ['#E4572E', '#E3B514', '#FFFFFF', '#3E86B0', '#F29CA8'];
    const confetti = Array.from({ length: 18 }, (_, i) => `<i style="left:${(i * 37 + 5) % 98}%;background:${colors[i % 5]};animation-duration:${6 + (i % 5)}s;animation-delay:-${(i * 1.7) % 9}s"></i>`).join('');
    return `<div class="cl-newyear">
      <button class="cl-newyear-scene" data-act="newyear" aria-label="ラッパを吹くひつじ">
        <img src="icons/newyear-2027.jpg" width="1308" height="736" alt="">
        <span class="cl-newyear-say">メェ〜 いい音の年に！</span>
      </button>
      <div class="cl-newyear-body">
        <div class="cl-newyear-day">2027 お正月 ・ ${['元日', '二日', '三日'][d.getDate() - 1]}</div>
        <h2 class="cl-newyear-lead">今年もよろしく<br>お願いいたします</h2>
        <p>ブルーフェスに向けて、編曲をしました。<br>ちょっと難易度は高めですが、それぞれができる範囲で頑張っていただけたら大丈夫です。ご負担にならない範囲で、やれればと思っています。</p>
        <p class="cl-newyear-smile">楽しく、みんなで笑いましょう！</p>
        <p>今年も頑張りましょう。<br>どうぞよろしくお願いします。</p>
        <div class="cl-newyear-sign">タカシ</div>
      </div>
      <div class="cl-newyear-confetti" aria-hidden="true">${confetti}</div>
    </div>`;
  }
  // ひつじを押すと、はねて、ひとこと
  function newYearHop() {
    const c = document.querySelector('.cl-newyear');
    if (!c) return;
    c.classList.remove('hop');
    void c.offsetWidth;
    c.classList.add('hop');
  }

  function registerCard() {
    const name = (typeof settings === 'object' && settings.noticeName) || '';
    return `<div class="cl-card cl-register">
      <div class="cl-reg-title">メンバー登録をしてください</div>
      <p>名前を入れると、イベントの出欠・曲えらび・日程・会計係・写真が使えるようになります。前にスレッド（お知らせ）で入れた名前でかまいません。</p>
      <label class="cl-field"><span>名前</span><input id="clRegName" maxlength="20" value="${esc(name)}" placeholder="例：石橋"></label>
      <label class="cl-field"><span>楽器（パート）</span><input id="clRegPart" maxlength="20" placeholder="例：トランペット"></label>
      <p class="cl-muted">べつの端末（タブレットなど）で登録ずみのときや、履歴を消して名前が消えたときは、前と同じ名前を入れるとつながります。読んだ印や設定も戻ります。</p>
      <button class="cl-btn y wide" data-act="register">登録する</button>
    </div>`;
  }

  // ---------- 投稿 ----------
  // コメントの書きかけは端末にとっておく（描き直しても、アプリを閉じても消えない）
  const DRAFT_KEY = 'club-comment-drafts';
  let drafts = {};
  try { drafts = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') || {}; } catch (e) { drafts = {}; }
  const saveDrafts = () => { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(drafts)); } catch (e) { /* いっぱいのときは、とっておかない */ } };
  const openComments = new Set(); // コメント欄を開いている投稿
  const growBox = (ta) => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`; };
  // まだ見ていないコメント（自分のは除く）。コメント欄を開くと「見た」になり、新しいものが少しのあいだ光る
  const SEEN_CM_KEY = 'club-seen-comments';
  let seenCm = {};
  try { seenCm = JSON.parse(localStorage.getItem(SEEN_CM_KEY) || '{}') || {}; } catch (e) { seenCm = {}; }
  const saveSeenCm = () => { try { localStorage.setItem(SEEN_CM_KEY, JSON.stringify(seenCm)); } catch (e) { /* 覚えられなくても、もう一度「新しい」と出るだけ */ } };
  // はじめての端末：2日より前のコメントは「見た」ことにする（いっぺんに全部が新しくならないように）
  if (!seenCm._since) { seenCm._since = Date.now() - 2 * 86400000; saveSeenCm(); }
  const glowCm = new Set(); // いま光らせているコメント
  const newPostComments = (p) => {
    const seenAt = Math.max(seenCm._since || 0, seenCm[p.id] || 0);
    return (p.comments || []).filter((c) => c.at > seenAt && c.by !== me());
  };
  function markPostSeen(p) {
    if (!p) return;
    const fresh = newPostComments(p);
    if (!fresh.length) return;
    seenCm[p.id] = Math.max(...p.comments.map((c) => c.at || 0));
    saveSeenCm();
    fresh.forEach((c) => {
      glowCm.add(c.id);
      document.querySelectorAll(`[data-cm="${CSS.escape(c.id)}"]`).forEach((el) => el.classList.add('cl-comment-new'));
    });
    setTimeout(() => fresh.forEach((c) => {
      glowCm.delete(c.id);
      document.querySelectorAll(`[data-cm="${CSS.escape(c.id)}"]`).forEach((el) => el.classList.remove('cl-comment-new'));
    }), 10000);
    updateCmBand();
  }
  // べつの端末・控えで見たぶんを合わせる（keep.js）。since は、登録し直して控えから戻すときだけ
  function mergeSeenPosts(map, since) {
    Object.keys(map).forEach((id) => { if (id !== '_since') seenCm[id] = Math.max(seenCm[id] || 0, map[id]); });
    if (since) seenCm._since = Math.min(seenCm._since || since, since);
    saveSeenCm();
    updateCmBand();
  }
  // ホームの上の帯：「💬 新しいコメントが N件」。押すと、その投稿へ
  function postsWithNewComments() {
    return Object.values(S().posts || {}).filter((p) => !p.archived && newPostComments(p).length)
      .sort((a, b) => Math.max(...newPostComments(b).map((c) => c.at)) - Math.max(...newPostComments(a).map((c) => c.at)));
  }
  function cmBand() {
    if (!data || !isMember()) return '';
    const posts = postsWithNewComments();
    if (!posts.length) return '';
    const all = posts.flatMap(newPostComments);
    const names = [...new Set(all.map((c) => nameOf(c.by)))];
    const who = names.slice(0, 3).join('さん・') + 'さん' + (names.length > 3 ? ' ほか' : '');
    return `<button class="cl-cm-band" data-act="new-comments"><span class="cl-cm-band-ic">💬</span><span class="cl-cm-band-tx"><b>新しいコメントが ${all.length}件</b><small>${esc(who)}から ・ 押すと、その投稿へ</small></span><span class="cl-go">›</span></button>`;
  }
  function updateCmBand() {
    const old = document.querySelector('#clubHome .cl-cm-band');
    const html = cmBand();
    if (old) { if (html) old.outerHTML = html; else old.remove(); }
  }
  document.addEventListener('input', (ev) => {
    const ta = ev.target;
    if (!ta.matches || !ta.matches('.cl-comment-in textarea')) return;
    const k = ta.closest('[data-post]').dataset.post;
    if (ta.value) drafts[k] = ta.value;
    else delete drafts[k];
    saveDrafts();
    growBox(ta);
  });

  function postCard(p) {
    const st = S();
    const ev = p.eventId ? st.events[p.eventId] : null;
    const mine = p.by === me() || isOwner();
    const liked = p.likes.includes(me());
    const photos = p.files.filter((f) => /^image\//.test(f.mime));
    const others = p.files.filter((f) => !/^image\//.test(f.mime));
    return `<div class="cl-card cl-post" data-post="${esc(p.id)}">
      <div class="cl-post-who">${avatar(p.by)}<b>${esc(nameOf(p.by))}</b><span class="cl-muted">${ev ? `<a data-go-event="${esc(ev.id)}">${esc(ev.title)}</a> ・ ` : ''}${fmtAgo(p.at)}</span>${mine ? `<button class="cl-x" data-act="post-del" aria-label="消す">…</button>` : ''}</div>
      ${photos.length ? `<div class="cl-photos n${Math.min(photos.length, 4)}">${photos.slice(0, 4).map((f, i) => `<button class="cl-photo" data-photo="${esc(f.id)}" data-post-photos="${esc(p.id)}" data-i="${i}"><img data-thumb="${esc(f.id)}" alt=""></button>`).join('')}${photos.length > 4 ? `<span class="cl-more">+${photos.length - 4}</span>` : ''}</div>` : ''}
      ${p.text ? `<div class="cl-post-tx">${linkify(p.text)}</div>` : ''}
      ${others.map((f) => `<button class="cl-file" data-file="${esc(f.id)}" data-name="${esc(f.name)}">📎 ${esc(f.name)}</button>`).join('')}
      <div class="cl-post-ft">
        <button class="cl-like${liked ? ' on' : ''}" data-act="like" ${isMember() ? '' : 'disabled'}>${liked ? '✓ 見たよ' : '見たよ'} <b>${p.likes.length || ''}</b></button>
        <button class="cl-cm" data-act="comments">💬 ${p.comments.length || ''}</button>
      </div>
      <div class="cl-comments"${openComments.has(p.id) || drafts[p.id] ? '' : ' hidden'}>
        ${p.comments.map((c) => `<div class="cl-comment${glowCm.has(c.id) ? ' cl-comment-new' : ''}" data-cm="${esc(c.id)}">${avatar(c.by, 22)}<b>${esc(nameOf(c.by))}</b> ${linkify(c.text)} <span class="cl-muted">${fmtAgo(c.at)}</span>${c.by === me() || isOwner() ? ` <button class="cl-link" data-act="comment-del" data-id="${esc(c.id)}">消す</button>` : ''}</div>`).join('')}
        ${isMember() ? `<div class="cl-comment-in"><textarea rows="1" maxlength="500" placeholder="コメントを書く">${esc(drafts[p.id] || '')}</textarea><button class="cl-btn t" data-act="comment">送る</button></div>` : ''}
      </div>
    </div>`;
  }

  // 写真の見本を、見えたときに読みこむ
  const thumbObserver = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      thumbObserver.unobserve(en.target);
      fillThumb(en.target);
    });
  }, { rootMargin: '300px' }) : null;
  function loadThumbs(root) {
    root.querySelectorAll('img[data-thumb]').forEach((img) => {
      if (img.src) return;
      if (thumbObserver) thumbObserver.observe(img);
      else fillThumb(img);
    });
  }
  async function fillThumb(img) {
    try {
      const b = await ClubAPI.file(img.dataset.thumb, true);
      img.src = URL.createObjectURL(b);
    } catch (e) {
      img.classList.add('broken');
    }
  }

  async function openFile(id, name) {
    toast('開いています…');
    try {
      const b = await ClubAPI.file(id, false);
      const url = URL.createObjectURL(b);
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      if (!/^(image|audio|video)\/|pdf/.test(b.type)) a.download = name || 'file';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast('ファイルを開けませんでした');
    }
  }

  function openPhotos(ids, index) {
    const layer = document.createElement('div');
    layer.className = 'cl-viewer';
    layer.innerHTML = `<button class="cl-viewer-x" aria-label="閉じる">×</button><div class="cl-viewer-strip">${ids.map((id) => `<div class="cl-viewer-pg"><img data-full="${esc(id)}" alt=""></div>`).join('')}</div>`;
    document.body.appendChild(layer);
    document.body.style.overflow = 'hidden';
    const strip = layer.querySelector('.cl-viewer-strip');
    requestAnimationFrame(() => { strip.scrollLeft = strip.clientWidth * index; });
    layer.querySelectorAll('img[data-full]').forEach(async (img) => {
      try {
        img.src = URL.createObjectURL(await ClubAPI.file(img.dataset.full, true));
        img.src = URL.createObjectURL(await ClubAPI.file(img.dataset.full, false));
      } catch (e) {}
    });
    layer.querySelector('.cl-viewer-x').addEventListener('click', () => {
      layer.remove();
      document.body.style.overflow = '';
    });
  }

  // 写真は長い辺 2000px の JPEG に小さくしてから送る
  async function shrinkPhoto(file) {
    if (!/^image\/(jpeg|png|webp|heic|heif)/.test(file.type) || (file.size < 900000 && file.type === 'image/jpeg')) return file;
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale);
      c.height = Math.round(bmp.height * scale);
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
      return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch (e) {
      return file;
    }
  }

  function composePost(eventId) {
    if (!isMember()) return toast(ERRORS.member);
    const evs = upcoming().concat(pastEvents().slice(0, 6));
    const files = [];
    const sh = sheet('投稿する', `
      <textarea id="clPostText" maxlength="2000" rows="4" placeholder="ひとこと（なくてもOK）"></textarea>
      <div class="cl-pick-photos" id="clPostPrev"></div>
      <label class="cl-btn o"><input type="file" id="clPostFiles" accept="image/*,audio/*,video/*,application/pdf" multiple hidden>📷 写真・ファイルを選ぶ</label>
      <label class="cl-field"><span>どのイベントの投稿？</span><select id="clPostEvent"><option value="">（イベントなし ＝ ホームだけ）</option>${evs.map((e) => `<option value="${esc(e.id)}"${e.id === eventId ? ' selected' : ''}>${esc(e.title)}</option>`).join('')}</select></label>
      <p class="cl-muted">イベントを選ぶと、そのイベントのアルバムにも入ります。</p>
      <button class="cl-btn y wide" id="clPostSend">投稿する</button>`);
    const input = sh.querySelector('#clPostFiles');
    input.addEventListener('change', () => {
      [...input.files].slice(0, 10 - files.length).forEach((f) => files.push(f));
      sh.querySelector('#clPostPrev').innerHTML = files.map((f) => /^image\//.test(f.type) ? `<img src="${URL.createObjectURL(f)}" alt="">` : `<span>📎 ${esc(f.name)}</span>`).join('');
      input.value = '';
    });
    sh.querySelector('#clPostSend').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const text = sh.querySelector('#clPostText').value;
      if (!text.trim() && !files.length) return toast(ERRORS.empty);
      btn.disabled = true;
      try {
        const sent = [];
        for (let i = 0; i < files.length; i++) {
          btn.textContent = `送っています… ${i + 1}/${files.length}`;
          const f = await shrinkPhoto(files[i]);
          if (f.size > 30 * 1024 * 1024) { toast(`${f.name} は大きすぎます（30MBまで）`); continue; }
          const r = await ClubAPI.upload(f, f.name);
          if (r && r.ok) sent.push(r.file);
        }
        btn.textContent = '投稿しています…';
        const r = await act({ type: 'post-create', text, files: sent, eventId: sh.querySelector('#clPostEvent').value }, '投稿しました');
        if (r) closeSheet();
      } catch (err) {
        toast('送れませんでした');
      }
      btn.disabled = false;
      btn.textContent = '投稿する';
    });
  }

  // ---------- 下から出てくる入力の画面 ----------
  function sheet(title, body) {
    closeSheet();
    const wrap = document.createElement('div');
    wrap.className = 'cl-sheet-wrap';
    wrap.id = 'clSheet';
    wrap.innerHTML = `<div class="cl-sheet" role="dialog" aria-label="${esc(title)}"><div class="cl-sheet-hd"><b>${esc(title)}</b><button class="cl-x" data-close aria-label="閉じる">×</button></div><div class="cl-sheet-bd">${body}</div></div>`;
    document.body.appendChild(wrap);
    document.body.style.overflow = 'hidden';
    // 何か書いたあとは、まわりの暗いところを押しても閉じない（書いたものが消えないように。× で閉じる）
    wrap.addEventListener('input', () => { wrap._dirty = true; });
    wrap.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]') || (e.target === wrap && !wrap._dirty)) closeSheet();
    });
    return wrap.querySelector('.cl-sheet-bd');
  }
  let needsRender = false;
  function closeSheet() {
    const w = $('clSheet');
    if (w) w.remove();
    if (needsRender) {
      needsRender = false;
      render();
    }
    if (!document.querySelector('.cl-viewer')) document.body.style.overflow = '';
    if (window.clubUploading && window.clubUploading()) upProgress();
  }
  function confirmSheet(text, yesLabel, onYes) {
    const sh = sheet('確認', `<p>${esc(text)}</p><div class="cl-row"><button class="cl-btn o" data-close>やめる</button><button class="cl-btn r" id="clYes">${esc(yesLabel)}</button></div>`);
    sh.querySelector('#clYes').addEventListener('click', () => { closeSheet(); onYes(); });
  }

  // ---------- イベントの一覧 ----------
  function renderEvents() {
    const root = $('clubEvents');
    const list = eventsTab === 'next' ? upcoming() : pastEvents();
    let html = ClubAPI.mock ? '<div class="cl-mock">お試しモード</div>' : '';
    html += `<div class="cl-ev-top">
      <div class="cl-seg"><button class="${eventsTab === 'next' ? 'on' : ''}" data-act="tab-next">これから</button><button class="${eventsTab === 'past' ? 'on' : ''}" data-act="tab-past">これまで</button></div>
      <button class="cl-btn o" data-act="songs">♫ 曲目リスト</button>
    </div>`;
    if (eventsTab === 'next' && isMember()) html += `<button class="cl-btn y wide cl-new" data-act="event-new">＋ イベントを作る</button>`;
    if (!list.length) html += `<div class="cl-card cl-muted cl-center">${eventsTab === 'next' ? 'これからのイベントはまだありません' : 'まだありません'}</div>`;
    html += `<div class="cl-ev-list">${list.map(eventTicket).join('')}</div>`;
    if (eventsTab === 'past') html += '<p class="cl-muted cl-center">ロゴを5回たたくと開く「残響のページ」にも、同じ思い出が並びます。</p>';
    root.innerHTML = html;
  }

  // ---------- この場所の原点（2026-12-18 石橋 尚。ホームのいちばん下から開く。文はこのまま変えない） ----------
  function gentenRipple() { return '<svg class="cl-genten-ic" viewBox="0 0 40 40" fill="none" stroke="#3E86B0" aria-hidden="true"><circle cx="20" cy="20" r="3" fill="#3E86B0" stroke="none"/><circle cx="20" cy="20" r="9" stroke-width="1.4" opacity=".7"/><circle cx="20" cy="20" r="15" stroke-width="1.1" opacity=".4"/></svg>'; }
  function renderGenten() {
    $('clubEvents').innerHTML = `<div class="cl-genten">
      <button class="cl-back" data-act="back-past">‹ もどる</button>
      <svg class="cl-genten-big" viewBox="0 0 64 64" fill="none" stroke="#3E86B0" aria-hidden="true"><circle cx="32" cy="32" r="4" fill="#1450B4" stroke="none"/><circle cx="32" cy="32" r="13" stroke-width="1.6" opacity=".75"/><circle cx="32" cy="32" r="22" stroke-width="1.3" opacity=".45"/><circle cx="32" cy="32" r="30" stroke-width="1" opacity=".22"/></svg>
      <h2 class="cl-genten-title">この場所の原点</h2>
      <div class="cl-genten-rule"></div>
      <div class="cl-genten-text">
        <p>始まりは、私の「みんなと音楽がしたい！」というシンプルな気持ちでした。<br>そこに響きを返してくれる仲間がいて、今こうして残響という場所があります。</p>
        <p>集まってくれること。音を出せること。<br>そのひとつひとつが、みんなの時間と優しさで成り立っていることを、これからも忘れずにいたいと思います。</p>
        <p>いつも本当にありがとう。<br>さあ、次も楽しく、いい音を一緒に作っていきましょう！</p>
        <p>みんなで笑おう！</p>
      </div>
      <div class="cl-genten-sign"><div class="d">2026年12月18日</div><div class="n">石橋 尚</div></div>
    </div>`;
  }

  function eventTicket(e) {
    const d = daysUntil(e.date);
    const past = ClubCore.isPast(e, now());
    const yes = Object.values(e.attend).filter((v) => v === 'yes').length;
    const decided = e.program.length + (e.programText || []).length;
    const photos = Object.values(S().posts).filter((p) => p.eventId === e.id).length;
    return `<button class="cl-ticket${past ? ' past' : ''}" data-go-event="${esc(e.id)}">
      <span class="cl-ticket-main">
        <span class="cl-en">${e.kind === 'concert' ? 'CONCERT ・ 本番' : 'EVENT'}</span>
        <span class="cl-ticket-title">${esc(e.title)}</span>
        <span class="cl-ticket-sub">${esc(fmtDate(e.date))}${e.place ? '　' + esc(e.place) : ''}</span>
        <span class="cl-ticket-sub">${past ? `曲 ${decided}曲${photos ? ' ・ 投稿 ' + photos : ''}${e.videos.length ? ' ・ 動画 ' + e.videos.length : ''}` : `出る ${yes}人 ・ 決まった曲 ${decided}曲`}</span>
      </span>
      <span class="cl-ticket-stub">${past ? '<span>思い出</span><b>♪</b>' : d != null && d >= 0 ? `<span>あと</span><b>${d}</b><span>日</span>` : '<span>日にち</span><b>？</b>'}</span>
    </button>`;
  }

  // ---------- イベント ----------
  function renderEvent(e) {
    const root = $('clubEvents');
    const past = ClubCore.isPast(e, now());
    const d = daysUntil(e.date);
    const canManage = isOwner() || e.by === me();
    let html = ClubAPI.mock ? '<div class="cl-mock">お試しモード</div>' : '';
    html += `<button class="cl-back" data-act="back">‹ イベントの一覧</button>`;
    html += `<div class="cl-ticket big${past ? ' past' : ''}">
      <span class="cl-ticket-main">
        <span class="cl-en">${e.kind === 'concert' ? 'CONCERT ・ 本番' : 'EVENT'}</span>
        <span class="cl-ticket-title">${esc(e.title)}</span>
        <span class="cl-ticket-sub">${esc(fmtDate(e.date, true))}${e.time ? '　' + esc(e.time) : ''}${e.place ? '　' + esc(e.place) : ''}</span>
        ${e.by ? `<span class="cl-ticket-sub">作った人：${esc(nameOf(e.by))}</span>` : ''}
        ${canManage ? `<span class="cl-ticket-edit" data-act="event-edit">編集</span>` : ''}
      </span>
      <span class="cl-ticket-stub">${past ? '<span>思い出</span><b>♪</b>' : d != null && d >= 0 ? `<span>あと</span><b>${d}</b><span>日</span>` : '<span>日にち</span><b>？</b>'}</span>
    </div>`;
    if (e.note) html += `<div class="cl-card cl-note-card">${linkify(e.note)}</div>`;

    // いちばん上：時期によって入れかわる
    html += phaseCard(e, past);

    const sections = past
      ? [['album', 'アルバム'], ['program', '曲目・譜割'], ['money', '会計係'], ['attend', '出た人']]
      : [['attend', '出欠'], ...(e.candsClosed ? [] : [['cands', '曲えらび']]), ['polls', '日程'], ['program', '曲目・譜割'], ['money', '会計係'], ['album', 'アルバム']];
    if ((e.notices || []).length) sections.splice(past ? 1 : 0, 0, ['notices', 'スレッド']);
    html += `<nav class="cl-subtabs">${sections.map(([k, l]) => `<a data-jump="${k}">${l}</a>`).join('')}</nav>`;
    html += '<div class="cl-ev-grid">';
    sections.forEach(([k]) => {
      if (k === 'attend') html += attendSection(e, past);
      if (k === 'cands') html += candsSection(e);
      if (k === 'polls') html += pollsSection(e);
      if (k === 'program') html += programSection(e, past);
      if (k === 'money') html += moneySection(e, past);
      if (k === 'album') html += albumSection(e, past);
      if (k === 'notices') html += noticesSection(e);
    });
    html += '</div>';
    root.innerHTML = html;
    loadThumbs(root);
    if (route.at) {
      const el = root.querySelector(`[data-sec="${route.at}"]`);
      route.at = null;
      if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    }
  }

  function phaseCard(e, past) {
    if (past) return '';
    const m = me();
    const t = today();
    if (isMember() && !e.attend[m]) {
      return `<div class="cl-phase y" data-sec="attend-top"><div class="cl-phase-k">申し込み</div><div class="cl-phase-t">このイベントに出ますか？</div>
        ${e.deadline ? `<div class="cl-muted">しめきり ${esc(fmtDate(e.deadline))}</div>` : ''}
        <div class="cl-row"><button class="cl-btn t" data-act="attend" data-v="yes">出る</button><button class="cl-btn o" data-act="attend" data-v="maybe">まだわからない</button><button class="cl-btn o" data-act="attend" data-v="no">出ない</button></div></div>`;
    }
    if (e.date === t) {
      return `<div class="cl-phase r"><div class="cl-phase-k">今日は本番</div><div class="cl-phase-t">${e.gather ? `集合 ${esc(e.gather)}` : esc(e.time || '')}${e.place ? '　' + esc(e.place) : ''}</div>
        ${e.program.length ? `<ol class="cl-prog-mini">${e.program.map((p) => `<li>${esc((songOf(p.songId) || {}).title || '')}</li>`).join('')}</ol>` : ''}
        <div class="cl-muted">がんばりましょう！終わったら写真をどうぞ</div><button class="cl-btn y" data-act="post-new">📷 投稿する</button></div>`;
    }
    const next = e.sched.filter((s) => s.date >= t).sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''))[0];
    if (next && (!/^\d{4}-\d{2}-\d{2}$/.test(e.date) || next.date <= e.date || next.kind === 'party')) {
      const unpaid = e.money.filter((x) => x.shares && m in x.shares && !x.paid[m] && x.payer !== m);
      return `<div class="cl-phase ${next.kind === 'party' ? 'r' : 't'}"><div class="cl-phase-k">次の${KIND[next.kind] || '予定'}</div>
        <div class="cl-phase-t">${esc(fmtDate(next.date))}${next.time ? '　' + esc(next.time) + (next.end ? '〜' + esc(next.end) : '') : ''}</div>
        <div>${esc(next.place || '場所は調整中')}${next.note && next.note !== next.place ? ' ・ ' + esc(next.note) : ''}</div>
        ${next.kind === 'practice' && e.program.length ? `<div class="cl-muted">曲目：${e.program.map((p) => esc((songOf(p.songId) || {}).title || '')).join('、')}</div>` : ''}
        ${unpaid.length ? `<div class="cl-muted">会計係：あなたは まだ ${unpaid.length}件</div>` : ''}</div>`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(e.date)) {
      return `<div class="cl-phase r"><div class="cl-phase-k">次は本番</div><div class="cl-phase-t">${esc(fmtDate(e.date))}${e.gather ? `　集合 ${esc(e.gather)}` : ''}</div><div>${esc(e.place || '')}</div></div>`;
    }
    return '';
  }

  function sec(key, title, body, extra) {
    return `<section class="cl-sec" data-sec="${key}"><h2 class="cl-h">${title}${extra || ''}</h2>${body}</section>`;
  }

  // このイベントの札が付いたお知らせ（一覧は notice.js がこの端末にとっておいたもの）
  function noticesSection(e) {
    let list = [];
    try {
      list = (JSON.parse(localStorage.getItem('practice-app-notice-list') || 'null') || {}).items || [];
    } catch (err) {}
    const mine = list.filter((n) => e.notices.includes(n.id)).sort((a, b) => b.at - a.at);
    const body = mine.length
      ? mine.map((n) => `<button class="cl-card cl-notice" data-act="open-notice" data-id="${esc(n.id)}"><span class="cl-muted">${esc(n.name || 'タカシ')} ・ ${fmtAgo(n.at)}</span><b>${esc(n.title || (n.body || '').slice(0, 40))}</b>${n.title && n.body ? `<span class="cl-notice-body">${esc(n.body.slice(0, 90))}${n.body.length > 90 ? '…' : ''}</span>` : ''}</button>`).join('')
      : '<div class="cl-card cl-muted">スレッドを開くと、ここに出ます</div>';
    return sec('notices', 'スレッド', body);
  }

  // 出欠
  function attendSection(e, past) {
    const members = Object.values(S().members);
    const groups = { yes: [], maybe: [], no: [], none: [] };
    members.forEach((m) => groups[e.attend[m.id] || 'none'].push(m));
    const chip = (m) => `<span class="cl-chip${m.id === me() ? ' me' : ''}">${avatar(m.id, 20)}${esc(m.name)}${m.part ? `<small>${esc(PartOrder.label(m.part))}</small>` : ''}</span>`;
    let body = `<div class="cl-card">`;
    if (past) {
      const names = groups.yes.map(chip).join('') || (e.program.some((p) => Object.keys(p.parts).length) ? [...new Set(e.program.flatMap((p) => Object.keys(p.parts)))].map((k) => `<span class="cl-chip">${avatar(k, 20)}${esc(nameOf(k))}</span>`).join('') : '<span class="cl-muted">記録なし</span>');
      return sec('attend', '出た人', `${body}<div class="cl-chips">${names}</div></div>`);
    }
    body += `<div class="cl-att-row"><b class="k-yes">出る ${groups.yes.length}</b><div class="cl-chips">${groups.yes.map(chip).join('') || '<span class="cl-muted">まだいません</span>'}</div></div>`;
    if (groups.maybe.length) body += `<div class="cl-att-row"><b class="k-maybe">まだわからない ${groups.maybe.length}</b><div class="cl-chips">${groups.maybe.map(chip).join('')}</div></div>`;
    if (groups.no.length) body += `<div class="cl-att-row"><b class="k-no">出ない ${groups.no.length}</b><div class="cl-chips">${groups.no.map(chip).join('')}</div></div>`;
    if (groups.none.length) body += `<div class="cl-att-row"><b class="cl-muted">まだ答えていない ${groups.none.length}</b><div class="cl-chips">${groups.none.map(chip).join('')}</div></div>`;
    if (isMember()) {
      const v = e.attend[me()] || '';
      body += `<div class="cl-row cl-att-mine"><span class="cl-muted">あなた：</span>${[['yes', '出る'], ['maybe', 'まだわからない'], ['no', '出ない']].map(([k, l]) => `<button class="cl-pill${v === k ? ' on' : ''}" data-act="attend" data-v="${k}">${l}</button>`).join('')}</div>`;
    }
    body += '</div>';
    return sec('attend', '出欠', body);
  }

  // 曲えらび
  function candsSection(e) {
    const cands = e.cands.slice().sort((a, b) => (b.decided - a.decided) || (b.votes.length - a.votes.length) || a.at - b.at);
    const open = cands.filter((c) => !c.decided);
    let body = '<div class="cl-card">';
    body += '<div class="cl-muted cl-lead">👍 は何曲に付けてもOK。票は目安で、最後はタカシが「決定」を押します。</div>';
    if (!cands.length) body += '<div class="cl-muted cl-center">まだ曲は出ていません。曲目リストから選ぶか、新しく書いて出してください。</div>';
    cands.forEach((c) => {
      const s = songOf(c.songId);
      if (!s) return;
      const a = arrOf(s, c.arr);
      const mine = c.votes.includes(me());
      body += `<div class="cl-song" data-cand="${esc(c.id)}">
        <button class="cl-song-nm" data-song="${esc(s.id)}">${esc(s.title)}${c.decided ? '<span class="cl-decided">決定</span>' : ''}
          <small>${esc([a && a.name, a && a.dur, a && a.score ? '楽譜あり' : '楽譜 まだ'].filter(Boolean).join(' ・ '))}${c.by ? ` ・ 出した人：${esc(nameOf(c.by))}` : ''}</small>
          ${c.note ? `<small>${esc(c.note)}</small>` : ''}</button>
        <button class="cl-vote${mine ? ' on' : ''}" data-act="vote" ${isMember() ? '' : 'disabled'} title="${esc(c.votes.map(nameOf).join('、'))}">👍 ${c.votes.length}</button>
        <button class="cl-x" data-act="cand-menu" aria-label="ほかの操作">…</button>
      </div>`;
    });
    if (open.length >= 2 && open[0].votes.length === open[1].votes.length && open[0].votes.length > 0) {
      const tie = open.filter((c) => c.votes.length === open[0].votes.length).map((c) => (songOf(c.songId) || {}).title).filter(Boolean);
      body += `<div class="cl-note">${esc(tie.join('、'))} が <b>同じ ${open[0].votes.length}票</b>。曲の雰囲気を見て、タカシが「決定」します。</div>`;
    }
    if (isMember()) body += `<div class="cl-row"><button class="cl-btn y" data-act="cand-add">＋ 曲を出す</button></div>`;
    // 曲が決まったら、曲えらびをしまえる（あとで「曲目・譜割」の下から、もう一度ひらける）
    if (isMember() && cands.some((c) => c.decided)) body += `<div class="cl-cands-close"><button class="cl-btn o" data-act="cands-close">✓ 曲えらびを終える</button><span class="cl-muted">本決まりになったら押してください。画面から「曲えらび」がなくなります（あとでもどせます）</span></div>`;
    body += '</div>';
    return sec('cands', '曲えらび', body);
  }

  // 日程（調整さん式）と予定
  // 「終わった日程調整」を開いたままにする（60秒ごとの描き直しで閉じないように）
  let pollsDoneOpen = false;
  document.addEventListener('toggle', (ev) => { if (ev.target.classList && ev.target.classList.contains('cl-polls-done')) pollsDoneOpen = ev.target.open; }, true);
  function pollsSection(e) {
    const members = Object.values(S().members);
    let body = '';
    // 決まった日程調整はたたむ（決まった日は下の「予定」に入っている）
    const card = (p) => {
      let body = '';
      const counts = p.dates.map((_, i) => {
        let o = 0, s = 0, x = 0;
        Object.values(p.answers).forEach((a) => { if (a[i] === 'o') o++; else if (a[i] === 's') s++; else if (a[i] === 'x') x++; });
        return { o, s, x, score: o * 2 + s };
      });
      const best = Math.max(0, ...counts.map((c) => c.score));
      const mine = p.answers[me()] || {};
      const answered = members.filter((m) => p.answers[m.id]);
      const notYet = members.filter((m) => !p.answers[m.id] && e.attend[m.id] !== 'no');
      body += `<div class="cl-card cl-poll${p.decided ? ' done' : ''}" data-poll="${esc(p.id)}">
        <div class="cl-poll-hd"><b>${esc(p.title)}</b><span class="cl-kind k-${p.kind}">${KIND[p.kind]}</span>${p.deadline && !p.decided ? `<span class="cl-muted">しめきり ${esc(fmtDate(p.deadline))}</span>` : ''}<button class="cl-x" data-act="poll-menu" aria-label="ほかの操作">…</button></div>
        ${p.place ? `<div class="cl-muted">場所：${esc(p.place)}</div>` : ''}
        ${p.decided ? `<div class="cl-decided-line">決まりました：<b>${esc(p.dates[p.decided.index])}</b>${holTag(p.dates[p.decided.index])}</div>` : ''}
        <table class="cl-mx"><thead><tr><th>候補</th><th>○</th><th>△</th><th>×</th>${!p.decided && isMember() ? '<th>あなた</th>' : ''}</tr></thead><tbody>
        ${p.dates.map((d, i) => `<tr class="${counts[i].score === best && best > 0 ? 'best' : ''}${p.decided && p.decided.index === i ? ' chosen' : ''}">
          <td>${esc(d)}${holTag(d)}</td><td class="o">${counts[i].o}</td><td class="s">${counts[i].s}</td><td class="x">${counts[i].x}</td>
          ${!p.decided && isMember() ? `<td class="cl-osx">${['o', 's', 'x'].map((k) => `<button class="${mine[i] === k ? 'on ' + k : ''}" data-act="poll-ans" data-i="${i}" data-v="${k}">${{ o: '○', s: '△', x: '×' }[k]}</button>`).join('')}</td>` : ''}
        </tr>`).join('')}
        </tbody></table>
        ${answered.length ? `<details class="cl-who"><summary>みんなの答え（${answered.length}人）</summary><div class="cl-mx-wrap"><table class="cl-mx small"><thead><tr><th></th>${p.dates.map((d) => `<th>${esc(d.replace(/^\d{4}-/, '').replace('-', '/'))}</th>`).join('')}</tr></thead><tbody>${answered.map((m) => `<tr${m.id === me() ? ' class="me"' : ''}><td>${esc(m.name)}</td>${p.dates.map((_, i) => { const a = p.answers[m.id][i]; return `<td class="${a || ''}">${{ o: '○', s: '△', x: '×' }[a] || '-'}</td>`; }).join('')}</tr>${p.notes[m.id] ? `<tr class="note"><td colspan="${p.dates.length + 1}">${esc(m.name)}：${esc(p.notes[m.id])}</td></tr>` : ''}`).join('')}</tbody></table></div></details>` : ''}
        ${!p.decided && notYet.length ? `<div class="cl-muted">まだ答えていない人：${esc(notYet.map((m) => m.name).join('・'))}</div>` : ''}
        ${!p.decided && isMember() ? `<div class="cl-row"><input class="cl-poll-note" maxlength="200" placeholder="ひとこと（例：午後からなら行けます）" value="${esc(p.notes[me()] || '')}"><button class="cl-btn o" data-act="poll-note">送る</button></div>
          <div class="cl-row"><button class="cl-btn y" data-act="poll-decide">日にちを決める</button><span class="cl-muted">→ 予定に入って、みんなに知らせが届きます</span></div>` : ''}
      </div>`;
      return body;
    };
    const openPolls = e.polls.filter((p) => !p.decided).sort((a, b) => b.at - a.at);
    const donePolls = e.polls.filter((p) => p.decided).sort((a, b) => (b.decided.at || b.at) - (a.decided.at || a.at));
    body += openPolls.map(card).join('');
    if (isMember()) body += `<div class="cl-row"><button class="cl-btn y" data-act="poll-new">＋ 日程調整をはじめる</button></div>`;
    if (donePolls.length) body += `<details class="cl-who cl-polls-done"${pollsDoneOpen ? ' open' : ''}><summary>終わった日程調整を見る（${donePolls.length}）</summary><div class="cl-muted">決まった日は、下の「予定」に入っています。</div>${donePolls.map(card).join('')}</details>`;

    // 予定
    const t = today();
    const list = e.sched.slice().sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
    let sb = list.map((s) => `<div class="cl-card cl-sched${s.date < t ? ' done' : ''}" data-sched="${esc(s.id)}">
      <div class="cl-date k-${s.kind}">${(() => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.date); const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])); return `<span>${Number(m[2])}月</span><b>${Number(m[3])}</b><span>${WEEK[dt.getDay()]}</span>`; })()}</div>
      <div class="cl-sched-body"><div class="cl-kind k-${s.kind}">${KIND[s.kind]}</div>${holTag(s.date)}<div class="cl-sched-main">${esc([s.time && (s.time + (s.end ? '〜' + s.end : '')), s.place].filter(Boolean).join('　') || '時間・場所は未定')}</div>${s.note && s.note !== s.place ? `<div class="cl-muted">${esc(s.note)}</div>` : ''}</div>
      ${isMember() ? '<button class="cl-x" data-act="sched-menu" aria-label="ほかの操作">…</button>' : ''}</div>`).join('');
    if (/^\d{4}-\d{2}-\d{2}$/.test(e.date)) sb += schedCard({ e, kind: 'concert', date: e.date, time: e.gather ? `集合 ${e.gather}` : e.time, place: e.place, note: '' }, false);
    if (!sb) sb = '<div class="cl-card cl-muted cl-center">まだ予定はありません</div>';
    body += `<h3 class="cl-h3">予定</h3>${sb}`;
    if (isMember()) body += `<div class="cl-row"><button class="cl-btn o" data-act="sched-new">＋ 予定を書く（練習・打ち上げなど）</button></div>`;
    return sec('polls', '日程', body);
  }

  // 曲目・譜割・楽譜
  function programSection(e, past) {
    let body = '<div class="cl-card">';
    if (!e.program.length && !(e.programText || []).length) body += `<div class="cl-muted cl-center">${past ? '記録がありません' : 'まだ曲は決まっていません。曲えらびで「決定」すると、ここに並びます。'}</div>`;
    let total = 0;
    body += '<ol class="cl-prog">';
    e.program.forEach((p, i) => {
      const s = songOf(p.songId);
      if (!s) return;
      const a = arrOf(s, p.arr);
      total += durSec(a && a.dur);
      const scores = s.files.filter((f) => !f.arr || !a || f.arr === a.id);
      body += `<li data-prog="${esc(s.id)}"><button class="cl-prog-nm" data-song="${esc(s.id)}">${esc(s.title)}${a && a.name && s.arrs.length > 1 ? `<small>${esc(a.name)}</small>` : ''}</button>
        ${scores.length ? `<span class="cl-tag">楽譜 ${scores.length}</span>` : ''}<em>${esc((a && a.dur) || '')}</em>
        ${!past && isMember() ? `<span class="cl-ord"><button data-act="prog-up" ${i === 0 ? 'disabled' : ''} aria-label="上へ">▲</button><button data-act="prog-down" ${i === e.program.length - 1 ? 'disabled' : ''} aria-label="下へ">▼</button></span>` : ''}</li>`;
    });
    (e.programText || []).forEach((t) => { body += `<li><span class="cl-prog-nm">${esc(t)}</span></li>`; });
    body += '</ol>';
    if (total) body += `<div class="cl-total"><span>ぜんぶで</span><span class="cl-en">${fmtDur(total)}</span></div>`;
    if (!past && isMember()) body += `<div class="cl-row"><button class="cl-btn o" data-act="prog-add">＋ 曲目に足す</button></div>`;
    body += '</div>';

    // 譜割：行＝人、列＝曲
    if (e.program.length) {
      const keys = [];
      const add = (k) => { if (!keys.includes(k)) keys.push(k); };
      Object.keys(e.attend).filter((k) => e.attend[k] === 'yes').forEach(add);
      e.program.forEach((p) => Object.keys(p.parts).forEach(add));
      if (keys.length) {
        const myName = isMember() ? S().members[me()].name : '';
        body += `<h3 class="cl-h3">譜割</h3><div class="cl-card cl-part-card"><div class="cl-mx-wrap"><table class="cl-part"><thead><tr><th></th>${e.program.map((p) => `<th>${esc(((songOf(p.songId) || {}).title || '').slice(0, 8))}</th>`).join('')}</tr></thead><tbody>
          ${keys.map((k) => `<tr class="${k === me() || nameOf(k) === myName ? 'me' : ''}"><th><span>${esc(nameOf(k))}</span></th>${e.program.map((p) => `<td><button data-act="part" data-song="${esc(p.songId)}" data-member="${esc(k)}" ${!past && isMember() ? '' : 'disabled'}>${esc(p.parts[k] || '')}</button></td>`).join('')}</tr>`).join('')}
        </tbody></table></div><div class="cl-muted">黄色の行が自分のパート。${!past && isMember() ? 'ます目をたたくと書きかえられます。' : ''}</div></div>`;
      }
    }
    if (!past && e.candsClosed && isMember()) body += `<div class="cl-cands-reopen"><span class="cl-muted">曲えらびは終わりました（${esc(fmtDate(ClubCore.today(e.candsClosed)))}）</span><button class="cl-link" data-act="cands-reopen">曲えらびをもう一度ひらく</button></div>`;
    return sec('program', '曲目・譜割', body);
  }

  // 会計係
  function moneySection(e, past) {
    const m = me();
    let body = '';
    if (!isMember() && !isOwner()) return sec('money', '会計係', '<div class="cl-card cl-muted">メンバー登録すると見られます</div>');
    e.money.forEach((x) => {
      const ids = Object.keys(x.shares || {});
      const amPayer = x.payer === m || isOwner();
      const count = x.count || ids.length;
      const paidCount = x.paidCount != null ? x.paidCount : ids.filter((k) => x.paid[k]).length;
      const mineShare = x.shares && m in x.shares ? x.shares[m] : null;
      body += `<div class="cl-card cl-money" data-money="${esc(x.id)}">
        <div class="cl-money-item"><span>${esc(x.title)}</span><b>${yen(x.total)}</b>${amPayer || x.by === m ? '<button class="cl-x" data-act="money-menu" aria-label="ほかの操作">…</button>' : ''}</div>
        <div class="cl-muted">${x.date ? esc(fmtDate(x.date)) + ' ・ ' : ''}立て替え：${esc(nameOf(x.payer))} ・ 割る人：${count}人</div>
        <div class="cl-bar"><i style="width:${count ? Math.round((paidCount / count) * 100) : 0}%"></i></div>
        <div class="cl-muted">受け取りました ${paidCount}人 ／ ${count}人${paidCount < count ? `（あと ${count - paidCount}人）` : ' ・ ぜんぶそろいました'}</div>`;
      if (amPayer) {
        body += `<div class="cl-people">${ids.map((k) => `<button class="cl-person${x.paid[k] ? ' ok' : ''}" data-act="paid" data-member="${esc(k)}" ${k === x.payer ? 'disabled' : ''}>${esc(nameOf(k))} ${yen(x.shares[k])}${x.paid[k] ? ' ✓' : ''}</button>`).join('')}</div>
          <div class="cl-note">お金を受け取ったら、その人をたたいて ✓ を付けてください。だれが「まだ」かは、あなた（受け取る人）と本人にしか見えません。</div>`;
      } else if (mineShare != null) {
        body += `<div class="cl-mine-share ${x.paid[m] ? 'ok' : ''}">あなたは ${x.paid[m] ? '受け取りました ✓' : 'まだ'} ／ ${yen(mineShare)}${x.paid[m] ? '' : `（${esc(nameOf(x.payer))} さんへ）`}</div>`;
      }
      body += '</div>';
    });
    if (!e.money.length) body += `<div class="cl-card cl-muted cl-center">まだ記録はありません。場所代・楽譜代・打ち上げ代などを書いておくと、会計係が割り算と記録をしてくれます。</div>`;
    if (isMember()) body += `<div class="cl-row"><button class="cl-btn y" data-act="money-new">＋ 費用を書く</button></div>`;
    return sec('money', '会計係', body);
  }

  // アルバム（写真・録音・動画・昔のアルバム）
  function albumSection(e, past) {
    const posts = Object.values(S().posts).filter((p) => p.eventId === e.id).sort((a, b) => b.at - a.at);
    const photos = [];
    posts.forEach((p) => p.files.forEach((f) => { if (/^image\//.test(f.mime)) photos.push(f.id); }));
    let body = '<div class="cl-card">';
    if (photos.length) body += `<div class="cl-grid3">${photos.slice(0, 12).map((id, i) => `<button class="cl-photo" data-photo="${esc(id)}" data-album-photos="${esc(e.id)}" data-i="${i}"><img data-thumb="${esc(id)}" alt=""></button>`).join('')}</div>`;
    body += `<div class="cl-muted">写真 ${photos.length} ・ 録音 ${e.recs.length} ・ 投稿 ${posts.length}${e.videos.length ? ' ・ 動画 ' + e.videos.length : ''} — みんなで足せます</div>`;
    if (isMember()) body += `<button class="cl-btn y wide" data-act="post-new">📷 写真・ひとことを投稿</button>`;
    body += '</div>';
    if (e.videos.length) {
      body += `<h3 class="cl-h3">動画</h3><div class="cl-videos">${e.videos.map((v) => `<a class="cl-video" href="https://www.youtube.com/watch?v=${esc(v.id)}" target="_blank" rel="noopener"><img src="https://i.ytimg.com/vi/${esc(v.id)}/hqdefault.jpg" alt="" loading="lazy"><span>▶ ${esc(v.title)}</span></a>`).join('')}</div>`;
    }
    if (e.albumTitle || e.albumId) body += `<button class="cl-btn o wide" data-act="old-album">昔のアルバム（写真・音源）を開く</button>`;
    if (e.recs.length) {
      body += `<h3 class="cl-h3">練習の録音</h3>${e.recs.slice().sort((a, b) => b.at - a.at).map((r) => `<div class="cl-card cl-rec" data-rec="${esc(r.id)}"><button class="cl-rec-pl" data-act="rec-play" aria-label="再生">▶</button><div class="cl-rec-tx">${esc(r.title)}<div class="cl-muted">${r.dur ? fmtDur(Math.round(r.dur)) + ' ・ ' : ''}${esc(nameOf(r.by))} ・ ${fmtAgo(r.at)}</div><audio controls hidden></audio></div>${r.by === me() || isOwner() ? '<button class="cl-x" data-act="rec-del" aria-label="消す">…</button>' : ''}</div>`).join('')}`;
    }
    if (posts.length) body += `<h3 class="cl-h3">みんなの投稿</h3>${posts.map(postCard).join('')}`;
    if (!past) body = `<div class="cl-muted cl-lead">練習や打ち上げの写真をどうぞ。本番が終わると、このイベントがそのまま思い出のアルバムになります。</div>` + body;
    return sec('album', 'アルバム', body);
  }

  // ---------- 曲目リスト ----------
  function playedMap() {
    const map = {};
    Object.values(S().events).forEach((e) => {
      if (!ClubCore.isPast(e, now())) return;
      e.program.forEach((p) => { (map[p.songId] = map[p.songId] || []).push(e); });
    });
    return map;
  }
  // 検索用にそろえる：全角／半角、カタカナ／ひらがな、大文字／小文字、空白や「・」のちがいを気にしない
  function searchKey(t) {
    let s = String(t || '');
    try { s = s.normalize('NFKC'); } catch (e) { /* 古い端末はそのまま */ }
    return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
      .toLowerCase().replace(/[\s・･、。,.!?！？「」『』()（）]/g, '');
  }
  function songMatches(s, q) {
    // 空白で区切った言葉が、全部どこかに入っていればあたり（例：「ずるい トランペット」）
    const words = String(q || '').split(/[\s　]+/).map(searchKey).filter(Boolean);
    if (!words.length) return true;
    const hay = [s.title, s.yomi, ...s.arrs.map((a) => a.name)].map(searchKey).join('\n');
    return words.every((w) => hay.includes(w));
  }
  function songListHtml(played) {
    const songs = Object.values(S().songs).filter((s) => {
      if (songFilter === 'score' && s.want) return false;
      if (songFilter === 'played' && !played[s.id]) return false;
      if (songFilter === 'want' && !s.want) return false;
      return songMatches(s, songQuery);
    });
    songs.sort((a, b) => (a.yomi || a.title).localeCompare(b.yomi || b.title, 'ja'));
    const list = songs.map((s) => {
      const p = played[s.id] || [];
      return `<button class="cl-song-row" data-song="${esc(s.id)}"><span class="cl-song-nm">${esc(s.title)}<small>${esc(s.arrs.map((a) => a.name).filter(Boolean).join(' ／ ') || '編成 未記入')}</small></span>
        <span class="cl-song-tags">${s.want ? '<span class="cl-tag y">やってみたい</span>' : '<span class="cl-tag">楽譜あり</span>'}${p.length ? `<span class="cl-tag r">${p.length}回</span>` : ''}${s.files.length ? `<span class="cl-tag b">📄${s.files.length}</span>` : ''}</span></button>`;
    }).join('') || '<div class="cl-muted cl-center">見つかりませんでした</div>';
    return { list, count: `${songs.length}曲` };
  }
  // 一覧と曲数だけを描き直す（検索欄は作り直さない。作り直すと日本語の変換が途中で切れて、ちがう字が入ってしまう）
  function updateSongList() {
    const box = $('clSongList');
    if (!box) return false;
    const { list, count } = songListHtml(playedMap());
    box.innerHTML = list;
    $('clSongCount').textContent = count;
    return true;
  }
  function renderSongs() {
    const root = $('clubEvents');
    // 検索欄に書いている最中は、検索欄はそのままにして一覧だけ直す
    const qa = $('clSongQ');
    if (qa && document.activeElement === qa && updateSongList()) {
      root.querySelectorAll('[data-act="song-filter"]').forEach((b) => b.classList.toggle('on', b.dataset.v === songFilter));
      return;
    }
    const pick = route.pick ? S().events[route.pick] : null;
    const { list, count } = songListHtml(playedMap());
    let html = `<button class="cl-back" data-act="${pick ? 'back-event' : 'back'}">‹ ${pick ? esc(pick.title) + 'にもどる' : 'イベントの一覧'}</button>`;
    html += `<h1 class="cl-title">曲目リスト</h1><p class="cl-muted">持っている曲・やったことがある曲・やってみたい曲の一覧です。${pick ? '<b>出したい曲をたたいてください。</b>' : ''}</p>`;
    html += `<div class="cl-search"><input id="clSongQ" type="search" placeholder="曲名・よみがな・編成でさがす" value="${esc(songQuery)}"></div>`;
    html += `<div class="cl-seg small">${[['all', 'すべて'], ['score', '楽譜あり'], ['played', 'やったことがある'], ['want', 'やってみたい']].map(([k, l]) => `<button class="${songFilter === k ? 'on' : ''}" data-act="song-filter" data-v="${k}">${l}</button>`).join('')}</div>`;
    if (isMember()) html += `<button class="cl-btn o wide cl-new" data-act="song-new">＋ 新しい曲を書く</button>`;
    html += `<div class="cl-card cl-song-list" id="clSongList">${list}</div>`;
    html += `<p class="cl-muted cl-center" id="clSongCount">${count}</p>`;
    root.innerHTML = html;
    const qi = $('clSongQ');
    qi.addEventListener('input', () => {
      songQuery = qi.value;
      updateSongList();
    });
  }

  function openSong(id) {
    const s = songOf(id);
    if (!s) return;
    const played = (playedMap()[s.id] || []).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const pick = route.pick ? S().events[route.pick] : null;
    let body = `<div class="cl-song-head"><b>${esc(s.title)}</b>${s.yomi ? `<small>${esc(s.yomi)}</small>` : ''}</div>`;
    body += `<table class="cl-kv"><tbody>${s.arrs.map((a) => `<tr><th>編成</th><td>${esc(a.name || '未記入')}${a.dur ? ' ・ ' + esc(a.dur) : ''} ・ ${a.score ? '楽譜あり' : '楽譜 まだ'}</td></tr>`).join('')}
      ${s.note ? `<tr><th>メモ</th><td>${linkify(s.note)}</td></tr>` : ''}
      ${s.url ? `<tr><th>参考</th><td><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a></td></tr>` : ''}
      <tr><th>やった本番</th><td>${played.length ? played.map((e) => esc(e.title)).join('<br>') : 'まだ'}</td></tr></tbody></table>`;
    // 楽譜
    body += `<h3 class="cl-h3">楽譜・音源</h3>`;
    if (!isMember() && !isOwner()) body += '<p class="cl-muted">メンバー登録すると見られます</p>';
    else {
      body += `<div id="clSongFiles">${songFilesHtml(s)}</div>`;
      if (isMember()) body += `<div id="clUpList" class="cl-up-list" data-song="${esc(s.id)}">${upListHtml(s.id)}</div>
        <div class="cl-row"><input id="clScorePart" maxlength="30" placeholder="パート（なくてもOK。例：Tp1）" value=""><label class="cl-btn o"><input type="file" id="clScoreFile" accept="application/pdf,image/*,audio/*" multiple hidden>＋ 楽譜・音源を置く</label></div>
        <p class="cl-muted">いくつでも一度に選べます。送っている間に「×」で閉じても、うしろで送りつづけます（アプリそのものは閉じないでください）。</p>`;
    }
    body += '<div class="cl-row">';
    if (pick && isMember()) body += `<button class="cl-btn y" id="clPickThis">この曲を「${esc(pick.title)}」に出す</button>`;
    if (isMember()) body += `<button class="cl-btn o" id="clSongEdit">直す</button>`;
    body += '</div>';
    const sh = sheet('曲', body);
    sh.addEventListener('click', (ev) => {
      const fb = ev.target.closest('[data-file]');
      if (fb) openSongFile(s.id, fb.dataset.file, fb.dataset.name);
      const del = ev.target.closest('[data-act="song-file-del"]');
      if (del) act({ type: 'song-file-delete', songId: del.dataset.song, fileId: del.dataset.id }, '外しました').then(() => refreshSongSheet(s.id));
      const rt = ev.target.closest('[data-up-retry]');
      if (rt) retryUpload(rt.dataset.upRetry);
      const cx = ev.target.closest('[data-up-cancel]');
      if (cx) cancelUpload(cx.dataset.upCancel);
    });
    const sf = sh.querySelector('#clScoreFile');
    if (sf) sf.addEventListener('change', () => {
      const pi = sh.querySelector('#clScorePart');
      queueScoreFiles(s.id, [...sf.files], pi.value.trim());
      sf.value = '';
      pi.value = '';
    });
    const pt = sh.querySelector('#clPickThis');
    if (pt) pt.addEventListener('click', () => proposeSong(pick, s));
    const ed = sh.querySelector('#clSongEdit');
    if (ed) ed.addEventListener('click', () => editSong(s));
  }

  // ---------- 楽譜・音源を置く（たくさん一度に選んでも止まらず、何が起きているか見えるように）----------
  // 選んだらすぐ「送る列」に入れて、2つずつ並べて送る。1つ送れるたびに曲にのせる（すぐ一覧に出る）。
  // 「×」で閉じても送りつづけ、画面の下に「送っています 3/10」を出す。同じファイルを2回選んでも2つにはしない
  const upQ = [];
  const UP_PARALLEL = 2;
  const UP_MAX = 30 * 1024 * 1024;
  const upKey = (songId, f) => songId + '|' + f.name + '|' + f.size;
  // 楽譜は「スコア → 木管 → 金管 → 打楽器 → ピアノなど → 歌 → 弦 → 音源」の順、同じ楽器は 1st・2nd・3rd の順に並べる。
  // 自分のパートは上に動かさず「あなた」の印をつける（タカシさん 12-21：1stトランペットだけ前に出て、何の順かわからなかった）
  // どれが自分のパートかは、これからのイベントの譜割を先に見る（「子守り」など楽譜のない役なら印なし）。
  // 譜割に自分がまだ書かれていない曲だけ、登録のパートで見る（タカシさん 12-29：出ない曲にも「あなた」が付いていた）
  function myPartsFor(songId) {
    if (!isMember()) return [];
    const m = S().members[me()];
    const set = [];
    Object.values(S().events).forEach((e) => {
      if (ClubCore.isPast(e, now())) return;
      e.program.forEach((p) => {
        if (p.songId !== songId) return;
        Object.keys(p.parts).forEach((k) => { if (p.parts[k] && (k === me() || nameOf(k) === m.name)) set.push(p.parts[k]); });
      });
    });
    return set.length ? set : (m.part ? [m.part] : []);
  }
  function samePart(a, b) {
    const x = PartOrder.info(a);
    const y = PartOrder.info(b);
    // 「サックス」とだけ書いてある楽譜は、「A.SAX」などの人にも印をつける
    if (x.known && y.known && x.num === y.num && /サックス$/.test(x.name) && /サックス$/.test(y.name) && (x.name === 'サックス' || y.name === 'サックス')) return true;
    if (x.known || y.known) return x.known && y.known && x.key === y.key;
    return !!searchKey(a) && searchKey(a) === searchKey(b); // 「Part 4」と「part4」など
  }
  // 楽譜・音源を押したとき：楽譜を見ながら音源を聞ける画面で開く。楽譜がない曲の音源や、そのほかのファイルは今までどおり
  function fileKind(f) {
    const mime = f.mime || '';
    if (/^audio\//.test(mime) || /\.(mp3|m4a|wav|aac|ogg|flac)$/i.test(f.name)) return 'audio';
    if (/pdf|^image\//.test(mime) || /\.pdf$/i.test(f.name)) return 'score';
    return '';
  }
  function openSongFile(songId, id, name) {
    const s = songOf(songId);
    const files = s ? sortSongFiles(s).filter(fileKind) : [];
    if (!files.some((f) => f.id === id) || !files.some((f) => fileKind(f) === 'score')) return openFile(id, name);
    const mine = myPartsFor(s.id);
    const labels = files.map((f) => PartOrder.label(partText(f)));
    ScoreView.open({
      title: s.title,
      fileId: id,
      openOutside: openFile,
      files: files.map((f, i) => ({
        id: f.id,
        name: f.name,
        kind: fileKind(f),
        mine: fileKind(f) === 'score' && mine.some((x) => samePart(x, partText(f))),
        // 同じ名前が2つ以上あるときは、ファイルの名前で見分ける
        label: labels.filter((l) => l === labels[i]).length > 1 ? `${labels[i]}（${f.name.replace(/\.\w+$/, '')}）` : labels[i],
      })),
    });
  }
  const partText = (f) => f.part || f.name.replace(/\.\w+$/, '');
  const sortSongFiles = (s) => PartOrder.sort(s.files, partText, (f) => fileKind(f) === 'audio');
  function songFilesHtml(s) {
    const mine = myPartsFor(s.id);
    const files = sortSongFiles(s);
    return files.length ? files.map((f) => {
      const raw = partText(f);
      const label = PartOrder.label(raw);
      const isMine = mine.some((x) => samePart(x, raw));
      return `<div class="cl-file-row"><button class="cl-file" data-file="${esc(f.id)}" data-name="${esc(f.name)}">${fileKind(f) === 'audio' ? '🎵' : '📄'} ${esc(label)}${isMine ? '<em class="cl-mine">あなた</em>' : ''}${label !== f.name ? `<small>${esc(f.name)}</small>` : ''}</button>${f.by === me() || isOwner() ? `<button class="cl-link" data-act="song-file-del" data-song="${esc(s.id)}" data-id="${esc(f.id)}">外す</button>` : ''}</div>`;
    }).join('') : '<p class="cl-muted">まだありません</p>';
  }
  function upListHtml(songId) {
    const all = upQ.filter((u) => u.songId === songId);
    const left = all.filter((u) => u.status !== 'done');
    if (!left.length) return '';
    const done = all.length - left.length;
    const label = { wait: '⏳ 順番待ち', send: '⬆ 送っています…', err: '✕ 送れませんでした', big: '✕ 大きすぎます（30MBまで）' };
    return `<div class="cl-up-head">送っています　${done} / ${all.length}</div><div class="cl-up-bar"><i style="width:${Math.round((done / all.length) * 100)}%"></i></div>` +
      left.map((u) => `<div class="cl-up-row ${u.status}"><span class="n">${esc(u.name)}</span><span class="st">${label[u.status]}</span>${u.status === 'err' ? `<button class="cl-link" data-up-retry="${esc(u.key)}">もう一度</button>` : ''}${u.status !== 'send' ? `<button class="cl-link" data-up-cancel="${esc(u.key)}">やめる</button>` : ''}</div>`).join('');
  }
  // 開いている曲の画面だけ、ファイルの一覧と送る列を描き直す（パートの欄は消さない）
  function refreshSongSheet(songId) {
    const box = $('clSongFiles');
    const up = $('clUpList');
    const s = songOf(songId);
    if (!s || !box || !up || up.dataset.song !== songId) return;
    box.innerHTML = songFilesHtml(s);
    up.innerHTML = upListHtml(songId);
  }
  function upProgress() {
    const active = upQ.filter((u) => u.status === 'wait' || u.status === 'send');
    const done = upQ.filter((u) => u.status === 'done').length;
    let pill = $('clUpPill');
    if (!pill) {
      pill = document.createElement('button');
      pill.id = 'clUpPill';
      pill.className = 'cl-up-pill';
      document.body.appendChild(pill);
      pill.addEventListener('click', () => { if (pill.dataset.song) openSong(pill.dataset.song); });
    }
    if (active.length) {
      const s = songOf(active[0].songId);
      pill.dataset.song = active[0].songId;
      pill.innerHTML = `<span class="spin"></span>${s ? esc(s.title) + '：' : ''}楽譜・音源を送っています　${done} / ${upQ.length}`;
      // その曲の画面を開いているときは、画面の中に出ているので帯は出さない
      const up = $('clUpList');
      pill.classList.toggle('show', !(up && up.dataset.song === active[0].songId));
      return;
    }
    pill.classList.remove('show');
    if (!upQ.length) return;
    const bad = upQ.length - done;
    toast(bad ? `${done}件 置きました。${bad}件は送れませんでした（曲の画面で「もう一度」）` : `✓ ${done}件 置きました`);
    // 終わった分は列から出す（送れなかった分は残す）
    for (let i = upQ.length - 1; i >= 0; i--) if (upQ[i].status === 'done') upQ.splice(i, 1);
  }
  function queueScoreFiles(songId, list, part) {
    const s = songOf(songId);
    if (!s || !list.length) return;
    let skipped = 0;
    list.forEach((f) => {
      const key = upKey(songId, f);
      const inQ = upQ.find((u) => u.key === key);
      if (inQ && inQ.status !== 'err' && inQ.status !== 'big') { skipped++; return; }
      if (s.files.some((x) => x.name === f.name && (x.part || '') === part)) { skipped++; return; }
      if (inQ) upQ.splice(upQ.indexOf(inQ), 1);
      upQ.push({ key, songId, file: f, name: f.name, part, status: f.size > UP_MAX ? 'big' : 'wait' });
    });
    refreshSongSheet(songId);
    pumpUploads();
    if (skipped) toast(`${skipped}件は、もう置いてある（送っている）ので とばしました`);
  }
  function retryUpload(key) {
    const u = upQ.find((x) => x.key === key && x.status === 'err');
    if (!u) return;
    u.status = 'wait';
    refreshSongSheet(u.songId);
    pumpUploads();
  }
  function cancelUpload(key) {
    const u = upQ.find((x) => x.key === key && x.status !== 'send' && x.status !== 'done');
    if (!u) return;
    upQ.splice(upQ.indexOf(u), 1);
    refreshSongSheet(u.songId);
    upProgress();
  }
  function pumpUploads() {
    while (upQ.filter((u) => u.status === 'send').length < UP_PARALLEL) {
      const u = upQ.find((x) => x.status === 'wait');
      if (!u) break;
      u.status = 'send';
      sendOneUpload(u);
    }
    upProgress();
  }
  async function sendOneUpload(u) {
    try {
      const f = await shrinkPhoto(u.file);
      if (f.size > UP_MAX) throw Object.assign(new Error('big'), { big: true });
      const r = await ClubAPI.upload(f, f.name);
      if (!r || !r.ok || !r.file) throw new Error('upload');
      // 曲にのせるのは「すぐ画面に出す操作」：送る箱に入れて、うしろで順に保存（アプリを閉じても残る）
      const ok = await act({ type: 'song-file-add', songId: u.songId, file: r.file, part: u.part || '' });
      if (!ok) throw new Error('add');
      u.status = 'done';
      u.file = null;
    } catch (e) {
      u.status = e && e.big ? 'big' : 'err';
    }
    refreshSongSheet(u.songId);
    pumpUploads();
  }
  window.clubUploading = () => upQ.some((u) => u.status === 'wait' || u.status === 'send');
  window.addEventListener('beforeunload', (e) => {
    if (window.clubUploading()) { e.preventDefault(); e.returnValue = ''; }
  });

  function proposeSong(e, s) {
    const body = `<p><b>${esc(s.title)}</b> を出します。</p>
      ${s.arrs.length > 1 ? `<label class="cl-field"><span>編成</span><select id="clCandArr">${s.arrs.map((a) => `<option value="${esc(a.id)}">${esc(a.name || '未記入')}</option>`).join('')}</select></label>` : ''}
      <label class="cl-field"><span>ひとこと（なくてもOK）</span><input id="clCandNote" maxlength="300" placeholder="例：お客さんが楽しめそう"></label>
      <button class="cl-btn y wide" id="clCandGo">出す</button>`;
    const sh = sheet('曲を出す', body);
    sh.querySelector('#clCandGo').addEventListener('click', async () => {
      const arrSel = sh.querySelector('#clCandArr');
      const r = await act({ type: 'cand-add', eventId: e.id, songId: s.id, arr: arrSel ? arrSel.value : (s.arrs[0] || {}).id, note: sh.querySelector('#clCandNote').value }, '曲を出しました');
      if (r) {
        closeSheet();
        go({ view: 'event', id: e.id, at: 'cands' });
      }
    });
  }

  function editSong(s) {
    const isNew = !s;
    s = s || { title: '', yomi: '', arrs: [{ id: 'a1', name: '', score: false, dur: '' }], note: '', url: '' };
    const arrRow = (a) => `<div class="cl-arr-row" data-id="${esc(a.id)}"><input class="an" maxlength="60" placeholder="編成（例：トランペット3重奏）" value="${esc(a.name)}"><input class="ad" maxlength="5" placeholder="3:20" value="${esc(a.dur)}"><label class="cl-check"><input type="checkbox" class="as" ${a.score ? 'checked' : ''}>楽譜あり</label></div>`;
    const sh = sheet(isNew ? '新しい曲' : '曲を直す', `
      <label class="cl-field"><span>曲名</span><input id="clSgTitle" maxlength="60" value="${esc(s.title)}"></label>
      <label class="cl-field"><span>よみがな（並べる順に使います）</span><input id="clSgYomi" maxlength="60" value="${esc(s.yomi)}"></label>
      <div class="cl-field"><span>編成・時間・楽譜</span><div id="clSgArrs">${s.arrs.map(arrRow).join('')}</div><button class="cl-link" id="clSgArrAdd">＋ 編成を足す</button></div>
      <label class="cl-field"><span>参考のリンク（YouTube など）</span><input id="clSgUrl" maxlength="400" value="${esc(s.url)}" placeholder="https://"></label>
      <label class="cl-field"><span>メモ</span><textarea id="clSgNote" maxlength="500" rows="2">${esc(s.note)}</textarea></label>
      <div class="cl-row"><button class="cl-btn y" id="clSgSave">${isNew ? '曲目リストに足す' : '保存する'}</button>${!isNew && (isOwner() || s.by === me()) ? '<button class="cl-btn r" id="clSgDel">消す</button>' : ''}</div>`);
    sh.querySelector('#clSgArrAdd').addEventListener('click', () => {
      sh.querySelector('#clSgArrs').insertAdjacentHTML('beforeend', arrRow({ id: 'a' + Date.now().toString(36), name: '', score: false, dur: '' }));
    });
    sh.querySelector('#clSgSave').addEventListener('click', async () => {
      const arrs = [...sh.querySelectorAll('.cl-arr-row')].map((r) => ({ id: r.dataset.id, name: r.querySelector('.an').value, dur: r.querySelector('.ad').value.replace('：', ':'), score: r.querySelector('.as').checked })).filter((a, i) => a.name || a.dur || a.score || i === 0);
      // 同じ名前の曲がもうあるときは、足さずにその曲を見せる（二重に入らないように）
      const same = isNew && ClubCore.songByTitle(S(), sh.querySelector('#clSgTitle').value);
      if (same) {
        const sh2 = sheet('もうあります', `<p>「${esc(same.title)}」は、もう曲目リストにあります。</p><p class="cl-mini">編成がちがうときは、その曲を開いて「直す」→「＋ 編成を足す」で足せます。</p><div class="cl-row"><button class="cl-btn y" id="clSameOpen">その曲を開く</button></div>`);
        sh2.querySelector('#clSameOpen').addEventListener('click', () => openSong(same.id));
        return;
      }
      const o = { type: isNew ? 'song-add' : 'song-edit', id: s.id, title: sh.querySelector('#clSgTitle').value, yomi: sh.querySelector('#clSgYomi').value, url: sh.querySelector('#clSgUrl').value, note: sh.querySelector('#clSgNote').value, arrs };
      const r = await act(o, isNew ? '曲目リストに足しました' : '保存しました');
      if (r) {
        closeSheet();
        if (isNew && route.pick && S().events[route.pick]) proposeSong(S().events[route.pick], songOf(r.id));
      }
    });
    const del = sh.querySelector('#clSgDel');
    if (del) del.addEventListener('click', () => confirmSheet(`「${s.title}」を曲目リストから消しますか？`, '消す', () => act({ type: 'song-delete', id: s.id }, '消しました')));
  }

  // ---------- イベントを作る・直す ----------
  function editEvent(e) {
    const isNew = !e;
    e = e || { title: '', kind: 'concert', date: '', time: '', place: '', note: '', deadline: '', gather: '' };
    const full = /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : '';
    const sh = sheet(isNew ? 'イベントを作る' : 'イベントを直す', `
      <label class="cl-field"><span>名前</span><input id="clEvTitle" maxlength="60" value="${esc(e.title)}" placeholder="例：高松ミュージックブルーフェス 2027"></label>
      <div class="cl-seg small" id="clEvKind"><button data-v="concert" class="${e.kind !== 'other' ? 'on' : ''}">本番</button><button data-v="other" class="${e.kind === 'other' ? 'on' : ''}">そのほか</button></div>
      <label class="cl-field"><span>本番の日（決まっていなければ空のまま）</span><input id="clEvDate" type="date" value="${esc(full)}"></label>
      <div class="cl-row"><label class="cl-field"><span>時間</span><input id="clEvTime" type="time" value="${esc(e.time)}"></label><label class="cl-field"><span>集合</span><input id="clEvGather" type="time" value="${esc(e.gather || '')}"></label></div>
      <label class="cl-field"><span>場所</span><input id="clEvPlace" maxlength="120" value="${esc(e.place)}"></label>
      <label class="cl-field"><span>申し込みのしめきり</span><input id="clEvDeadline" type="date" value="${esc(e.deadline || '')}"></label>
      <label class="cl-field"><span>説明（なくてもOK）</span><textarea id="clEvNote" maxlength="2000" rows="3">${esc(e.note)}</textarea></label>
      <div class="cl-row"><button class="cl-btn y" id="clEvSave">${isNew ? '作る（みんなに知らせます）' : '保存する'}</button>${!isNew ? '<button class="cl-btn r" id="clEvDel">消す</button>' : ''}</div>`);
    let kind = e.kind === 'other' ? 'other' : 'concert';
    sh.querySelectorAll('#clEvKind button').forEach((b) => b.addEventListener('click', () => {
      kind = b.dataset.v;
      sh.querySelectorAll('#clEvKind button').forEach((x) => x.classList.toggle('on', x === b));
    }));
    sh.querySelector('#clEvSave').addEventListener('click', async () => {
      const o = {
        type: isNew ? 'event-create' : 'event-edit', eventId: e.id, title: sh.querySelector('#clEvTitle').value, kind,
        date: sh.querySelector('#clEvDate').value || (isNew ? '' : (/^\d{4}$/.test(e.date) ? e.date : '')), time: sh.querySelector('#clEvTime').value, gather: sh.querySelector('#clEvGather').value,
        place: sh.querySelector('#clEvPlace').value, deadline: sh.querySelector('#clEvDeadline').value, note: sh.querySelector('#clEvNote').value,
      };
      const r = await act(o, isNew ? 'イベントを作りました' : '保存しました');
      if (r) {
        closeSheet();
        if (isNew) go({ view: 'event', id: r.id });
      }
    });
    const del = sh.querySelector('#clEvDel');
    if (del) del.addEventListener('click', () => confirmSheet(`「${e.title}」を消しますか？中の曲えらび・日程・会計もなくなります。`, '消す', async () => {
      const r = await act({ type: 'event-delete', eventId: e.id }, '消しました');
      if (r) go({ view: 'events' });
    }));
  }

  // ---------- 日程調整・予定 ----------
  // その日に、もう入っている予定・本番（どのイベントのものでも）
  function plansOn(d) {
    const list = [];
    Object.values(S().events).forEach((e) => {
      if (e.date === d) list.push({ kind: 'concert', title: e.title });
      (e.sched || []).forEach((s) => { if (s.date === d) list.push({ kind: s.kind, title: e.title }); });
    });
    return list;
  }
  // 選んだ日の下に出す「成人の日・練習の予定あり（○○）」
  function dayNote(d) {
    const h = Holidays.name(d);
    return [h ? `<span class="cl-hol">${esc(h)}</span>` : '', ...plansOn(d).map((x) => `<span>${KIND[x.kind] === '予定' ? '予定' : KIND[x.kind] + 'の予定'}あり（${esc(x.title)}）</span>`)].filter(Boolean).join('・');
  }
  const dayLabel = (d) => { const [y, m, n] = d.split('-').map(Number); return `${m}月${n}日（${WEEK[new Date(y, m - 1, n).getDay()]}）`; };

  // アプリの中のカレンダー（スマホのカレンダーには祝日を出せないので自前で描く）
  // o.selected() → 選んである日の一覧、o.pick(d) → 日にちを押したとき、o.noPast → 過ぎた日は選べない
  function calendar(box, o) {
    const pad = (n) => String(n).padStart(2, '0');
    const t = today();
    const first = o.selected().filter((d) => !o.noPast || d >= t).sort()[0];
    let [y, m] = (first || t).split('-').map(Number);
    // 月末に開いたら、次の月から見せる
    if (!first && Number(t.slice(8)) > 24) { m++; if (m > 12) { m = 1; y++; } }
    const draw = () => {
      const ym = `${y}-${pad(m)}`;
      const sel = o.selected();
      const lead = new Date(y, m - 1, 1).getDay();
      const days = new Date(y, m, 0).getDate();
      let cells = '<i></i>'.repeat(lead);
      for (let n = 1; n <= days; n++) {
        const d = `${ym}-${pad(n)}`;
        const w = (lead + n - 1) % 7;
        const h = Holidays.name(d);
        const plans = plansOn(d);
        const on = sel.includes(d);
        const cls = [h || w === 0 ? 'hol' : w === 6 ? 'sat' : '', on ? 'on' : '', d === t ? 'today' : ''].filter(Boolean).join(' ');
        const dots = [...new Set(plans.map((x) => (x.kind === 'concert' ? 'c' : 'p')))].map((k) => `<u class="${k}"></u>`).join('');
        cells += `<button type="button" data-d="${d}" class="${cls}" aria-pressed="${on}" aria-label="${esc([dayLabel(d), h, plans.length ? '予定あり' : ''].filter(Boolean).join(' '))}"${o.noPast && d < t && !on ? ' disabled' : ''}><b>${n}</b><small>${esc(h)}</small><em>${dots}</em></button>`;
      }
      box.innerHTML = `<div class="cl-cal-hd"><button type="button" data-mv="-1" aria-label="前の月"${o.noPast && ym <= t.slice(0, 7) ? ' disabled' : ''}>‹</button><b>${y}年${m}月</b><button type="button" data-mv="1" aria-label="次の月">›</button></div>
        <div class="cl-cal-g cl-cal-w">${WEEK.map((w, i) => `<span class="${i === 0 ? 'hol' : i === 6 ? 'sat' : ''}">${w}</span>`).join('')}</div>
        <div class="cl-cal-g">${cells}</div>
        <div class="cl-cal-key"><u class="c"></u>本番　<u class="p"></u>練習などの予定</div>`;
    };
    box.className = 'cl-cal';
    box.addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      let back;
      if (b.dataset.mv) {
        m += Number(b.dataset.mv);
        if (m < 1) { m = 12; y--; }
        if (m > 12) { m = 1; y++; }
        back = `[data-mv="${b.dataset.mv}"]`;
      } else {
        const wrap = $('clSheet');
        if (wrap) wrap._dirty = true;
        o.pick(b.dataset.d);
        back = `[data-d="${b.dataset.d}"]`;
      }
      draw();
      const f = box.querySelector(back);
      if (f) f.focus({ preventScroll: true });
    });
    draw();
    return draw;
  }

  // 日程調整をはじめる／直す（p があれば直す。決める前だけ）
  function newPoll(e, p) {
    const edit = !!p;
    const row = (v) => {
      const m = /^(\d{4}-\d{2}-\d{2})(?:（.）)?(?:\s*(\d{1,2}:\d{2})〜?)?/.exec(v || '');
      if (!m) return '';
      const d = m[1], t = m[2] ? m[2].padStart(5, '0') : '';
      return rowHtml(d, t, ` data-orig="${esc(v)}" data-od="${esc(d)}" data-ot="${esc(t)}"`);
    };
    const rowHtml = (d, t, attrs) => `<div class="cl-date-row"${attrs || ''}><input type="hidden" class="pd" value="${esc(d)}"><b>${esc(dayLabel(d))}</b><input type="time" class="pt" aria-label="${esc(dayLabel(d))}の時間" value="${esc(t || '')}"><button type="button" class="cl-link" data-rm>外す</button><div class="cl-day-note"><span>${dayNote(d)}</span><button type="button" class="cl-link" data-more>＋別の時間</button></div></div>`;
    const KINDS = [['practice', '練習'], ['party', '打ち上げ'], ['concert', '本番'], ['other', 'そのほか']];
    let kind = edit ? p.kind : 'practice';
    const sh = sheet(edit ? '日程調整を直す' : '日程調整をはじめる', `
      <label class="cl-field"><span>何の日程？</span><input id="clPlTitle" maxlength="60" value="${esc(edit ? p.title : '練習')}" placeholder="例：2月の練習、打ち上げ"></label>
      ${edit ? '' : `<div class="cl-seg small" id="clPlKind">${KINDS.map(([k, l]) => `<button data-v="${k}" class="${k === kind ? 'on' : ''}">${l}</button>`).join('')}</div>`}
      <div class="cl-field"><span>候補の日（いくつでも押せます。もう一度押すと外れます）</span><div id="clPlCal"></div>
        <div class="cl-picked" id="clPlPicked"></div><div id="clPlDates">${edit ? p.dates.map(row).join('') : ''}</div></div>
      ${edit ? '<div class="cl-muted">そのままの候補は、みんなの答えも残ります。日にち・時間を変えた候補と外した候補は、答えが消えます。足した日は、みんなに知らせが届きます。</div>' : ''}
      <label class="cl-field"><span>場所（わかれば）</span><input id="clPlPlace" maxlength="120" value="${esc(edit ? p.place || '' : '')}"></label>
      <label class="cl-field"><span>しめきり</span><input id="clPlDeadline" type="date" value="${esc(edit ? p.deadline || '' : '')}"></label>
      <button class="cl-btn y wide" id="clPlGo">${edit ? 'この内容で直す' : 'はじめる（みんなに知らせます）'}</button>`);
    sh.querySelectorAll('#clPlKind button').forEach((b) => b.addEventListener('click', () => {
      kind = b.dataset.v;
      sh.querySelectorAll('#clPlKind button').forEach((x) => x.classList.toggle('on', x === b));
      const t = sh.querySelector('#clPlTitle');
      if (['練習', '打ち上げ', '本番', 'そのほか'].includes(t.value)) t.value = b.textContent;
    }));
    // カレンダーで選んだ日を、下に日にち順で並べる（時間はそこで入れる）
    const MAX_DATES = 20; // 受け取り口で保存できる数と同じ
    const box = sh.querySelector('#clPlDates');
    const rows = () => [...box.querySelectorAll('.cl-date-row')];
    const dayOf = (r) => r.querySelector('.pd').value;
    const taken = {}; // 外した日。もう一度押したら、時間もそのままもどす
    const put = (r) => { const next = rows().find((x) => dayOf(x) > dayOf(r)); box.insertBefore(r, next || null); };
    const make = (d) => { const tmp = document.createElement('div'); tmp.innerHTML = rowHtml(d, ''); return tmp.firstElementChild; };
    const full = (n) => { if (rows().length + n <= MAX_DATES) return false; toast(`候補は ${MAX_DATES} 個までです`); return true; };
    const count = () => { const n = rows().length; sh.querySelector('#clPlPicked').textContent = n ? `選んだ日（${n}）　時間はなくてもOK` : 'まだ選んでいません'; };
    const redraw = calendar(sh.querySelector('#clPlCal'), {
      noPast: true,
      selected: () => rows().map(dayOf),
      pick: (d) => {
        const mine = rows().filter((r) => dayOf(r) === d);
        if (mine.length) { taken[d] = mine; mine.forEach((r) => r.remove()); }
        else {
          const back = taken[d] || [make(d)];
          if (full(back.length)) return;
          back.forEach(put);
          delete taken[d];
        }
        count();
      },
    });
    count();
    box.addEventListener('click', (ev) => {
      const r = ev.target.closest('.cl-date-row');
      if (!r) return;
      if (ev.target.closest('[data-rm]')) r.remove();
      else if (ev.target.closest('[data-more]')) { if (full(1)) return; const n = make(dayOf(r)); put(n); n.querySelector('.pt').focus(); }
      else return;
      $('clSheet')._dirty = true;
      count();
      redraw();
    });
    sh.querySelector('#clPlGo').addEventListener('click', async () => {
      const dates = [...sh.querySelectorAll('.cl-date-row')].map((r) => {
        const d = r.querySelector('.pd').value;
        if (!d) return '';
        const t = r.querySelector('.pt').value;
        // 変えていない候補は元の書き方のまま（答えを残すため）
        if (r.dataset.orig && d === r.dataset.od && t === r.dataset.ot) return r.dataset.orig;
        const dt = new Date(d + 'T00:00:00');
        return `${d}（${WEEK[dt.getDay()]}）${t ? ' ' + t + '〜' : ''}`;
      }).filter(Boolean).filter((d, i, a) => a.indexOf(d) === i);
      const base = { title: sh.querySelector('#clPlTitle').value, dates, place: sh.querySelector('#clPlPlace').value, deadline: sh.querySelector('#clPlDeadline').value };
      const r = edit
        ? await act(Object.assign({ type: 'poll-edit', eventId: e.id, pollId: p.id }, base), '直しました')
        : await act(Object.assign({ type: 'poll-create', eventId: e.id, kind }, base), '日程調整をはじめました');
      if (r) closeSheet();
    });
  }

  function decidePoll(e, p) {
    const counts = p.dates.map((_, i) => Object.values(p.answers).filter((a) => a[i] === 'o').length);
    const best = counts.indexOf(Math.max(...counts));
    const sh = sheet('日にちを決める', `
      <div class="cl-radio">${p.dates.map((d, i) => `<label><input type="radio" name="clPd" value="${i}" ${i === best ? 'checked' : ''}> ${esc(d)}${holTag(d)} <span class="cl-muted">○${counts[i]}</span></label>`).join('')}</div>
      <label class="cl-field"><span>場所</span><input id="clPdPlace" maxlength="120" value="${esc(p.place || '')}"></label>
      <button class="cl-btn y wide" id="clPdGo">この日に決める（みんなに知らせます）</button>`);
    sh.querySelector('#clPdGo').addEventListener('click', async () => {
      const idx = Number((sh.querySelector('input[name="clPd"]:checked') || {}).value);
      const r = await act({ type: 'poll-decide', eventId: e.id, pollId: p.id, index: idx, place: sh.querySelector('#clPdPlace').value }, '決めました。予定に入れました');
      if (r) closeSheet();
    });
  }

  function editSched(e, s) {
    const isNew = !s;
    s = s || { kind: 'practice', date: '', time: '', end: '', place: '', note: '' };
    const sh = sheet(isNew ? '予定を書く' : '予定を直す', `
      <div class="cl-seg small" id="clScKind">${[['practice', '練習'], ['party', '打ち上げ'], ['other', 'そのほか']].map(([k, l]) => `<button data-v="${k}" class="${s.kind === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="cl-field"><span>日にち</span><input type="hidden" id="clScDate" value="${esc(s.date)}"><div id="clScCal"></div><div class="cl-picked" id="clScDay"></div></div>
      <div class="cl-row"><label class="cl-field"><span>はじまり</span><input id="clScTime" type="time" value="${esc(s.time)}"></label><label class="cl-field"><span>おわり</span><input id="clScEnd" type="time" value="${esc(s.end)}"></label></div>
      <label class="cl-field"><span>場所</span><input id="clScPlace" maxlength="120" value="${esc(s.place)}"></label>
      <label class="cl-field"><span>メモ</span><input id="clScNote" maxlength="300" value="${esc(s.note)}"></label>
      <div class="cl-row"><button class="cl-btn y" id="clScSave">${isNew ? '予定に入れる（みんなに知らせます）' : '保存する'}</button>${!isNew ? '<button class="cl-btn r" id="clScDel">消す</button>' : ''}</div>`);
    let kind = s.kind;
    const scDate = sh.querySelector('#clScDate');
    const scShow = () => { const d = scDate.value; const h = Holidays.name(d); sh.querySelector('#clScDay').innerHTML = d ? `選んだ日：<b>${esc(dayLabel(d))}</b>${h ? ` <span class="cl-hol">${esc(h)}</span>` : ''}` : 'まだ選んでいません'; };
    calendar(sh.querySelector('#clScCal'), { selected: () => (scDate.value ? [scDate.value] : []), pick: (d) => { scDate.value = d; scShow(); } });
    scShow();
    sh.querySelectorAll('#clScKind button').forEach((b) => b.addEventListener('click', () => {
      kind = b.dataset.v;
      sh.querySelectorAll('#clScKind button').forEach((x) => x.classList.toggle('on', x === b));
    }));
    sh.querySelector('#clScSave').addEventListener('click', async () => {
      const r = await act({ type: isNew ? 'sched-add' : 'sched-edit', eventId: e.id, id: s.id, kind, date: sh.querySelector('#clScDate').value, time: sh.querySelector('#clScTime').value, end: sh.querySelector('#clScEnd').value, place: sh.querySelector('#clScPlace').value, note: sh.querySelector('#clScNote').value }, '予定に入れました');
      if (r) closeSheet();
    });
    const del = sh.querySelector('#clScDel');
    if (del) del.addEventListener('click', () => { closeSheet(); act({ type: 'sched-delete', eventId: e.id, id: s.id }, '消しました'); });
  }

  // ---------- 会計係 ----------
  function editMoney(e, x) {
    const isNew = !x;
    const members = Object.values(S().members);
    const attending = members.filter((m) => e.attend[m.id] === 'yes').map((m) => m.id);
    x = x || { title: '', total: '', payer: me(), date: today(), shares: null };
    const chosen = new Set(x.shares ? Object.keys(x.shares) : (attending.length ? attending : [me()]));
    const custom = {};
    if (x.shares) Object.keys(x.shares).forEach((k) => { custom[k] = x.shares[k]; });
    let manual = !!x.shares && (() => { const v = Object.values(x.shares); return v.some((n) => Math.abs(n - v[0]) > 1); })();
    const sh = sheet(isNew ? '費用を書く' : '費用を直す', `
      <label class="cl-field"><span>何の費用？</span><input id="clMnTitle" maxlength="60" value="${esc(x.title)}" placeholder="例：1/18 練習の場所代、楽譜代、打ち上げ"></label>
      <div class="cl-row"><label class="cl-field"><span>合計（円）</span><input id="clMnTotal" type="number" inputmode="numeric" min="0" value="${esc(x.total)}"></label><label class="cl-field"><span>日にち</span><input id="clMnDate" type="date" value="${esc(x.date || '')}"></label></div>
      <label class="cl-field"><span>立て替えた人（お金を受け取る人）</span><select id="clMnPayer">${members.map((m) => `<option value="${esc(m.id)}"${m.id === x.payer ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <div class="cl-field"><span>割る人 ${attending.length ? '（出欠で「出る」の人が最初から選ばれています）' : ''}</span><div class="cl-checks" id="clMnPeople">${members.map((m) => `<label class="cl-check"><input type="checkbox" value="${esc(m.id)}" ${chosen.has(m.id) ? 'checked' : ''}>${esc(m.name)}</label>`).join('')}</div></div>
      <label class="cl-check"><input type="checkbox" id="clMnManual" ${manual ? 'checked' : ''}> 一人ずつ金額を変える（先輩が多めに出すときなど）</label>
      <div id="clMnShares"></div>
      <div class="cl-row"><button class="cl-btn y" id="clMnSave">${isNew ? '記録する（みんなに知らせます）' : '保存する'}</button></div>`);
    const draw = () => {
      const total = Math.max(0, Math.round(Number(sh.querySelector('#clMnTotal').value) || 0));
      const ids = [...sh.querySelectorAll('#clMnPeople input:checked')].map((i) => i.value);
      const even = ClubCore.evenShares(total, ids);
      const box = sh.querySelector('#clMnShares');
      if (!manual) {
        box.innerHTML = ids.length ? `<div class="cl-note">${ids.length}人で割って、1人 <b>${yen(Math.floor(total / ids.length))}</b>${total % ids.length ? `（端数の ${total % ids.length}円は、${total % ids.length}人が1円ずつ多め）` : ''}</div>` : '<div class="cl-note">割る人を選んでください</div>';
        return;
      }
      ids.forEach((k) => { if (custom[k] == null) custom[k] = even[k]; });
      const sum = ids.reduce((a, k) => a + (Number(custom[k]) || 0), 0);
      box.innerHTML = `<div class="cl-shares">${ids.map((k) => `<label class="cl-share-row"><span>${esc(nameOf(k))}</span><input type="number" inputmode="numeric" min="0" data-k="${esc(k)}" value="${esc(custom[k])}">円</label>`).join('')}</div>
        <div class="cl-note ${sum === total ? '' : 'warn'}">一人ずつの合計 ${yen(sum)} ／ 合計 ${yen(total)} ${sum === total ? '✓ ぴったりです' : `（${sum > total ? yen(sum - total) + '多い' : yen(total - sum) + '足りない'}）`}</div>
        <button class="cl-link" id="clMnEven">均等に割りなおす</button>`;
      box.querySelectorAll('input[data-k]').forEach((inp) => inp.addEventListener('change', () => { custom[inp.dataset.k] = Math.max(0, Math.round(Number(inp.value) || 0)); draw(); }));
      const ev = box.querySelector('#clMnEven');
      if (ev) ev.addEventListener('click', () => { ids.forEach((k) => { custom[k] = even[k]; }); draw(); });
    };
    sh.querySelector('#clMnTotal').addEventListener('input', () => { if (!manual) draw(); });
    sh.querySelector('#clMnTotal').addEventListener('change', draw);
    sh.querySelector('#clMnPeople').addEventListener('change', draw);
    sh.querySelector('#clMnManual').addEventListener('change', (ev) => { manual = ev.target.checked; draw(); });
    draw();
    sh.querySelector('#clMnSave').addEventListener('click', async () => {
      const total = Math.max(0, Math.round(Number(sh.querySelector('#clMnTotal').value) || 0));
      const ids = [...sh.querySelectorAll('#clMnPeople input:checked')].map((i) => i.value);
      let shares = ClubCore.evenShares(total, ids);
      if (manual) {
        shares = {};
        ids.forEach((k) => { shares[k] = Number(custom[k]) || 0; });
        const sum = Object.values(shares).reduce((a, b) => a + b, 0);
        if (sum !== total) return toast('一人ずつの合計が、合計と合っていません');
      }
      const r = await act({ type: isNew ? 'money-add' : 'money-edit', eventId: e.id, id: x.id, title: sh.querySelector('#clMnTitle').value, total, date: sh.querySelector('#clMnDate').value, payer: sh.querySelector('#clMnPayer').value, shares }, '記録しました');
      if (r) closeSheet();
    });
  }

  // ---------- 譜割のます目 ----------
  function editPart(e, songId, memberKey) {
    const p = e.program.find((x) => x.songId === songId);
    const s = songOf(songId);
    if (!p || !s) return;
    const used = [...new Set(e.program.flatMap((x) => Object.values(x.parts)))].slice(0, 16);
    const sh = sheet(`${nameOf(memberKey)} ・ ${s.title}`, `
      <label class="cl-field"><span>パート</span><input id="clPtIn" maxlength="30" value="${esc(p.parts[memberKey] || '')}" placeholder="例：Tp1、part2"></label>
      <div class="cl-chips">${used.map((u) => `<button class="cl-chip" data-v="${esc(u)}">${esc(u)}</button>`).join('')}</div>
      <div class="cl-row"><button class="cl-btn y" id="clPtSave">保存する</button><button class="cl-btn o" id="clPtClear">空にする</button></div>`);
    sh.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { sh.querySelector('#clPtIn').value = b.dataset.v; }));
    const save = async (v) => {
      const r = await act({ type: 'part-set', eventId: e.id, songId, member: memberKey, part: v });
      if (r) closeSheet();
    };
    sh.querySelector('#clPtSave').addEventListener('click', () => save(sh.querySelector('#clPtIn').value));
    sh.querySelector('#clPtClear').addEventListener('click', () => save(''));
  }

  // ---------- メンバーの登録を直す ----------
  function editMember(id) {
    const m = S().members[id];
    if (!m) return;
    const mine = id === me();
    const sh = sheet(mine ? 'あなたの登録を直す' : `${m.name} さんの登録`, `
      <label class="cl-field"><span>名前</span><input id="clMeName" maxlength="20" value="${esc(m.name)}"></label>
      <label class="cl-field"><span>楽器（パート）</span><input id="clMePart" maxlength="20" value="${esc(m.part || '')}" placeholder="例：トランペット"></label>
      ${typeof EDO_ICON_SETS === 'object' ? iconPicker(m) : ''}
      ${mine ? '<p class="cl-muted">名前を変えたら、タブレットなどべつの端末でも、新しい名前で登録し直すとつながります。</p>' : ''}
      <div class="cl-row"><button class="cl-btn y" id="clMeSave">保存する</button>${isOwner() && !mine ? '<button class="cl-btn r" id="clMeDel">このメンバーを消す</button>' : ''}</div>`);
    // アイコンをえらぶ（押したものに印。保存するで決まる）
    let icon = m.icon || '';
    sh.querySelectorAll('.cl-icon-pick').forEach((b) => b.addEventListener('click', () => {
      if (b.disabled) return;
      icon = b.dataset.icon;
      sh.querySelectorAll('.cl-icon-pick').forEach((x) => x.classList.toggle('on', x === b));
      const cur = sh.querySelector('#clIconNow');
      if (cur) cur.innerHTML = icon ? edoIconSvg(icon, 56) : '<span class="cl-muted">おまかせ</span>';
    }));
    sh.querySelector('#clMeSave').addEventListener('click', async () => {
      const name = sh.querySelector('#clMeName').value.trim();
      if (!name) return toast(ERRORS.name);
      if (Object.values(S().members).some((x) => x.id !== id && x.name === name)) return toast(`「${name}」はもう登録されています。べつの名前にしてください`);
      const r = await act({ type: 'member-edit', id, name, part: sh.querySelector('#clMePart').value, icon }, '直しました');
      if (!r) return;
      if (mine && typeof settings === 'object') {
        settings.noticeName = name; // お知らせで使う名前もそろえる
        if (typeof saveSettings === 'function') saveSettings(settings);
      }
      closeSheet();
      if (!mine) openMembers();
    });
    const del = sh.querySelector('#clMeDel');
    if (del) del.addEventListener('click', () => confirmSheet(`${m.name} さんの登録を消しますか？（二重に登録したときなど）。出欠や投票の記録は「退会」と出ます。`, '消す', async () => {
      await act({ type: 'member-delete', id }, '消しました');
      openMembers();
    }));
  }
  // アイコンのえらび場（組ごとに並べる。ほかの人が使っているものは、その人の名前が出て、えらべない）
  function iconPicker(m) {
    const taken = {};
    Object.values(S().members).forEach((x) => { if (x.icon && x.id !== m.id) taken[x.icon] = x.name; });
    const btn = (ic) => {
      const who = taken[ic.id];
      return `<button type="button" class="cl-icon-pick${m.icon === ic.id ? ' on' : ''}" data-icon="${ic.id}" title="${esc(who ? `${ic.label}（${who} さん）` : ic.label)}"${who ? ' disabled' : ''}>${edoIconSvg(ic.id, 52, ic.label)}${who ? `<small>${esc(who)}</small>` : ''}</button>`;
    };
    return `<div class="cl-field"><span>アイコン</span>
      <div class="cl-icon-now"><span id="clIconNow">${m.icon ? edoIconSvg(m.icon, 56) : '<span class="cl-muted">おまかせ</span>'}</span><span class="cl-mini">好きな絵を押して「保存する」。ほかの人が使っている絵はえらべません。</span></div>
      <button type="button" class="cl-icon-pick cl-icon-auto${m.icon ? '' : ' on'}" data-icon="">おまかせ（江戸の顔）</button>
      ${EDO_ICON_SETS.map((st) => `<div class="cl-icon-set"><div class="cl-icon-h">${esc(st.label)}</div><div class="cl-icon-grid">${EDO_ICONS.filter((ic) => ic.set === st.id).map(btn).join('')}</div></div>`).join('')}
    </div>`;
  }
  function openMembers() {
    const list = Object.values(S().members).sort((a, b) => a.at - b.at);
    const sh = sheet('メンバーの一覧', `<div class="cl-menu">${list.map((m) => `<button class="cl-menu-item" data-id="${esc(m.id)}">${esc(m.name)}${m.part ? `<span class="cl-muted">　${esc(PartOrder.label(m.part))}</span>` : ''}${m.id === me() ? '<span class="cl-muted">（あなた）</span>' : ''}</button>`).join('') || '<p class="cl-muted">まだだれも登録していません</p>'}</div>
      <p class="cl-muted">たたくと、名前を直したり、二重の登録を消したりできます。</p>`);
    sh.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => editMember(b.dataset.id)));
  }

  // ---------- 小さなメニュー ----------
  function menu(title, items) {
    const sh = sheet(title, `<div class="cl-menu">${items.map((it, i) => `<button class="cl-menu-item${it.danger ? ' danger' : ''}" data-i="${i}">${esc(it.label)}</button>`).join('')}</div>`);
    sh.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => {
      const it = items[Number(b.dataset.i)];
      closeSheet();
      it.run();
    }));
  }

  // ---------- 録音をイベントに入れる（道具箱の録音から） ----------
  function attachRecording(rec) {
    if (!isMember()) {
      toast(ERRORS.member);
      setMode('home');
      return;
    }
    const evs = upcoming().concat(pastEvents().slice(0, 3));
    if (!evs.length) return toast('先にイベントを作ってください');
    const t = today();
    const sh = sheet('この練習の録音にする', `
      <label class="cl-field"><span>イベント</span><select id="clRcEv">${evs.map((e) => `<option value="${esc(e.id)}">${esc(e.title)}</option>`).join('')}</select></label>
      <label class="cl-field"><span>どの練習？</span><select id="clRcSc"></select></label>
      <label class="cl-field"><span>題名</span><input id="clRcTitle" maxlength="60" value="${esc((rec.name || '').slice(0, 60))}" placeholder="例：宝島 通し"></label>
      <p class="cl-muted">イベントのアルバムに入って、メンバーみんなが聞けるようになります。</p>
      <button class="cl-btn y wide" id="clRcGo">入れる</button>`);
    const fill = () => {
      const e = S().events[sh.querySelector('#clRcEv').value];
      const opts = e.sched.filter((s) => s.kind === 'practice').sort((a, b) => b.date.localeCompare(a.date));
      const near = opts.find((s) => s.date <= t);
      sh.querySelector('#clRcSc').innerHTML = `<option value="">（選ばない）</option>${opts.map((s) => `<option value="${esc(s.id)}"${near && near.id === s.id ? ' selected' : ''}>${esc(fmtDate(s.date))} ${esc(s.place || '')}</option>`).join('')}`;
    };
    sh.querySelector('#clRcEv').addEventListener('change', fill);
    fill();
    sh.querySelector('#clRcGo').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      if (rec.blob.size > 30 * 1024 * 1024) return toast('録音が大きすぎます（30MBまで）。短く切り取ってください');
      btn.disabled = true;
      btn.textContent = '送っています…';
      try {
        const ext = /mp4|m4a|aac/.test(rec.blob.type) ? 'm4a' : /ogg/.test(rec.blob.type) ? 'ogg' : /wav/.test(rec.blob.type) ? 'wav' : /mpeg|mp3/.test(rec.blob.type) ? 'mp3' : 'webm';
        const title = sh.querySelector('#clRcTitle').value || '練習の録音';
        const up = await ClubAPI.upload(rec.blob, `${title}.${ext}`);
        if (!up || !up.ok) throw new Error('upload');
        const r = await act({ type: 'rec-add', eventId: sh.querySelector('#clRcEv').value, sched: sh.querySelector('#clRcSc').value, title, dur: rec.duration || 0, file: up.file }, 'イベントに入れました');
        if (r) closeSheet();
      } catch (e) {
        toast('送れませんでした');
      }
      btn.disabled = false;
      btn.textContent = '入れる';
    });
  }
  // お知らせ（notice.js）から使う：イベントの札
  function eventOfNotice(id) {
    const e = Object.values(S().events).find((x) => (x.notices || []).includes(id));
    return e ? { id: e.id, title: e.title } : null;
  }
  function tagChoices() {
    return upcoming().concat(pastEvents().slice(0, 3)).map((e) => ({ id: e.id, title: e.title }));
  }
  async function tagNotice(noticeId, eventId) {
    const cur = eventOfNotice(noticeId);
    if ((cur ? cur.id : '') === (eventId || '')) return;
    await act({ type: 'notice-tag', noticeId, eventId: eventId || '' });
  }
  function openEvent(id) {
    go({ view: 'event', id });
  }
  // スレッドの名前を、メンバー登録の名前にそろえる（名前は1つ。メンバーの名前がもと）
  const myMemberName = () => (isMember() ? S().members[me()].name : '');
  function syncNoticeName() {
    const nm = myMemberName();
    if (nm && typeof settings === 'object' && settings.noticeName !== nm) {
      settings.noticeName = nm;
      if (typeof saveSettings === 'function') saveSettings(settings);
    }
  }
  // スレッドで名前を変えたとき：メンバーの名前もいっしょに変える
  async function renameMe(name) {
    if (!isMember() || name === myMemberName()) return true;
    if (Object.values(S().members).some((x) => x.id !== me() && x.name === name)) {
      toast(`「${name}」はもう登録されています。べつの名前にしてください`);
      return false;
    }
    return !!(await act({ type: 'member-edit', id: me(), name }, '名前を変えました'));
  }
  // メンバー登録の早い順の名前（顔のキャラクターを、かぶらないように割りあてる順）
  const memberNames = () => Object.values(S().members).sort((a, b) => (a.at || 0) - (b.at || 0)).map((m) => m.name);
  window.ClubUI = { attachRecording, refresh, isMember, eventOfNotice, tagChoices, tagNotice, openEvent, myName: myMemberName, renameMe, memberNames, toast, seenPosts: () => seenCm, mergeSeenPosts, loaded: () => !!(data && data.state) };

  // ---------- 残響のページ（ロゴを5回）：終わったイベントを年表に ----------
  window.renderZankyoTimeline = function () {
    const box = $('zkYears');
    if (!box) return;
    const next = upcoming()[0];
    const past = pastEvents();
    let html = '';
    if (next) {
      html += `<button class="zk-year next" data-zk-event="${esc(next.id)}"><span class="zk-year-y">${esc((next.date || '').slice(0, 4) || 'これから')} ・ これから</span><b>${esc(next.title)}</b><span class="zk-year-pg">いま作っているところ。終わったら、曲目・写真・録音がここに入ります。</span></button>`;
    }
    past.forEach((e) => {
      const posts = Object.values(S().posts).filter((p) => p.eventId === e.id).sort((a, b) => b.at - a.at);
      const photos = [];
      posts.forEach((p) => p.files.forEach((f) => { if (/^image\//.test(f.mime)) photos.push(f.id); }));
      const words = posts.find((p) => p.text);
      const prog = e.program.map((p) => (songOf(p.songId) || {}).title).filter(Boolean).concat(e.programText || []);
      html += `<button class="zk-year" data-zk-event="${esc(e.id)}">
        <span class="zk-year-y">${esc((e.date || '').slice(0, 4))}</span>
        <b>${esc(e.title.replace(/\s*\d{4}$/, ''))}</b>
        ${photos.length ? `<span class="zk-snaps">${photos.slice(0, 3).map((id) => `<span class="zk-snap"><img data-thumb="${esc(id)}" alt=""></span>`).join('')}</span>` : ''}
        ${prog.length ? `<span class="zk-year-pg">${prog.map(esc).join('<i> ・ </i>')}</span>` : ''}
        ${words ? `<span class="zk-year-msg"><b>${esc(nameOf(words.by))}</b>　${esc(words.text.slice(0, 80))}</span>` : ''}
        <span class="zk-year-chips">${photos.length ? `<i>写真 ${photos.length}</i>` : ''}${e.videos.length ? `<i>動画 ${e.videos.length}</i>` : ''}${e.recs.length ? `<i>録音 ${e.recs.length}</i>` : ''}${e.albumTitle ? '<i>アルバム</i>' : ''}${e.program.some((p) => Object.keys(p.parts).length) ? '<i>譜割</i>' : ''}</span>
      </button>`;
    });
    box.innerHTML = html || '<p class="zk-sub">まだありません</p>';
    loadThumbs(box);
  };
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-zk-event]');
    if (!b) return;
    if (typeof window.closeZankyo === 'function') window.closeZankyo();
    go({ view: 'event', id: b.dataset.zkEvent });
  });

  // ---------- たたいたときの動き（まとめて受ける） ----------
  function currentEvent() {
    return route.view === 'event' ? S().events[route.id] : null;
  }

  document.addEventListener('click', async (ev) => {
    const root = ev.target.closest('#clubHome, #clubEvents');
    if (!root) return;
    const t = ev.target;
    const e = currentEvent();

    const jump = t.closest('[data-jump]');
    if (jump) {
      const el = root.querySelector(`[data-sec="${jump.dataset.jump}"]`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const ask = t.closest('[data-ask]');
    if (ask) {
      const a = asks()[Number(ask.dataset.ask)];
      if (a) go(a.go);
      return;
    }
    const photo = t.closest('[data-photo]');
    if (photo) {
      let ids = [];
      if (photo.dataset.postPhotos) {
        const p = S().posts[photo.dataset.postPhotos];
        ids = p ? p.files.filter((f) => /^image\//.test(f.mime)).map((f) => f.id) : [];
      } else if (photo.dataset.albumPhotos) {
        Object.values(S().posts).filter((p) => p.eventId === photo.dataset.albumPhotos).sort((a, b) => b.at - a.at).forEach((p) => p.files.forEach((f) => { if (/^image\//.test(f.mime)) ids.push(f.id); }));
      }
      openPhotos(ids, Number(photo.dataset.i) || 0);
      return;
    }
    const file = t.closest('[data-file]');
    if (file) return openFile(file.dataset.file, file.dataset.name);
    const song = t.closest('[data-song]:not([data-act])');
    if (song) return openSong(song.dataset.song);
    const goEv = t.closest('[data-go-event]');
    const actEl = t.closest('[data-act]');
    if (goEv && !actEl) return go({ view: 'event', id: goEv.dataset.goEvent });
    if (!actEl) return;
    const a = actEl.dataset.act;
    const postEl = actEl.closest('[data-post]');
    const post = postEl ? S().posts[postEl.dataset.post] : null;

    switch (a) {
      case 'register': {
        const name = $('clRegName').value.trim();
        if (!name) return toast(ERRORS.name);
        if (!ClubAPI.reader()) return toast('この端末の番号がまだありません。一度アプリを開き直してください');
        const r = await act({ type: 'member-register', name, part: $('clRegPart').value }, `${name} さん、ようこそ！`);
        if (r && typeof settings === 'object' && !settings.noticeName) {
          settings.noticeName = name;
          if (typeof saveSettings === 'function') saveSettings(settings);
        }
        if (r && window.keepRegistered) keepRegistered(); // 前の読んだ印と設定を戻す
        break;
      }
      case 'new-comments': {
        const p = postsWithNewComments()[0];
        if (!p) { updateCmBand(); break; }
        const shown = Object.values(S().posts).filter((x) => !x.archived).sort((x, y) => y.at - x.at).slice(0, 8);
        if (!shown.includes(p)) { route.morePosts = true; render(); }
        showPost(p.id);
        break;
      }
      case 'post-new': return composePost(e ? e.id : '');
      case 'more-posts': route.morePosts = true; return render();
      case 'like': if (post) act({ type: 'post-like', id: post.id, on: !post.likes.includes(me()) }); break;
      case 'comments': {
        const box = postEl.querySelector('.cl-comments');
        box.hidden = !box.hidden;
        if (box.hidden) openComments.delete(post.id);
        else { openComments.add(post.id); markPostSeen(post); const i = box.querySelector('textarea'); if (i) { growBox(i); i.focus(); } }
        break;
      }
      case 'comment': {
        const inp = postEl.querySelector('.cl-comment-in textarea');
        if (!inp.value.trim()) return;
        const id = post.id;
        openComments.add(id);
        const r = await act({ type: 'post-comment', id, text: inp.value });
        if (r) { delete drafts[id]; saveDrafts(); const t2 = document.querySelector(`[data-post="${id}"] .cl-comment-in textarea`); if (t2) { t2.value = ''; growBox(t2); } }
        if (r) { const box = document.querySelector(`[data-post="${id}"] .cl-comments`); if (box) box.hidden = false; }
        break;
      }
      case 'comment-del': confirmSheet('このコメントを消しますか？', '消す', () => act({ type: 'post-comment-delete', id: post.id, commentId: actEl.dataset.id })); break;
      case 'post-del': {
        if (!post) break;
        const items = [
          post.archived
            ? { label: 'もどす（みんなの投稿に出す）', run: () => act({ type: 'post-archive', id: post.id, on: false }, 'もどしました') }
            : { label: 'しまう（用が済んだので一覧から外す）', run: () => act({ type: 'post-archive', id: post.id, on: true }, 'しまいました。いちばん下の「しまった投稿」で見られます') },
          { label: '消す', danger: true, run: () => confirmSheet('この投稿を消しますか？（もどせません）', '消す', () => act({ type: 'post-delete', id: post.id }, '消しました')) },
        ];
        menu('この投稿', items);
        break;
      }
      case 'archived-open': route.archived = true; render(); { const h = document.querySelector('#clubHome .cl-home-side'); if (h) h.scrollIntoView({ block: 'start' }); } break;
      case 'archived-close': route.archived = false; return render();
      case 'event-new': return editEvent(null);
      case 'event-edit': return editEvent(e);
      case 'tab-next': eventsTab = 'next'; return render();
      case 'tab-past': eventsTab = 'past'; return render();
      case 'songs': return go({ view: 'songs' });
      case 'back': return go({ view: 'events' });
      case 'genten': return go({ view: 'genten' });
      case 'newyear': return newYearHop();
      case 'back-past': return go({ view: 'home' });
      case 'back-event': return go({ view: 'event', id: route.pick });
      case 'song-filter': songFilter = actEl.dataset.v; return render();
      case 'song-new': return editSong(null);
      case 'attend': act({ type: 'attend', eventId: e.id, value: e.attend[me()] === actEl.dataset.v && actEl.classList.contains('cl-pill') ? '' : actEl.dataset.v }, { yes: '「出る」にしました', no: '「出ない」にしました', maybe: '「まだわからない」にしました' }[actEl.dataset.v]); break;
      case 'cand-add': return go({ view: 'songs', pick: e.id });
      case 'vote': {
        const c = e.cands.find((x) => x.id === rid(actEl.closest('[data-cand]').dataset.cand));
        act({ type: 'vote', eventId: e.id, id: c.id, on: !c.votes.includes(me()) });
        break;
      }
      case 'cands-close':
        return confirmSheet('曲えらびを終えますか？イベントの画面から「曲えらび」がなくなり、みんなに知らせます。候補や 👍 は消えないので、「曲目・譜割」のいちばん下から、いつでももう一度ひらけます。', '終える', () => act({ type: 'cands-close', eventId: e.id, on: true }, '曲えらびを終えました'));
      case 'cands-reopen':
        return act({ type: 'cands-close', eventId: e.id, on: false }, '曲えらびをもう一度ひらきました');
      case 'cand-menu': {
        const c = e.cands.find((x) => x.id === rid(actEl.closest('[data-cand]').dataset.cand));
        const s = songOf(c.songId) || {};
        const items = [
          { label: '曲のくわしいこと・楽譜', run: () => openSong(c.songId) },
        ];
        // 「決定」はタカシだけ（ほかの人がまちがえて押さないように）
        if (isOwner()) items.unshift({ label: c.decided ? '「決定」を取り消す' : 'この曲で決定（みんなに知らせます）', run: () => act({ type: 'decide', eventId: e.id, id: c.id, on: !c.decided }, c.decided ? '取り消しました' : '決定しました。曲目に入れました') });
        if (c.by === me() || isOwner() || e.by === me()) items.push({ label: '候補から外す', danger: true, run: () => act({ type: 'cand-delete', eventId: e.id, id: c.id }, '外しました') });
        return menu(s.title || '曲', items);
      }
      case 'poll-ans': {
        const p = e.polls.find((x) => x.id === rid(actEl.closest('[data-poll]').dataset.poll));
        const ans = Object.assign({}, p.answers[me()] || {});
        ans[actEl.dataset.i] = actEl.dataset.v;
        act({ type: 'poll-answer', eventId: e.id, pollId: p.id, answers: ans });
        break;
      }
      case 'poll-note': {
        const box = actEl.closest('[data-poll]');
        const p = e.polls.find((x) => x.id === box.dataset.poll);
        act({ type: 'poll-answer', eventId: e.id, pollId: p.id, answers: p.answers[me()] || {}, note: box.querySelector('.cl-poll-note').value }, 'ひとことを送りました');
        break;
      }
      case 'poll-decide': return decidePoll(e, e.polls.find((x) => x.id === rid(actEl.closest('[data-poll]').dataset.poll)));
      case 'poll-new': return newPoll(e);
      case 'poll-menu': {
        const p = e.polls.find((x) => x.id === rid(actEl.closest('[data-poll]').dataset.poll));
        const items = [];
        if (!p.decided && isMember()) items.push({ label: '日にちを決める', run: () => decidePoll(e, p) });
        if (!p.decided && (p.by === me() || isOwner() || e.by === me())) items.push({ label: '候補の日・場所・しめきりを直す', run: () => newPoll(e, p) });
        if (p.by === me() || isOwner() || e.by === me()) items.push({ label: 'この日程調整を消す', danger: true, run: () => act({ type: 'poll-delete', eventId: e.id, pollId: p.id }, '消しました') });
        return items.length ? menu(p.title, items) : null;
      }
      case 'sched-new': return editSched(e, null);
      case 'sched-menu': return editSched(e, e.sched.find((x) => x.id === rid(actEl.closest('[data-sched]').dataset.sched)));
      case 'prog-up':
      case 'prog-down': {
        const id = actEl.closest('[data-prog]').dataset.prog;
        const ids = e.program.map((p) => p.songId);
        const i = ids.indexOf(id);
        const j = a === 'prog-up' ? i - 1 : i + 1;
        if (j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        act({ type: 'program-order', eventId: e.id, songIds: ids });
        break;
      }
      case 'prog-add': return go({ view: 'songs', pick: e.id });
      case 'part': return editPart(e, actEl.dataset.song, actEl.dataset.member);
      case 'money-new': return editMoney(e, null);
      case 'money-menu': {
        const x = e.money.find((m) => m.id === rid(actEl.closest('[data-money]').dataset.money));
        return menu(x.title, [
          { label: '直す', run: () => editMoney(e, x) },
          { label: '消す', danger: true, run: () => confirmSheet(`「${x.title}」の記録を消しますか？`, '消す', () => act({ type: 'money-delete', eventId: e.id, id: x.id }, '消しました')) },
        ]);
      }
      case 'paid': {
        const x = e.money.find((m) => m.id === rid(actEl.closest('[data-money]').dataset.money));
        const k = actEl.dataset.member;
        act({ type: 'money-paid', eventId: e.id, id: x.id, member: k, on: !x.paid[k] }, x.paid[k] ? '「まだ」にもどしました' : `${nameOf(k)} さんから受け取りました`);
        break;
      }
      case 'rec-play': {
        const box = actEl.closest('[data-rec]');
        const r = e.recs.find((x) => x.id === box.dataset.rec);
        const audio = box.querySelector('audio');
        actEl.textContent = '…';
        try {
          const b = await ClubAPI.file(r.file.id, false);
          audio.src = URL.createObjectURL(b);
          audio.hidden = false;
          actEl.hidden = true;
          audio.play().catch(() => {});
        } catch (err) {
          actEl.textContent = '▶';
          toast('録音を読みこめませんでした');
        }
        break;
      }
      case 'rec-del': {
        const r = e.recs.find((x) => x.id === rid(actEl.closest('[data-rec]').dataset.rec));
        confirmSheet(`「${r.title}」を外しますか？`, '外す', () => act({ type: 'rec-delete', eventId: e.id, id: r.id }, '外しました'));
        break;
      }
      case 'me-edit': return editMember(me());
      case 'members': return openMembers();
      case 'share-app': {
        const b = $('openShare');
        if (b) b.click();
        break;
      }
      case 'contact': {
        const c = window.ZANKYO_CONTACT || { name: 'タカシ', sms: '', mail: '' };
        const who = (typeof settings === 'object' && settings.noticeName) ? `（${settings.noticeName}）` : '';
        const tel = c.sms.replace(/^(\d{3})(\d{4})(\d{4})$/, '$1-$2-$3');
        sheet(`${c.name}に連絡`, `<div class="cl-contact">
          <p>SMS（ショートメッセージ）か、メールでどうぞ。SMS は、スマホが対応していれば自動で RCS になります。</p>
          <a class="cl-btn y wide" href="sms:${esc(c.sms)}">💬 SMS で送る</a><p class="cl-mini cl-center">${esc(tel)}</p>
          <a class="cl-btn o wide" href="mailto:${esc(c.mail)}?subject=${encodeURIComponent('【残響】' + who)}">✉️ メールで送る</a><p class="cl-mini cl-center">${esc(c.mail)}</p>
          <p class="cl-mini">みんなに関わる話は、スレッドに書くとみんなに届きます。</p></div>`);
        break;
      }
      case 'devlog': {
        const sh = sheet('開発きろく', '<p class="cl-mini">残響ノオトを、いつ・どう直したかの記録です。「こうしてほしい」は、スレッドかタカシにどうぞ。</p><div class="notice-dev" id="devlogList"></div>');
        if (window.renderDevlog) window.renderDevlog(sh.querySelector('#devlogList'));
        break;
      }
      case 'open-notice': {
        // そのスレッドを開く
        if (actEl.dataset.id && window.openThreadById) window.openThreadById(actEl.dataset.id);
        else {
          const b = $('openNotice');
          if (b) b.click();
        }
        break;
      }
      case 'old-album':
        if (typeof window.openZankyoAlbum === 'function') window.openZankyoAlbum(e.albumTitle || '', e.albumId || '');
        break;
      default:
    }
  });

  // ---------- はじめ ----------
  // 通知から投稿を開く：イベントの投稿ならそのイベント、ほかはホーム。その投稿まで動かして光らせる
  function openPost(id) {
    const p = S().posts && S().posts[idMap[id] || id];
    if (p && p.eventId) go({ view: 'event', id: p.eventId });
    else setMode('home');
    showPost(id);
  }
  function showPost(id, tries) {
    const pid = idMap[id] || id;
    const el = document.querySelector(`[data-post="${CSS.escape(pid)}"]`);
    if (!el) {
      if ((tries || 0) < 10) setTimeout(() => showPost(id, (tries || 0) + 1), 300); // 読みこみ待ち
      return;
    }
    if (el.classList.contains('cl-flash')) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    openComments.add(pid);
    const box = el.querySelector('.cl-comments');
    if (box) box.hidden = false;
    markPostSeen(S().posts[pid]);
    el.classList.add('cl-flash');
    setTimeout(() => el.classList.remove('cl-flash'), 2400);
  }

  function init() {
    // 前に送りきれなかった操作があれば、画面に重ねて出し、送り直す
    if (outbox.length) data = overlayOutbox(data);
    // お知らせが開いているあいだは、下のタブの「お知らせ」を選んだ形にする
    const nv = $('noticeView');
    if (nv) {
      new MutationObserver(() => {
        const open = !nv.hidden;
        document.body.classList.toggle('notice-open', open);
        document.querySelectorAll('.mtab').forEach((b) => b.classList.toggle('active', open ? b.dataset.mode === 'notice' : b.dataset.mode === document.body.dataset.mode));
      }).observe(nv, { attributes: true, attributeFilter: ['hidden'] });
    }
    // 下のタブ
    document.querySelectorAll('.mtab').forEach((b) => b.addEventListener('click', () => {
      const m = b.dataset.mode;
      if (m !== 'notice' && noticeOpen() && m === document.body.dataset.mode) {
        const c = $('closeNotice');
        if (c) c.click();
        return;
      }
      if (m === 'event' && document.body.dataset.mode === 'event' && route.view !== 'events') {
        go({ view: 'events' });
        return;
      }
      setMode(m);
    }));
    const params = new URLSearchParams(location.search);
    const startTools = window.startInTools || params.has('tab') || params.has('watch') || params.has('room');
    // 通知から開いて、もうスレッドが出ているとき（notice.js の ?notice=1）は、閉じずにその下でホームを用意する
    setMode(startTools ? 'tools' : 'home', undefined, true);
    // #event=<id>（そのイベントを開く）・#events・#songs で、決まった画面から開ける（通知のリンクなど）
    if (ClubAPI.mock && location.hash === '#zankyo') setTimeout(() => window.openZankyo && window.openZankyo(), 300); // お試しモードで見た目を確かめる用
    const h = /^#(event=([\w-]+)|post=([\w-]+)|home|events|past|songs|genten)$/.exec(location.hash);
    if (h && !startTools) {
      if (h[2]) go({ view: 'event', id: h[2] });
      else if (h[3]) openPost(h[3]);
      else if (h[1] === 'home') history.replaceState({ club: route }, '', location.pathname + location.search);
      else if (h[1] === 'songs') go({ view: 'songs' });
      else if (h[1] === 'genten') go({ view: 'genten' });
      else {
        eventsTab = h[1] === 'past' ? 'past' : 'next';
        go({ view: 'events' });
      }
    }
    if (outbox.length) flush();
    else refresh();
    // 通知が届いたら読み直す。イベントの通知を押したら、そのイベントを開く（sw.js）
    if (navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('message', (ev) => {
        const m = ev.data || {};
        if (m.type === 'notice-new') refresh();
        if (m.type === 'club-open') {
          const k = /^#event=([\w-]+)$/.exec(m.hash || '');
          if (k) go({ view: 'event', id: k[1] });
          refresh();
        }
        // 通知を押したとき（sw.js）：その通知の画面を出す。お知らせ・スレッドは notice.js が開く
        if (m.type === 'open-link') {
          if (new URLSearchParams(m.search || '').get('notice')) return;
          if (noticeOpen()) {
            const c = $('closeNotice');
            if (c) c.click();
          }
          const ev = /^#event=([\w-]+)$/.exec(m.hash || '');
          const po = /^#post=([\w-]+)$/.exec(m.hash || '');
          if (ev) go({ view: 'event', id: ev[1] });
          else if (po) openPost(po[1]);
          else setMode('home');
          refresh().then(() => { if (po) showPost(po[1]); });
        }
      });
    }
    // 開き直したとき・通知から戻ったときに読み直す
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && document.body.dataset.mode !== 'tools') refresh();
    });
    setInterval(() => {
      if (document.visibilityState === 'visible' && document.body.dataset.mode !== 'tools' && !$('clSheet')) refresh();
    }, 60000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

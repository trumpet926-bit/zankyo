// 残響の運営（イベント・曲目リスト・投稿）の中心の決まりごと
// ・この同じコードを、受け取り口（Google Apps Script）にも貼る。サーバーでもアプリ（お試しモード）でも同じ動きになる
// ・データ全体（state）に「操作（op）」を1つずつ当てていく。だれが何をしてよいかもここで決める
// ・画面のことは書かない（club.js）

/* eslint-disable no-unused-vars */
var ClubCore = (function () {
  'use strict';

  var LIMIT = { title: 60, text: 2000, name: 20, short: 120, list: 400 };

  function str(v, max) {
    return String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, max || LIMIT.short);
  }
  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }
  function yen(v) {
    return Math.max(0, Math.min(10000000, Math.round(num(v))));
  }
  function validDate(d) {
    return /^\d{4}(-\d{2}-\d{2})?$/.test(String(d || ''));
  }
  function validTime(t) {
    return t === '' || /^\d{1,2}:\d{2}$/.test(String(t || ''));
  }
  function arr(v) {
    return Array.isArray(v) ? v : [];
  }
  function obj(v) {
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  function findById(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function removeById(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        list.splice(i, 1);
        return true;
      }
    }
    return false;
  }
  function toggleIn(list, id, on) {
    var i = list.indexOf(id);
    if (on && i < 0) list.push(id);
    if (!on && i >= 0) list.splice(i, 1);
  }

  function emptyState() {
    return { v: 1, members: {}, songs: {}, events: {}, posts: {} };
  }

  function newEvent(id, by, now) {
    return {
      id: id, title: '', kind: 'concert', date: '', time: '', place: '', note: '', by: by, at: now,
      albumTitle: '', albumId: '', videos: [], attend: {}, cands: [], polls: [], sched: [],
      program: [], money: [], recs: [], names: [],
    };
  }

  // 今日の日付（日本時間）'YYYY-MM-DD'
  function today(now) {
    var d = new Date(num(now) + 9 * 3600000);
    return d.toISOString().slice(0, 10);
  }

  // 終わったイベント（本番の日が過ぎた）か。年だけのものは、その年が終わるまで「これから」
  function isPast(e, now) {
    if (e.done) return true; // 終わったものとして入れた過去の本番
    var d = String(e.date || '');
    if (!d) return false;
    var t = today(now);
    if (d.length === 4) return d < t.slice(0, 4);
    return d < t;
  }

  // メンバーの名前（いなくなった人や、名前だけの記録 n:名前 も出せるように）
  function memberName(state, id) {
    if (!id) return '';
    if (String(id).indexOf('n:') === 0) return String(id).slice(2);
    var m = state.members[id];
    return m ? m.name : '（退会）';
  }

  function memberByDevice(state, reader) {
    if (!reader) return null;
    var ids = Object.keys(state.members);
    for (var i = 0; i < ids.length; i++) {
      var m = state.members[ids[i]];
      if (arr(m.devices).indexOf(reader) >= 0) return m;
    }
    return null;
  }

  // 均等割り：合計を人数で割り、端数は先頭の人から1円ずつ足す（合計がぴったりになる）
  function evenShares(total, ids) {
    var out = {};
    if (!ids.length) return out;
    var base = Math.floor(total / ids.length);
    var rest = total - base * ids.length;
    ids.forEach(function (id, i) {
      out[id] = base + (i < rest ? 1 : 0);
    });
    return out;
  }

  function cleanShares(v, total) {
    var out = {};
    var keys = Object.keys(obj(v)).slice(0, 60);
    keys.forEach(function (k) {
      out[k] = yen(v[k]);
    });
    return out;
  }

  // ---------- 操作 ----------
  // actor = { member: メンバーの id（登録した人）, owner: 持ち主（タカシ）か, reader: 端末 }
  // 戻り値：{ ok, error?, id?, notify?: { title, body } }
  // 同じ操作を二度当てない：アプリは操作ごとに番号（cid）をつけて送る。電波が切れて送り直したときや、
  // 返事が届かないうちにアプリが閉じて、次に開いたとき送り直したときも、2つにならない
  var DONE_KEEP = 14 * 86400000;
  function apply(state, op, actor, now, newId) {
    op = obj(op);
    var cid = str(op.cid, 40);
    if (!state.done || typeof state.done !== 'object') state.done = {};
    if (cid && state.done[cid]) return { ok: true, id: state.done[cid].id || undefined, dup: true };
    var r = applyOp(state, op, actor, now, newId);
    if (cid && r.ok) {
      state.done[cid] = { id: r.id || '', at: now };
      Object.keys(state.done).forEach(function (k) {
        if (!(now - num(state.done[k].at) < DONE_KEEP)) delete state.done[k];
      });
    }
    return r;
  }

  // 曲名をくらべるときの形（空白・全角半角・大文字小文字のちがいは同じとみなす）
  function titleKey(t) {
    return String(t || '').replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\s　・･!！?？、。,.]/g, '').toLowerCase();
  }
  function songByTitle(state, t) {
    var k = titleKey(t);
    if (!k) return null;
    var ids = Object.keys(state.songs);
    for (var i = 0; i < ids.length; i++) if (titleKey(state.songs[ids[i]].title) === k) return state.songs[ids[i]];
    return null;
  }

  function applyOp(state, op, actor, now, newId) {
    actor = obj(actor);
    var type = String(op.type || '');
    var me = actor.member || '';
    var owner = !!actor.owner;
    var isMember = !!(me && state.members[me]);
    var fail = function (e) { return { ok: false, error: e }; };
    var who = isMember ? state.members[me].name : (owner ? 'タカシ' : '');

    // メンバー登録（だれでも。同じ名前の人がいれば、その人としてこの端末を足す）
    if (type === 'member-register') {
      var name = str(op.name, LIMIT.name);
      if (!name) return fail('name');
      if (!actor.reader) return fail('reader');
      var found = null;
      Object.keys(state.members).forEach(function (id) {
        if (state.members[id].name === name) found = state.members[id];
      });
      // ほかの人として登録していた端末は外す
      Object.keys(state.members).forEach(function (id) {
        var m = state.members[id];
        if (m !== found) toggleIn(m.devices, actor.reader, false);
      });
      if (found) {
        toggleIn(found.devices, actor.reader, true);
        if (op.part) found.part = str(op.part, LIMIT.name);
        return { ok: true, id: found.id };
      }
      var mid = newId();
      state.members[mid] = { id: mid, name: name, part: str(op.part, LIMIT.name), at: now, devices: [actor.reader] };
      return { ok: true, id: mid, notify: { title: '残響に ' + name + ' さんが登録しました', body: 'メンバーがそろってきました' } };
    }
    if (type === 'member-edit') {
      var target = state.members[op.id];
      if (!target) return fail('gone');
      if (!(owner || op.id === me)) return fail('perm');
      if (op.name != null) {
        var nn = str(op.name, LIMIT.name);
        if (nn) target.name = nn;
      }
      if (op.part != null) target.part = str(op.part, LIMIT.name);
      // 自分でえらんだアイコン（'edo-01' のような絵の番号。空ならおまかせの顔）
      if (op.icon != null) target.icon = /^[a-z0-9]{1,12}-\d{2}$/.test(String(op.icon)) ? String(op.icon) : '';
      return { ok: true };
    }
    if (type === 'member-delete') {
      if (!owner) return fail('perm');
      delete state.members[op.id];
      return { ok: true };
    }

    if (!isMember && !owner) return fail('member');

    // ---------- 曲目リスト ----------
    if (type === 'song-add' || type === 'song-edit') {
      var s;
      if (type === 'song-add') {
        var t = str(op.title, LIMIT.title);
        if (!t) return fail('title');
        // 同じ曲名がもうあるときは足さない（編成ちがいは、その曲の「編成を足す」で）
        var same = songByTitle(state, t);
        if (same) return { ok: false, error: 'dup-song', id: same.id };
        s = { id: newId(), title: t, yomi: '', arrs: [], want: true, note: '', url: '', files: [], by: me, at: now };
        state.songs[s.id] = s;
      } else {
        s = state.songs[op.id];
        if (!s) return fail('gone');
        if (op.title != null && str(op.title, LIMIT.title)) s.title = str(op.title, LIMIT.title);
      }
      if (op.yomi != null) s.yomi = str(op.yomi, LIMIT.title);
      if (op.note != null) s.note = str(op.note, 500);
      if (op.url != null) s.url = /^https?:\/\//.test(String(op.url)) ? str(op.url, 400) : '';
      if (op.arrs != null) {
        s.arrs = arr(op.arrs).slice(0, 8).map(function (a, i) {
          a = obj(a);
          return { id: str(a.id, 20) || ('a' + (i + 1) + '_' + now.toString(36)), name: str(a.name, 60), score: !!a.score, dur: /^\d{1,2}:\d{2}$/.test(String(a.dur || '')) ? String(a.dur) : '' };
        });
      }
      if (!s.arrs.length) s.arrs.push({ id: 'a1', name: '', score: false, dur: '' });
      s.want = !s.arrs.some(function (a) { return a.score; });
      return { ok: true, id: s.id };
    }
    if (type === 'song-delete') {
      var sd = state.songs[op.id];
      if (!sd) return { ok: true };
      if (!(owner || sd.by === me)) return fail('perm');
      delete state.songs[op.id];
      return { ok: true };
    }
    // 楽譜・音源を曲に付ける（ファイルは先に送っておく）
    if (type === 'song-file-add') {
      var sf = state.songs[op.songId];
      if (!sf) return fail('gone');
      var f = obj(op.file);
      if (!f.id) return fail('file');
      sf.files.push({ id: str(f.id, 80), name: str(f.name, 80), mime: str(f.mime, 80), arr: str(op.arr, 20), part: str(op.part, 30), by: me, at: now });
      return { ok: true };
    }
    if (type === 'song-file-delete') {
      var sfd = state.songs[op.songId];
      if (!sfd) return { ok: true };
      var file = findById(sfd.files, op.fileId);
      if (!file) return { ok: true };
      if (!(owner || file.by === me)) return fail('perm');
      removeById(sfd.files, op.fileId);
      return { ok: true, trash: [file.id] };
    }

    // ---------- 投稿（ホーム・アルバム） ----------
    if (type === 'post-create') {
      var text = str(op.text, LIMIT.text);
      var files = arr(op.files).slice(0, 10).map(function (x) {
        x = obj(x);
        return { id: str(x.id, 80), name: str(x.name, 80), mime: str(x.mime, 80) };
      }).filter(function (x) { return x.id; });
      if (!text && !files.length) return fail('empty');
      var ev = op.eventId ? state.events[op.eventId] : null;
      var pid = newId();
      state.posts[pid] = { id: pid, eventId: ev ? ev.id : '', by: me, at: now, text: text, files: files, likes: [], comments: [] };
      return { ok: true, id: pid, notify: { title: who + ' さんの投稿' + (ev ? '（' + ev.title + '）' : ''), body: text || '写真を投稿しました' } };
    }
    if (type === 'post-delete') {
      var pd = state.posts[op.id];
      if (!pd) return { ok: true };
      if (!(owner || pd.by === me)) return fail('perm');
      delete state.posts[op.id];
      return { ok: true, trash: pd.files.map(function (x) { return x.id; }) };
    }
    // 用が済んだ投稿を「しまう」（ホームの一覧から外す。もどせる）。本人と持ち主だけ
    if (type === 'post-archive') {
      var par = state.posts[op.id];
      if (!par) return fail('gone');
      if (!(owner || par.by === me)) return fail('perm');
      if (op.on) par.archived = now;
      else delete par.archived;
      return { ok: true };
    }
    if (type === 'post-like') {
      var pl = state.posts[op.id];
      if (!pl) return fail('gone');
      toggleIn(pl.likes, me, !!op.on);
      return { ok: true };
    }
    if (type === 'post-comment') {
      var pc = state.posts[op.id];
      if (!pc) return fail('gone');
      var ct = str(op.text, 500);
      if (!ct) return fail('empty');
      pc.comments.push({ id: newId(), by: me, at: now, text: ct });
      return { ok: true, notify: { title: who + ' さんのコメント', body: ct } };
    }
    if (type === 'post-comment-delete') {
      var pcd = state.posts[op.id];
      if (!pcd) return { ok: true };
      var c = findById(pcd.comments, op.commentId);
      if (c && !(owner || c.by === me)) return fail('perm');
      removeById(pcd.comments, op.commentId);
      return { ok: true };
    }

    // ---------- イベント ----------
    if (type === 'event-create') {
      var title = str(op.title, LIMIT.title);
      if (!title) return fail('title');
      if (op.date && !validDate(op.date)) return fail('date');
      var e = newEvent(newId(), me, now);
      e.title = title;
      e.kind = op.kind === 'other' ? 'other' : 'concert';
      e.date = op.date ? String(op.date) : '';
      e.time = validTime(op.time || '') ? String(op.time || '') : '';
      e.place = str(op.place, LIMIT.short);
      e.note = str(op.note, LIMIT.text);
      e.deadline = op.deadline && validDate(op.deadline) ? String(op.deadline) : '';
      if (me) e.attend[me] = 'yes';
      state.events[e.id] = e;
      return { ok: true, id: e.id, notify: { title: '新しいイベント：' + title, body: '出る／出ないを答えてください' + (e.date ? '（本番 ' + e.date + '）' : '') } };
    }

    // お知らせに「どのイベントの話か」の札を付ける（eventId が空なら外す）
    if (type === 'notice-tag') {
      var nid = str(op.noticeId, 40);
      if (!nid) return fail('gone');
      Object.keys(state.events).forEach(function (k) {
        var ev2 = state.events[k];
        if (ev2.notices) toggleIn(ev2.notices, nid, false);
      });
      if (op.eventId) {
        var te = state.events[op.eventId];
        if (!te) return fail('gone');
        if (!te.notices) te.notices = [];
        te.notices.push(nid);
      }
      return { ok: true };
    }

    var E = state.events[op.eventId];
    if (!E) return fail('gone');
    var canManage = owner || E.by === me;

    if (type === 'event-edit') {
      if (!canManage) return fail('perm');
      if (op.title != null && str(op.title, LIMIT.title)) E.title = str(op.title, LIMIT.title);
      if (op.date != null) {
        if (op.date && !validDate(op.date)) return fail('date');
        E.date = String(op.date || '');
      }
      if (op.time != null && validTime(op.time)) E.time = String(op.time);
      if (op.place != null) E.place = str(op.place, LIMIT.short);
      if (op.note != null) E.note = str(op.note, LIMIT.text);
      if (op.deadline != null) E.deadline = op.deadline && validDate(op.deadline) ? String(op.deadline) : '';
      if (op.kind != null) E.kind = op.kind === 'other' ? 'other' : 'concert';
      if (op.gather != null) E.gather = validTime(op.gather) ? String(op.gather) : '';
      return { ok: true, notify: { title: E.title + '：内容が変わりました', body: [E.date, E.time, E.place].filter(Boolean).join(' ') } };
    }
    if (type === 'event-delete') {
      if (!canManage) return fail('perm');
      delete state.events[E.id];
      return { ok: true };
    }
    if (type === 'event-album') {
      if (!owner) return fail('perm');
      E.albumId = str(op.albumId, 80);
      return { ok: true };
    }

    // 出る／出ない
    if (type === 'attend') {
      var v = op.value === 'yes' || op.value === 'no' || op.value === 'maybe' ? op.value : '';
      if (v) E.attend[me] = v;
      else delete E.attend[me];
      return { ok: true };
    }

    // 曲えらび
    if (type === 'cand-add') {
      var song = state.songs[op.songId];
      if (!song) return fail('gone');
      var already = E.cands.filter(function (x) { return x.songId === song.id; })[0];
      if (already) {
        toggleIn(already.votes, me, true);
        return { ok: true, id: already.id };
      }
      var cand = { id: newId(), songId: song.id, arr: str(op.arr, 20), by: me, at: now, votes: [me], decided: false, note: str(op.note, 300) };
      E.cands.push(cand);
      return { ok: true, id: cand.id, notify: { title: E.title + '：曲が出ました', body: song.title + '（' + who + '）' } };
    }
    if (type === 'cand-delete') {
      var cd = findById(E.cands, op.id);
      if (!cd) return { ok: true };
      if (!(canManage || cd.by === me)) return fail('perm');
      removeById(E.cands, op.id);
      return { ok: true };
    }
    if (type === 'vote') {
      var cv = findById(E.cands, op.id);
      if (!cv) return fail('gone');
      toggleIn(cv.votes, me, !!op.on);
      return { ok: true };
    }
    if (type === 'decide') {
      if (!owner) return fail('perm'); // 「決定」はタカシだけ（まちがえて押さないように）
      var cdc = findById(E.cands, op.id);
      if (!cdc) return fail('gone');
      cdc.decided = !!op.on;
      if (cdc.decided) {
        var inProgram = E.program.some(function (p) { return p.songId === cdc.songId; });
        if (!inProgram) E.program.push({ songId: cdc.songId, arr: cdc.arr, parts: {} });
      } else {
        E.program = E.program.filter(function (p) { return p.songId !== cdc.songId; });
      }
      var sname = state.songs[cdc.songId] ? state.songs[cdc.songId].title : '曲';
      return { ok: true, notify: cdc.decided ? { title: E.title + '：曲が決まりました', body: sname + '（' + who + ' さんが決定）' } : null };
    }
    // 曲えらびを終える（イベントの画面から「曲えらび」をしまう。候補と票は残るので、もう一度ひらける）
    if (type === 'cands-close') {
      if (op.on) {
        E.candsClosed = now;
        var picked = E.program.map(function (p) { return state.songs[p.songId] ? state.songs[p.songId].title : ''; }).filter(Boolean);
        return { ok: true, notify: { title: E.title + '：曲えらびが終わりました', body: picked.length ? '曲目：' + picked.join('、') : '曲目・譜割を見てください' } };
      }
      delete E.candsClosed;
      return { ok: true, notify: { title: E.title + '：曲えらびをもう一度ひらきました', body: '👍 や曲を出すのが、またできます' } };
    }

    // 日程調整（調整さんのように ○△×）
    if (type === 'poll-create') {
      var dates = arr(op.dates).map(function (d) { return str(d, 40); }).filter(Boolean).slice(0, 20);
      if (!dates.length) return fail('dates');
      var poll = {
        id: newId(), title: str(op.title, LIMIT.title) || '日程', kind: ['practice', 'party', 'concert', 'other'].indexOf(op.kind) >= 0 ? op.kind : 'practice',
        dates: dates, answers: {}, notes: {}, decided: null, by: me, at: now, place: str(op.place, LIMIT.short), deadline: op.deadline && validDate(op.deadline) ? String(op.deadline) : '',
      };
      E.polls.push(poll);
      return { ok: true, id: poll.id, notify: { title: E.title + '：' + poll.title + 'の日程調整', body: '○△× で答えてください' } };
    }
    if (type === 'poll-answer') {
      var pa = findById(E.polls, op.pollId);
      if (!pa) return fail('gone');
      var ans = {};
      pa.dates.forEach(function (d, i) {
        var a = obj(op.answers)[i];
        if (a === 'o' || a === 's' || a === 'x') ans[i] = a;
      });
      pa.answers[me] = ans;
      if (op.note != null) pa.notes[me] = str(op.note, 200);
      return { ok: true };
    }
    if (type === 'poll-decide') {
      var pdc = findById(E.polls, op.pollId);
      if (!pdc) return fail('gone');
      var idx = num(op.index);
      if (!(idx >= 0 && idx < pdc.dates.length)) return fail('index');
      var date = /^\d{4}-\d{2}-\d{2}/.exec(pdc.dates[idx]);
      var time = /(\d{1,2}:\d{2})/.exec(pdc.dates[idx]);
      pdc.decided = { index: idx, by: me, at: now };
      var item = { id: newId(), kind: pdc.kind, date: date ? date[0] : '', time: time ? time[1] : '', end: '', place: str(op.place, LIMIT.short) || pdc.place, note: pdc.title, poll: pdc.id };
      if (pdc.kind === 'concert' && item.date) E.date = item.date;
      else E.sched.push(item);
      return { ok: true, notify: { title: E.title + '：' + pdc.title + 'が決まりました', body: pdc.dates[idx] + (item.place ? '　' + item.place : '') } };
    }
    // 決める前なら、候補の日・題・場所・しめきりを直せる（同じ候補の答えはそのまま残す）
    if (type === 'poll-edit') {
      var ped = findById(E.polls, op.pollId);
      if (!ped) return fail('gone');
      if (ped.decided) return fail('decided');
      if (!(canManage || ped.by === me)) return fail('perm');
      var nd = arr(op.dates).map(function (d) { return str(d, 40); }).filter(Boolean).slice(0, 20);
      if (!nd.length) return fail('dates');
      var oldDates = ped.dates;
      var added = nd.filter(function (d) { return oldDates.indexOf(d) < 0; });
      var moveAns = function (a) {
        var na = {};
        nd.forEach(function (d, i) { var j = oldDates.indexOf(d); if (j >= 0 && a[j]) na[i] = a[j]; });
        return na;
      };
      Object.keys(ped.answers).forEach(function (k) { ped.answers[k] = moveAns(ped.answers[k]); });
      ped.dates = nd;
      if (op.title != null) ped.title = str(op.title, LIMIT.title) || ped.title;
      if (op.place != null) ped.place = str(op.place, LIMIT.short);
      if (op.deadline != null) ped.deadline = op.deadline && validDate(op.deadline) ? String(op.deadline) : '';
      return { ok: true, notify: added.length ? { title: E.title + '：' + ped.title + 'の候補の日が増えました', body: added.join('、') + ' に ○△× で答えてください' } : null };
    }
    if (type === 'poll-delete') {
      var pdl = findById(E.polls, op.pollId);
      if (!pdl) return { ok: true };
      if (!(canManage || pdl.by === me)) return fail('perm');
      removeById(E.polls, op.pollId);
      return { ok: true };
    }

    // 予定（練習・打ち上げなど）
    if (type === 'sched-add' || type === 'sched-edit') {
      if (!validDate(op.date) || String(op.date).length !== 10) return fail('date');
      var it = type === 'sched-add' ? { id: newId() } : findById(E.sched, op.id);
      if (!it) return fail('gone');
      it.kind = ['practice', 'party', 'concert', 'other'].indexOf(op.kind) >= 0 ? op.kind : 'practice';
      it.date = String(op.date);
      it.time = validTime(op.time || '') ? String(op.time || '') : '';
      it.end = validTime(op.end || '') ? String(op.end || '') : '';
      it.place = str(op.place, LIMIT.short);
      it.note = str(op.note, 300);
      if (type === 'sched-add') E.sched.push(it);
      var kindName = { practice: '練習', party: '打ち上げ', concert: '本番', other: '予定' }[it.kind];
      return { ok: true, id: it.id, notify: { title: E.title + '：' + kindName + 'の予定', body: it.date + (it.time ? ' ' + it.time : '') + (it.place ? '　' + it.place : '') } };
    }
    if (type === 'sched-delete') {
      removeById(E.sched, op.id);
      return { ok: true };
    }

    // 曲目・曲順・譜割
    if (type === 'program-order') {
      var order = arr(op.songIds);
      E.program.sort(function (a, b) {
        var ia = order.indexOf(a.songId), ib = order.indexOf(b.songId);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      });
      return { ok: true };
    }
    if (type === 'program-add') {
      if (!state.songs[op.songId]) return fail('gone');
      if (!E.program.some(function (p) { return p.songId === op.songId; })) E.program.push({ songId: op.songId, arr: str(op.arr, 20), parts: {} });
      return { ok: true };
    }
    if (type === 'program-remove') {
      E.program = E.program.filter(function (p) { return p.songId !== op.songId; });
      E.cands.forEach(function (c) { if (c.songId === op.songId) c.decided = false; });
      return { ok: true };
    }
    if (type === 'program-arr') {
      var pr = E.program.filter(function (p) { return p.songId === op.songId; })[0];
      if (!pr) return fail('gone');
      pr.arr = str(op.arr, 20);
      return { ok: true };
    }
    if (type === 'part-set') {
      var pp = E.program.filter(function (p) { return p.songId === op.songId; })[0];
      if (!pp) return fail('gone');
      var key = String(op.member || '');
      if (!(state.members[key] || key.indexOf('n:') === 0)) return fail('member');
      var part = str(op.part, 30);
      if (part) pp.parts[key] = part;
      else delete pp.parts[key];
      return { ok: true };
    }

    // 会計係
    if (type === 'money-add' || type === 'money-edit') {
      var mt = str(op.title, LIMIT.title);
      if (!mt) return fail('title');
      var total = yen(op.total);
      var mi = type === 'money-add' ? { id: newId(), by: me, at: now, paid: {} } : findById(E.money, op.id);
      if (!mi) return fail('gone');
      if (type === 'money-edit' && !(owner || mi.by === me || mi.payer === me)) return fail('perm');
      mi.title = mt;
      mi.total = total;
      mi.payer = state.members[op.payer] ? op.payer : me;
      mi.date = op.date && validDate(op.date) ? String(op.date) : '';
      var shares = cleanShares(op.shares, total);
      var ids = Object.keys(shares).filter(function (id) { return state.members[id] || id.indexOf('n:') === 0; });
      if (!ids.length) return fail('shares');
      mi.shares = {};
      ids.forEach(function (id) { mi.shares[id] = shares[id]; });
      // 立て替えた人の分は、はじめから「受け取りました」
      var paid = {};
      ids.forEach(function (id) { if (mi.paid[id] || id === mi.payer) paid[id] = true; });
      mi.paid = paid;
      if (type === 'money-add') E.money.push(mi);
      return { ok: true, id: mi.id, notify: type === 'money-add' ? { title: '会計係：' + E.title, body: mt + ' ' + total.toLocaleString() + '円（' + ids.length + '人で）' } : null };
    }
    if (type === 'money-delete') {
      var md = findById(E.money, op.id);
      if (!md) return { ok: true };
      if (!(owner || md.by === me || md.payer === me)) return fail('perm');
      removeById(E.money, op.id);
      return { ok: true };
    }
    // 「受け取りました」の印は、お金を受け取った人（立て替えた人）だけが付けられる
    if (type === 'money-paid') {
      var mp = findById(E.money, op.id);
      if (!mp) return fail('gone');
      if (!(owner || mp.payer === me)) return fail('perm');
      if (!(op.member in mp.shares)) return fail('member');
      if (op.on) mp.paid[op.member] = true;
      else delete mp.paid[op.member];
      return { ok: true };
    }

    // 練習の録音（道具箱で録ったものを入れる）
    if (type === 'rec-add') {
      var rf = obj(op.file);
      if (!rf.id) return fail('file');
      var rec = { id: newId(), file: { id: str(rf.id, 80), name: str(rf.name, 80), mime: str(rf.mime, 80) }, title: str(op.title, LIMIT.title) || '練習の録音', dur: num(op.dur), sched: str(op.sched, 40), by: me, at: now };
      E.recs.push(rec);
      return { ok: true, id: rec.id, notify: { title: E.title + '：練習の録音', body: rec.title + '（' + who + '）' } };
    }
    if (type === 'rec-delete') {
      var rd = findById(E.recs, op.id);
      if (!rd) return { ok: true };
      if (!(owner || rd.by === me)) return fail('perm');
      removeById(E.recs, op.id);
      return { ok: true, trash: [rd.file.id] };
    }

    return fail('type');
  }

  // 見せる人に合わせて、見せないところを外す
  // ・会計：だれが「まだ」かは、本人と受け取る人（立て替えた人）と持ち主だけ
  // ・メンバーでない人：お金・出欠・端末の情報は見せない
  function viewFor(state, member, owner) {
    var out = JSON.parse(JSON.stringify(state));
    delete out.done;
    var isMember = !!(member && state.members[member]);
    Object.keys(out.members).forEach(function (id) {
      delete out.members[id].devices;
    });
    Object.keys(out.events).forEach(function (id) {
      var e = out.events[id];
      if (!isMember && !owner) {
        e.money = [];
        e.attend = {};
        e.polls = [];
        e.recs = [];
        return;
      }
      e.money.forEach(function (m) {
        var ids = Object.keys(m.shares);
        m.count = ids.length;
        m.paidCount = ids.filter(function (k) { return m.paid[k]; }).length;
        if (!(owner || m.payer === member)) {
          var mine = !!m.paid[member];
          m.paid = {};
          if (mine) m.paid[member] = true;
          m.hidden = true;
        }
      });
    });
    if (!isMember && !owner) {
      Object.keys(out.songs).forEach(function (id) { out.songs[id].files = []; });
    }
    return out;
  }

  // 最初のデータを入れる（曲目リストと過去のイベント）
  function seed(state, seedData) {
    var s = seedData || {};
    Object.keys(obj(s.songs)).forEach(function (id) { if (!state.songs[id]) state.songs[id] = JSON.parse(JSON.stringify(s.songs[id])); });
    Object.keys(obj(s.events)).forEach(function (id) { if (!state.events[id]) state.events[id] = JSON.parse(JSON.stringify(s.events[id])); });
    return state;
  }

  // 読んだ印と設定の控え（メンバーごと。全体の state とはべつに置き、本人にだけ返す）
  // 読んだ印は合わせる（新しいほう）。設定は、送られてきたときだけ置きかえる
  function keepMerge(old, inc) {
    var a = obj(old), b = obj(inc), MAX = 1000;
    var okId = function (id) { return /^[\w:.-]{1,60}$/.test(id) && id !== '__proto__'; };
    var has = {}, seen = [];
    arr(a.seen).concat(arr(b.seen)).forEach(function (id) {
      id = String(id);
      if (!okId(id) || has['k' + id]) return;
      has['k' + id] = true;
      seen.push(id);
    });
    var times = function (x, y) {
      var m = {};
      [obj(x), obj(y)].forEach(function (src) {
        Object.keys(src).forEach(function (id) {
          var t = num(src[id]);
          if (okId(id) && t > 0) m[id] = Math.max(m[id] || 0, t);
        });
      });
      var res = {};
      Object.keys(m).sort(function (p, q) { return m[q] - m[p]; }).slice(0, MAX).forEach(function (id) { res[id] = m[id]; });
      return res;
    };
    var since = [num(a.since), num(b.since)].filter(function (t) { return t > 0; });
    var settings = {};
    var src = obj(b.settings || a.settings);
    Object.keys(src).filter(function (k) { return /^[A-Za-z0-9]{1,30}$/.test(k); }).slice(0, 60).forEach(function (k) {
      var v = src[k];
      if (typeof v === 'boolean' || (typeof v === 'number' && isFinite(v))) settings[k] = v;
      else if (typeof v === 'string') settings[k] = v.slice(0, 60);
    });
    return { seen: seen.slice(-MAX), threads: times(a.threads, b.threads), posts: times(a.posts, b.posts), since: since.length ? Math.min.apply(null, since) : 0, settings: settings };
  }

  return {
    apply: apply,
    keepMerge: keepMerge,
    viewFor: viewFor,
    seed: seed,
    emptyState: emptyState,
    isPast: isPast,
    today: today,
    memberName: memberName,
    memberByDevice: memberByDevice,
    evenShares: evenShares,
    songByTitle: songByTitle,
  };
})();

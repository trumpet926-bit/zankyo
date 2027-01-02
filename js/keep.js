// 読んだ印と設定の控え（受け取り口に、メンバーごとに1つ）
// ・ブラウザの履歴（サイトデータ）を消しても、機種を変えても、同じ名前で登録し直せば戻るように
// ・読んだ印：端末のものと控えを合わせる（どちらかで読んでいれば「読んだ」）。べつの端末で読んだぶんも届く
// ・設定：登録し直した端末で、まだ何も変えていないところだけ控えから戻す（端末ごとの音のずれ・マイクなどは入れない）
// ・管理者の印・録音は控えに入れない

(function () {
  const KEY = 'practice-app-keep'; // { pending: 戻すのを待っている, sent: 前に送った読んだ印, sentSettings, at: 前にやりとりした時刻 }
  const SEEN_KEY = 'practice-app-notice-seen'; // notice.js と同じ
  const THREADS_KEY = 'practice-app-notice-seen-comments'; // notice.js と同じ
  const NOT_KEPT = ['syncId', 'syncName', 'noticeName', 'syncOffsetMs', 'syncLeadMs', 'micId', 'speakerId', 'metroViaElement', 'halfNoteDefault'];
  const KEPT = Object.keys(DEFAULT_SETTINGS).filter((k) => !NOT_KEPT.includes(k));
  const PULL_EVERY = 30 * 60000; // べつの端末で読んだぶんを聞きに行く間隔
  const RETRY_AFTER = 10 * 60000; // うまくいかなかったら、しばらく間をあける

  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* いっぱいのときは、次の機会に */ } };

  const marks = () => {
    const posts = { ...ClubUI.seenPosts() };
    const since = posts._since || 0;
    delete posts._since;
    return { seen: read(SEEN_KEY, []), threads: read(THREADS_KEY, {}), posts, since };
  };
  // はじめの値から変えたものだけ
  const changedSettings = () => {
    const out = {};
    KEPT.forEach((k) => { if (settings[k] !== DEFAULT_SETTINGS[k]) out[k] = settings[k]; });
    return out;
  };

  function applyMarks(keep, restoring) {
    write(SEEN_KEY, [...new Set([...read(SEEN_KEY, []), ...(keep.seen || [])])].slice(-1000));
    const threads = read(THREADS_KEY, {});
    Object.entries(keep.threads || {}).forEach(([id, at]) => { threads[id] = Math.max(threads[id] || 0, at); });
    write(THREADS_KEY, threads);
    ClubUI.mergeSeenPosts(keep.posts || {}, restoring ? keep.since : 0);
    if (window.noticeRefreshBadge) noticeRefreshBadge();
  }
  function applySettings(kept) {
    let n = 0;
    KEPT.forEach((k) => {
      if (!kept || !(k in kept) || typeof kept[k] !== typeof DEFAULT_SETTINGS[k]) return;
      if (settings[k] !== DEFAULT_SETTINGS[k] || kept[k] === settings[k]) return;
      settings[k] = kept[k];
      n++;
    });
    if (n) saveSettings(settings);
    return n;
  }

  let busy = false;
  let failedAt = 0;
  async function exchange(pull) {
    if (busy || ClubAPI.preview || !window.ClubUI || !ClubUI.loaded() || !ClubUI.isMember()) return;
    if (failedAt && Date.now() - failedAt < RETRY_AFTER) return;
    busy = true;
    try {
      let st = read(KEY, {});
      if (st.pending) {
        // 登録したばかり：送る前に、まず控えから戻す
        const r = await ClubAPI.keep(null);
        if (!r || !r.ok) throw new Error('keep');
        const had = r.keep && r.keep.at;
        let n = 0;
        if (had) {
          applyMarks(r.keep, true);
          n = applySettings(r.keep.settings);
        }
        st = { at: Date.now() };
        write(KEY, st);
        if (had) ClubUI.toast('前の「読んだ印」と設定をもどしました');
        // 戻した設定を画面に出すために、開き直す（使っている途中なら、次に開いたときに）
        const a = document.activeElement;
        const typing = a && /^(TEXTAREA|INPUT)$/.test(a.tagName);
        if (n && !typing && !metronome.isRunning && !recorder.isRecording) {
          setTimeout(() => location.reload(), 1800);
          return;
        }
      }
      const m = marks();
      const sent = JSON.stringify(m);
      const s = changedSettings();
      const sentSettings = JSON.stringify(s);
      // はじめて送るとき、何も変えていない端末の設定で、べつの端末の控えを消さない
      const withSettings = st.sentSettings === undefined ? sentSettings !== '{}' : st.sentSettings !== sentSettings;
      if (st.sent === sent && !withSettings && !(pull && Date.now() - (st.at || 0) > PULL_EVERY)) return;
      const r = await ClubAPI.keep(withSettings ? { ...m, settings: s } : m);
      if (!r || !r.ok) throw new Error('keep');
      if (read(KEY, {}).pending) return; // 送っている間に登録し直した
      applyMarks(r.keep || {}, false);
      write(KEY, { sent, sentSettings, at: Date.now() });
      failedAt = 0;
    } catch (e) {
      failedAt = Date.now(); // 画面には出さない（次の機会に）
    } finally {
      busy = false;
    }
  }

  // メンバー登録をしたとき（club.js から）
  window.keepRegistered = () => {
    write(KEY, { pending: true });
    failedAt = 0;
    const go = (n) => { if (busy && n) setTimeout(() => go(n - 1), 1000); else exchange(false); };
    go(20);
  };

  setTimeout(() => exchange(true), 6000); // 開いた直後は、ほかの読みこみを先に
  setInterval(() => { if (!document.hidden) exchange(false); }, 60000); // 変わったときだけ送る
  document.addEventListener('visibilitychange', () => exchange(!document.hidden));
})();

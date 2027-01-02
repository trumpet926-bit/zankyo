// ===================================================================
// 残響の運営（イベント・曲目リスト・投稿・会計係）の受け取り口
// ・この部分は、受け取り口（Google Apps Script）に「残響_運営.gs」として貼る
//   （tools/make_club_gs.py が club-core.js・club-seed.js とつなげて作る）
// ・データ全体は Google ドライブの「残響 イベント」フォルダの「残響 運営データ.json」に置く
//   （毎日1回、「控え」フォルダに写しをとっておく）
// ・写真・楽譜・録音は同じフォルダの「ファイル」の中
// ・メインの .gs の doGet / doPost から、club- で始まるものをここへ回す
// ===================================================================

const CLUB_FOLDER_NAME = '残響 イベント';
const CLUB_DATA_NAME = '残響 運営データ.json';
const CLUB_FILE_MAX = 30 * 1024 * 1024; // 1つ30MBまで
const CLUB_LINK = 'https://trumpet926-bit.github.io/zankyo/';
const CLUB_KEEP_NAME = '残響 読んだ印と設定の控え.json'; // メンバーごと。本人にだけ返す
const CLUB_CACHE = 'club-state-v1';
const CLUB_SERVER_VERSION = '2027.01.02-1'; // 貼り直したかを確かめる番号

function clubFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('CLUB_FOLDER');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {}
  }
  const folder = DriveApp.createFolder(CLUB_FOLDER_NAME);
  props.setProperty('CLUB_FOLDER', folder.getId());
  return folder;
}

function clubSubFolder_(name, prop) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(prop);
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {}
  }
  const folder = clubFolder_().createFolder(name);
  props.setProperty(prop, folder.getId());
  return folder;
}
function clubFilesFolder_() { return clubSubFolder_('ファイル', 'CLUB_FILES'); }
function clubBackupFolder_() { return clubSubFolder_('控え', 'CLUB_BACKUP'); }

function clubDataFile_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('CLUB_DATA');
  if (id) {
    try {
      const f = DriveApp.getFileById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {}
  }
  // はじめて：曲目リストと過去のイベントを入れて作る
  const state = ClubCore.seed(ClubCore.emptyState(), CLUB_SEED);
  const file = clubFolder_().createFile(CLUB_DATA_NAME, JSON.stringify(state), 'application/json');
  props.setProperty('CLUB_DATA', file.getId());
  return file;
}

function clubRead_() {
  return JSON.parse(clubDataFile_().getBlob().getDataAsString('UTF-8'));
}

// 読むだけのときは、とっておいたものを使う（書いたときに新しくする）
function clubReadCached_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(CLUB_CACHE);
  if (hit) {
    try { return JSON.parse(hit); } catch (e) {}
  }
  const state = clubRead_();
  clubRemember_(state);
  return state;
}

function clubRemember_(state) {
  try { CacheService.getScriptCache().put(CLUB_CACHE, JSON.stringify(state), 21600); } catch (e) {} // 大きすぎるときは毎回読む
}

function clubWrite_(state) {
  const file = clubDataFile_();
  file.setContent(JSON.stringify(state));
  clubRemember_(state);
  // 1日1回、控えをとる（まちがえて消したときに戻せるように）
  const props = PropertiesService.getScriptProperties();
  const day = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  if (props.getProperty('CLUB_BACKUP_DAY') !== day) {
    try {
      file.makeCopy('残響 運営データ_' + day + '.json', clubBackupFolder_());
      props.setProperty('CLUB_BACKUP_DAY', day);
    } catch (e) {}
  }
}

// 読んだ印と設定の控え（運営データとはべつのファイル）
function clubKeepFile_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('CLUB_KEEP');
  if (id) {
    try {
      const f = DriveApp.getFileById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {}
  }
  const file = clubFolder_().createFile(CLUB_KEEP_NAME, '{}', 'application/json');
  props.setProperty('CLUB_KEEP', file.getId());
  return file;
}

// keep があれば合わせて置き、なければ読むだけ。どちらも、その人の控えを返す
function clubKeep_(req) {
  const actor = clubActor_(clubReadCached_(), req);
  if (!actor.member) return { ok: false, error: 'member' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const file = clubKeepFile_();
    const all = JSON.parse(file.getBlob().getDataAsString('UTF-8') || '{}');
    const old = all[actor.member] || {};
    if (!req.keep) return { ok: true, keep: old };
    const merged = ClubCore.keepMerge(old, req.keep);
    merged.at = old.at || 0;
    if (!old.at || JSON.stringify(merged) !== JSON.stringify(old)) { // 変わったときだけ書く
      merged.at = Date.now();
      all[actor.member] = merged;
      file.setContent(JSON.stringify(all));
    }
    return { ok: true, keep: merged };
  } finally {
    lock.releaseLock();
  }
}

function clubNewId_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 12).toLowerCase();
}

function clubActor_(state, req) {
  const reader = validReader_(req.reader) ? String(req.reader) : '';
  const m = ClubCore.memberByDevice(state, reader);
  return { member: m ? m.id : '', owner: req.ownerKey === OWNER_KEY, reader: reader };
}

function clubView_(state, actor) {
  return { ok: true, state: ClubCore.viewFor(state, actor.member, actor.owner), me: actor.member, owner: actor.owner, now: Date.now(), server: CLUB_SERVER_VERSION };
}

// 受け取り口のファイルのうち、運営のフォルダの中のものだけ
function clubFile_(id) {
  try {
    const file = DriveApp.getFileById(String(id || ''));
    if (file.isTrashed()) return null;
    const parents = file.getParents();
    if (parents.hasNext() && parents.next().getId() === clubFilesFolder_().getId()) return file;
  } catch (e) {}
  return null;
}

// 写真の見本（長い辺 800px くらい）。だめなときは小さい見本
function clubThumb_(file) {
  try {
    const token = ScriptApp.getOAuthToken();
    const meta = JSON.parse(UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + file.getId() + '?fields=thumbnailLink', { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true }).getContentText());
    if (meta.thumbnailLink) {
      const res = UrlFetchApp.fetch(meta.thumbnailLink.replace(/=s\d+$/, '=s800'), { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
      if (res.getResponseCode() === 200) {
        const blob = res.getBlob();
        return { mime: blob.getContentType() || 'image/jpeg', data: Utilities.base64Encode(blob.getBytes()) };
      }
    }
  } catch (e) {}
  return thumbData_(file);
}

// ---------- 読む（GET） ----------
function clubGet_(p) {
  if (p.action === 'club-state') {
    const state = clubReadCached_();
    return clubView_(state, clubActor_(state, p));
  }
  // 写真の見本はだれでも（残響のページは5タップを知っている人ならだれでも見られる）
  if (p.action === 'club-thumb') {
    const file = clubFile_(p.id);
    if (!file) return { ok: false, error: 'gone' };
    const t = clubThumb_(file);
    return t ? { ok: true, mime: t.mime, data: t.data } : { ok: false, error: 'thumb' };
  }
  // ファイルそのもの（楽譜・録音・大きな写真）はメンバーだけ
  if (p.action === 'club-file') {
    const state = clubReadCached_();
    const actor = clubActor_(state, p);
    if (!actor.member && !actor.owner) return { ok: false, error: 'member' };
    const file = clubFile_(p.id);
    if (!file) return { ok: false, error: 'gone' };
    return { ok: true, name: file.getName(), mime: file.getMimeType(), data: Utilities.base64Encode(file.getBlob().getBytes()) };
  }
  return { ok: false, error: 'action' };
}

// ---------- 書く（POST） ----------
function clubPost_(req) {
  if (req.action === 'club-keep') return clubKeep_(req);

  if (req.action === 'club-upload') {
    const state = clubReadCached_();
    const actor = clubActor_(state, req);
    if (!actor.member && !actor.owner) return { ok: false, error: 'member' };
    const bytes = Utilities.base64Decode(String(req.data || ''));
    if (!bytes.length) return { ok: false, error: 'empty' };
    if (bytes.length > CLUB_FILE_MAX) return { ok: false, error: 'size' };
    const name = String(req.fileName || 'ファイル').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(String(req.mime || '')) ? String(req.mime) : 'application/octet-stream';
    const file = clubFilesFolder_().createFile(Utilities.newBlob(bytes, mime, name));
    file.setDescription(JSON.stringify({ by: actor.member, at: Date.now() }));
    return { ok: true, file: { id: file.getId(), name: name, mime: mime } };
  }

  if (req.action === 'club-op') {
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    let state, actor, result;
    try {
      state = clubRead_();
      actor = clubActor_(state, req);
      result = ClubCore.apply(state, req.op || {}, actor, Date.now(), clubNewId_);
      if (result.ok) clubWrite_(state);
    } finally {
      lock.releaseLock();
    }
    // 消したもののファイルは、ごみ箱へ
    (result.trash || []).forEach((id) => {
      const f = clubFile_(id);
      if (f) f.setTrashed(true);
    });
    // みんなに知らせる（書いた端末には送らない）
    // お試し版（/preview/）からの操作は、みんなには知らせない
    if (result.ok && result.notify && !req.quiet) {
      try {
        const op = req.op || {};
        // 通知を押したときの行き先：イベントの知らせはそのイベント、投稿・コメントはその投稿、ほかはホーム
        let hash = '#home';
        if (op.eventId) hash = '#event=' + op.eventId;
        else if (op.type === 'event-create' && result.id) hash = '#event=' + result.id;
        else if (op.type === 'post-create' && result.id) hash = '#post=' + result.id;
        else if (op.type === 'post-comment' && op.id) hash = '#post=' + op.id;
        const link = CLUB_LINK + hash;
        sendPushAll_(String(result.notify.title).slice(0, 80), String(result.notify.body || '').slice(0, 160), actor.reader, link);
      } catch (e) {}
    }
    const after = clubActor_(state, req); // 登録したばかりの人は、ここでメンバーになる
    const out = clubView_(state, after);
    out.ok = !!result.ok;
    if (result.error) out.error = result.error;
    if (result.id) out.id = result.id;
    return out;
  }
  return { ok: false, error: 'action' };
}

// 最初に1回：エディタでこれを選んで「実行」すると、フォルダとデータを作って場所を表示する
function setupClub() {
  Logger.log('残響 イベント フォルダ：' + clubFolder_().getUrl());
  Logger.log('運営データ：' + clubDataFile_().getUrl());
  Logger.log('ファイル置き場：' + clubFilesFolder_().getUrl());
  const s = clubRead_();
  Logger.log('曲目リスト ' + Object.keys(s.songs).length + '曲、イベント ' + Object.keys(s.events).length + '件、メンバー ' + Object.keys(s.members).length + '人');
}

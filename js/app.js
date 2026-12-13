// 画面の操作

const settings = loadSettings();
const metronome = new Metronome();
const scalePlayer = new ScalePlayer();
const tuner = new Tuner();
const $ = (id) => document.getElementById(id);

// iPhone で消音スイッチがオンでも音を鳴らす
setAudioSessionForMic(false);

// マイクを使えなかったときの理由を、わかりやすい文にする
function micErrorMessage(e) {
  switch (e && e.name) {
    case 'NotAllowedError':
      return /Android/i.test(navigator.userAgent)
        ? 'マイクの使用が許可されていません。Android の「設定」→「アプリ」→「Chrome」（または「残響」）→「権限」→「マイク」を「許可」にして、アプリを開き直してください。'
        : 'マイクの使用が許可されていません。iPhoneは「設定」→「アプリ」→「Safari」→「マイク」を「確認」か「許可」にして、アプリを開き直してください。';
    case 'NotFoundError':
      return 'マイクが見つかりませんでした。';
    case 'NotReadableError':
      return 'マイクを使えませんでした。通話中や、ほかのアプリがマイクを使っていないか確認してください。' +
        '外付けのレコーダー（H4n Pro など）は、レコーダーのメニューで「オーディオインターフェース」にして電池で動かし、つなぎ直してから下の「使うマイク」で選んでください。';
    default:
      return `マイクを使えませんでした。（${e && e.name ? e.name : '原因不明'}）`;
  }
}

// ---------- タブ ----------
const PANEL_ORDER = ['metronome', 'tuner', 'scale', 'recorder', 'ensemble'];

function currentPanel() {
  return document.querySelector('.tab.active').dataset.panel;
}

// direction：右隣へ移るとき 1、左隣へ移るとき -1（画面が入ってくる向きに使う）
function showPanel(name, direction = 0) {
  // 練習の道具は「道具箱」のタブの中にある（ほかのタブを見ていたら道具箱に切り替える）
  if (typeof window.setAppMode === 'function') window.setAppMode('tools');
  else window.startInTools = true;
  if (name === currentPanel()) return;
  if (name !== 'tuner') {
    stopTuner(); // 他の画面ではマイクを使わない
    stopDrone();
  }
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.panel === name));
  document.querySelectorAll('.panel').forEach((p) => {
    const active = p.id === `panel-${name}`;
    p.classList.toggle('active', active);
    p.classList.remove('enter-right', 'enter-left');
    if (active && direction) {
      void p.offsetWidth; // 入ってくる動きを、毎回はじめから再生する
      p.classList.add(direction > 0 ? 'enter-right' : 'enter-left');
    }
  });
  window.scrollTo(0, 0);
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const from = PANEL_ORDER.indexOf(currentPanel());
    const to = PANEL_ORDER.indexOf(tab.dataset.panel);
    showPanel(tab.dataset.panel, Math.sign(to - from));
  });
});

// 横にスワイプして、隣の画面へ移る
(function () {
  let start = null;
  document.querySelector('main').addEventListener('touchstart', (e) => {
    const target = e.target;
    // スライダーや入力欄を動かしているときは、画面を切り替えない
    if (e.touches.length !== 1 || target.closest('input, select, textarea')) {
      start = null;
      return;
    }
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY, time: Date.now() };
  }, { passive: true });

  document.querySelector('main').addEventListener('touchend', (e) => {
    if (!start || document.body.dataset.mode !== 'tools') return; // 道具箱の中だけ
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    const quick = Date.now() - start.time < 600;
    start = null;
    // はっきり横に、ある程度の長さを、すばやく動かしたときだけ
    if (!quick || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2) return;
    const index = PANEL_ORDER.indexOf(currentPanel());
    const next = index + (dx < 0 ? 1 : -1); // 左へ払うと右隣へ
    if (next < 0 || next >= PANEL_ORDER.length) return;
    showPanel(PANEL_ORDER[next], dx < 0 ? 1 : -1);
  }, { passive: true });
})();

// 再生中は画面が消えないようにする（対応している端末のみ）
let wakeLock = null;
// 画面をつけたままにする理由：'watch'（時計からの操作を受け付け中）・'room'（みんなで合わせるの部屋に入っている）。
// 理由が残っている間は、メトロノームを止めても画面を消さない
const screenHolds = new Set();
async function keepScreenOn(on) {
  if (!on && screenHolds.size) return;
  if (on && wakeLock && !wakeLock.released) return; // すでにつけたまま
  try {
    if (on && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
    } else if (!on && wakeLock) {
      const lock = wakeLock;
      wakeLock = null;
      await lock.release();
    }
  } catch (e) {
    // 対応していなくても問題なし
  }
}

// ---------- メトロノーム ----------
// 部屋（みんなで合わせる）に入っている間は、テンポ・拍子・スタート／ストップを部屋に送る
// 中身は sync-ui.js が差し込む
const syncHooks = { active: () => false, toggle: null, bpm: null, beats: null, room: null, onLeave: null, onRoomChange: null, onMembers: null, onCalibStatus: null };

function showBpm(bpm) {
  $('bpmValue').textContent = bpm;
  $('bpmSlider').value = bpm;
  $('bigBpm').textContent = bpm;
  $('miniBpm').textContent = bpm;
  $('ensBpm').textContent = bpm;
}

// テンポの数字を押すと、その場で数字を入力できる
// （標準の入力ダイアログは iPhone で閉じたあと画面がずれることがあるため使わない）
function makeTempoEditable(button, getValue, setValue) {
  button.addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.pattern = '[0-9]*';
    input.maxLength = 3;
    input.enterKeyHint = 'done';
    input.className = 'tempo-input ' + button.className.replace('tempo-edit', '');
    input.value = getValue();
    button.hidden = true;
    button.after(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (apply) => {
      if (done) return;
      done = true;
      const value = parseInt(input.value, 10);
      if (apply && Number.isFinite(value)) setValue(value); // 範囲外の数字は、使える範囲に収める
      input.remove();
      button.hidden = false;
      window.scrollTo(window.scrollX, window.scrollY);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  });
}

function setBpm(value) {
  const bpm = Math.min(240, Math.max(30, Math.round(value)));
  settings.bpm = bpm;
  saveSettings(settings);
  showBpm(bpm);
  if (syncHooks.active()) {
    syncHooks.bpm(bpm);
  } else {
    metronome.bpm = bpm;
  }
}

function renderBeatDots(count = metronome.beats) {
  [$('beatDots'), $('bigDots'), $('ensDots')].forEach((dots) => {
    dots.innerHTML = '';
    for (let i = 0; i < count; i++) {
      const dot = document.createElement('div');
      dot.className = 'beat-dot';
      dots.appendChild(dot);
    }
  });
}

metronome.onBeat = (beat) => {
  const strong = beat === 0 && metronome.accent && metronome.beats > 1;
  if (settings.metroLight) {
    document.querySelectorAll('.beat-dot').forEach((dot) => {
      const i = Array.prototype.indexOf.call(dot.parentNode.children, dot);
      dot.classList.toggle('on', i === beat);
      dot.classList.toggle('strong', i === 0 && strong);
    });
  }
  if (!$('bigView').hidden) showBigBeat(beat, strong);
  // 上の小さなボタンの点も、拍に合わせて光らせる
  if (settings.metroLight) {
    const dot = $('miniDot');
    dot.classList.remove('on', 'strong');
    void dot.offsetWidth;
    dot.classList.add('on');
    dot.classList.toggle('strong', strong);
  }
};

// ---------- 大きな表示 ----------
function showBigBeat(beat, strong) {
  $('bigBeat').textContent = beat + 1;
  $('bigBeat').classList.toggle('strong', strong);
  if (!settings.metroLight) return;
  // 光らせるアニメーションを、毎拍はじめから再生し直す
  const flash = $('bigFlash');
  flash.className = 'big-flash';
  void flash.offsetWidth;
  flash.style.animationDuration = `${Math.min(0.35, (60 / metronome.bpm) * 0.8)}s`;
  flash.className = 'big-flash ' + (strong ? 'flash-strong' : 'flash');
}

function clearBeatDisplay() {
  document.querySelectorAll('.beat-dot').forEach((d) => d.classList.remove('on'));
  $('bigBeat').textContent = '–';
  $('bigBeat').classList.remove('strong');
  $('bigFlash').className = 'big-flash';
}

$('openBigView').addEventListener('click', () => {
  $('bigView').hidden = false;
  keepScreenOn(true);
});
$('closeBigView').addEventListener('click', () => {
  $('bigView').hidden = true;
  if (!metronome.isRunning) keepScreenOn(false);
});
$('bigBpmDown').addEventListener('click', () => setBpm(settings.bpm - 1));
$('bigBpmUp').addEventListener('click', () => setBpm(settings.bpm + 1));
$('bigStartStop').addEventListener('click', () => toggleMetronomeByUser());

// 音と光のオン・オフ（通常の画面と大きな表示の両方にある）
function renderToggles() {
  document.querySelectorAll('[data-toggle]').forEach((btn) => {
    btn.setAttribute('aria-pressed', settings[btn.dataset.toggle] ? 'true' : 'false');
  });
}
document.querySelectorAll('[data-toggle]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.toggle;
    settings[key] = !settings[key];
    metronome.sound = settings.metroSound;
    if (!settings.metroLight) clearBeatDisplay();
    saveSettings(settings);
    renderToggles();
  });
});

$('bpmDown').addEventListener('click', () => setBpm(settings.bpm - 1));
$('bpmUp').addEventListener('click', () => setBpm(settings.bpm + 1));
$('bpmSlider').addEventListener('input', (e) => setBpm(Number(e.target.value)));

$('beatsSelect').addEventListener('change', (e) => {
  settings.beats = Number(e.target.value);
  saveSettings(settings);
  if (syncHooks.active()) {
    syncHooks.beats(settings.beats);
    return;
  }
  metronome.beats = settings.beats;
  renderBeatDots();
});

$('accentCheck').addEventListener('change', (e) => {
  settings.accent = e.target.checked;
  metronome.accent = settings.accent;
  saveSettings(settings);
});

// リズムのボタン（1拍分を音符で示す）
function renderRhythms() {
  const grid = $('rhythmGrid');
  grid.innerHTML = '';
  RHYTHMS.forEach((r) => {
    const btn = document.createElement('button');
    btn.className = 'rhythm-btn' + (r.id === settings.rhythm ? ' selected' : '');
    btn.setAttribute('aria-label', r.name.replace('\n', ''));
    btn.innerHTML = `${rhythmIcon(r.id)}<span class="rhythm-name">${r.name}</span>`;
    btn.addEventListener('click', () => {
      settings.rhythm = r.id;
      metronome.setRhythm(r.id);
      saveSettings(settings);
      renderRhythms();
    });
    grid.appendChild(btn);
  });
}

const MINI_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
const MINI_STOP = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>';

function showMetronomeRunning(running) {
  $('startStop').textContent = running ? 'ストップ' : 'スタート';
  $('startStop').classList.toggle('running', running); // 鳴っている間は黄色（T'S コンセプト：黄＝動いている）
  $('bigStartStop').textContent = running ? 'ストップ' : 'スタート';
  $('bigStartStop').classList.toggle('running', running);
  $('ensStart').textContent = running ? 'ストップ' : 'スタート';
  $('ensStart').classList.toggle('running', running);
  $('miniIcon').innerHTML = running ? MINI_STOP : MINI_PLAY;
  $('miniMetro').classList.toggle('running', running);
  if (!running) $('miniDot').classList.remove('on', 'strong');
  if (running) {
    keepScreenOn(true);
  } else {
    clearBeatDisplay();
    if ($('bigView').hidden) keepScreenOn(false);
  }
}

// この端末のメトロノームだけを止める（部屋の全員は止めない）
function stopMetronome() {
  if (!metronome.isRunning) return;
  metronome.stop();
  showMetronomeRunning(false);
}

async function startMetronome() {
  if (metronome.isRunning) return;
  scalePlayer.stop();
  await metronome.start();
  showMetronomeRunning(true);
  usage.track('metronome');
}

// スタート／ストップのボタン（部屋に入っていれば全員のメトロノームを動かす）
function toggleMetronomeByUser() {
  if (syncHooks.active()) {
    syncHooks.toggle();
  } else if (metronome.isRunning) {
    stopMetronome();
  } else {
    startMetronome();
  }
}

$('startStop').addEventListener('click', () => toggleMetronomeByUser());
$('miniMetro').addEventListener('click', () => toggleMetronomeByUser());
makeTempoEditable($('bpmValue'), () => settings.bpm, setBpm);

// タップした間隔からテンポを決める（指が触れた瞬間に反応させて、間隔を正確にとる）
let tapTimes = [];
$('tapTempo').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const now = performance.now();
  if (tapTimes.length && now - tapTimes[tapTimes.length - 1] > 2000) tapTimes = [];
  tapTimes.push(now);
  tapTimes = tapTimes.slice(-5);
  if (tapTimes.length >= 2) {
    const avg = (tapTimes[tapTimes.length - 1] - tapTimes[0]) / (tapTimes.length - 1);
    setBpm(60000 / avg);
  }
});

// ---------- 音階 ----------
// 移調楽器を選んだときは、調のボタン・見出し・音名・鳴る音は実音のまま、五線譜だけ楽器の読み方で書く
const TRANSPOSITION_NOTES = {
  0: '楽譜も音名も実音です（フルート・オーボエ・トロンボーンなど）。',
  2: '五線譜を B♭管（トランペット・クラリネットなど）の読み方で書きます。調・音名・鳴る音は実音です。',
  9: '五線譜を E♭管（アルトサックスなど）の読み方で書きます。調・音名・鳴る音は実音です。',
  7: '五線譜を F管（ホルンなど）の読み方で書きます。調・音名・鳴る音は実音です。',
};
const TRANSPOSITION_NAMES = { 2: 'B♭管', 9: 'E♭管', 7: 'F管' };

// 楽器の読み方での調（例：B♭管で実音 B♭ なら C）
function writtenKey() {
  return (settings.scaleKey + settings.scaleTransposition) % 12;
}

// 音階を1つ作る：種類と（実音の）調と主音の高さから、実音と楽譜（楽器の読み方）の両方
function scalePart(typeId, key, concertTonic) {
  const names = keyNamesFor(typeId);
  const t = settings.scaleTransposition;
  return {
    typeId,
    concert: buildScale(typeId, names[key], concertTonic),
    written: buildScale(typeId, names[(key + t) % 12], concertTonic + t),
  };
}

// 平行調：短調なら3半音上の長調、長調なら3半音下の短調（自然的短音階）
function relativeOf(typeId) {
  const type = SCALE_TYPES.find((x) => x.id === typeId);
  if (type.minor) return { typeId: 'major', shift: 3 };
  if (typeId === 'major') return { typeId: 'natural-minor', shift: -3 };
  return null; // 半音階・3度音階には平行調がない
}

// 練習する音階の並び（平行調も続けるときは2つ）
// 始める高さは、楽器の楽譜が読みやすい高さ（標準なら楽譜の C4〜B4 から始まる）に合わせる
function scaleParts() {
  const writtenTonic = 60 + writtenKey() + settings.scaleOctave * 12;
  const first = scalePart(settings.scaleType, settings.scaleKey, writtenTonic - settings.scaleTransposition);
  const rel = relativeOf(settings.scaleType);
  if (!settings.scaleRelative || !rel) return [first];
  const second = scalePart(rel.typeId, (settings.scaleKey + rel.shift + 12) % 12, first.concert.up[0].midi + rel.shift);
  return [first, second];
}

// 最初の音階（実音）
function currentScale() {
  return scaleParts()[0].concert;
}

function partName(part, which = 'concert') {
  const type = SCALE_TYPES.find((x) => x.id === part.typeId);
  return `${part[which].up[0].name} ${type.name}`;
}

let scaleNoteEls = []; // 五線譜の音符（再生中の音を光らせるため、上行・下行の順）

function renderScale() {
  const names = keyNamesFor(settings.scaleType);
  const type = SCALE_TYPES.find((t) => t.id === settings.scaleType);

  const grid = $('keyGrid');
  grid.innerHTML = '';
  names.forEach((name, i) => {
    const btn = document.createElement('button');
    btn.className = 'key-btn' + (i === settings.scaleKey ? ' selected' : '');
    btn.textContent = name;
    btn.addEventListener('click', () => setScaleOption('scaleKey', i));
    grid.appendChild(btn);
  });
  document.querySelectorAll('#scaleTypes button').forEach((b) => {
    b.classList.toggle('selected', b.dataset.type === settings.scaleType);
  });
  document.querySelectorAll('#scaleOctaves button').forEach((b) => {
    b.classList.toggle('selected', Number(b.dataset.octave) === settings.scaleOctave);
  });

  const t = settings.scaleTransposition;
  document.querySelectorAll('#scaleTranspositions button').forEach((b) => {
    b.classList.toggle('selected', Number(b.dataset.transposition) === t);
  });
  $('transpositionNote').textContent = TRANSPOSITION_NOTES[t];

  const parts = scaleParts();
  const first = parts[0].concert.up[0];
  $('scaleTitle').textContent = parts.map((p) => partName(p)).join(' → ');
  $('scaleStart').textContent = `始めの音：${nameWithOctave(first.name, first.midi)}` +
    (t ? ` ・ ${TRANSPOSITION_NAMES[t]}の楽譜では ${parts.map((p) => partName(p, 'written')).join(' → ')}` : '');

  // 平行調のスイッチ（半音階・3度音階には出さない）
  const rel = relativeOf(settings.scaleType);
  $('scaleRelativeRow').hidden = !rel;
  if (rel) {
    const relPart = scalePart(rel.typeId, (settings.scaleKey + rel.shift + 12) % 12, 60);
    $('scaleRelativeNote').textContent = `${partName(parts[0])} のあとに ${partName(relPart)} を続けます。同じ音の並びで、主音が変わると響きが変わります`;
  }
  $('scaleRelative').checked = settings.scaleRelative;
  $('openGuideLabel').textContent = `「${type.name}」の特徴と吹き方`;
  // 上の段が上行、下の段が下行の五線譜
  // 五線譜は楽器の読み方、下の小さな音名と鳴る音は実音
  const segments = parts.flatMap((p) => ['up', 'down'].map((dir) => p.written[dir].map((note, i) => ({
    ...note,
    label: p.concert[dir][i].name,
    sound: p.concert[dir][i].midi,
  }))));
  scaleNoteEls = renderScaleStaff($('noteChips'), segments, (note, el) => playSingleNote(note.sound, el));
}

// 音符を押したときに、その音を1つだけ鳴らす
async function playSingleNote(midi, chip) {
  const ctx = getAudioContext();
  await ctx.resume();
  playTone(ctx, ctx.destination, midi, ctx.currentTime + 0.01, 0.8);
  chip.classList.add('playing');
  setTimeout(() => chip.classList.remove('playing'), 800);
}

function setScaleOption(key, value) {
  settings[key] = value;
  saveSettings(settings);
  scalePlayer.stop(); // 再生中に設定を変えたら止める
  renderScale();
}

// 音階の種類と始める高さは、押して選ぶボタンにする
SCALE_TYPES.forEach((t) => {
  const btn = document.createElement('button');
  btn.className = 'chip-btn';
  btn.dataset.type = t.id;
  btn.textContent = t.name.replace('（', '\n（'); // 「3度音階（長調）」は（の前で改行する
  btn.addEventListener('click', () => setScaleOption('scaleType', t.id));
  $('scaleTypes').appendChild(btn);
});
document.querySelectorAll('#scaleTranspositions button').forEach((b) => {
  b.addEventListener('click', () => setScaleOption('scaleTransposition', Number(b.dataset.transposition)));
});
document.querySelectorAll('#scaleOctaves button').forEach((b) => {
  b.addEventListener('click', () => setScaleOption('scaleOctave', Number(b.dataset.octave)));
});

function setScaleBpm(value) {
  const bpm = Math.min(200, Math.max(30, Math.round(value)));
  settings.scaleBpm = bpm;
  $('scaleBpmValue').textContent = bpm;
  $('scaleBpmSlider').value = bpm;
  saveSettings(settings);
}
$('scaleBpmDown').addEventListener('click', () => setScaleBpm(settings.scaleBpm - 1));
$('scaleBpmUp').addEventListener('click', () => setScaleBpm(settings.scaleBpm + 1));
$('scaleBpmSlider').addEventListener('input', (e) => setScaleBpm(Number(e.target.value)));
makeTempoEditable($('scaleBpmValue'), () => settings.scaleBpm, setScaleBpm);

[['scaleClick', 'checked'], ['countIn', 'checked'], ['scaleRepeat', 'checked'], ['scaleSelfPlay', 'checked'], ['scaleDrone', 'checked']]
  .forEach(([id, prop]) => {
    $(id)[prop] = settings[id];
    $(id).addEventListener('change', (e) => {
      settings[id] = e.target.checked;
      saveSettings(settings);
    });
  });

// 平行調を続けるかどうかで五線譜が変わるので、描き直す
$('scaleRelative').addEventListener('change', (e) => setScaleOption('scaleRelative', e.target.checked));

// ドローンの音量（鳴らしている途中でも変えられる）
function renderDroneMix() {
  $('scaleDroneMix').hidden = !settings.scaleDrone;
}
$('scaleDroneVolume').value = settings.scaleDroneVolume;
$('scaleDroneVolume').addEventListener('input', (e) => {
  settings.scaleDroneVolume = Number(e.target.value);
  saveSettings(settings);
  scaleDrone.setVolume(settings.scaleDroneVolume);
});
$('scaleDrone').addEventListener('change', renderDroneMix);
renderDroneMix();

// めったに変えない設定（楽器の調・始める高さ・4拍数える・くり返す）は、押したときだけ開く
$('toggleScaleSettings').addEventListener('click', () => {
  const open = $('scaleSettings').hidden;
  $('scaleSettings').hidden = !open;
  $('toggleScaleSettings').setAttribute('aria-expanded', String(open));
});

// ---------- メトロノームの音色（押すと試しに鳴らす） ----------
setClickSound(settings.clickSound);
function renderClickSounds() {
  document.querySelectorAll('#clickSounds button').forEach((b) => b.classList.toggle('selected', b.dataset.sound === settings.clickSound));
}
CLICK_SOUNDS.forEach((sound) => {
  const btn = document.createElement('button');
  btn.dataset.sound = sound.id;
  btn.textContent = sound.name;
  btn.addEventListener('click', async () => {
    settings.clickSound = sound.id;
    saveSettings(settings);
    setClickSound(sound.id);
    renderClickSounds();
    const ctx = getAudioContext();
    await ctx.resume();
    if (!metronome.isRunning) {
      for (let i = 0; i < 4; i++) playClick(ctx, audioOutput(ctx), ctx.currentTime + 0.05 + i * 0.4, i === 0);
    }
  });
  $('clickSounds').appendChild(btn);
});
renderClickSounds();

// 音の長さ（1拍あたりの音の数）：2分音符＝0.5、4分音符＝1、8分音符＝2
const NOTE_LENGTHS = [
  { value: 0.5, icon: 'half', name: '2分音符', sub: '1音を2拍' },
  { value: 1, icon: 'quarter', name: '4分音符', sub: '1音を1拍' },
  { value: 2, icon: 'eighth', name: '8分音符', sub: '1拍に2音' },
];

function renderNoteLengths() {
  const box = $('noteLengths');
  box.innerHTML = '';
  NOTE_LENGTHS.forEach((n) => {
    const btn = document.createElement('button');
    btn.className = 'rhythm-btn' + (n.value === settings.notesPerBeat ? ' selected' : '');
    btn.setAttribute('aria-label', `${n.name}（${n.sub}）`);
    btn.innerHTML = `${rhythmIcon(n.icon)}<span class="rhythm-name">${n.name}\n${n.sub}</span>`;
    btn.addEventListener('click', () => {
      setScaleOption('notesPerBeat', n.value);
      renderNoteLengths();
    });
    box.appendChild(btn);
  });
}
renderNoteLengths();

// ---------- 音階の解説 ----------
const GUIDE_ORDER = ['basics', ...SCALE_TYPES.map((t) => t.id)];

function renderGuide(id) {
  const guide = SCALE_GUIDE[id];
  const tabs = $('guideTabs');
  tabs.innerHTML = '';
  GUIDE_ORDER.forEach((key) => {
    const btn = document.createElement('button');
    btn.className = 'chip-btn' + (key === id ? ' selected' : '');
    btn.textContent = SCALE_GUIDE[key].title.replace('（長調）', '');
    btn.addEventListener('click', () => renderGuide(key));
    tabs.appendChild(btn);
  });

  const list = (items) => `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`;
  let html = `<h3>${guide.title}</h3><p class="guide-lead">${guide.summary}</p>`;
  if (guide.facts) {
    html += `<dl class="guide-facts">${guide.facts.map((f) => `<dt>${f.label}</dt><dd>${f.text}</dd>`).join('')}</dl>`;
  }
  guide.sections.forEach((s) => {
    // 「世界の音楽院・名教師」の話は、地球のマーク付きの囲みにする
    html += s.style === 'world'
      ? `<section class="guide-world"><h4><span aria-hidden="true">🌍</span>${s.heading}</h4>${list(s.items)}</section>`
      : `<h4>${s.heading}</h4>${list(s.items)}`;
  });
  if (guide.practice) html += `<h4>このアプリでの練習</h4><p>${guide.practice}</p>`;
  if (guide.terms) {
    html += `<div class="guide-terms"><div class="guide-terms-head">用語メモ</div><dl>${
      guide.terms.map((t) => `<dt>${t.term}</dt><dd>${t.desc}</dd>`).join('')}</dl></div>`;
  }
  if (id !== 'basics') html += '<button class="btn primary full-width" id="guidePractice">この音階を練習する</button>';
  html += '<p class="note small-note guide-foot">指導の方法は先生や流派によって違うこともあります。迷ったときは、ふだん習っている先生の方針を優先してください。</p>';
  $('guideBody').innerHTML = html;
  $('guideView').scrollTop = 0;
  const practice = $('guidePractice');
  if (practice) {
    practice.addEventListener('click', () => {
      setScaleOption('scaleType', id);
      closeGuide();
    });
  }
}

function openGuide() {
  renderGuide(settings.scaleType);
  $('guideView').hidden = false;
  usage.track('guide');
  document.body.style.overflow = 'hidden'; // 後ろの画面がスクロールしないようにする
}

function closeGuide() {
  $('guideView').hidden = true;
  document.body.style.overflow = '';
}

$('openGuide').addEventListener('click', openGuide);
$('closeGuide').addEventListener('click', closeGuide);

scalePlayer.onNote = (index) => {
  scaleNoteEls.forEach((el, i) => el.classList.toggle('playing', i === index));
};

scalePlayer.onDrone = (midi, time) => scaleDrone.setNoteAt(midi, time);

scalePlayer.onEnd = () => {
  scaleDrone.stop();
  $('scaleStartStop').textContent = '再生';
  scaleNoteEls.forEach((el) => el.classList.remove('playing'));
  keepScreenOn(false);
  if (recordingMode === 'scale') finishRecordingSoon(); // 音階を録音していたら、録音も止める
};

$('scaleStartStop').addEventListener('click', () => {
  if (scalePlayer.isRunning) {
    scalePlayer.stop();
    return;
  }
  startScale();
});

// 音階の練習で鳴らすドローン（チューナー画面の基準音とは別。音色は同じ設定を使う）
const scaleDrone = new Drone();

// ドローンの高さ：その音階の主音の1オクターブ下
function droneMidiOf(part) {
  return Math.max(36, part.concert.up[0].midi - 12);
}

async function startScale() {
  stopMetronome();
  const parts = scaleParts();
  const drones = parts.flatMap((p) => [droneMidiOf(p), droneMidiOf(p)]);
  if (settings.scaleDrone) {
    stopDrone(); // チューナー画面の基準音とは重ねない
    scaleDrone.timbre = settings.droneTimbre;
    scaleDrone.volume = settings.scaleDroneVolume;
    scaleDrone.setNote(drones[0]);
    await scaleDrone.start();
  }
  await scalePlayer.start({
    segments: parts.flatMap((p) => [p.concert.up, p.concert.down]).map((notes) => notes.map((n) => n.midi)),
    silent: settings.scaleSelfPlay,
    drones: settings.scaleDrone ? drones : null,
    bpm: settings.scaleBpm,
    notesPerBeat: settings.notesPerBeat,
    click: settings.scaleClick,
    countIn: settings.countIn,
    repeat: settings.scaleRepeat,
  });
  $('scaleStartStop').textContent = '停止';
  keepScreenOn(true);
  usage.track('scale');
}

// ---------- チューナー ----------
let recentFreqs = [];
let lastHeard = 0;

// 細かいゆれを抑えるため、直近の値の真ん中（中央値）を使う
function smoothedFreq(freq) {
  recentFreqs.push(freq);
  recentFreqs = recentFreqs.slice(-7);
  const sorted = [...recentFreqs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function clearTunerDisplay() {
  recentFreqs = [];
  $('tunerNote').textContent = '–';
  $('tunerOctave').textContent = '';
  $('tunerFreq').innerHTML = '&nbsp;';
  $('tunerCents').innerHTML = '&nbsp;';
  $('meterNeedle').style.left = '50%';
  $('tunerDisplay').className = 'tuner-display';
  if (!tuner.isRunning) $('tunerLevel').style.width = '0%';
}

function setTunerSensitivity(level) {
  settings.tunerSensitivity = level;
  tuner.setSensitivity(level);
  $('tunerSensitivity').value = level;
  $('tunerLevelMark').style.left = `${rmsToLevel(tuner.minRms) * 100}%`;
  saveSettings(settings);
}
$('tunerSensitivity').addEventListener('input', (e) => setTunerSensitivity(Number(e.target.value)));

tuner.onPitch = (freq, rms) => {
  $('tunerLevel').style.width = `${rmsToLevel(rms) * 100}%`;
  const now = performance.now();
  if (freq === null) {
    if (now - lastHeard > 300) recentFreqs = []; // 音が途切れたら、ためた値を捨てる
    if (now - lastHeard > 1500) clearTunerDisplay();
    return;
  }
  lastHeard = now;
  const f = smoothedFreq(freq);
  const note = frequencyToNote(f, settings.a4);
  const cents = Math.round(note.cents);
  const abs = Math.abs(cents);
  $('tunerNote').textContent = note.name;
  $('tunerOctave').textContent = note.octave;
  $('tunerFreq').textContent = `${f.toFixed(1)} Hz`;
  $('tunerCents').textContent = cents === 0 ? '±0' : (cents > 0 ? `+${cents}` : `${cents}`);
  $('meterNeedle').style.left = `${50 + cents}%`;
  $('tunerDisplay').className = 'tuner-display ' + (abs <= 5 ? 'good' : abs <= 15 ? 'warn' : 'bad');
};

function stopTuner() {
  if (!tuner.isRunning) return;
  tuner.stop();
  $('tunerStartStop').textContent = 'マイクをオン';
  clearTunerDisplay();
}

$('tunerStartStop').addEventListener('click', async () => {
  if (tuner.isRunning) {
    stopTuner();
    return;
  }
  $('tunerError').hidden = true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $('tunerError').textContent = 'このブラウザ（またはこの開き方）ではマイクを使えません。';
    $('tunerError').hidden = false;
    return;
  }
  stopDrone(); // 基準音をマイクが拾わないように止める
  try {
    await tuner.start();
    $('tunerStartStop').textContent = 'マイクをオフ';
    usage.track('tuner');
  } catch (e) {
    $('tunerError').textContent = micErrorMessage(e);
    $('tunerError').hidden = false;
  }
});

function setA4(value) {
  settings.a4 = Math.min(446, Math.max(435, value));
  setReferencePitch(settings.a4);
  $('a4Value').textContent = settings.a4;
  saveSettings(settings);
  drone.retune();
  renderDrone();
}
$('a4Down').addEventListener('click', () => setA4(settings.a4 - 1));
$('a4Up').addEventListener('click', () => setA4(settings.a4 + 1));

// ---------- 基準音（音叉の代わり） ----------
const drone = new Drone();
const DRONE_LOWEST = 36; // C2
const DRONE_HIGHEST = 84; // C6

function renderDrone() {
  $('droneName').textContent = nameWithOctave(KEY_NAMES[drone.midi % 12], drone.midi);
  $('droneFreq').textContent = `${drone.frequency.toFixed(1)} Hz`;
  $('droneToggle').textContent = drone.playing ? '止める' : '鳴らす';
  $('droneToggle').classList.toggle('playing', drone.playing);
  $('dronePrev').disabled = drone.midi <= DRONE_LOWEST;
  $('droneNext').disabled = drone.midi >= DRONE_HIGHEST;
  $('droneOctDown').disabled = drone.midi - 12 < DRONE_LOWEST;
  $('droneOctUp').disabled = drone.midi + 12 > DRONE_HIGHEST;
  document.querySelectorAll('#droneTimbres button').forEach((b) => {
    b.classList.toggle('selected', b.dataset.timbre === drone.timbre);
  });
}

function setDroneNote(midi) {
  if (midi < DRONE_LOWEST || midi > DRONE_HIGHEST) return;
  drone.setNote(midi);
  settings.droneMidi = midi;
  saveSettings(settings);
  renderDrone();
}

// 今のオクターブの中で、指定の音（0=C 〜 11=B）を選ぶ
function setDronePitchClass(pc) {
  const octaveBase = drone.midi - (drone.midi % 12);
  setDroneNote(octaveBase + pc);
}

function stopDrone() {
  if (!drone.playing) return;
  drone.stop();
  renderDrone();
}

$('droneToggle').addEventListener('click', async () => {
  if (drone.playing) {
    stopDrone();
    return;
  }
  stopTuner(); // マイクが基準音を拾わないようにする
  await drone.start();
  renderDrone();
  usage.track('drone');
});
$('dronePrev').addEventListener('click', () => setDroneNote(drone.midi - 1));
$('droneNext').addEventListener('click', () => setDroneNote(drone.midi + 1));
$('droneOctDown').addEventListener('click', () => setDroneNote(drone.midi - 12));
$('droneOctUp').addEventListener('click', () => setDroneNote(drone.midi + 12));
$('droneBb').addEventListener('click', () => setDronePitchClass(10));
$('droneA').addEventListener('click', () => setDronePitchClass(9));

DRONE_TIMBRES.forEach((t) => {
  const btn = document.createElement('button');
  btn.dataset.timbre = t.id;
  btn.textContent = t.name;
  btn.addEventListener('click', () => {
    drone.setTimbre(t.id);
    settings.droneTimbre = t.id;
    saveSettings(settings);
    renderDrone();
  });
  $('droneTimbres').appendChild(btn);
});

$('droneVolume').addEventListener('input', (e) => {
  drone.setVolume(Number(e.target.value));
  settings.droneVolume = drone.volume;
  saveSettings(settings);
});

drone.midi = settings.droneMidi;
drone.timbre = settings.droneTimbre;
drone.volume = settings.droneVolume;
$('droneVolume').value = drone.volume;

// ---------- 録音 ----------
const recorder = new Recorder();
const player = new PracticePlayer();
let recordings = []; // 新しい順
let selectedId = null; // プレーヤーで開いている録音
let canSaveRecordings = true;
let metronomeStartedByRecorder = false;

function formatTime(seconds) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// 0.1秒まで表示する（例：1:05.3）
function formatTimeFine(seconds) {
  const tenths = Math.floor(seconds * 10);
  return `${formatTime(tenths / 10)}.${tenths % 10}`;
}

function formatDate(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 録音1件：{ id, createdAt, duration, blob, name?（付けた名前）, fileName?（取り込んだファイル名）, imported? }
function displayName(rec) {
  return rec.name || formatDate(rec.createdAt);
}

const EXTENSIONS = { 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/aac': 'aac', 'audio/webm': 'webm' };
const MIME_TYPES = { m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', webm: 'audio/webm' };

function fileNameFor(rec) {
  if (rec.fileName) return rec.fileName;
  const d = new Date(rec.createdAt);
  const pad = (n) => String(n).padStart(2, '0');
  const ext = EXTENSIONS[rec.blob.type.split(';')[0]] || 'webm';
  const base = rec.name
    ? rec.name.replace(/[\\/:*?"<>|]/g, '_')
    : `練習_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `${base}.${ext}`;
}

// 選んで削除：録音をまとめて消す（チェックをつけたものだけ／すべて）
let selecting = false;
const picked = new Set();
function updateSelectBar() {
  $('selectBar').hidden = !selecting;
  $('selectButton').hidden = selecting || recordings.length === 0;
  $('selectDelete').disabled = picked.size === 0;
  $('selectDelete').textContent = picked.size ? `削除（${picked.size}件）` : '削除';
  $('selectAll').textContent = picked.size === recordings.length && recordings.length ? '選ぶのをやめる' : 'すべて選ぶ';
}
function setSelecting(on) {
  selecting = on; picked.clear();
  renderRecordings();
}
$('selectButton').addEventListener('click', () => setSelecting(true));
$('selectCancel').addEventListener('click', () => setSelecting(false));
$('selectAll').addEventListener('click', () => {
  if (picked.size === recordings.length) picked.clear(); else recordings.forEach((r) => picked.add(r.id));
  renderRecordings();
});
$('selectDelete').addEventListener('click', async () => {
  const targets = recordings.filter((r) => picked.has(r.id));
  if (!targets.length) return;
  if (!confirm(`${targets.length}件の録音を削除しますか？（元に戻せません）`)) return;
  recordings = recordings.filter((r) => !picked.has(r.id));
  if (picked.has(selectedId)) { player.unload(); selectedId = null; $('player').hidden = true; }
  if (canSaveRecordings) {
    for (const r of targets) { try { await recordingsDb.remove(r.id); } catch (e) { /* 画面からは消す */ } }
  }
  setSelecting(false);
});

function renderRecordings() {
  const list = $('recList');
  list.innerHTML = '';
  updateSelectBar();
  if (!canSaveRecordings) {
    list.innerHTML = '<p class="note">この開き方では録音を保存できないため、ページを閉じると消えます。</p>';
  }
  if (recordings.length === 0) {
    list.insertAdjacentHTML('beforeend', '<p class="note">まだ録音はありません。「ファイルを開く」で、スマホに保存した音声も取り込めます。</p>');
    return;
  }
  recordings.forEach((rec) => {
    const item = document.createElement('div');
    item.className = 'rec-item' + (rec.id === selectedId ? ' selected' : '');
    if (selecting) {
      // 選ぶあいだは、行をたたくとチェックがつく・外れる
      item.classList.add('picking');
      if (picked.has(rec.id)) item.classList.add('picked');
      item.innerHTML = `
        <label class="rec-pick"><input type="checkbox" ${picked.has(rec.id) ? 'checked' : ''}>
          <span class="rec-main-text"><span class="rec-title"></span>
          <span class="rec-meta">${formatDate(rec.createdAt)} ・ ${formatTime(rec.duration)}</span></span></label>`;
      item.querySelector('.rec-title').textContent = displayName(rec);
      item.querySelector('input').addEventListener('change', (e) => {
        if (e.target.checked) picked.add(rec.id); else picked.delete(rec.id);
        item.classList.toggle('picked', e.target.checked);
        updateSelectBar();
      });
      list.appendChild(item);
      return;
    }
    item.innerHTML = `
      <button class="rec-main">
        <span class="rec-title"></span>
        <span class="rec-meta">${formatDate(rec.createdAt)} ・ ${formatTime(rec.duration)}${rec.imported ? ' ・ 取り込み' : ''}</span>
      </button>
      <div class="rec-actions">
        <button class="btn small" data-act="rename">名前</button>
        <button class="btn small" data-act="share">共有・保存</button>
        <button class="btn small" data-act="club">練習の録音にする</button>
        <button class="btn small danger" data-act="delete">削除</button>
      </div>`;
    item.querySelector('.rec-title').textContent = displayName(rec); // 名前は文字としてそのまま表示する
    item.querySelector('.rec-main').addEventListener('click', () => openInPlayer(rec, true));
    item.querySelector('[data-act="rename"]').addEventListener('click', () => startRename(item, rec));
    item.querySelector('[data-act="share"]').addEventListener('click', () => shareRecording(rec));
    // イベントの練習の録音として、メンバーみんなが聞けるところに入れる（club.js）
    item.querySelector('[data-act="club"]').addEventListener('click', () => {
      if (window.ClubUI) window.ClubUI.attachRecording({ ...rec, name: displayName(rec) });
    });
    item.querySelector('[data-act="delete"]').addEventListener('click', () => deleteRecording(rec));
    list.appendChild(item);
  });
}

async function loadRecordings() {
  try {
    const all = await recordingsDb.all();
    recordings = all.sort((a, b) => b.createdAt - a.createdAt);
  } catch (e) {
    canSaveRecordings = false;
  }
  renderRecordings();
}

// ほかの機能で作った録音（合奏録音など）を一覧に加えて、録音の画面で開く
async function addRecordingFromBlob(blob, name) {
  const rec = {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    duration: await audioDuration(blob),
    blob,
    name,
  };
  recordings.unshift(rec);
  await storeRecording(rec);
  renderRecordings();
  showPanel('recorder');
  openInPlayer(rec, false);
  return rec;
}

async function storeRecording(rec) {
  if (!canSaveRecordings) return;
  try {
    await recordingsDb.add(rec);
  } catch (e) {
    canSaveRecordings = false;
  }
}

// 名前は一覧の中で直接書き換える
// （ブラウザ標準の入力ダイアログは、iPhone のホーム画面アプリで閉じたあとにボタンが押せなくなることがあるため使わない）
function startRename(item, rec) {
  item.querySelector('.rec-main').hidden = true;
  item.querySelector('.rec-actions').hidden = true;
  const form = document.createElement('form');
  form.className = 'rename-form';
  form.innerHTML = `
    <input type="text" maxlength="40" class="rename-input" placeholder="例：〇〇の曲 Bメロ" enterkeyhint="done">
    <div class="rec-actions">
      <button type="button" class="btn small" data-act="cancel">やめる</button>
      <button type="submit" class="btn small primary">保存</button>
    </div>`;
  const input = form.querySelector('input');
  input.value = rec.name || '';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    rec.name = input.value.trim().slice(0, 40) || undefined;
    storeRecording(rec);
    finishRename();
    if (rec.id === selectedId) $('playerTitle').textContent = displayName(rec);
  });
  form.querySelector('[data-act="cancel"]').addEventListener('click', finishRename);
  item.appendChild(form);
  input.focus();
}

function finishRename() {
  // キーボードを閉じ、iPhone で画面の位置がずれたままにならないよう、位置を合わせ直す
  if (document.activeElement) document.activeElement.blur();
  window.scrollTo(window.scrollX, window.scrollY);
  renderRecordings();
}

// 共有メニュー（ファイルに保存・LINE・AirDrop など）で渡す。共有できない端末（PC など）ではダウンロード
async function shareRecording(rec) {
  const file = new File([rec.blob], fileNameFor(rec), { type: rec.blob.type || 'audio/mp4' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: displayName(rec) });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return; // 共有を取りやめたとき
      alert('共有メニューを開けなかったため、ダウンロードで保存します。');
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

async function deleteRecording(rec) {
  if (!confirm(`「${displayName(rec)}」を削除しますか？`)) return;
  recordings = recordings.filter((r) => r.id !== rec.id);
  if (rec.id === selectedId) {
    player.unload();
    selectedId = null;
    $('player').hidden = true;
  }
  if (canSaveRecordings) {
    try { await recordingsDb.remove(rec.id); } catch (e) { /* 画面からは消す */ }
  }
  renderRecordings();
}

// ---------- 再生プレーヤー ----------
function openInPlayer(rec, autoplay) {
  if (rec.id !== selectedId) {
    selectedId = rec.id;
    if (waveform.trim) closeTrim(); // 別の録音を開いたら、切り取りはやめる
    player.load(rec.blob, rec.duration);
    waveform.load(rec.blob, rec.id);
    $('playerTitle').textContent = displayName(rec);
    $('playerError').hidden = true;
    $('player').hidden = false;
    renderRecordings();
  }
  $('player').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  if (autoplay && !player.playing) player.toggle();
}

const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z" fill="currentColor"/></svg>';
let seeking = false; // 位置のバーを指で動かしている最中
const waveform = new Waveform($('waveform'));
waveform.onSeek = (seconds) => player.seek(seconds);

player.onUpdate = () => {
  const dur = player.duration;
  const pos = player.position;
  $('playerPos').textContent = formatTime(pos);
  $('playerDur').textContent = formatTime(dur);
  if (!seeking && dur > 0) $('playerSeek').value = Math.round((pos / dur) * 1000);
  waveform.update({ pos, dur, loopA: player.loopA, loopB: player.loopB });
  $('playerPlay').innerHTML = player.playing ? PAUSE_ICON : PLAY_ICON;
  $('playerPlay').setAttribute('aria-label', player.playing ? '一時停止' : '再生');
  document.querySelectorAll('#playerRates button').forEach((b) => {
    b.classList.toggle('selected', Number(b.dataset.rate) === player.rate);
  });

  // くり返しの区間を、位置のバーの上に色で示す
  const region = $('loopRegion');
  if (player.loopA !== null && dur > 0) {
    const end = player.loopB !== null ? player.loopB : pos;
    region.style.left = `${(player.loopA / dur) * 100}%`;
    region.style.width = `${(Math.max(0, end - player.loopA) / dur) * 100}%`;
    region.classList.toggle('pending', player.loopB === null);
    region.hidden = false;
  } else {
    region.hidden = true;
  }
  $('loopA').classList.toggle('selected', player.loopA !== null);
  $('loopB').classList.toggle('selected', player.loopB !== null);
  $('loopInfo').textContent = player.loopB !== null
    ? `${formatTimeFine(player.loopA)} 〜 ${formatTimeFine(player.loopB)} をくり返しています`
    : player.loopA !== null
      ? `${formatTimeFine(player.loopA)} から。終わりたい位置で「B」を押してください`
      : '始めたい位置で「A」、終わりたい位置で「B」を押すと、その間をくり返します。';
};

player.onError = () => {
  $('playerError').textContent = 'このファイルは、この端末では再生できない形式です。';
  $('playerError').hidden = false;
};

$('playerPlay').addEventListener('click', () => player.toggle());
$('playerBack').addEventListener('click', () => player.skip(-5));
$('playerFwd').addEventListener('click', () => player.skip(5));
$('playerSeek').addEventListener('input', (e) => {
  seeking = true;
  $('playerPos').textContent = formatTime((Number(e.target.value) / 1000) * player.duration);
});
$('playerSeek').addEventListener('change', (e) => {
  seeking = false;
  player.seek((Number(e.target.value) / 1000) * player.duration);
});
document.querySelectorAll('#playerRates button').forEach((b) => {
  b.addEventListener('click', () => player.setRate(Number(b.dataset.rate)));
});
$('loopA').addEventListener('click', () => player.setA());
$('loopB').addEventListener('click', () => player.setB());
$('loopClear').addEventListener('click', () => player.clearLoop());

// ---------- 切り取り（元の録音は残し、選んだ範囲を新しい録音として保存する） ----------
function renderTrim(trim) {
  $('trimRange').textContent = `${formatTimeFine(trim.start)} 〜 ${formatTimeFine(trim.end)}（${(trim.end - trim.start).toFixed(1)}秒）`;
}

function closeTrim() {
  waveform.stopTrim();
  $('trimPanel').hidden = true;
  $('trimOpen').hidden = false;
  $('trimError').hidden = true;
  player.clearLoop();
}

waveform.onTrimChange = renderTrim;

$('trimOpen').addEventListener('click', () => {
  if (!waveform.peaks) return;
  player.pause();
  player.clearLoop();
  renderTrim(waveform.startTrim());
  $('trimOpen').hidden = true;
  $('trimPanel').hidden = false;
});
$('trimCancel').addEventListener('click', closeTrim);
$('trimSetStart').addEventListener('click', () => {
  const t = waveform.trim;
  t.start = Math.min(player.position, t.end - 0.1);
  waveform.draw();
  renderTrim(t);
});
$('trimSetEnd').addEventListener('click', () => {
  const t = waveform.trim;
  t.end = Math.max(player.position, t.start + 0.1);
  waveform.draw();
  renderTrim(t);
});
// 範囲を聞く：くり返しの仕組みを使って、範囲の頭から鳴らす
$('trimPreview').addEventListener('click', () => {
  const t = waveform.trim;
  player.loopA = t.start;
  player.loopB = t.end;
  player.seek(t.start);
  if (!player.playing) player.toggle();
});
$('trimSave').addEventListener('click', async () => {
  const rec = recordings.find((r) => r.id === selectedId);
  const t = waveform.trim;
  if (!rec || !t) return;
  $('trimSave').disabled = true;
  $('trimError').hidden = true;
  try {
    player.pause();
    const buffer = await getAudioContext().decodeAudioData(await rec.blob.arrayBuffer());
    let blob;
    try {
      // 小さくするため MP3 にする。変換のプログラムを読み込めないとき（電波がないなど）は WAV で保存する
      blob = await encodeMp3Range(buffer, t.start, t.end, (ratio) => {
        $('trimSave').textContent = `保存しています… ${Math.round(ratio * 100)}%`;
      });
    } catch (mp3Error) {
      blob = encodeWavRange(buffer, t.start, t.end);
    }
    closeTrim();
    await addRecordingFromBlob(blob, `${displayName(rec)}（切り取り）`.slice(0, 60));
  } catch (e) {
    $('trimError').textContent = 'この録音は切り取れませんでした。';
    $('trimError').hidden = false;
  }
  $('trimSave').textContent = 'この範囲を保存';
  $('trimSave').disabled = false;
});

// ---------- ファイルの取り込み ----------
// 長さを調べる（読めないときは 0）
function audioDuration(blob) {
  return new Promise((resolve) => {
    const audio = useSpeakerFor(new Audio());
    const url = URL.createObjectURL(blob);
    const done = (value) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(value) ? value : 0);
    };
    audio.addEventListener('loadedmetadata', () => {
      if (audio.duration !== Infinity) return done(audio.duration);
      audio.currentTime = 1e101;
      audio.addEventListener('timeupdate', () => done(audio.duration), { once: true });
    });
    audio.addEventListener('error', () => done(0));
    setTimeout(() => done(0), 8000);
    audio.preload = 'metadata';
    audio.src = url;
  });
}

$('importButton').addEventListener('click', () => $('importInput').click());
$('importInput').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files);
  e.target.value = ''; // 同じファイルをもう一度選べるようにする
  let first = null;
  for (const file of files) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const type = file.type || MIME_TYPES[ext] || '';
    if (!type.startsWith('audio/') && !MIME_TYPES[ext]) continue;
    const blob = new Blob([file], { type: type || 'audio/mp4' });
    const rec = {
      id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      duration: await audioDuration(blob),
      blob,
      name: file.name.replace(/\.[^.]+$/, '').slice(0, 40),
      fileName: file.name,
      imported: true,
    };
    recordings.unshift(rec);
    await storeRecording(rec);
    if (!first) first = rec;
  }
  renderRecordings();
  if (first) {
    openInPlayer(first, false);
  } else if (files.length) {
    alert('音声ファイルを選んでください。');
  }
});

let recLoudest = 0; // 録音を始めてからいちばん大きかった音（マイクの音が入っているかの確認）
recorder.onLevel = (level, seconds) => {
  $('levelBar').style.width = `${level * 100}%`;
  $('recTime').textContent = formatTime(seconds);
  if (seconds < 0.3) recLoudest = 0;
  recLoudest = Math.max(recLoudest, level);
  if (seconds > 3 && seconds < 3.2 && recLoudest < 0.08) {
    showRecError('マイクの音が入っていないようです。いったん録音を止めて、「時計で操作」を使っているときは受け付けを一度やめてから、もう一度試してください。');
  }
};

function showRecError(message) {
  $('recError').textContent = message;
  $('recError').hidden = false;
}

// 録音しながら何かを鳴らしているとき：'scale'（音階）、'overdub'（録音に合わせて）
let recordingMode = null;
let recordingName = null; // 録り終えたときに付ける名前

// 戻り値：録音を始められたら true
// 時計からの操作を受け付けている間、開いたままにしているマイク（録音ボタンでもこれを使い、2つ目を開かない）
let sharedMic = null;

// マイクがまだ使えるか（iPhone は、ほかのアプリに切り替えたときなどに、だまって止めることがある）
function micAlive(stream) {
  const track = stream && stream.getAudioTracks()[0];
  return !!track && track.readyState === 'live' && !track.muted;
}

async function startRecording({ withMetronome = settings.recWithMetronome, onError = showRecError, stream = null } = {}) {
  if (!stream && sharedMic) stream = sharedMic;
  if (stream && !micAlive(stream)) {
    // 止まっていたら開き直す（画面を触ったときなら開ける。時計からのときは失敗することがある）
    try {
      const fresh = await openMicrophone();
      if (stream === sharedMic) {
        closeMicrophone(sharedMic);
        sharedMic = fresh;
      }
      stream = fresh;
    } catch (e) {
      onError('マイクが止まっています。「時計で操作」の受け付けを一度やめて、もう一度押してください。');
      return false;
    }
  }
  $('recError').hidden = true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    onError('このブラウザ（またはこの開き方）では録音できません。');
    return false;
  }
  stopTuner();
  stopDrone();
  player.pause(); // 再生中の音が録音に入らないようにする
  try {
    await recorder.start(stream);
  } catch (e) {
    onError(micErrorMessage(e));
    return false;
  }
  usage.track('recorder');
  showMicInUse(recorder.stream);
  // 部屋に入っているときは、部屋のメトロノームに合わせて録音する（勝手に鳴らし始めない）
  if (withMetronome && !metronome.isRunning && !syncHooks.active()) {
    await startMetronome();
    metronomeStartedByRecorder = true;
  }
  $('recButton').classList.add('recording');
  $('recStatus').textContent = '録音中…もう一度押すと止まります';
  document.querySelector('.tab[data-panel="recorder"]').classList.add('recording');
  keepScreenOn(true);
  return true;
}

async function stopRecording() {
  if (!recorder.isRecording) return;
  // 一緒に鳴らしていた音階や録音も止める
  const mode = recordingMode;
  const name = recordingName;
  recordingMode = null;
  recordingName = null;
  if (mode === 'scale') scalePlayer.stop();
  if (mode === 'overdub') player.pause();
  renderRecordingModes();

  const { blob, duration } = await recorder.stop();
  if (metronomeStartedByRecorder) {
    stopMetronome();
    metronomeStartedByRecorder = false;
  }
  $('recButton').classList.remove('recording');
  $('recStatus').textContent = '押すと録音を始めます';
  $('levelBar').style.width = '0%';
  $('recTime').textContent = '0:00';
  document.querySelector('.tab[data-panel="recorder"]').classList.remove('recording');
  keepScreenOn(false);

  const rec = { id: `rec-${Date.now()}`, createdAt: Date.now(), duration, blob };
  if (name) rec.name = name.slice(0, 40);
  recordings.unshift(rec);
  await storeRecording(rec);
  renderRecordings();
  openInPlayer(rec, false); // 録り終えたらすぐ聞き返せるように、プレーヤーで開いておく
}

// 鳴らし終わったあと、スピーカーの音の余韻まで録ってから止める
function finishRecordingSoon() {
  const mode = recordingMode;
  if (!mode || mode === 'finishing') return;
  recordingMode = 'finishing';
  // 途中で止めたときは、鳴らしていた音階や録音をすぐ止める
  if (mode === 'scale') scalePlayer.stop();
  if (mode === 'overdub') player.pause();
  renderRecordingModes();
  setTimeout(() => stopRecording(), 600);
}

function renderRecordingModes() {
  const scaleRec = recordingMode === 'scale';
  const overdub = recordingMode === 'overdub';
  $('scaleRecord').innerHTML = `<span class="rec-dot"></span>${scaleRec ? '録音を止める' : '録音しながら再生'}`;
  $('scaleRecord').classList.toggle('recording', scaleRec);
  $('playerOverdub').innerHTML = `<span class="rec-dot"></span>${overdub ? '録音を止める' : '合わせて録音'}`;
  $('playerOverdub').classList.toggle('recording', overdub);
}

// ① 音階を鳴らしながら録音する（スピーカーの音階と自分の演奏を、マイクでまとめて録る）
$('scaleRecord').addEventListener('click', async () => {
  if (recordingMode === 'scale') {
    finishRecordingSoon();
    return;
  }
  if (recorder.isRecording) return; // ほかの録音の最中
  $('scaleRecError').hidden = true;
  scalePlayer.stop();
  const started = await startRecording({
    withMetronome: false,
    onError: (message) => {
      $('scaleRecError').textContent = message;
      $('scaleRecError').hidden = false;
    },
  });
  if (!started) return;
  const scale = currentScale();
  const type = SCALE_TYPES.find((t) => t.id === settings.scaleType);
  recordingMode = 'scale';
  recordingName = `${scale.up[0].name} ${type.name}（録音）`;
  renderRecordingModes();
  await startScale();
});

// ② 録音に合わせて録音する（スピーカーで元の録音を鳴らし、自分の演奏とまとめて録る）
$('playerOverdub').addEventListener('click', async () => {
  if (recordingMode === 'overdub') {
    finishRecordingSoon();
    return;
  }
  if (recorder.isRecording) return;
  const base = recordings.find((r) => r.id === selectedId);
  if (!base) return;
  $('playerError').hidden = true;
  const started = await startRecording({
    withMetronome: false,
    onError: (message) => {
      $('playerError').textContent = message;
      $('playerError').hidden = false;
    },
  });
  if (!started) return;
  recordingMode = 'overdub';
  recordingName = `${displayName(base)} に合わせて`;
  renderRecordingModes();
  player.clearLoop();
  player.seek(0);
  player.toggle();
});

// 元の録音が最後まで鳴ったら、録音も止める
player.audio.addEventListener('ended', () => {
  if (recordingMode === 'overdub') finishRecordingSoon();
});

$('recButton').addEventListener('click', () => {
  if (recorder.isRecording) {
    stopRecording();
  } else {
    startRecording();
  }
});

// 使うマイク：外付けのレコーダーやUSBマイクを選ぶ（名前はマイクを一度使うと出てくる）
setPreferredMic(settings.micId);
async function renderMicChoices() {
  let mics = [];
  try { mics = await listMicrophones(); } catch (e) { /* 一覧がとれないときは「おまかせ」だけ */ }
  const sel = $('recMic');
  sel.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = ''; auto.textContent = 'おまかせ';
  sel.appendChild(auto);
  mics.forEach((m, i) => {
    const o = document.createElement('option');
    o.value = m.deviceId;
    o.textContent = m.label || `マイク ${i + 1}`;
    sel.appendChild(o);
  });
  if (settings.micId && !mics.some((m) => m.deviceId === settings.micId)) {
    const o = document.createElement('option');
    o.value = settings.micId; o.textContent = '前に選んだマイク（いまはつながっていません）';
    sel.appendChild(o);
  }
  sel.value = settings.micId || '';
}
$('recMic').addEventListener('change', (e) => {
  settings.micId = e.target.value;
  setPreferredMic(settings.micId);
  saveSettings(settings);
});
$('recMic').addEventListener('focus', renderMicChoices);
if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', renderMicChoices);
}
renderMicChoices();

// 音を出す場所：外付けレコーダーのスピーカーではなく、本体や Bluetooth から鳴らす（選べる端末だけ）
setPreferredSpeaker(settings.speakerId);
async function renderSpeakerChoices() {
  let outs = [];
  if (canPickSpeaker) {
    try { outs = await listSpeakers(); } catch (e) { /* 一覧がとれないときは選べない扱い */ }
  }
  // Android の Chrome は「出口を選ぶ」機能はあっても、スピーカーの一覧を教えてくれない → 選ぶ欄は出さず、本体での切り替え方を案内する
  const pickable = canPickSpeaker && outs.length > 0;
  $('speakerRow').hidden = !pickable;
  $('speakerNote').hidden = pickable || !/Android/i.test(navigator.userAgent);
  if (!pickable) return;
  const sel = $('outSpeaker');
  sel.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = ''; auto.textContent = 'おまかせ';
  sel.appendChild(auto);
  outs.forEach((d, i) => {
    const o = document.createElement('option');
    o.value = d.deviceId; o.textContent = d.label || `スピーカー ${i + 1}`;
    sel.appendChild(o);
  });
  sel.value = outs.some((d) => d.deviceId === settings.speakerId) ? settings.speakerId : '';
}
$('outSpeaker').addEventListener('change', (e) => {
  settings.speakerId = e.target.value;
  setPreferredSpeaker(settings.speakerId);
  saveSettings(settings);
});
$('outSpeaker').addEventListener('focus', renderSpeakerChoices);
if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', renderSpeakerChoices);
}
renderSpeakerChoices();

// 録音を始めたら、実際に使っているマイクの名前を出す（外付けを選べているか確かめられる）
function showMicInUse(stream) {
  const track = stream && stream.getAudioTracks()[0];
  $('recMicNow').textContent = track && track.label ? `使っているマイク：${track.label}` : '';
  $('recMicNow').hidden = !(track && track.label);
  renderMicChoices();
  renderSpeakerChoices(); // マイクを許可すると、スピーカーの名前も出るようになる
}

$('recWithMetronome').checked = settings.recWithMetronome;
$('recWithMetronome').addEventListener('change', (e) => {
  settings.recWithMetronome = e.target.checked;
  saveSettings(settings);
});

// ---------- 初期表示 ----------
renderRecordingModes();
setA4(settings.a4);
setTunerSensitivity(settings.tunerSensitivity);
loadRecordings();

metronome.beats = settings.beats;
metronome.accent = settings.accent;
metronome.setRhythm(settings.rhythm);
metronome.sound = settings.metroSound;
renderRhythms();
renderToggles();
$('miniIcon').innerHTML = MINI_PLAY;
$('beatsSelect').value = settings.beats;
$('ensBeats').value = settings.beats;
$('accentCheck').checked = settings.accent;
setBpm(settings.bpm);
renderBeatDots();

// ---------- 外から開かれたときの指定（譜面ファイルなどのアプリから） ----------
// ?tab=metronome|tuner|scale|recorder|ensemble  ?bpm=120  ?beats=3
// 使った指定は URL から消す（再読み込みで同じ指定がくり返されないように）。?room= などはそのまま
(function applyLaunchParams() {
  const q = new URLSearchParams(location.search);
  if (!q.has('tab') && !q.has('bpm') && !q.has('beats')) return;
  const bpm = Number(q.get('bpm'));
  if (bpm >= 30 && bpm <= 240) setBpm(bpm);
  const beats = Number(q.get('beats'));
  if (beats >= 1 && beats <= 7 && beats !== settings.beats) {
    $('beatsSelect').value = String(beats);
    $('beatsSelect').dispatchEvent(new Event('change'));
  }
  const tab = q.get('tab');
  if (tab && PANEL_ORDER.includes(tab)) showPanel(tab);
  ['tab', 'bpm', 'beats'].forEach((k) => q.delete(k));
  const rest = q.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
})();

setScaleBpm(settings.scaleBpm);
renderScale();

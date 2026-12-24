// 12/24・12/25 だけのサプライズ：サンタさんが「そろそろ配りに行かないと」と呼ぶ → 押すとトナカイと空へ → そりでもどってきて、画面の真ん中にプレゼント箱を置いていく。
// 箱を開けると、トランペットのジングルベルと紙ふぶき、そして自分あてのカード（js/xmas-cards.js、本人のアプリだけが開ける）
// ためしに見るとき：アドレスの最後に ?xmas=1（その端末で 24・25 日のふりをする。?xmas=0 でもどす）

(function () {
  const q = location.search.match(/[?&]xmas=([01])\b/);
  if (q) localStorage.setItem('zankyo-xmas-test', q[1]);
  const d = new Date();
  const CARD_YEAR = 2026; // カードの文を書いた年。この年だけ出す（また出すときは、カードを書き直してからこの年を変える）
  const real = d.getFullYear() === CARD_YEAR && d.getMonth() === 11 && (d.getDate() === 24 || d.getDate() === 25);
  const PREVIEW = /\/preview\//.test(location.pathname); // お試し版：いつでも 24日のふり。開くたびに最初から
  if (!real && !PREVIEW && localStorage.getItem('zankyo-xmas-test') !== '1') return;
  document.documentElement.classList.add('theme-xmas', 'xmas-day');

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const YEAR = d.getFullYear();
  const OPENED = `zankyo-xmas-opened-${YEAR}${real ? '' : '-test'}`; // ためしに開けても、本番の日は新しい箱
  const store = PREVIEW ? { getItem: () => null, setItem: () => {} } : localStorage; // お試し版は覚えない（開き直すと最初から）
  const SVG = window.XMAS_SVG || {};

  // サンタさんたちの特別なおしゃべり（押すたびに順番に）
  window.XMAS_SPECIAL_LINES = [
    ['メリークリスマス！', '箱、もう開けた？🎁', 'そりの運転、まだ練習中…', '今夜はハイトーンで帰るぞ', 'ホッホッホー♪（B♭で）', 'プレゼントは音楽じゃ！'],
    ['シャンシャン♪', '鼻が赤いのはチューニング中だから', '今年はリードトナカイ！', 'そりの上でロングトーン', 'ぼくもタンギングできるよ'],
    ['メリークリスマス！', '雪で音が吸われちゃう〜', '溶ける前に合奏しよ', 'マウスピース冷たい…', 'となりの箱、気になる？'],
    ['キラキラ✨', '今日のてっぺんの星はハイB♭', 'オーナメントは音符です', '来年もみんなと♪', 'ピカピカに光ってるでしょ'],
  ];

  // ---------- そり（サンタさんとトナカイ2頭） ----------
  function makeSled() {
    const sled = document.createElement('div');
    sled.className = 'xmas-sled';
    sled.setAttribute('aria-hidden', 'true');
    const deer = `<svg viewBox="0 0 64 64">${SVG.reindeer || ''}</svg>`;
    sled.innerHTML = `${deer}${deer}<span class="xmas-rein"></span>
      <span class="xmas-sleigh"><svg viewBox="0 0 64 64">${SVG.santa || ''}</svg>
        <svg class="xmas-sleigh-body" viewBox="0 0 80 40"><path d="M6 6h52c10 0 14 8 14 16v6H14C8 28 6 20 6 12Z" fill="#c81e2a"/><path d="M14 22h58" stroke="#ffd54a" stroke-width="3"/><path d="M2 36h64c6 0 10-3 10-8" fill="none" stroke="#e3c26a" stroke-width="3.5" stroke-linecap="round"/><path d="M20 28v8M52 28v8" stroke="#e3c26a" stroke-width="3"/></svg>
      </span>`;
    return sled;
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // 動きが終わるのを待つ（止まった端末でも先へ進めるように、時間がきたら次へ）
  const anim = (el, frames, opt) => {
    const a = el.animate(frames, Object.assign({ fill: 'forwards' }, opt));
    return Promise.race([a.finished.catch(() => {}), wait((opt.duration || 0) + (opt.delay || 0) + 400)]);
  };

  // ---------- 箱を開けるまで：サンタさんが「そろそろ配りに行かないと」と呼ぶ ----------
  // 押すと、トナカイと歩きだして空へ → そりで画面の真ん中にもどってきて、プレゼントを置いていく
  function callSanta() {
    const friends = document.querySelectorAll('.xmas-santa');
    const santa = friends[0];
    const deer = friends[1];
    if (!santa) return placeBox(true, true);
    const pair = [santa, deer].filter(Boolean);
    pair.forEach((el) => el.classList.add('xmas-calling'));
    const call = document.createElement('span');
    call.className = 'xmas-call';
    call.innerHTML = 'そろそろ、プレゼントを<br>配りに行かないと…🎁<small>ここを押してね 🎅</small><small class="xmas-call-sound">🔊 押すと音楽が鳴ります</small>';
    santa.appendChild(call);
    loadMusic();
    const go = async (ev) => {
      ev.stopImmediatePropagation(); // いつもの「押すとしゃべる」は、このときはお休み
      ev.preventDefault();
      santa.removeEventListener('click', go, true);
      playMusic(); // 押したら、すぐ音楽スタート
      call.textContent = 'よし、行ってくるぞ！';
      call.classList.add('go');
      if (!calm) {
        const step = (x, y) => ({ transform: `translate(${x}px, ${y}px)` });
        await Promise.all(pair.map((el) => anim(el, [step(0, 0), step(30, -8), step(60, 0), step(90, -8), step(120, 0), step(150, -8), step(180, 0)], { duration: 1700, easing: 'linear' }))); // とことこ
        call.remove();
        await Promise.all(pair.map((el, i) => anim(el, [step(180, 0), { transform: `translate(${innerWidth}px, -${innerHeight * 0.8}px) rotate(-25deg) scale(.5)` }], { duration: 900, delay: i * 120, easing: 'cubic-bezier(.55,0,.9,.45)' }))); // ピューッ
        pair.forEach((el) => { el.style.visibility = 'hidden'; });
        await wait(1000);
        await sledBack();
      } else {
        call.remove();
        placeBox(true, true);
      }
      // 仲間は、もとの場所へ（下からひょっこり）
      pair.forEach((el) => {
        el.getAnimations().forEach((a) => { if (!a.animationName) a.cancel(); });
        el.classList.remove('xmas-calling');
        el.style.visibility = '';
        if (!calm) el.animate([{ transform: 'translateY(60px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 700, easing: 'ease-out' });
      });
    };
    santa.addEventListener('click', go, true);
  }

  // そりが右から画面の真ん中へ来て止まり、箱を落として、左へ去っていく
  async function sledBack() {
    const sled = makeSled();
    sled.classList.add('back');
    const say = document.createElement('span');
    say.className = 'xmas-sled-say';
    say.textContent = 'プレゼントを持ってきたよ！🎁';
    sled.appendChild(say);
    document.body.appendChild(sled);
    const W = innerWidth;
    const stop = -(W / 2 + sled.offsetWidth / 2);
    await anim(sled, [{ transform: 'translate(0, 50px) rotate(-4deg)' }, { transform: `translate(${stop}px, 0)` }], { duration: 2400, easing: 'cubic-bezier(.2,.7,.35,1)' });
    say.classList.add('on');
    await wait(900);
    placeBox(true, true);
    await wait(1500);
    say.classList.remove('on');
    await anim(sled, [{ transform: `translate(${stop}px, 0)` }, { transform: `translate(${-W - 300}px, -70px) rotate(-6deg)` }], { duration: 1900, easing: 'ease-in' });
    sled.remove();
  }

  // ---------- プレゼント箱 ----------
  const box = document.createElement('button');
  box.className = 'xmas-gift';
  box.setAttribute('aria-label', 'サンタさんからのプレゼント');
  box.innerHTML = `<span class="xmas-gift-tag">あけてね</span>
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <rect x="8" y="28" width="48" height="32" rx="3" fill="#d4282f"/>
      <rect x="28" y="28" width="8" height="32" fill="#ffd54a"/>
      <g class="xmas-gift-lid">
        <rect x="4" y="18" width="56" height="12" rx="3" fill="#e5383f"/>
        <rect x="28" y="18" width="8" height="12" fill="#ffd54a"/>
        <path d="M32 18c-6-10-18-10-16-3 1 4 10 4 16 3Zm0 0c6-10 18-10 16-3-1 4-10 4-16 3Z" fill="#ffd54a" stroke="#d9a520" stroke-width="1.2"/>
      </g>
    </svg>`;
  function placeBox(drop, center) {
    if (store.getItem(OPENED)) box.classList.add('opened');
    if (center) box.classList.add('center'); // 開けるまでは画面の真ん中に大きく
    if (drop && !calm) box.classList.add('drop');
    document.body.appendChild(box);
  }

  // ---------- トランペットのジングルベル（押したときだけ鳴る） ----------
  // 音楽：タカシさんの録音があればそれを、なければ作った音のジングルベル
  const MUSIC_FILE = 'sounds/xmas-jingle.wav'; // タカシさんのトランペット（Daily Score で録音、2026-12-21）
  let music = null;
  let musicStarted = false;
  function loadMusic() {
    if (MUSIC_FILE && !music) { try { music = new Audio(MUSIC_FILE); music.preload = 'auto'; } catch (e) { music = null; } }
  }
  function playMusic() {
    musicStarted = true;
    loadMusic();
    if (music) {
      music.currentTime = 0;
      music.play().catch(() => jingle());
    } else jingle();
  }

  function jingle() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ac = new AC();
      const out = ac.createGain();
      out.gain.value = 0.22;
      out.connect(ac.destination);
      const N = { C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, C6: 1046.5 };
      const tune = [['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['G5', 1], ['C5', 1.5], ['D5', 0.5], ['E5', 4]];
      const beat = 0.2;
      let t = ac.currentTime + 0.08;
      tune.forEach(([n, len]) => {
        const dur = len * beat;
        const o = ac.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = N[n];
        const vib = ac.createOscillator();
        const vg = ac.createGain();
        vib.frequency.value = 5.5;
        vg.gain.setValueAtTime(0, t);
        vg.gain.linearRampToValueAtTime(len >= 2 ? 5 : 0, t + dur);
        vib.connect(vg).connect(o.frequency);
        const f = ac.createBiquadFilter(); // 吹き始めに明るく開く、金管らしい音
        f.type = 'lowpass';
        f.Q.value = 2;
        f.frequency.setValueAtTime(600, t);
        f.frequency.linearRampToValueAtTime(3200, t + 0.05);
        f.frequency.exponentialRampToValueAtTime(1800, t + dur);
        const g = ac.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(1, t + 0.03);
        g.gain.setValueAtTime(0.85, t + Math.max(0.05, dur - 0.06));
        g.gain.linearRampToValueAtTime(0, t + dur - 0.01);
        o.connect(f).connect(g).connect(out);
        o.start(t); vib.start(t);
        o.stop(t + dur); vib.stop(t + dur);
        t += dur;
      });
      // 鈴（シャンシャン）
      for (let i = 0; i < 12; i++) {
        const bt = ac.currentTime + 0.08 + i * beat;
        const b = ac.createOscillator();
        const bg = ac.createGain();
        b.type = 'triangle';
        b.frequency.value = 2600 + (i % 3) * 420;
        bg.gain.setValueAtTime(0.0001, bt);
        bg.gain.exponentialRampToValueAtTime(0.18, bt + 0.005);
        bg.gain.exponentialRampToValueAtTime(0.0001, bt + 0.12);
        b.connect(bg).connect(out);
        b.start(bt); b.stop(bt + 0.13);
      }
      setTimeout(() => ac.close(), (t - ac.currentTime + 0.5) * 1000);
    } catch (e) {}
  }

  // ---------- 紙ふぶき ----------
  function confetti() {
    if (calm) return;
    const COLORS = ['#e3242b', '#ffd54a', '#2f8a52', '#3b82f6', '#ffffff', '#f7a8b0'];
    const r = box.getBoundingClientRect();
    for (let i = 0; i < 46; i++) {
      const c = document.createElement('i');
      c.className = 'xmas-confetti';
      const a = (-160 + Math.random() * 140) * (Math.PI / 180);
      const dist = 120 + Math.random() * 220;
      c.style.left = `${r.left + r.width / 2}px`;
      c.style.top = `${r.top + 16}px`;
      c.style.background = COLORS[i % COLORS.length];
      c.style.setProperty('--dx', `${Math.cos(a) * dist}px`);
      c.style.setProperty('--dy', `${Math.sin(a) * dist}px`);
      c.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
      c.style.animationDelay = `${Math.random() * 0.15}s`;
      document.body.appendChild(c);
      setTimeout(() => c.remove(), 2400);
    }
  }

  // ---------- カード（本人の番号で鍵を開ける） ----------
  function myId() {
    try {
      const c = JSON.parse(localStorage.getItem('zankyo-club-cache') || 'null');
      return (c && c.data && c.data.me) || '';
    } catch (e) {
      return '';
    }
  }
  function myName(id) {
    try {
      const c = JSON.parse(localStorage.getItem('zankyo-club-cache') || 'null');
      const m = c && c.data && c.data.state && c.data.state.members && c.data.state.members[id];
      return (m && m.name) || '';
    } catch (e) {
      return '';
    }
  }
  const enc = (s) => new TextEncoder().encode(s);
  const sha = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  async function openCard(id) {
    if (!id || typeof XMAS_CARDS !== 'object' || !crypto.subtle) return '';
    const salt = 'zankyo-xmas-2026:';
    const slot = hex(await sha(enc('slot:' + salt + id))).slice(0, 16);
    const sealed = XMAS_CARDS[slot];
    if (!sealed) return '';
    const key = await sha(enc(salt + id));
    const data = Uint8Array.from(atob(sealed), (ch) => ch.charCodeAt(0));
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 32) {
      const ctr = new Uint8Array(key.length + 4);
      ctr.set(key);
      new DataView(ctr.buffer).setUint32(key.length, i / 32);
      const block = await sha(ctr);
      for (let j = 0; j < 32 && i + j < data.length; j++) out[i + j] = data[i + j] ^ block[j];
    }
    return new TextDecoder().decode(out);
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function showCard() {
    const id = myId();
    let text = '';
    try { text = await openCard(id); } catch (e) {}
    const mine = !!text;
    if (!mine) text = typeof XMAS_CARD_ALL === 'string' && XMAS_CARD_ALL ? XMAS_CARD_ALL : 'メリークリスマス！\n来年もいっしょに、いい音を。';
    let to = mine ? `${myName(id)}さんへ` : '残響のみんなへ';
    const custom = text.match(/^@to (.+)\n/); // 宛名を変えたカード（例：もんちゃんへ）
    if (custom) {
      to = custom[1].trim();
      text = text.slice(custom[0].length);
    }
    if (to === 'さんへ') to = '残響のみんなへ';
    const wrap = document.createElement('div');
    wrap.className = 'xmas-card-wrap';
    wrap.innerHTML = `<div class="xmas-card" role="dialog" aria-label="クリスマスカード">
      <div class="xmas-card-tree"><svg viewBox="0 0 64 64" aria-hidden="true">${SVG.tree || ''}</svg></div>
      <div class="xmas-card-hd">Merry Christmas</div>
      <div class="xmas-card-to">${esc(to)}</div>
      <div class="xmas-card-tx">${esc(text)}</div>
      <div class="xmas-card-ft">${YEAR}.12 ・ 残響</div>
      <button class="xmas-card-close">とじる</button>
    </div>`;
    const close = () => {
      wrap.classList.add('bye');
      setTimeout(() => wrap.remove(), 300);
    };
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap || e.target.classList.contains('xmas-card-close')) close();
    });
    document.body.appendChild(wrap);
  }

  let busy = false;
  box.addEventListener('click', () => {
    if (busy) return;
    busy = true;
    box.classList.remove('drop');
    box.classList.add('open');
    if (!musicStarted) playMusic(); // サンタさんのところで鳴らしていなければ、ここで
    setTimeout(confetti, 350);
    setTimeout(() => {
      showCard();
      store.setItem(OPENED, '1');
      box.classList.remove('open', 'center');
      box.classList.add('opened');
      busy = false;
    }, 1100);
  });

  function start() {
    if (!document.body) return setTimeout(start, 50);
    const opened = !!store.getItem(OPENED);
    if (opened) return placeBox(false);
    callSanta();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

// 日本の祝日（計算で出すので、電波がなくても、来年以降も使える。2022年以降の決まり）
// Holidays.name('2027-01-11') → '成人の日'（祝日でなければ ''）
// 法律が変わって祝日が増えた・動いたときは、ここを直す

const Holidays = (() => {
  const cache = {};
  const pad = (n) => String(n).padStart(2, '0');
  const key = (dt) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;

  function year(y) {
    if (cache[y]) return cache[y];
    const h = {};
    const put = (m, d, name) => { h[`${y}-${pad(m)}-${pad(d)}`] = name; };
    // m月の第n月曜
    const monday = (m, n) => 1 + ((8 - new Date(y, m - 1, 1).getDay()) % 7) + (n - 1) * 7;
    const equinox = (base) => Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
    put(1, 1, '元日');
    put(1, monday(1, 2), '成人の日');
    put(2, 11, '建国記念の日');
    put(2, 23, '天皇誕生日');
    put(3, equinox(20.8431), '春分の日');
    put(4, 29, '昭和の日');
    put(5, 3, '憲法記念日');
    put(5, 4, 'みどりの日');
    put(5, 5, 'こどもの日');
    put(7, monday(7, 3), '海の日');
    put(8, 11, '山の日');
    put(9, monday(9, 3), '敬老の日');
    put(9, equinox(23.2488), '秋分の日');
    put(10, monday(10, 2), 'スポーツの日');
    put(11, 3, '文化の日');
    put(11, 23, '勤労感謝の日');
    const base = Object.keys(h).sort();
    const after = (k, n) => { const [a, b, c] = k.split('-').map(Number); return new Date(a, b - 1, c + n); };
    // 祝日にはさまれた日は休み（敬老の日と秋分の日の間など）
    base.forEach((k) => {
      const mid = key(after(k, 1));
      if (!h[mid] && base.includes(key(after(k, 2)))) h[mid] = '国民の休日';
    });
    // 日曜と重なったら、そのあとの最初の「祝日でない日」が休み
    base.forEach((k) => {
      if (after(k, 0).getDay() !== 0) return;
      let n = 1;
      while (h[key(after(k, n))]) n++;
      h[key(after(k, n))] = '振替休日';
    });
    return (cache[y] = h);
  }

  function name(d) {
    const m = /^(\d{4})-\d{2}-\d{2}/.exec(d || '');
    return m ? year(Number(m[1]))[m[0]] || '' : '';
  }

  // from の日からあとの祝日を n 個
  function upcoming(from, n) {
    const y = Number(from.slice(0, 4));
    return [y, y + 1].flatMap((v) => Object.entries(year(v)))
      .filter(([d]) => d >= from)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(0, n)
      .map(([date, nm]) => ({ date, name: nm }));
  }

  return { name, upcoming };
})();

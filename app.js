(function () {
  'use strict';

  var W = window.MtnWeather;
  var $ = function (id) { return document.getElementById(id); };

  // 정상 부근 대략 위치·고도(m). 예보는 격자 값이라 수백 m 오차는 결과에 거의 영향이 없어요.
  var PRESETS = [
    { name: '한라산 백록담', lat: 33.3617, lon: 126.5292, elev: 1947 },
    { name: '설악산 대청봉', lat: 38.1197, lon: 128.4656, elev: 1708 },
    { name: '지리산 천왕봉', lat: 35.3370, lon: 127.7306, elev: 1915 },
    { name: '덕유산 향적봉', lat: 35.8597, lon: 127.7461, elev: 1614 },
    { name: '오대산 비로봉', lat: 37.7948, lon: 128.5430, elev: 1563 },
    { name: '태백산 장군봉', lat: 37.0969, lon: 128.9162, elev: 1567 },
    { name: '소백산 비로봉', lat: 36.9561, lon: 128.4857, elev: 1439 },
    { name: '가야산 상왕봉', lat: 35.8226, lon: 128.1175, elev: 1430 },
    { name: '월악산 영봉', lat: 36.8530, lon: 128.0830, elev: 1097 },
    { name: '계룡산 천황봉', lat: 36.3411, lon: 127.2036, elev: 845 },
    { name: '북한산 백운대', lat: 37.6590, lon: 126.9876, elev: 836 },
    { name: '관악산 연주대', lat: 37.4437, lon: 126.9637, elev: 629 }
  ];

  var FAV_KEY = 'mw.favs', LAST_KEY = 'mw.last', CACHE_KEY = 'mw.cache';

  /* ---------- 유틸 ---------- */
  function h(tag, props, kids) {
    var el = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
      else if (v != null) el.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) {
      if (c == null) return;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return el;
  }
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 불가 */ } }
  function num(v, d) { return v == null || !isFinite(v) ? '–' : Number(v).toFixed(d || 0); }
  function deg(v) { return v == null || !isFinite(v) ? '–' : Math.round(v) + '°'; }
  function key(p) { return Number(p.lat).toFixed(3) + ',' + Number(p.lon).toFixed(3); }

  /* ---------- 지도 ---------- */
  var map = L.map('map', { zoomControl: false }).setView([36.4, 127.9], 7);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  var topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxZoom: 17, subdomains: 'abc',
    attribution: '© OpenStreetMap contributors, SRTM | © <a href="https://opentopomap.org" target="_blank" rel="noopener">OpenTopoMap</a> (CC-BY-SA)'
  });
  var osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  });
  topo.addTo(map);
  L.control.layers({ '지형도': topo, '일반 지도': osm }, null, { position: 'topright' }).addTo(map);

  var pinIcon = L.divIcon({ className: 'pin', html: '<span></span>', iconSize: [28, 28], iconAnchor: [14, 28] });
  var marker = null;
  function placeMarker(p) {
    if (!marker) marker = L.marker([p.lat, p.lon], { icon: pinIcon, keyboard: false }).addTo(map);
    else marker.setLatLng([p.lat, p.lon]);
  }
  window.addEventListener('resize', function () { map.invalidateSize(); });

  map.on('click', function (e) {
    hideResults();
    select({ name: '선택 지점', lat: e.latlng.lat, lon: e.latlng.lng, elev: null });
  });

  /* ---------- 상태 ---------- */
  var current = null;     // {name, lat, lon, elev}
  var favs = load(FAV_KEY, []);
  var ctrl = null;        // 진행 중 요청 취소용

  function updateHash() {
    if (!current) return;
    var p = new URLSearchParams();
    p.set('ll', current.lat.toFixed(4) + ',' + current.lon.toFixed(4));
    if (current.elev != null) p.set('e', String(Math.round(current.elev)));
    if (current.name) p.set('n', current.name);
    try { history.replaceState(null, '', '#' + p.toString()); } catch (e) { /* 무시 */ }
  }

  function select(p, opt) {
    opt = opt || {};
    var lat = Number(p.lat), lon = Number(p.lon);
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    current = { name: p.name || '선택 지점', lat: lat, lon: lon, elev: (p.elev != null && isFinite(p.elev)) ? Number(p.elev) : null };
    placeMarker(current);
    if (!opt.noMove) map.setView([lat, lon], Math.max(map.getZoom(), 11));
    save(LAST_KEY, current);
    updateHash();
    hideResults();
    loadWeather();
  }

  /* ---------- 예보 가져오기 ---------- */
  function cacheGet(p) {
    var c = load(CACHE_KEY, {});
    return c[key(p) + '|' + (p.elev == null ? '' : Math.round(p.elev))] || null;
  }
  function cachePut(p, json) {
    var c = load(CACHE_KEY, {});
    c[key(p) + '|' + (p.elev == null ? '' : Math.round(p.elev))] = { saved: Date.now(), json: json };
    var ks = Object.keys(c).sort(function (a, b) { return c[b].saved - c[a].saved; });
    ks.slice(8).forEach(function (k) { delete c[k]; });
    save(CACHE_KEY, c);
  }

  async function loadWeather() {
    var p = current;
    if (!p) return;
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    var my = ctrl;
    var timer = setTimeout(function () { my.abort(); }, 15000);
    var box = $('weather');
    box.textContent = '';
    box.appendChild(h('div', { class: 'loading', text: '"' + p.name + '" 예보를 불러오는 중…' }));
    try {
      var res = await fetch(W.buildUrl(p.lat, p.lon, p.elev), { signal: my.signal });
      if (!res.ok) throw new Error('예보 서버 응답 오류 (' + res.status + ')');
      var json = await res.json();
      var model = W.parse(json);
      if (p !== current) return;
      cachePut(p, json);
      render(model, p, null);
    } catch (e) {
      if (p !== current || (e && e.name === 'AbortError' && ctrl !== my)) return; // 새 요청으로 대체됨
      var cached = cacheGet(p);
      if (cached) {
        try { render(W.parse(cached.json), p, cached.saved); return; } catch (e2) { /* 캐시 손상 */ }
      }
      box.textContent = '';
      box.appendChild(h('div', { class: 'error' }, [
        '예보를 불러오지 못했어요. ' + (e && e.name === 'AbortError' ? '응답이 너무 늦습니다.' : '네트워크 상태를 확인해 주세요.'),
        h('div', { style: 'margin-top:8px' }, [h('button', { class: 'star', style: 'font-size:14px;padding:0 14px;color:inherit', onclick: loadWeather, text: '다시 시도' })])
      ]));
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- 화면 그리기 ---------- */
  function isFav(p) { return favs.some(function (f) { return key(f) === key(p); }); }

  function toggleFav() {
    if (!current) return;
    if (isFav(current)) favs = favs.filter(function (f) { return key(f) !== key(current); });
    else favs.unshift({ name: current.name, lat: current.lat, lon: current.lon, elev: current.elev });
    favs = favs.slice(0, 20);
    save(FAV_KEY, favs);
    renderFavs();
    var s = document.querySelector('.star[data-fav]');
    if (s) { s.classList.toggle('on', isFav(current)); s.setAttribute('aria-pressed', String(isFav(current))); s.textContent = isFav(current) ? '★' : '☆'; }
  }

  function renderFavs() {
    var box = $('favs'); box.textContent = '';
    if (!favs.length) { box.appendChild(h('span', { class: 'empty', text: '별(★)을 눌러 자주 가는 산을 저장하세요.' })); return; }
    favs.forEach(function (f) {
      box.appendChild(h('span', { class: 'chip' }, [
        h('button', { class: 'name', text: f.name, onclick: function () { select(f); } }),
        h('button', {
          class: 'x', 'aria-label': f.name + ' 즐겨찾기 삭제', text: '✕',
          onclick: function () {
            favs = favs.filter(function (x) { return key(x) !== key(f); });
            save(FAV_KEY, favs); renderFavs();
            var s = document.querySelector('.star[data-fav]');
            if (s && current && !isFav(current)) { s.classList.remove('on'); s.textContent = '☆'; s.setAttribute('aria-pressed', 'false'); }
          }
        })
      ]));
    });
  }

  function renderPresets() {
    var box = $('presets');
    PRESETS.forEach(function (p) {
      box.appendChild(h('span', { class: 'chip plain' }, [h('button', { class: 'name', style: 'padding:0', text: p.name, onclick: function () { select(p); } })]));
    });
  }

  function stat(k, v) { return h('div', { class: 'stat' }, [h('div', { class: 'k', text: k }), h('div', { class: 'v', text: v })]); }

  function render(m, p, cachedAt) {
    var box = $('weather'); box.textContent = '';
    var c = m.current, hr0 = m.hours[m.start] || {};
    var info = W.codeInfo(c.code, c.isDay);
    var today = m.days[0] || {};

    // 머리
    var starOn = isFav(p);
    var elevInput = h('input', { type: 'number', inputmode: 'numeric', min: '0', max: '9000', step: '1', placeholder: '자동', id: 'elevIn', 'aria-label': '기준 고도(m)' });
    if (p.elev != null) elevInput.value = String(Math.round(p.elev));
    var applyElev = function () {
      var v = elevInput.value.trim();
      var n = v === '' ? null : Number(v);
      if (n != null && (!isFinite(n) || n < 0 || n > 9000)) { elevInput.focus(); return; }
      current.elev = n; save(LAST_KEY, current); updateHash(); loadWeather();
    };
    elevInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyElev(); } });

    box.appendChild(h('div', { class: 'card' }, [
      h('div', { class: 'head' }, [
        h('div', { class: 't' }, [
          h('h2', { text: p.name }),
          h('div', { class: 'meta', text: Math.abs(p.lat).toFixed(4) + '°' + (p.lat >= 0 ? 'N ' : 'S ') + Math.abs(p.lon).toFixed(4) + '°' + (p.lon >= 0 ? 'E' : 'W') + ' · 예보 기준 고도 ' + Math.round(m.elevation) + ' m' })
        ]),
        h('button', { class: 'star' + (starOn ? ' on' : ''), 'data-fav': '1', 'aria-label': '즐겨찾기', 'aria-pressed': String(starOn), text: starOn ? '★' : '☆', onclick: toggleFav })
      ]),
      h('div', { class: 'elev' }, [
        h('label', { for: 'elevIn', text: '고도 보정(m)' }), elevInput,
        h('button', { type: 'button', text: '적용', onclick: applyElev }),
        h('span', { text: p.elev != null ? '입력한 고도 기준으로 기온을 보정했어요.' : '비워두면 지도 격자 고도 기준이에요. 정상 고도를 넣으면 더 정확해요.' })
      ])
    ]));

    if (cachedAt) {
      var d = new Date(cachedAt);
      box.appendChild(h('div', { class: 'banner', text: '네트워크에 연결할 수 없어 마지막으로 저장된 예보를 보여줍니다. (' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ' 조회)' }));
    }

    // 현재
    var vis = hr0.vis == null ? '–' : (hr0.vis >= 10000 ? '10 km 이상' : (hr0.vis / 1000).toFixed(1) + ' km');
    box.appendChild(h('div', { class: 'card' }, [
      h('h3', { text: '현재 (' + c.time.slice(11, 16) + ' 기준)' }),
      h('div', { class: 'now' }, [
        h('div', { class: 'ic', 'aria-hidden': 'true', text: info.icon }),
        h('div', {}, [
          h('div', { class: 'tmp', text: deg(c.temp) }),
          h('div', { class: 'desc', text: info.text + ' · 체감 ' + deg(c.feels) })
        ])
      ]),
      h('div', { class: 'stats' }, [
        stat('바람', W.windDirName(c.dir) + ' ' + num(c.wind, 1) + ' m/s'),
        stat('돌풍', num(c.gust, 1) + ' m/s'),
        stat('습도', num(c.hum) + '%'),
        stat('구름', num(c.cloud) + '%'),
        stat('시정', vis),
        stat('빙점고도', hr0.fl == null ? '–' : Math.round(hr0.fl) + ' m')
      ])
    ]));

    // 주의 신호
    var adv = W.advisories(m, p.elev);
    box.appendChild(h('div', { class: 'card' }, [
      h('h3', { text: '산행 주의 신호 · 향후 24시간' }),
      h('div', { class: 'adv' }, adv.map(function (a) {
        var tag = { danger: '위험', warn: '주의', info: '참고', ok: '양호' }[a.level];
        return h('div', { class: 'adv-item ' + a.level }, [h('b', { text: tag + ' · ' + a.title }), h('span', { text: a.text })]);
      }))
    ]));

    // 일출·일몰
    if (today.sunrise) {
      box.appendChild(h('div', { class: 'card' }, [
        h('h3', { text: '오늘의 해' }),
        h('div', { class: 'sun' }, [
          h('span', { text: '🌅 일출 ' + today.sunrise.slice(11, 16) }),
          h('span', { text: '🌇 일몰 ' + today.sunset.slice(11, 16) }),
          h('span', { text: '자외선 최대 ' + num(today.uv, 1) })
        ]),
        h('div', { class: 'note', style: 'margin-top:6px', text: '산에서는 일몰 전 하산 완료를 목표로 하세요.' })
      ]));
    }

    // 시간별 (3시간 간격, 48시간)
    var strip = h('div', { class: 'hourly', role: 'list' });
    for (var i = 0; i < 16; i++) {
      var x = m.hours[m.start + i * 3];
      if (!x) break;
      var xi = W.codeInfo(x.code, (+x.time.slice(11, 13) >= 6 && +x.time.slice(11, 13) < 18) ? 1 : 0);
      var hour = x.time.slice(11, 13);
      strip.appendChild(h('div', { class: 'hr', role: 'listitem' }, [
        h('div', { class: 'd', text: (i === 0 || hour === '00') ? (+x.time.slice(5, 7)) + '/' + (+x.time.slice(8, 10)) : ' ' }),
        h('div', { text: W.hh(x.time) }),
        h('div', { class: 'i', 'aria-hidden': 'true', text: xi.icon }),
        h('div', { text: deg(x.temp), style: 'font-weight:650' }),
        h('div', { class: 'p', text: x.pop != null && x.pop >= 20 ? '💧' + Math.round(x.pop) + '%' : ' ' }),
        h('div', { class: 'w', title: W.windDirName(x.dir) }, [
          h('span', { class: 'arr', 'aria-hidden': 'true', style: 'transform:rotate(' + (((x.dir || 0) + 180) % 360) + 'deg)', text: '↑' }),
          ' ' + num(x.wind, 1)
        ])
      ]));
    }
    box.appendChild(h('div', { class: 'card' }, [
      h('h3', { text: '시간별 · 3시간 간격 (바람 m/s, 화살표는 바람이 부는 방향)' }), strip
    ]));

    // 7일
    var tbody = h('tbody');
    m.days.forEach(function (d) {
      var di = W.codeInfo(d.code, 1);
      var rain = d.snow > 0 ? '❄ ' + W.r1(d.snow) + ' cm' : (d.precip > 0 ? W.r1(d.precip) + ' mm' : '–');
      tbody.appendChild(h('tr', {}, [
        h('td', { class: 'day', text: W.dayLabel(d.date, c.time) }),
        h('td', { text: di.icon, title: di.text, 'aria-label': di.text }),
        h('td', { class: 't', text: deg(d.tmin) + ' / ' + deg(d.tmax) }),
        h('td', { text: (d.pop != null ? Math.round(d.pop) + '%' : '–') + ' ' + rain }),
        h('td', { text: num(d.gust, 0) })
      ]));
    });
    box.appendChild(h('div', { class: 'card' }, [
      h('h3', { text: '7일 예보' }),
      h('table', { class: 'days' }, [
        h('thead', {}, [h('tr', {}, [h('th', { text: '날짜' }), h('th', { text: '날씨' }), h('th', { text: '최저/최고' }), h('th', { text: '강수' }), h('th', { text: '돌풍 m/s' })])]),
        tbody
      ])
    ]));

    // 링크·출처
    box.appendChild(h('div', { class: 'card' }, [
      h('h3', { text: '산행 전 꼭 확인하세요' }),
      h('div', { class: 'note', text: '이 앱의 예보는 수치 모델의 격자 값(약 2~11 km)이라 능선·정상부의 실제 바람, 기온, 안개와 크게 다를 수 있어요. 산림청 발표에 따르면 산악지역은 생활권보다 풍속이 최대 3배, 강수량이 최대 2배까지 커지기도 합니다. 출발 전 공식 기상·입산통제 정보를 확인하세요.' }),
      h('div', { class: 'links' }, [
        h('a', { href: 'https://www.weather.go.kr', target: '_blank', rel: 'noopener', text: '기상청 날씨누리' }),
        h('a', { href: 'https://www.forest.go.kr', target: '_blank', rel: 'noopener', text: '산림청 (산악기상·입산통제)' })
      ])
    ]));
    box.appendChild(h('div', { class: 'credit' }, [
      '예보 데이터: ', h('a', { href: 'https://open-meteo.com', target: '_blank', rel: 'noopener', text: 'Open-Meteo.com' }), ' (CC BY 4.0) · 지명 검색: Nominatim / OpenStreetMap · 지도: OpenTopoMap, OpenStreetMap contributors'
    ]));
  }

  /* ---------- 검색 ---------- */
  var TYPE_KO = { peak: '봉우리', volcano: '화산', hill: '언덕', ridge: '능선', saddle: '고개', mountain_range: '산맥', park: '공원', nature_reserve: '자연보호구역', valley: '계곡' };

  function hideResults() { var r = $('results'); r.hidden = true; r.textContent = ''; }

  function showResults(items, msg) {
    var r = $('results'); r.textContent = ''; r.hidden = false;
    if (msg) { r.appendChild(h('li', { class: 'msg', text: msg })); return; }
    items.forEach(function (it) {
      var title = it.name || (it.display_name || '').split(',')[0];
      var region = (it.display_name || '').split(',').slice(1, 4).join(',').trim();
      var tk = TYPE_KO[it.type] ? TYPE_KO[it.type] + ' · ' : '';
      var ele = it.extratags && it.extratags.ele ? parseFloat(String(it.extratags.ele).replace(/,/g, '')) : NaN;
      r.appendChild(h('li', {}, [
        h('button', {
          type: 'button',
          onclick: function () { select({ name: title, lat: it.lat, lon: it.lon, elev: isFinite(ele) ? ele : null }); }
        }, [title + (isFinite(ele) ? ' (' + Math.round(ele) + ' m)' : ''), h('span', { class: 'sub', text: tk + region })])
      ]));
    });
  }

  $('searchForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var q = $('q').value.trim();
    if (!q) return;
    var btn = $('searchBtn'); btn.disabled = true; btn.textContent = '검색 중…';
    try {
      var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&accept-language=ko&extratags=1&q=' + encodeURIComponent(q);
      var res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var list = await res.json();
      if (!list.length) showResults([], '검색 결과가 없어요. 다른 이름이나 "산" 글자를 붙여 보세요.');
      else showResults(list);
    } catch (err) {
      showResults([], '검색에 실패했어요. 네트워크를 확인하고 다시 시도해 주세요.');
    } finally {
      btn.disabled = false; btn.textContent = '검색';
    }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideResults(); });

  $('locate').addEventListener('click', function () {
    if (!navigator.geolocation) { showResults([], '이 기기에서는 위치 기능을 쓸 수 없어요.'); return; }
    navigator.geolocation.getCurrentPosition(function (pos) {
      select({ name: '내 위치', lat: pos.coords.latitude, lon: pos.coords.longitude, elev: null });
    }, function () {
      showResults([], '위치 권한이 없거나 위치를 확인할 수 없어요.');
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
  });

  /* ---------- PWA ---------- */
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; $('install').hidden = false; });
  $('install').addEventListener('click', async function () {
    if (!deferred) return;
    deferred.prompt();
    try { await deferred.userChoice; } catch (e) { /* 무시 */ }
    deferred = null; $('install').hidden = true;
  });
  window.addEventListener('appinstalled', function () { $('install').hidden = true; });
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { /* 무시 */ }); });
  }

  /* ---------- 시작 ---------- */
  renderPresets();
  renderFavs();
  (function init() {
    var p = new URLSearchParams(location.hash.slice(1));
    var ll = (p.get('ll') || '').split(',');
    if (ll.length === 2 && isFinite(ll[0]) && isFinite(ll[1])) {
      var e = p.get('e');
      select({ name: p.get('n') || '선택 지점', lat: +ll[0], lon: +ll[1], elev: e != null && e !== '' && isFinite(e) ? +e : null });
      return;
    }
    var last = load(LAST_KEY, null);
    if (last && isFinite(last.lat) && isFinite(last.lon)) select(last);
  })();
})();

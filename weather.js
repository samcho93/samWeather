/* weather.js - Open-Meteo 요청/해석, 한글 날씨 문구, 산행 주의 신호 계산 (UI와 분리) */
(function (root) {
  'use strict';

  var WX = {
    0: ['맑음', '☀️', '🌙'], 1: ['대체로 맑음', '🌤️', '🌙'], 2: ['구름 조금', '⛅', '☁️'], 3: ['흐림', '☁️'],
    45: ['안개', '🌫️'], 48: ['서리 안개', '🌫️'],
    51: ['약한 이슬비', '🌦️'], 53: ['이슬비', '🌦️'], 55: ['강한 이슬비', '🌧️'],
    56: ['어는 이슬비', '🌧️'], 57: ['강한 어는 이슬비', '🌧️'],
    61: ['약한 비', '🌦️'], 63: ['비', '🌧️'], 65: ['강한 비', '🌧️'],
    66: ['어는 비', '🌧️'], 67: ['강한 어는 비', '🌧️'],
    71: ['약한 눈', '🌨️'], 73: ['눈', '🌨️'], 75: ['강한 눈', '❄️'], 77: ['싸락눈', '🌨️'],
    80: ['약한 소나기', '🌦️'], 81: ['소나기', '🌧️'], 82: ['강한 소나기', '🌧️'],
    85: ['약한 소낙눈', '🌨️'], 86: ['강한 소낙눈', '❄️'],
    95: ['뇌우', '⛈️'], 96: ['우박 동반 뇌우', '⛈️'], 99: ['강한 우박 뇌우', '⛈️']
  };
  var THUNDER = { 95: 1, 96: 1, 99: 1 };

  function codeInfo(code, isDay) {
    var w = WX[code] || ['알 수 없음', '❓'];
    var icon = w[1];
    if (isDay === 0 && w[2]) icon = w[2];
    return { text: w[0], icon: icon };
  }

  var DIRS = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  function windDirName(deg) {
    if (deg == null || !isFinite(deg)) return '';
    var i = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
    return DIRS[i] + '풍';
  }

  var CURRENT = 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day';
  var HOURLY = 'temperature_2m,apparent_temperature,precipitation_probability,precipitation,snowfall,weather_code,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m,freezing_level_height';
  var DAILY = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,snowfall_sum,wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset,uv_index_max';

  // elev: 숫자면 해당 고도 기준으로 기온 보정(정상부 고도 입력용), 아니면 90m DEM 자동
  function buildUrl(lat, lon, elev) {
    var q = [
      'latitude=' + Number(lat).toFixed(4),
      'longitude=' + Number(lon).toFixed(4),
      'current=' + CURRENT,
      'hourly=' + HOURLY,
      'daily=' + DAILY,
      'wind_speed_unit=ms',
      'timezone=auto',
      'forecast_days=7'
    ];
    if (elev != null && isFinite(elev)) q.push('elevation=' + Math.round(elev));
    return 'https://api.open-meteo.com/v1/forecast?' + q.join('&');
  }

  function parse(j) {
    if (!j || !j.hourly || !j.daily || !j.current) throw new Error('예보 데이터 형식이 올바르지 않습니다.');
    var h = j.hourly, d = j.daily, c = j.current;
    var hours = h.time.map(function (t, i) {
      return {
        time: t, temp: h.temperature_2m[i], feels: h.apparent_temperature[i],
        pop: h.precipitation_probability[i], precip: h.precipitation[i], snow: h.snowfall[i],
        code: h.weather_code[i], vis: h.visibility[i], wind: h.wind_speed_10m[i],
        dir: h.wind_direction_10m[i], gust: h.wind_gusts_10m[i], fl: h.freezing_level_height[i]
      };
    });
    var days = d.time.map(function (t, i) {
      return {
        date: t, code: d.weather_code[i], tmax: d.temperature_2m_max[i], tmin: d.temperature_2m_min[i],
        pop: d.precipitation_probability_max[i], precip: d.precipitation_sum[i], snow: d.snowfall_sum[i],
        wind: d.wind_speed_10m_max[i], gust: d.wind_gusts_10m_max[i],
        sunrise: d.sunrise[i], sunset: d.sunset[i], uv: d.uv_index_max[i]
      };
    });
    var key = String(c.time).slice(0, 13), start = 0;
    for (var i = 0; i < hours.length; i++) { if (hours[i].time.slice(0, 13) === key) { start = i; break; } }
    return {
      elevation: j.elevation, timezone: j.timezone,
      current: {
        time: c.time, temp: c.temperature_2m, feels: c.apparent_temperature, hum: c.relative_humidity_2m,
        precip: c.precipitation, code: c.weather_code, cloud: c.cloud_cover, wind: c.wind_speed_10m,
        dir: c.wind_direction_10m, gust: c.wind_gusts_10m, isDay: c.is_day
      },
      hours: hours, days: days, start: start
    };
  }

  /* ---------- 산행 주의 신호 ---------- */
  function nums(arr, key) {
    var out = [];
    arr.forEach(function (x) { var v = x[key]; if (v != null && isFinite(v)) out.push(v); });
    return out;
  }
  function max(a) { return a.length ? Math.max.apply(null, a) : null; }
  function min(a) { return a.length ? Math.min.apply(null, a) : null; }
  function sum(a) { return a.reduce(function (s, v) { return s + v; }, 0); }
  function r1(v) { return Math.round(v * 10) / 10; }
  function hh(t) { return String(t).slice(11, 13) + '시'; }

  var RANK = { danger: 0, warn: 1, info: 2, ok: 3 };

  // summit: 기준 고도(m). 없으면 모델 격자 고도 사용
  function advisories(m, summit) {
    var out = [];
    var span = m.hours.slice(m.start, m.start + 24);
    var span48 = m.hours.slice(m.start, m.start + 48);
    var ref = (summit != null && isFinite(summit)) ? summit : m.elevation;

    // 바람 (기상청 강풍주의보 기준: 평균 14 m/s, 순간 20 m/s 이상)
    var mg = max(nums(span, 'gust')), mw = max(nums(span, 'wind'));
    if (mg != null && mw != null) {
      var txt = '24시간 내 순간 최대 ' + r1(mg) + ' m/s (평균 최대 ' + r1(mw) + ' m/s)';
      if (mg >= 20 || mw >= 14) out.push({ level: 'danger', title: '강풍', text: txt + '. 능선 보행이 어렵고 위험할 수 있어요. 일정 변경을 고려하세요.' });
      else if (mg >= 14 || mw >= 10) out.push({ level: 'warn', title: '강한 바람', text: txt + '. 노출된 능선·암릉에서 균형을 잃기 쉬워요.' });
      else if (mg >= 10) out.push({ level: 'info', title: '다소 강한 바람', text: txt + '. 체감온도가 더 낮아질 수 있어요.' });
    }

    // 뇌우
    for (var i = 0; i < span48.length; i++) {
      if (THUNDER[span48[i].code]) {
        out.push({ level: 'danger', title: '뇌우', text: span48[i].time.slice(5, 10).replace('-', '/') + ' ' + hh(span48[i].time) + '경 뇌우 예보. 능선·정상부 낙뢰 위험이 커서 이 시간대 산행은 피하세요.' });
        break;
      }
    }

    // 강수·적설
    var pSum = sum(nums(span, 'precip')), sSum = sum(nums(span, 'snow')), maxPop = max(nums(span, 'pop'));
    if (sSum >= 1) out.push({ level: 'warn', title: '눈', text: '24시간 내 적설 약 ' + r1(sSum) + ' cm 예상. 미끄럼·길 찾기 어려움에 대비해 아이젠을 준비하세요.' });
    if (pSum >= 10 || (maxPop != null && maxPop >= 70 && pSum >= 3)) out.push({ level: 'warn', title: '비', text: '24시간 내 강수 약 ' + r1(pSum) + ' mm 예상. 암릉·계곡 구간이 미끄럽고 물이 불어날 수 있어요.' });
    else if (maxPop != null && maxPop >= 40 && sSum < 1) out.push({ level: 'info', title: '강수 가능성', text: '강수확률 최대 ' + Math.round(maxPop) + '%. 우비를 챙기세요.' });

    // 한파·폭염 (체감온도)
    var mf = min(nums(span, 'feels')), xf = max(nums(span, 'feels'));
    if (mf != null) {
      if (mf <= -15) out.push({ level: 'danger', title: '혹한', text: '체감온도 최저 ' + r1(mf) + '°C. 동상·저체온 위험이 커요.' });
      else if (mf <= -5) out.push({ level: 'warn', title: '추위', text: '체감온도 최저 ' + r1(mf) + '°C. 방한·방풍 장비와 보온 음료를 챙기세요.' });
      else if (mf <= 0) out.push({ level: 'info', title: '영하권 체감', text: '체감온도 최저 ' + r1(mf) + '°C. 응달·고지대 결빙 가능성이 있어요.' });
    }
    if (xf != null && xf >= 33) out.push({ level: 'warn', title: '무더위', text: '체감온도 최고 ' + r1(xf) + '°C. 온열질환에 주의하고 물을 넉넉히 챙기세요.' });

    // 빙점고도
    var mfl = min(nums(span, 'fl'));
    if (mfl != null && ref != null && ref > mfl) {
      out.push({ level: 'info', title: '빙점고도', text: '빙점고도 최저 약 ' + Math.round(mfl) + ' m. 기준 고도 ' + Math.round(ref) + ' m 부근은 영하일 수 있어 결빙·눈 가능성이 있어요.' });
    }

    // 시정
    var mv = min(nums(span, 'vis'));
    if (mv != null && mv < 1000) out.push({ level: 'warn', title: '시정 불량', text: '시정 최저 약 ' + Math.round(mv) + ' m. 안개·구름으로 길을 잃기 쉬워요. 지도·GPS를 확인하세요.' });

    if (!out.length) out.push({ level: 'ok', title: '양호', text: '24시간 예보에서 특별한 위험 신호가 보이지 않아요. (모델 예보 기준, 참고용)' });
    out.sort(function (a, b) { return RANK[a.level] - RANK[b.level]; });
    return out;
  }

  function verdict(adv) {
    var worst = adv.reduce(function (w, a) { return Math.min(w, RANK[a.level]); }, 3);
    return ['danger', 'warn', 'info', 'ok'][worst];
  }

  /* ---------- 표시용 문자열 ---------- */
  var WD = ['일', '월', '화', '수', '목', '금', '토'];
  function dayLabel(dateStr, todayStr) {
    var p = dateStr.slice(0, 10).split('-').map(Number);
    var wd = WD[new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()];
    var base = p[1] + '/' + p[2] + ' (' + wd + ')';
    if (todayStr) {
      var t = todayStr.slice(0, 10).split('-').map(Number);
      var diff = Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(t[0], t[1] - 1, t[2])) / 86400000);
      if (diff === 0) return '오늘 ' + base;
      if (diff === 1) return '내일 ' + base;
    }
    return base;
  }

  var API = {
    codeInfo: codeInfo, windDirName: windDirName, buildUrl: buildUrl, parse: parse,
    advisories: advisories, verdict: verdict, dayLabel: dayLabel, hh: hh, r1: r1
  };
  root.MtnWeather = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);

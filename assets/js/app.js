/* =========================================================
   彩云天平 · 15 分钟宜居生活圈体检  —— 前端主逻辑
   数据：window.APP_DATA（由 _build/build_bundle.py 打包）
   ========================================================= */
(function () {
  'use strict';

  var S = window.APP_DATA.summary;
  var LAYERS = window.APP_DATA.layers;
  /* ★ 人口底表（_build/build_population.py 生成）：小区/组团户数与人口。
     人口 = 户数 × 2.47（呈贡区七普家庭户均人口），属"住房承载人口"口径。
     所有"人均/人口加权"指标都由下面三个函数取值，保证全站同源。 */
  var POP = window.APP_DATA.population || null;
  function popOf(fid) {
    if (!POP) return 0;
    var d = POP.origins[String(fid)];
    return d ? d.pop : 0;
  }
  function popD(fid) { return (POP && POP.origins[String(fid)]) || { hh: 0, pop: 0 }; }
  function popGroup(name) {
    if (!POP) return 0;
    var key = (name || '').replace('组团', '').replace('片区', '');
    if (key.indexOf('七彩云南') === 0) key = '七彩云南第壹城';
    var hit = null;
    Object.keys(POP.groups).forEach(function (k) { if (!hit && (k.indexOf(key) === 0 || key.indexOf(k) === 0 || k === key)) hit = k; });
    return hit ? POP.groups[hit].pop : 0;
  }
  function perK(n, pop) { return pop ? n / pop * 1000 : 0; }
  /* fid → 所属组团键（population.groups 的 6 个键之一） */
  function groupKeyOf(fid) {
    if (!POP) return null;
    var o = null;
    for (var i = 0; i < S.origins.length; i++) if (String(S.origins[i].fid) === String(fid)) { o = S.origins[i]; break; }
    if (!o) return null;
    var g = (o.group || '').replace('组团', '').replace('片区', '');
    if (g.indexOf('七彩云南') === 0) return '七彩云南第壹城';
    var hit = null;
    Object.keys(POP.groups).forEach(function (k) {
      if (!hit && (k.indexOf(g) === 0 || g.indexOf(k) === 0)) hit = k;
    });
    return hit;
  }
  /* 组团人均配置（处/千人）：取组团级去重口径，避免分苑生活圈重叠重复计数 */
  function groupPerK(fid, mode) {
    if (!POP) return 0;
    var k = groupKeyOf(fid);
    if (!k) return 0;
    var g = POP.groups[k];
    return (mode === 'elder' ? g.perK_elder : g.perK_std) || 0;
  }
  function pcAllGroups(mode) {
    if (!POP) return 0;
    var f = 0, p = 0;
    Object.keys(POP.groups).forEach(function (k) {
      var g = POP.groups[k];
      f += (mode === 'elder' ? g.six6_elder : g.six6_std) || 0;
      p += g.pop || 0;
    });
    return perK(f, p);
  }
  var META = S.meta;

  /* ---------- 设施分类（与第 12 步口径一致） ---------- */
  var CLS = [
    { k: '菜市场与生鲜', c: '#F59E0B', short: '菜市场' },
    { k: '医疗健康', c: '#E5484D', short: '医疗' },
    { k: '养老托幼', c: '#7C5CFA', short: '养老托幼' },
    { k: '生活服务', c: '#1F5FE0', short: '生活服务' },
    { k: '购物与便利', c: '#11B981', short: '购物便利' },
    { k: '文体休闲', c: '#EC4899', short: '文体休闲' },
    { k: '消费型', c: '#64748B', short: '消费型' },
    { k: '交通基础设施', c: '#94A3B8', short: '交通设施' }
  ];
  var CLS_MAP = {};
  CLS.forEach(function (c) { CLS_MAP[c.k] = c; });

  var CENTER = [24.8804, 102.8245];
  var state = { mode: 'std', focus: null, basemap: 'vec', legendOff: {}, facOn: true };

  /* 把二维「设施点位」总开关 + 图例逐类开关，同步到三维的 fac 图层。
     三维里所有设施点在一个 circle 图层里按 cls 着色，显隐靠 filter 实现。 */
  function syncFac3d() {
    if (typeof MAP3D === 'undefined' || !MAP3D.setFacilities) return;
    if (!state.facOn) {
      MAP3D.setFacilities([]);          // 总开关关掉 → 全隐藏
      return;
    }
    var visible = CLS.filter(function (c) { return !state.legendOff[c.k]; }).map(function (c) { return c.k; });
    MAP3D.setFacilities(visible.length ? visible : []);
  }

  var fmt = {
    pct: function (v, d) { return (v * 100).toFixed(d === undefined ? 1 : d) + '%'; },
    signed: function (v, d) { return (v > 0 ? '+' : '') + v.toFixed(d === undefined ? 3 : d); },
    num: function (v) { return String(v); }
  };

  /* =======================================================
     地图初始化
     ======================================================= */
  var map = L.map('map', {
    zoomControl: false,
    attributionControl: false,
    preferCanvas: true,
    /* CENTER 是研究区中心的高德 GCJ-02 坐标，直接作为初始中心，不再纠偏 */
    center: CENTER,
    zoom: 15,
    zoomSnap: 0.5,
    minZoom: 11,
    maxZoom: 18
  });

  ['areas', 'iso', 'fac', 'origin'].forEach(function (p, i) {
    map.createPane(p).style.zIndex = 410 + i * 10;
  });

  var BASEMAP = {
    vec: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    sat: 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}'
  };

  function makeTile(kind) {
    return L.tileLayer(BASEMAP[kind === 'dark' ? 'vec' : kind], {
      subdomains: '1234',
      maxZoom: 18,
      detectRetina: false,
      crossOrigin: true
    });
  }

  var tileLayer = makeTile('vec').addTo(map);

  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.scale({ position: 'bottomright', imperial: false, maxWidth: 90 }).addTo(map);

  function fitStudy() {
    var b = L.latLngBounds([]);
    LAYERS.iso_std15.features.forEach(function (f) {
      f.geometry.coordinates.forEach(function (ring) {
        ring.forEach(function (p) { b.extend([p[1], p[0]]); });
      });
    });
    map.fitBounds(b, { padding: [28, 28] });
  }

  /* =======================================================
     KPI 卡片
     ======================================================= */
  var totFac = S.origins.reduce(function (a, b) { return a + b.fac; }, 0);
  var totOld = S.origins.reduce(function (a, b) { return a + b.scoreOld; }, 0);
  var totYoung = S.origins.reduce(function (a, b) { return a + b.scoreYoung; }, 0);
  var rateOldAll = totOld / (5 * totFac);
  var rateYoungAll = totYoung / (5 * totFac);
  var gapPt = (rateOldAll - rateYoungAll) * 100;

  var KPI = [
    {
      c: '#1F5FE0', label: '每起点 15 分钟计分设施', value: Math.round(S.kpi.facAvg), unit: '处',
      note: '20 个起点合计 ' + totFac.toLocaleString() + ' 处（圈间重叠，故大于全区设施总数）· 不含交通基础设施', bar: 0.72,
      expl: '<b>怎么算的</b>：以 20 个小区出入口为起点，沿真实路网生成 15 分钟步行等时圈（80 m/min × 15 min ÷ 1.35 绕行系数，ArcGIS 服务区分析成果），与设施 POI 做空间叠加（point-in-polygon），落入圈内即计一次，逐起点统计后取平均。只统计<b>六小类计分设施</b>——菜市场与生鲜 / 医疗健康 / 养老托幼 / 生活服务 / 购物与便利 / 文体休闲；公交站、停车场等交通基础设施不计入。它回答"一圈之内有多少设施可用"的总量问题。'
    },
    {
      c: '#11B981', label: '老年加权获得率', value: (rateOldAll * 100).toFixed(1), unit: '%',
      delta: (gapPt > 0 ? '+' : '') + gapPt.toFixed(1) + ' pt', down: gapPt < 0,
      note: '青年 ' + (rateYoungAll * 100).toFixed(1) + '% · 同一批设施、不同权重', bar: rateOldAll,
      expl: '<b>怎么算的</b>：同一批设施，分别按<b>老年偏好权重</b>与<b>青年偏好权重</b>计分（老年更看重医疗健康、养老托幼、菜市场等民生型设施），得分率 = 加权得分 ÷ 理论满分（计分设施数 × 5）。此处为 20 个起点汇总口径：Σ老年加权得分 ÷ (5 × Σ计分设施数) × 100%。绿色/红色 delta = 老年 − 青年的百分点差，负值代表同一套设施对老年人更"不划算"。'
    },
    {
      c: '#F59E0B', label: '双速度缩减', value: (S.kpi.shrinkAvg * 100).toFixed(1), unit: '%',
      note: '适老 60 m/min 相对标准 80 m/min 的可达设施降幅', bar: Math.abs(S.kpi.shrinkAvg),
      expl: '<b>怎么算的</b>（范围效应）：把步速从标准 80 m/min 降到适老 60 m/min，可走距离 = 步速 × 15 min ÷ 1.35 绕行系数随之缩短，15 分钟等时圈收缩、圈内计分设施减少。<b>缩减率 = (标准圈可达数 − 适老圈可达数) ÷ 标准圈可达数</b>，此处为 20 个起点的平均。数值越大，说明"同样 15 分钟，老人能到的地方缩水越严重"。'
    },
    {
      c: '#7C5CFA', label: '结构失衡指数', value: S.kpi.rateGapAvg.toFixed(4), unit: '',
      note: '区间 ' + S.kpi.structMin.toFixed(3) + ' ~ ' + S.kpi.structMax.toFixed(3) + ' · 负值＝老年结构吃亏', bar: 0.5,
      expl: '<b>怎么算的</b>（结构效应）：等时圈与设施完全不变，只把计分权重从青年偏好换成老年偏好，取各起点"老年平均重要度 − 青年平均重要度"（得分率差），再对 20 个起点取平均，取值约 −1 ~ +1。<b>负值 = 全区设施结构偏"青年化"，老年吃亏</b>；正值 = 偏民生型、老年占优。与「双速度缩减」（范围效应）相加，即构成代际差距的完整效应分解。'
    },
    {
      c: '#E5484D', label: '合成口径损失', value: (S.kpi.combinedAvg * 100).toFixed(1), unit: '%',
      note: '老年圈 + 老年权重 对比 标准圈 + 青年权重', bar: Math.abs(S.kpi.combinedAvg),
      expl: '<b>怎么算的</b>（双重不利叠加）：比较两套合成口径——<b>老年圈（60 m/min）＋老年权重</b> vs <b>标准圈（80 m/min）＋青年权重</b>，取分差率后对 20 个起点求平均。它同时包含"走不远"（范围效应）与"不对路"（结构效应）两种损失，是代际公平差距最完整的合成度量。'
    }
  ];

  document.getElementById('kpi').innerHTML = KPI.map(function (k) {
    return '<div class="kpi-card js-kpi" style="--c:' + k.c + '" title="点击查看计算方法">' +
      '<div class="kpi-label">' + k.label + '<i class="kpi-q">?</i></div>' +
      '<div class="kpi-value"><b>' + k.value + '</b><span class="unit">' + (k.unit || '') + '</span>' +
      (k.delta ? '<span class="delta' + (k.down ? ' down' : '') + '">' + k.delta + '</span>' : '') +
      '</div>' +
      '<div class="kpi-note">' + k.note + '</div>' +
      '<div class="kpi-bar"><i style="width:' + Math.min(100, Math.max(4, k.bar * 100)) + '%"></i></div>' +
      '<div class="kpi-expl">' + k.expl + '</div>' +
      '</div>';
  }).join('');

  /* KPI 卡算法说明的交互（浮层模式）：
     ① 点击卡片 → 说明以浮层叠加在地图上方，不撑开页面；
     ② 手风琴——同一时间只开一张，点第二张时第一张自动收起；
     ③ 点击卡片以外的任意区域自动收起；Esc 键收起。
     （旧「展开全部说明」已移除：浮层同时开五张会互相叠压） */
  var kpiCards = Array.prototype.slice.call(document.querySelectorAll('#kpi .js-kpi'));
  function kpiAnyOpen() {
    return kpiCards.some(function (c) { return c.classList.contains('is-open'); });
  }
  function kpiCloseAll() {
    kpiCards.forEach(function (c) { c.classList.remove('is-open'); });
  }
  kpiCards.forEach(function (card) {
    card.addEventListener('click', function () {
      var willOpen = !card.classList.contains('is-open');
      kpiCloseAll();
      if (willOpen) card.classList.add('is-open');
    });
  });
  document.addEventListener('click', function (e) {
    if (!e.target || !e.target.closest) return;
    if (e.target.closest('#kpi')) return;
    if (kpiAnyOpen()) kpiCloseAll();   // 点外面自动收起，看完即清
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && kpiAnyOpen()) kpiCloseAll();
  });

  /* =======================================================
     数据图层
     ======================================================= */
  function gj(name) {
    return Geo.transformGeoJSON(LAYERS[name], Geo.wgs2gcj);
  }

  /* 等时圈 / 研究区 / 小区起点：坐标数值本身是 GCJ-02（高德采集、且等时圈围绕
     GCJ-02 起点生成），与高德底图同坐标系，直接使用、不再纠偏；
     否则会相对设施点/路网等真实 WGS84 图层错开约 368m。 */
  function raw(name) {
    return LAYERS[name];
  }

  // 组团边界
  var areaLayer = L.geoJSON(gj('areas'), {
    pane: 'areas',
    style: function () {
      return { color: '#F59E0B', weight: 1.4, dashArray: '5 4', opacity: .75, fill: true, fillColor: '#FDE68A', fillOpacity: .07 };
    },
    onEachFeature: function (f, lyr) {
      lyr.bindTooltip(f.properties.NAME || '', { className: 'ftip', sticky: true });
    }
  }).addTo(map);

  // 等时圈：按起点分组（坐标已是 GCJ-02，不再纠偏）
  var ISO_STD = group(raw('iso_std3'));
  var ISO_ELDER = group(raw('iso_elder3'));
  var isoStdAll = L.geoJSON(raw('iso_std15'), { pane: 'iso', style: outlineStyle });
  var isoElderAll = L.geoJSON(raw('iso_elder15'), { pane: 'iso', style: outlineStyle });
  var isoFocus = L.layerGroup().addTo(map);

  /* -------------------------------------------------------
     研究区范围图层已按需求移除（后续接入矢量化后的正确图层）。
     studyarea 数据仍保留在 bundle 中，仅用于视野定位等内部计算。
     ------------------------------------------------------- */
  var saGroup = null, saLine = null, saGlow = null, saHalo = null, saFill = null;

  /* 底图换到卫星/深色时，描边与填充换一套更亮的色（图层移除后为空操作） */
  function refreshSaMask() {
    if (!saLine) return;
    var dark = state.basemap === 'sat' || state.basemap === 'dark';
    saFill.setStyle({ fillColor: dark ? '#7CC4FF' : '#1F5FE0', fillOpacity: dark ? .12 : .07 });
    saGlow.setStyle({ color: dark ? '#BFE0FF' : '#1F5FE0', opacity: dark ? .18 : .13 });
    saHalo.setStyle({ color: dark ? '#0B1220' : '#FFFFFF', opacity: dark ? .55 : .9 });
    saLine.setStyle({ color: dark ? '#8CC8FF' : '#1F5FE0' });
  }


  function group(fc) {
    var byFid = {};
    L.geoJSON(fc, {
      pane: 'iso',
      style: function (f) { return ringStyle(f.properties, false); },
      onEachFeature: function (f, lyr) {
        var fid = f.properties.fid;
        (byFid[fid] = byFid[fid] || []).push(lyr);
      }
    });
    return byFid;
  }

  function outlineStyle() {
    return { color: '#5B8DEF', weight: .9, opacity: .20, dashArray: '2 6', fill: false };
  }

  function ringStyle(props, isFocus) {
    var lvl = props.lvl;
    if (!isFocus) {
      return { color: '#5B8DEF', weight: .9, opacity: .22, dashArray: '2 6', fill: false };
    }
    var cfg = lvl === 5
      ? { c: '#16A34A', f: '#22C55E', o: .18 }
      : lvl === 10 ? { c: '#0284C7', f: '#0EA5E9', o: .15 }
        : { c: '#1F5FE0', f: '#3B82F6', o: .11 };
    return { color: cfg.c, weight: 1.7, opacity: .95, dashArray: '7 5', fill: true, fillColor: cfg.f, fillOpacity: cfg.o };
  }

  // 设施点
  var facLayers = {};
  var facMarks = [];        // 所有设施点图标，用于缩放时批量改半径
  CLS.forEach(function (c) { facLayers[c.k] = L.layerGroup(); });

  var facAll = L.geoJSON(gj('facilities'), {
    pane: 'fac',
    pointToLayer: function (f, latlng) {
      var c = CLS_MAP[f.properties.cls] || CLS_MAP['消费型'];
      return L.circleMarker(latlng, {
        pane: 'fac', radius: 2.2, color: '#fff', weight: .5,
        fillColor: c.c, fillOpacity: .9
      });
    },
    onEachFeature: function (f, lyr) {
      var p = f.properties;
      lyr.bindTooltip((p.Name || p.Cat) + ' · ' + p.cls, { className: 'ftip', direction: 'top', offset: [0, -4] });
      lyr.addTo(facLayers[p.cls] || facLayers['消费型']);
      facMarks.push(lyr);
    }
  });

  /* 点位半径随缩放变化：2251 个点点在小比例尺下用固定半径会糊成一片，
     看着像"坐标全叠在一起"。这里按等级给一个很细的梯度，
     缩到街区级才放大到能点选的大小。 */
  function facStyle(z) {
    var r = z <= 13 ? 1.1 : z <= 15 ? 1.7 : z <= 17 ? 2.2 : 3;
    var w = z <= 14 ? 0 : z <= 16 ? 0.4 : 0.6;
    return { radius: r, weight: w, opacity: 1 };
  }
  function refreshFacSize() {
    var s = facStyle(map.getZoom());
    for (var i = 0; i < facMarks.length; i++) {
      facMarks[i].setStyle({ radius: s.radius, weight: s.weight });
    }
  }
  map.on('zoomend', refreshFacSize);

  CLS.forEach(function (c) { facLayers[c.k].addTo(map); });

  // 起点
  var originLayer = L.layerGroup().addTo(map);
  var originMarkers = {};

  S.origins.forEach(function (o) {
    /* 起点经纬度来自高德开放平台，本身已是 GCJ-02，与高德底图同坐标系，
       不能再用 Geo.toMap（wgs2gcj）纠偏，否则二次偏移约 368m。 */
    var ll = [o.lat, o.lon];
    var icon = L.divIcon({
      className: '', iconSize: [14, 14], iconAnchor: [7, 7],
      html: '<div class="origin-dot"><i></i></div>'
    });
    var m = L.marker(ll, { icon: icon, pane: 'origin', zIndexOffset: 200 }).addTo(originLayer);
    m.bindPopup(popupHtml(o), { offset: [0, -6], closeButton: true, minWidth: 228 });
    m.on('click', function () { setFocus(o.fid, true); });
    m.bindTooltip(o.name, { className: 'ftip', direction: 'top', offset: [0, -10] });
    originMarkers[o.fid] = m;
  });

  // 路网（懒加载）
  var roadLayer = null;
  function ensureRoads() {
    if (roadLayer) return roadLayer;
    roadLayer = L.geoJSON(gj('roads'), {
      pane: 'areas',
      style: function (f) {
        var hw = f.properties.highway;
        var major = /motorway|trunk|primary|secondary/.test(hw || '');
        return {
          color: major ? '#7E93AC' : '#A9BACE',
          weight: major ? 1.6 : .9,
          opacity: major ? .55 : .4,
          fill: false
        };
      }
    });
    return roadLayer;
  }

  // 建筑
  var buildLayer = L.geoJSON(gj('buildings'), {
    pane: 'areas',
    style: function () {
      return { color: '#C9D6E6', weight: .5, opacity: .7, fill: true, fillColor: '#DDE7F2', fillOpacity: .55 };
    }
  });

  function popupHtml(o) {
    var isElder = state.mode === 'elder';
    var rate = isElder ? (o.elderRate || o.rateOld) : o.rateOld;
    return '<div class="pop">' +
      '<div class="pop-h">' + o.name + '</div>' +
      '<div class="pop-sub">' + o.community + ' · ' + o.group + ' · 起点 ' + o.fid + '</div>' +
      '<div class="pop-grid">' +
      cell('计分设施', o.fac + ' 处') +
      cell(isElder ? '老年获得率' : '青年获得率', ((rate || 0) * 100).toFixed(1) + '%') +
      cell('双速度缩减', (o.shrink * 100).toFixed(1) + '%') +
      cell('结构指数', fmt.signed(o.struct)) +
      cell('合成差率', (o.combined * 100).toFixed(1) + '%', true) +
      '</div></div>';
  }
  function cell(a, b, wide) { return '<div class="pop-cell' + (wide ? ' wide' : '') + '"><span>' + a + '</span><b>' + b + '</b></div>'; }

  /* =======================================================
     交互：聚焦 / 模式 / 底图 / 图层
     ======================================================= */
  function setFocus(fid, fly) {
    state.focus = fid;
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!o) return;

    Object.keys(originMarkers).forEach(function (k) {
      var el = originMarkers[k].getElement();
      if (el) el.classList.toggle('focus', +k === fid);
    });

    renderPanel(o);
    if (window.__onFocusChange) window.__onFocusChange(fid);

    if (fly) {
      map.flyTo([o.lat, o.lon], Math.max(map.getZoom(), 15.5), { duration: .65 });
      originMarkers[fid].openPopup();
    }
    if (document.body.classList.contains('is-3d')) MAP3D.focus(fid);
    restyleIso();
  }

  function restyleIso() {
    isoFocus.clearLayers();
    refreshIsoLegend();
    if (state.isoOff) return;
    var sets = state.mode === 'elder' ? ISO_ELDER : ISO_STD;
    (sets[state.focus] || []).forEach(function (lyr) {
      lyr.setStyle(ringStyle(lyr.feature.properties, true));
      isoFocus.addLayer(lyr);
    });
  }


  /* =======================================================
     图例：可折叠
     ======================================================= */
  function initLegendFold() {
    var box = document.getElementById('legend');
    var btn = document.getElementById('legendFold');

    function setFold(on) {
      box.classList.toggle('is-folded', on);
      btn.textContent = on ? '+' : '–';
      btn.setAttribute('aria-expanded', on ? 'false' : 'true');
      btn.setAttribute('title', on ? '展开图例' : '收起图例');
    }

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      setFold(!box.classList.contains('is-folded'));
    });
    document.getElementById('legendHead').addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      setFold(!box.classList.contains('is-folded'));
    });
  }

  initLegendFold();

  /* =======================================================
     右侧面板
     ======================================================= */
  var TABS = ['overview', 'supply', 'equity', 'walk', 'plan'];
  var TODO_COPY = {
    supply: ['设施结构', '将展示六类设施的数量构成、民生型与消费型比例，以及每一类设施在 20 个起点之间的分布差异。'],
    equity: ['均等性', '将展示起点之间的设施可达基尼系数、洛伦兹曲线，以及老年/青年两套人群口径下的均等性对比。'],
    walk: ['步行可达', '将展示路网绕行系数、步行阻抗曲线与障碍点（断头路、围墙、快速路）对可达范围的实际影响。'],
    plan: ['短板与规划', '将展示"设施不对路 / 走不远"的效应分解结果，并按短板类型给出补设施、补通道、补服务三类建议。']
  };

  function renderPanel(o) {
    var tab = document.querySelector('.tab.is-on').dataset.tab;
    if (tab === 'supply') return renderSupply(o);
    if (tab === 'equity') return renderEquity(o);
    if (tab === 'walk') return renderWalk(o);
    if (tab === 'plan') return renderPlan(o);
    if (tab !== 'overview') return renderPlaceholder(tab, o);
    var box = document.getElementById('panelBody');
    /* 综合得分与左侧「体检报告」同源：五维合成（供给30/人均20/步行20/路网15/适老15） */
    var fm = facMetrics(o.fid, state.mode);
    var score = fm ? fm.total : o.rateOld * 100;
    var rank = fm ? fm.rank : o.rank;
    var rateOld = o.rateOld;
    var rateYoung = o.rateYoung;
    var gap = (rateOld - rateYoung);
    /* ★ 人口因子：小区户数/人口与人均设施；全区基准用"20 小区合计圈内设施 ÷ 合计人口" */
    var popD = (POP && POP.origins[String(o.fid)]) || { hh: 0, pop: 0 };
    var pc = groupPerK(o.fid, state.mode);
    var pcAll = pcAllGroups(state.mode);

    box.innerHTML =
      '<div class="score">' +
      '<div>' +
      '<div class="score-num"><b>' + score.toFixed(1) + '</b><span>分</span></div>' +
      '<div class="score-badge">' + (fm ? fm.grade : gradeText(o)) + '</div>' +
      '<div class="score-cap">生活圈综合得分 · 满分 100<em>五维合成 · 供给 30 / 人均 20 / 步行 20 / 路网 15 / 适老 15</em></div>' +
      '</div>' + gauge(score / 100) +
      '</div>' +

      '<p class="quote">15 分钟步行圈内，<b>' + o.name + '</b>（<b>' + popD.hh + '</b> 户 / <b>' + popD.pop +
      '</b> 人）的六小类计分设施共 <b>' +
      (fm ? fm.total6 : o.fac) + ' 处</b>（民生型 <b>' + (fm ? fm.livelihood : '—') +
      '</b> / 消费型 <b>' + (fm ? fm.consume : '—') + '</b>），<b>所在组团人均 ' + pc.toFixed(1) + ' 处/千人</b>（全区人口加权平均 ' + pcAll.toFixed(1) +
      ' 处/千人）；按「供给—人均—步行效率—路网—适老公平」五维合成得 <b>' +
      score.toFixed(1) + ' 分</b>，在 20 个小区中排第 <b>' + rank + '</b> 位；把步速从 80 m/min 降到 60 m/min 后，' +
      '可达计分设施从 <b>' + o.fac + '</b> 处降至 <b>' + o.latency + '</b> 处（<b>' +
      (o.shrink * 100).toFixed(1) + '%</b>）。</p>' +

      '<div class="fs-sect">五维评分画像<em>0–100 · 同口径 20 小区标准化 · 不做截断</em></div>' +
      scoreRadar(fm) +
      '<div class="dims">' +
      ((SC && SC.meta.dims) ? SC.meta.dims.map(function (d) {
        var v = (fm && fm.dims) ? fm.dims[d.k] : 0;
        var col = { supply: '#1F5FE0', percap: '#11B981', walk: '#F59E0B', road: '#7C5CFA', elder: '#EC4899' }[d.k];
        return dim(d.name, v.toFixed(0), '', v / 100, col, '权重 ' + Math.round(d.w * 100) + '%');
      }).join('') : '') +
      '</div>' +
      '<div class="eq-lz-cap">评分依据：' + (SC ? SC.meta.method : '') +
      ' 本小区原始值 —— 六小类 <b>' + (fm ? fm.total6 : '-') + '</b> 处 · 组团人均 <b>' + pc.toFixed(1) +
      '</b> 处/千人 · 步行空间效率 <b>' + (fm && fm.raw ? (fm.raw.eff * 100).toFixed(0) : '-') +
      '%</b> · 路网绕行系数 <b>' + (fm && fm.raw ? fm.raw.detour.toFixed(2) : '-') +
      '</b> · 适老可达缩减 <b>' + (fm && fm.raw ? (fm.raw.shrink * 100).toFixed(1) : '-') + '%</b>。' +
      '注：适老公平维度衡量代际<b>相对</b>差距，供给极少的小区可能因两代人同样匮乏而该项偏高，须结合供给与人均维度判读。</div>' +

      '<div class="readout">' +
      '<div class="readout-h"><span>分数解读</span><em>综合得分 = Σ(维度权重 × 维度得分)，五维各 0–100</em></div>' +
      row('a', '综合得分 ' + score.toFixed(1) + ' 分（' + (fm ? fm.grade : '') + '），在 20 个小区中排第 ' + rank + ' 位；与左侧「体检报告」同源，随人群视角（80 / 60 m/min）联动') +
      row('b', '结构上' + (o.struct < 0 ? '偏弱' : '偏强') + '：同圈层换权重，老年比青年' + (o.gap < 0 ? '少得 ' : '多得 ') + Math.abs(o.gap) + ' 分') +
      row('c', '范围上' + (o.shrink < -.2 ? '严重缩水' : o.shrink < -.12 ? '明显缩水' : '轻微缩水') + '：适老步速下少 ' + Math.abs(Math.round(o.shrink * o.fac)) + ' 处设施') +
      row('d', '合成口径（老年圈＋老年权重 vs 标准圈＋青年权重）差率 ' + (o.combined * 100).toFixed(1) + '%') +
      row('e', '人口因子：' + popD.hh + ' 户 × 2.47 人/户 = ' + popD.pop + ' 人；所在组团人均六小类 ' + pc.toFixed(1) +
        ' 处/千人，' + (pc >= pcAll ? '高于' : '低于') + ' 全区人口加权平均 ' + Math.abs(pcAll ? (pc - pcAll) / pcAll * 100 : 0).toFixed(0) +
        '%——同等设施量下人口越多，人均配置越紧，服务压力越大') +
      '</div>';
  }

  function row(k, txt) { return '<div class="readout-row"><span class="rk ' + k + '">' + k.toUpperCase() + '</span><span>' + txt + '</span></div>'; }

  function gradeText(o) {
    if (o.struct <= -0.03) return '老年结构吃亏';
    if (o.struct < 0) return '老年略弱';
    if (o.struct < 0.06) return '基本均衡';
    return '老年结构占优';
  }

  function dim(name, val, unit, ratio, color, note) {
    var w = Math.min(100, Math.max(3, ratio * 100));
    return '<div class="dim">' +
      '<div class="dim-top"><span class="dim-name">' + name + '</span>' +
      '<span class="dim-val">' + val + (unit ? '<small>' + unit + '</small>' : '') + '</span></div>' +
      '<div class="dim-bar"><i style="width:' + w + '%;background:' + color + '"></i></div>' +
      '<div class="dim-note">' + note + '</div></div>';
  }

  /* 五维评分画像雷达：当前小区 vs 研究区均值（0–100） */
  function scoreRadar(fm) {
    var dims = (SC && SC.meta && SC.meta.dims) || [];
    var n = dims.length;
    if (!n || !fm || !fm.dims) return '';
    var cx = 150, cy = 104, R = 74;
    function pt(i, r) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / n;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    }
    var rings = [25, 50, 75, 100].map(function (p) {
      var pts = [];
      for (var i = 0; i < n; i++) { var q = pt(i, R * p / 100); pts.push(q[0].toFixed(1) + ',' + q[1].toFixed(1)); }
      return '<polygon points="' + pts.join(' ') + '" fill="' + (p === 100 ? '#FBFDFF' : 'none') + '" stroke="#E4EBF4" stroke-width="1"/>';
    }).join('');
    var axes = '';
    for (var i = 0; i < n; i++) {
      var q = pt(i, R);
      axes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + q[0].toFixed(1) + '" y2="' + q[1].toFixed(1) + '" stroke="#EFF4FA"/>';
    }
    function poly(arr, stroke, fill, dash) {
      var pts = arr.map(function (v, i) { return pt(i, R * Math.max(0.03, Math.min(1, v / 100))); });
      var str = pts.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' ');
      return '<polygon points="' + str + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"' +
        (dash ? ' stroke-dasharray="4 3"' : '') + '/>';
    }
    var cur = dims.map(function (d) { return fm.dims[d.k] || 0; });
    var avg = dims.map(function (d) { return scAvg(fm.mode, d.k); });
    var labels = dims.map(function (d, i) {
      var q = pt(i, R + 15), x = q[0].toFixed(1), y = q[1].toFixed(1);
      var anch = Math.abs(q[0] - cx) < 10 ? 'middle' : (q[0] > cx ? 'start' : 'end');
      return '<text x="' + x + '" y="' + y + '" text-anchor="' + anch + '" font-size="9.5" fill="#8595A8">' +
        '<tspan x="' + x + '">' + d.name + '</tspan>' +
        '<tspan x="' + x + '" dy="10.5" font-size="9.5" font-weight="600" fill="#1F5FE0">' + cur[i].toFixed(0) + '</tspan></text>';
    }).join('');
    return '<div class="fs-radar-wrap"><svg class="fs-radar" viewBox="0 0 300 218">' +
      rings + axes + poly(avg, '#B9C7D8', 'rgba(185,199,216,.15)', true) +
      poly(cur, '#1F5FE0', 'rgba(31,95,224,.16)', false) + labels +
      '</svg><div class="fs-radar-lg"><span><i class="i-cur"></i>当前小区</span>' +
      '<span><i class="i-avg"></i>20 小区均值</span></div></div>';
  }

  function gauge(v) {
    var pct = Math.max(0, Math.min(1, v));
    var C = 2 * Math.PI * 34;
    return '<svg class="gauge" viewBox="0 0 92 92">' +
      '<circle cx="46" cy="46" r="34" fill="none" stroke="#EDF3FB" stroke-width="8"/>' +
      '<circle cx="46" cy="46" r="34" fill="none" stroke="url(#gg)" stroke-width="8" stroke-linecap="round"' +
      ' stroke-dasharray="' + (C * pct).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 46 46)"/>' +
      '<defs><linearGradient id="gg" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#4C8DF7"/><stop offset="1" stop-color="#12439F"/></linearGradient></defs>' +
      '<text x="46" y="50" text-anchor="middle" font-size="13" font-weight="700" fill="#1F5FE0">' +
      Math.round(pct * 100) + '</text></svg>';
  }

  /* =======================================================
     设施结构（supply tab）—— 六小类 + 民生型 / 消费型两大类
     数据：APP_DATA.facStructure（_build/fac_structure.py 生成，
           15 分钟等时圈 × 设施点空间叠加逐类计数）
     口径：配置基准 = 研究区 20 个小区同口径圈内计数的
           中位数（向上取整）；达标率 = min(数量/基准, 1)×100%
     ======================================================= */
  var FS = window.APP_DATA.facStructure || null;
  /* ★ 五维合成评分（_build/build_score.py 预计算，避免前后端各算一套）
     D1 设施供给 30% / D2 人均配置 20% / D3 步行效率 20% / D4 路网顺直 15% / D5 适老公平 15%
     每维在同期同口径 20 小区内 min–max 标准化到 0–100，不做截断 → 不会出现并列满分 */
  var SC = window.APP_DATA.score || null;
  function scOf(fid, mode) {
    if (!SC) return null;
    var t = SC[mode === 'elder' ? 'elder' : 'std'];
    return t ? t[String(fid)] : null;
  }
  function scAvg(mode, key) {
    if (!SC) return 0;
    var t = SC[mode === 'elder' ? 'elder' : 'std'], s = 0, n = 0;
    Object.keys(t).forEach(function (k) {
      var v = key === 'cls' ? null : t[k].dims[key];
      if (v != null) { s += v; n++; }
    });
    return n ? s / n : 0;
  }
  var FS6 = ['菜市场与生鲜', '医疗健康', '养老托幼', '生活服务', '购物与便利', '文体休闲'];
  /* 综合得分权重：民生型四小类 1.5，消费型两小类 1.0（民生优先）。
     必须放在首次渲染之前定义（init 里会先 setFocus 再走到文件末尾）。 */
  var SCORE_W = { '菜市场与生鲜': 1.5, '医疗健康': 1.5, '养老托幼': 1.5, '文体休闲': 1.5,
                  '生活服务': 1, '购物与便利': 1 };
  var FS6_SHORT = { '菜市场与生鲜': '菜市场', '医疗健康': '医疗', '养老托幼': '养老托幼', '生活服务': '生活服务', '购物与便利': '购物便利', '文体休闲': '文体休闲' };

  function fsTab() { return FS[state.mode === 'elder' ? 'elder' : 'std']; }

  /* 配置基准：20 个起点该类计数的中位数（向上取整） */
  function fsBase(tab, key) {
    var v = Object.keys(tab).map(function (k) { return tab[k][key] || 0; })
      .sort(function (a, b) { return a - b; });
    return Math.ceil((v[9] + v[10]) / 2);
  }

  function fsRank(tab, key, fid) {
    var arr = Object.keys(tab).map(function (k) { return [k, tab[k][key] || 0]; })
      .sort(function (a, b) { return b[1] - a[1]; });
    for (var i = 0; i < arr.length; i++) if (String(arr[i][0]) === String(fid)) return i + 1;
    return '-';
  }

  function fsRate(tab, fid, key) {
    var b = fsBase(tab, key);
    return b ? Math.min(1, (tab[String(fid)] ? tab[String(fid)][key] || 0 : 0) / b) : 0;
  }

  function renderSupply(o) {
    if (!FS) return renderPlaceholder('supply', o);
    var tab = fsTab(), d = tab[o.fid];
    var box = document.getElementById('panelBody');
    var tot = d.total;
    var tot6 = FS6.reduce(function (a, c) { return a + (d[c] || 0); }, 0);   // 六小类合计
    var livPct = tot6 ? d.livelihood / tot6 * 100 : 0;
    var modeTxt = state.mode === 'elder' ? '适老步速 60 m/min' : '标准步速 80 m/min';
    /* ★ 人口因子：本小区人均配置 + 20 小区平均（人口加权） */
    var popD = (POP && POP.origins[String(o.fid)]) || { hh: 0, pop: 0 };
    var pc = groupPerK(o.fid, state.mode);
    var pcAll = pcAllGroups(state.mode);
    /* 全区六小类计分设施总数（全量点位口径，仅六小类计入评分） */
    var six6All = FS6.reduce(function (a, c) { return a + (FS.meta.byCls[c] || 0); }, 0);

    /* —— 模块零：生活圈综合得分（与左侧「体检报告」同源）—— */
    var fms = facMetrics(o.fid, state.mode);
    var sc = fms ? fms.total : 0;
    var scoreBlock =
      '<div class="fs-score">' +
      '<div class="fs-score-n"><b>' + sc.toFixed(1) + '</b><span>/100</span></div>' +
      '<div class="fs-score-mid">' +
      '<div class="fs-score-bar"><i style="width:' + Math.max(2, Math.min(100, sc)).toFixed(0) + '%"></i></div>' +
      '<div class="fs-score-cap">生活圈综合得分 · ' + (fms ? fms.grade : '') + ' · 第 ' + (fms ? fms.rank : '-') + ' / 20 位</div>' +
      '</div>' +
      '<div class="fs-score-fml">Σ(维度权重 × 维度得分)<br><em>五维 · 0–100 标准化</em></div>' +
      '</div>';

    /* —— 模块一：设施类别构成（两大类 + 六小类） —— */
    var html =
      '<div class="fs-head"><b>' + o.name + '</b><span>15 分钟步行圈 · ' + modeTxt + '</span></div>' +
      scoreBlock +

      '<div class="fs-pop">服务人口 <b>' + popD.pop + '</b> 人（' + popD.hh + ' 户 × 2.47 人/户）· 所在组团人均六小类 <b>' +
      pc.toFixed(1) + '</b> 处/千人 <em>（全区人口加权平均 ' + pcAll.toFixed(1) + '）</em></div>' +

      '<div class="fs-sect">设施类别构成<em>民生型 / 消费型 · 六小类</em></div>' +
      '<div class="fs-maj">' +
      '<div class="fs-maj-bar"><i style="width:' + livPct.toFixed(1) + '%"></i></div>' +
      '<div class="fs-maj-lg">' +
      '<span><i style="background:#1F5FE0"></i>民生型 <b>' + d.livelihood + '</b> 处 · ' + livPct.toFixed(1) + '%</span>' +
      '<span><i style="background:#F59E0B"></i>消费型 <b>' + d.consume + '</b> 处 · ' + (100 - livPct).toFixed(1) + '%</span>' +
      '</div></div>' +
      '<div class="fs-grid">' + FS6.map(function (c) {
        var n = d[c] || 0;
        return '<div class="fs-cell"><div class="fs-cell-t"><i style="background:' + CLS_MAP[c].c + '"></i>' +
          FS6_SHORT[c] + '</div><b>' + n + '</b><small>占圈内 ' + (tot ? (n / tot * 100).toFixed(1) : 0) + '%</small></div>';
      }).join('') + '</div>' +
      '<div class="fs-cap">圈内合计 <b>' + tot + '</b> 处（含交通基础设施 ' + (d['交通基础设施'] || 0) +
      ' 处、其他消费型 ' + (d['消费型'] || 0) + ' 处，均不计分）· 六小类计分设施 <b>' + tot6 + '</b> 处（民生 ' +
      d.livelihood + ' / 消费 ' + d.consume + '）</div>' +

      /* —— 模块二：设施短板热力图（20 小区 × 六小类） —— */
      '<div class="fs-sect">设施短板热力图<em>20 小区 × 六小类 · 按短板降序</em></div>' +
      fsHeatBlock(tab, o) +

      /* —— 模块三：口径说明 —— */
      '<details class="fs-note" open><summary>这些数字是怎么算出来的？</summary>' +
      '<p><b>① 生活圈范围</b>　以小区出入口为起点、沿真实路网生成的 <b>15 分钟步行等时圈</b>（标准成人 80 m/min；切到适老视角则为 60 m/min，本面板随之联动）。</p>' +
      '<p><b>② 设施分类</b>　研究区共 <b>' + FS.meta.total + '</b> 个设施 POI，<b>全量保留、不做空间裁剪</b>；其中计入评分的<b>六小类</b>合计 <b>' + six6All + '</b> 处，归入两大类：<b>民生型</b> = 菜市场与生鲜 + 医疗健康 + 养老托幼 + 文体休闲，<b>消费型</b> = 生活服务 + 购物便利。交通基础设施（公交站、停车场等，不计分）与其他消费型设施（购物中心、正餐等）不纳入两大类统计，两大类比例按六小类合计计算。</p>' +
      '<p><b>③ 空间叠加</b>　设施点坐标（WGS84）统一纠偏到与等时圈一致的坐标系后，做逐点包含判断（point-in-polygon），落入圈内即视为"15 分钟可达"，逐类计数。</p>' +
      '<p><b>④ 配置基准</b>　取研究区 <b>20 个小区</b>同口径圈内计数的<b>中位数</b>作为达标线（即"研究区中位水平"），民生型 / 消费型两大类亦各自取中位数。</p>' +
      '<p><b>⑤ 达标率</b>　= min(圈内数量 ÷ 配置基准, 1) × 100%。圈内数量 ≥ 1 处即通过"有无覆盖"底线性检查；低于基准 60% 记为缺口，60%–100% 为偏弱，达到基准记充足。</p>' +
      '<p><b>⑥ 综合得分（五维合成）</b>　旧口径"达标率加权"会因 min(圈内数 ÷ 基准, 1) 截断，使多个小区并列 100 分、失去区分度，已弃用。现口径由五维构成：<b>设施供给 30%</b>（圈内六小类数量，取对数后标准化）、<b>人均配置 20%</b>（组团人均处/千人，人口＝户数×2.47）、<b>步行空间效率 20%</b>（15 分钟等效半径 ÷ 理想半径）、<b>路网顺直度 15%</b>（1 ÷ 绕行系数）、<b>适老公平性 15%</b>（1 − |适老步速可达缩减|）。各维在同期同口径的 20 个小区内 min–max 标准化到 0–100，再按权重加权求和，<b>不做截断</b>，因此不会出现并列满分。与左侧「体检报告」、右侧「总览」完全同源。</p>' +
      '<p><b>⑦ 人口因子</b>　达标率是"数量"口径；本面板另列<b>人均配置</b> = 圈内六小类计分设施 ÷ 服务人口 × 1000（处/千人）。服务人口 = 小区户数 × <b>2.47</b>（呈贡区七普家庭户均人口），户数取自政府居务公开与项目公开资料。人口越多，同等设施量下人均占有越低、服务压力越大——<b>人均指标用于修正"设施绝对数不少、但人口基数大导致实际够不够用"的误判</b>。</p>' +
      '<p><b>⑧ 数据来源（可核对）</b>　等时圈：ArcGIS 服务区分析（真实路网，gdb 内 5/10/15 分钟青年/老年双口径）；设施：项目 2251 条 POI 统一坐标纠偏后与等时圈做点在面内叠加；人口：小区户数 × 2.47（呈贡区第七次全国人口普查公报），户数取自政府居务公开与项目公开资料；步行效率与障碍：OSM 路网 Dijkstra 分析成果。以上均为实测或公开统计数据，评分不含随机或人工设定值；仅<b>维度权重</b>为方法论设定（供给 30 / 人均 20 / 步行 20 / 路网 15 / 适老 15）。</p>' +
      '</details>' +

      /* —— 模块四：六小类配置达标率雷达 —— */
      '<div class="fs-sect">六小类相对配置指数<em>0–100 · 20 小区横断面标准化（未截断）</em></div>' +
      fsRadarBlock(tab, o) +

      /* —— 模块五：设施覆盖统计 —— */
      '<div class="fs-sect">设施覆盖统计<em>对照研究区基准</em></div>' +
      '<div class="fs-rows">' +
      FS6.map(function (c) { return fsRow(tab, o, c, CLS_MAP[c].c, FS6_SHORT[c]); }).join('') +
      '<div class="fs-rows-div">大 类 汇 总</div>' +
      fsRow(tab, o, 'livelihood', '#1F5FE0', '民生型') +
      fsRow(tab, o, 'consume', '#F59E0B', '消费型') +
      '</div>';

    box.innerHTML = html;
    fsBindRadarTip(box, o.fid);
    fsBindHeat(box, tab);
  }

  /* 覆盖统计单行：类别 | 圈内/基准 | 达标率条 | 状态 */
  function fsRow(tab, o, key, color, name) {
    var n = tab[o.fid][key] || 0;
    var base = fsBase(tab, key);
    var rate = base ? Math.min(1, n / base) : 0;
    var st, sc, sbg, barC;
    if (n === 0) { st = '空白 · 未覆盖'; sc = '#B4232A'; sbg = 'var(--red-soft)'; barC = '#E5484D'; }
    else if (rate < 0.6) { st = '缺口'; sc = '#B4232A'; sbg = 'var(--red-soft)'; barC = '#E5484D'; }
    else if (rate < 1) { st = '偏弱'; sc = '#9A6A00'; sbg = 'var(--amber-soft)'; barC = '#F59E0B'; }
    else { st = '充足'; sc = '#0B7A57'; sbg = 'var(--green-soft)'; barC = '#11B981'; }
    return '<div class="fs-row">' +
      '<div class="fs-name"><i style="background:' + color + '"></i><div><b>' + name + '</b>' +
      '<small>第 ' + fsRank(tab, key, o.fid) + ' / 20 位</small></div></div>' +
      '<div class="fs-nb"><b>' + n + '</b><small> /' + base + '</small></div>' +
      '<div class="fs-bar"><i style="width:' + (rate * 100).toFixed(0) + '%;background:' + barC + '"></i></div>' +
      '<div class="fs-rate">' + (rate * 100).toFixed(0) + '%</div>' +
      '<span class="fs-badge" style="color:' + sc + ';background:' + sbg + '">' + st + '</span>' +
      '</div>';
  }

  /* 雷达图（纯 SVG）：6 维达标率，当前小区 vs 研究区均值 */
  function fsRadarBlock(tab, o) {
    /* 用"六小类相对配置指数"（每类在 20 小区内 log 计数 min–max 标准化 0–100）替代
       原来被 min(÷基准,1) 截断的达标率——否则多个小区六类同时封顶 100%，雷达失去区分度 */
    function idxOf(k, c) {
      var s2 = scOf(k, state.mode);
      return (s2 && s2.cls) ? (s2.cls[c] || 0) / 100 : fsRate(tab, k, c);
    }
    var vals = FS6.map(function (c) { return idxOf(o.fid, c); });
    var fids = Object.keys(tab);
    var avg = FS6.map(function (c) {
      var s = 0;
      fids.forEach(function (k) { s += idxOf(k, c); });
      return s / fids.length;
    });

    var cx = 150, cy = 108, R = 80, n = 6;
    function pt(i, r) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / n;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    }
    var rings = [25, 50, 75, 100].map(function (p) {
      var pts = [];
      for (var i = 0; i < n; i++) { var q = pt(i, R * p / 100); pts.push(q[0].toFixed(1) + ',' + q[1].toFixed(1)); }
      return '<polygon points="' + pts.join(' ') + '" fill="' + (p === 100 ? '#FBFDFF' : 'none') +
        '" stroke="#E4EBF4" stroke-width="1"/>';
    }).join('');
    var axes = '';
    for (var i = 0; i < n; i++) {
      var q = pt(i, R);
      axes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + q[0] + '" y2="' + q[1] + '" stroke="#EFF4FA"/>';
    }
    function poly(arr, stroke, fill, dash) {
      var pts = arr.map(function (v, i) { return pt(i, R * Math.max(0.04, Math.min(1, v))); });
      var str = pts.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' ');
      var dots = dash ? '' : pts.map(function (q, i) {
        return '<circle class="fs-rdot" data-i="' + i + '" cx="' + q[0].toFixed(1) + '" cy="' + q[1].toFixed(1) +
          '" r="3.4" fill="#fff" stroke="' + stroke + '" stroke-width="1.8"/>';
      }).join('');
      return '<polygon points="' + str + '" fill="' + fill + '" stroke="' + stroke +
        '" stroke-width="1.8" stroke-linejoin="round"' + (dash ? ' stroke-dasharray="4 3"' : '') + '/>' + dots;
    }
    var labels = FS6.map(function (c, i) {
      var q = pt(i, R + 13), x = q[0].toFixed(1), y = q[1].toFixed(1);
      var anch = Math.abs(q[0] - cx) < 8 ? 'middle' : (q[0] > cx ? 'start' : 'end');
      return '<text x="' + x + '" y="' + y + '" text-anchor="' + anch + '" font-size="10" fill="#8595A8">' +
        '<tspan x="' + x + '">' + FS6_SHORT[c] + '</tspan>' +
        '<tspan x="' + x + '" dy="11" font-size="9.5" font-weight="600" fill="#1F5FE0">' +
        (vals[i] * 100).toFixed(0) + '%</tspan></text>';
    }).join('');

    return '<div class="fs-radar-wrap"><svg class="fs-radar" viewBox="0 0 300 224">' +
      rings + axes + poly(avg, '#B9C7D8', 'rgba(185,199,216,.15)', true) +
      poly(vals, '#1F5FE0', 'rgba(31,95,224,.16)', false) + labels +
      '</svg><div class="fs-radar-lg"><span><i class="i-cur"></i>当前小区</span>' +
      '<span><i class="i-avg"></i>研究区均值</span></div></div>';
  }

  /* 雷达顶点悬浮提示 */
  function fsBindRadarTip(box, fid) {
    var svg = box.querySelector('.fs-radar');
    if (!svg) return;
    var tab = fsTab();
    var tip = document.createElement('div');
    tip.className = 'fs-tip';
    tip.style.display = 'none';
    box.appendChild(tip);
    svg.addEventListener('mousemove', function (e) {
      var t = e.target;
      if (!t.classList || !t.classList.contains('fs-rdot')) { tip.style.display = 'none'; return; }
      var c = FS6[+t.getAttribute('data-i')];
      var n = tab[fid][c] || 0, b = fsBase(tab, c);
      tip.innerHTML = '<b>' + c + '</b><span>圈内 <em>' + n + '</em> 处 · 基准 ' + b + ' 处</span>' +
        '<span>达标率 ' + (fsRate(tab, fid, c) * 100).toFixed(0) + '% · 第 ' + fsRank(tab, c, fid) + ' / 20 位</span>';
      var br = box.getBoundingClientRect(), rr = t.getBoundingClientRect();
      tip.style.display = 'block';
      tip.style.left = (rr.left - br.left + rr.width / 2) + 'px';
      tip.style.top = (rr.top - br.top - 6) + 'px';
    });
    svg.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
  }

  /* =======================================================
     模块五：设施短板热力图（20 小区 × 六小类）
     —— 行 = 20 个居住起点，列 = 六小类计分设施
     —— 色 = 达标率（圈内数量 ÷ 20 小区中位数基准），深红 = 整类空白
     —— 行按「平均缺口率」降序，短板最多的小区排在最上方
     数据：APP_DATA.facStructure（与上方雷达、覆盖统计、左侧体检查同源）
     ======================================================= */

  /* 小区名压缩：去掉重复的社区前缀，保证 72px 列宽内可读 */
  function fsShortName(n) {
    var s = String(n || '').replace(/\s/g, '');
    s = s.replace('七彩云南·第壹城社区', '').replace('七彩云南·第壹城', '').replace('七彩云南第壹城', '');
    s = s.replace('滇池明珠广场', '滇池明珠');
    s = s.replace(/^[·\-—]/, '');
    return s || '第壹城社区';
  }

  /* 达标率 → 配色：0% 珊瑚红（短板）→ 50% 琥珀 → 100% 薄荷绿（充足） */
  function heatColor(t) {
    t = Math.max(0, Math.min(1, t));
    var h, s;
    if (t < 0.5) { h = 2 + t * 80; s = 80 + t * 4; }
    else { h = 42 + (t - 0.5) / 0.5 * 116; s = 84 - (t - 0.5) / 0.5 * 32; }
    var l = 70 + t * 12;
    return 'hsl(' + h.toFixed(0) + ',' + s.toFixed(0) + '%,' + l.toFixed(0) + '%)';
  }

  /* 热力图列头（横排，4 字者两行，避免竖排折列） */
  var HEAT_LAB = {
    '菜市场与生鲜': '菜市场', '医疗健康': '医疗', '养老托幼': '养老<br>托幼',
    '生活服务': '生活<br>服务', '购物与便利': '购物<br>便利', '文体休闲': '文体<br>休闲'
  };

  function fsHeatBlock(tab, o) {
    var fids = Object.keys(tab);
    /* 每类的配置基准 + 未达基准的小区数（用于底部汇总行） */
    var base = {}, missCnt = {};
    FS6.forEach(function (c) {
      base[c] = fsBase(tab, c);
      missCnt[c] = fids.filter(function (k) { return ((tab[k] || {})[c] || 0) < base[c]; }).length;
    });

    var rows = fids.map(function (k) {
      var d = tab[k] || {};
      var oo = null;
      for (var i = 0; i < S.origins.length; i++) if (String(S.origins[i].fid) === String(k)) { oo = S.origins[i]; break; }
      oo = oo || {};
      var cells = FS6.map(function (c) {
        var b = base[c] || 0, n = d[c] || 0;
        return { c: c, n: n, b: b, r: b ? Math.min(1, n / b) : 0, gap: Math.max(0, b - n) };
      });
      var miss = cells.filter(function (x) { return x.r < 1; }).length;
      var lack = cells.reduce(function (a, x) { return a + (1 - x.r); }, 0) / FS6.length;
      return { fid: k, name: oo.name || k, short: fsShortName(oo.name), cells: cells, miss: miss, lack: lack };
    });
    /* 短板重的在上：形成"上红下绿"的梯度，一眼看出谁是洼地 */
    rows.sort(function (a, b) { return b.lack - a.lack; });

    var H = ['<div class="fs-heat"><div class="fs-heat-grid">'];

    /* 表头一：类别名 */
    H.push('<div class="fs-heat-row"><div class="fs-heat-corner">小区<em>按短板降序 ↓</em></div>');
    FS6.forEach(function (c) { H.push('<div class="fs-heat-h">' + HEAT_LAB[c] + '</div>'); });
    H.push('<div class="fs-heat-hx">短板</div></div>');

    /* 表头二：配置基准（中位数） */
    H.push('<div class="fs-heat-row"><div class="fs-heat-blab">配置基准</div>');
    FS6.forEach(function (c) { H.push('<div class="fs-heat-b">' + base[c] + '</div>'); });
    H.push('<div class="fs-heat-b">类</div></div>');

    /* 数据行 */
    rows.forEach(function (r) {
      var cur = String(r.fid) === String(o.fid);
      H.push('<div class="fs-heat-row fs-heat-dr' + (cur ? ' is-cur' : '') + '" data-fid="' + r.fid + '"' +
        ' title="' + r.name + '">');
      H.push('<div class="fs-heat-n"><span>' + r.short + '</span></div>');
      r.cells.forEach(function (x) {
        H.push('<div class="fs-heat-c' + (x.n ? '' : ' is-k') + '" data-fid="' + r.fid + '" data-cls="' + x.c + '"' +
          (x.n ? ' style="background:' + heatColor(x.r) + '"' : '') + '>' + x.n + '</div>');
      });
      H.push('<div class="fs-heat-m" style="background:' + heatColor(1 - r.miss / FS6.length) + '">' + r.miss + '</div>');
      H.push('</div>');
    });

    /* 汇总行：全区每类"未达基准"的小区数
       色阶以"半数小区（10 / 20）未达"为最差基准，否则 7~10 之间的差距看不出来 */
    H.push('</div><div class="fs-heat-row fs-heat-sum"><div class="fs-heat-n"><span>全区未达基准</span></div>');
    FS6.forEach(function (c) {
      var mt = 1 - Math.min(1, missCnt[c] / Math.max(10, fids.length / 2));
      H.push('<div class="fs-heat-m" style="background:' + heatColor(mt) + '">' + missCnt[c] + '</div>');
    });
    H.push('<div class="fs-heat-m fs-heat-mx"></div></div>');

    /* 色阶图例 */
    var scale = '';
    for (var i = 0; i <= 10; i++) scale += '<i style="background:' + heatColor(i / 10) + '"></i>';
    H.push('<div class="fs-heat-lg"><span class="fs-heat-lg-lab">达标率</span>' +
      '<span class="fs-heat-scale">' + scale + '</span>' +
      '<span class="fs-heat-lg-v">0% → ≥100%</span>' +
      '<span class="fs-heat-lg-ko"><i></i>空白</span></div>');

    /* 自动读图结论：短板最重的小区 + 全区共性缺口 + 相对完善类别 */
    var missSorted = FS6.slice().sort(function (a, b) { return missCnt[b] - missCnt[a]; });
    var mx = missCnt[missSorted[0]], mn = missCnt[missSorted[FS6.length - 1]];
    var worstCs = FS6.filter(function (c) { return missCnt[c] === mx; }).map(function (c) { return FS6_SHORT[c]; });
    var bestCs = FS6.filter(function (c) { return missCnt[c] === mn; }).map(function (c) { return FS6_SHORT[c]; });
    H.push('<div class="fs-heat-sum-txt">短板最重的是 <b>' + rows[0].short + '</b>（' + rows[0].miss +
      ' 类未达基准）；全区共性缺口为 <b>' + worstCs.join(' / ') + '</b>（各 ' + mx + ' / ' + fids.length +
      ' 个小区未达），相对最完善的是 <b>' + bestCs.join(' / ') + '</b>（' + mn + ' / ' + fids.length + ' 未达）。</div>');

    H.push('<div class="fs-heat-cap">行 = 20 个居住起点，列 = 六小类计分设施；格内数字为<b>圈内设施数</b>，' +
      '底色为该类<b>达标率</b>（圈内 ÷ 配置基准），<b>深红</b>表示整类空白（0 处）；' +
      '右侧「短板」列 = 该小区<b>未达基准的类别数</b>（0–6），底部一行为每类<b>未达基准的小区数</b>。' +
      '悬停格子看明细，<b>点击整行</b>可把该小区设为当前定位。</div>');

    H.push('</div>');
    return H.join('');
  }

  /* 热力图交互：格内悬浮明细 + 整行点击切换小区 */
  function fsBindHeat(box, tab) {
    var grid = box.querySelector('.fs-heat-grid');
    if (!grid) return;
    var tip = document.createElement('div');
    tip.className = 'fs-tip';
    box.appendChild(tip);

    function hide() { tip.style.display = 'none'; }

    grid.addEventListener('mousemove', function (e) {
      var t = e.target;
      if (!t.classList || !t.classList.contains('fs-heat-c')) { hide(); return; }
      var fid = t.getAttribute('data-fid'), c = t.getAttribute('data-cls');
      var n = (tab[fid] || {})[c] || 0, b = fsBase(tab, c);
      var rate = b ? Math.min(1, n / b) : 0;
      var nm = '';
      for (var i = 0; i < S.origins.length; i++) if (String(S.origins[i].fid) === String(fid)) { nm = S.origins[i].name; break; }
      tip.innerHTML = '<b>' + nm + ' · ' + c + '</b>' +
        '<span>圈内 <em>' + n + '</em> 处 · 配置基准 ' + b + ' 处</span>' +
        '<span>达标率 ' + (rate * 100).toFixed(0) + '% · ' +
        (n ? '缺 ' + Math.max(0, b - n) + ' 处' : '<em>整类空白</em>') + ' · 第 ' + fsRank(tab, c, fid) + ' / 20 位</span>';
      var br = box.getBoundingClientRect(), rr = t.getBoundingClientRect();
      tip.style.display = 'block';
      tip.style.left = (rr.left - br.left + rr.width / 2) + 'px';
      tip.style.top = (rr.top - br.top - 5) + 'px';
    });
    grid.addEventListener('mouseleave', hide);

    grid.addEventListener('click', function (e) {
      var row = e.target.closest ? e.target.closest('.fs-heat-dr') : null;
      if (!row) return;
      var fid = +row.getAttribute('data-fid');
      if (!fid || fid === state.focus) return;
      /* setFocus 会整块重渲染面板，先记住滚动位置再还原，避免视图跳回顶部 */
      var body = document.getElementById('panelBody');
      var st = body ? body.scrollTop : 0;
      setFocus(fid, true);
      if (body) body.scrollTop = st;
    });
  }

  /* =======================================================
     ② 社区公平性对比（顶部工具栏按钮 → 弹窗）
     研究区两个街道级社区：彩云社区（9 小区） vs 春融社区（11 小区）
     按社区聚合五维得分（青年/老年双口径）与六小类配置，弹窗内对比
     ======================================================= */
  (function initCmpModal() {
    var btn = document.getElementById('btnCmp');
    if (!btn) return;

    var GRADE_C = { '优秀': '#0E9F6E', '良好': '#22C55E', '中等': '#38BDF8', '偏弱': '#F97316', '短板突出': '#EF4444' };
    var CLS6 = ['菜市场与生鲜', '医疗健康', '养老托幼', '生活服务', '购物与便利', '文体休闲'];
    var C_A = '#1F5FE0', C_B = '#F97316';

    function gini(arr) {
      if (!arr.length) return 0;
      var v = arr.slice().sort(function (a, b) { return a - b; });
      var n = v.length, s = 0, tot = 0;
      v.forEach(function (x, i) { s += (i + 1) * x; tot += x; });
      return tot ? (2 * s / (n * tot) - (n + 1) / n) : 0;
    }

    function agg(comm) {
      var os = S.origins.filter(function (o) { return o.community === comm; });
      var r = { comm: comm, n: os.length, avgY: 0, avgE: 0, grades: {}, facs: {}, clsRate: {}, tops: [] };
      CLS6.forEach(function (k) { r.facs[k] = 0; r.clsRate[k] = 0; });
      os.forEach(function (o) {
        var s1 = scOf(o.fid, 'std'), s2 = scOf(o.fid, 'elder');
        var y1 = s1 ? s1.total : 0;
        r.avgY += y1; r.avgE += (s2 ? s2.total : 0);
        if (s1) { r.grades[s1.grade] = (r.grades[s1.grade] || 0) + 1; r.tops.push({ fid: o.fid, name: o.name, y: y1, g: s1.grade }); }
        var fs1 = FS ? FS.std[o.fid] : null;
        if (fs1) CLS6.forEach(function (k) { r.facs[k] += (fs1[k] || 0); });
        if (s1 && s1.cls) CLS6.forEach(function (k) { r.clsRate[k] += (s1.cls[k] || 0); });
      });
      var n = os.length || 1;
      r.avgY /= n; r.avgE /= n;
      CLS6.forEach(function (k) { r.clsRate[k] /= n; });
      r.tops.sort(function (a, b) { return b.y - a.y; });
      r.top = r.tops[0]; r.bot = r.tops[r.tops.length - 1];
      r.gini = gini(r.tops.map(function (t) { return t.y; }));
      r.tot6 = CLS6.reduce(function (a, k) { return a + r.facs[k]; }, 0);
      return r;
    }

    function gradeDist(g) {
      return ['优秀', '良好', '中等', '偏弱', '短板突出'].filter(function (k) { return g[k]; })
        .map(function (k) { return '<i style="color:' + GRADE_C[k] + '">' + k + '×' + g[k] + '</i>'; }).join(' ') || '—';
    }
    function chip(t) {
      return '<button class="cmp-os" data-fid="' + t.fid + '"><b style="color:' + (GRADE_C[t.g] || '#64748B') + '">' + t.y.toFixed(0) + '</b>' + t.name + '</button>';
    }

    function cardHTML(r) {
      return '<div class="cmp-card">' +
        '<div class="cmp-card-head"><span class="nm">' + r.comm + '</span><span class="nn">' + r.n + ' 个小区</span></div>' +
        '<div class="cmp-score"><b>' + r.avgY.toFixed(1) + '</b><span>青年口径均分</span></div>' +
        '<div class="cmp-sub">老年口径 <b>' + r.avgE.toFixed(1) + '</b>（老年较青年 ' + (r.avgE - r.avgY >= 0 ? '+' : '−') + Math.abs(r.avgE - r.avgY).toFixed(1) + '）</div>' +
        '<div class="cmp-grades">' + gradeDist(r.grades) + '</div>' +
        '<div class="cmp-oslist">' + r.tops.map(chip).join('') + '</div>' +
        '</div>';
    }

    function buildHTML() {
      var A = agg('彩云社区'), B = agg('春融社区');

      function cmpRow(label, a, b, unit, higherBetter, fmt) {
        fmt = fmt || function (x) { return x.toFixed(1); };
        var ca = '', cb = '';
        if (a !== b) {
          var aWin = higherBetter ? a > b : a < b;
          ca = aWin ? ' class="win"' : ' class="lose"';
          cb = aWin ? ' class="lose"' : ' class="win"';
        }
        return '<tr><th>' + label + '</th><td' + ca + '>' + fmt(a) + unit + '</td><td' + cb + '>' + fmt(b) + unit + '</td></tr>';
      }

      var rows =
        cmpRow('青年口径综合得分（均）', A.avgY, B.avgY, ' 分', true) +
        cmpRow('老年口径综合得分（均）', A.avgE, B.avgE, ' 分', true) +
        cmpRow('代际差（老年 − 青年）', A.avgE - A.avgY, B.avgE - B.avgY, ' 分', true) +
        cmpRow('内部基尼（小区得分均衡度）', A.gini, B.gini, '', false, function (x) { return x.toFixed(3); }) +
        cmpRow('六小类设施总量（青年圈）', A.tot6, B.tot6, ' 处', false, function (x) { return Math.round(x).toLocaleString(); });

      var table = '<table class="cmp-table">' +
        '<tr><th></th><td class="cap" style="color:' + C_A + '">' + A.comm + '</td><td class="cap" style="color:' + C_B + '">' + B.comm + '</td></tr>' +
        rows + '</table>';

      var clsBars = CLS6.map(function (k) {
        var a = A.clsRate[k], b = B.clsRate[k];
        var d = a - b;
        return '<div class="cmp-cls"><span class="n"><i style="background:' + ((CLS_MAP[k] || {}).c || '#94A3B8') + '"></i>' + k + '</span>' +
          '<div class="bars">' +
          '<div class="bar"><i style="width:' + Math.max(2, a) + '%;background:' + C_A + '"></i><em>' + a.toFixed(0) + '</em></div>' +
          '<div class="bar"><i style="width:' + Math.max(2, b) + '%;background:' + C_B + '"></i><em>' + b.toFixed(0) + '</em></div>' +
          '</div>' +
          '<span class="d" style="color:' + (d >= 0 ? C_A : C_B) + '">' + (d >= 0 ? '彩云高 ' : '春融高 ') + Math.abs(d).toFixed(0) + '</span>' +
          '</div>';
      }).join('');

      var lead = A.avgY >= B.avgY ? A : B;
      var worstK = CLS6.reduce(function (w, k) {
        return Math.abs(A.clsRate[k] - B.clsRate[k]) > Math.abs(A.clsRate[w] - B.clsRate[w]) ? k : w;
      }, CLS6[0]);
      var wk = A.clsRate[worstK] < B.clsRate[worstK] ? B : A;
      var verdict = '整体：<b style="color:#0E9F6E">' + lead.comm + '</b> 青年口径平均领先 ' +
        Math.abs(A.avgY - B.avgY).toFixed(1) + ' 分；类别差距最大的是「<b>' + worstK + '</b>」（' +
        wk.comm + ' 落后 ' + Math.abs(A.clsRate[worstK] - B.clsRate[worstK]).toFixed(0) + ' 分）；代际公平：老年较青年，彩云 ' +
        (A.avgE - A.avgY >= 0 ? '+' : '−') + Math.abs(A.avgE - A.avgY).toFixed(1) + ' 分、春融 ' +
        (B.avgE - B.avgY >= 0 ? '+' : '−') + Math.abs(B.avgE - B.avgY).toFixed(1) + ' 分。';

      return '<div class="cmp-wrap">' +
        '<div class="cmp-cards">' + cardHTML(A) + '<div class="cmp-vs">VS</div>' + cardHTML(B) + '</div>' +
        table +
        '<div class="cmp-cls-title">六小类类别得分率对比<span>小区均值 · 满格 100</span></div>' +
        '<div class="cmp-legend2"><span><i style="background:' + C_A + '"></i>彩云社区</span><span><i style="background:' + C_B + '"></i>春融社区</span></div>' +
        clsBars +
        '<div class="cmp-verdict">' + verdict + '</div>' +
        '<div class="cmp-tip">点击小区芯片可定位到地图该小区</div>' +
        '</div>';
    }

    btn.addEventListener('click', function () {
      if (!window.__openModal) return;
      window.__openModal('② 社区公平性对比 · 彩云 vs 春融', buildHTML());
      var card = document.querySelector('#lpModal .lp-modal-card');
      if (card) card.classList.add('is-wide');
    });

    /* 小区芯片 → 定位地图（事件委托，弹窗内容每次重建也能用） */
    var modalBody = document.getElementById('lpModalBody');
    if (modalBody) modalBody.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('.cmp-os');
      if (b) {
        setFocus(+b.dataset.fid, true);
        var m = document.getElementById('lpModal');
        if (m) m.classList.remove('is-on');
        var wc = document.querySelector('#lpModal .lp-modal-card');
        if (wc) wc.classList.remove('is-wide');
      }
    });
  })();

  /* =======================================================
     均等性（equity tab）—— 基尼系数 / 洛伦兹曲线 / 区位熵
     数据：APP_DATA.facStructure（20 起点 × 15 分钟圈逐类计数）
     口径：青年 = 标准成人 15 分钟圈（80 m/min）；
          老年 = 适老步速 15 分钟圈（60 m/min），随顶部视角联动
     基尼系数：G = 2·Σ(i·xᵢ)/(n·Σx) − (n+1)/n，x 升序
     区位熵：LQ = (圈内该类占比) ÷ (研究区该类占比)，≥1 即高于全区平均
     ======================================================= */
  function eqGini(arr) {
    var v = arr.slice().sort(function (a, b) { return a - b; });
    var n = v.length, s = 0, i, cum = 0;
    for (i = 0; i < n; i++) s += v[i];
    if (!s) return 0;
    for (i = 0; i < n; i++) cum += (i + 1) * v[i];
    return (2 * cum) / (n * s) - (n + 1) / n;
  }
  function eqGiniOf(tab, key) {
    return eqGini(Object.keys(tab).map(function (k) { return tab[k][key] || 0; }));
  }
  /* 洛伦兹点列：起点按可达设施量升序，返回 [[累计小区%,累计设施%]]，含 (0,0) */
  function eqLorenz(tab, key) {
    var vals = Object.keys(tab).map(function (k) { return tab[k][key] || 0; })
      .sort(function (a, b) { return a - b; });
    var n = vals.length, s = 0, i, c = 0, pts = [[0, 0]];
    for (i = 0; i < n; i++) s += vals[i];
    for (i = 0; i < n; i++) { c += vals[i]; pts.push([(i + 1) / n * 100, s ? c / s * 100 : 0]); }
    return pts;
  }
  /* 区位熵：圈内该类占比 / 20 个小区圈内合计占比
     —— 分母必须与分子同口径（都取"15 分钟圈内、当前步速"），
        不能拿全区设施总量作分母：全区点集含起步区外的设施，
        会把比值整体拉低（菜市场会从 0.66 掉到 0.26），失去可比性。 */
  function eqLQ(tab, fid, cls) {
    var d = tab[String(fid)];
    if (!d || !d.total) return 0;
    var Nc = 0, N = 0;
    Object.keys(tab).forEach(function (k) {
      Nc += (tab[k][cls] || 0);
      N += (tab[k].total || 0);
    });
    if (!Nc || !N) return 0;
    return ((d[cls] || 0) / d.total) / (Nc / N);
  }
  /* 起点按可达设施量升序（用于洛伦兹点序与基尼贡献分解） */
  function eqSorted(tab, key) {
    return Object.keys(tab).map(function (k) { return { fid: k, v: tab[k][key] || 0 }; })
      .sort(function (a, b) { return a.v - b.v; });
  }
  /* 单个小区对全区基尼系数的贡献（Lerman–Yitzhaki 分解，ΣS = G）
     S_k = 2/(n·μ) · (x_k − μ) · (F_k − 0.5)，F_k = (r_k − 0.5)/n（升序秩） */
  function eqContrib(tab, fid) {
    var list = eqSorted(tab, 'total'), n = list.length, mu = 0, i, r = -1;
    list.forEach(function (x) { mu += x.v; });
    mu /= n;
    for (i = 0; i < n; i++) if (String(list[i].fid) === String(fid)) { r = i; break; }
    if (r < 0 || !mu) return { mu: mu, dev: 0, s: 0, rank: 0, n: n };
    var F = (r + 0.5) / n;
    return { mu: mu, dev: list[r].v / mu, rank: r + 1, n: n,
      s: 2 / (n * mu) * (list[r].v - mu) * (F - 0.5) };
  }
  function eqGiniLevel(g) {
    return g < 0.2 ? '高度均衡' : g < 0.3 ? '总体均衡' : g < 0.4 ? '相对均衡' : '失衡';
  }

  /* =======================================================
     供需匹配度（组团口径 · 人口加权）
       供给 S_g = 该组团全部起点 15 分钟圈并集内的去重六小类设施数
       需求 D_g = 组团人口（户数 × 2.47，住房承载人口）
       基准 μ   = ΣS ÷ ΣD × 1000 —— 全区每千人可达设施数
       期望 E_g = μ × D_g ÷ 1000 —— 按人口应得的可达设施量
       供需比 R = S_g ÷ E_g = 该组团"可达设施份额 ÷ 人口份额"
       匹配度 M = min(S,E) ÷ max(S,E) × 100 = 100·e^(−|ln R|)，100 为完全匹配
     之所以用组团而不是单个起点：第壹城 7 苑、惠兰园 8 苑、惠景园 2 苑的
     生活圈大面积重叠，按起点各自算人均会把同一批共享设施重复计入。
     ======================================================= */
  var PV = window.APP_DATA.population || null;
  var EQ_GN = {
    '七彩云南第壹城': '七彩云南·第壹城', '实力心城': '实力心城', '惠兰园': '惠兰园',
    '惠景园': '惠景园', '滇池明珠广场': '滇池明珠广场', '中交锦澜府': '中交·锦澜府'
  };
  var EQ_GS = {
    '七彩云南第壹城': '第壹', '实力心城': '实力', '惠兰园': '惠兰',
    '惠景园': '惠景', '滇池明珠广场': '滇池', '中交锦澜府': '锦澜'
  };
  function eqGroupOf(fid) {
    if (!PV || !PV.origins) return null;
    var x = PV.origins[String(fid)];
    return (x && PV.groups && PV.groups[x.group]) ? x.group : null;
  }
  function eqGroupData() {
    if (!PV || !PV.groups) return null;
    var mode = state.mode === 'elder' ? 'elder' : 'std';
    var ks = Object.keys(PV.groups), totPop = 0, totS = 0, byCls = {};
    FS6.forEach(function (c) { byCls[c] = 0; });
    ks.forEach(function (k) {
      var g = PV.groups[k], cl = g['cls_' + mode] || {};
      totPop += g.pop || 0;
      totS += g['six6_' + mode] || 0;
      FS6.forEach(function (c) { byCls[c] += (cl[c] || 0); });
    });
    if (!totPop) return null;
    var mu = totS / totPop * 1000, base = {};
    FS6.forEach(function (c) { base[c] = byCls[c] / totPop * 1000; });
    var list = ks.map(function (k) {
      var g = PV.groups[k], s = g['six6_' + mode] || 0, p = g.pop || 0;
      var exp = mu * p / 1000, r = exp ? s / exp : 0;
      return {
        key: k, name: EQ_GN[k] || k, short: EQ_GS[k] || k,
        pop: p, hh: g.hh || 0, s: s, exp: exp, r: r,
        m: Math.min(s, exp) / Math.max(s, exp) * 100,
        perK: g['perK_' + mode] || 0, cls: g['cls_' + mode] || {}
      };
    }).sort(function (a, b) { return a.r - b.r; });
    return { mu: mu, totS: totS, totPop: totPop, base: base, byCls: byCls, list: list, mode: mode };
  }
  /* 匹配配色：红=不足 · 琥珀=偏少 · 绿=匹配 · 蓝=富余 · 紫=显著富余 */
  function eqMatchColor(r) {
    if (r < 0.5) return '#E5484D';
    if (r < 0.8) return '#F59E0B';
    if (r <= 1.25) return '#11B981';
    if (r <= 2) return '#1F5FE0';
    return '#7C5CFA';
  }
  function eqMatchWord(r) {
    if (r < 0.5) return '严重不足';
    if (r < 0.8) return '供给偏少';
    if (r <= 1.25) return '基本匹配';
    if (r <= 2) return '供给富余';
    return '显著富余';
  }

  /* —— 模块：供需散点 + 组团匹配条 —— */
  function eqSdBlock(o, SD) {
    if (!SD || !SD.list.length) return '';
    var cur = eqGroupOf(o.fid);
    var mu = SD.mu, n = SD.list.length;
    var okN = SD.list.filter(function (x) { return x.m >= 80; }).length;
    var worst = SD.list[0];

    /* 散点：横=人口，纵=可达设施，参考线=供需平衡 */
    var W = 306, H = 178, L = 30, Rr = 10, T = 12, B = 26;
    var pw = W - L - Rr, ph = H - T - B;
    var xMax = 13500, yMax = 420;
    function px(v) { return (L + pw * v / xMax).toFixed(1); }
    function py(v) { return (T + ph * (1 - v / yMax)).toFixed(1); }

    var grid = '';
    [5000, 10000].forEach(function (v) {
      grid += '<line x1="' + px(v) + '" y1="' + py(yMax) + '" x2="' + px(v) + '" y2="' + py(0) + '" stroke="#F3F7FC"/>';
    });
    [100, 200, 300, 400].forEach(function (v) {
      grid += '<line x1="' + px(0) + '" y1="' + py(v) + '" x2="' + px(xMax) + '" y2="' + py(v) + '" stroke="#F3F7FC"/>';
    });
    var ticks = '';
    [[0, '0'], [5000, '5k'], [10000, '10k']].forEach(function (t) {
      ticks += '<text x="' + px(t[0]) + '" y="' + (T + ph + 11) + '" text-anchor="middle" font-size="7.5" fill="#A9B7C7">' + t[1] + '</text>';
    });
    [0, 100, 200, 300, 400].forEach(function (v) {
      ticks += '<text x="' + (L - 4) + '" y="' + py(v) + '" text-anchor="end" dominant-baseline="middle" font-size="7.5" fill="#A9B7C7">' + v + '</text>';
    });

    var band = '<polygon points="' + px(0) + ',' + py(0) + ' ' + px(xMax) + ',' + py(0.7 * mu * xMax / 1000) + ' ' +
      px(xMax) + ',' + py(1.3 * mu * xMax / 1000) + ' ' + px(0) + ',' + py(0) + '" fill="rgba(31,95,224,.10)"/>' +
      '<line x1="' + px(0) + '" y1="' + py(0) + '" x2="' + px(xMax) + '" y2="' + py(mu * xMax / 1000) +
      '" stroke="#1F5FE0" stroke-width="1.5" stroke-dasharray="5 3"/>';

    /* 标签偏移：完整名称较长，贴右边界的第壹/滇池/锦澜统一左置，避免出图 */
    var LBL = {
      '滇池明珠广场': { dx: -7.5, dy: -6.5, end: true },
      '中交锦澜府': { dx: -7.5, dy: -6.0, end: true },
      '七彩云南第壹城': { dx: -7.5, dy: -6.0, end: true }
    };
    var dots = SD.list.map(function (x) {
      var isCur = cur === x.key, col = eqMatchColor(x.r);
      var lb = LBL[x.key] || { dx: 7.5, dy: -6.0, end: false };
      var cx = +px(x.pop), cy = +py(Math.min(x.s, yMax));
      return '<circle class="eq-sd-dot' + (isCur ? ' is-cur' : '') + '" data-g="' + x.key + '" cx="' + cx + '" cy="' + cy +
        '" r="' + (isCur ? 5.8 : 4.6) + '" fill="' + col + '" stroke="#fff" stroke-width="1.4"/>' +
        '<text x="' + (cx + lb.dx) + '" y="' + (cy + lb.dy) + '" text-anchor="' + (lb.end ? 'end' : 'start') +
        '" font-size="7" font-weight="600" fill="' + (isCur ? '#1F5FE0' : '#48596D') +
        '" stroke="#fff" stroke-width="3.2" stroke-linejoin="round" paint-order="stroke">' + x.name + '</text>';
    }).join('');

    var svg = '<div class="eq-sd-wrap"><div class="fs-tip" style="display:none"></div>' +
      '<svg class="eq-sd-svg" viewBox="0 0 ' + W + ' ' + H + '">' +
      '<defs><clipPath id="eqsdClip"><rect x="' + L + '" y="' + T + '" width="' + pw + '" height="' + ph + '"/></clipPath></defs>' +
      grid + '<g clip-path="url(#eqsdClip)">' + band + '</g>' + ticks +
      '<line x1="' + px(0) + '" y1="' + py(0) + '" x2="' + px(xMax) + '" y2="' + py(0) + '" stroke="#DCE7F3"/>' +
      '<line x1="' + px(0) + '" y1="' + py(0) + '" x2="' + px(0) + '" y2="' + py(yMax) + '" stroke="#DCE7F3"/>' +
      dots +
      '<text x="' + (L + pw / 2) + '" y="' + (H - 2) + '" text-anchor="middle" font-size="8" fill="#8595A8">组团人口（人）</text>' +
      '<text x="' + (L - 2) + '" y="' + (T - 3) + '" text-anchor="start" font-size="8" fill="#8595A8">可达六小类设施（处）</text>' +
      '</svg>' +
      '<div class="eq-sd-lg">' +
      '<span><i class="ln"></i>供需平衡线（' + mu.toFixed(1) + ' 处/千人）</span>' +
      '<span><i class="bd"></i>±30% 容差带</span>' +
      '<span><i style="background:#E5484D"></i>不足</span>' +
      '<span><i style="background:#F59E0B"></i>偏少</span>' +
      '<span><i style="background:#11B981"></i>匹配</span>' +
      '<span><i style="background:#1F5FE0"></i>富余</span>' +
      '<span><i style="background:#7C5CFA"></i>显著富余</span>' +
      '</div></div>';

    var kpi = '<div class="eq-sd-kpi">' +
      '<div class="eq-sd-k"><span>全区可达基准</span><b>' + mu.toFixed(1) + '<small>处/千人</small></b><i>Σ可达 ÷ Σ人口</i></div>' +
      '<div class="eq-sd-k ' + (okN * 2 >= n ? 'ok' : '') + '"><span>供需基本匹配</span><b>' + okN + '<small>/ ' + n + ' 组团</small></b><i>匹配度 ≥ 80</i></div>' +
      '<div class="eq-sd-k bad"><span>缺口最大</span><b>−' + Math.round((1 - worst.r) * 100) + '<small>%</small></b><i>' + worst.name + '</i></div>' +
      '</div>';

    var rows = '<div class="eq-sd-sub">条长 = 匹配度（100 即供需相等）　×值 = 可达设施份额 ÷ 人口份额</div>' +
      '<div class="eq-sd-rows">' + SD.list.map(function (x) {
      var col = eqMatchColor(x.r);
      return '<div class="eq-sd-row' + (cur === x.key ? ' is-cur' : '') + '" data-g="' + x.key + '"' +
        ' title="' + x.name + '：可达 ' + x.s + ' 处 / 按人口应得 ' + Math.round(x.exp) + ' 处，' + eqMatchWord(x.r) + '">' +
        '<span class="eq-sd-n">' + x.short + '</span>' +
        '<div class="eq-sd-bar"><i style="width:' + Math.max(2, x.m).toFixed(1) + '%;background:' + col + '"></i></div>' +
        '<span class="eq-sd-pk">' + x.perK.toFixed(1) + '/千人</span>' +
        '<b class="eq-sd-r" style="color:' + col + '">×' + x.r.toFixed(2) + '</b></div>';
    }).join('') + '</div>';

    /* 结论：人口份额 vs 供给份额 */
    var low2 = SD.list.slice(0, 2);
    var lp = low2.reduce(function (a, x) { return a + x.pop; }, 0);
    var ls = low2.reduce(function (a, x) { return a + x.s; }, 0);
    var hi = SD.list[SD.list.length - 1];
    var cap = '<div class="eq-lz-cap">供给取<b>组团 15 分钟圈并集内去重</b>的六小类设施数，需求取<b>组团人口</b>；' +
      'R = 该组团<b>可达设施份额 ÷ 人口份额</b>，匹配度 = 100·e<sup>−|lnR|</sup>。' +
      '<br>' + low2.map(function (x) { return x.name; }).join('、') + ' 合计 <b>' + lp.toLocaleString() + '</b> 人（占 ' +
      (lp / SD.totPop * 100).toFixed(1) + '%），可达设施仅占 <b>' + (ls / SD.totS * 100).toFixed(1) + '%</b>；' +
      '而 <b>' + hi.name + '</b> 为人口的 ' + hi.r.toFixed(2) + ' 倍——紧邻片区商业核心，设施跨组团共享，属<b>可调配富余</b>。' +
      '新增布点应优先投向前者。</div>';

    return kpi + svg + rows + cap;
  }

  /* —— 模块：当前组团的六小类需求匹配（对数刻度，1.0 = 全区同类人均） —— */
  function eqClsBlock(o, SD) {
    var gk = eqGroupOf(o.fid);
    if (!SD || !gk) return '';
    var g = PV.groups[gk], mode = SD.mode;
    var cls = g['cls_' + mode] || {};
    /* 对数刻度 0.1×–5×，中点 1.0 落在 58.9% */
    var LOGMI = Math.log(0.1), SPAN = Math.log(5) - Math.log(0.1), MID = -LOGMI / SPAN;
    var items = FS6.map(function (c) {
      var cnt = cls[c] || 0, perK = g.pop ? cnt / g.pop * 1000 : 0;
      var base = SD.base[c] || 0, r = base ? perK / base : 0;
      var pos = r > 0 ? (Math.log(r) - LOGMI) / SPAN : 0;
      pos = Math.max(0.02, Math.min(0.975, pos));
      return { c: c, cnt: cnt, perK: perK, base: base, r: r, pos: pos,
        col: eqMatchColor(r), def: c === '菜市场与生鲜' || c === '医疗健康' || c === '养老托幼' || c === '文体休闲' };
    });
    var bad = items.slice().sort(function (a, b) { return a.r - b.r; })[0];
    var good = items.slice().sort(function (a, b) { return b.r - a.r; })[0];
    var livR = items.filter(function (x) { return x.def; });
    var conR = items.filter(function (x) { return !x.def; });
    var avg = function (arr) { return arr.reduce(function (a, x) { return a + x.r; }, 0) / arr.length; };

    var body = items.map(function (x) {
      var left = Math.min(x.pos, MID) * 100, wid = Math.abs(x.pos - MID) * 100;
      return '<div class="eq-cl-row" title="' + FS6_SHORT[x.c] + '：圈内 ' + x.cnt + ' 处，' +
        x.perK.toFixed(2) + ' 处/千人，全区 ' + x.base.toFixed(2) + ' 处/千人">' +
        '<i class="lg-dot" style="background:' + (CLS_MAP[x.c] ? CLS_MAP[x.c].c : '#94A3B8') + '"></i>' +
        '<span class="eq-cl-n">' + FS6_SHORT[x.c] + '</span>' +
        '<div class="eq-cl-track"><i class="eq-cl-tick" style="left:' + (MID * 100).toFixed(1) + '%"></i>' +
        '<i class="eq-cl-fill" style="left:' + left.toFixed(1) + '%;width:' + Math.max(1.2, wid).toFixed(1) + '%;background:' + x.col + '"></i>' +
        '<i class="eq-cl-pt" style="left:calc(' + (x.pos * 100).toFixed(1) + '% - 1px);background:' + x.col + '"></i></div>' +
        '<b class="eq-cl-v" style="color:' + x.col + '">×' + x.r.toFixed(2) + '</b>' +
        '<span class="eq-cl-pk">' + x.perK.toFixed(1) + '/千人</span></div>';
    }).join('');

    return '<div class="eq-cl">' + body +
      '<div class="eq-cl-lg"><span>◀ 低于全区人均</span><span>全区人均 = 竖线</span><span>高于全区人均 ▶</span></div>' +
      '</div>' +
      '<div class="eq-lz-cap">本组团（<b>' + (EQ_GN[gk] || gk) + '</b>，' + (g.pop || 0).toLocaleString() + ' 人）最短缺的是 <b>' +
      FS6_SHORT[bad.c] + '</b>：<b>' + bad.perK.toFixed(1) + '</b> 处/千人，仅为全区 ' + bad.base.toFixed(1) + ' 处/千人的 <b>×' +
      bad.r.toFixed(2) + '</b>；最接近基准的是 <b>' + FS6_SHORT[good.c] + '</b>（×' + good.r.toFixed(2) + '）。' +
      '民生四类平均 ×' + avg(livR).toFixed(2) + '，消费型两类平均 ×' + avg(conR).toFixed(2) + '，' +
      (avg(livR) < avg(conR) ? '<b>民生类缺口更紧</b>，补缺应先保菜市场、医疗、养老托幼与文体。' : '消费型配套缺口更紧，可随商业招商一并补齐。') + '</div>';
  }

  /* 散点悬浮提示：横向按真实宽度夹紧、纵向自动翻转，保证提示框完整可见 */
  function eqBindSd(box, SD) {
    var svg = box.querySelector('.eq-sd-svg');
    if (!svg || !SD) return;
    var tip = box.querySelector('.eq-sd-wrap .fs-tip');
    if (!tip) return;
    var wrap = box.querySelector('.eq-sd-wrap');
    svg.addEventListener('mousemove', function (e) {
      var t = e.target;
      if (!t || !t.classList || !t.classList.contains('eq-sd-dot')) { tip.style.display = 'none'; return; }
      var key = t.getAttribute('data-g');
      var x = SD.list.filter(function (q) { return q.key === key; })[0];
      if (!x) return;
      tip.innerHTML = '<b>' + x.name + ' · ' + eqMatchWord(x.r) + '</b>' +
        '<span>人口 <em>' + x.pop.toLocaleString() + '</em> · 可达 <em>' + x.s + '</em> / 应得 <em>' + Math.round(x.exp) + '</em> 处</span>' +
        '<span>' + x.perK.toFixed(1) + ' 处/千人 · R=×' + x.r.toFixed(2) + ' · 匹配度 <em>' + x.m.toFixed(0) + '</em>/100</span>';

      /* 先隐显一次，量出提示框真实尺寸，避免定位时闪跳 */
      tip.style.display = 'block';
      tip.style.visibility = 'hidden';
      tip.style.width = 'auto';
      tip.style.maxWidth = '';
      tip.style.whiteSpace = 'nowrap';
      tip.style.left = '0px';
      tip.style.top = '0px';
      tip.style.transform = 'none';
      var br = wrap.getBoundingClientRect();
      var rr = t.getBoundingClientRect();
      var pad = 3, gap = 8;
      var tw = tip.offsetWidth, th = tip.offsetHeight;

      /* 容器极窄、放不下单行时，才允许换行并量取新尺寸 */
      var maxW = br.width - pad * 2 - 2;
      if (tw > maxW) {
        tip.style.whiteSpace = 'normal';
        tip.style.maxWidth = maxW + 'px';
        tw = tip.offsetWidth;
        th = tip.offsetHeight;
      }
      /* 锁定宽度：否则被 left 推到右侧时，浏览器会按剩余宽度收缩换行 */
      tip.style.width = tw + 'px';

      var ax = rr.left - br.left + rr.width / 2;   /* 锚点 = 圆点中心 */
      var ay = rr.top - br.top + rr.height / 2;

      /* 横向：按提示框实际宽度夹紧，左右均不越过容器 */
      var half = tw / 2;
      var lx = Math.max(half + pad, Math.min(br.width - half - pad, ax));

      /* 纵向：圆点上方放得下就上弹，否则翻到圆点下方；两种模式都再夹紧一次兜底 */
      if (ay - gap - th >= pad) {
        tip.style.transform = 'translate(-50%,-100%)';
        tip.style.top = Math.max(pad + th, Math.min(br.height - pad, ay - gap)) + 'px';
      } else {
        tip.style.transform = 'translate(-50%,0)';
        tip.style.top = Math.max(pad, Math.min(br.height - pad - th, ay + gap)) + 'px';
      }
      tip.style.left = lx + 'px';
      tip.style.visibility = '';
    });
    svg.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
  }

  function renderEquity(o) {
    if (!FS) return renderPlaceholder('equity', o);
    var box = document.getElementById('panelBody');
    var tabCur = fsTab();
    var SD = eqGroupData();
    var isElder = state.mode === 'elder';
    var tabOther = FS[isElder ? 'std' : 'elder'];
    var gCur = eqGiniOf(tabCur, 'total');
    var gOther = eqGiniOf(tabOther, 'total');
    var gLiv = eqGiniOf(tabCur, 'livelihood');
    var gCon = eqGiniOf(tabCur, 'consume');
    var contrib = eqContrib(tabCur, o.fid);
    var diff = Math.abs(gCur - gOther);
    var modeName = isElder ? '适老口径 60 m/min' : '标准口径 80 m/min';
    var otherName = isElder ? '青年口径' : '适老口径';

    /* 最吃亏 / 最受益小区（当前口径可达设施量） */
    var fids = Object.keys(tabCur);
    var worst = fids.reduce(function (a, k) { return tabCur[k].total < tabCur[a].total ? k : a; }, fids[0]);
    var best = fids.reduce(function (a, k) { return tabCur[k].total > tabCur[a].total ? k : a; }, fids[0]);
    function fidName(f) {
      var x = S.origins.filter(function (q) { return String(q.fid) === String(f); })[0];
      return x ? x.name : f;
    }
    /* 当前小区区位熵排序 */
    var lqs = CLS.map(function (c) { return { c: c, v: eqLQ(tabCur, o.fid, c.k) }; })
      .sort(function (a, b) { return b.v - a.v; });
    var top = lqs[0], bot = lqs[lqs.length - 1];

    var html =
      '<div class="fs-head"><b>供需匹配与均等性</b><span>20 个小区 · ' + modeName + '</span></div>' +

      /* —— 模块一：供需匹配度（人口加权） —— */
      '<div class="fs-sect">供需匹配度<em>供给（可达设施）× 需求（人口）</em></div>' +
      eqSdBlock(o, SD) +

      /* —— 模块二：六小类需求匹配（当前组团） —— */
      '<div class="fs-sect">六小类需求匹配<em>' + (EQ_GN[eqGroupOf(o.fid)] || '当前组团') + ' · 相对全区同类人均</em></div>' +
      eqClsBlock(o, SD) +

      /* —— 模块三：基尼系数 —— */
      '<div class="fs-sect">可达设施基尼系数<em>0=绝对均衡 · 1=绝对失衡</em></div>' +
      '<div class="eq-gini">' +
      '<div><div class="eq-gini-num">' + (isElder ? '老年' : '青年') + '口径 <b>' + gCur.toFixed(4) + '</b></div>' +
      '<div class="eq-gini-cap">基尼系数' + (gCur < 0.4 ? '低于 0.4，服务分布总体较为均衡' : '高于 0.4，服务分布失衡') +
      ' · ' + eqGiniLevel(gCur) + '</div></div>' +
      '<div class="eq-gini-cmp">' +
      '<span class="eq-chip ' + (isElder ? 'old' : 'yng') + '">' + (isElder ? '老年' : '青年') + ' · ' + gCur.toFixed(3) + '</span>' +
      '<span class="eq-chip ghost">' + otherName + ' · ' + gOther.toFixed(3) + '</span>' +
      '<span class="eq-chip ' + (gCur > gOther ? 'bad' : 'good') + '">' +
      (gCur > gOther ? '老年口径更不均 + ' : '老年口径更均衡 − ') + diff.toFixed(3) + '</span>' +
      '</div></div>' +

      /* 单个小区的定位：偏离度 + 对基尼系数的贡献（这两项随小区变化） */
      '<div class="eq-self">' +
      '<div class="eq-self-h"><span>本小区定位</span><em>' + o.name + '</em></div>' +
      '<div class="eq-self-row">可达 <b>' + tabCur[String(o.fid)].total + '</b> 处 · 全区均值 ' + contrib.mu.toFixed(0) +
      ' 处 · 相当于均值的 <b class="' + (contrib.dev >= 1 ? 'up' : 'down') + '">×' + contrib.dev.toFixed(2) + '</b></div>' +
      '<div class="eq-self-row">在洛伦兹曲线上排第 <b>' + contrib.rank + ' / ' + contrib.n + '</b> 位（升序），' +
      '对全区基尼系数的贡献 <b>' + (contrib.s >= 0 ? '+' : '') + contrib.s.toFixed(4) + '</b>（20 个小区合计 = ' + gCur.toFixed(4) + '）</div>' +
      '</div>' +

      /* —— 模块四：洛伦兹曲线（双口径对比） —— */
      '<div class="fs-sect">洛伦兹曲线<em>累计小区占比 → 累计设施占比</em></div>' +
      eqLorenzSVG(tabCur, tabOther, isElder, o.fid) +
      '<div class="eq-lz-cap">曲线越贴近对角线越均衡；曲线与对角线之间面积 × 2 即基尼系数。切到适老视角后曲线整体下坠，说明<b>老年人群的设施分布更不均</b>。</div>' +
      '<div class="eq-lz-cap">注：洛伦兹曲线与基尼系数是<b>全区 20 个小区</b>的分布指标，不随单个小区改变；随小区改变的是它在曲线上的<b>位置</b>（深蓝大点）与<b>对基尼系数的贡献</b>。</div>' +

      /* —— 模块五：区位熵（当前小区） —— */
      '<div class="fs-sect">区位熵 · ' + o.name + '<em>结构构成 · 只看占比</em></div>' +
      '<div class="eq-lqs">' + CLS.map(function (c) {
        var lq = eqLQ(tabCur, o.fid, c.k);
        var col = lq >= 1 ? '#11B981' : lq >= 0.5 ? '#F59E0B' : '#E5484D';
        return '<div class="eq-lq"><i class="lg-dot" style="background:' + c.c + '"></i>' +
          '<span class="eq-lq-n">' + c.short + '</span>' +
          '<div class="eq-lq-bar"><i style="width:' + Math.min(100, lq / 2.5 * 100).toFixed(1) + '%;background:' + col + '"></i></div>' +
          '<b style="color:' + col + '">' + lq.toFixed(2) + '</b></div>';
      }).join('') + '</div>' +
      '<div class="eq-lz-cap">绿色 LQ ≥ 1.0 表示该类在此小区的<b>构成占比</b>高于 20 个小区圈内的平均构成；红色表示明显低于平均，是结构性短板。' +
      '<br>区位熵只比较<b>设施构成占比</b>、不除人口：某类 LQ 高只说明"这类在本圈设施里占比大"，不等于"够用"。判断是否够用请看上方<b>六小类需求匹配</b>（已按人口折算人均）。</div>' +

      /* —— 模块六：解读 —— */
      '<div class="readout"><div class="readout-h"><span>均等性解读</span><em>供需匹配 / 基尼 / 口径对比 / 区位熵</em></div>' +
      row('a', '20 个小区 15 分钟可达设施量的基尼系数为 ' + gCur.toFixed(4) + '（' + eqGiniLevel(gCur) + '）；其中民生型 ' + gLiv.toFixed(3) + '、消费型 ' + gCon.toFixed(3) + '，' + (gLiv < gCon ? '民生服务的空间分布比消费服务更均衡' : '消费服务的空间分布比民生服务更均衡')) +
      row('b', '口径对比：' + otherName + '基尼系数为 ' + gOther.toFixed(3) + '，当前' + (isElder ? '老年' : '青年') + '口径较其' + (gCur > gOther ? '高 ' : '低 ') + diff.toFixed(3) + (gCur > gOther ? '——步速下降把部分小区甩出 15 分钟圈，均等性恶化' : '——步速提升假设会掩盖小区间的差距')) +
      row('c', '当前小区区位熵最高的类别为 ' + top.c.short + '（LQ ' + top.v.toFixed(2) + '，' + (top.v >= 1 ? '高于' : '低于') + '20 小区圈内平均构成），最低为 ' + bot.c.short + '（LQ ' + bot.v.toFixed(2) + '），建议优先补 ' + bot.c.short + ' 类设施') +
      row('d', '小区间差距：' + fidName(best) + ' 可达 ' + tabCur[best].total + ' 处，而 ' + fidName(worst) + ' 仅 ' + tabCur[worst].total + ' 处（约为前者的 ' + (tabCur[worst].total / tabCur[best].total * 100).toFixed(0) + '%），是全区均等性改善的重点对象') +
      (SD ? (function () {
        var lowTxt = SD.list.slice(0, 2).map(function (x) { return x.name + '（×' + x.r.toFixed(2) + '）'; }).join('、');
        var ov = SD.list.filter(function (x) { return x.r > 1.25; });
        var ovTxt = ov.length ? ov.map(function (x) { return x.name + '（×' + x.r.toFixed(2) + '）'; }).join('、')
          : '暂无明显富余组团';
        return row('e', '供需匹配（人口加权）：全区可达基准 ' + SD.mu.toFixed(1) + ' 处/千人；' + lowTxt +
          ' 供给严重不足，' + ovTxt + ' 因紧邻核心区、设施跨组团共享而富余——' +
          '<b>新增供给应按人口份额配给，而非按总量摊派</b>');
      })() : '') +
      '</div>';

    box.innerHTML = html;
    eqBindSd(box, SD);
    eqBindTip(box);
  }

  /* 洛伦兹曲线 SVG：当前口径实线 + 另一口径虚线 + 均等对角线 */
  function eqLorenzSVG(tabCur, tabOther, isElder, curFid) {
    var ptsC = eqLorenz(tabCur, 'total');
    var ptsO = eqLorenz(tabOther, 'total');
    /* 当前小区在升序序列中的位次（1-based），用于在曲线上高亮 */
    var sorted = eqSorted(tabCur, 'total'), hl = -1;
    for (var s = 0; s < sorted.length; s++) if (String(sorted[s].fid) === String(curFid)) { hl = s + 1; break; }
    var W = 300, H = 196, L = 34, T = 10, R = 12, B = 30;
    var pw = W - L - R, ph = H - T - B;
    function px(v) { return (L + pw * v / 100).toFixed(1); }
    function py(v) { return (T + ph * (1 - v / 100)).toFixed(1); }
    function path(pts) {
      return pts.map(function (p, i) { return (i ? 'L' : 'M') + px(p[0]) + ' ' + py(p[1]); }).join(' ');
    }
    var grid = [25, 50, 75].map(function (p) {
      return '<line x1="' + px(p) + '" y1="' + py(0) + '" x2="' + px(p) + '" y2="' + py(100) + '" stroke="#F1F6FB"/>' +
        '<line x1="' + px(0) + '" y1="' + py(p) + '" x2="' + px(100) + '" y2="' + py(p) + '" stroke="#F1F6FB"/>';
    }).join('');
    var ticks = [0, 50, 100].map(function (p) {
      return '<text x="' + px(p) + '" y="' + (py(0) + 12) + '" text-anchor="middle" font-size="8.5" fill="#A9B7C7">' + p + '%</text>' +
        '<text x="' + (L - 5) + '" y="' + py(p) + '" text-anchor="end" dominant-baseline="middle" font-size="8.5" fill="#A9B7C7">' + p + '%</text>';
    }).join('');
    var dots = ptsC.map(function (p, i) {
      if (!i) return '';
      var on = (i === hl);
      return '<circle class="eq-ldot' + (on ? ' is-self' : '') + '" data-i="' + i + '" cx="' + px(p[0]) + '" cy="' + py(p[1]) +
        '" r="' + (on ? 5 : 3.2) + '" fill="' + (on ? '#1F5FE0' : '#fff') + '" stroke="#1F5FE0" stroke-width="' + (on ? 2 : 1.7) + '"/>';
    }).join('');
    var hlMark = hl > 0 ? '<line x1="' + px(ptsC[hl][0]) + '" y1="' + py(ptsC[hl][1]) + '" x2="' + px(ptsC[hl][0]) +
      '" y2="' + py(0) + '" stroke="#1F5FE0" stroke-width="1" stroke-dasharray="2 3" opacity=".55"/>' +
      '<text x="' + px(ptsC[hl][0]) + '" y="' + (py(ptsC[hl][1]) - 9) + '" text-anchor="middle" font-size="8.5" font-weight="700" fill="#1F5FE0">本小区</text>' : '';
    return '<div class="fs-radar-wrap"><svg class="eq-lz" viewBox="0 0 ' + W + ' ' + H + '">' +
      '<path d="' + path(ptsC) + ' L ' + px(100) + ' ' + py(100) + ' Z" fill="rgba(31,95,224,.10)" stroke="none"/>' +
      grid +
      '<line x1="' + px(0) + '" y1="' + py(0) + '" x2="' + px(100) + '" y2="' + py(100) + '" stroke="#C6D6EA" stroke-width="1" stroke-dasharray="3 3"/>' +
      '<path d="' + path(ptsO) + '" fill="none" stroke="#B9C7D8" stroke-width="1.6" stroke-dasharray="4 3"/>' +
      '<path d="' + path(ptsC) + '" fill="none" stroke="#1F5FE0" stroke-width="2" stroke-linejoin="round"/>' +
      dots + hlMark +
      '<text x="' + (L + pw / 2) + '" y="' + (H - 2) + '" text-anchor="middle" font-size="9" fill="#8595A8">累计小区占比（按可达设施量升序）</text>' +
      '<text x="' + (L - 5) + '" y="' + (T - 1) + '" text-anchor="start" font-size="9" fill="#8595A8" transform="rotate(0)">累计设施占比</text>' +
      ticks + '</svg>' +
      '<div class="fs-radar-lg"><span><i class="i-cur"></i>' + (isElder ? '老年口径' : '青年口径') + '（G ' + eqGiniOf(tabCur, 'total').toFixed(3) + '）</span>' +
      '<span><i class="i-avg"></i>' + (isElder ? '青年口径' : '老年口径') + '（G ' + eqGiniOf(tabOther, 'total').toFixed(3) + '）</span>' +
      '<span><i class="i-eq"></i>绝对均等线</span></div></div>';
  }

  /* 洛伦兹顶点悬浮提示 */
  function eqBindTip(box) {
    var svg = box.querySelector('.eq-lz');
    if (!svg) return;
    var pts = eqLorenz(fsTab(), 'total');
    var tip = document.createElement('div');
    tip.className = 'fs-tip';
    tip.style.display = 'none';
    box.appendChild(tip);
    svg.addEventListener('mousemove', function (e) {
      var t = e.target;
      if (!t.classList || !t.classList.contains('eq-ldot')) { tip.style.display = 'none'; return; }
      var p = pts[+t.getAttribute('data-i')];
      tip.innerHTML = '<b>第 ' + t.getAttribute('data-i') + ' 个小区（升序）</b>' +
        '<span>累计小区 <em>' + p[0].toFixed(0) + '%</em> · 累计设施 <em>' + p[1].toFixed(0) + '%</em></span>' +
        '<span>' + (p[0] > 0 ? (p[1] / p[0] * 100).toFixed(0) + '% 的服务水平（越低越不均）' : '') + '</span>';
      var br = box.getBoundingClientRect(), rr = t.getBoundingClientRect();
      tip.style.display = 'block';
      tip.style.left = (rr.left - br.left + rr.width / 2) + 'px';
      tip.style.top = (rr.top - br.top - 6) + 'px';
    });
    svg.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
  }

  /* =======================================================
     步行可达（walk tab）—— 网络体检 / 阻抗曲线 / 障碍清单
     数据：APP_DATA.walk（_build/walk_analysis.py）
       · 绕行系数 = 起点到周边 150–900 m 最近 12 处设施的
         路网最短路 ÷ 直线距离（取中位数），排除快速路与内部私有路的极端样本
       · 阻抗曲线 = 5/10/15 min 等时圈等效半径 √(A/π) vs 理想直线半径 v·t
       · 障碍点 = Obstacle_Points.shp（断头路 / 阻隔 / 铁路穿越 / 待修复缺口）
     ======================================================= */
  var WK = window.APP_DATA.walk || null;
  var WK_LEV = [5, 10, 15];

  function wkRow(fid) { return WK.walk[state.mode === 'elder' ? 'elder' : 'std'][String(fid)]; }
  function wkObs(fid) { return WK.obs[state.mode === 'elder' ? 'elder' : 'std'][String(fid)]; }

  function wkCard(name, val, unit, note, color) {
    return '<div class="wk-card"><div class="wk-card-t">' + name + '</div>' +
      '<div class="wk-card-v"' + (color ? ' style="color:' + color + '"' : '') + '>' + val +
      (unit ? '<small>' + unit + '</small>' : '') + '</div>' +
      '<div class="wk-card-n">' + note + '</div></div>';
  }

  var WK_HW = {
    motorway: '快速路', trunk: '快速路', motorway_link: '快速路匝道', trunk_link: '快速路匝道',
    primary: '主干道', primary_link: '主干道匝道', secondary: '次干道', secondary_link: '次干道匝道',
    tertiary: '支路', tertiary_link: '支路', residential: '住宅区道路', unclassified: '未分级道路',
    living_street: '生活性道路', service: '内部服务道路', track: '小径', busway: '公交专用道',
    cycleway: '自行车道', footway: '步行道', path: '小径', pedestrian: '步行街', steps: '台阶',
    construction: '在建道路'
  };
  function wkHw(h) { return WK_HW[h] || h || ''; }

  function wkDetourColor(v) {
    return v < 1.6 ? '#0B7A57' : v < 2.4 ? '#1F5FE0' : v < 3.5 ? '#9A6A00' : '#B4232A';
  }

  /* ===== 分级可达（5 / 10 / 15 分钟）=====
     数据 data/tier.json 由 _build/tier_access.py 生成：
       gdb 的 iso_*3 是环带（0-5 / 5-10 / 10-15），按「最近层级归属」后向上累加，
       故 cum5 ⊂ cum10 ⊂ cum15，且 cum15 与 fac_structure.json 逐类完全相等（已校验）。
     就位率 = 该层累计处数 ÷ 该类 15 分钟基准（六类中位数向上取整）。
       它回答的是"这一类该有的量里，有多少真的走到了这一层"，
       是比例而非二值达标——5 分钟级本来就不该要求与 15 分钟同量，
       所以这里不新造阈值、不判"达标/不达标"。 */
  var TIER = window.APP_DATA.tier || null;
  var TIER_LV = ['5', '10', '15'];
  var TIER_HD = {
    '5': { n: '5', lab: '家门口', sub: '便民', c: '#11B981' },
    '10': { n: '10', lab: '社区级', sub: '照护', c: '#1F5FE0' },
    '15': { n: '15', lab: '街道级', sub: '提升', c: '#7C5CFA' }
  };

  function tierOf(mode) {
    return TIER ? (TIER[mode === 'elder' ? 'elder' : 'std'] || null) : null;
  }
  /* 基准固定取「标准口径」的 15 分钟中位数：它是"该类应有多少"的锚，
     不随视角切换而变——否则适老口径连分子分母一起缩，占比反而会上升，
     两条阶梯就没法比高低。固定基准后，适老曲线必然整体落在标准曲线下方。 */
  function tierBase(c) {
    var mm = TIER.meta.median.std || {};
    return (mm['15'] && mm['15'][c]) || 0;
  }
  function tierMed(c, lvl, mode) {
    var mm = TIER.meta.median[mode === 'elder' ? 'elder' : 'std'] || {};
    return (mm[lvl] && mm[lvl][c]) || 0;
  }
  /* 某一层级整体水平：该层负责的 2 类各自"累计 ÷ 标准基准"后取平均，封顶 100% */
  function tierMean(tab, fid, lvl, mode) {
    if (!tab || !tab[String(fid)]) return 0;
    var d = tab[String(fid)], s = 0, n = 0;
    (TIER.meta.tierOf[lvl] || []).forEach(function (c) {
      var b = tierBase(c);
      if (!b) return;
      s += Math.min(1, (d[lvl][c] || 0) / b); n++;
    });
    return n ? s / n * 100 : 0;
  }
  /* 占标准基准的比例：≥100% 视为该类在"标准口径下的应有量"已配齐 */
  function trColor(r) { return r >= 100 ? '#11B981' : r >= 60 ? '#F59E0B' : '#E5484D'; }

  function tierBlock(o) {
    if (!TIER) return '';
    var mode = state.mode, tab = tierOf(mode);
    var d = tab && tab[String(o.fid)];
    if (!d) return '';

    /* 三个层级的整体水平：标准 / 适老各算一条，分母同为标准基准，可直接比高低 */
    var lad = TIER_LV.map(function (l) { return tierMean(tab, o.fid, l, mode); });
    var ladS = TIER_LV.map(function (l) { return tierMean(tierOf('std'), o.fid, l, 'std'); });
    var ladE = TIER_LV.map(function (l) { return tierMean(tierOf('elder'), o.fid, l, 'elder'); });
    /* 适老损失最大的那一级：标准−适老 差值取最大，用于一句话结论 */
    var gapLv = 0, gapV = -1;
    TIER_LV.forEach(function (l, i) {
      var g = ladS[i] - ladE[i];
      if (g > gapV) { gapV = g; gapLv = i; }
    });

    /* 六小类在三级圈内的累计总量（与下方"各级主责两类"是两个切面，不可相加） */
    var c5 = 0, c10 = 0, c15 = 0;
    FS6.forEach(function (c) { c5 += d['5'][c] || 0; c10 += d['10'][c] || 0; c15 += d['15'][c] || 0; });
    var share5 = c15 ? c5 / c15 * 100 : 0;

    /* 逐层展开：每层两行（该层负责的类别） */
    var blocks = TIER_LV.map(function (l, i) {
      var h = TIER_HD[l], mean = lad[i];
      var rows = (TIER.meta.tierOf[l] || []).map(function (c) {
        var n = d[l][c] || 0, b = tierBase(c), med = tierMed(c, l, mode);
        var raw = b ? n / b * 100 : 0, r = Math.min(100, raw), col = trColor(r);
        var over = raw > 100.5;
        var tickPos = b ? Math.min(100, med / b * 100) : 0;
        /* 15 分钟级的"全区中位"按定义就等于基准，竖线会贴在轴最右端，无信息量，省略 */
        var tick = tickPos > 0 && tickPos < 98
          ? '<u style="left:' + tickPos.toFixed(1) + '%" title="全区中位 ' + med + ' 处"></u>' : '';
        var hint = '本小区 ' + n + ' 处 · 标准基准 ' + b + ' 处 · 占基准 ' + Math.round(raw) + '%' +
          '（全区中位 ' + med + ' 处）';
        return '<div class="tr-row" title="' + hint + '">' +
          '<div class="tr-c"><i style="background:' + CLS_MAP[c].c + '"></i>' +
          '<b>' + FS6_SHORT[c] + '</b><small>基准 ' + b + '</small></div>' +
          '<div class="tr-n"><b>' + n + '</b><span>处</span></div>' +
          '<div class="tr-b"><i style="width:' + r.toFixed(1) + '%;background:' + col + '"></i>' +
          tick + '</div>' +
          '<div class="tr-p" style="color:' + col + '"' + (over ? ' title="已达基准' : '') + '">' +
          Math.round(r) + '%' + (over ? '<sup>+</sup>' : '') + '</div>' +
          '</div>';
      }).join('');
      return '<div class="tr-blk">' +
        '<div class="tr-hd"><i class="tr-hd-c" style="background:' + h.c + '"></i>' +
        '<span class="tr-hd-t"><b>' + h.n + '</b> 分钟<em>' + h.lab + ' · ' + h.sub + '</em></span>' +
        '<b class="tr-hd-v" style="color:' + trColor(mean) + '">' + Math.round(mean) + '%</b>' +
        '<i class="tr-hd-bar" style="width:' + mean.toFixed(1) + '%;background:' + h.c + '"></i></div>' +
        rows + '</div>';
    }).join('');

    /* 本级最弱：先找"完全空白"（该级该类 0 处），再按占基准比例最低取 */
    var worst = null;
    TIER_LV.forEach(function (l) {
      (TIER.meta.tierOf[l] || []).forEach(function (c) {
        var b = tierBase(c); if (!b) return;
        var n = d[l][c] || 0, r = n / b * 100, zero = n === 0 ? 1 : 0;
        if (!worst || zero > worst.zero || (zero === worst.zero && r < worst.r)) {
          worst = { l: l, c: c, r: r, n: n, zero: zero };
        }
      });
    });
    var wN = worst.n, wAll = d['15'][worst.c] || 0, wRem = Math.max(0, wAll - wN);

    var agg = TIER.meta.aggregate || null;
    var aggTxt = '';
    if (agg) {
      var a5 = agg[mode === 'elder' ? 'elder' : 'std']['5'], a15 = agg[mode === 'elder' ? 'elder' : 'std']['15'];
      aggTxt = '全区 20 个小区：5 分钟圈内共命中 <b>' + a5 + '</b> 次，仅占 15 分钟口径 <b>' + a15 +
        '</b> 次的 <b>' + (a15 ? a5 / a15 * 100 : 0).toFixed(1) + '%</b>。';
    }

    return '<div class="fs-sect">分级可达体检<em>5 / 10 / 15 分钟 · 导则三级配置</em></div>' +
      '<div class="fs-pop">导则把生活圈拆成三级：<b>5 分钟家门口</b>管买菜日常、<b>10 分钟社区级</b>管看病照护、' +
      '<b>15 分钟街道级</b>管文体与生活服务。同一个 15 分钟圈里，设施落在哪一级，决定它是不是"天天用得上"——' +
      '对 60 m/min 的老人，只在 10–15 分钟环里的设施，约等于看得见、走不到。<br>' +
      '本小区六小类在 <b>5 / 10 / 15</b> 分钟圈内的累计分别为 <b>' + c5 + ' / ' + c10 + ' / ' + c15 +
      '</b> 处，能在家门口走到的只占 <b>' + share5.toFixed(0) + '%</b>。下面按导则的分工，逐级检查<b>各级主责两类</b>的配齐度' +
      '（每类只在它该在的那一级出现，因此六行之和不等于上面的累计数）。' +
      '百分比 = 该级累计处数 ÷ 该类<b>标准基准</b>（20 小区 15 分钟圈计数中位），即"这类该有的量里，这一层走到了多少"。</div>' +
      blocks +
      /* 标准 / 适老 三级对照：同一把尺（标准基准），只换步速 */
      '<div class="tr-cmp">' +
      '<div class="tr-cmp-h"><span>三级配齐度对照</span>' +
      TIER_LV.map(function (l) { return '<b>' + TIER_HD[l].n + ' 分钟</b>'; }).join('') + '</div>' +
      '<div class="tr-cmp-r"><span><b>标准</b><em>80 m/min</em></span>' +
      ladS.map(function (v) { return '<i style="color:' + trColor(v) + '">' + Math.round(v) + '%</i>'; }).join('') + '</div>' +
      '<div class="tr-cmp-r"><span><b>适老</b><em>60 m/min</em></span>' +
      ladE.map(function (v) { return '<i style="color:' + trColor(v) + '">' + Math.round(v) + '%</i>'; }).join('') + '</div>' +
      '</div>' +
      '<div class="tr-gap">换成 60 m/min 的适老步速，<b>' + TIER_HD[TIER_LV[gapLv]].n + ' 分钟级</b>' +
      (gapV >= 3 ? '掉得最多：' + Math.round(ladS[gapLv]) + '% → <b>' + Math.round(ladE[gapLv]) + '%</b>（−' +
        Math.round(gapV) + ' pt），这一级就是适老改造该先下手的地方。'
        : '只差 ' + Math.round(gapV) + ' pt（' + Math.round(ladS[gapLv]) + '% → ' + Math.round(ladE[gapLv]) + '%），' +
        (ladS[gapLv] < 40 ? '三级本来就都很空，先补总量比挑级次更要紧。' : '说明这一级对步速不敏感，短板不在走路快慢。')) + '</div>' +
      '<div class="eq-lz-cap">' +
      '本级最弱：<b>' + FS6_SHORT[worst.c] + '</b> 在 ' + TIER_HD[worst.l].n + ' 分钟级' +
      (worst.n === 0 ? '<b>一处都没有</b>' : '只有 <b>' + worst.n + ' 处</b>') +
      '，仅及该类标准基准（' + tierBase(worst.c) + ' 处，20 小区中位）的 <b>' + Math.round(worst.r) + '%</b>' +
      (wRem > 0 ? '；该类 15 分钟内共 ' + wAll + ' 处，其余 <b>' + wRem + '</b> 处要走进 ' + TIER_HD[worst.l].n + ' 分钟以上' : '') + '。' +
      '百分比 = 该级累计 ÷ 该类标准基准，封顶 100%；带 <sup>+</sup> 表示已超过基准，实际处数见左侧。' + aggTxt + '</div>' +
      '<details class="fs-note"><summary>三级累计与"占基准"怎么算的？</summary>' +
      '<p><b>① 环带累加</b>　gdb 导出的三级等时圈是<b>环带</b>（0–5 / 5–10 / 10–15），不是实心盘，' +
      '所以"10 分钟内可达"= 0–5 带 + 5–10 带。为避免环带共边重复计数，一个设施点只归属它所在的最近层级，再向上累加，' +
      '因此 cum5 ⊂ cum10 ⊂ cum15，且 cum15 与「设施结构」页签的 15 分钟分类计数<b>逐类完全相等</b>，可交叉复核。</p>' +
      '<p><b>② 占基准</b>　分母固定用该类<b>标准口径的 15 分钟基准</b>（20 个起点该类 15 分钟圈内计数的中位数，向上取整），' +
      '不按层级另设阈值、也不随视角改分母。这样标准/适老两条阶梯共用同一把尺，可以直接比高低；' +
      '若分母跟着视角一起缩，老人走得近、圈也小，占比反而会虚高。' +
      '每层标题右侧的百分比 = 该层两类各自"累计 ÷ 基准"后取平均（封顶 100%），是这一级的整体配齐程度。</p>' +
      '<p><b>③ 层级分工</b>　5 分钟级对应菜市场与生鲜、购物与便利；10 分钟级对应医疗健康、养老托幼；' +
      '15 分钟级对应文体休闲、生活服务。每一层只对它负责的两类做判断，不跨层比较。</p>' +
      '<p><b>④ 口径限制</b>　等时圈为 ArcGIS 服务区分析成果（真实路网、80 / 60 m/min），' +
      '与「方案沙盘」的实时 Dijkstra 重算属两套实现，沙盘改动不会回写到本表；' +
      '设施营业时间、开放时段未纳入，因此"可达"指物理可达，不含"开着门"。</p>' +
      '</details>';
  }

  function renderWalk(o) {
    if (!WK) return renderPlaceholder('walk', o);
    var m = WK.meta, box = document.getElementById('panelBody');
    var isElder = state.mode === 'elder';
    var wkr = wkRow(o.fid), ob = wkObs(o.fid);
    var r15 = wkr.rEff['15'], idl15 = wkr.ideal['15'];
    var eff15 = wkr.eff['15'];
    var modeTxt = isElder ? '适老步速 60 m/min' : '标准步速 80 m/min';

    /* —— 模块一：步行网络体检 —— */
    var html =
      '<div class="fs-head"><b>步行可达体检</b><span>' + o.name + ' · ' + modeTxt + '</span></div>' +
      '<div class="fs-pop">服务人口 <b>' + popD(o.fid).pop + '</b> 人 · 所在组团人均六小类 <b>' +
      groupPerK(o.fid, state.mode).toFixed(1) + '</b> 处/千人——同样的路网效率与绕行系数，<b>人口越多，人均可摊到的设施越少</b>，因此步行效率需结合人口规模解读，而非只看等效半径。</div>' +

      '<div class="fs-sect">步行网络体检<em>绕行 · 密度 · 空间效率 · 障碍</em></div>' +
      '<div class="wk-cards">' +
      wkCard('路网绕行系数', wkr.detour, '', '全区均值 ' + m.detourAvg + '（' + m.detourMin + '–' + m.detourMax + '）· 越接近 1.0 越顺直', wkDetourColor(wkr.detour)) +
      wkCard('路网密度', m.roadDensity, 'km/km²', '研究区内 ' + m.roadKm + ' km ÷ ' + m.km2 + ' km²') +
      wkCard('15 分钟等效半径', r15, 'm', '理想 ' + idl15 + ' m · 空间效率 ' + Math.round(eff15 * 100) + '%') +
      wkCard('圈内障碍点', ob.total, '处', '全区 ' + m.obsTotal + ' 处 · 其中高优先级 ' + (ob['高'] || 0) + ' 处') +
      '</div>' +
      '<div class="wk-comp">' + m.byClass.map(function (c) {
        return '<div class="wk-comp-row"><span>' + c.k + '</span>' +
          '<div class="wk-comp-bar"><i style="width:' + c.pct + '%;background:' +
          (c.k === '快速路与高速' ? '#94A3B8' : c.k === '主干道' ? '#1F5FE0' : c.k === '次干道与支路' ? '#4C8DF7' :
            c.k === '内部/服务道路' ? '#F59E0B' : '#11B981') + '"></i></div>' +
          '<b>' + c.km + ' km</b><small>' + c.pct + '%</small></div>';
      }).join('') + '</div>' +

      /* —— 模块二：分级可达（5/10/15 分钟） —— */
      tierBlock(o) +

      /* —— 模块三：步行阻抗曲线 —— */
      '<div class="fs-sect">步行阻抗曲线<em>等效半径 vs 理想直线半径</em></div>' +
      wkCurveSVG(o) +
      '<div class="eq-lz-cap">等效半径 = √(等时圈面积 ÷ π)，即把不规则可达范围折算成等面积圆；虚线为“无阻碍、无绕行”的理想直线半径 v·t。两条线的<b>落差</b>就是路网绕行、断头路与阻隔造成的<b>空间衰减</b>。</div>' +

      /* —— 模块三：障碍清单 —— */
      '<div class="fs-sect">障碍点清单<em>距本小区最近 ' + Math.min(6, ob.near.length) + ' 处 / 全区 ' + m.obsTotal + ' 处</em></div>' +
      '<div class="wk-obs">' + ob.near.slice(0, 6).map(function (x) {
        var sc = x.sev === '高' ? '#B4232A' : x.sev === '中' ? '#9A6A00' : '#5B8DEF';
        var sb = x.sev === '高' ? 'var(--red-soft)' : x.sev === '中' ? 'var(--amber-soft)' : 'var(--blue-soft)';
        return '<div class="wk-obs-row">' +
          '<span class="wk-badge" style="color:' + sc + ';background:' + sb + '">' + x.sev + '</span>' +
          '<div class="wk-obs-m"><b>' + x.type + ' · ' + x.sub + '</b>' +
          '<small>' + (x.road ? x.road + ' · ' : (x.hw ? wkHw(x.hw) + ' · ' : '')) + '距起点 ' + x.d + ' m</small></div>' +
          '</div>';
      }).join('') + '</div>' +
      '<div class="wk-comp" style="margin-top:9px">' + m.obsBySub.slice(0, 6).map(function (x) {
        var pct = Math.round(x.n / m.obsTotal * 1000) / 10;
        return '<div class="wk-comp-row"><span>' + x.sub + '</span>' +
          '<div class="wk-comp-bar"><i style="width:' + (x.n / m.obsBySub[0].n * 100).toFixed(1) + '%;background:' +
          (x.type === '断头路' ? '#F59E0B' : x.type === '阻隔障碍' ? '#E5484D' : x.type === '铁路穿越点' ? '#94A3B8' : '#5B8DEF') +
          '"></i></div><b>' + x.n + '</b><small>' + pct + '%</small></div>';
      }).join('') + '</div>' +

      /* —— 模块四：口径说明 —— */
      '<details class="fs-note" open><summary>这些数字是怎么算出来的？</summary>' +
      '<p><b>① 绕行系数</b>　以起点为源点，在图论化的步行路网上跑 Dijkstra 最短路，取周边 <b>150–900 m</b> 内最近 <b>12 处设施</b>，计算<b>路网最短路 ÷ 直线距离</b>并取<b>中位数</b>（排除贴脸跨围墙样本与快速路/匝道）。1.0 表示路网完全顺直，越大说明绕行越严重。</p>' +
      '<p><b>② 阻抗曲线</b>　把 5/10/15 min 三级等时圈面积折算为<b>等效半径 √(A/π)</b>，与理想直线半径 v·t（青年 80 m/min、老年 60 m/min）对照；比值即<b>空间效率</b>，落差即绕行与阻隔造成的衰减。</p>' +
      '<p><b>③ 障碍点判定</b>　以 0.5 m 容差聚合全部 10481 条路段端点，节点度为 1 者为悬空端点：距最近路线 <b>≥5 m</b> 判为<b>真实断头路（987 处）</b>，&lt;5 m 判为<b>待修复缺口（66 处）</b>；内部路网与公共路网的重合节点即<b>园区/单位出入口（124 处）</b>；铁路与步行路交点 <b>191 处经核验全部为立体交叉（桥/隧），不构成障碍</b>。</p>' +
      '<p><b>④ 主要病症</b>　不合理路径的根源不是几何穿越，而是 <b>898 段（76.1 km）access=private 的内部道路被标为可步行</b>，导致路径穿越封闭园区；这也是绕行系数偏高的主因。建议按 PathFix 清单改为不可步行后重算。</p>' +
      '<p><b>⑤ 已知局限</b>　路网为 OSM 派生数据，园区内部支路未完全测绘；断头路的物理成因（围墙 / 门禁 / 施工围挡）无法由数据区分，已按道路等级与权限近似分类；铁路线位与实测存在米级偏差，但结论不受影响。</p>' +
      '</details>' +

      /* —— 解读 —— */
      '<div class="readout"><div class="readout-h"><span>步行可达解读</span><em>绕行 · 衰减 · 分级 · 障碍</em></div>' +
      row('a', '本小区绕行系数 ' + wkr.detour + '，' + (wkr.detour > m.detourAvg ? '高于' : '低于') + '全区均值 ' + m.detourAvg + '：' + (wkr.detour > 3 ? '属严重绕行，步行需绕行围墙或主路缺口' : wkr.detour > 2 ? '存在明显绕行，支路连通性不足' : '路网相对顺直，街区可达性较好')) +
      row('b', '15 分钟等效半径 ' + r15 + ' m，仅为理想值 ' + idl15 + ' m 的 ' + Math.round(eff15 * 100) + '%：路网绕行与阻隔让“直线 15 分钟”实际只剩 ' + r15 + ' m 的有效覆盖') +
      row('c', '圈内障碍点 ' + ob.total + ' 处（高优先级 ' + (ob['高'] || 0) + ' 处），最近一处距起点 ' + (ob.near[0] ? ob.near[0].d : '-') + ' m；断头路集中在封闭园区边界，是步行网络的主要断点') +
      row('d', '适老视角下步行距离进一步压缩：老年等效半径 ' + WK.walk.elder[String(o.fid)].rEff['15'] + ' m，比青年少 ' + (r15 - WK.walk.elder[String(o.fid)].rEff['15']) + ' m，叠加绕行后老年人实际出行成本更高') +
      (function () {
        if (!TIER || !tierOf(state.mode) || !tierOf(state.mode)[String(o.fid)]) return '';
        var tab = tierOf(state.mode), oth = tierOf(state.mode === 'elder' ? 'std' : 'elder');
        var lv = ['5', '10', '15'];
        var cur = lv.map(function (l) { return tierMean(tab, o.fid, l, state.mode); });
        var othV = oth ? lv.map(function (l) { return tierMean(oth, o.fid, l, state.mode === 'elder' ? 'std' : 'elder'); }) : null;
        /* 最弱的一级：不是恒为 5 分钟，按实际最低取 */
        var wi = 0;
        cur.forEach(function (v, i) { if (v < cur[wi]) wi = i; });
        /* 适老损失最大的那一级（按四舍五入后的差值判定，避免出现"差 0 pt"却没结论） */
        var gi = 0, gv = -1;
        if (othV) othV.forEach(function (v, i) {
          var g = Math.abs(Math.round(v) - Math.round(cur[i]));
          if (g > gv) { gv = g; gi = i; }
        });
        var trend = cur[2] < 30
          ? '——三级全面偏低，连 15 分钟级也只有 ' + Math.round(cur[2]) + '%，属<b>供给总量不足</b>，先把量补上再谈就近'
          : '——三级里最弱的是 <b>' + lv[wi] + ' 分钟级</b>，这一级就是分级配置的短板';
        return row('e', '分级配齐度（' + (state.mode === 'elder' ? '60' : '80') + ' m/min）：5 分钟级 ' +
          Math.round(cur[0]) + '%，10 分钟级 ' + Math.round(cur[1]) + '%，15 分钟级 ' + Math.round(cur[2]) +
          '%（分母统一为标准口径该类 15 分钟基准）' + trend +
          (othV ? (gv < 3 ? '；换' + (state.mode === 'elder' ? '标准' : '适老') + '步速，三级最大只差 ' + gv +
              ' pt，瓶颈在路网而非步速'
            : '；换' + (state.mode === 'elder' ? '标准' : '适老') + '步速，' + lv[gi] + ' 分钟级差得最多（' +
              Math.round(cur[gi]) + '% vs ' + Math.round(othV[gi]) + '%，' + gv + ' pt）') : ''));
      })() +
      '</div>';

    box.innerHTML = html;
    wkBindTip(box, o.fid);
  }

  /* 步行阻抗曲线：理想直线半径（虚线）+ 青年/老年实测等效半径 */
  function wkCurveSVG(o) {
    var m = WK.meta, W = 300, H = 190, L = 36, T = 12, R = 12, B = 28;
    var pw = W - L - R, ph = H - T - B;
    var ymax = 1300;
    function px(t) { return (L + pw * t / 15).toFixed(1); }
    function py(r) { return (T + ph * (1 - r / ymax)).toFixed(1); }
    var grid = [325, 650, 975, 1300].map(function (r) {
      return '<line x1="' + L + '" y1="' + py(r) + '" x2="' + (L + pw) + '" y2="' + py(r) + '" stroke="#F1F6FB"/>' +
        '<text x="' + (L - 5) + '" y="' + py(r) + '" text-anchor="end" dominant-baseline="middle" font-size="8.5" fill="#A9B7C7">' + r + '</text>';
    }).join('');
    var xt = [0, 5, 10, 15].map(function (t) {
      return '<text x="' + px(t) + '" y="' + (T + ph + 12) + '" text-anchor="middle" font-size="8.5" fill="#A9B7C7">' + t + '</text>';
    }).join('');
    function series(rEff, color, dash, dots) {
      var pts = [[0, 0]].concat(WK_LEV.map(function (lv) { return [lv, rEff[lv]]; }));
      var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + px(p[0]) + ' ' + py(p[1]); }).join(' ');
      var dt = dots ? pts.slice(1).map(function (p, i) {
        return '<circle class="wk-dot" data-i="' + i + '" cx="' + px(p[0]) + '" cy="' + py(p[1]) +
          '" r="3.2" fill="#fff" stroke="' + color + '" stroke-width="1.8"/>';
      }).join('') : '';
      return '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="' + (dots ? 2 : 1.5) + '"' +
        (dash ? ' stroke-dasharray="4 3"' : '') + ' stroke-linejoin="round"/>' + dt;
    }
    var stdR = WK.walk.std[String(o.fid)].rEff;
    var eldR = WK.walk.elder[String(o.fid)].rEff;
    var isElder = state.mode === 'elder';
    return '<div class="fs-radar-wrap"><svg class="wk-lz" viewBox="0 0 ' + W + ' ' + H + '">' +
      grid + xt +
      series({ 5: 80 * 5, 10: 80 * 10, 15: 80 * 15 }, '#C6D6EA', true, false) +
      series(eldR, '#7C5CFA', !isElder, !isElder) +
      series(stdR, '#1F5FE0', isElder, isElder) +
      '<text x="' + (L - 5) + '" y="' + (T - 2) + '" text-anchor="start" font-size="9" fill="#8595A8">等效半径 (m)</text>' +
      '<text x="' + (L + pw / 2) + '" y="' + (H - 2) + '" text-anchor="middle" font-size="9" fill="#8595A8">步行时间 (min)</text>' +
      '</svg><div class="fs-radar-lg">' +
      '<span><i class="i-cur"></i>青年 80 m/min</span><span><i class="i-old"></i>老年 60 m/min</span>' +
      '<span><i class="i-eq"></i>理想直线</span></div></div>';
  }

  function wkBindTip(box, fid) {
    var svg = box.querySelector('.wk-lz');
    if (!svg) return;
    var row = wkRow(fid), ideal = row.ideal, eff = row.eff;
    var tip = document.createElement('div');
    tip.className = 'fs-tip';
    tip.style.display = 'none';
    box.appendChild(tip);
    svg.addEventListener('mousemove', function (e) {
      var t = e.target;
      if (!t.classList || !t.classList.contains('wk-dot')) { tip.style.display = 'none'; return; }
      var lv = WK_LEV[+t.getAttribute('data-i')];
      tip.innerHTML = '<b>' + lv + ' 分钟</b>' +
        '<span>等效半径 <em>' + row.rEff[lv] + '</em> m · 理想 ' + ideal[lv] + ' m</span>' +
        '<span>空间效率 ' + Math.round(eff[lv] * 100) + '% · 绕行 ' + row.detour + '</span>';
      var br = box.getBoundingClientRect(), rr = t.getBoundingClientRect();
      tip.style.display = 'block';
      tip.style.left = (rr.left - br.left + rr.width / 2) + 'px';
      tip.style.top = (rr.top - br.top - 6) + 'px';
    });
    svg.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
  }

  /* =======================================================
     短板与规划：效应分解 + 三类规划建议
     ======================================================= */
  function renderPlan(o) {
    if (!FS || !WK) return renderPlaceholder('plan', o);
    var box = document.getElementById('panelBody');
    var modeTxt = state.mode === 'elder' ? '适老步速 60 m/min' : '标准步速 80 m/min';
    var tab = fsTab(), m = WK.meta, K = S.kpi;
    var wkr = wkRow(o.fid), ob = wkObs(o.fid);
    var eff15 = wkr.eff['15'];

    /* —— 效应分解（与总览口径一致）—— */
    var structPP = o.struct * 100;      // 结构效应（分）：同圈层换老年权重
    var shrinkPct = o.shrink * 100;     // 范围效应（%）：适老圈设施退出
    var structW = Math.min(100, Math.abs(structPP) / Math.abs(K.structMin) * 100);
    var shrinkW = Math.min(100, Math.abs(shrinkPct) / Math.abs(K.shrinkAvg) * 60);
    var fmp = facMetrics(o.fid, state.mode);
    var score = fmp ? fmp.total : o.rateOld * 100;
    var scoreRankTxt = fmp ? fmp.rank : o.rank;

    /* —— 六类短板识别 —— */
    var gaps = [];   // 补设施
    var weak = [];   // 偏弱
    FS6.forEach(function (c) {
      var n = tab[o.fid][c] || 0, base = fsBase(tab, c), rate = base ? Math.min(1, n / base) : 0;
      if (rate < 0.6) gaps.push({ c: c, n: n, base: base, rate: rate, short: Math.max(1, Math.ceil(base * 0.9) - n) });
      else if (rate < 1) weak.push({ c: c, n: n, base: base, rate: rate });
    });

    /* —— 低分组团识别（重点攻坚对象）——
       判据：五维综合得分排名末 4 位，且组团服务人口 ≥ 3000 人。
       惠景园组团、中交·锦澜府组团属于此类，规划建议需给到组团级统筹口径，
       而非只算单个小区的圈内补点。 */
    var grpAgg = {};
    S.origins.forEach(function (x) {
      var g = x.group || '未分组';
      if (!grpAgg[g]) grpAgg[g] = { name: g, community: x.community, n: 0, pop: 0, fids: [], scores: [] };
      var pd = (POP && POP.origins[String(x.fid)]) || { pop: 0 };
      grpAgg[g].n++; grpAgg[g].pop += pd.pop; grpAgg[g].fids.push(x.fid);
      var sc2 = scOf(x.fid, state.mode);
      if (sc2) grpAgg[g].scores.push(sc2.total);
    });
    Object.keys(grpAgg).forEach(function (g) {
      var a = grpAgg[g];
      a.avgScore = a.scores.length ? a.scores.reduce(function (s, v) { return s + v; }, 0) / a.scores.length : 0;
      a.worstRank = 99;
      a.fids.forEach(function (fid) { var s = scOf(fid, state.mode); if (s && s.rank < a.worstRank) a.worstRank = s.rank; });
      a.perK = a.pop ? groupPerK(a.fids[0], state.mode) : 0;
      a.key = a.worstRank >= 17 && a.pop >= 3000;      /* 重点攻坚 */
    });
    var myGroup = grpAgg[o.group || ''] || null;
    var keyGroups = Object.keys(grpAgg).map(function (g) { return grpAgg[g]; })
      .filter(function (a) { return a.key; }).sort(function (a, b) { return a.avgScore - b.avgScore; });
    var allPerK = [];
    Object.keys(grpAgg).forEach(function (g) { if (grpAgg[g].perK > 0) allPerK.push(grpAgg[g].perK); });
    allPerK.sort(function (a, b) { return a - b; });
    var perKMedian = allPerK.length ? allPerK[Math.floor(allPerK.length / 2)] : 0;

    /* —— 补通道依据 —— */
    var detourBad = wkr.detour > m.detourAvg;
    var obsHigh = ob['高'] || 0;
    var chanBad = detourBad || obsHigh > 0 || eff15 < 0.55;

    /* —— 补服务依据 —— */
    var serve = [];
    FS6.forEach(function (c) {
      var n = tab[o.fid][c] || 0, base = fsBase(tab, c);
      if (base && n >= base * 0.9 && CLS_MAP[c].k === '文体休闲')
        serve.push('「' + FS6_SHORT[c] + '」数量达标，可向<b>适老时段运营</b>要效率：错峰开放、增设休憩节点与适老健身器材');
      if (base && n >= base * 0.9 && (c === '购物与便利'))
        serve.push('「' + FS6_SHORT[c] + '」密度充足，可补<b>服务半径内的上门/代购</b>，覆盖走不到的老年家庭');
    });
    if ((o.民生占比 || 0) < 0.8) serve.push('圈内民生型占比 ' + Math.round(o.民生占比 * 100) + '%，偏低：新增供给优先落民生类，控制纯消费型业态占比');
    if (o.struct < -0.02) serve.push('老年加权获得率比青年低 ' + Math.abs(structPP).toFixed(1) + ' 分：对医疗、养老托幼类推行<b>适老化改造与上门服务</b>，比新建更见效');

    /* —— 补设施：存量优先三级路径（服务叠加 → 改扩建 → 新建兜底）—— */
    var OVERLAY = {
      '购物与便利': '既有便利店/小超市叠加快递代收、维修、缝补、缴费等"一点多能"功能，延长营业时间',
      '医疗健康': '依托社区卫生服务站扩容：家庭医生签约、每周巡诊点、延时门诊',
      '养老托幼': '社区闲置用房改造为日间照料/托育点，与既有服务设施共址运营',
      '菜市场与生鲜': '先以"线上代购 + 移动售卖点"过渡，同步评估生鲜驿站依托沿街商业布点',
      '生活服务': '在既有商业点位叠加理发、洗衣、修鞋等微业态，划定便民服务摊位',
      '文体休闲': '既有场地错时开放，增设适老健身器材与休憩节点'
    };
    gaps.forEach(function (g) {
      g.blank = g.n === 0;
      g.renoN = g.blank ? Math.min(1, g.short) : Math.max(1, Math.ceil(g.short * 2 / 3));
      g.newN = Math.max(0, g.short - g.renoN);
    });
    /* 双视角增补口径：与「方案沙盘 · 推荐补点」共用 locate.js 里的同一份配置，
       保证短板与规划面板和地图清单里的设施类型名称完全一致。 */
    var AP = window.AUG_PROFILE ? window.AUG_PROFILE[state.mode === 'elder' ? 'elder' : 'std'] : null;
    var facLis = gaps.map(function (g) {
      var head = '<b>' + g.c + '</b>' +
        (AP ? '<em class="pl-apt">本视角拟补：' + AP.types[g.c] + '</em>' : '') +
        '：现有 ' + g.n + ' 处 / 基准 ' + g.base + ' 处（' + Math.round(g.rate * 100) + '%），第 ' + fsRank(tab, g.c, o.fid) + ' / 20 位';
      var lvs = '';
      if (!g.blank) lvs += '<span class="pl-lv"><i class="pl-tag t1">近期 · 服务叠加</i>' + OVERLAY[g.c] + '，预计可消化约 1/3 缺口</span>';
      lvs += '<span class="pl-lv"><i class="pl-tag t2">中期 · 改扩建</i>依托沿街商铺、社区闲置用房改造 ' + g.renoN + ' 处' +
        (g.blank ? '——圈内该类为<b>空白</b>，无法叠加，改造是第一优先级' : '，覆盖叠加后剩余缺口') + '</span>';
      if (g.newN > 0) lvs += '<span class="pl-lv"><i class="pl-tag t3">远期 · 新建兜底</i>新建 ' + g.newN + ' 处，需用地指标与专项资金，选址联动「方案沙盘」最优补点推荐</span>';
      return '<li>' + head + lvs + '</li>';
    }).join('');

    var html =
      '<div class="fs-head"><b>短板诊断与规划建议</b><span>' + o.name + ' · ' + modeTxt + '</span></div>' +
      '<div class="fs-pop">服务人口 <b>' + popD(o.fid).pop + '</b> 人 · 所在组团人均六小类 <b>' +
      groupPerK(o.fid, state.mode).toFixed(1) + '</b> 处/千人——规划建议按<b>人口规模</b>排序优先级：人口多、人均低的组团，同样的补点能惠及更多居民，应优先落地。</div>' +

      /* —— 模块一：效应分解 —— */
      '<div class="fs-sect">效应分解<em>"不对路" vs "走不远"</em></div>' +
      '<div class="pl-eff">' +
      '<div class="pl-eff-row"><span class="pl-eff-name"><i style="background:#7C5CFA"></i>设施不对路</span>' +
      '<div class="pl-eff-bar"><i style="width:' + structW.toFixed(0) + '%;background:#7C5CFA"></i></div>' +
      '<b class="' + (structPP < 0 ? 'neg' : 'pos') + '">' + (structPP > 0 ? '+' : '') + structPP.toFixed(1) + ' 分</b></div>' +
      '<small class="pl-eff-note">同圈层换老年权重后的得分变化：负值＝现有设施结构对老年人不利</small>' +
      '<div class="pl-eff-row"><span class="pl-eff-name"><i style="background:#F59E0B"></i>走不远</span>' +
      '<div class="pl-eff-bar"><i style="width:' + shrinkW.toFixed(0) + '%;background:#F59E0B"></i></div>' +
      '<b class="neg">' + shrinkPct.toFixed(1) + '%</b></div>' +
      '<small class="pl-eff-note">步速降到 60 m/min 后，' + o.fac + ' 处计分设施只剩 ' + o.latency + ' 处（全区平均退出 ' + Math.abs(K.shrinkAvg * 100).toFixed(1) + '%）</small>' +
      '<div class="pl-eff-sum">两者叠加，合成口径差率 <b>' + (o.combined * 100).toFixed(1) + '%</b> · 综合得分 <b>' + score.toFixed(1) + '</b>（第 ' + scoreRankTxt + ' / 20 位）</div>' +
      '</div>' +

      /* —— 模块一之二：核心要求对标（评审五项要求逐条落地） —— */
      '<div class="fs-sect">核心要求对标<em>数据融合 · 智能分析 · 方案落地 · 价值赋能 · 技术融合</em></div>' +
      (function () {
        var perK = groupPerK(o.fid, state.mode);
        var rows = [
          { k: '数据融合', ic: '①', d: '多源时空民生数据（设施 POI / 路网 / 人口 / 建筑白模）与空间匹配', v: '已融合 ' + S.origins.length + ' 个小区、' + (LAYERS.facilities.features.length) + ' 处设施点、' + (POP ? Object.keys(POP.origins).length : 0) + ' 个小区人口底表', st: '已完成' },
          { k: '智能分析', ic: '②', d: '15 分钟生活圈可达性 + 覆盖率评估模型，精准定位短板区域', v: '综合得分 ' + score.toFixed(1) + '（第 ' + scoreRankTxt + '/20）；效应分解：不对路 ' + (structPP > 0 ? '+' : '') + structPP.toFixed(1) + ' 分 / 走不远 ' + shrinkPct.toFixed(1) + '%', st: gaps.length ? '定位到 ' + gaps.length + ' 类硬缺口' : '无硬缺口' },
          { k: '方案落地', ic: '③', d: '具象化、可实施的优化改造、设施布局、服务升级方案', v: '补设施 ' + gaps.length + ' 类 / 补通道 ' + (chanBad ? '需专项' : '无需') + ' / 补服务 ' + serve.length + ' 项；' + (gaps.length ? '需新增约 ' + gaps.reduce(function (s, g) { return s + g.short; }, 0) + ' 处点位' : '以存量运营为主'), st: gaps.length ? '含新建点位清单' : '存量路径即可' },
          { k: '价值赋能', ic: '④', d: '贴合居民日常民生需求，提升公共服务均等化、便民化水平', v: '服务人口 ' + popD(o.fid).pop.toLocaleString() + ' 人 · 组团人均六小类 ' + perK.toFixed(1) + ' 处/千人' + (perKMedian ? '（全区组团中位 ' + perKMedian.toFixed(1) + '）' : ''), st: (perKMedian && perK < perKMedian) ? '低于中位 · 需优先补齐' : '达到中位水平' },
          { k: '技术融合', ic: '⑤', d: '结合 GIS 空间分析、遥感研判、大数据统计等空天地信息技术', v: 'OSM 路网 Dijkstra 洪泛（' + (state.mode === 'elder' ? '60' : '80') + ' m/min）+ 15 分钟等时圈叠加 + 五维 min–max 标准化评分', st: '分析链路可复现' }
        ];
        return '<div class="pl-req">' + rows.map(function (r) {
          var good = r.k === '价值赋能' ? !(perKMedian && perK < perKMedian) : (r.k === '智能分析' ? !gaps.length : true);
          return '<div class="pl-req-row"><span class="pl-req-ic">' + r.ic + '</span>' +
            '<div class="pl-req-m"><b>' + r.k + '</b><small>' + r.d + '</small>' +
            '<em>' + r.v + '</em></div>' +
            '<span class="pl-req-st' + (good ? ' ok' : ' warn') + '">' + r.st + '</span></div>';
        }).join('') + '</div>';
      })() +

      /* —— 模块一之三：低分组团专项（惠景园 / 中交·锦澜府 等重点攻坚对象） —— */
      (myGroup && (myGroup.key || keyGroups.length)
        ? '<div class="fs-sect">组团统筹建议<em>低分组团专项攻坚</em></div>' +
          '<div class="pl-grp' + (myGroup.key ? ' key' : '') + '">' +
          '<div class="pl-grp-h"><b>' + (myGroup.name || '本组团') + '</b>' +
          '<span>' + (myGroup.community || '') + ' · ' + myGroup.n + ' 个小区 · ' + myGroup.pop.toLocaleString() + ' 人</span></div>' +
          '<div class="pl-grp-kpi">' +
          '<div><span>组团人均配置</span><b>' + myGroup.perK.toFixed(1) + '</b><small>处/千人' + (perKMedian ? '（中位 ' + perKMedian.toFixed(1) + '）' : '') + '</small></div>' +
          '<div><span>组团平均得分</span><b>' + myGroup.avgScore.toFixed(1) + '</b><small>最差排名 第 ' + myGroup.worstRank + '/20</small></div>' +
          '<div><span>硬缺口类别</span><b>' + gaps.length + '</b><small>类</small></div>' +
          '</div>' +
          (myGroup.key
            ? '<div class="pl-grp-note"><b>重点攻坚对象</b>：本组团综合排名末位且服务人口超 3000 人——'
              + '同样的补点投入惠及人数更多，但人均配置仅 ' + myGroup.perK.toFixed(1) + ' 处/千人，'
              + '短板属<b>供给总量不足</b>型，须以<b>组团级新增 + 存量叠加</b>双轨推进，单个小区的圈内优化不足以弥合差距。</div>'
            : '') +
          (keyGroups.length ? '<div class="pl-grp-all"><b>全区重点攻坚组团</b>' + keyGroups.map(function (g) {
            return '<span>' + g.name + '<em>' + g.pop.toLocaleString() + ' 人 · 人均 ' + g.perK.toFixed(1) + ' · 均分 ' + g.avgScore.toFixed(1) + '</em></span>';
          }).join('') + '</div>' : '') +
          (gaps.length ? '<ul class="pl-grp-ul">' + gaps.map(function (g) {
            return '<li><b>' + FS6_SHORT[g.c] + '</b>：组团口径现有 ' + g.n + ' 处 / 基准 ' + g.base + ' 处，'
              + '建议按<b>服务人口 ' + (myGroup.pop || popD(o.fid).pop).toLocaleString() + ' 人</b>折算一次性配齐约 '
              + g.short + ' 处（优先落位在本组团 15 分钟可达的存量商业与社区服务用房内）</li>';
          }).join('') + '</ul>' : '') +
          '<div class="pl-grp-tip">点击左侧「方案沙盘 → ◎ 推荐补点位置」即可获得按上述口径生成的具体点位：'
          + '候选位置已限定在本组团 15 分钟真实可达范围内，并按人均缺口×民生权重排序。</div>' +
          '</div>'
        : '') +

      /* —— 模块二：分类短板清单 —— */
      '<div class="fs-sect">分类短板清单<em>圈内数量 ÷ 研究区基准（中位数）</em></div>' +
      '<div class="fs-rows">' +
      FS6.map(function (c) { return fsRow(tab, o, c, CLS_MAP[c].c, FS6_SHORT[c]); }).join('') +
      '</div>' +
      (gaps.length
        ? '<div class="pl-gaps-cap"><b>' + gaps.map(function (g) { return FS6_SHORT[g.c]; }).join('、') + '</b> 构成硬缺口（达标率 &lt; 60%），是本小区第一优先级</div>'
        : '<div class="pl-gaps-cap" style="color:#0B7A57">六类均无硬缺口，短板集中在<b>通道与服务</b>层面</div>') +

      /* —— 模块三：规划建议（存量优先）—— */
      '<div class="fs-sect">规划建议<em>存量优先 · 改造其次 · 新建兜底</em></div>' +
      '<div class="pl-card" style="border-left-color:#E5484D">' +
      '<div class="pl-card-t">补设施' +
      (AP ? '<em class="pl-apv ' + AP.key + '">' + AP.label + '</em>' : '') +
      '<span style="color:#B4232A">' + (gaps.length ? gaps.length + ' 类硬缺口' : '暂无硬缺口') + '</span></div>' +
      (AP ? '<div class="pl-apnote ' + AP.key + '"><b>' + AP.label + '增补口径</b>：' +
        (AP.key === 'elder'
          ? '优先补医疗巡诊 / 日间照料助餐 / 社区生鲜驿站；点位须距受益小区步行 ≤ 450 m，六类每类至少 2 处。'
          : '按达标率增益排序，补生鲜菜场 / 社区卫生服务站 / 托育点 / 便利店等全龄通用配套，每类保底 1 处。') +
        '</div>' : '') +
      (gaps.length ? '<ul>' + facLis +
          '<li class="pl-soft">不一定要新建：可把邻近小区<b>富余的同类设施调整位置</b>，或给既有点位<b>叠加该类功能（一点多能）</b>——两者均可在「方案沙盘」中模拟公平性收益；若存量也紧张，可与相邻小区共建共享（两圈搭接区改造一处，双方同时达标）</li></ul>'
        : '<p class="pl-ok">六类设施均达到研究区中位水平，无需新增点位——把资源投向通道与服务。</p>') +
      '</div>' +

      '<div class="pl-card" style="border-left-color:#F59E0B">' +
      '<div class="pl-card-t">补通道<span style="color:' + (chanBad ? '#9A6A00' : '#0B7A57') + '">' +
      (chanBad ? (detourBad ? '绕行偏高' : '') + (detourBad && obsHigh ? ' · ' : '') + (obsHigh ? obsHigh + ' 处高优先级障碍' : '') : '通道状况良好') + '</span></div>' +
      (chanBad
        ? '<ul>' +
          (detourBad ? '<li>本小区绕行系数 <b>' + wkr.detour + '</b> 高于全区均值 ' + m.detourAvg + '：优先打通绕行最严重的方向——对照「步行可达」页签的障碍清单，拆一段围墙 / 接一条断头路，往往能少绕几百米</li>' : '') +
          (obsHigh ? '<li>圈内 <b>' + obsHigh + '</b> 处高优先级障碍点，最近一处距起点 ' + (ob.near[0] ? ob.near[0].d : '-') + ' m：建议列入年度整治清单，逐点销号</li>' : '') +
          (eff15 < 0.55 ? '<li>15 分钟等效半径仅为理想值的 <b>' + Math.round(eff15 * 100) + '%</b>：空间效率偏低，加密支路网 / 开放园区内部通道比外延扩张更有效</li>' : '') +
          '</ul>'
        : '<p class="pl-ok">绕行系数 ' + wkr.detour + ' 低于全区均值，圈内无高优先级障碍，通道层面无需专项投入。</p>') +
      '<button class="pl-link" data-gotab="walk">查看障碍点清单与阻抗曲线 →</button>' +
      '</div>' +

      '<div class="pl-card" style="border-left-color:#1F5FE0">' +
      '<div class="pl-card-t">补服务<span style="color:#1F5FE0">' + (serve.length ? serve.length + ' 项可落地动作' : '结构均衡，保持现状') + '</span></div>' +
      (serve.length
        ? '<ul>' + serve.map(function (s) { return '<li>' + s + '</li>'; }).join('') + '</ul>'
        : '<p class="pl-ok">设施结构与民生占比均在合理区间，服务层面暂无迫切改造项。</p>') +
      '</div>' +

      /* —— 模块四：分期实施表 —— */
      (function () {
        var ph1 = [], ph2 = [], ph3 = [];
        if (serve.length) ph1.push(serve.length + ' 项服务叠加动作（错时开放、一点多能、上门/代购）');
        if (obsHigh) ph1.push(obsHigh + ' 处高优先级障碍点整治销号');
        var ovCls = gaps.filter(function (g) { return !g.blank; }).map(function (g) { return FS6_SHORT[g.c]; });
        if (ovCls.length) ph1.push(ovCls.join('、') + '既有设施扩容叠加');
        var renoCls = gaps.map(function (g) { return FS6_SHORT[g.c]; });
        if (renoCls.length) ph2.push(renoCls.join('、') + '依托沿街商铺 / 社区闲置用房改扩建');
        if (detourBad) ph2.push('打通绕行最严重方向的断头路 / 拆除一段围墙');
        var newCls = gaps.filter(function (g) { return g.newN > 0; }).map(function (g) { return FS6_SHORT[g.c]; });
        if (newCls.length) ph3.push(newCls.join('、') + '新建兜底，选址联动「方案沙盘」最优补点推荐');
        if (!ph1.length) ph1.push('以常态运营与维护为主，无低成本改造项');
        if (!ph2.length) ph2.push('无改扩建需求');
        if (!ph3.length) ph3.push('无新建需求——存量路径即可补齐缺口');
        function cell(arr) { return arr.join('；'); }
        return '<div class="fs-sect">分期实施建议<em>低成本在前 · 新建兜底</em></div>' +
          '<table class="pl-phase"><thead><tr><th style="width:52px">阶段</th><th>主要动作</th><th style="width:74px">投入等级</th><th>预期效果</th></tr></thead><tbody>' +
          '<tr><td><i class="pl-tag t1">近期<br>1 年内</i></td><td>' + cell(ph1) + '</td><td>★<small>低成本<br>运营为主</small></td><td>当年见效，缓解"走不到位"，提升设施利用率</td></tr>' +
          '<tr><td><i class="pl-tag t2">中期<br>1–3 年</i></td><td>' + cell(ph2) + '</td><td>★★<small>改造投入<br>30–150 万/点</small></td><td>缺口类别达标率升至约 90%，绕行系数回落</td></tr>' +
          '<tr><td><i class="pl-tag t3">远期<br>3 年以上</i></td><td>' + cell(ph3) + '</td><td>★★★<small>新建投入<br>需用地指标</small></td><td>消除剩余硬缺口与盲区，小区间公平性收敛</td></tr>' +
          '</tbody></table>';
      })() +

      /* —— 模块五：价值赋能量化（均等化 / 便民化 / 人口受益） —— */
      (function () {
        var pon = popD(o.fid).pop;
        /* 本块自己按「硬缺口（达标率 <60%）→ 补到中位基准 90%」重算一遍处数与达标率，
           不引用外层 gaps 数组：外层 gaps 在切小区 / 切视角时可能还是上一轮的结果，
           会让这一格的数与上方第③步对不上（曾出现「达标率 63.8% → 35.7%」「19.3 → 103.7」）。 */
        var wSum = 0, dSum = 0, rSum = 0, addTotal = 0;
        FS6.forEach(function (c) {
          var w = SCORE_W[c] || 1; wSum += w;
          var n = tab[o.fid][c] || 0, base = fsBase(tab, c);
          if (!base) return;
          var before = Math.min(1, n / base);
          /* 硬缺口才补：与第③步「<60% 为硬缺口」同口径；补到基准 90% */
          var need = before < 0.6 ? Math.max(0, Math.ceil(base * 0.9) - n) : 0;
          var after = Math.min(1, (n + need) / base);
          rSum += w * before;
          dSum += w * (after - before);
          addTotal += need;
        });
        /* 增量只可能 ≥0：补点只会把达标率往上推。留一道兜底，避免任何来源的脏值
           在屏幕上写成「补了反而更低」。 */
        var scoreUp = wSum ? dSum / wSum * 100 : 0;
        if (!isFinite(scoreUp) || scoreUp < 0) scoreUp = 0;
        /* 这一栏是「数量口径」的达标率，不能加到五维综合得分上：
           五维分是 20 小区内 min–max 标准化后的相对值，两者量纲不同，
           旧实现把达标率增量直接加在五维分上，出现过「19.3 → 103.7」这种越界值。 */
        var rateNow = wSum ? rSum / wSum * 100 : 0;
        var rateAfter = Math.min(100, rateNow + scoreUp);
        /* 人均按「组团」计：六小类设施数 ÷ 组团人口，与人口模块口径一致。
           旧实现用 perKNow×小区人口 再除小区人口，把「处/千人」当「处/人」用，
           补 92 处只涨 0.1 处/千人，量纲错了 1000 倍。 */
        var gk = groupKeyOf(o.fid), gp = gk && POP ? POP.groups[gk] : null;
        var gSix = gp ? ((state.mode === 'elder' ? gp.six6_elder : gp.six6_std) || 0) : 0;
        var gPop = gp ? (gp.pop || 0) : 0;
        var perKNow = gPop ? gSix / gPop * 1000 : groupPerK(o.fid, state.mode);
        var perKAfter = gPop ? (gSix + addTotal) / gPop * 1000 : perKNow;
        /* 便民化：15 分钟圈内民生型设施覆盖的服务人口 */
        var livN = tab[o.fid].livelihood || 0;
        var items = [
          { k: '六小类达标率', v: rateNow.toFixed(1) + '% → ' + rateAfter.toFixed(1) + '%', d: '+' + scoreUp.toFixed(1) + ' 个百分点', ok: scoreUp > 0.5 },
          { k: '组团人均配置', v: perKNow.toFixed(1) + ' → ' + perKAfter.toFixed(1) + ' 处/千人', d: '+' + (perKAfter - perKNow).toFixed(1), ok: (perKAfter - perKNow) > 0.1 },
          { k: '受益人口', v: pon.toLocaleString() + ' 人', d: '100% 覆盖', ok: true },
          { k: '民生型设施', v: livN + ' 处', d: '民生优先新增', ok: true }
        ];
        return '<div class="fs-sect">价值赋能测算<em>补点落地后的上限</em></div>' +
          '<div class="pl-val">' + items.map(function (x) {
            return '<div class="pl-val-i"><span>' + x.k + '</span><b>' + x.v + '</b>' +
              '<em class="' + (x.ok ? 'ok' : '') + '">' + x.d + '</em></div>';
          }).join('') + '</div>' +
          '<div class="pl-val-note">测算口径：把<b>硬缺口类</b>（达标率 &lt;60%）补足到研究区中位基准的 90%，' +
          '共 <b>' + (addTotal || 0) + '</b> 处点位。达标率 = 六小类计数 ÷ 研究区 20 小区中位基准，' +
          '民生四类权重 1.5、消费两类 1.0，加权为 0–100%（纯数量口径）。' +
          '这是<b>上限估算</b>——不等于近期实施清单（近期只做存量改造，见下方分期建议）。' +
          '<b>五维综合得分</b>是把五维指标在 20 小区内 min–max 标准化后的相对值，量纲不同，' +
          '故此处不外推得分；五维分与基尼、垫底小区的实际变化请在「方案沙盘」中实时验证。</div>';
      })() +

      /* —— 模块六：口径说明 —— */
      '<details class="fs-note" open><summary>效应分解与建议是怎么得出的？</summary>' +
      '<p><b>① "设施不对路"（结构效应）</b>　同一 15 分钟圈内，把青年权重换成老年权重重新加权，获得率的变化量（单位：分）。负值说明圈内设施"多而不适老"——数量不少，但老年高权重类（医疗、养老托幼等）供给弱。</p>' +
      '<p><b>② "走不远"（范围效应）</b>　步速从 80 降到 60 m/min 后，等时圈收缩、可达计分设施从 ' + o.fac + ' 处退到 ' + o.latency + ' 处，退出比例即范围效应。它衡量的是<b>路网与距离</b>对老年人的额外惩罚，与设施多少无关。</p>' +
      '<p><b>③ 短板判定</b>　每类设施以研究区 20 个起点圈内计数的中位数为基准：&lt;60% 为硬缺口（触发"补设施"）、60–100% 为偏弱、≥100% 为充足。"补通道"由绕行系数、高优先级障碍数、空间效率三项触发；"补服务"由达标但结构不适老的类别触发。</p>' +
      '<p><b>④ 建议性质（存量优先）</b>　补设施按"服务叠加 → 改扩建 → 新建"三级路径给出：先利用既有设施扩容与"一点多能"（成本最低、当年见效），再依托沿街商铺与社区闲置用房改造，新建仅作兜底并联动「方案沙盘」最优补点扫描。补足量按"补到基准 90%"估算，为规划参考值；实际落地需结合用地供给、产权与资金安排，本页不替代法定规划。</p>' +
      '</details>';

    box.innerHTML = html;

    /* 页签跳转按钮 */
    box.querySelectorAll('.pl-link').forEach(function (b) {
      b.addEventListener('click', function () {
        var t = document.querySelector('.tab[data-tab="' + b.dataset.gotab + '"]');
        if (t) t.click();
      });
    });
  }

  function renderPlaceholder(tab, o) {
    var t = TODO_COPY[tab] || ['建设中', ''];
    document.getElementById('panelBody').innerHTML =
      '<div class="placeholder">' +
      '<div class="ph-ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">' +
      '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18M9 10v10"/></svg></div>' +
      '<b>' + t[0] + '</b><span>' + t[1] + '</span>' +
      '<span style="color:#B9C7D8">— 规划中，下一步接入 —</span>' +
      '</div>';
  }

  document.getElementById('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('.tab');
    if (!b) return;
    Array.prototype.forEach.call(this.children, function (x) { x.classList.remove('is-on'); });
    b.classList.add('is-on');
    var o = currentOrigin();
    renderPanel(o);
  });

  function currentOrigin() {
    return S.origins.filter(function (x) { return x.fid === state.focus; })[0] || S.origins[0];
  }

  /* =======================================================
     图例
     ======================================================= */
  var counts = {};
  LAYERS.facilities.features.forEach(function (f) {
    var k = f.properties.cls;
    counts[k] = (counts[k] || 0) + 1;
  });
  var facTotal = LAYERS.facilities.features.length;

  /* -------------------------------------------------------
     三级等时圈图例
     数据直接取自数据库已建好的 Isochrone_Std3 / Isochrone_Elder3
     （FromBreak-ToBreak = 0-5 / 5-10 / 10-15 的环带），
     不再做任何 union 累加——累加是我们自己算的实心盘，已废弃。
     图例里额外给出"当前聚焦小区在该级圈内的设施数"。
     ------------------------------------------------------- */
  var ISO_LV = [
    { lvl: 5, c: '#22C55E', txt: '0–5 分钟' },
    { lvl: 10, c: '#0EA5E9', txt: '5–10 分钟' },
    { lvl: 15, c: '#3B82F6', txt: '10–15 分钟' }
  ];

  var facGcjCache = null;
  function facGcj() {
    if (facGcjCache) return facGcjCache;
    facGcjCache = LAYERS.facilities.features.map(function (f) {
      var c = f.geometry.coordinates;
      var g = Geo.wgs2gcj(c[1], c[0]);      // 设施点是真实 WGS84，需纠偏到 GCJ-02
      return [g[1], g[0]];                  // [lng, lat]
    });
    return facGcjCache;
  }

  function inRing(x, y, r) {
    var inside = false;
    for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
      var xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  function inGeom(x, y, geom) {
    var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    for (var p = 0; p < polys.length; p++) {
      if (!inRing(x, y, polys[p][0])) continue;
      var hole = false;
      for (var h = 1; h < polys[p].length; h++) { if (inRing(x, y, polys[p][h])) { hole = true; break; } }
      if (!hole) return true;
    }
    return false;
  }

  function bboxOf(geom) {
    var x0 = 180, y0 = 90, x1 = -180, y1 = -90;
    var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    polys.forEach(function (poly) {
      poly[0].forEach(function (p) {
        if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
        if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
      });
    });
    return [x0, y0, x1, y1];
  }

  var isoCntCache = {};
  function isoCounts(fid, mode) {
    var key = mode + '_' + fid;
    if (isoCntCache[key]) return isoCntCache[key];
    var fc = LAYERS[mode === 'elder' ? 'iso_elder3' : 'iso_std3'];
    var pts = facGcj();
    var res = {};
    ISO_LV.forEach(function (L) {
      var f = fc.features.filter(function (x) {
        return x.properties.fid === fid && x.properties.lvl === L.lvl;
      })[0];
      var n = 0;
      if (f) {
        var bb = bboxOf(f.geometry);
        for (var i = 0; i < pts.length; i++) {
          var p = pts[i];
          if (p[0] < bb[0] || p[0] > bb[2] || p[1] < bb[1] || p[1] > bb[3]) continue;
          if (inGeom(p[0], p[1], f.geometry)) n++;
        }
      }
      res[L.lvl] = n;
    });
    isoCntCache[key] = res;
    return res;
  }

  function isoLegendHTML() {
    var isElder = state.mode === 'elder';
    var cnt = isoCounts(state.focus, state.mode);
    var src = isElder ? 'Isochrone_Elder3' : 'Isochrone_Std3';
    return '<div class="lg-sec">三级等时圈<em>' + (isElder ? '老年 60 m/min' : '青年 80 m/min') + '</em></div>' +
      ISO_LV.map(function (L) {
        return '<div class="lg-row lg-static lg-iso" data-lvl="' + L.lvl + '">' +
          '<i class="lg-sw" style="background:' + L.c + '"></i>' +
          '<span class="lg-name">' + L.txt + '</span>' +
          '<span class="lg-num">' + (cnt[L.lvl] || 0) + ' 处</span></div>';
      }).join('') +
      '<div class="lg-tip">数据源：天枢杯.gdb · ' + src + '（0-5 / 5-10 / 10-15 环带）</div>' +
      '<div class="lg-sec">设施点位<em>' + facTotal + ' 处</em></div>';
  }

  function refreshIsoLegend() {
    var el = document.getElementById('lgIso');
    if (el) el.innerHTML = isoLegendHTML();
  }

  document.getElementById('legendBody').innerHTML =
    '<div id="lgIso">' + isoLegendHTML() + '</div>' +
    CLS.map(function (c) {
      return '<div class="lg-row" data-cls="' + c.k + '">' +
        '<i class="lg-dot" style="background:' + c.c + '"></i>' +
        '<span class="lg-name">' + c.short + '</span>' +
        '<span class="lg-num">' + (counts[c.k] || 0) + '</span></div>';
    }).join('');

  document.getElementById('legendBody').addEventListener('click', function (e) {
    var r = e.target.closest('.lg-row');
    if (!r) return;
    var k = r.dataset.cls;
    state.legendOff[k] = !state.legendOff[k];
    r.classList.toggle('is-off', state.legendOff[k]);
    if (state.legendOff[k]) map.removeLayer(facLayers[k]); else facLayers[k].addTo(map);
    syncLegendAll();
    syncFac3d();
  });

  document.getElementById('legendAll').addEventListener('click', function () {
    var anyOff = Object.keys(state.legendOff).some(function (k) { return state.legendOff[k]; });
    CLS.forEach(function (c) {
      state.legendOff[c.k] = anyOff ? false : true;
      var row = document.querySelector('.lg-row[data-cls="' + c.k + '"]');
      if (row) row.classList.toggle('is-off', state.legendOff[c.k]);
      if (state.legendOff[c.k]) map.removeLayer(facLayers[c.k]); else facLayers[c.k].addTo(map);
    });
    syncLegendAll();
    syncFac3d();
  });

  function syncLegendAll() {
    var anyOff = CLS.some(function (c) { return state.legendOff[c.k]; });
    document.getElementById('legendAll').textContent = anyOff ? '全部显示' : '全部隐藏';
  }

  /* =======================================================
     顶栏控件
     ======================================================= */
  document.querySelectorAll('.bm-btn[data-bm]').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.bm-btn[data-bm]').forEach(function (x) { x.classList.remove('is-on'); });
      b.classList.add('is-on');
      var kind = b.dataset.bm;

      /* 三维：切到 MapLibre 场景，二维地图整体隐藏 */
      if (kind === '3d') {
        state.basemap = '3d';
        document.body.classList.add('is-3d');
        document.querySelector('.map-attr').textContent = '三维场景 © 高德影像 · 建筑白模与设施点位来自本项目数据';
        MAP3D.show({ mode: state.mode, focus: state.focus });
        return;
      }

      /* 从三维切回二维 */
      if (document.body.classList.contains('is-3d')) {
        document.body.classList.remove('is-3d');
        MAP3D.hide();
        document.querySelector('.map-attr').textContent = '底图 © 高德地图 · 边界与设施数据来自本项目空间分析成果';
        map.invalidateSize();
      }

      map.removeLayer(tileLayer);
      tileLayer = makeTile(kind).addTo(map);
      tileLayer.setZIndex(1);
      document.body.classList.toggle('dark-tiles', kind === 'dark');
      state.basemap = kind;
      refreshSaMask();
    });
  });

  document.getElementById('btnFit').addEventListener('click', function () {
    if (document.body.classList.contains('is-3d')) { MAP3D.fit(); return; }
    fitStudy();
  });

  document.querySelectorAll('[data-todo]').forEach(function (b) {
    b.addEventListener('click', function () { toast('「' + b.textContent.trim() + '」将在下一版接入'); });
  });

  document.querySelectorAll('.seg-btn').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.seg-btn').forEach(function (x) { x.classList.remove('is-on'); });
      b.classList.add('is-on');
      state.mode = b.dataset.mode;
      swapIso();
      if (document.body.classList.contains('is-3d')) MAP3D.setMode(state.mode);
      /* 弹窗若开着，同步刷新为当前视角的数值 */
      var mk = originMarkers[state.focus];
      if (mk && mk.isPopupOpen()) mk.setPopupContent(popupHtml(currentOrigin()));
      if (window.__onFocusChange) window.__onFocusChange(state.focus);
      renderPanel(currentOrigin());
      toast(state.mode === 'elder' ? '已切换到适老视角（60 m/min）' : '已切回标准成人视角（80 m/min）');
    });
  });

  function swapIso() {
    if (state.isoAllOn) {
      if (state.mode === 'elder') { map.removeLayer(isoStdAll); isoElderAll.addTo(map); }
      else { map.removeLayer(isoElderAll); isoStdAll.addTo(map); }
    }
    restyleIso();
  }

  document.getElementById('layerChips').addEventListener('click', function (e) {
    var c = e.target.closest('.chip');
    if (!c) return;
    var k = c.dataset.layer;
    c.classList.toggle('is-on');
    var on = c.classList.contains('is-on');
    if (k === 'facilities') {
      state.facOn = on;
      CLS.forEach(function (x) {
        if (on && !state.legendOff[x.k]) facLayers[x.k].addTo(map);
        if (!on) map.removeLayer(facLayers[x.k]);
      });
      syncFac3d();
    } else if (k === 'isoAll') {
      state.isoAllOn = on;
      if (on) {
        (state.mode === 'elder' ? isoElderAll : isoStdAll).addTo(map);
      } else {
        map.removeLayer(isoStdAll); map.removeLayer(isoElderAll);
      }
    } else if (k === 'iso') {
      state.isoOff = !on;
      restyleIso();
    } else if (k === 'areas') {
      on ? areaLayer.addTo(map) : map.removeLayer(areaLayer);
    } else if (k === 'walkRange') {
      /* 橙色步行范围边界（locate.js 的 #F97316 圈） */
      if (window.__setWalkVisible) window.__setWalkVisible(on);
    } else if (k === 'buildings') {
      on ? buildLayer.addTo(map) : map.removeLayer(buildLayer);
    } else if (k === 'roads') {
      if (on) ensureRoads().addTo(map); else if (roadLayer) map.removeLayer(roadLayer);
    }
  });

  /* =======================================================
     启动
     ======================================================= */
  var worst = S.origins.slice().sort(function (x, y) { return x.rank - y.rank; })[0];
  map.setView([worst.lat, worst.lon], 15.7);
  setFocus(worst.fid, false);

  map.on('dblclick', fitStudy);

  window.addEventListener('resize', function () { map.invalidateSize(); });

  /* 布局稳定后再量一次：首屏 flex 计算完成前 Leaflet 会读到偏大的容器高度，
     不修正的话二维视图刚打开就是拉伸的 */
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(function () {
      map.invalidateSize();
      if (window.MAP3D && MAP3D.isActive()) MAP3D.resize();
    });
    ro.observe(document.querySelector('.map-card'));
  }

  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove('is-on'); }, 2200);
  }

  /* popupHtml 暴露给三维模块：三维里点小区圆点要弹同样的分析框 */
  /* 暴露给左侧「定位与步行分析」面板：中心点为 20 个小区之一时，
     体检报告直接复用本面板同源数据（15 分钟等时圈 + 逐类计数），
     保证左右两侧分数 / 雷达图完全一致（右侧为权威口径）。 */
  /* ★ 全站唯一权威得分口径 —— 左侧「体检报告」与右侧「总览 / 设施结构 / 短板与规划」
     共用下面几个函数，保证任何位置出现的分数与雷达图完全一致。
     数据源：APP_DATA.facStructure（真实 gdb 15 分钟等时圈 × 设施点叠加计数）
     算法  ：达标率   = min(圈内数量 ÷ 研究区 20 小区中位数基准, 1)
             综合得分 = Σ(类别权重 × 达标率) ÷ Σ权重 × 100
             权重    ：民生型四小类 1.5，消费型两小类 1.0（民生优先） */
  function scoreOfFid(tab, fid) {
    var sw = 0, ss = 0;
    FS6.forEach(function (c) {
      var w = SCORE_W[c] || 1;
      sw += w; ss += w * fsRate(tab, fid, c);
    });
    return sw ? ss / sw * 100 : 0;
  }

  function scoreGrade(v) {
    if (v >= 90) return '配置充足';
    if (v >= 80) return '基本达标';
    if (v >= 70) return '部分偏弱';
    if (v >= 60) return '短板明显';
    return '短板突出';
  }

  function scoreRank(tab, fid) {
    var arr = Object.keys(tab).map(function (k) { return [k, scoreOfFid(tab, k)]; })
      .sort(function (a, b) { return b[1] - a[1]; });
    for (var i = 0; i < arr.length; i++) if (String(arr[i][0]) === String(fid)) return i + 1;
    return '-';
  }

  /* 取某个小区在某个口径（std / elder）下的完整得分要素 */
  function facMetrics(fid, mode) {
    if (!FS) return null;
    var tab = FS[mode === 'elder' ? 'elder' : 'std'];
    var d = tab[String(fid)];
    if (!d) return null;
    var rates = {}, bases = {}, counts = {};
    var tot6 = 0;
    FS6.forEach(function (c) {
      rates[c] = fsRate(tab, fid, c);
      bases[c] = fsBase(tab, c);
      counts[c] = d[c] || 0;
      tot6 += counts[c];
    });
    rates.livelihood = fsRate(tab, fid, 'livelihood');
    rates.consume = fsRate(tab, fid, 'consume');
    bases.livelihood = fsBase(tab, 'livelihood');
    bases.consume = fsBase(tab, 'consume');
    counts.livelihood = d.livelihood || 0;
    counts.consume = d.consume || 0;
    var sc = scOf(fid, mode);
    var total = sc ? sc.total : scoreOfFid(tab, fid);
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0] || null;
    return {
      fid: fid, mode: mode === 'elder' ? 'elder' : 'std',
      counts: counts, rates: rates, bases: bases,
      total: total,
      grade: sc ? sc.grade : scoreGrade(total),
      rank: sc ? sc.rank : scoreRank(tab, fid),
      dims: sc ? sc.dims : null,          // 五维得分 0–100
      clsIdx: sc ? sc.cls : null,         // 六小类相对配置指数 0–100
      raw: sc ? sc.raw : null,            // 五维原始值
      total6: tot6,                       // 六小类合计（不含交通基础设施 / 其他消费型）
      inclusive: d.total || 0,            // 圈内全部设施（含不计分类）
      livelihood: d.livelihood || 0, consume: d.consume || 0, origin: o
    };
  }

  /* =======================================================
     引导页（序厅）：数字全部取自 summary / 图层数据，与主界面同源
     ======================================================= */
  (function initIntro() {
    var intro = document.getElementById('intro');
    if (!intro) return;
    if (/[?&]nointro=1/.test(location.search)) { intro.parentNode.removeChild(intro); return; }

    var facN = (LAYERS.facilities && LAYERS.facilities.features) ? LAYERS.facilities.features.length : 0;
    var roadN = (LAYERS.roads && LAYERS.roads.features) ? LAYERS.roads.features.length : 0;
    var st = document.getElementById('introStats');
    if (st) {
      var stats = [
        { h: '昆明 · 呈贡', l: '彩云社区 / 春融社区' },
        { n: S.origins.length, l: '个居住小区起点' },
        { n: META.groups, l: '个居住组团' },
        { n: META.popTotal / 10000, d: 1, p: '约 ', s: ' 万', l: '住房承载服务人口（按户数 × 2.47 估算）' },
        { n: facN, l: '个设施 POI · 8 大类' },
        { n: roadN, l: '条真实路网' },
        { bars: true, l: '双速度口径 m/min' }
      ];
      st.innerHTML = stats.map(function (x) {
        var body;
        if (x.bars) {
          body = '<div class="spd">' +
            '<div class="spd-row"><i style="width:100%"></i><em>80</em></div>' +
            '<div class="spd-row"><i class="ow" style="width:75%"></i><em>60</em></div>' +
            '</div>';
        } else if (x.h) {
          body = '<b>' + x.h + '</b>';
        } else {
          body = '<b class="cnt" data-v="' + x.n + '"' + (x.d ? ' data-d="1"' : '') +
            (x.p ? ' data-p="' + x.p + '"' : '') + (x.s ? ' data-s="' + x.s + '"' : '') + '>0</b>';
        }
        return '<div class="is-card">' + body + '<span>' + x.l + '</span></div>';
      }).join('');
      /* 数字滚动（easeOutCubic · 1.1s） */
      Array.prototype.forEach.call(st.querySelectorAll('b.cnt'), function (el) {
        var v = parseFloat(el.getAttribute('data-v')) || 0;
        var dec = +(el.getAttribute('data-d') || 0);
        var pre = el.getAttribute('data-p') || '', suf = el.getAttribute('data-s') || '';
        var t0 = null, DUR = 1100;
        function step(ts) {
          if (t0 === null) t0 = ts;
          var k = Math.min((ts - t0) / DUR, 1);
          k = 1 - Math.pow(1 - k, 3);
          var val = v * k;
          el.textContent = pre + (dec ? val.toFixed(dec) : Math.round(val).toLocaleString()) + suf;
          if (k < 1) requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
      });
    }

    var FEATS = [
      ['overview', '总览', '五维综合得分 · 小区画像'],
      ['supply', '设施结构', '六小类配置 · 短板热力'],
      ['equity', '均等性', '基尼 · 洛伦兹 · 区位熵'],
      ['walk', '步行可达', '真实路网 · 伪覆盖识别'],
      ['plan', '短板与规划', '效应分解 · 存量优化'],
      ['3d', '三维视图', '建筑白模 · 立体圈层']
    ];
    var ft = document.getElementById('introFeats');
    if (ft) {
      ft.innerHTML = FEATS.map(function (x) {
        return '<button class="if-card" data-tab="' + x[0] + '"><b>' + x[1] + '</b><span>' + x[2] + '</span></button>';
      }).join('');
    }

    var closed = false;
    function enter(tab) {
      if (closed) return;
      closed = true;
      intro.classList.add('is-gone');
      setTimeout(function () { if (intro.parentNode) intro.parentNode.removeChild(intro); }, 700);
      if (tab === '3d') {
        var b3 = document.querySelector('.bm-btn[data-bm="3d"]');
        if (b3) b3.click();
      } else if (tab) {
        var tb = document.querySelector('.tab[data-tab="' + tab + '"]');
        if (tb) tb.click();
      }
    }
    var btn = document.getElementById('introEnter');
    if (btn) btn.addEventListener('click', function () { enter(null); });
    if (ft) ft.addEventListener('click', function (e) {
      var c = e.target && e.target.closest ? e.target.closest('.if-card') : null;
      if (c) enter(c.getAttribute('data-tab'));
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !closed) enter(null);
    });
  })();

  window.__APP__ = { map: map, state: state, setFocus: setFocus, popupHtml: popupHtml, facMetrics: facMetrics };
})();

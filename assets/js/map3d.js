/* =========================================================
   彩云天平 · 三维场景（MapLibre GL）
   —— 底图切换里的「三维」按钮进入本模块
   内容：高德影像底图 + 建筑白模 + 当前起点 5/10/15 分钟立体圈层
        + 全部起点 15 分钟圈轮廓 + 设施点位 + 研究区边界
   说明：数据全部来自 window.APP_DATA（离线 bundle），瓦片走高德在线
        瓦片是 GCJ-02，矢量数据统一经 Geo.wgs2gcj 纠偏后再入场景
   ========================================================= */
(function (global) {
  'use strict';

  var S = global.APP_DATA.summary;
  var L = global.APP_DATA.layers;

  /* 设施分类配色：与 app.js / 第 12 步口径一致 */
  var CLS = [
    { k: '菜市场与生鲜', c: '#F59E0B' },
    { k: '医疗健康', c: '#E5484D' },
    { k: '养老托幼', c: '#7C5CFA' },
    { k: '生活服务', c: '#1F5FE0' },
    { k: '购物与便利', c: '#11B981' },
    { k: '文体休闲', c: '#EC4899' },
    { k: '消费型', c: '#64748B' },
    { k: '交通基础设施', c: '#94A3B8' }
  ];
  var FAC_MATCH = ['match', ['get', 'cls']];
  CLS.forEach(function (c) { FAC_MATCH.push(c.k, c.c); });
  FAC_MATCH.push('#64748B');

  /* 建筑高度由 _build/fix_buildings.py 按 OSM building 类型 + height 标签算好（真实米数）。
     VIS_Z 是竖直方向的视觉夸大。斜视时楼顶会沿视线甩出 h*VIS_Z*tan(pitch) 的水平视差，
     把贴地的小区起点/设施点衬得"对不上底图"。这里取 1.0（不再夸大），并配合默认俯角
     压低到 40°，把最高楼(48 m)的残存视差从 ~70 m 压到 ~40 m，点位与楼底基本重合。
     本图只作形态示意，建筑高度为示意值，不能当真实层高引用。 */
  var VIS_Z = 1.0;

  /* 立体圈层：内高外低，做成可辨识的三级阶梯塔。
     15 分钟圈半径 1.2 km 会占满画面，所以只给它 14 m 的薄台阶（不能拔太高，
     否则整个视野会被色膜糊住），但必须有一点体量，否则最外那级连台阶暗示都没有。
     透明度：三档颜色本来就走「绿 → 天蓝 → 蓝」同一色系（10min #38BDF8 与
     15min #60A5FA 色相只差 14°），靠颜色本身分不开，必须用不透明度拉开差距——
     原 .26/.18/.07 叠在彩色卫星影像上，15min 那档折合到画面只差 7 个色阶，
     基本等于没画。现改为 .58/.42/.26（同机位扫过 .42/.30/.18 → .66/.50/.32 四档，
     .58/.42/.26 三层各自可辨且影像仍看得清，再高就糊图）。
     再加 ring-line 描边 3.2px 用同级同色勾边，即使填充被影像冲淡，
     三档边界仍能按颜色区分。 */
  var ISO_H = { 5: 76, 10: 40, 15: 14 };
  var ISO_C = { 5: '#34D399', 10: '#38BDF8', 15: '#60A5FA' };
  var ISO_O = { 5: 0.58, 10: 0.42, 15: 0.26 };

  /* 小区得分立体柱：改为「只用柱高表意」，不按等级染五色。
     两种模式：
       ① 选中模式（默认）：点某个小区，只在该小区上方长出 5 根细柱 = 五维得分
          （供给 / 人均 / 步行 / 路网 / 适老），柱高 = 维度得分 × BAR_SCALE；
       ② 全区对比：20 个小区各一根柱，柱高 = 综合得分，颜色走同一色带。
     颜色由得分插值（0 分 #34D399 翡翠碧 → 70 分 #22D3EE 青 → 100 分 #1E5FBF 深蓝）：
     越高分越蓝越突出，低分偏碧绿；鲜亮通透，与页面蓝调、等时圈绿蓝均呼应。 */
  var BAR_SCALE = 2.2;
  var BAR_C = [
    'interpolate', ['linear'], ['get', 'score'],
    0, '#34D399', 40, '#2DD4BF', 70, '#22D3EE', 100, '#1E5FBF'
  ];
  /* 悬停提亮色带（同系更亮）；被悬停柱提亮、其余柱压灰。
     注意：本版 maplibre 的 fill-extrusion-opacity 不支持数据表达式，
     高亮只能走 color（color/height/base 支持）。 */
  var BAR_C_HOVER = [
    'interpolate', ['linear'], ['get', 'score'],
    0, '#5EEAD4', 40, '#2DD4BF', 70, '#67E8F9', 100, '#3B82F6'
  ];
  var BAR_DIM = '#7E8EA0';
  /* 最强维度柱：金色渐变（越高越深金），一眼认出小区的长板 */
  var BAR_C_TOP = [
    'interpolate', ['linear'], ['get', 'score'],
    0, '#FDE68A', 50, '#FBBF24', 100, '#F59E0B'
  ];
  var DIM_DEF = [
    { k: 'supply', n: '设施供给' },
    { k: 'percap', n: '人均配置' },
    { k: 'walk', n: '步行效率' },
    { k: 'road', n: '路网顺直' },
    { k: 'elder', n: '适老公平' }
  ];
  var BAR_HALF = 0.00017;     // 单根柱半宽（约 38 m 边长）
  var BAR_GAP = 0.00026;      // 五维柱之间的中心间距（约 60 m）

  var TILES_SAT = [
    'https://webst01.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
    'https://webst02.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
    'https://webst03.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
    'https://webst04.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}'
  ];

  var map3 = null;
  var built = false;
  var active = false;
  var markers = {};
  var spinRAF = null;

  var st = {
    mode: 'std',
    focus: null,
    pitch: 40,
    bearing: -22,
    spin: false,
    buildings: true,    // 白模默认打开：274 个建筑面全部出模（含惠景园/锦澜府补建楼栋）
    rings: true,
    dimBars: true,      // 点选小区后显示该小区五维得分柱
    allBars: false,     // 全区 20 小区综合得分对比（默认关闭）
    armed: false        // 初始只出建筑白模；在三维里点过小区（或开对比）后才长得分柱
  };

  /* ---------- 数据准备（WGS84 -> GCJ02） ---------- */
  function gcj(fc) { return global.Geo.transformGeoJSON(fc, global.Geo.wgs2gcj); }
  function clone(fc) {
    return {
      type: 'FeatureCollection',
      features: fc.features.map(function (f) {
        return {
          type: 'Feature',
          properties: Object.assign({}, f.properties),
          geometry: f.geometry
        };
      })
    };
  }

  var DATA = null;
  function prepare() {
    if (DATA) return DATA;

    /* 建筑：h / kind 由 _build/fix_buildings.py 预先算好（真实米数），
       这里只做 GCJ 纠偏和竖向夸大，不再筛掉任何面 —— 274 个面全部出白模
       （其中 40 个是 _build/apply_footprints.py 为惠景园、中交·锦澜府补建的单栋楼）。
       kind=compound 的是小区/商业综合体那一级的大轮廓，单独画成低矮基座。 */
    var bld = gcj(clone(L.buildings));
    bld.features.forEach(function (f) {
      if (!f.properties.h) f.properties.h = 20;
      if (!f.properties.kind) f.properties.kind = 'tower';
    });

    /* 路网：只留主干路，一是给三维场景一个位置参照，
       二是让斜视时的地面有"地平线"，点位不会看着飘 */
    var roads = L.roads.features.filter(function (f) {
      return /^(motorway|trunk|primary|secondary|tertiary)/.test(f.properties.highway || '');
    });

    DATA = {
      bld: bld,
      fac: gcj(L.facilities),
      /* 起点直接用 summary 里的经纬度重建，保证 fid 一定在（origins.geojson 里没有 fid 字段）。
         注意：起点的经纬度来自高德开放平台（community_gate_clean.csv「来源」列），
         本身就是 GCJ-02，与高德底图同坐标系，不能再走 wgs2gcj —— 否则会二次偏移约 368m，
         导致小区起点错位、也对不上围绕它画的等时圈。这里直接取 o.lon/o.lat 即可。 */
      origins: {
        type: 'FeatureCollection',
        features: S.origins.map(function (o) {
          return {
            type: 'Feature',
            properties: { fid: o.fid, name: o.name },
            geometry: { type: 'Point', coordinates: [o.lon, o.lat] }
          };
        })
      },
      /* 研究区与等时圈：坐标数值本身是 GCJ-02（起点经纬度来自高德、被当作经纬度投影，
         等时圈围绕该起点生成、研究区又是等时圈并集），与高德底图同坐标系，
         不能再走 wgs2gcj，否则会与设施点/路网等真实 WGS84 图层错开约 368m。 */
      sa: L.studyarea,
      isoStd15: L.iso_std15,
      isoElder15: L.iso_elder15,
      isoStd3: L.iso_std3,
      isoElder3: L.iso_elder3,
      roads: gcj({ type: 'FeatureCollection', features: roads })
    };
    return DATA;
  }

  /* ---------- 样式 ---------- */
  function emptyFC() { return { type: 'FeatureCollection', features: [] }; }

  /* ---------- 小区得分立体柱 ----------
     坐标已是 GCJ，不再纠偏。两种形态见上方 BAR_SCALE 注释。 */
  function barSquare(lon, lat, half) {
    return {
      type: 'Polygon',
      coordinates: [[
        [lon - half, lat - half], [lon + half, lat - half],
        [lon + half, lat + half], [lon - half, lat + half],
        [lon - half, lat - half]
      ]]
    };
  }

  /* 选中模式：某小区 5 根细柱并排（沿经度方向一字排开），柱高 = 维度得分。
     id = 维度序号（hover 高亮用）；capH = 最强维度柱顶的金色端帽（0 = 无端帽） */
  function dimBarFeatures(fid) {
    var app = global.__APP__;
    if (!app || !app.facMetrics) return emptyFC();
    var fm = app.facMetrics(fid, st.mode);
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!fm || !fm.dims || !o) return emptyFC();
    var n = DIM_DEF.length;
    var vals = DIM_DEF.map(function (d) {
      var v = fm.dims[d.k];
      return (v === null || v === undefined) ? 0 : v;
    });
    var maxV = Math.max.apply(null, vals);
    var sorted = vals.slice().sort(function (a, b) { return b - a; });
    var feats = DIM_DEF.map(function (d, i) {
      var v = vals[i];
      return {
        type: 'Feature',
        id: i,
        properties: {
          fid: fid, name: o.name, dim: d.k, dimName: d.n,
          score: Math.round(v * 10) / 10,
          rank: sorted.indexOf(v) + 1,
          isTop: v === maxV ? 1 : 0,
          barH: Math.max(6, v * BAR_SCALE),
          bx: o.lon + (i - (n - 1) / 2) * BAR_GAP, by: o.lat
        },
        geometry: barSquare(o.lon + (i - (n - 1) / 2) * BAR_GAP, o.lat, BAR_HALF * 0.8)
      };
    });
    return { type: 'FeatureCollection', features: feats };
  }

  /* 全区对比：20 个小区各一根柱，柱高 = 综合得分。
     id = fid；全区最高分小区柱加金色端帽 */
  function allBarFeatures() {
    var app = global.__APP__;
    if (!app || !app.facMetrics) return emptyFC();
    var scores = S.origins.map(function (o) {
      var fm = app.facMetrics(o.fid, st.mode);
      return fm ? fm.total : 0;
    });
    var maxS = Math.max.apply(null, scores);
    var feats = S.origins.map(function (o, i) {
      var score = scores[i];
      return {
        type: 'Feature',
        id: o.fid,
        properties: {
          fid: o.fid, name: o.name,
          score: Math.round(score * 10) / 10,
          isTop: score === maxS ? 1 : 0,
          barH: Math.max(12, score * BAR_SCALE),
          bx: o.lon, by: o.lat
        },
        geometry: barSquare(o.lon, o.lat, BAR_HALF)
      };
    });
    return { type: 'FeatureCollection', features: feats };
  }

  /* 柱底光环：Point 集合。选中模式整组一圈（五柱组中心），全区模式每柱一圈 */
  function barBaseFeatures() {
    var f = barFeatures();
    if (!f.features.length) return emptyFC();
    if (!st.allBars) {
      var g = f.features[0].properties;
      var cx = g.bx + (DIM_DEF.length - 1) / 2 * BAR_GAP;
      return { type: 'FeatureCollection', features: [{
        type: 'Feature', properties: { fid: g.fid },
        geometry: { type: 'Point', coordinates: [cx, g.by] }
      }] };
    }
    return {
      type: 'FeatureCollection',
      features: f.features.map(function (x) {
        return {
          type: 'Feature',
          properties: { fid: x.properties.fid },
          geometry: { type: 'Point', coordinates: [x.properties.bx, x.properties.by] }
        };
      })
    };
  }

  function barFeatures() {
    if (st.allBars && st.armed) return allBarFeatures();
    if (!st.dimBars || !st.armed || st.focus === null || st.focus === undefined) return emptyFC();
    return dimBarFeatures(st.focus);
  }

  function refreshBars() {
    if (!map3 || !map3.getSource('bars')) return;
    var f = barFeatures();
    lastBarFC = f;   /* 供悬停状态遍历（barSetStates） */
    map3.getSource('bars').setData(f);
    if (map3.getSource('barBases')) {
      map3.getSource('barBases').setData(barBaseFeatures());
    }
    var lg = document.getElementById('m3BarLegend');
    if (lg) lg.style.display = (st.armed && (st.allBars || (st.dimBars && st.focus !== null))) ? '' : 'none';
  }

  /* ---------- 选中小区信息卡（五维数值，补足"只看一根柱"的信息量） ---------- */
  function renderDimCard(fid) {
    var box = document.getElementById('m3DimCard');
    if (!box) return;
    var app = global.__APP__;
    if (fid === null || fid === undefined || !app || !app.facMetrics) {
      box.classList.remove('is-on');
      box.innerHTML = '';
      return;
    }
    var fm = app.facMetrics(fid, st.mode);
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!fm || !fm.dims || !o) { box.classList.remove('is-on'); return; }
    var rows = DIM_DEF.map(function (d) {
      var v = fm.dims[d.k];
      if (v === null || v === undefined) v = 0;
      var pct = Math.max(2, Math.min(100, v));
      return '<div class="m3-dc-row">' +
        '<span class="m3-dc-n">' + d.n + '</span>' +
        '<span class="m3-dc-bar"><i style="width:' + pct.toFixed(1) + '%"></i></span>' +
        '<b class="m3-dc-v">' + v.toFixed(1) + '</b></div>';
    }).join('');
    box.innerHTML =
      '<div class="m3-dc-head"><div><b>' + o.name + '</b>' +
      '<em>' + (st.mode === 'elder' ? '适老视角' : '标准成人') + ' · ' + fm.grade + '</em></div>' +
      '<button class="m3-dc-x" id="m3DcClose" title="收起">×</button></div>' +
      '<div class="m3-dc-total"><span>综合得分</span><b>' + fm.total.toFixed(1) + '</b>' +
      '<i>第 ' + fm.rank + ' / 20</i></div>' + rows +
      '<div class="m3-dc-foot">柱高 = 分项得分（0–100） · 点其他小区可切换</div>';
    box.classList.add('is-on');
    var x = document.getElementById('m3DcClose');
    if (x) x.addEventListener('click', function () {
      st.focus = null;
      highlight(null);
      if (map3) setRings(null);
      refreshBars();
      renderDimCard(null);
    });
  }

  function styleJSON() {
    var D = prepare();
    return {
      version: 8,
      sources: {
        sat: { type: 'raster', tileSize: 256, maxzoom: 18, tiles: TILES_SAT },
        bld: { type: 'geojson', data: D.bld },
        road: { type: 'geojson', data: D.roads },
        fac: { type: 'geojson', data: D.fac },
        origins: { type: 'geojson', data: D.origins },
        isoAll: { type: 'geojson', data: D.isoStd15 },
        isoRing: { type: 'geojson', data: emptyFC() },
        bars: { type: 'geojson', data: emptyFC() },
        barBases: { type: 'geojson', data: emptyFC() }
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#0A1522' } },
        { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-opacity': 1, 'raster-fade-duration': 260 } },

        /* 主干路：给三维场景一个位置参照，斜视时点位不会看着"飘" */
        {
          id: 'road', type: 'line', source: 'road',
          paint: {
            'line-color': '#FDE68A',
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 15, 1.2, 17, 2.4],
            'line-opacity': 0.42
          }
        },

        /* 研究区边界图层已按需求移除，后续接入矢量化后的正确图层 */

        /* 全部起点：15 分钟圈（当前人群视角） */
        {
          id: 'isoall-line', type: 'line', source: 'isoAll',
          paint: { 'line-color': '#93C5FD', 'line-width': 1, 'line-opacity': 0.34, 'line-dasharray': [2, 2] }
        },

        /* 小区/商业综合体一级的大轮廓：只铺一层贴地的薄基座 + 描边。
           这层不虚构楼栋，只表明"这片有建成区"，拔高会盖住影像。 */
        {
          id: 'bld-base', type: 'fill-extrusion', source: 'bld',
          filter: ['==', ['get', 'kind'], 'compound'],
          paint: {
            'fill-extrusion-color': '#CBD8E6',
            'fill-extrusion-height': 2,
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': 0.10
          }
        },
        {
          id: 'bld-base-edge', type: 'line', source: 'bld',
          filter: ['==', ['get', 'kind'], 'compound'],
          paint: {
            'line-color': '#E7EFF8',
            'line-width': 1,
            'line-opacity': 0.55
          }
        },
        {
          id: 'bld', type: 'fill-extrusion', source: 'bld',
          filter: ['==', ['get', 'kind'], 'tower'],
          paint: {
            'fill-extrusion-color': [
              'interpolate', ['linear'], ['get', 'h'],
              8, '#E8F0F9', 40, '#D3E0EE', 80, '#AFC4DA', 140, '#93AAC4'
            ],
            'fill-extrusion-height': ['*', ['get', 'h'], VIS_Z],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': 0.85,
            'fill-extrusion-vertical-gradient': true
          }
        },

        /* 当前起点的 5/10/15 分钟立体圈层：三层分开画，各自控制透明度，
           叠起来才是清晰的阶梯塔。15 分钟那级也做成 14 m 薄台阶，
           这样三级都有体量差（76 / 40 / 14 m），不再只剩一级贴地薄涂 */
        {
          id: 'ring-15', type: 'fill-extrusion', source: 'isoRing',
          filter: ['==', ['get', 'lvl'], 15],
          paint: {
            'fill-extrusion-color': ISO_C[15],
            'fill-extrusion-height': ISO_H[15],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': ISO_O[15],
            'fill-extrusion-vertical-gradient': true
          }
        },
        {
          id: 'ring-10', type: 'fill-extrusion', source: 'isoRing',
          filter: ['==', ['get', 'lvl'], 10],
          paint: {
            'fill-extrusion-color': ISO_C[10],
            'fill-extrusion-height': ISO_H[10],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': ISO_O[10],
            'fill-extrusion-vertical-gradient': true
          }
        },
        {
          id: 'ring-5', type: 'fill-extrusion', source: 'isoRing',
          filter: ['==', ['get', 'lvl'], 5],
          paint: {
            'fill-extrusion-color': ISO_C[5],
            'fill-extrusion-height': ISO_H[5],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': ISO_O[5],
            'fill-extrusion-vertical-gradient': true
          }
        },
        {
          id: 'ring-line', type: 'line', source: 'isoRing',
          paint: {
            'line-color': [
              'match', ['get', 'lvl'],
              5, ISO_C[5], 10, ISO_C[10], ISO_C[15]
            ],
            'line-width': 3.2, 'line-opacity': 0.95
          }
        },

        /* 得分柱：碧→青→蓝渐变（按得分插值深浅），只保留"高度"一个变量。
           选中模式下是 5 根细柱（五维），全区对比模式下是 20 根单柱。
           金色柱 = 最强维度 / 全区最高分；悬停柱换亮色带、其余柱压灰。 */
        {
          id: 'score-bar', type: 'fill-extrusion', source: 'bars',
          paint: {
            'fill-extrusion-color': ['case',
              ['==', ['get', 'isTop'], 1], BAR_C_TOP,
              ['boolean', ['feature-state', 'hover'], false], BAR_C_HOVER,
              ['boolean', ['feature-state', 'dim'], false], BAR_DIM,
              BAR_C],
            'fill-extrusion-height': ['get', 'barH'],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': 0.9,
            'fill-extrusion-vertical-gradient': true
          }
        },

        /* 柱底白色光环：给得分柱一个"立在这"的落点参照（半径放大到能从柱侧露出） */
        {
          id: 'bar-base', type: 'circle', source: 'barBases',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'],
              12, 5, 15, 10, 17, 16, 19, 24],
            'circle-color': '#FFFFFF',
            'circle-opacity': 0.28,
            'circle-stroke-color': '#FFFFFF',
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'],
              12, 1.2, 15, 2, 17, 3, 19, 4.5],
            'circle-stroke-opacity': 0.9
          }
        },

        /* 设施点位：半径按等级细调。
           之前 15 级就画到 3 px、18 级 5 px，2251 个点在商业综合体一带
           （一个商场里几十个 POI）会糊成一片色块，看着像"坐标全叠在一起"。
           实际坐标没问题（最近邻中位 23.5 m），是小圆点画太大了。 */
        {
          id: 'fac', type: 'circle', source: 'fac',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'],
              11, 1.1, 13, 1.4, 15, 1.9, 17, 2.4, 19, 3.1],
            'circle-color': FAC_MATCH,
            'circle-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.7, 15, 0.88, 18, 0.95],
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 14, 0, 16, 0.4, 19, 0.7],
            'circle-stroke-color': '#FFFFFF',
            'circle-stroke-opacity': 0.75
          }
        },

        /* 起点：画成贴地图层而不是悬浮的 HTML 图标，
           倾斜时圆点会随地面压扁，视觉上是"钉在地上"的，不会看着飘 */
        {
          id: 'origin-dot', type: 'circle', source: 'origins',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3, 15, 5.5, 18, 8.5],
            'circle-color': ['case', ['==', ['get', 'fid'], -1], '#F59E0B', '#3B82F6'],
            'circle-opacity': 0.95,
            'circle-stroke-width': 2,
            'circle-stroke-color': '#FFFFFF',
            'circle-stroke-opacity': 0.95
          }
        }
      ]
    };
  }

  /* ---------- 起点标签（只有文字，圆点已交给贴地的 circle 图层） ---------- */
  /* 三维里的小区分析弹窗：与二维同一份 popupHtml，复用一个 Popup 实例 */
  var originPopup = null;

  function openOriginPopup(fid) {
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!o || !global.__APP__ || !global.__APP__.popupHtml) return;
    if (!originPopup) {
      originPopup = new maplibregl.Popup({
        closeButton: true, closeOnClick: true,
        offset: 20, maxWidth: '280px'
      });
    }
    originPopup.setLngLat(lngLatOf(fid))
      .setHTML(global.__APP__.popupHtml(o))
      .addTo(map3);
  }

  function buildMarkers() {
    S.origins.forEach(function (o) {
      /* 起点坐标已是 GCJ-02，直接用，不再纠偏 */
      var ll = [o.lat, o.lon];
      var el = document.createElement('div');
      el.className = 'm3-pin';
      el.innerHTML = '<b>' + o.name + '</b>';
      el.title = o.community + ' · ' + o.group;
      el.addEventListener('click', function (ev) {
        ev.stopPropagation();
        pickOrigin(o.fid);      // 点同一个小区 = 收回得分柱；点别的小区 = 切换显示
      });
      new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([ll[1], ll[0]])
        .addTo(map3);
      markers[o.fid] = el;
    });

    /* 点贴地圆点也能切换起点，并弹出同样的分析框 */
    map3.on('click', 'origin-dot', function (e) {
      var fid = e.features && e.features[0] && e.features[0].properties.fid;
      if (fid !== undefined) pickOrigin(+fid);
    });
    map3.on('mouseenter', 'origin-dot', function () { map3.getCanvas().style.cursor = 'pointer'; });
    map3.on('mouseleave', 'origin-dot', function () { map3.getCanvas().style.cursor = ''; });

    /* 设施点悬停提示：复用单个 tooltip，跟随鼠标显示名称+类型 */
    bindFacTooltip();

    /* 得分立体柱：点击飞行聚焦+弹分析框，悬停显示得分摘要 */
    bindBarTip();
  }

  /* ---------- 得分柱悬停摘要（悬停柱提亮、其余柱压暗 + 排名信息） ---------- */
  var barTip = null;
  var lastBarFC = null;
  function barSetStates(activeId) {
    if (!lastBarFC) return;
    lastBarFC.features.forEach(function (x) {
      map3.setFeatureState({ source: 'bars', id: x.id }, {
        hover: x.id === activeId,
        dim: activeId !== null && x.id !== activeId
      });
    });
  }
  function bindBarTip() {
    if (barTip) return;
    var box = document.getElementById('map3d');
    barTip = document.createElement('div');
    barTip.className = 'm3-ftip';
    box.appendChild(barTip);

    map3.on('click', 'score-bar', function (e) {
      var fid = e.features && e.features[0] && e.features[0].properties.fid;
      if (fid !== undefined) pickOrigin(+fid, false);   // 点柱子只定位，不收回
    });

    map3.on('mousemove', 'score-bar', function (e) {
      if (!e.features || !e.features.length) return;
      map3.getCanvas().style.cursor = 'pointer';
      var feat = e.features[0];
      var p = feat.properties;
      barSetStates(feat.id);
      /* tooltip：维度名+分数+五维排名 / 小区名+综合分+20小区排名 */
      var detail;
      if (p.dimName) {
        detail = p.dimName + ' ' + p.score + ' 分 · 五维第 ' + p.rank +
          (p.isTop ? ' · 最强维度' : '');
      } else {
        var fm2 = global.__APP__ && global.__APP__.facMetrics(p.fid, st.mode);
        detail = '综合 ' + p.score + ' 分' + (fm2 && fm2.rank ? ' · 第 ' + fm2.rank + ' / 20' : '') +
          (p.isTop ? ' · 全区最高' : '');
      }
      barTip.innerHTML = '<b>' + p.name + '</b><span>' + detail + '</span>';
      barTip.style.display = 'block';
      var box = map3.getContainer();
      var flip = e.point.x > box.clientWidth - 260;
      barTip.style.left = flip ? (e.point.x - 14) + 'px' : (e.point.x + 14) + 'px';
      barTip.style.transform = flip ? 'translate(-100%,-100%)' : 'translate(0,-100%)';
      barTip.style.top = (e.point.y - 12) + 'px';
    });

    map3.on('mouseleave', 'score-bar', function () {
      map3.getCanvas().style.cursor = '';
      barSetStates(null);
      barTip.style.display = 'none';
    });
  }

  /* ---------- 设施点悬停 tooltip ---------- */
  var facTip = null;
  function bindFacTooltip() {
    if (facTip) return;
    var box = document.getElementById('map3d');
    facTip = document.createElement('div');
    facTip.className = 'm3-ftip';
    box.appendChild(facTip);

    map3.on('mousemove', 'fac', function (e) {
      if (!e.features || !e.features.length) return;
      map3.getCanvas().style.cursor = 'pointer';
      var p = e.features[0].properties;
      var name = p.Name || p.Cat || '';
      var cls = p.cls || p.Cat || '';
      /* 与二维 tooltip 一致：名称 · 类型 */
      facTip.innerHTML = '<b>' + name + '</b><span>' + cls + '</span>';
      facTip.style.display = 'block';
      /* 跟随鼠标。默认悬在右上方，靠近右边缘时翻到左侧，避免溢出容器 */
      var box = map3.getContainer();
      var flip = e.point.x > box.clientWidth - 260;
      facTip.style.left = flip ? (e.point.x - 14) + 'px' : (e.point.x + 14) + 'px';
      facTip.style.transform = flip ? 'translate(-100%,-100%)' : 'translate(0,-100%)';
      facTip.style.top = (e.point.y - 12) + 'px';
    });

    map3.on('mouseleave', 'fac', function () {
      map3.getCanvas().style.cursor = '';
      facTip.style.display = 'none';
    });
  }

  /* ---------- 聚焦 ---------- */
  function regionOf(fid) {
    var sets = st.mode === 'elder' ? L.iso_elder3 : L.iso_std3;
    var feats = sets.features.filter(function (f) { return f.properties.fid === fid; });
    /* 等时圈坐标已是 GCJ-02，不再纠偏 */
    return { type: 'FeatureCollection', features: feats };
  }

  function setRings(fid) {
    if (!map3 || !map3.getSource('isoRing')) return;
    map3.getSource('isoRing').setData(fid ? regionOf(fid) : emptyFC());
  }

  function refreshAllRings() {
    if (!map3 || !map3.getSource('isoAll')) return;
    map3.getSource('isoAll').setData(st.mode === 'elder' ? DATA.isoElder15 : DATA.isoStd15);
  }

  function highlight(fid) {
    Object.keys(markers).forEach(function (k) {
      markers[k].classList.toggle('is-on', +k === fid);
    });
    if (map3 && map3.getLayer('origin-dot')) {
      var sel = ['==', ['get', 'fid'], fid === undefined ? -1 : fid];
      map3.setPaintProperty('origin-dot', 'circle-color',
        ['case', sel, '#F59E0B', '#3B82F6']);
      /* 半径放大只能在同一个 zoom 插值里做（两个 interpolate 会报错），
         所以把"选中/未选中"的差值写进每个停靠点的 case 里 */
      map3.setPaintProperty('origin-dot', 'circle-radius',
        ['interpolate', ['linear'], ['zoom'],
          12, ['case', sel, 4.5, 3],
          15, ['case', sel, 8, 5.5],
          18, ['case', sel, 11, 8.5]]);
    }
    /* 得分柱已只按选中小区绘制，无需再做透明度高亮 */
  }

  /* 三维内的统一选点入口：
     - 点圆点/标签（canToggle=true）：点同一个小区且柱正亮 → 收回；点别的小区 → 切换显示
     - 点得分柱（canToggle=false）：只做定位切换，永远不收回
     注意：不能走 __APP__.setFocus（它回调 MAP3D.focus 会二次触发切换），
     只静默同步 state.focus，保证切回二维时面板口径一致。 */
  function pickOrigin(fid, canToggle) {
    if (global.__APP__ && global.__APP__.state) global.__APP__.state.focus = fid;
    if (focus(fid, true, canToggle !== false)) return;
    openOriginPopup(fid);
  }

  function focus(fid, fly, canToggle) {
    if (canToggle === undefined) canToggle = true;   // 默认允许切换；点得分柱传 false
    st.focus = st.focus === undefined ? null : st.focus;
    var barsShown = st.armed && st.dimBars && !st.allBars && st.focus !== null;
    /* 再点一次同一个小区的圆点/标签 = 收回得分柱（开/关切换） */
    if (canToggle && fly !== false && fid === st.focus && barsShown) {
      st.armed = false;
      st.toggledAt = performance.now();   // 记下收回时刻，拦住同一次点击的柱图层事件
      refreshBars();
      renderDimCard(null);
      if (originPopup) originPopup.remove();
      return true;
    }
    /* 同一次点击里圆点刚收回柱子：圆点和得分柱常在同一屏幕位置被同时命中，
       紧随其后的 score-bar 事件如果再走"点亮"分支，柱子会闪回来。
       400ms 内对同一小区的再次点亮一律视为同一次点击，直接吞掉。 */
    if (fid === st.focus && st.toggledAt && performance.now() - st.toggledAt < 400) {
      return true;
    }
    st.focus = fid;
    highlight(fid);
    /* 显式选择（三维里点小区 / 二维列表点选）→ 解锁并显示得分柱；
       程序初始化与重进三维（fly=false）保持"只出建筑白模"的初始观感 */
    if (fly !== false) {
      st.armed = true;
      if (!st.dimBars) {
        st.dimBars = true;
        var barBtn = document.getElementById('m3Bar');
        if (barBtn) barBtn.classList.add('is-on');
      }
    }
    if (map3) setRings(fid);
    refreshBars();
    renderDimCard(st.armed ? fid : null);
    /* fly !== false 时镜头飞过去：左侧列表点选小区、二维联动都会走这里 */
    if (fly !== false) flyToOrigin(fid);
    return false;
  }

  function lngLatOf(fid) {
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!o) return map3.getCenter();
    /* 起点坐标已是 GCJ-02，直接返回，不再纠偏 */
    return [o.lon, o.lat];
  }

  /* ---------- 镜头飞行聚焦 ----------
     点得分柱/圆点/小区标签时，镜头沿弧线飞到该小区上空并推近：
     zoom 提到 ≥16.2、俯仰抬到 ≥52°、方向顺带偏 28° 形成环绕感。
     飞行期间数据侧（圈层/弹窗）同步切换，落定时分析框正好在眼前。 */
  function flyToOrigin(fid) {
    if (!map3 || !built) return;
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!o) return;
    if (st.spin) setSpin(false);
    var z = Math.max(map3.getZoom(), 16.2);
    var p = Math.max(st.pitch, 52);
    var b = (map3.getBearing() + 28) % 360;
    map3.flyTo({
      center: [o.lon, o.lat],
      zoom: z, pitch: p, bearing: b,
      duration: 1500, essential: true
    });
    /* pitch/rotate 事件监听会把 st.pitch/st.bearing 追平，这里无需手动同步 */
  }

  /* ---------- 视角 ---------- */
  function fit(duration) {
    var b = new maplibregl.LngLatBounds();
    DATA.sa.features.forEach(function (f) {
      f.geometry.coordinates.forEach(function (ring) {
        ring.forEach(function (p) { b.extend(p); });
      });
    });
    map3.fitBounds(b, {
      padding: { top: 56, bottom: 46, left: 52, right: 52 },
      maxZoom: 14.2, pitch: st.pitch, bearing: st.bearing,
      duration: duration === undefined ? 700 : duration
    });
  }

  function setPitch(p) {
    st.pitch = p;
    map3.easeTo({ pitch: p, duration: 480 });
    syncHud();
  }

  function setSpin(on) {
    st.spin = on;
    cancelAnimationFrame(spinRAF);
    document.getElementById('m3Spin').classList.toggle('is-on', on);
    if (!on) return;
    var t0 = performance.now(), b0 = map3.getBearing();
    (function step(t) {
      if (!st.spin) return;
      map3.setBearing((b0 + (t - t0) * 0.0042) % 360);
      spinRAF = requestAnimationFrame(step);
    })(t0);
  }

  function rotateBy(d) {
    if (st.spin) setSpin(false);
    var b = (map3.getBearing() + d) % 360;
    map3.easeTo({ bearing: b, duration: 420 });
  }

  /* ---------- HUD ---------- */
  function syncHud() {
    var t = document.getElementById('m3PitchVal');
    if (t) t.textContent = Math.round(st.pitch) + '°';
  }

  function bindHud() {
    document.querySelectorAll('[data-m3pitch]').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('[data-m3pitch]').forEach(function (x) { x.classList.remove('is-on'); });
        b.classList.add('is-on');
        setPitch(+b.dataset.m3pitch);
      });
    });
    document.getElementById('m3Ccw').addEventListener('click', function () { rotateBy(-24); });
    document.getElementById('m3Cw').addEventListener('click', function () { rotateBy(24); });
    document.getElementById('m3Spin').addEventListener('click', function () { setSpin(!st.spin); });
    document.getElementById('m3Fit').addEventListener('click', function () {
      if (st.spin) setSpin(false);
      st.pitch = 40; st.bearing = -22;
      document.querySelectorAll('[data-m3pitch]').forEach(function (x) {
        x.classList.toggle('is-on', x.dataset.m3pitch === '40');
      });
      fit();
      syncHud();
    });
    document.getElementById('m3Bld').addEventListener('click', function () {
      st.buildings = !st.buildings;
      document.getElementById('m3Bld').classList.toggle('is-on', st.buildings);
      ['bld', 'bld-base', 'bld-base-edge'].forEach(function (id) {
        map3.setLayoutProperty(id, 'visibility', st.buildings ? 'visible' : 'none');
      });
    });
    document.getElementById('m3Rings').addEventListener('click', function () {
      st.rings = !st.rings;
      document.getElementById('m3Rings').classList.toggle('is-on', st.rings);
      ['ring-15', 'ring-10', 'ring-5', 'ring-line'].forEach(function (id) {
        map3.setLayoutProperty(id, 'visibility', st.rings ? 'visible' : 'none');
      });
    });
    document.getElementById('m3Bar').addEventListener('click', function () {
      st.dimBars = !st.dimBars;
      document.getElementById('m3Bar').classList.toggle('is-on', st.dimBars);
      if (st.dimBars) {
        st.allBars = false;
        document.getElementById('m3All').classList.remove('is-on');
      }
      refreshBars();
      renderDimCard(st.dimBars ? st.focus : null);
    });
    document.getElementById('m3All').addEventListener('click', function () {
      st.allBars = !st.allBars;
      st.armed = true;   // 点按钮本身就是显式操作
      document.getElementById('m3All').classList.toggle('is-on', st.allBars);
      if (st.allBars && !st.dimBars) {
        st.dimBars = true;
        document.getElementById('m3Bar').classList.add('is-on');
      }
      refreshBars();
      renderDimCard(st.allBars ? null : st.focus);
    });
  }

  /* ---------- 键盘视角控制 ----------
     三维激活时：← → 旋转 15°，↑ ↓ 调俯仰 ±10°（限制在 0~78°）。
     输入框聚焦时不抢键。鼠标的右键拖动 / Ctrl+左键拖动旋转由 MapLibre
     自带，load 时再强制 enable 一次，防止个别环境（触控板/内嵌预览）
     右键被浏览器菜单拦截导致"转不动"的错觉。 */
  var kbBound = false;
  function syncPitchBtns(p) {
    document.querySelectorAll('[data-m3pitch]').forEach(function (x) {
      x.classList.toggle('is-on', +x.dataset.m3pitch === Math.round(p));
    });
  }
  function bindKeyboard() {
    if (kbBound) return;
    kbBound = true;
    window.addEventListener('keydown', function (e) {
      if (!active || !built || !map3) return;
      var tag = (document.activeElement && document.activeElement.tagName) || '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
      var d = 0, p = 0;
      if (e.key === 'ArrowLeft') d = -15;
      else if (e.key === 'ArrowRight') d = 15;
      else if (e.key === 'ArrowUp') p = 10;
      else if (e.key === 'ArrowDown') p = -10;
      else return;
      e.preventDefault();
      if (st.spin) setSpin(false);
      if (d) st.bearing = (map3.getBearing() + d) % 360;
      if (p) st.pitch = Math.max(0, Math.min(78, map3.getPitch() + p));
      map3.easeTo({ bearing: st.bearing, pitch: st.pitch, duration: 320 });
      syncPitchBtns(st.pitch);
      syncHud();
    });
  }

  /* ---------- 对外接口 ---------- */
  function show(opt) {
    opt = opt || {};
    active = true;
    if (opt.mode) st.mode = opt.mode;

    var box = document.getElementById('map3d');
    box.classList.add('is-on');

    if (built) {
      map3.resize();
      /* 重进三维：默认收回得分柱，恢复"只出建筑白模"的初始观感；
         圈层与高亮仍跟随二维当前选中小区 */
      st.armed = false;
      if (opt.focus) {
        st.focus = opt.focus;
        highlight(opt.focus);
        if (map3) setRings(opt.focus);
      } else {
        refreshAllRings();
      }
      refreshBars();
      renderDimCard(null);
      return;
    }

    box.classList.add('is-loading');
    document.getElementById('map3dVeil').textContent = '正在构建三维场景…';

    map3 = new maplibregl.Map({
      container: 'map3d',
      style: styleJSON(),
      center: lngLatOf(opt.focus || S.origins[0].fid),
      zoom: 14.9,
      pitch: st.pitch,
      bearing: st.bearing,
      maxPitch: 78,
      minZoom: 11,
      maxZoom: 19,
      attributionControl: false,
      antialias: true,
      fadeDuration: 180
    });

    map3.on('load', function () {
      built = true;
      box.classList.remove('is-loading');
      ['bld', 'bld-base', 'bld-base-edge'].forEach(function (id) {
        map3.setLayoutProperty(id, 'visibility', st.buildings ? 'visible' : 'none');
      });
      buildMarkers();
      if (opt.focus) {
        st.focus = opt.focus;
        highlight(st.focus);
        setRings(st.focus);
      }
      syncHud();
      bindHud();
      bindKeyboard();     // 方向键 ←→ 旋转、↑↓ 俯仰
      map3.dragRotate.enable();          // 右键 / Ctrl+左键拖动旋转（强制开启）
      map3.touchZoomRotate.enableRotation();  // 双指旋转（触屏）
      applyFacFilter();   // 进入三维时，把二维图例的设施显隐状态带过来
      refreshBars();      // 初始只出建筑白模；点选小区后才长出得分柱
      renderDimCard(st.armed ? st.focus : null);
      global.__M3_READY__ = true;
    });

    map3.on('error', function (e) {
      /* 全量记录：非网络错误也存到 __M3ERRS__，便于排查样式/图层问题 */
      try {
        (global.__M3ERRS__ = global.__M3ERRS__ || []).push(
          (e && e.error && e.error.message) || (e && e.status) || String(e));
      } catch (x) {}
      var msg = e && e.error && e.error.message;
      if (msg && /fetch|NetworkError|Failed/i.test(msg)) {
        document.getElementById('map3dVeil').textContent = '三维底图瓦片加载失败，请检查网络';
      }
    });

    map3.on('pitch', function () { st.pitch = map3.getPitch(); syncHud(); });
    map3.on('rotate', function () { st.bearing = map3.getBearing(); });
  }

  function hide() {
    active = false;
    if (st.spin) setSpin(false);
    if (originPopup) { originPopup.remove(); }   // 切回二维时收起分析框，避免下次进入残留
    if (facTip) { facTip.style.display = 'none'; }
    if (barTip) { barTip.style.display = 'none'; }
    var dc = document.getElementById('m3DimCard');
    if (dc) dc.classList.remove('is-on');
    var box = document.getElementById('map3d');
    box.classList.remove('is-on');
  }

  function setMode(m) {
    st.mode = m;
    if (!map3 || !built) return;
    refreshAllRings();
    setRings(st.focus);
    refreshBars();          // 得分口径变了，柱高跟着重算
    renderDimCard(st.focus);
  }

  /* ---------- 设施点显隐（与二维图例/图层开关联动） ----------
     classes: 要显示的类别数组（CLS 里的 c.k）。传 null 表示全部隐藏。
     通过给 fac 图层的 filter 动态设置"匹配哪些 cls"来实现，
     这样图例里逐类开关、以及「设施」总开关，都能同步到三维。 */
  var facVisibleClasses = null;   // null = 显示全部（无 filter）
  function setFacilities(classes) {
    facVisibleClasses = classes;
    applyFacFilter();
  }

  function applyFacFilter() {
    if (!map3 || !built || !map3.getLayer('fac')) return;
    if (facVisibleClasses === null) {
      map3.setFilter('fac', null);           // 显示全部
    } else if (!facVisibleClasses.length) {
      map3.setFilter('fac', ['==', ['get', 'cls'], '__NONE__']);  // 全隐藏
    } else {
      /* 注意：['in', ...] 的第三个参数必须是表达式，普通 JS 数组会被
         MapLibre 当成表达式数组逐项解析而静默失效（getFilter 返回 undefined）。
         必须用 ['literal', [...]] 把类别数组包成字面量。 */
      map3.setFilter('fac', ['in', ['get', 'cls'], ['literal', facVisibleClasses]]);
    }
  }

  global.MAP3D = {
    show: show,
    hide: hide,
    focus: focus,
    fit: function () { if (map3) fit(); },
    resize: function () { if (map3) map3.resize(); },
    setMode: setMode,
    setFacilities: setFacilities,
    isActive: function () { return active; },
    map: function () { return map3; }
  };
})(window);

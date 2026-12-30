/* =========================================================
   定位与步行分析面板
   —— 示例点演示 / 地名·坐标定位 / 步行范围滑条
   —— 网格体检：精细网格 vs 分级网格+IDW（省配额）
   —— 体检报告：总分 / 覆盖率条形图 / 类别雷达图 / 逐类盲区率
   —— 设施可达性热力（单类别盲区）/ 原始 POI 直线检索对比 / 口径说明
   依赖：app.js（window.__APP__）、bundle.js（APP_DATA）、gcj.js（Geo）
   ========================================================= */
(function () {
  'use strict';

  var APP = window.__APP__;
  if (!APP) return;
  var map = APP.map;
  var state = APP.state;

  var DATA = window.APP_DATA;
  var LAYERS = DATA.layers;
  var S = DATA.summary;
  /* 人口底表：小区/组团户数与人口（户数 × 2.47，呈贡区七普户均） */
  var POP = DATA.population || null;
  function popD(fid) { return (POP && POP.origins[String(fid)]) || { hh: 0, pop: 0 }; }
  function perK(n, pop) { return pop ? n / pop * 1000 : 0; }
  /* 组团人均配置（处/千人）：组团级去重口径，避免分苑生活圈重叠重复计数 */
  function groupPerK(fid, mode) {
    if (!POP) return 0;
    var o = null;
    for (var i = 0; i < S.origins.length; i++) if (String(S.origins[i].fid) === String(fid)) { o = S.origins[i]; break; }
    if (!o) return 0;
    var g = (o.group || '').replace('组团', '').replace('片区', '');
    if (g.indexOf('七彩云南') === 0) g = '七彩云南第壹城';
    var hit = null;
    Object.keys(POP.groups).forEach(function (k) { if (!hit && (k.indexOf(g) === 0 || g.indexOf(k) === 0)) hit = k; });
    if (!hit) return 0;
    var gg = POP.groups[hit];
    return (mode === 'elder' ? gg.perK_elder : gg.perK_std) || 0;
  }

  /* ---------- 设施分类（与主图一致） ---------- */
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
  var MINSHENG = { '菜市场与生鲜': 1, '医疗健康': 1, '养老托幼': 1, '文体休闲': 1 };
  /* 民生型 / 消费型 两大类（用户口径 2026-10-22，与设施结构面板一致）：
     民生型 = 菜市场与生鲜 + 医疗健康 + 养老托幼 + 文体休闲
     消费型 = 生活服务 + 购物便利
     增补设施（推荐 + 手动补建）只针对六小类。 */
  var MAJOR = {
    '菜市场与生鲜': '民生型', '医疗健康': '民生型', '养老托幼': '民生型', '文体休闲': '民生型',
    '生活服务': '消费型', '购物与便利': '消费型',
    '消费型': '消费型', '交通基础设施': '民生型'      // 后两类不在增补范围内，仅为兜底
  };
  var SB6 = ['菜市场与生鲜', '医疗健康', '养老托幼', '生活服务', '购物与便利', '文体休闲'];

  /* ---------- 增补设施：双视角独立口径（2026-11-13 按检查意见重做） ----------
     底层编码仍统一用 SB6 六小类（r.cls 不变），因此方案沙盘、公平性重算、
     快照导出等既有功能完全不受影响；差异体现在四个层面：
       ① 设施类型名称  —— 同一类别在两个视角下要补的具体业态不同
       ② 类别优先级    —— 适老视角按老年刚需重排（医疗/养老助餐优先）
       ③ 选址约束      —— 适老视角要求就近（到受益小区步行距离上限）+ 点位间距
       ④ 类别配额      —— 适老视角每类至少 2 处，避免「只有类别没有位置」
     std 的 rankW=null（即全部 1）、minPerCls=1、nearMax/minSep=0，
     排序与选取结果与修改前保持一致，故标准成人视角无回归。 */
  var AUG = {
    std: {
      key: 'std', label: '标准成人视角', speed: 80,
      desc: '按 80 m/min 计算 15 分钟步行范围，以「达标率增益 × 受益人口」排序，补齐全龄通用配套。',
      types: {
        '菜市场与生鲜': '生鲜菜场 / 社区菜店',
        '医疗健康': '社区卫生服务站 / 药店',
        '养老托幼': '托育点 / 社区照护站',
        '生活服务': '便民服务点 / 维修理发',
        '购物与便利': '便利店 / 社区超市',
        '文体休闲': '社区文体活动点 / 健身点'
      },
      rankW: null,          /* 不额外加权 —— 与原版排序等价 */
      /* maxTotal 12 → 14（2026-11-23）：12 处时「一个点位同时服务 3–4 个小区」的
         密集片区会把名额吃满，孤立但缺口最深的滇池明珠一条都进不去（见 ②-b 覆盖保障）。 */
      nearMax: 0, minSep: 0, minPerCls: 1, maxPerCls: 3, maxTotal: 14
    },
    elder: {
      key: 'elder', label: '适老视角', speed: 60,
      desc: '先问「有多少老人、哪一层、要不要」，再看「够不够」：只对 720 m 适老圈内一处都没有的类型补点，'
        + '优先落在既有卫生中心 / 卫生站、文化馆、食堂、养老中心、菜场、驿站、公园、诊所与小区宅间绿地上；'
        + '有供给但走不到的不新建。',
      types: {
        '菜市场与生鲜': '社区生鲜驿站 / 助老送菜点',
        '医疗健康': '社区卫生服务站 / 巡诊点 / 适老药房',
        '养老托幼': '日间照料中心 / 老年助餐点',
        '生活服务': '助老便民服务点 / 上门服务',
        '购物与便利': '便民代购点 / 无障碍便利店',
        '文体休闲': '适老健身与休憩点 / 老年活动室'
      },
      rankW: { '医疗健康': 2.2, '养老托幼': 2.2, '菜市场与生鲜': 1.7,
               '生活服务': 1.4, '文体休闲': 1.1, '购物与便利': 1.0 },
      /* 处数不再由「每类至少 2 处」硬撑：由需求诊断的 gap 子类数决定（capOf），
         minPerCls 退为 1（至少 1 处），maxTotal 也随之收敛。
         nearMax 450 m 的由来：取 5 分钟（300 m）与 10 分钟（600 m）两个适老等时圈的
         中点，即老人步行约 7.5 分钟可到——不是拍脑袋的整数，两端都来自本项目
         Isochrone_Elder3 的实际路网阻抗（5/10/15 min = 300/600/900 m）。 */
      nearMax: 450, minSep: 120, minPerCls: 1, maxPerCls: 3, maxTotal: 8
    }
  };
  window.AUG_PROFILE = AUG;          /* 供 app.js「短板与规划」面板复用同一份口径 */
  function aug() { return state.mode === 'elder' ? AUG.elder : AUG.std; }
  function augType(cls, mkey) {
    var P = mkey ? (AUG[mkey] || AUG.std) : aug();
    return P.types[cls] || cls;
  }

  /* ==========================================================
     适老需求诊断（反向分析口径）
     ----------------------------------------------------------
     逻辑链：人（分三层）→ 每层要什么 → 应配量 → 现状够不够 → 才谈补点
     与旧口径的根本差别：
       旧 —— 从设施清单出发，六类里哪类低于中位基准就补，补完清单即完成；
       新 —— 先问「这个组团有多少老人、属于哪一层、是否真的需要」，
             需求不成立就不补；有供给但走不到，也不新建点位。
     数据性质：户数/人口/设施点位/等时圈为实测；小区级老人数与年龄分层为
     区级七普口径分摊的估算值，网页上逐一标注，不冒充实测。
     ========================================================== */
  var DEM = (window.APP_DATA && window.APP_DATA.demand) || null;
  /* 结论不是「补 / 不补」两分。有供给却走不到时，能改什么取决于这栋房子能不能动：
     fixed —— 成熟医院、社区卫生服务站、农贸市场：选址刚性、投资大、服务半径由规范
              另行规定，搬不动；能改的只有路、接驳和服务下延。
     adapt —— 小超市、文化活动站：沿街底商可置换、闲置物业可改造，调分布才成立。
     flex  —— 室外健身、助餐点、日间照料：器材与床位就地加设，属增量而非迁址。
     把 fixed 也说成「改分布」，等于建议把医院和菜场搬走——不专业，也不可实施。 */
  var DEM_MOB = {
    '菜市场': { k: 'fixed', short: '生鲜自提', fix: '生鲜自提/代购', why: '成熟农贸市场，选址与产权刚性，搬不动' },
    '基层医疗': { k: 'fixed', short: '家医巡诊点', fix: '家医巡诊点/健康小屋', why: '按 15 分钟健康圈设站，站点不迁，缺的是 5 分钟触点' },
    '医院': { k: 'fixed', short: '专线接驳', fix: '专线接驳', why: '按医院服务半径另行评估，靠车不靠走' },
    '小超市': { k: 'adapt', short: '沿街置换/引入便利店', fix: '沿街置换/引入便利店', why: '沿街底商可置换，成本低、周期短' },
    '文化': { k: 'adapt', short: '', fix: '架空层/闲置房', why: '可借架空层、闲置物业设分站' },
    '健身': { k: 'flex', short: '加设器材', fix: '加设健身器材 / 场地', why: '健身器材与场地可就地加设' },
    '助餐': { k: 'flex', short: '加设助餐点', fix: '闲置房加设助餐点', why: '可利用闲置房加设助餐点' },
    '日照': { k: 'flex', short: '加设床位', fix: '加设日间照料床位', why: '可加设日间照料床位' }
  };
  var DEM_JUDGE = {
    gap: { t: '需补点', c: '#E5484D', d: '720 m 适老圈内一处都没有，属真实空白' },
    reach: { t: '不新增', c: '#7C5CFF', d: '点位选址刚性、搬不动，改接驳与服务下延' },
    shift: { t: '调分布', c: '#F59E0B', d: '在无覆盖分苑置换沿街铺面 / 闲置物业设分点' },
    addon: { t: '苑内加设', c: '#0EA5A5', d: '低成本可移动设施，在缺覆盖分苑就近加设' },
    ok: { t: '已覆盖', c: '#11B981', d: '按自身服务层级已覆盖到位' },
    ref: { t: '参考', c: '#94A3B8', d: '不作五分钟级配置' }
  };
  var DEM_RANK = { gap: 5, reach: 4, shift: 3, addon: 2, ok: 1, ref: 0 };

  /* 各类设施的服务层级不同，不能一律拿 300 m 判覆盖：
     菜场、卫生站是 10 分钟级，医院是 15 分钟级。按自身层级累计覆盖分苑数。 */
  function lvlCov(near, lvl) {
    if (!near) return 0;
    var s = near['5'] || 0;
    if (+lvl >= 10) s += near['10'] || 0;
    if (+lvl >= 15) s += near['15'] || 0;
    return s;
  }
  /* 单类的行动类型：缺不缺看 judge，怎么改看 mob */
  function actOf(d) {
    if (d.judge === 'gap') return 'gap';
    if (d.judge === 'ref') return 'ref';
    if (d.judge === 'ok') return 'ok';
    var k = (DEM_MOB[d.code] || {}).k || 'adapt';
    return k === 'fixed' ? 'reach' : (k === 'adapt' ? 'shift' : 'addon');
  }

  function demGroupOf(fid) {
    if (!DEM) return null;
    var k = String(fid);
    for (var g in DEM.groups) if (DEM.groups[g].fids.indexOf(k) >= 0) return DEM.groups[g];
    return null;
  }
  /* 八类设施 → 六小类聚合（沙盘、评分仍按六类跑，口径不外泄） */
  function demAgg(g) {
    if (!DEM || !g) return null;
    var out = {};
    (DEM.meta.types || []).forEach(function (t) {
      var d = g.types[t.code];
      if (!d) return;
      var a = out[t.cls];
      if (!a) a = out[t.cls] = { cls: t.cls, items: [], need: 0, should: 0, n15: 0,
                                 cov5: 0, circles: g.circles, js: [] };
      a.items.push(d);
      a.js.push(d.judge);
      a.need = Math.max(a.need, d.need);
      a.should += d.should;
      a.n15 += d.n15;
      a.cov5 = Math.max(a.cov5, d.cov5);
    });
    Object.keys(out).forEach(function (k) {
      var a = out[k], j = a.js;
      a.judge = j.indexOf('gap') >= 0 ? 'gap'
        : j.indexOf('spread') >= 0 ? 'spread'
          : (j.every(function (x) { return x === 'ref'; }) ? 'ref' : 'ok');
      /* 需要新建点位的具体条目（gap 子项），点位数就按它算 */
      a.gapItems = a.items.filter(function (d) { return d.judge === 'gap' && d.should > 0; });
      /* 行级行动类型：取行内最紧急的子项。卫生服务站（补服务）与医院（参考）
         并在一行时，整行按「不新增」呈现，而不是把医院也算进改分布。 */
      a.act = a.items.reduce(function (best, d) {
        var x = actOf(d);
        return DEM_RANK[x] > DEM_RANK[best] ? x : best;
      }, 'ref');
      /* 只有一个分苑时，「调分布」无从谈起——没有第二个苑可以挪。
         这类组团改判为「苑内加设」，动作才是可执行的。 */
      if (a.act === 'shift' && (g.circles || 1) <= 1) a.act = 'addon';
      /* 覆盖口径按行内「最弱非参考子项」自身层级取，否则医院的无覆盖会把
         卫生服务站的「15 分钟全覆盖」压成 0/7 */
      var live = a.items.filter(function (d) { return d.judge !== 'ref'; });
      if (!live.length) live = a.items;
      a.lvl = Math.min.apply(null, live.map(function (d) { return +d.lvl || 5; }));
      a.cov = live.reduce(function (w, d) {
        if (!w) return d;
        return lvlCov(d.near, d.lvl) < lvlCov(w.near, w.lvl) ? d : w;
      }, null).near || {};
      /* 这一行若含 fixed 子项，行动要落到「补什么服务」，而不是「搬走」 */
      a.fix = a.items.filter(function (d) {
        return (DEM_MOB[d.code] || {}).k === 'fixed';
      }).map(function (d) { return DEM_MOB[d.code].fix; });
      if (!a.fix.length) {
        a.fix = a.items.map(function (d) {
          return (DEM_MOB[d.code] || {}).fix;
        }).filter(Boolean);
      }
    });
    return out;
  }
  /* 某小区所属组团的真实缺口（只列 gap），供补点引擎当闸门用。
     返回 null 表示「不启用闸门」（标准视角 / 无数据 → 沿用原逻辑）。 */
  function demGate(fid, mode) {
    if (mode !== 'elder' || !DEM) return null;
    var gg = demGroupOf(fid);
    var agg = demAgg(gg);
    if (!agg) return null;
    var out = [];
    Object.keys(agg).forEach(function (c) {
      var a = agg[c];
      if (a.judge !== 'gap') return;
      out.push({ cls: c, cap: Math.max(1, Math.min(2, a.gapItems.length)),
                 items: a.gapItems.map(function (d) { return d.name; }),
                 codes: a.gapItems.map(function (d) { return d.code; }),
                 need: a.need,
                 /* 组团名要跟着走到卡片上：推荐列表是多个小区的合并方案，
                    只写「293 位老人」读者无法判断这是谁的老人 */
                 group: gg ? gg.group : '',
                 /* 数字必须落到「子项」而不是六小类合计：
                    养老托幼里食堂有 1 处、日照 0 处，合计会被读成「有 1 处还要补」。
                    这里只累加判 gap 的那几个子项，与卡片上写的缺口一一对应。 */
                 should: a.gapItems.reduce(function (s, d) { return s + (d.should || 0); }, 0),
                 n15: a.gapItems.reduce(function (s, d) { return s + (d.n15 || 0); }, 0) });
    });
    return out;
  }

  /* —— 需求诊断面板 —— */
  function demandPanelHTML() {
    var box = $('lpDemand');
    if (!box) return;
    if (!DEM) { box.innerHTML = ''; return; }
    var fid = state.focus;
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!o) {
      box.innerHTML = '<div class="dm-empty">先在地图上选一个小区，这里会按该组团的老人结构给出需求诊断</div>';
      return;
    }
    var g = demGroupOf(o.fid);
    if (!g) { box.innerHTML = ''; return; }
    var isElder = state.mode === 'elder';
    /* 这张表按 60 m/min 与 60 岁以上人口测算，只在适老视角下成立。
       标准视角下若照样展示，会出现「标准视角也要补日间照料」的误读，因此收成一句提示。 */
    if (!isElder) {
      box.innerHTML =
        '<div class="dm-hd"><b>适老需求诊断</b><em>仅在适老视角下适用</em></div>' +
        '<div class="dm-pop dm-off">按 <b>60 m/min</b> 步速与 <b>60 岁以上人口</b>测算，' +
        '回答「这个组团的老人到底缺什么、该不该补」。<br>当前是<b>标准成人视角</b>，此表不适用。' +
        '<button class="lp-mini" id="dmToElder">切到适老视角</button></div>';
      var eb = $('dmToElder');
      if (eb) eb.onclick = function () {
        var b = document.querySelector('.seg-btn[data-mode="elder"]');
        if (b) b.click();
      };
      return;
    }
    var agg = demAgg(g);
    var M = DEM.meta;

    /* ① 人：三层人群，带比例与人数 */
    var coh = M.cohort.map(function (c) {
      var n = c.k === 'self' ? g.self : (c.k === 'semi' ? g.semi : g.frail);
      var col = c.k === 'self' ? '#22C55E' : (c.k === 'semi' ? '#F59E0B' : '#E5484D');
      return '<i style="width:' + (c.share * 100).toFixed(1) + '%;background:' + col + '" ' +
        'title="' + c.name + ' ' + n + ' 人"></i>';
    }).join('');
    var popBar =
      '<div class="dm-pop">' +
        '<div class="dm-pt"><b>' + g.e60 + '</b> 位 60 岁以上老人' +
          '<em>占 ' + (g.pop ? (g.e60 / g.pop * 100).toFixed(1) : '—') + '%</em></div>' +
        '<div class="dm-bar">' + coh + '</div>' +
        '<div class="dm-leg">' + M.cohort.map(function (c) {
          var n = c.k === 'self' ? g.self : (c.k === 'semi' ? g.semi : g.frail);
          var col = c.k === 'self' ? '#22C55E' : (c.k === 'semi' ? '#F59E0B' : '#E5484D');
          return '<span><i style="background:' + col + '"></i>' + c.name.replace(/（.*/, '') +
            ' <b>' + n + '</b></span>';
        }).join('') + '</div>' +
        '<div class="dm-src"><b>估算值</b>：' + g.hh + ' 户 × 2.47 人/户 = ' + g.pop +
          ' 人，再乘呈贡区七普 60+ 占比 8.27%。小区级年龄结构未公开，非普查数。</div>' +
      '</div>';

    /* ② 需求配对：这一层人，究竟要什么 */
    var needRows = M.cohort.map(function (c) {
      var col = c.k === 'self' ? '#22C55E' : (c.k === 'semi' ? '#F59E0B' : '#E5484D');
      return '<div class="dm-nr"><span style="color:' + col + '">' + c.name.replace(/（.*/, '') + '</span>' +
        '<em>' + (c.lvl === '—' ? '送上门' : c.lvl + ' 分钟级') + '</em>' +
        '<p>' + c.need + '</p></div>';
    }).join('');

    /* ③ 缺口表：应配 / 实有 / 三档覆盖 / 行动 */
    var rows = Object.keys(agg).map(function (c) { return agg[c]; });
    rows.sort(function (a, b) {
      return (DEM_RANK[b.act] - DEM_RANK[a.act]) || (b.should - a.should);
    });
    var mainRows = rows.filter(function (a) { return a.judge !== 'ref'; });
    var refRows = rows.filter(function (a) { return a.judge === 'ref'; });
    function rowHTML(a) {
      var J = DEM_JUDGE[a.act] || DEM_JUDGE[a.judge], m = clsMeta(a.cls);
      var N = a.circles || 1;
      var c5 = (a.cov['5'] || 0), c10 = c5 + (a.cov['10'] || 0), c15 = c10 + (a.cov['15'] || 0);
      var covLvl = lvlCov(a.cov, a.lvl);
      /* 三档覆盖代替单一的「300 m 覆盖」：卫生站 5 分钟 0/7 却 15 分钟 7/7，
         只报 300 m 会把它读成「一处都没有」，从而误判成该搬走重设 */
      var covSpan =
        '<span class="dm-cov">' +
          '<i>5′</i><b class="' + (c5 === 0 ? 'zero' : '') + '">' + c5 + '</b>' +
          '<i>10′</i><b class="' + (c10 === 0 ? 'zero' : '') + '">' + c10 + '</b>' +
          '<i>15′</i><b class="' + (c15 < N ? 'bad' : 'okcur') + '">' + c15 + '</b>' +
        '</span>';
      /* 行动必须逐子项给，不能合成一句：
         文化活动站（5′ 0/7、15′ 4/7）与室外健身（5′ 6/7）同属一行，
         合成「在缺的 7 苑调分布」会把只差 1 苑的健身也说成要大动。 */
      var acts = a.items.map(function (d) {
        var mb = DEM_MOB[d.code] || {};
        var n5 = d.near ? (d.near['5'] || 0) : 0;
        var n10 = n5 + (d.near ? (d.near['10'] || 0) : 0);
        var n15 = n10 + (d.near ? (d.near['15'] || 0) : 0);
        var cv = lvlCov(d.near, d.lvl);
        /* 全覆盖发生在哪一档要说准：菜场 10′ 就全覆盖了，写成「15′ 全覆盖」
           会让读者以为要走近 15 分钟 */
        var full = n5 >= N ? '5′' : (n10 >= N ? '10′' : (n15 >= N ? '15′' : ''));
        /* 只有 1 个分苑时没有「分苑」这个概念：写成「缺 1 苑」会让人以为还有别的苑 */
        var one = N <= 1;
        var t;
        if (d.judge === 'ref') {
          t = '另按 15′ 服务半径评估，不设固定站';
        } else if (d.judge === 'gap') {
          /* 0 处也要按可调性给路子：健身器材塞不进「闲置房布点」，助餐点也不该说成房产 */
          t = '现 0 处 → ' + (mb.k === 'flex' ? (mb.short || '就地加设')
            : mb.k === 'fixed' ? '依托周边补服务' : '闲置房/架空层布点');
        } else if (d.judge === 'ok') {
          /* 达标不等于一个苑都不缺：健身 5′ 6/7 属达标，但差的这一个苑仍要补器材 */
          t = cv >= N
            ? (one ? '本组团 ' + d.lvl + '′ 内可达' : d.lvl + '′ 全覆盖，已满足')
            : d.lvl + '′ 覆盖 ' + cv + '/' + N + ' → 缺 ' + (N - cv) + ' 苑' + (mb.short || '加设');
        } else if (mb.k === 'fixed') {
          t = (one ? '本组团 ' + d.lvl + '′ 内无覆盖' : (full ? d.lvl + '′ ' + cv + '/' + N : '15′ ' + n15 + '/' + N)) +
            ' → 点位不迁，补' + (mb.short || mb.fix);
        } else {
          /* adapt / flex：能换址或能加设，缺几个苑就说几个苑 */
          var head = one ? ('本组团 ' + d.lvl + '′ 内无覆盖')
            : (full ? d.lvl + '′ 覆盖 ' + cv + '/' + N : '15′ 仅 ' + n15 + '/' + N);
          var miss = one ? 0 : (full ? N - cv : N - n15);
          var what = mb.k === 'adapt'
            ? (mb.short ? mb.short : (one ? '加设分点' : '设分站')) : (mb.short || '就地加设');
          t = head + (miss > 0 ? ' → 缺 ' + miss + ' 苑' : ' → ') + what;
        }
        /* 行动行上的名称用短名：全名「社区卫生服务站」会把后面的话挤断行 */
        var nm = d.name.split(' / ')[0].replace(/^社区/, '')
          .replace('活动站', '站').replace('日间照料', '日照').replace('室外健身', '健身');
        return { nm: nm, t: t, ok: d.judge === 'ok' };
      });
      /* 已满足的子项不占行动行；两项行动一字不差时合并（食堂与日照都是「现 0 处、应配 1 处」） */
      var merged = [];
      /* 整行都达标就不写行动行；只要行内还有缺口，达标子项也要交代它还差哪一苑 */
      var allOk = acts.every(function (x) { return x.ok; });
      if (!allOk) acts.forEach(function (x) {
        var hit = merged.filter(function (y) { return y.t === x.t; })[0];
        if (hit) { hit.nm += ' / ' + x.nm; hit.n++; } else merged.push({ nm: x.nm, t: x.t, n: 1 });
      });
      /* 只覆盖部分子项时才标名称：食堂+日照两条合并成一条，前缀是废话还占半行 */
      var actHtml = merged.map(function (x) {
        return '<div class="dm-r3">' +
          (x.n < a.items.length ? '<b>' + x.nm + '</b> ' : '') + x.t + '</div>';
      }).join('');
      /* 左栏只有 250 px，五列并排会把列名挤成竖排。
         改为三行：设施名+判定 / 应配·圈内·三档覆盖·人数 / 行动（可多行）。 */
      return '<div class="dm-tr" title="' + a.items.map(function (d) {
          var mb = DEM_MOB[d.code];
          return d.name + '：' + d.why + (mb ? '（' + mb.why + '）' : '');
        }).join('；') + '">' +
        '<div class="dm-r1"><i style="background:' + m.c + '"></i>' +
          '<b>' + a.items.map(function (d) {
            /* 同一六小类里各项要分开标：食堂有 1 处、日照 0 处，
               整行写「需补点」会让人以为两个都缺 */
            return d.name.split(' / ')[0] + (d.n15 === 0 ? '<sup class="z">0</sup>' : '');
          }).join(' + ') + '</b>' +
          '<em class="dm-tj" style="color:' + J.c + ';background:' + J.c + '14">' + J.t + '</em></div>' +
        '<div class="dm-r2">' +
          '<span>应配 <b>' + (a.should || '—') + '</b></span>' +
          '<span>720m <b' + (a.n15 === 0 ? ' class="zero"' : '') + '>' + a.n15 + '</b> 处</span>' +
          covSpan +
          '<span class="dm-needn">' + a.need + '人</span></div>' +
        actHtml +
        '</div>';
    }
    var gapN = mainRows.filter(function (a) { return a.act === 'gap'; });
    var reachN = mainRows.filter(function (a) { return a.act === 'reach'; });
    var shiftN = mainRows.filter(function (a) { return a.act === 'shift'; });
    var addonN = mainRows.filter(function (a) { return a.act === 'addon'; });
    var okN = mainRows.filter(function (a) { return a.act === 'ok'; });
    var table =
      '<div class="dm-tb">' +
        mainRows.map(rowHTML).join('') +
        (refRows.length ? '<div class="dm-ref">' + refRows.map(function (a) {
          return a.items[0].name + '：' + a.items[0].why;
        }).join('；') + '</div>' : '') +
      '</div>';

    /* ④ 结论分条：补点 / 补服务 / 调分布 / 加设，四件事分开说。
       一整段话在 250 px 栏里读不动，逐条一行更清楚。
       名称按「子项」收集而不是按行：文化站与健身同一行，结论里要各归各的
       （文化站调分布、健身加设器材），按行取会把两项都算进调分布。 */
    var bucket = { gap: [], reach: [], shift: [], addon: [], ok: [] };
    mainRows.forEach(function (a) {
      a.items.forEach(function (d) {
        var k = actOf(d);
        var cir = a.circles || 1;
        if (k === 'shift' && cir <= 1) k = 'addon';
        /* 达标但还差几苑的（健身 5′ 6/7），归「加设」而不是「已覆盖」，
           否则结论说已覆盖、表格却说缺 1 苑 */
        if (k === 'ok' && lvlCov(d.near, d.lvl) < cir) k = 'addon';
        if (!bucket[k]) return;
        var nm = d.name.split(' / ')[0].replace(/^社区/, '');
        if (bucket[k].indexOf(nm) < 0) bucket[k].push(nm);
      });
      /* 医院是参考项，但它在「卫生服务站 + 医院」这一行里，结论必须带上，
         否则表里写了医院、结论里只提卫生服务站，会被读成漏了一个 */
      if (a.act === 'reach') a.items.forEach(function (d) {
        if (actOf(d) !== 'ref') return;
        var nm = d.name.split(' / ')[0].replace(/^社区/, '');
        if (bucket.reach.indexOf(nm) < 0) bucket.reach.push(nm);
      });
    });
    /* 搬不动的只能补服务：把各类的具体动作列出来，结论才不是空话 */
    var reachFix = [];
    reachN.forEach(function (a) {
      a.items.forEach(function (d) {
        if (actOf(d) === 'gap' || actOf(d) === 'ok') return;
        var mb = DEM_MOB[d.code] || {};
        var f = mb.short || mb.fix;
        if (f && reachFix.indexOf(f) < 0) reachFix.push(f);
      });
    });
    var concl;
    if (!bucket.gap.length && !bucket.reach.length && !bucket.shift.length && !bucket.addon.length) {
      concl = '<b>本组团六类供给均覆盖到位，不安排增补。</b>' +
        '成熟社区无需再靠新建解决问题，把运维做好比加点位更有效。';
    } else {
      var parts = [];
      if (bucket.gap.length) {
        parts.push('<b>需补点</b> ' + bucket.gap.join('、') + '——720 m 内 0 处，属<b>真实空白</b>');
      }
      if (bucket.reach.length) {
        parts.push('<b>不新增点位</b> ' + bucket.reach.join('、') +
          '——<b>选址刚性、搬不动</b>，不做重分布，改「' + reachFix.join(' · ') + '」');
      }
      if (bucket.shift.length) {
        parts.push('<b>调分布</b> ' + bucket.shift.join('、') +
          '——在缺覆盖分苑沿街置换 / 闲置房设点，<b>不新建大设施</b>');
      }
      if (bucket.addon.length) {
        parts.push('<b>苑内加设</b> ' + bucket.addon.join('、') + '——就地加设，不新增独立用地');
      }
      if (bucket.ok.length) {
        parts.push('<b>已覆盖</b> ' + bucket.ok.join('、') + '，按自身服务层级已满足');
      }
      concl = parts.join('<br>');
      if (M.noDemand && M.noDemand['生活服务']) {
        concl += '<br><span class="dm-no">生活服务（维修理发）不纳入适老增补：' +
          M.noDemand['生活服务'] + '。</span>';
      }
    }

    box.innerHTML =
      '<div class="dm-hd"><b>适老需求诊断</b><em>' + g.group + ' · ' + g.circles + ' 个分苑</em></div>' +
      '<div class="dm-step"><i>1</i> 有多少老人</div>' + popBar +
      '<div class="dm-step"><i>2</i> 这一层人要什么</div>' +
      '<div class="dm-need">' + needRows + '</div>' +
      '<div class="dm-step"><i>3</i> 现状够不够<span style="font-weight:400;font-size:8.6px;color:var(--ink-4)">（按各类服务层级判定）</span></div>' +
      /* 720 m 不是随手定的阈值：说清它怎么来，否则「老人 15 分钟只走 720 m」会被误读 */
      '<div class="dm-scale"><b>720 m 怎么来的</b>：老人步速 <b>60 m/min</b>，15 分钟理论步行 <b>900 m</b>；' +
      '按真实路网生成等时圈后形状不规则，按面积折算成等效圆，20 个起点的中位半径即 <b>720 m</b>' +
      '（区间 291–787 m）。它是<b>面积等效尺度</b>，不是「老人只能走 720 m」。</div>' + table +
      '<div class="dm-lg">5′/10′/15′ = ' + g.circles + ' 个分苑中，步行到最近一处分别落在 5、10、15 分钟内的个数（累计）。' +
      '菜场、卫生站按 10 分钟级、医院按 15 分钟级判定，不拿 5 分钟一刀切。' +
      '<b>能不能「改分布」看房子能不能动</b>：医院、菜场、卫生站搬不走，只能补服务与接驳；沿街底商、闲置房才谈调分布。</div>' +
      '<div class="dm-concl">' + concl + '</div>';
  }
  function renderDemand() {
    try {
      demandPanelHTML();
      var b = $('lpSbOpt');
      if (b) {
        b.textContent = (state.mode === 'elder' && DEM)
          ? '◎ 按需求扫描补点位置（优先真实载体）'
          : '◎ 推荐补点位置（含可落地性评分）';
      }
    } catch (e) { /* 诊断面板失败不影响主流程 */ }
  }

  function clsMeta(k) {
    for (var i = 0; i < CLS.length; i++) if (CLS[i].k === k) return CLS[i];
    return { k: k, c: '#64748B', short: k };
  }

  /* 六小类 → 具体设施类型。适老视角有 demGap 提供缺口类型，
     标准视角没有，只能用这张表把「这张卡在补哪一类」翻译成设施类型，
     否则像「文化馆补照护站」会被错标成 A 本职（它只是有闲置空间，属改造）。 */
  var CLS2CODE = {
    '菜市场与生鲜': ['菜市场'],
    '医疗健康': ['基层医疗'],
    '养老托幼': ['日照', '助餐'],
    '文体休闲': ['文化', '健身'],
    '购物与便利': ['小超市'],
    '生活服务': ['小超市', '助餐']
  };

  /* 载体等级按「本点位补哪一项」判，不按整栋楼判：
     卫生服务站补基层医疗是本职（A 本职），补日间照料才是加挂牌子（B 改造）。
     一个点位若同时补得动两项，取较高的一档，具体补了哪项由「本点位补」那行说明。 */
  function tierOf(r) {
    var c = r && r.carrier;
    if (!c) return 'B';
    var t = c.tiers || {};
    var allowed = CLS2CODE[r.cls] || null;
    var codes = (r.fitCodes && r.fitCodes.length) ? r.fitCodes : (c.codes || []);
    if (!(r.fitCodes && r.fitCodes.length) && allowed) {
      var hitC = codes.filter(function (k) { return allowed.indexOf(k) >= 0; });
      if (hitC.length) codes = hitC;
    }
    var hit = null;
    codes.forEach(function (k) {
      if (t[k] === 'A') hit = 'A';
      else if (!hit && t[k]) hit = 'B';
    });
    return hit || c.tier || 'B';
  }
  function majorOf(k) { return MAJOR[k] || '民生型'; }
  var DETOUR = 1.35;          // 路网绕行系数（直线→路网近似）
  var IDW_TH = [0.15, 0.85];  // 边界灰区阈值：区间内补算真值

  /* ---------- 小工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove('is-on'); }, 2400);
  }
  var M_LAT = 110540;
  function mPerLng(lat) { return 111320 * Math.cos(lat * Math.PI / 180); }
  function speed() { return state.mode === 'elder' ? 60 : 80; }
  function isoKey() { return state.mode === 'elder' ? 'iso_elder3' : 'iso_std3'; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp01(x) { return Math.max(0, Math.min(1, x)); }

  /* ---------- 设施 POI（GCJ-02） ---------- */
  var facByCls = {}, facMeta = [];
  (function () {
    var fc = Geo.transformGeoJSON(LAYERS.facilities, Geo.wgs2gcj);
    fc.features.forEach(function (f) {
      var c = f.geometry.coordinates;
      var rec = { lat: c[1], lng: c[0], name: f.properties.Name || f.properties.Cat || '设施', cls: f.properties.cls };
      facMeta.push(rec);
      (facByCls[rec.cls] = facByCls[rec.cls] || []).push(rec);
    });
  })();

  /* ---------- 分时可达：营业时间索引（data/hours.json，_build/fetch_hours.py 生成） ---------- */
  var HOURS = (DATA && DATA.hours) || null;
  var HOURS_IDX = {};
  if (HOURS && HOURS.items) {
    Object.keys(HOURS.items).forEach(function (k) { HOURS_IDX[normName(k)] = HOURS.items[k]; });
  }
  var TIME = { on: false, h: 12 };     // on=false → 全天口径（不做时段过滤）
  function normName(s) {
    return String(s || '').replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();
  }
  /* 纯函数：某设施在某小时是否营业。无数据/未匹配 → 按常规营业（true），口径在模块说明如实标注 */
  function openAt(rec, hour) {
    var h = HOURS_IDX[normName(rec.name)];
    if (!h) return true;
    if (h.open24) return true;
    var segs = h.segs || [];
    if (!segs.length) return true;
    var m = hour * 60;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      /* 跨天段（如 22:00-02:00 解析为 [1320,1560]）：凌晨小时用 m+1440 再测一次 */
      if ((m >= s[0] && m < s[1]) || (m + 1440 >= s[0] && m + 1440 < s[1])) return true;
    }
    return false;
  }
  function isOpenRec(rec) { return !TIME.on || openAt(rec, TIME.h); }

  /* ---------- 方案沙盘：补建 / 停用 / 调整位置 / 功能叠加（不动基线数据） ---------- */
  var SCN = { add: [], off: [], move: [], func: [] };   // move: 搬迁记录；func: 功能叠加记录
  var facByClsLive = null, facMetaLive = null;
  function rebuildLive() {
    facByClsLive = {}; facMetaLive = [];
    CLS.forEach(function (c) { facByClsLive[c.k] = []; });
    facMeta.forEach(function (r) {
      if (!r._off && !r._moved && isOpenRec(r) && facByClsLive[r.cls]) { facByClsLive[r.cls].push(r); facMetaLive.push(r); }
    });
    SCN.add.forEach(function (r) {
      if (isOpenRec(r) && facByClsLive[r.cls]) { facByClsLive[r.cls].push(r); facMetaLive.push(r); }
    });
    SCN.move.forEach(function (mv) {                    // 搬迁：原址已排除，新址按同类计入
      if (isOpenRec(mv) && facByClsLive[mv.cls]) { facByClsLive[mv.cls].push(mv); facMetaLive.push(mv); }
    });
    facMetaLive.slice().forEach(function (r) {          // 功能叠加：同一设施额外计入一个类别（一点多能）
      if (r._extraCls && facByClsLive[r._extraCls]) facByClsLive[r._extraCls].push(r);
    });
  }
  rebuildLive();

  /* =======================================================
     真实路网可达：OSM 路网步行图 + 多源 Dijkstra 洪泛
     —— 剔除高速/快速路及匝道；节点按 ~1m 容差合并；
     —— 设施按最近路网节点接入（上限 300m），采样格接入上限 150m；
     —— 类别可达性 = 以该类全部设施节点为多源、限长 Rnet 洪泛，
        采样格若 dist[节点] + 接入距离 ≤ Rnet 即记 1。
     ======================================================= */
  var NET = null, NET_FAILED = false;

  function ensureNet() {
    if (NET) return NET;
    if (NET_FAILED) return null;
    try {
      var fc = Geo.transformGeoJSON(LAYERS.roads, Geo.wgs2gcj);   // 统一到 GCJ-02，与设施/底图一致
      var nlat = [], nlng = [], adj = [], keyIdx = {};
      function getNode(lat, lng) {
        var k = Math.round(lat * 1e5) + '_' + Math.round(lng * 1e5);
        var idx = keyIdx[k];
        if (idx === undefined) { idx = nlat.length; keyIdx[k] = idx; nlat.push(lat); nlng.push(lng); adj.push([]); }
        return idx;
      }
      function edge(a, b) {
        var dy = (nlat[b] - nlat[a]) * M_LAT, dx = (nlng[b] - nlng[a]) * mPerLng(nlat[a]);
        var w = Math.sqrt(dx * dx + dy * dy);
        if (w <= 0 || w > 400) return;
        adj[a].push([b, w]); adj[b].push([a, w]);
      }
      var SKIP = /motorway|trunk|construction|proposed|raceway|busway|platform/i;
      fc.features.forEach(function (f) {
        var pr = f.properties || {};
        if (SKIP.test(pr.highway || '')) return;
        /* 口径对齐 ArcGIS 侧 Walkable 字段（foot=no / access=no 不可步行）。
           当前 roads.geojson 导出时未携带这两个字段，此处为防御性判断，
           未来重导路网带上字段即可自动生效。 */
        if (pr.foot === 'no' || pr.access === 'no') return;
        var g = f.geometry;
        var lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        lines.forEach(function (line) {
          for (var i = 1; i < line.length; i++) {
            edge(getNode(line[i - 1][1], line[i - 1][0]), getNode(line[i][1], line[i][0]));
          }
        });
      });
      if (nlat.length < 10) throw new Error('路网数据不足');
      var BS = 0.003, hash = {};
      for (var i = 0; i < nlat.length; i++) {
        var bk = Math.floor(nlat[i] / BS) + '_' + Math.floor(nlng[i] / BS);
        (hash[bk] = hash[bk] || []).push(i);
      }
      NET = { n: nlat.length, nlat: nlat, nlng: nlng, adj: adj, hash: hash, BS: BS };
      facMeta.forEach(function (rec) {
        var sp = snapNode(rec.lat, rec.lng, 300);
        rec.net = sp || { idx: -1, d: Infinity };
      });
      toast('路网索引已构建：' + NET.n + ' 节点');
      return NET;
    } catch (e) {
      NET_FAILED = true;
      toast('路网索引构建失败，已回退距离近似口径');
      return null;
    }
  }

  function snapNode(lat, lng, maxD) {
    if (!NET) return null;
    var mLon = mPerLng(lat), best = -1, bd = maxD * maxD;
    var br = Math.floor(lat / NET.BS), bc = Math.floor(lng / NET.BS);
    for (var dr = -1; dr <= 1; dr++) {
      for (var dc = -1; dc <= 1; dc++) {
        var bkt = NET.hash[(br + dr) + '_' + (bc + dc)];
        if (!bkt) continue;
        for (var i = 0; i < bkt.length; i++) {
          var idx = bkt[i];
          var dy = (NET.nlat[idx] - lat) * M_LAT, dx = (NET.nlng[idx] - lng) * mLon;
          var d2 = dx * dx + dy * dy;
          if (d2 < bd) { bd = d2; best = idx; }
        }
      }
    }
    return best < 0 ? null : { idx: best, d: Math.sqrt(bd) };
  }

  /* 二叉堆多源 Dijkstra，dist 预分配已填 Infinity；传 prev（Int32Array 填 -1）可回溯路径 */
  function dijkstra(sources, limit, dist, prev) {
    var h = [], hn = 0;
    function push(d, idx) {
      var i = hn++; h[i] = [d, idx];
      while (i > 0) { var p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; var t = h[p]; h[p] = h[i]; h[i] = t; i = p; }
    }
    function pop() {
      var top = h[0]; h[0] = h[--hn];
      var i = 0;
      for (;;) {
        var l = 2 * i + 1, r = l + 1, m = i;
        if (l < hn && h[l][0] < h[m][0]) m = l;
        if (r < hn && h[r][0] < h[m][0]) m = r;
        if (m === i) break;
        var t = h[m]; h[m] = h[i]; h[i] = t; i = m;
      }
      return top;
    }
    sources.forEach(function (s) {
      if (s.idx >= 0 && s.d < limit) { dist[s.idx] = s.d; push(s.d, s.idx); }
    });
    while (hn > 0) {
      var top = pop(), d = top[0], u = top[1];
      if (d > dist[u] + 1e-9) continue;
      var es = NET.adj[u];
      for (var i = 0; i < es.length; i++) {
        var v = es[i][0], nd = d + es[i][1];
        if (nd < dist[v] && nd <= limit) { dist[v] = nd; if (prev) prev[v] = u; push(nd, v); }
      }
    }
  }

  function floodsFrom(byCls, Rnet) {
    return CLS.map(function (c) {
      var dist = new Float64Array(NET.n).fill(Infinity);
      var src = (byCls[c.k] || []).map(function (rec) { return rec.net; })
        .filter(function (x) { return x && x.idx >= 0 && x.d < Rnet; });
      dijkstra(src, Rnet, dist);
      return dist;
    });
  }
  function buildFloods(Rnet) { return floodsFrom(facByClsLive, Rnet); }

  /* =======================================================
     等时圈插值（5/10/15 分钟路网等时圈 → 任意分钟）
     ======================================================= */
  /* =======================================================
     等时圈几何（严格贴合"我们自己分析出的等时圈"）
     ---------------------------------------------------------
     数据结构（iso_std3 / iso_elder3）：
       三级「环带」数据，properties = {fid, lvl, from, to}
         lvl=5  → 0~5min 带；lvl=10 → 5~10min 带；lvl=15 → 10~15min 带
       每个 feature 的「外环」= 该档的累计外边界（洞 = 更内层累计范围）
     数据结构（iso_std15 / iso_elder15）：
       0~15min 累计盘，properties = {fid, lvl:15, name} —— 权威的 15 分钟边界

     ⚠ 关键：15min 必须用 iso_std15 的原始几何。
       iso_std3[lvl15] 的外环是被抽稀过的版本（点数 79~520 不一），
       抽稀把凹口线性连接 → 面积偏大 0.8%，凹口处向外鼓，
       直接拿它当 15 分钟边界会再次出现「圈外多一圈」。

     历史坑（已修）：
       旧实现用「极坐标重建」——按方位角排序顶点再线性插值半径，
       隐含"等时圈是星形"的假设，而真实路网等时圈有深凹口 / 飞地 / 多瓣，
       凹口被填平 → 重建面积远大于真实（惠景园 5min 达 2.43 倍）。
       现在 5/10/15 直接使用真实几何，中间档位才做插值，
       且插值结果一律裁剪进真实轮廓内部，保证不会外鼓。
     ======================================================= */
  function ringLL(ring) {
    /* GeoJSON [lng,lat] → Leaflet [lat,lng] */
    var out = new Array(ring.length);
    for (var i = 0; i < ring.length; i++) out[i] = [ring[i][1], ring[i][0]];
    return out;
  }
  function outerRingsLL(geom) {
    /* 取几何的所有多边形外环（丢弃洞 → 累计范围），返回 [lat,lng] 环数组 */
    var out = [];
    if (!geom) return out;
    if (geom.type === 'Polygon') out.push(ringLL(geom.coordinates[0]));
    else if (geom.type === 'MultiPolygon') {
      for (var i = 0; i < geom.coordinates.length; i++) out.push(ringLL(geom.coordinates[i][0]));
    }
    return out;
  }
  function findIsoFeature(fc, fid, lvl) {
    if (!fc) return null;
    for (var i = 0; i < fc.features.length; i++) {
      var f = fc.features[i];
      if (f.properties.fid === fid && (lvl === null || f.properties.lvl === lvl)) return f;
    }
    return null;
  }
  /* 某 fid 在 minutes 档位的真实累计外轮廓（多部件全保留，洞已填充） */
  function trueOutline(fid, minutes) {
    var f = null;
    if (minutes >= 15) {
      var fc15 = LAYERS[state.mode === 'elder' ? 'iso_elder15' : 'iso_std15'];
      f = findIsoFeature(fc15, fid, null);
    } else {
      f = findIsoFeature(LAYERS[isoKey()], fid, minutes);
    }
    return f ? outerRingsLL(f.geometry) : [];
  }
  function pointInAnyRing(la, ln, rings) {
    for (var i = 0; i < rings.length; i++) if (pointInRing(la, ln, rings[i])) return true;
    return false;
  }
  /* 沿方向 ang，从 anchor 出发仍在轮廓内的最远距离（米）。
     语义 = 「首次离开轮廓的距离」：真实等时圈是多瓣非凸的，射线可能先穿出凹口、
     再进入另一瓣；可达范围取首次离开才正确，不能取"最远的内部点"。 */
  function rayFarInside(rings, anchor, ang) {
    if (!rings.length) return 0;
    var clat = anchor[0], clng = anchor[1];
    var mLon = mPerLng(clat);
    var dx = Math.cos(ang), dy = Math.sin(ang);
    var ts = [];
    for (var r = 0; r < rings.length; r++) {
      var ring = rings[r], n = ring.length;
      for (var i = 0; i < n; i++) {
        var a = ring[i], b = ring[(i + 1) % n];
        var ax = (a[1] - clng) * mLon, ay = (a[0] - clat) * M_LAT;
        var bx = (b[1] - clng) * mLon, by = (b[0] - clat) * M_LAT;
        var ex = bx - ax, ey = by - ay;
        var den = dx * ey - dy * ex;
        if (den > -1e-9 && den < 1e-9) continue;
        var t = (ax * ey - ay * ex) / den;
        var u = (ax * dy - ay * dx) / den;
        if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) ts.push(t);
      }
    }
    if (!ts.length) return 0;
    ts.sort(function (x, y) { return x - y; });
    var uniq = [ts[0]];
    for (var k = 1; k < ts.length; k++) if (ts[k] - uniq[uniq.length - 1] > 1e-6) uniq.push(ts[k]);
    var prev = 0;
    for (var m = 0; m < uniq.length; m++) {
      var mid = (prev + uniq[m]) / 2;
      var la = clat + mid * dy / M_LAT, ln = clng + mid * dx / mLon;
      if (!pointInAnyRing(la, ln, rings)) return prev;  /* 首个外部区间 → 首次离开点 */
      prev = uniq[m];
    }
    return prev;
  }
  /* 轮廓的代表锚点：小区起点优先；若起点落在轮廓外（如惠景园源点偏移达 300m），
     退化为轮廓的面积加权质心，保证径向函数有定义。 */
  function contourAnchor(rings, clat, clng) {
    if (pointInAnyRing(clat, clng, rings)) return [clat, clng];
    var A = 0, cx = 0, cy = 0;
    for (var r = 0; r < rings.length; r++) {
      var ring = rings[r];
      for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        var f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
        A += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f;
      }
    }
    A *= 0.5;
    if (Math.abs(A) < 1e-15) return [clat, clng];
    /* 面积加权质心，注意返回顺序为 [lat, lng]（与 pointInRing 约定一致） */
    return [cx / (6 * A), cy / (6 * A)];
  }
  /* 轮廓相对锚点的最大半径（米），用于归一化 */
  function contourMaxR(rings, anchor) {
    var mLon = mPerLng(anchor[0]), mx = 0;
    for (var r = 0; r < rings.length; r++) {
      var ring = rings[r];
      for (var i = 0; i < ring.length; i++) {
        var dx = (ring[i][1] - anchor[1]) * mLon, dy = (ring[i][0] - anchor[0]) * M_LAT;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d > mx) mx = d;
      }
    }
    return mx;
  }
  /* 把轮廓外的顶点投影回轮廓内（沿 anchor→顶点方向线性采样，保证严格贴合） */
  function projectInto(rings, anchor, pt) {
    var la = pt[0], ln = pt[1];
    if (pointInAnyRing(la, ln, rings)) return pt;
    var STEPS = 120, last = null;
    for (var s = 0; s <= STEPS; s++) {
      var t = s / STEPS;
      var la2 = anchor[0] + (la - anchor[0]) * t, ln2 = anchor[1] + (ln - anchor[1]) * t;
      if (pointInAnyRing(la2, ln2, rings)) last = [la2, ln2];
    }
    return last || anchor;
  }
  /* 当前中心对应的等时圈几何。
     5 / 10 / 15 分钟：直接返回真实几何（严格贴合，零重建误差）
     中间档位：在相邻两档真实轮廓之间做径向插值 —— 用「首次离开距离」作为径向函数，
               再把结果逐点投影回高阶轮廓内，保证绝不外鼓。 */
  function interpolatedRange(fid, minutes) {
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!o) return null;
    var clat = o.lat, clng = o.lon, mLon = mPerLng(clat);
    if (minutes === 5 || minutes === 10 || minutes === 15) {
      var rings = trueOutline(fid, minutes);
      if (!rings.length) return null;
      var rMax = 0;
      for (var i = 0; i < rings.length; i++) {
        for (var j = 0; j < rings[i].length; j++) {
          var c = rings[i][j];
          var ddx = (c[1] - clng) * mLon, ddy = (c[0] - clat) * M_LAT;
          var d = Math.sqrt(ddx * ddx + ddy * ddy);
          if (d > rMax) rMax = d;
        }
      }
      return { rings: rings, ring: rings[0], rMax: rMax, clat: clat, clng: clng, exact: true };
    }
    /* 中间档位：夹在 [5,10,15] 之间的真实档位之间插值 */
    var lo = minutes < 5 ? 5 : (minutes < 10 ? 5 : 10);
    var hi = minutes < 5 ? 5 : (minutes < 10 ? 10 : 15);
    var ringsLo = trueOutline(fid, lo), ringsHi = trueOutline(fid, hi);
    if (!ringsLo.length || !ringsHi.length) return null;
    var ancLo = contourAnchor(ringsLo, clat, clng);
    var ancHi = contourAnchor(ringsHi, clat, clng);
    var N = 180, out = [], rMax = 0;
    for (var k = 0; k < N; k++) {
      var ang = k / N * Math.PI * 2;
      var rHi = rayFarInside(ringsHi, ancHi, ang);
      var rLo = rayFarInside(ringsLo, ancLo, ang);
      var r;
      if (minutes < 5) {
        r = rHi * minutes / 5;                       /* 0~5min：按比例内缩 */
      } else if (minutes < 10) {
        r = lerp(rLo, rHi, (minutes - 5) / 5);
      } else {
        r = lerp(rLo, rHi, (minutes - 10) / 5);
      }
      if (r > rHi) r = rHi;                          /* 不得超过高阶轮廓的首次离开距离 */
      var pt = [ancHi[0] + r * Math.sin(ang) / M_LAT, ancHi[1] + r * Math.cos(ang) / mLon];
      pt = projectInto(ringsHi, ancHi, pt);          /* 投影回高阶轮廓内 */
      var ddx2 = (pt[1] - clng) * mLon, ddy2 = (pt[0] - clat) * M_LAT;
      var dd = Math.sqrt(ddx2 * ddx2 + ddy2 * ddy2);
      if (dd > rMax) rMax = dd;
      out.push(pt);
    }
    return { rings: [out], ring: out, rMax: rMax, clat: clat, clng: clng, exact: false };
  }
  function pointInRing(la, ln, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var yi = ring[i][0], xi = ring[i][1], yj = ring[j][0], xj = ring[j][1];
      if (((yi > la) !== (yj > la)) && (ln < (xj - xi) * (la - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  /* =======================================================
     面板状态
     ======================================================= */
  var center = null;
  var gridOn = false;
  var picking = false;
  var A = null;             // 最近一次体检结果（analysis）

  var sampleSel = $('lpSample'), nameInput = $('lpName'), coordInput = $('lpCoord'), csSel = $('lpCs');
  var resultsBox = $('lpResults'), centerInfo = $('lpCenter');
  var timeInput = $('lpTime'), tVal = $('lpTVal');
  var gridSel = $('lpGridSize'), strategySel = $('lpStrategy'), shadeSel = $('lpShade'), catSel = $('lpCat'), netSel = $('lpNet');
  var runBtn = $('lpRun'), pickBtn = $('lpPick');
  var reportBox = $('lpReport'), legendBox = $('lpLegend');
  var poiRSel = $('lpPoiR'), poiCnts = $('lpPoiCnts'), poiNote = $('lpPoiNote'), poiList = $('lpPoiList');

  var rangeLayer = L.layerGroup().addTo(map);
  /* 橙色步行范围边界单独成层，便于通过上方 chips 开关显示/隐藏 */
  var walkLayer = L.layerGroup().addTo(map);
  var walkVisible = true;
  var detourLayer = L.layerGroup();
  var gridLayer = L.layerGroup();
  var pinMarker = null;

  /* 类别下拉 */
  catSel.innerHTML = '<option value="all">综合（全部类别加权）</option>' +
    CLS.map(function (c) { return '<option value="' + c.k + '">' + c.short + '盲区</option>'; }).join('');

  /* 示例点下拉 */
  var byCommunity = {};
  S.origins.forEach(function (o) { (byCommunity[o.community] = byCommunity[o.community] || []).push(o); });
  sampleSel.innerHTML = '<option value="">— 选择示例点快速演示 —</option>' +
    Object.keys(byCommunity).map(function (c) {
      return '<optgroup label="' + c + '">' + byCommunity[c].map(function (o) {
        return '<option value="' + o.fid + '">' + o.name + '</option>';
      }).join('') + '</optgroup>';
    }).join('');

  function fmtLL(lat, lng) { return lng.toFixed(6) + ', ' + lat.toFixed(6); }

  function updateCenterInfo() {
    if (!centerInfo) return;
    if (!center) { centerInfo.innerHTML = '当前中心：—'; return; }
    var v = speed(), t = +timeInput.value;
    var tag = center.type === 'origin' ? '示例点' : (center.name === '图上点选中心' ? '图上点选' : '自定义');
    /* 左上「坐标系」下拉：切换当前中心坐标的显示口径（内部统一按 GCJ-02 存储） */
    var cs = csSel ? csSel.value : 'gcj';
    var coordLine;
    if (cs === 'wgs') {
      var w = Geo.gcj2wgs(center.lat, center.lng);
      coordLine = 'WGS-84　' + fmtLL(w[0], w[1]);
    } else if (cs === 'bd') {
      var b2 = Geo.gcj2bd(center.lat, center.lng);
      coordLine = 'BD-09　' + fmtLL(b2[0], b2[1]);
    } else {
      coordLine = 'GCJ-02　' + fmtLL(center.lat, center.lng);
    }
    centerInfo.innerHTML = '当前中心 <b>（' + tag + '）</b> ' + center.name +
      '<br>' + coordLine +
      '<br>步行 ' + t + ' 分钟 × ' + v + ' m/min ≈ ' + Math.round(v * t / 100) / 10 + ' km';
    if (typeof renderTimeUI === 'function') renderTimeUI();   // 中心点变更 → 24h 剖面跟随重算
  }

  function setPin(lat, lng, label) {
    if (pinMarker) map.removeLayer(pinMarker);
    pinMarker = L.marker([lat, lng], {
      icon: L.divIcon({ className: '', iconSize: [18, 26], iconAnchor: [9, 26], html: '<div class="lp-pin"><i></i></div>' }),
      zIndexOffset: 500
    }).addTo(map);
    pinMarker.bindTooltip(label || '自定义中心', { className: 'ftip', direction: 'top', offset: [0, -8] });
  }

  /* =======================================================
     步行范围圈（滑条联动）
     ======================================================= */
  function redrawRange() {
    rangeLayer.clearLayers();
    walkLayer.clearLayers();
    detourLayer.clearLayers();
    if (!center) return;
    var t = +timeInput.value, v = speed();
    /* 5 / 10 / 15 分钟底色带（参考「一刻钟」色带样式）——直接用真实等时圈几何 */
    [[15, '#3B82F6'], [10, '#EAB308'], [5, '#22C55E']].forEach(function (b) {
      var tipB = b[0] + ' 分钟生活圈（' + v + ' m/min' +
        (center.type === 'origin' ? ' · 路网等时圈实测边界' : ' · 同心圆示意') + '）';
      if (center.type === 'origin') {
        var rb = interpolatedRange(center.fid, b[0]);
        if (rb) {
          rb.rings.forEach(function (rg) {
            rangeLayer.addLayer(L.polygon(rg, {
              color: b[1], weight: 1, opacity: .55,
              fill: true, fillColor: b[1], fillOpacity: .05
            }).bindTooltip(tipB, { className: 'ftip', sticky: true }));
          });
        }
      } else {
        rangeLayer.addLayer(L.circle([center.lat, center.lng], {
          radius: v * b[0], color: b[1], weight: 1, opacity: .55,
          fill: true, fillColor: b[1], fillOpacity: .05
        }).bindTooltip(tipB, { className: 'ftip', sticky: true }));
      }
    });
    var tip = '步行范围 ' + t + ' 分钟（' + v + ' m/min' +
      (center.type === 'origin' ? ' · 路网等时圈' + (t > 15 ? '外推' : '') + '边界' : ' · 直线缓冲近似') + '）';
    if (center.type === 'origin') {
      var r = interpolatedRange(center.fid, t);
      if (!r) return;
      r.rings.forEach(function (rg) {
        walkLayer.addLayer(L.polygon(rg, {
          color: '#F97316', weight: 2.2, dashArray: '8 5', opacity: .95,
          fill: true, fillColor: '#F97316', fillOpacity: .07
        }).bindTooltip(tip, { className: 'ftip', sticky: true }));
      });
    } else {
      walkLayer.addLayer(L.circle([center.lat, center.lng], {
        radius: v * t, color: '#F97316', weight: 2.2, dashArray: '8 5', opacity: .95,
        fill: true, fillColor: '#F97316', fillOpacity: .07
      }).bindTooltip(tip, { className: 'ftip', sticky: true }));
    }
  }
  /* 橙色步行范围边界的显示开关（由 app.js 的图层 chips 调用） */
  function setWalkVisible(on) {
    walkVisible = !!on;
    if (walkVisible) walkLayer.addTo(map); else map.removeLayer(walkLayer);
  }
  window.__setWalkVisible = setWalkVisible;

  /* =======================================================
     体检分析引擎
     ======================================================= */
  /* 单点可达性：每类设施在触达半径 Rnet 内出现即记 1 */
  function reachAt(lat, lng, Rnet) {
    var mLon = mPerLng(lat), out = new Array(CLS.length);
    for (var ci = 0; ci < CLS.length; ci++) {
      var arr = facByClsLive[CLS[ci].k] || [], hit = 0, r2 = Rnet * Rnet;
      for (var i = 0; i < arr.length; i++) {
        var dy = (arr[i].lat - lat) * M_LAT;
        if (dy > Rnet || dy < -Rnet) continue;
        var dx = (arr[i].lng - lng) * mLon;
        if (dx > Rnet || dx < -Rnet) continue;
        if (dx * dx + dy * dy <= r2) { hit = 1; break; }
      }
      out[ci] = hit;
    }
    return out;
  }
  function scoreOf(vals) {
    var sw = 0, s = 0;
    for (var i = 0; i < CLS.length; i++) {
      var w = MINSHENG[CLS[i].k] ? 1.5 : 1;
      sw += w; s += w * vals[i];
    }
    return s / sw * 100;
  }

  function computeAnalysis() {
    if (!center) { toast('请先设定中心点'); return null; }
    var t = +timeInput.value, v = speed();
    /* 半径口径（2026-11-22 统一）：
       v×t 本身是「沿路实际走多少米」——15 分钟 × 60 m/min = 900 m 路网步行距离，
       与项目预计算的等时圈阻抗完全同口径（Isochrone_Elder15 = 900 m 路网阻抗）。
       旧实现把它再 ÷1.35 当作路网半径，等于把迂回系数算了两次，
       导致同一「15 分钟适老圈」在等时圈模块是 900 m、在推荐引擎里只有 667 m。
       绕行系数 1.35 只用于「距离近似」模式：把路网步行距离折成等效直线半径。 */
    var R = v * t;                 // 真实路网口径：最短步行距离上限
    var Rnet = R;                  // 沿路网判可达
    var Rstraight = R / DETOUR;    // 直线近似口径：等效直线半径
    var half = R * 1.2;
    var cell = +gridSel.value;
    var clat = center.lat, clng = center.lng;
    var dLat = cell / M_LAT, dLng0 = cell / mPerLng(clat);
    var nC = Math.max(1, Math.ceil(2 * half / cell)), nR = Math.max(1, Math.ceil(2 * half / cell));
    if (nC * nR > 6000) { toast('采样区 ' + (nC * nR) + ' 格过密，请调大网格值'); return null; }

    var strategy = strategySel.value;

    /* 可达口径：真实路网 / 距离近似 */
    var useNet = netSel.value === 'net' && !!ensureNet();
    var floods = null;
    if (useNet) floods = buildFloods(Rnet);
    var ZERO8 = [0, 0, 0, 0, 0, 0, 0, 0];

    function evalCell(idx, lat, lng) {
      if (!useNet) return reachAt(lat, lng, Rstraight);
      var sp = snapNode(lat, lng, 150);
      if (!sp) return ZERO8;                       // 周边无路网接入 → 全类盲区
      var out = new Array(CLS.length);
      for (var i = 0; i < CLS.length; i++) out[i] = (floods[i][sp.idx] + sp.d <= Rnet) ? 1 : 0;
      return out;
    }

    var reach = {};   // k -> Float array nC*nR（0/1 或 IDW 连续值）
    CLS.forEach(function (c) { reach[c.k] = new Float32Array(nC * nR); });
    var cellScore = new Float32Array(nC * nR);
    var realCount = 0, idwCount = 0;

    var lat0 = clat - half / M_LAT, lng0 = clng - half / mPerLng(clat);

    if (strategy === 'fine') {
      for (var r = 0; r < nR; r++) {
        for (var c = 0; c < nC; c++) {
          var ll = [lat0 + (r + .5) * dLat, lng0 + (c + .5) * dLng0];
          var rc = evalCell(r * nC + c, ll[0], ll[1]);
          realCount++;
          for (var ci = 0; ci < CLS.length; ci++) reach[CLS[ci].k][r * nC + c] = rc[ci];
          cellScore[r * nC + c] = scoreOf(rc);
        }
      }
    } else {
      /* 分级网格 + IDW：粗节点步长 3 格，其余格插值，灰区补算真值 */
      var STEP = 3;
      var nRN = Math.ceil(nR / STEP), nCN = Math.ceil(nC / STEP);
      var node = {};   // k -> Float32Array(nRN*nCN)
      CLS.forEach(function (c) { node[c.k] = new Float32Array(nRN * nCN); });
      for (var a = 0; a < nRN; a++) {
        for (var b = 0; b < nCN; b++) {
          var rr = Math.min(a * STEP, nR - 1), cc = Math.min(b * STEP, nC - 1);
          var lln = [lat0 + (rr + .5) * dLat, lng0 + (cc + .5) * dLng0];
          var rcn = evalCell(rr * nC + cc, lln[0], lln[1]);
          realCount++;
          for (var k = 0; k < CLS.length; k++) node[CLS[k].k][a * nCN + b] = rcn[k];
        }
      }
      for (var r2 = 0; r2 < nR; r2++) {
        for (var c2 = 0; c2 < nC; c2++) {
          var a1 = Math.min(Math.floor(r2 / STEP), nRN - 1), b1 = Math.min(Math.floor(c2 / STEP), nCN - 1);
          var a2 = Math.min(a1 + 1, nRN - 1), b2 = Math.min(b1 + 1, nCN - 1);
          var fr = (r2 - a1 * STEP) / STEP, fc2 = (c2 - b1 * STEP) / STEP;
          var vals = new Array(CLS.length);
          for (var ki = 0; ki < CLS.length; ki++) {
            var kk = CLS[ki].k;
            var nd = node[kk];
            if (a1 === a2 && b1 === b2) { vals[ki] = nd[a1 * nCN + b1]; continue; }
            var sw = 0, sv = 0;
            var nodes = [[a1, b1], [a1, b2], [a2, b1], [a2, b2]];
            for (var ni = 0; ni < 4; ni++) {
              var dr = (nodes[ni][0] * STEP - r2), dc = (nodes[ni][1] * STEP - c2);
              var w = 1 / (dr * dr + dc * dc + 1e-4);
              sw += w; sv += w * nd[nodes[ni][0] * nCN + nodes[ni][1]];
            }
            var val = sv / sw;
            if (val > IDW_TH[0] && val < IDW_TH[1]) {
              /* 边界灰区：补算真值 */
              var llg = [lat0 + (r2 + .5) * dLat, lng0 + (c2 + .5) * dLng0];
              var tmp = evalCell(r2 * nC + c2, llg[0], llg[1]);
              val = tmp[ki]; realCount++;
            } else idwCount++;
            vals[ki] = val;
          }
          for (var k2 = 0; k2 < CLS.length; k2++) reach[CLS[k2].k][r2 * nC + c2] = vals[k2];
          cellScore[r2 * nC + c2] = scoreOf(vals);
        }
      }
    }

    /* 报告统计 */
    var nCells = nR * nC;
    var cover = new Array(CLS.length);
    for (var ci2 = 0; ci2 < CLS.length; ci2++) {
      var arr2 = reach[CLS[ci2].k], sum = 0;
      for (var i2 = 0; i2 < nCells; i2++) sum += arr2[i2];
      cover[ci2] = sum / nCells;
    }
    var total = 0, sw2 = 0;
    for (var ci3 = 0; ci3 < CLS.length; ci3++) {
      var w2 = MINSHENG[CLS[ci3].k] ? 1.5 : 1;
      total += w2 * cover[ci3] * 100; sw2 += w2;
    }
    total /= sw2;

    /* 圈内设施：以当前中心步行圈为准 */
    var inRingFn, ring = null;
    if (center.type === 'origin') {
      ring = interpolatedRange(center.fid, t);
      inRingFn = ring
        ? function (la, ln) { return pointInAnyRing(la, ln, ring.rings); }
        : function () { return false; };
    } else {
      inRingFn = function (la, ln) {
        var dx = (ln - clng) * mPerLng(clat), dy = (la - clat) * M_LAT;
        return dx * dx + dy * dy <= R * R;
      };
    }
    var inCnt = new Array(CLS.length);
    for (var ci4 = 0; ci4 < CLS.length; ci4++) {
      var cnt = 0, fa = facByClsLive[CLS[ci4].k] || [];
      for (var i3 = 0; i3 < fa.length; i3++) if (inRingFn(fa[i3].lat, fa[i3].lng)) cnt++;
      inCnt[ci4] = cnt;
    }
    var inAll = inCnt.reduce(function (x, y) { return x + y; }, 0);
    var straight = 0, mLon2 = mPerLng(clat);
    for (var i4 = 0; i4 < facMetaLive.length; i4++) {
      var dy2 = (facMetaLive[i4].lat - clat) * M_LAT, dx2 = (facMetaLive[i4].lng - clng) * mLon2;
      if (dx2 * dx2 + dy2 * dy2 <= R * R) straight++;
    }
    var blindCells = 0;
    for (var i5 = 0; i5 < nCells; i5++) {
      for (var ci5 = 0; ci5 < CLS.length; ci5++) blindCells += (reach[CLS[ci5].k][i5] < .5 ? 1 : 0);
    }

    /* 路网口径下：从中心沿路网实际可达的设施总数 */
    var netAll = straight, netUsed = useNet;
    if (useNet) {
      var spc = snapNode(clat, clng, 300);
      if (spc) {
        var dctr = new Float64Array(NET.n).fill(Infinity);
        dijkstra([{ idx: spc.idx, d: spc.d }], Rnet, dctr);
        netAll = 0;
        for (var fi = 0; fi < facMetaLive.length; fi++) {
          var fn = facMetaLive[fi].net;
          if (fn && fn.idx >= 0 && dctr[fn.idx] + fn.d <= Rnet) netAll++;
        }
      } else {
        netUsed = false;                          // 中心无法接入路网，回退直线口径
        toast('中心点周边 300 m 无路网，路网口径已回退直线近似');
      }
    }

    /* 伪覆盖识别：直线落在圈内、沿路网却超出触达半径 ——「看得见、走不到」 */
    var pseudoList = [], pseudoCount = 0;
    if (useNet && spc && dctr) {
      for (var pj = 0; pj < facMetaLive.length; pj++) {
        var fm = facMetaLive[pj];
        var dys = (fm.lat - clat) * M_LAT, dxs = (fm.lng - clng) * mLon2;
        var ds = Math.sqrt(dxs * dxs + dys * dys);
        if (ds > R) continue;
        var dn = (fm.net && fm.net.idx >= 0 && dctr[fm.net.idx] < Infinity)
          ? dctr[fm.net.idx] + fm.net.d          // 节点洪泛距离 + 接入距离，与「路网可达」同口径
          : Infinity;
        if (dn <= Rnet) continue;                       // 真可达
        pseudoCount++;
        pseudoList.push({ name: fm.name, cls: fm.cls, lat: fm.lat, lng: fm.lng, ds: Math.round(ds) });
      }
      pseudoList.sort(function (a, b) { return a.ds - b.ds; });   // 直线越近越典型
      if (pseudoList.length > 60) pseudoList.length = 60;          // 报告只列最近 60 条
    }

    return {
      nC: nC, nR: nR, nCells: nCells, cell: cell, strategy: strategy,
      lat0: lat0, lng0: lng0, dLat: dLat, dLng: dLng0,
      clat: clat, clng: clng, R: R, Rnet: Rnet,
      reach: reach, cellScore: cellScore,
      cover: cover, total: total, inCnt: inCnt, inAll: inAll,
      straight: straight, blindCells: blindCells,
      realCount: realCount, idwCount: idwCount,
      net: netUsed, netAll: netAll, pseudoList: pseudoList, pseudoCount: pseudoCount,
      centerName: center.name, t: t, v: v
    };
  }

  /* =======================================================
     网格绘制（time / access 两种着色）
     ======================================================= */
  function heatColor(frac) {
    var stops = [[0, '#DC2626'], [.25, '#F97316'], [.5, '#EAB308'], [.75, '#84CC16'], [1, '#16A34A']];
    var f = clamp01(frac);
    for (var i = 0; i < stops.length - 1; i++) {
      if (f <= stops[i + 1][0]) {
        var tt = (f - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
        return mix(stops[i][1], stops[i + 1][1], tt);
      }
    }
    return stops[stops.length - 1][1];
  }
  function mix(h1, h2, t) {
    function p(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
    var a = p(h1), b = p(h2);
    return 'rgb(' + Math.round(lerp(a[0], b[0], t)) + ',' + Math.round(lerp(a[1], b[1], t)) + ',' + Math.round(lerp(a[2], b[2], t)) + ')';
  }
  function timeColor(x) {
    return x < .2 ? '#DC2626' : x < .4 ? '#F97316' : x < .6 ? '#EAB308' : x < .8 ? '#22C55E' : '#3B82F6';
  }
  function barColor(v) { return v >= 90 ? '#16A34A' : v >= 60 ? '#F59E0B' : '#E5484D'; }

  function drawGrid() {
    gridLayer.clearLayers();
    if (!gridOn || !center) return;
    var t = +timeInput.value, v = speed();
    var shade = shadeSel.value, cat = catSel.value;

    if (shade === 'time') {
      var r = center.type === 'origin' ? interpolatedRange(center.fid, t) : null;
      if (!r && center.type === 'origin') return;
      var bounds, contains, rMax;
      if (r) {
        bounds = L.latLngBounds([]);
        r.rings.forEach(function (rg) { bounds.extend(L.polygon(rg).getBounds()); });
        contains = function (la, ln) { return pointInAnyRing(la, ln, r.rings); };
        rMax = r.rMax;
      } else {
        var R = v * t;
        bounds = L.latLngBounds(
          [center.lat - R / M_LAT, center.lng - R / mPerLng(center.lat)],
          [center.lat + R / M_LAT, center.lng + R / mPerLng(center.lat)]);
        contains = function (la, ln) {
          var dx = (ln - center.lng) * mPerLng(center.lat), dy = (la - center.lat) * M_LAT;
          return dx * dx + dy * dy <= R * R;
        };
        rMax = R;
      }
      var s = +gridSel.value, dLat = s / M_LAT, dLng = s / mPerLng((bounds.getSouth() + bounds.getNorth()) / 2);
      var n = 0;
      for (var la = bounds.getSouth(); la < bounds.getNorth(); la += dLat) {
        for (var ln = bounds.getWest(); ln < bounds.getEast(); ln += dLng) {
          var cla = la + dLat / 2, cln = ln + dLng / 2;
          if (!contains(cla, cln)) continue;
          n++;
          var dx = (cln - center.lng) * mPerLng(center.lat), dy = (cla - center.lat) * M_LAT;
          var dist = Math.sqrt(dx * dx + dy * dy);
          gridLayer.addLayer(L.rectangle([[la, ln], [la + dLat, ln + dLng]], {
            color: '#FFFFFF', weight: .6, opacity: .22,
            fillColor: timeColor(dist / rMax), fillOpacity: .24
          }).bindTooltip('距中心步行约 ' + Math.round(dist / v) + ' 分钟', { className: 'ftip', sticky: true }));
        }
      }
      return;
    }

    /* ---- 设施可达性热力 ---- */
    if (!A) { A = computeAnalysis(); if (!A) return; }
    var isAll = cat === 'all', catIdx = -1;
    if (!isAll) for (var i = 0; i < CLS.length; i++) if (CLS[i].k === cat) catIdx = i;
    var tag = A.strategy === 'fine' ? '精细评估' : 'IDW插值（灰区已补算）';
    for (var rr = 0; rr < A.nR; rr++) {
      for (var cc = 0; cc < A.nC; cc++) {
        var idx = rr * A.nC + cc;
        var la0 = A.lat0 + rr * A.dLat, ln0 = A.lng0 + cc * A.dLng;
        var fill, op = .24, tipTxt;
        if (isAll) {
          var sc = A.cellScore[idx];
          fill = heatColor(sc / 100);
          tipTxt = '综合可达性 ' + Math.round(sc) + ' 分 · ' + tag;
        } else {
          var val = A.reach[cat][idx];
          var blind = val < .5;
          fill = blind ? '#DC2626' : '#22C55E';
          op = blind ? .32 : .22;
          tipTxt = CLS[catIdx].short + (blind ? '：盲区' : '：已覆盖') + ' · ' + tag;
        }
        gridLayer.addLayer(L.rectangle([[la0, ln0], [la0 + A.dLat, ln0 + A.dLng]], {
          color: '#FFFFFF', weight: .6, opacity: .22,
          fillColor: fill, fillOpacity: op
        }).bindTooltip(tipTxt, { className: 'ftip', sticky: true }));
      }
    }
  }

  function invalidateAnalysis() { A = null; }

  function runCheckup() {
    gridOn = true;
    gridLayer.addTo(map);
    runBtn.textContent = '清除网格';
    runBtn.classList.add('is-on');
    if (shadeSel.value === 'access') {
      A = computeAnalysis();
      if (!A) { clearGrid(); return; }
      renderReport(A);
      saveHistoryFromRep(A);
      toast('体检完成：' + A.nCells + ' 个采样点（' +
        (A.strategy === 'fine' ? '精细' : '省配额 IDW') +
        (A.net ? ' · 真实路网' : ' · 距离近似') + '）');
    } else {
      renderReport(A || computeAnalysis() || null);
      toast('已生成步行时间网格');
    }
    drawGrid();
  }

  function clearGrid() {
    gridOn = false;
    map.removeLayer(gridLayer);
    gridLayer.clearLayers();
    runBtn.textContent = '开始体检';
    runBtn.classList.remove('is-on');
  }

  /* =======================================================
     伪覆盖绕行演示：红线=直线，蓝线=沿真实路网
     ======================================================= */
  function showDetour(p, from, limit) {
    var src = from || center;          // from：自定义起点（如「最近设施查询」里的小区出入口）
    if (!src) { toast('请先设定中心点'); return; }
    if (!ensureNet()) { toast('路网未就绪，无法演示'); return; }
    limit = limit || 2400;
    var sc = snapNode(src.lat, src.lng, 300);
    var fc = snapNode(p.lat, p.lng, 300);
    if (!sc || !fc) { toast('该设施或中心无法接入路网'); return; }
    var dist = new Float64Array(NET.n).fill(Infinity);
    var prev = new Int32Array(NET.n).fill(-1);
    dijkstra([{ idx: sc.idx, d: sc.d }], limit, dist, prev);
    if (dist[fc.idx] >= limit) { toast('沿路网 ' + (limit / 1000).toFixed(1) + ' km 内走不到该设施'); return; }
    /* 回溯节点链 */
    var chain = [], u = fc.idx, guard = 0;
    while (u !== -1 && guard++ < 20000) { chain.push(u); if (u === sc.idx) break; u = prev[u]; }
    chain.reverse();
    var path = [[src.lat, src.lng]];
    for (var i = 0; i < chain.length; i++) {
      var ll = [NET.nlat[chain[i]], NET.nlng[chain[i]]];
      var last = path[path.length - 1];
      if (Math.abs(ll[0] - last[0]) > 1e-7 || Math.abs(ll[1] - last[1]) > 1e-7) path.push(ll);
    }
    path.push([p.lat, p.lng]);
    var mLon = mPerLng(src.lat);
    var straightM = Math.round(Math.sqrt(
      Math.pow((p.lng - src.lng) * mLon, 2) + Math.pow((p.lat - src.lat) * M_LAT, 2)));
    var netM = Math.round(dist[fc.idx] + fc.d);
    var ratio = (netM / Math.max(straightM, 1)).toFixed(2);
    detourLayer.clearLayers();
    map.removeLayer(detourLayer);
    detourLayer.addTo(map);
    detourLayer.addLayer(L.polyline(path, {
      color: '#1F5FE0', weight: 4.5, opacity: .9, lineCap: 'round'
    }).bindTooltip('沿路网实走 ' + netM + ' m · 绕行系数 ' + ratio, { className: 'ftip', sticky: true }));
    detourLayer.addLayer(L.circleMarker([src.lat, src.lng], {
      radius: 6, color: '#1F5FE0', weight: 2.5, fill: true, fillColor: '#fff', fillOpacity: .9
    }).bindTooltip('出发点：' + (from && from.name ? from.name : '当前中心点'), { className: 'ftip', direction: 'top', offset: [0, -6] }));
    detourLayer.addLayer(L.polyline([[src.lat, src.lng], [p.lat, p.lng]], {
      color: '#E5484D', weight: 2, dashArray: '6 6', opacity: .95
    }).bindTooltip('直线 ' + straightM + ' m', { className: 'ftip', sticky: true }));
    detourLayer.addLayer(L.circleMarker([p.lat, p.lng], {
      radius: 7, color: '#7C5CFA', weight: 2.5, fill: true, fillColor: '#fff', fillOpacity: .9
    }).bindTooltip(p.name || '目的地', { className: 'ftip', direction: 'top', offset: [0, -6] }));
    try { map.fitBounds(L.latLngBounds(path), { padding: [40, 40] }); } catch (e) { }
    toast('路线演示：直线 ' + straightM + ' m · 实走 ' + netM + ' m · 绕行系数 ' + ratio);
  }

  /* =======================================================
     体检报告渲染
     ======================================================= */
  /* 官方口径体检：中心点为 20 个小区之一时，直接取右侧面板同源数据
     （15 分钟等时圈 × 设施点叠加，达标率 = 圈内数量 ÷ 基准），
     避免左侧网格估算与右侧权威口径打架。 */
  /* 左侧「体检报告」定位条（精简版）
     去重原则：右侧「总览 / 设施结构」已包含综合得分、五维画像、服务人口与人均、
     六小类雷达、逐类达标率表 —— 这些一律不在左侧重复显示，只保留右侧没有的
     「网格体检」（采样格覆盖率 / 盲区格次 / 伪覆盖 / 逐类盲区率）。 */
  function officialReportHTML(fid) {
    var fm = APP.facMetrics && APP.facMetrics(fid, state.mode);
    if (!fm) return '';
    var o = fm.origin || {};
    var modeTxt = state.mode === 'elder' ? '适老步速 60 m/min' : '标准步速 80 m/min';
    var meta = [o.community, o.group, '起点 ' + o.fid].filter(Boolean).join(' · ');
    return '<div class="lp-rep-off lp-rep-off-min">' +
      '<div class="lp-off-tag">官方口径见右侧<em>「总览 / 设施结构」· 此处不重复</em></div>' +
      '<div class="lp-off-ctx"><b>' + (o.name || '') + '</b>' +
      '<span>' + meta + '</span><span>' + modeTxt + '</span></div>' +
      '<div class="lp-off-hint">本框只保留右侧面板没有的<b>网格体检</b>：采样格覆盖率、盲区格次、' +
      '<b>伪覆盖</b>（设施看得见、路网走不到）与逐类盲区率。</div>' +
      '</div>';
  }

  function renderReport(rep) {
    if (!rep) {
      reportBox.innerHTML = '<div class="lp-rep-empty">设定中心点后点击「开始体检」<br>生成网格体检报告</div>';
      return;
    }
    var isOrigin = center && center.type === 'origin';
    var head = isOrigin ? officialReportHTML(center.fid) : '';
    var gridHead = isOrigin
      ? '<div class="lp-rep-sect">网格体检 · 采样格覆盖率<em class="lp-sub">路网洪泛 + 绕行 1.35 估算口径</em></div>'
      : '<div class="lp-rep-sect">网格体检 · 自定义中心点<em class="lp-sub">路网洪泛 + 绕行 1.35 估算口径</em></div>';
    /* 覆盖率条形图 */
    var bars = CLS.map(function (c, i) {
      var cv = rep.cover[i] * 100;
      return '<div class="lp-bar-row">' +
        '<span class="lp-bar-name">' + c.short + '</span>' +
        '<span class="lp-bar-track"><i style="width:' + cv.toFixed(0) + '%;background:' + barColor(cv) + '"></i></span>' +
        '<b class="lp-bar-val" style="color:' + barColor(cv) + '">' + cv.toFixed(0) + '</b></div>';
    }).join('');

    /* 盲区率表 */
    var rows = CLS.map(function (c, i) {
      var cv = rep.cover[i] * 100, bl = 100 - cv;
      return '<div class="lp-tb-row">' +
        '<span class="lp-tb-cat"><i style="background:' + c.c + '"></i>' + c.short + '</span>' +
        '<b>' + cv.toFixed(1) + '%</b>' +
        '<b class="' + (bl > 40 ? 'bad' : '') + '">' + bl.toFixed(1) + '%</b>' +
        '<span class="lp-tb-bar"><i style="width:' + bl.toFixed(0) + '%"></i></span>' +
        '<em>' + rep.inCnt[i] + '</em></div>';
    }).join('');

    var grid =
      '<div class="lp-rep-score">' +
      '<div class="lp-score-num" style="color:' + barColor(rep.total) + '">' + rep.total.toFixed(1) + '<span>%</span></div>' +
      '<div class="lp-score-cap">网格综合覆盖率（估算口径） · ' + rep.centerName + '</div>' +
      '<div class="lp-score-bar"><i style="width:' + rep.total.toFixed(0) + '%;background:' + barColor(rep.total) + '"></i></div>' +
      '<div class="lp-score-meta">' + rep.t + ' 分钟 × ' + rep.v + ' m/min · 格距 ' + rep.cell + ' m · ' +
      (rep.net ? '真实路网 Dijkstra' : '距离近似 ×1.35') + ' · ' +
      (rep.strategy === 'fine' ? '精细网格' : '省配额 IDW（真值 ' + rep.realCount + ' 格 / 插值 ' + rep.idwCount + ' 格）') + '</div>' +
      '</div>' +
      '<div class="lp-kpis">' +
      '<div class="lp-kpi-c"><span>采样格</span><b>' + (rep.nCells || (rep.nR * rep.nC)) + '</b></div>' +
      '<div class="lp-kpi-c"><span>直线圈内设施</span><b>' + rep.inAll + '</b></div>' +
      '<div class="lp-kpi-c"><span>' + (rep.net ? '路网可达' : '触达半径内') + '</span><b>' + rep.netAll + '</b></div>' +
      '<div class="lp-kpi-c"><span>伪覆盖</span><b class="' +
      (rep.pseudoCount ? 'bad' : '') + '">' +
      (rep.pseudoCount || 0) + '</b></div>' +
      '<div class="lp-kpi-c"><span>盲区格次</span><b class="bad">' + rep.blindCells + '</b></div>' +
      '<div class="lp-kpi-c"><span>真值/插值格</span><b>' + rep.realCount + '/' + rep.idwCount + '</b></div>' +
      '</div>' +
      (rep.pseudoList && rep.pseudoList.length
        ? '<div class="lp-rep-sect">伪覆盖 · 看得见走不到<span class="lp-sub">点条目看绕行演示</span></div>' +
          rep.pseudoList.slice(0, 5).map(function (p, i2) {
            var c = CLS.filter(function (x) { return x.k === p.cls; })[0] || { c: '#94A3B8' };
            return '<div class="lp-pseudo-row" data-i="' + i2 + '"><i style="background:' + c.c + '"></i>' +
              '<span class="n">' + p.name + '</span><em>直线 ' + p.ds + ' m</em></div>';
          }).join('')
        : '') +
      '<div class="lp-rep-sect">设施覆盖率</div>' + bars +
      '<div class="lp-rep-sect">逐类盲区率</div>' +
      '<div class="lp-tb-head"><span>类别</span><span>覆盖率</span><span>盲区率</span><span></span><span>圈内</span></div>' + rows +
      '<div class="lp-rep-foot">圈内 = 当前中心步行圈内 POI 数；红条越长代表该类盲区越多</div>';

    reportBox.innerHTML = head + gridHead + grid;
  }

  /* 图例随图层切换 */
  function renderLegend() {
    if (shadeSel.value === 'time') {
      legendBox.innerHTML =
        '<span><i style="background:#DC2626"></i>近</span>' +
        '<span><i style="background:#F97316"></i></span>' +
        '<span><i style="background:#EAB308"></i></span>' +
        '<span><i style="background:#22C55E"></i></span>' +
        '<span><i style="background:#3B82F6"></i>远</span>';
    } else if (catSel.value === 'all') {
      legendBox.innerHTML =
        '<span><i style="background:#DC2626"></i>匮乏</span>' +
        '<span><i style="background:#F97316"></i></span>' +
        '<span><i style="background:#EAB308"></i></span>' +
        '<span><i style="background:#84CC16"></i></span>' +
        '<span><i style="background:#16A34A"></i>充足</span>';
    } else {
      var c = CLS.filter(function (x) { return x.k === catSel.value; })[0];
      legendBox.innerHTML =
        '<span><i style="background:#DC2626"></i>' + c.short + '盲区</span>' +
        '<span><i style="background:#22C55E"></i>已覆盖</span>';
    }
  }

  /* =======================================================
     中心点设置
     ======================================================= */
  function syncOrigin(fid, fly) {
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!o) return;
    center = { type: 'origin', fid: fid, name: o.name, lat: o.lat, lng: o.lon };
    sampleSel.value = String(fid);
    setPin(o.lat, o.lon, o.name + '（示例点）');
    invalidateAnalysis();
    updateCenterInfo();
    redrawRange();
    if (gridOn) runCheckup(); else renderReport(null);
    if (fly) map.flyTo([o.lat, o.lon], Math.max(map.getZoom(), 15.2), { duration: .7 });
  }

  function setCustomCenter(lat, lng, name, fly) {
    center = { type: 'custom', name: name, lat: lat, lng: lng };
    setPin(lat, lng, name);
    invalidateAnalysis();
    updateCenterInfo();
    redrawRange();
    if (gridOn) runCheckup(); else renderReport(null);
    if (fly !== false) map.flyTo([lat, lng], Math.max(map.getZoom(), 15.2), { duration: .7 });
  }

  /* 焦点变化（点起点标记 / 切人群视角 / 启动）→ 同步面板。
     原先监听聚焦卡片的 MutationObserver，聚焦卡片已移除，
     改由 app.js 在 setFocus / 切换视角时直接调用 window.__onFocusChange。 */
  window.__onFocusChange = function (fid) {
    renderDemand();               // 需求诊断随聚焦小区 / 人群视角同步
    /* 视角切换后，推荐补点必须按新口径重算并立即清掉旧点位：
       否则地图上仍是上一视角的设施类型与坐标，造成「数据 / 位置 / 展示」不一致。 */
    if (lastRecMode && lastRecMode !== state.mode &&
        typeof sbRecs !== 'undefined' && (sbRecs.length || lastAllCands)) {
      sbRecs = []; lastAllCands = null;
      drawRecMarkers(); renderRecList();
      setTimeout(function () { runOpt(); }, 80);
    }
    var o = S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (!o) return;
    if (center && center.type === 'origin' && center.fid === o.fid) {
      invalidateAnalysis();          // 人群口径可能已变
      updateCenterInfo();
      redrawRange();
      if (gridOn) runCheckup();
      renderSbCompare();             // 公平性口径随人群步速变化
      return;
    }
    syncOrigin(o.fid, false);
  };

  /* =======================================================
     事件绑定
     ======================================================= */
  $('lpHead').addEventListener('click', function (e) {
    if (e.target.closest('.lp-fold')) return;
    var box = $('locPanel');
    box.classList.toggle('is-folded');
    var folded = box.classList.contains('is-folded');
    $('lpFold').textContent = folded ? '+' : '–';
    $('lpFold').setAttribute('aria-expanded', folded ? 'false' : 'true');
  });
  $('lpFold').addEventListener('click', function (e) {
    e.stopPropagation();
    $('lpHead').click();
  });

  /* 示例点 */
  sampleSel.addEventListener('change', function () {
    var fid = +sampleSel.value;
    if (fid) APP.setFocus(fid, true);
  });

  /* 地名定位 */
  function geocode(q) {
    var vb = '102.2,25.15,103.6,24.35';
    var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=zh-CN&limit=5' +
      '&viewbox=' + vb + '&q=' + encodeURIComponent(q);
    return fetch(url).then(function (r) { return r.json(); }).then(function (list) {
      if (list && list.length) {
        return list.map(function (x) {
          return { name: (x.display_name || '').split(',').slice(0, 3).join(','), lat: +x.lat, lng: +x.lon };
        });
      }
      throw new Error('empty');
    }).catch(function () {
      var u2 = 'https://photon.komoot.io/api/?limit=5&lat=24.88&lon=102.83&q=' + encodeURIComponent(q);
      return fetch(u2).then(function (r) { return r.json(); }).then(function (d) {
        return (d.features || []).map(function (f) {
          var p = f.properties || {};
          return { name: (p.name || p.street || q) + (p.city ? ' · ' + p.city : ''), lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
        });
      });
    });
  }
  function renderResults(list, q) {
    if (!list.length) { toast('未找到「' + q + '」，试试更完整的名称'); resultsBox.classList.remove('is-on'); return; }
    resultsBox.innerHTML = list.map(function (r, i) {
      return '<div class="lp-res" data-i="' + i + '"><b>' + (r.name || '结果 ' + (i + 1)) + '</b></div>';
    }).join('');
    resultsBox.classList.add('is-on');
    Array.prototype.forEach.call(resultsBox.children, function (el) {
      el.addEventListener('click', function () {
        var r = list[+el.dataset.i];
        var g = Geo.wgs2gcj(r.lat, r.lng);
        resultsBox.classList.remove('is-on');
        nameInput.value = '';
        setCustomCenter(g[0], g[1], r.name || '地名定位');
        toast('已定位：' + (r.name || q));
      });
    });
  }
  function doGeocode() {
    var q = nameInput.value.trim();
    if (!q) { toast('请先输入地名'); return; }
    resultsBox.classList.remove('is-on');
    resultsBox.innerHTML = '<div class="lp-res">检索中…</div>';
    resultsBox.classList.add('is-on');
    geocode(q).then(function (list) { renderResults(list, q); }).catch(function () {
      resultsBox.classList.remove('is-on');
      toast('地名检索服务暂不可用（需联网），可改用坐标定位');
    });
  }
  if ($('lpGoName')) $('lpGoName').addEventListener('click', doGeocode);
  if (nameInput) nameInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') doGeocode(); });

  /* 坐标定位 */
  function parseCoord(str) {
    var m = String(str).match(/-?\d+(?:\.\d+)?/g);
    if (!m || m.length < 2) return null;
    var a = +m[0], b = +m[1];
    if (Math.abs(a) > 90) return [b, a];
    if (Math.abs(b) > 90) return [a, b];
    return [a, b];
  }
  function doCoord() {
    var p = parseCoord(coordInput.value);
    if (!p) { toast('坐标格式：如 102.8245,24.8804 或 24.8804,102.8245'); return; }
    var lat = p[0], lng = p[1];
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) { toast('坐标数值超出范围，请检查'); return; }
    var cs = csSel.value, g;
    if (cs === 'wgs') g = Geo.wgs2gcj(lat, lng);
    else if (cs === 'bd') g = Geo.bd2gcj(lat, lng);
    else g = [lat, lng];
    setCustomCenter(g[0], g[1], '坐标定位 ' + fmtLL(lat, lng));
    toast('已定位到坐标（' + csSel.options[csSel.selectedIndex].text + '）');
  }
  if ($('lpGoCoord')) $('lpGoCoord').addEventListener('click', doCoord);
  if (coordInput) coordInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') doCoord(); });

  /* 图上点选 */
  if (pickBtn) pickBtn.addEventListener('click', function () {
    picking = !picking;
    pickBtn.classList.toggle('is-on', picking);
    pickBtn.textContent = picking ? '⊙ 点击地图任意处设定…' : '⊙ 在地图上点选中心';
    document.querySelector('.map-card').classList.toggle('lp-picking', picking);
  });
  map.on('click', function (e) {
    if (sbMode === 'add') { sbAddAt(e.latlng.lat, e.latlng.lng); return; }
    if (sbMode === 'off') { sbToggleOff(e.latlng.lat, e.latlng.lng); return; }
    if (sbMode === 'move') { sbMove(e.latlng.lat, e.latlng.lng); return; }
    if (sbMode === 'func') { sbToggleFunc(e.latlng.lat, e.latlng.lng); return; }
    if (!picking) return;
    picking = false;
    if (pickBtn) { pickBtn.classList.remove('is-on'); pickBtn.textContent = '⊙ 在地图上点选中心'; }
    document.querySelector('.map-card').classList.remove('lp-picking');
    setCustomCenter(e.latlng.lat, e.latlng.lng, '图上点选中心');
  });

  /* 分析参数 */
  var gridTimer = null;
  if (csSel) csSel.addEventListener('change', function () { updateCenterInfo(); });
  timeInput.addEventListener('input', function () {
    tVal.textContent = timeInput.value;
    updateCenterInfo();
    redrawRange();
  });
  timeInput.addEventListener('change', function () {
    invalidateAnalysis();
    if (gridOn) runCheckup();
  });
  gridSel.addEventListener('change', function () { invalidateAnalysis(); if (gridOn) runCheckup(); });
  strategySel.addEventListener('change', function () { invalidateAnalysis(); if (gridOn) runCheckup(); });
  netSel.addEventListener('change', function () { invalidateAnalysis(); if (gridOn) runCheckup(); });

  /* 伪覆盖条目 → 绕行演示 */
  reportBox.addEventListener('click', function (e) {
    var row = e.target.closest('.lp-pseudo-row');
    if (!row || !A || !A.pseudoList || !A.pseudoList[+row.dataset.i]) return;
    if (!A.net) { toast('伪覆盖演示需「真实路网」口径'); return; }
    showDetour(A.pseudoList[+row.dataset.i]);
  });
  shadeSel.addEventListener('change', function () {
    renderLegend();
    $('lpCat').parentElement.style.opacity = shadeSel.value === 'access' ? '1' : '.45';
    if (gridOn) drawGrid();
  });
  catSel.addEventListener('change', function () {
    renderLegend();
    if (gridOn && shadeSel.value === 'access') drawGrid();
  });

  runBtn.addEventListener('click', function () {
    if (gridOn) { clearGrid(); toast('网格已清除'); }
    else runCheckup();
  });

  /* 口径说明 */
  $('lpDoc').addEventListener('click', function () { openModal('口径说明', DOC_HTML); });
  $('lpModalClose').addEventListener('click', function () {
    $('lpModal').classList.remove('is-on');
    var wc = document.querySelector('#lpModal .lp-modal-card');
    if (wc) wc.classList.remove('is-wide');
  });
  $('lpModal').addEventListener('click', function (e) {
    if (e.target === $('lpModal')) {
      $('lpModal').classList.remove('is-on');
      var wc2 = document.querySelector('#lpModal .lp-modal-card');
      if (wc2) wc2.classList.remove('is-wide');
    }
  });

  /* =======================================================
     设施检索（原始 POI · 直线口径）
     ======================================================= */
  $('lpPoiGo').addEventListener('click', function () {
    if (!center) { toast('请先设定中心点'); return; }
    var R = +poiRSel.value, mLon = mPerLng(center.lat);
    var hits = facMetaLive.map(function (f) {
      var dy = (f.lat - center.lat) * M_LAT, dx = (f.lng - center.lng) * mLon;
      return { rec: f, d: Math.sqrt(dx * dx + dy * dy) };
    }).filter(function (x) { return x.d <= R; })
      .sort(function (a, b) { return a.d - b.d; });

    var cnts = {};
    CLS.forEach(function (c) { cnts[c.k] = 0; });
    hits.forEach(function (x) { if (cnts[x.rec.cls] !== undefined) cnts[x.rec.cls]++; });

    poiCnts.innerHTML = CLS.map(function (c) {
      var n = cnts[c.k];
      return '<span class="' + (n === 0 ? 'zero' : '') + '">' + c.short + ' ' + n + '</span>';
    }).join('');
    poiNote.innerHTML = '半径 ' + R + ' m 内共 <b>' + hits.length + '</b> 个（直线口径，未走路网）' +
      (hits.length > 100 ? '，下方按距离列出前 100 个' : '，按距离列出') +
      '。可与体检报告的「圈内设施」（路网口径 ' + (A ? A.inAll : '—') + '）对比绕行差异。';

    var max = Math.min(100, hits.length);
    poiList.innerHTML = hits.slice(0, max).map(function (x) {
      var c = CLS.filter(function (y) { return y.k === x.rec.cls; })[0];
      return '<div class="lp-poi"><i style="background:' + (c ? c.c : '#94A3B8') + '"></i>' +
        '<span class="n">' + x.rec.name + '</span><span class="k">' + (c ? c.short : '') + '</span><em>' + Math.round(x.d) + ' m</em></div>';
    }).join('') || '<div class="lp-rep-empty">范围内没有设施</div>';
    toast('直线 ' + R + ' m 内检索到 ' + hits.length + ' 个设施');
  });

  /* =======================================================
     最近设施查询（小区 → 六小类 · 路网口径 · 最近 3 个）
     —— 口径与全站一致：真实路网 Dijkstra 为主，直线距离括注对比；
     —— 结果基于 facByClsLive，与方案沙盘的停用/补建实时联动；
     —— 点击条目复用 showDetour 画"小区 → 设施"实走路线。
     ======================================================= */
  var nbOriginSel = $('lpNbOrigin'), nbClsSel = $('lpNbCls'), nbResult = $('lpNbResult');
  if (nbOriginSel && nbClsSel && nbResult) (function () {
    var NB_LIMIT = 3000;   // 路网检索半径（米）

    nbOriginSel.innerHTML = Object.keys(byCommunity).map(function (c) {
      return '<optgroup label="' + c + '">' + byCommunity[c].map(function (o) {
        return '<option value="' + o.fid + '">' + o.name + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
    nbClsSel.innerHTML = SB6.map(function (k) {
      return '<option value="' + k + '">' + k + '</option>';
    }).join('');

    function originOf(fid) {
      for (var i = 0; i < S.origins.length; i++) if (String(S.origins[i].fid) === String(fid)) return S.origins[i];
      return null;
    }

    function runQuery() {
      var o = originOf(nbOriginSel.value);
      var cls = nbClsSel.value;
      if (!o || !cls) return;
      var mLon = mPerLng(o.lat);
      var arr = (facByClsLive[cls] || []).map(function (rec) {
        var dy = (rec.lat - o.lat) * M_LAT, dx = (rec.lng - o.lon) * mLon;
        return { rec: rec, ds: Math.sqrt(dx * dx + dy * dy) };
      }).filter(function (x) { return x.ds <= NB_LIMIT; });
      if (!arr.length) {
        nbResult.innerHTML = '<div class="lp-rep-empty">' + o.name + ' 周边 ' + (NB_LIMIT / 1000) +
          ' km 内没有「' + cls + '」设施<br>——这本身就是一个诊断结论</div>';
        return;
      }

      /* 路网口径：小区出入口接入路网后单源 Dijkstra，再对每类设施取最短 */
      var sp = null, dctr = null;
      if (ensureNet()) {
        sp = snapNode(o.lat, o.lon, 300);
        if (sp) {
          dctr = new Float64Array(NET.n).fill(Infinity);
          dijkstra([{ idx: sp.idx, d: sp.d }], NB_LIMIT, dctr);
        } else {
          toast(o.name + ' 出入口 300 m 内未接入路网，已退回直线口径');
        }
      }
      arr.forEach(function (x) {
        var rec = x.rec;
        if (!rec.net) rec.net = snapNode(rec.lat, rec.lng, 300) || { idx: -1, d: Infinity };
        x.dn = (sp && rec.net && rec.net.idx >= 0 && isFinite(dctr[rec.net.idx]))
          ? dctr[rec.net.idx] + rec.net.d : Infinity;
      });
      var pool = sp
        ? arr.filter(function (x) { return isFinite(x.dn) && x.dn <= NB_LIMIT; })
        : arr;                                    // 路网不可用 → 直线口径兜底
      if (!pool.length) {
        nbResult.innerHTML = '<div class="lp-rep-empty">' + o.name + ' ' + (NB_LIMIT / 1000) +
          ' km 路网内无可达的「' + cls + '」设施</div>';
        return;
      }
      var netOk = !!sp;
      pool.sort(function (a, b) { return netOk ? a.dn - b.dn : a.ds - b.ds; });
      var top = pool.slice(0, 3);
      nbResult.innerHTML =
        '<div class="lp-nb-head">' + o.name + ' → 最近的「' + cls + '」</div>' +
        top.map(function (x, i) {
          var dn = isFinite(x.dn) ? Math.round(x.dn) : null;
          var ds = Math.round(x.ds);
          var det = (dn != null && netOk)
            ? '路网 ' + dn + ' m · 直线 ' + ds + ' m' + (dn > ds * 1.15 ? ' · 绕行 ' + (dn / ds).toFixed(2) : '')
            : '直线 ' + ds + ' m';
          return '<div class="lp-nb-row" data-i="' + i + '" title="点击查看实走路线">' +
            '<b class="rk">' + (i + 1) + '</b><span class="n">' + x.rec.name + '</span>' +
            '<em>' + det + '</em></div>';
        }).join('') +
        '<div class="lp-nb-foot">' + (netOk ? '路网口径（Dijkstra）· 点击条目画实走路线' : '直线口径（路网不可用）') + '</div>';

      Array.prototype.forEach.call(nbResult.querySelectorAll('.lp-nb-row'), function (el) {
        el.addEventListener('click', function () {
          var hit = top[+el.getAttribute('data-i')];
          if (!hit) return;
          showDetour({ name: hit.rec.name, cls: hit.rec.cls, lat: hit.rec.lat, lng: hit.rec.lng },
            { lat: o.lat, lng: o.lon }, NB_LIMIT);
        });
      });
    }

    nbOriginSel.addEventListener('change', runQuery);
    nbClsSel.addEventListener('change', runQuery);
  })();

  /* =======================================================
     通用弹窗 / 口径说明 / 数据说明
     ======================================================= */
  function openModal(title, html) {
    $('lpModalTitle').textContent = title;
    $('lpModalBody').innerHTML = html;
    $('lpModal').classList.add('is-on');
  }
  window.__openModal = openModal;   // 供 app.js（社区对比等）复用同一弹窗

  var DOC_HTML =
    '<h4>① 为什么必须声明坐标系</h4>' +
    '<p>WGS-84（GPS / GeoJSON）、GCJ-02（高德 / 腾讯）、BD-09（百度）三者定位同一地点最多相差约 <b>600 米</b>。本页底图为 GCJ-02，设施 POI 原始坐标为 WGS-84、显示前已统一纠偏；面板中的坐标输入可选三种坐标系并自动转换。若坐标系混用且不纠偏，等时圈、网格与盲区会整体平移 300～500 米，结论完全失真。</p>' +
    '<h4>② 网格间隔怎么影响结论</h4>' +
    '<p>间隔越小、采样格越多，边界刻画越细。实测 200 m 与 150 m 网格算出的可达面积仅差约 <b>1.4%</b>（口径收敛），50 m 主要用于热点复核。网格越细计算量越大，本页单次体检采样格上限 <b>6000</b> 格，超出会提示调大网格值。</p>' +
    '<h4>③ 两种网格策略的取舍</h4>' +
    '<p><b>精细网格（默认）</b>：每个采样格都做完整可达性评估，结果最准，是基准口径。</p>' +
    '<p><b>分级网格＋IDW 插值（省配额）</b>：先用 1/9 密度的粗节点做真实评估，其余格由反距离加权（IDW）插值，只有估值落在 <b>0.15～0.85 边界灰区</b>的格才补算真值。代价：边界精度略降，可达面积误差约 <b>8%</b> 以内（参考实测值），适合大批量、多方案快速比选。</p>' +
    '<h4>④ 可达口径：真实路网 vs 距离近似</h4>' +
    '<p><b>真实路网（默认）</b>：基于 OSM 路网构建步行图——剔除高速 / 快速路及匝道，节点按约 1 米容差合并；设施按最近路网节点接入（上限 300 米），采样格接入上限 150 米、超限视为无路网覆盖的盲区。可达判定 = 沿路网最短步行距离 ≤ 触达半径（步速 × 时间）。切换人群口径（80 / 60 m/min）自动重算。</p>' +
    '<p><b>距离近似</b>：把路网步行距离按绕行系数 1.35 折成等效直线半径（适老 900→667 m），改用直线距离判定，速度快，适合快速比选，但会高估被快速路 / 围墙切割区域的可达性。</p>' +
    '<h4>⑤ 覆盖率与「圈内设施」为何口径不同</h4>' +
    '<p><b>覆盖率</b> = 每个采样格在其触达半径内能触及该类设施即记 1 分，区内全部采样格的平均值；<b>圈内设施</b> = 以当前中心为起点的步行圈内实际落入的 POI 个数。两者口径不同，会出现「圈内 0 个但覆盖率 &gt; 0」的情况。</p>' +
    '<h4>⑥ 得分与盲区</h4>' +
    '<p>单类得分 = 覆盖率 × 100；<b>总分</b> = 各类得分按民生类（菜市场 / 医疗 / 养老托幼 / 购物便利）权重 <b>1.5</b>、其余类别 1.0 加权平均；<b>盲区率</b> = 100% − 覆盖率；<b>盲区格次</b> = 所有采样格中「不可达类别」的累计次数。</p>' +
    '<h4>⑦ 步行圈插值近似</h4>' +
    '<p>任意分钟数的步行圈（0–15 分钟）由项目预计算的 5 / 10 / 15 分钟路网等时圈按方位角插值近似得到。</p>' +
    '<h4>⑧ 阈值速查（结论可对账）</h4>' +
    '<table class="lp-tb">' +
    '<tr><th>人群口径</th><th>步速</th><th>15 分钟步行距离（路网可达上限）</th><th>直线近似等效半径（÷1.35）</th></tr>' +
    '<tr><td>标准 / 通勤</td><td>80 m/min</td><td>1200 m</td><td>889 m</td></tr>' +
    '<tr><td>适老</td><td>60 m/min</td><td>900 m</td><td>667 m</td></tr>' +
    '<tr><td>交通基础设施</td><td>—</td><td>建议按 10 分钟 × 步速</td><td>÷1.35</td></tr>' +
    '</table>' +
    '<p>判定规则：<b>真实路网口径</b>（默认）下，某采样格对某类设施「可达」= 沿路网最短步行距离 ≤ <b>步速 × 时间</b>（适老 900 m / 标准 1200 m）——这就是预计算等时圈的生成口径，两者可直接对账；' +
    '<b>距离近似口径</b>下改用「直线距离 ≤ 等效半径」（适老 667 m / 标准 889 m），即把路网步行距离按绕行系数折回直线，速度快但会高估被快速路、围墙切割的区域。' +
    '<b>伪覆盖</b> = 设施落在直线步行圈内、沿路网却超出可达上限——「看得见、走不到」，报告区点条目可查看直线与实走路线的绕行演示。</p>' +
    '<h4>⑨ 人口因子</h4>' +
    '<p>覆盖率、可达性与服务配置均为<b>数量口径</b>；为回答"设施够不够用"，本报告另按<b>服务人口</b>折算<b>人均配置</b>（处/千人）。人口 = 小区户数 × <b>2.47</b>（《呈贡区第七次全国人口普查主要数据公报》家庭户均人口），户数取自呈贡区政府居务公开与项目公开资料。人均以<b>组团</b>为单元计算（取该组团全部起点生活圈并集内的去重设施数 ÷ 组团人口），避免分苑生活圈重叠造成重复计数。<b>人口越多，同等设施量的人均占有越低、服务压力越大</b>；因此人口密集组团"数量达标"不等于"人均够用"，补点应优先投向人均偏低且人口规模大的组团。</p>';

  var DATAINFO_HTML =
    '<h4>研究区与起点</h4>' +
    '<p>' + S.meta.city + ' · ' + S.meta.communities + '，共 <b>' + S.meta.origins + ' 个居住小区起点</b>（高德开放平台采集，GCJ-02），划入 ' + S.meta.groups + ' 个组团。</p>' +
    '<h4>人口数据</h4>' +
    (POP ? '<p>20 个小区合计 <b>' + POP.meta.totalHH + '</b> 户 / <b>' + POP.meta.totalPop +
      '</b> 人（6 个组团）。<b>人口 = 小区户数 × 2.47</b>，2.47 为《呈贡区第七次全国人口普查主要数据公报》家庭户均人口；' +
      '户数来源：呈贡区人民政府社区居务公开清单（彩云社区 2022、春融社区 2022）与开发商/房产平台公开项目资料。' +
      '该口径为"住房承载人口"；春融社区交叉校验：本表 14089 人 vs 官方 13844 人（+1.8%），方法可靠。</p>' +
      '<p>用途：各模块的<b>人均配置（处/千人）</b>、<b>人口加权基尼</b>与<b>服务人口</b>均取自此表；' +
      '组团内各小区按户数均分（分苑户数无公开数据）。</p>'
      : '<p>人口底表未加载。</p>') +
    '<h4>路网</h4>' +
    '<p>OSM 路网（WGS-84，显示与建图前统一纠偏到 GCJ-02）；步行图剔除高速 / 快速路及匝道，' + (NET ? '当前已索引 <b>' + NET.n + '</b> 个节点' : '首次体检时按需构建索引') + '。</p>' +
    '<h4>设施 POI</h4>' +
    '<p><b>' + facMeta.length.toLocaleString() + '</b> 个设施点，按 8 大类组织（' + CLS.map(function (c) { return c.short; }).join(' / ') + '），坐标 WGS-84、纠偏后参与分析；原始名称与类别字段保留自采集数据。' +
    '点位<b>全量保留、不做空间裁剪</b>——是否计入分析只取决于它有没有落进某个小区的等时圈，圈外的点仍在地图上可查可见。</p>' +
    '<h4>等时圈</h4>' +
    '<p>以 20 个起点为源、沿真实路网预计算的 <b>5 / 10 / 15 分钟</b>两级步速（标准 80 m/min、适老 60 m/min）等时圈，任意分钟圈由其插值近似。</p>' +
    '<h4>其他</h4>' +
    '<p>组团边界、建筑面（含补建楼栋）、障碍点（断头路 / 围墙 / 快速路）数据随工程打包；底图瓦片来自高德，仅作展示用途。</p>';

  var SB_DOC_HTML =
    '<h4>① 这个模块做什么</h4>' +
    '<p>把"诊断"变成"处方"：在地图上<b>补建、停用、调整位置</b>或<b>叠加功能</b>，引擎秒级重算 20 个小区的可达性与公平性指标，直观回答"调整设施后，公平性到底变好还是变坏"。</p>' +
    '<h4>② 公平性指标口径</h4>' +
    '<p><b>小区得分</b> = 以该小区出入口为源、15 分钟步行（当前人群步速）沿真实路网能触及的类别数，按民生类权重 1.5 加权折算为百分制——与体检报告得分同构。</p>' +
    '<p><b>基尼系数</b> = 20 个小区得分的不平等度（0 完全平等，越大越不均）；<b>垫底小区</b> = 得分最低的小区。判断一次调整是否提升公平性，<b>看基尼是否下降、垫底是否抬升</b>，而不是只看平均分——往已经很好的小区加设施，平均分照样涨，但公平性没有改善。</p>' +
    '<h4>③ 操作（四种手段，按落地难度从低到高，标记颜色见面板图例）</h4>' +
    '<p><b>＋ 功能叠加</b>（成本最低）：先在类别下拉选"要新增的功能"，再点一个既有设施——该设施同时按两个类别计分，即"一点多能"（如便利店叠加快递、卫生站叠加巡诊点），<b>紫色脉冲圆环</b>标记，可换类别或撤销；<b>⇄ 调整位置</b>：先点一个既有设施选中，再点新位置完成搬迁（<b>琥珀色脉冲标记</b>，灰色虚线圈为原址空置），适合"设施在但位置不对"的小区；<b>＋ 补建选点</b>：选类别 → 点地图任意位置放置补建设施（<b>按类别着色的脉冲钉</b>，点击弹窗可查看类型与民生/消费属性、撤销），可连续放置多个；<b>停用设施</b>：点地图上现有设施（300 m 内最近者），同一处再点一次即恢复（<b>灰色标记</b>）。原有设施为按类别着色的小圆点，与上述标记明显区分。所有模式均再点一次按钮退出。每次调整后：体检报告、网格热力、公平性对比卡同步重算。</p>' +
    '<h4>④ 推荐补点位置（分类型）</h4>' +
    '<p>以「<b>当前查看的小区 + 全部硬缺口小区 + 低分组团</b>」为目标——即研究区里所有缺设施的小区合并成一份清单，<b>不按单个组团切分</b>。先取各目标小区 15 分钟路网可达的<b>全部路网节点</b>（适老 900 m / 标准 1200 m），按 130 m 抽稀作为候选位，<b>走不到的节点直接剔除</b>；再按「达标率提升量 × 受益人口」排序，配合「每类保底 1 处 + 每类最多 3 处 + <b>每个目标小区至少 1 处覆盖</b> + 攻坚组团必有专属位」四重保障，最多输出 14 处（适老视角 8 处）。推荐点<b>按设施类别着色</b>（钉上带类别首字），<b>点击弹出</b>：设施类型与民生/消费属性、<b>可落地性指数及六项因子明细</b>、覆盖增益、受益人口、该类可达性基尼变化、建设路径。点「采用」即放入方案（自动切到对应类别），点「忽略」移除。</p>' +
    '<h4>⑤ 可落地性指数怎么算</h4>' +
    '<p>与公平性增益严格分开：增益回答「值不值得在这儿补」，可落地性回答「补不补得成、建成后养不养得活」。<b>六因子相加，满分 100，无保底分，低就是低</b>：<br>' +
    '① <b>用地载体 30</b>　250 m 内有同类 → 依托存量改造（30 分）；否则按 300 m 内建成设施数分级（≥15 处 23 / 6–14 处 17 / 1–5 处 10 / 完全空白 6）；<br>' +
    '② <b>设施体量 20</b>　按类别最小用地与审批门槛：底商可嵌入类（购物便利 20、养老托幼 19、生活服务 18）→ 需卫健审批的中体量（医疗 15）→ 独立占地的大体量（菜市场 10、文体场地 8）；<br>' +
    '③ <b>服务半径 18</b>　到最近受益小区的真实路网步行距离（≤300 m 18 / ≤500 m 15 / ≤700 m 11 / &gt;700 m 7）；<br>' +
    '④ <b>运营支撑 18</b>　等效服务人口（按步行距离衰减，1000 m 归零），≥5000 人 18 分 → &lt;1500 人 6 分；<br>' +
    '⑤ <b>现状协同 14</b>　300 m 内已有设施类别数（≥5 类 14 分 → ≤1 类 2 分），决定能否快速形成生活圈节点；<br>' +
    '⑥ <b>重复建设 −25~0</b>　距既有同类 ≤120 m 扣 25 分，120–180 m 扣 6 分。<br>' +
    '分级：<b>≥80</b> 可近期实施　<b>65–79</b> 协调后可实施　<b>50–64</b> 条件受限　<b>&lt;50</b> 落地难度大。</p>' +
    '<h4>⑥ 局限声明</h4>' +
    '<p>可落地性是对「用地载体、审批门槛、服务半径、运营支撑、现状协同、重复建设」六项的<b>量化近似</b>，不替代产权核查、租金测算与项目立项审批；补建点默认「落在路网上即可达」；停用模拟视为临时闭店；公平性仅基于 20 个小区出入口口径，不代表全部居民分布。本模块用于方案比选与教学演示，不替代法定规划程序。</p>';

  /* =======================================================
     体检历史（localStorage，最多 30 条）
     ======================================================= */
  var HKEY = 'lp_checkup_history_v1';
  var demoTimer = null;      // 提前声明：演示期间不写历史

  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch (e) { return []; }
  }
  function saveHistoryFromRep(rep) {
    if (demoTimer) return;
    var list = loadHistory();
    list.unshift({
      ts: Date.now(),
      center: { type: center.type, fid: center.fid, name: center.name, lat: center.lat, lng: center.lng },
      mode: state.mode, t: rep.t, cell: rep.cell, strategy: rep.strategy, net: rep.net,
      total: +rep.total.toFixed(1),
      cover: rep.cover.map(function (x) { return +x.toFixed(4); }),
      inAll: rep.inAll, netAll: rep.netAll, straight: rep.straight, blind: rep.blindCells, n: rep.nCells
    });
    if (list.length > 30) list.length = 30;
    try { localStorage.setItem(HKEY, JSON.stringify(list)); } catch (e) { }
  }

  function barColorE(v) { return v >= 90 ? '#16A34A' : v >= 60 ? '#F59E0B' : '#E5484D'; }

  function historyHTML() {
    var list = loadHistory();
    if (!list.length) return '<div class="lp-rep-empty">还没有体检记录<br>设定中心点后点击「开始体检」</div>';
    var rows = list.map(function (e, i) {
      var d = new Date(e.ts);
      return '<div class="lp-hist-row">' +
        '<div class="lp-hist-main"><b>' + e.center.name + '</b>' +
        '<span>' + d.toLocaleString('zh-CN', { hour12: false }) + ' · ' + e.t + ' min · ' + e.cell + ' m · ' +
        (e.strategy === 'fine' ? '精细' : 'IDW') + ' · ' + (e.net ? '路网' : '距离') +
        (e.mode === 'elder' ? ' · 适老' : '') + '</span></div>' +
        '<b class="lp-hist-score" style="color:' + barColorE(e.total) + '">' + e.total.toFixed(1) + '</b>' +
        '<button class="lp-mini" data-restore="' + i + '">恢复</button>' +
        '<button class="lp-mini lp-danger" data-del="' + i + '">删</button></div>';
    }).join('');
    return rows + '<div class="lp-hist-foot"><button class="lp-mini" id="lpHistClear">清空历史</button></div>';
  }

  function restoreEntry(e) {
    if (document.body.classList.contains('is-3d')) {
      document.querySelector('.bm-btn[data-bm="vec"]').click();
    }
    if (demoTimer) stopDemo(true);
    if (e.mode !== state.mode) {
      var seg = document.querySelector('.seg-btn[data-mode="' + e.mode + '"]');
      if (seg) seg.click();
    }
    timeInput.value = e.t; tVal.textContent = e.t;
    gridSel.value = String(e.cell);
    strategySel.value = e.strategy;
    netSel.value = e.net ? 'net' : 'dist';
    shadeSel.value = 'access';
    renderLegend();
    if (e.center.type === 'origin') {
      if (!center || center.type !== 'origin' || center.fid !== e.center.fid) APP.setFocus(e.center.fid, false);
    } else {
      center = { type: 'custom', name: e.center.name, lat: e.center.lat, lng: e.center.lng };
      setPin(e.center.lat, e.center.lng, e.center.name);
      updateCenterInfo();
    }
    invalidateAnalysis();
    redrawRange();
    runCheckup();
    map.flyTo([e.center.lat, e.center.lng], Math.max(map.getZoom(), 15.2), { duration: .7 });
    toast('已恢复体检快照：' + e.center.name);
  }

  function showHistory() {
    openModal('体检历史（本地 · 最多 30 条）', historyHTML());
    var body = $('lpModalBody');
    Array.prototype.forEach.call(body.querySelectorAll('[data-restore]'), function (b) {
      b.addEventListener('click', function () {
        var e = loadHistory()[+b.getAttribute('data-restore')];
        $('lpModal').classList.remove('is-on');
        if (e) restoreEntry(e);
      });
    });
    Array.prototype.forEach.call(body.querySelectorAll('[data-del]'), function (b) {
      b.addEventListener('click', function () {
        var list = loadHistory();
        list.splice(+b.getAttribute('data-del'), 1);
        try { localStorage.setItem(HKEY, JSON.stringify(list)); } catch (e) { }
        showHistory();
      });
    });
    var clr = $('lpHistClear');
    if (clr) clr.addEventListener('click', function () {
      try { localStorage.removeItem(HKEY); } catch (e) { }
      showHistory();
    });
  }

  /* =======================================================
     导出体检快照（底图 + 矢量图层 + 分析结果 合成 PNG）
     —— 画布自排版：标题头 / 左：地图（图例·比例尺·指北针）
        / 右：综合得分·关键指标·类别配置表·雷达图 / 底：口径说明
     ======================================================= */
  var TILE_TPL = {
    vec: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    sat: 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}'
  };
  function stamp() {
    var d = new Date();
    function p(x) { return (x < 10 ? '0' : '') + x; }
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }
  function downloadBlob(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  }

  /* ---------- 画布绘制小工具 ---------- */
  var SK = {
    bg: '#EDF2F9', card: '#FFFFFF', line: '#E1E9F3', soft: '#F5F9FE',
    ink: '#0D1B2A', ink2: '#48596D', ink3: '#8595A8', blue: '#1F5FE0'
  };
  var FONT = '"Microsoft YaHei","PingFang SC","Hiragino Sans GB",sans-serif';
  function FN(sz, w) { return (w ? w + ' ' : '') + sz + 'px ' + FONT; }

  function rr(c, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }
  function cardBox(c, x, y, w, h, r) {
    c.fillStyle = SK.card; rr(c, x, y, w, h, r === undefined ? 12 : r); c.fill();
    c.strokeStyle = SK.line; c.lineWidth = 1; c.stroke();
  }
  function TX(c, s, x, y, font, color, align, base) {
    c.save();
    c.font = font; c.fillStyle = color || SK.ink;
    c.textAlign = align || 'left'; c.textBaseline = base || 'alphabetic';
    c.fillText(s, x, y);
    c.restore();
  }
  function sColor(v) { return v >= 90 ? '#0B7A57' : v >= 75 ? '#1F5FE0' : v >= 60 ? '#D97706' : '#B4232A'; }
  function wrapText(c, s, x, y, maxW, lh, font, color) {
    c.save(); c.font = font; c.fillStyle = color || SK.ink;
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    var line = '', yy = y;
    for (var i = 0; i < s.length; i++) {
      var t = line + s[i];
      if (line && c.measureText(t).width > maxW) { c.fillText(line, x, yy); yy += lh; line = s[i]; }
      else line = t;
    }
    if (line) { c.fillText(line, x, yy); yy += lh; }
    c.restore();
    return yy;
  }

  /* 六小类（与右侧「设施结构」面板同源） */
  var SIX6 = ['菜市场与生鲜', '医疗健康', '养老托幼', '生活服务', '购物与便利', '文体休闲'];
  var SIX6_S = { '菜市场与生鲜': '菜市场', '医疗健康': '医疗', '养老托幼': '养老托幼', '生活服务': '生活服务', '购物与便利': '购物便利', '文体休闲': '文体休闲' };
  var SIX6_C = { '菜市场与生鲜': '#F59E0B', '医疗健康': '#E5484D', '养老托幼': '#7C5CFA', '生活服务': '#1F5FE0', '购物与便利': '#11B981', '文体休闲': '#EC4899' };
  var ISO_LV = [{ l: 5, c: '#22C55E' }, { l: 10, c: '#0EA5E9' }, { l: 15, c: '#3B82F6' }];

  /* ---------- 1. 采集当前视野：瓦片 + Leaflet 矢量画布 + DOM 标记 ---------- */
  function buildMapCanvas() {
    return new Promise(function (resolve, reject) {
      var size = map.getSize();
      var MAXW = 1080;
      var k = Math.min(1, MAXW / size.x);
      var W = Math.max(320, Math.round(size.x * k)), H = Math.max(240, Math.round(size.y * k));
      var cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      var ctx = cv.getContext('2d');
      /* 深色底图 = 矢量瓦片 + CSS 滤镜（见 app.css 的 body.dark-tiles）。
         快照是直接拉瓦片 URL 重绘的，不经过页面 CSS，所以这里用同一组参数
         给瓦片套一遍 canvas 滤镜，否则深色模式会导出成浅色矢量底图。 */
      var isDark = state.basemap === 'dark';
      ctx.fillStyle = isDark ? '#0B1522' : '#E8EFF7'; ctx.fillRect(0, 0, W, H);

      /* 瓦片先落离屏画布，画完再整体滤镜合成（滤镜只作用于底图，不影响矢量层） */
      var tileCv = document.createElement('canvas');
      tileCv.width = W; tileCv.height = H;
      var tctx = tileCv.getContext('2d');

      var z = Math.round(map.getZoom());
      var nw = map.containerPointToLatLng([0, 0]);
      var se = map.containerPointToLatLng([size.x, size.y]);
      var pnw = map.project(nw, z), pse = map.project(se, z);
      var x0 = Math.floor(pnw.x / 256), x1 = Math.floor(pse.x / 256);
      var y0 = Math.floor(pnw.y / 256), y1 = Math.floor(pse.y / 256);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 420) {
        reject('当前视野过大，请放大到小区级别再导出快照');
        return;
      }
      var tpl = TILE_TPL[state.basemap === 'sat' ? 'sat' : 'vec'];
      var jobs = [];
      for (var tx = x0; tx <= x1; tx++) {
        for (var ty = y0; ty <= y1; ty++) {
          (function (tx, ty) {
            var url = tpl.replace('{s}', String((tx + ty) % 4 + 1))
              .replace('{x}', String(tx)).replace('{y}', String(ty)).replace('{z}', String(z));
            jobs.push(new Promise(function (res) {
              var img = new Image();
              img.crossOrigin = 'anonymous';
              var done = false;
              function fin() { if (!done) { done = true; res(); } }
              img.onload = function () {
                if (done) return; done = true;
                tctx.drawImage(img, (tx * 256 - pnw.x) * k, (ty * 256 - pnw.y) * k, 256 * k, 256 * k);
                res();
              };
              img.onerror = fin;
              setTimeout(fin, 6000);
              img.src = url;
            }));
          })(tx, ty);
        }
      }
      Promise.all(jobs).then(function () {
        /* 底图合成：深色模式套与页面 CSS 完全一致的滤镜 */
        if (isDark) {
          ctx.filter = 'invert(1) hue-rotate(185deg) brightness(.92) contrast(.92) saturate(.75)';
          ctx.drawImage(tileCv, 0, 0);
          ctx.filter = 'none';
        } else {
          ctx.drawImage(tileCv, 0, 0);
        }

        /* Leaflet 矢量画布：设施点位 / 等时圈 / 路网 / 建筑 / 网格热力 */
        var host = $('map').getBoundingClientRect();
        Array.prototype.forEach.call(document.querySelectorAll('#map canvas'), function (c2) {
          try {
            var r = c2.getBoundingClientRect();
            if (!r.width || !r.height) return;
            ctx.drawImage(c2, (r.left - host.left) * k, (r.top - host.top) * k, r.width * k, r.height * k);
          } catch (e) { }
        });
        drawDomMarkers(ctx, k);
        drawMapDecor(ctx, W, H, k);
        resolve({ cv: cv, w: W, h: H });
      });
    });
  }

  /* divIcon 标记（起点圆点 / 中心针 / 沙盘补建图钉）不在 canvas 上，需补画 */
  function domColor(el) {
    function isBad(v) {
      if (!v || v === 'rgba(0, 0, 0, 0)' || v === 'transparent') return true;
      var m = v.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
      if (!m) return true;
      var r = +m[1], g = +m[2], b = +m[3];
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      return mx < 45 || mn > 235;   /* 近黑（默认边框）与近白（底色）都无效 */
    }
    var cands = [];
    var nodes = [el].concat(Array.prototype.slice.call(el.querySelectorAll('*')));
    nodes.forEach(function (n) {
      var st = getComputedStyle(n);
      cands.push(st.backgroundColor, st.borderTopColor);
      ['::before', '::after'].forEach(function (ps) {
        try {
          var s2 = getComputedStyle(n, ps);
          cands.push(s2.backgroundColor, s2.borderTopColor);
        } catch (e) { }
      });
    });
    for (var i = 0; i < cands.length; i++) if (!isBad(cands[i])) return cands[i];
    return '#1F5FE0';
  }
  function drawDomMarkers(ctx, k) {
    map.eachLayer(function (lyr) {
      if (!lyr.getLatLng || !lyr.getElement) return;
      if (!(lyr instanceof L.Marker)) return;
      var el = lyr.getElement();
      if (!el) return;
      var st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') return;
      var r0 = el.getBoundingClientRect();
      if (!r0.width || !r0.height) return;
      var p = map.latLngToContainerPoint(lyr.getLatLng());
      var x = p.x * k, y = p.y * k;
      var col = domColor(el);
      var html = el.innerHTML || '';
      var r = Math.max(4, r0.width / 2 * k * 0.92);
      ctx.save();
      if (/lp-pin|sb-pin|sb-rec/.test(html) || r0.height > r0.width * 1.2) {
        /* 水滴图钉 */
        var hh = Math.max(12, r0.height * k * 0.92);
        ctx.beginPath();
        ctx.arc(x, y - hh + r, r, Math.PI * 0.74, Math.PI * 0.26, false);
        ctx.lineTo(x, y);
        ctx.closePath();
        ctx.fillStyle = col; ctx.fill();
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y - hh + r, r * 0.4, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = col; ctx.fill();
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2; ctx.stroke();
        if (/\bfocus\b/.test(el.className || '')) {
          ctx.beginPath(); ctx.arc(x, y, r + 4.5, 0, Math.PI * 2);
          ctx.strokeStyle = '#1F5FE0'; ctx.lineWidth = 2; ctx.stroke();
        }
      }
      ctx.restore();
    });
  }

  /* 指北针 + 比例尺 */
  function drawMapDecor(ctx, W, H, k) {
    /* 指北针 */
    var nx = W - 32, ny = 32;
    ctx.save();
    ctx.beginPath(); ctx.arc(nx, ny, 15, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fill();
    ctx.strokeStyle = 'rgba(13,27,42,.15)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(nx, ny - 9); ctx.lineTo(nx + 5.4, ny + 7); ctx.lineTo(nx, ny + 3.4); ctx.lineTo(nx - 5.4, ny + 7);
    ctx.closePath();
    ctx.fillStyle = '#1F5FE0'; ctx.fill();
    ctx.restore();
    TX(ctx, 'N', nx, ny - 17, FN(9, '700'), SK.ink2, 'center');

    /* 比例尺 */
    var mid = map.containerPointToLatLng([0, Math.round(map.getSize().y / 2)]);
    var a = map.latLngToContainerPoint(mid);
    var b = map.latLngToContainerPoint([mid.lat, mid.lng + 0.004]);
    var dx = Math.abs(b.x - a.x) || 1;
    var mPerCanvasPx = map.distance(mid, [mid.lat, mid.lng + 0.004]) / dx / k;
    var meters = mPerCanvasPx * 110;
    var nice = [50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 10000];
    var m = nice[nice.length - 1];
    for (var i = 0; i < nice.length; i++) { if (nice[i] >= meters) { m = nice[i]; break; } }
    var barW = m / mPerCanvasPx;
    var sx = 16, sy = H - 18;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    rr(ctx, sx - 7, sy - 21, barW + 60, 30, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(13,27,42,.12)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#0D1B2A'; ctx.fillRect(sx, sy - 7, barW / 2, 4);
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(sx + barW / 2, sy - 7, barW / 2, 4);
    ctx.strokeStyle = '#0D1B2A'; ctx.lineWidth = 1; ctx.strokeRect(sx, sy - 7, barW, 4);
    ctx.restore();
    TX(ctx, (m >= 1000 ? (m / 1000) + ' km' : m + ' m'), sx + barW + 6, sy - 3, FN(10, '600'), SK.ink2);
  }

  /* ---------- 2. 分析数据（与右侧面板同源） ---------- */
  function snapshotData() {
    var d = {
      kind: 'region', title: '研究区总览', sub: '20 个居住起点 · 6 个组团',
      score: null, grade: '', rank: '', scoreCap: '', kpi: [], rows: [], radar: null,
      meta: '', centerName: '研究区', coverMode: false
    };
    var modeTxt = state.mode === 'elder' ? '适老步速 60 m/min' : '标准步速 80 m/min';

    /* ① 中心为 20 个小区之一 → 官方口径（等时圈 × 设施叠加） */
    if (center && center.type === 'origin' && APP.facMetrics) {
      var fm = APP.facMetrics(center.fid, state.mode);
      if (fm) {
        var o = fm.origin || {};
        d.kind = 'origin'; d.centerName = o.name || center.name;
        d.title = o.name || center.name;
        d.sub = [o.community, o.group, '起点 ' + o.fid, modeTxt].filter(Boolean).join(' · ');
        d.score = fm.total; d.grade = fm.grade; d.rank = fm.rank;
        d.scoreCap = '生活圈综合得分 · 五维合成（供给30/人均20/步行20/路网15/适老15）';
        var pdS = popD(center.fid), pcS = groupPerK(center.fid, state.mode);
        d.kpi = [
          { k: '六小类设施', v: fm.total6 + ' 处' },
          { k: '服务人口', v: pdS.pop + ' 人' },
          { k: '组团人均', v: pcS.toFixed(1) + ' 处/千人' },
          { k: '民生型', v: fm.livelihood + ' 处' }
        ];
        d.rows = SIX6.map(function (c) {
          return { name: SIX6_S[c], color: SIX6_C[c], n: fm.counts[c], base: fm.bases[c], rate: fm.rates[c] * 100 };
        });
        d.rows.push({ name: '民生型', color: '#1F5FE0', n: fm.livelihood, base: fm.bases.livelihood, rate: fm.rates.livelihood * 100 });
        d.rows.push({ name: '消费型', color: '#F59E0B', n: fm.consume, base: fm.bases.consume, rate: fm.rates.consume * 100 });
        /* 雷达与右侧「设施结构」完全同源：六小类相对配置指数（0–100），不再用被截断的达标率 */
        d.radar = {
          vals: SIX6.map(function (c) { return (fm.clsIdx && fm.clsIdx[c] != null) ? fm.clsIdx[c] / 100 : fm.rates[c]; }),
          labels: SIX6.map(function (c) { return SIX6_S[c]; })
        };
        d.radarTitle = '六小类相对配置指数（0–100）';
        var dimTxt = fm.dims ? ['供给 ' + Math.round(fm.dims.supply), '人均 ' + Math.round(fm.dims.percap),
          '步行 ' + Math.round(fm.dims.walk), '路网 ' + Math.round(fm.dims.road),
          '适老 ' + Math.round(fm.dims.elder)].join(' / ') : '';
        d.meta = '口径：15 分钟步行等时圈（真实路网，' + modeTxt + '）× 设施点空间叠加；配置基准 = 20 个小区同口径圈内计数的中位数；' +
          '综合得分 = 五维合成（供给 30 / 人均 20 / 步行效率 20 / 路网顺直 15 / 适老公平 15，各维在 20 小区内 min–max 标准化后加权，不做截断）' +
          (dimTxt ? '；本小区五维得分：' + dimTxt : '') +
          '。人口口径：服务人口 = 小区户数 × 2.47（呈贡区七普家庭户均人口），人均 = 六小类设施 ÷ 人口 × 1000。';
        return d;
      }
    }

    /* ② 自定义中心 + 已体检 → 网格估算口径 */
    if (A) {
      d.kind = 'grid'; d.centerName = A.centerName;
      d.title = A.centerName;
      d.sub = ['自定义中心点 · 网格体检（估算口径）', A.t + ' 分钟 × ' + A.v + ' m/min', modeTxt].join(' · ');
      d.score = A.total;
      d.grade = A.total >= 90 ? '优秀' : A.total >= 75 ? '良好' : A.total >= 60 ? '中等' : '较差';
      d.scoreCap = '网格体检总分 · 覆盖率加权（估算口径，仅供对照）';
      d.kpi = [
        { k: '采样格', v: A.nCells + ' 格' },
        { k: '盲区格次', v: String(A.blindCells) },
        { k: '圈内设施', v: (A.inAll || 0) + ' 处' },
        { k: '网格精度', v: A.cell + ' m' }
      ];
      d.coverMode = true;
      d.rows = CLS.map(function (c, i) {
        var cv = A.cover[i] * 100;
        return { name: c.short, color: c.c, n: null, base: null, rate: cv, right: (100 - cv) };
      });
      d.radar = { vals: CLS.map(function (c, i) { return A.cover[i]; }), labels: CLS.map(function (c) { return c.short; }) };
      d.meta = '口径：' + (A.net ? '真实路网 Dijkstra' : '直线距离 × 绕行 1.35') + ' · ' +
        (A.strategy === 'fine' ? '精细网格（逐格评估）' : '分级网格＋IDW') + ' · 格距 ' + A.cell + ' m · 共 ' + A.nCells +
        ' 个采样格；覆盖率 = 可达采样格占比，盲区率 = 100% − 覆盖率。属估算口径，结论以官方等时圈口径为准。';
      return d;
    }

    /* ③ 未设定中心 → 研究区 20 个小区均值 */
    var FSX = window.APP_DATA.facStructure;
    if (FSX) {
      var tab = FSX[state.mode === 'elder' ? 'elder' : 'std'];
      var keys = Object.keys(tab);
      var sc = 0, sw = 0;
      var vals = [];
      d.sub = '20 个居住起点均值 · ' + modeTxt;
      d.rows = SIX6.map(function (c) {
        var arr = keys.map(function (k2) { return tab[k2][c] || 0; }).sort(function (a2, b2) { return a2 - b2; });
        var base = Math.ceil((arr[9] + arr[10]) / 2);
        var sum = keys.reduce(function (a3, k3) { return a3 + (tab[k3][c] || 0); }, 0);
        var v = keys.reduce(function (a4, k4) { return a4 + Math.min(1, (tab[k4][c] || 0) / (base || 1)); }, 0) / keys.length;
        var w = (c === '生活服务' || c === '购物与便利') ? 1 : 1.5;
        sc += w * v; sw += w;
        vals.push(v);
        return { name: SIX6_S[c], color: SIX6_C[c], n: Math.round(sum / keys.length), base: base, rate: v * 100 };
      });
      var SCX = window.APP_DATA.score, sm = state.mode === 'elder' ? 'elder' : 'std';
      d.score = SCX ? Object.keys(SCX[sm]).reduce(function (a, k) { return a + SCX[sm][k].total; }, 0) / 20 : sc / sw * 100;
      d.grade = d.score >= 85 ? '优秀' : d.score >= 75 ? '良好' : d.score >= 60 ? '中等' : d.score >= 45 ? '偏弱' : '短板突出';
      d.scoreCap = '研究区 20 个小区平均得分 · 五维合成';
      d.kpi = [
        { k: '研究区设施', v: FSX.meta.total + ' 处' },
        { k: '民生型', v: FSX.meta.livelihood + ' 处' },
        { k: '消费型', v: FSX.meta.consume + ' 处' },
        { k: '居住起点', v: '20 个' }
      ];
      d.radar = { vals: vals, labels: SIX6.map(function (c) { return SIX6_S[c]; }) };
      d.radarTitle = '20 小区平均达标率雷达';
      d.meta = '口径：研究区 20 个小区 15 分钟等时圈（' + modeTxt + '）× 设施点叠加；表中数量为 20 个小区的平均值，基准为中位数；达标率 = min(数量 ÷ 基准, 1)。选中任一小区后可导出该小区的完整体检快照。';
    }
    return d;
  }

  /* ---------- 3. 右侧分析栏 ---------- */
  function drawSide(c, x, y, w, d, maxH) {
    var cy = y;

    /* 卡片一：综合得分 */
    if (d.score !== null && d.score !== undefined) {
      var h1 = 108;
      cardBox(c, x, cy, w, h1, 12);
      TX(c, '综合得分', x + 15, cy + 24, FN(11, '600'), SK.ink3);
      var col = sColor(d.score);
      var num = (+d.score).toFixed(1);
      c.save(); c.font = FN(38, '700'); var nw2 = c.measureText(num).width; c.restore();
      TX(c, num, x + 15, cy + 68, FN(38, '700'), col);
      TX(c, '/100', x + 20 + nw2, cy + 68, FN(11), SK.ink3);
      /* 等级 / 排名 */
      var tag = d.grade || '';
      c.save(); c.font = FN(11, '600'); var tw = c.measureText(tag).width; c.restore();
      var bx = x + w - 15 - Math.max(52, tw + 18), by = cy + 12;
      c.fillStyle = col + '1A'; rr(c, bx, by, Math.max(52, tw + 18), 22, 6); c.fill();
      TX(c, tag, bx + Math.max(52, tw + 18) / 2, by + 15, FN(11, '600'), col, 'center');
      TX(c, d.rank ? ('第 ' + d.rank + ' / 20 位') : '', x + w - 15, cy + 56, FN(10.5), SK.ink2, 'right');
      /* 进度条 */
      c.fillStyle = '#E9F0F8'; rr(c, x + 15, cy + 84, w - 30, 6, 3); c.fill();
      c.fillStyle = col; rr(c, x + 15, cy + 84, Math.max(4, (w - 30) * Math.min(1, d.score / 100)), 6, 3); c.fill();
      TX(c, d.scoreCap, x + 15, cy + 100, FN(9), SK.ink3);
      cy += h1 + 12;
    }

    /* 卡片二：关键指标 */
    var cells = d.kpi.slice(0, 4);
    if (cells.length) {
      var rowsN = Math.ceil(cells.length / 2);
      var h2 = 22 + rowsN * 44 + 8;
      cardBox(c, x, cy, w, h2, 12);
      TX(c, '关键指标', x + 15, cy + 20, FN(11, '600'), SK.ink3);
      cells.forEach(function (it, i) {
        var cxx = x + 15 + (i % 2) * ((w - 30) / 2);
        var cyy = cy + 30 + Math.floor(i / 2) * 44;
        var cw = (w - 30) / 2 - 6;
        c.fillStyle = SK.soft; rr(c, cxx, cyy, cw, 38, 8); c.fill();
        TX(c, it.k, cxx + 10, cyy + 15, FN(9.5), SK.ink3);
        TX(c, String(it.v), cxx + 10, cyy + 31, FN(14, '700'), SK.ink);
      });
      cy += h2 + 12;
    }

    /* 卡片三：类别配置 / 覆盖率 */
    if (d.rows.length) {
      var rh = 25;
      var h3 = 30 + d.rows.length * rh + 12;
      cardBox(c, x, cy, w, h3, 12);
      TX(c, d.coverMode ? '六类覆盖率与盲区' : '六小类配置达标率（圈内 / 基准）', x + 15, cy + 20, FN(11, '600'), SK.ink3);
      TX(c, d.coverMode ? '覆盖率 / 盲区' : '圈内 / 基准', x + w - 15, cy + 20, FN(9), SK.ink3, 'right');
      var nameW = 62, numW = d.coverMode ? 0 : 56, rateW = 34;
      var barX = x + 15 + nameW + numW + 8;
      var barW = w - 30 - nameW - numW - rateW - 16;
      d.rows.forEach(function (r0, i) {
        var ry = cy + 32 + i * rh;
        if (i === 6) {   /* 大类分隔线 */
          c.strokeStyle = SK.line; c.lineWidth = 1;
          c.beginPath(); c.moveTo(x + 12, ry - 2); c.lineTo(x + w - 12, ry - 2); c.stroke();
        }
        c.fillStyle = r0.color; rr(c, x + 15, ry + 4, 8, 8, 2); c.fill();
        TX(c, r0.name, x + 28, ry + 12, FN(10.5, (i >= 6 ? '700' : '')), i >= 6 ? SK.ink : SK.ink2);
        if (!d.coverMode) {
          TX(c, r0.n + ' / ' + r0.base, x + 15 + nameW, ry + 12, FN(10), SK.ink2);
        }
        c.fillStyle = '#EAF0F7'; rr(c, barX, ry + 4, barW, 8, 4); c.fill();
        c.fillStyle = sColor(r0.rate);
        rr(c, barX, ry + 4, Math.max(3, barW * Math.min(1, r0.rate / 100)), 8, 4); c.fill();
        TX(c, Math.round(r0.rate) + '%', x + w - 15, ry + 12, FN(10, '700'), sColor(r0.rate), 'right');
      });
      cy += h3 + 12;
    }

    /* 卡片四：雷达图 */
    if (d.radar) {
      var h4 = Math.min(250, Math.max(190, maxH ? (y + maxH - cy - 96) : 250));
      if (h4 >= 180) {
        cardBox(c, x, cy, w, h4, 12);
        TX(c, d.radarTitle || (d.coverMode ? '分类覆盖率雷达' : '六小类达标率雷达'), x + 15, cy + 20, FN(11, '600'), SK.ink3);
        var R = Math.min((w - 60) / 2, (h4 - 46) / 2 - 8);
        drawRadar(c, x + w / 2, cy + 30 + (h4 - 46) / 2, R, d.radar.vals, d.radar.labels, SK.blue);
        cy += h4 + 12;
      }
    }

    /* 卡片五：填充分区（结论摘要） */
    var rest = (y + (maxH || 0)) - cy - 12;
    if (rest > 70) {
      cardBox(c, x, cy, w, rest, 12);
      TX(c, '图上要素', x + 15, cy + 22, FN(11, '600'), SK.ink3);
      var lines = [
        '· 彩色圆点：研究区设施点位（六小类按类别着色）',
        '· 绿色/蓝色环带：5 / 10 / 15 分钟步行等时圈',
        '· 深蓝圆点：居住小区起点；水滴图钉：中心点与方案沙盘补建点位',
        '· 橙色虚线：当前步行范围边界；灰色线：步行路网'
      ];
      var ly = cy + 40;
      lines.forEach(function (s) { ly = wrapText(c, s, x + 15, ly, w - 30, 15, FN(9.5), SK.ink2); });
    }
    return cy;
  }

  function drawRadar(c, cx, cy, R, vals, labels, color) {
    var n = vals.length;
    function pt(i, f) {
      var a = -Math.PI / 2 + i / n * Math.PI * 2;
      return [cx + R * f * Math.cos(a), cy + R * f * Math.sin(a)];
    }
    c.save();
    [0.25, 0.5, 0.75, 1].forEach(function (f) {
      c.beginPath();
      for (var i = 0; i < n; i++) { var q = pt(i, f); if (i === 0) c.moveTo(q[0], q[1]); else c.lineTo(q[0], q[1]); }
      c.closePath();
      if (f === 1) { c.fillStyle = '#FBFDFF'; c.fill(); }
      c.strokeStyle = '#E4EBF4'; c.lineWidth = 1; c.stroke();
    });
    for (var a1 = 0; a1 < n; a1++) {
      var q1 = pt(a1, 1);
      c.beginPath(); c.moveTo(cx, cy); c.lineTo(q1[0], q1[1]);
      c.strokeStyle = '#EFF4FA'; c.lineWidth = 1; c.stroke();
    }
    c.beginPath();
    for (var j = 0; j < n; j++) {
      var p2 = pt(j, Math.max(0.03, Math.min(1, vals[j])));
      if (j === 0) c.moveTo(p2[0], p2[1]); else c.lineTo(p2[0], p2[1]);
    }
    c.closePath();
    c.fillStyle = 'rgba(31,95,224,.18)'; c.fill();
    c.strokeStyle = color; c.lineWidth = 1.8; c.stroke();
    for (var m = 0; m < n; m++) {
      var pm = pt(m, Math.max(0.03, Math.min(1, vals[m])));
      c.beginPath(); c.arc(pm[0], pm[1], 3, 0, Math.PI * 2);
      c.fillStyle = '#fff'; c.fill(); c.strokeStyle = color; c.lineWidth = 1.6; c.stroke();
    }
    for (var t = 0; t < n; t++) {
      var l = pt(t, 1.22);
      var anch = Math.abs(l[0] - cx) < 12 ? 'center' : (l[0] > cx ? 'left' : 'right');
      TX(c, labels[t], l[0], l[1], FN(9.5), SK.ink2, anch, 'middle');
      TX(c, Math.round(vals[t] * 100) + '%', l[0], l[1] + 12, FN(9.5, '700'), color, anch, 'middle');
    }
    c.restore();
  }

  /* ---------- 4. 图例卡（地图下方） ---------- */
  function drawLegend(c, x, y, w, h, d) {
    cardBox(c, x, y, w, h, 12);
    TX(c, '图例', x + 15, y + 20, FN(11, '600'), SK.ink3);
    var items = d.coverMode
      ? CLS.map(function (cc) { return { c: cc.c, t: cc.short }; })
      : SIX6.map(function (cc) { return { c: SIX6_C[cc], t: SIX6_S[cc] }; });
    var per = (w - 30) / Math.max(1, items.length);
    items.forEach(function (it, i) {
      var ix = x + 15 + i * per;
      c.fillStyle = it.c; rr(c, ix, y + 34, 9, 9, 2.5); c.fill();
      TX(c, it.t, ix + 13, y + 42, FN(10), SK.ink2);
    });
    /* 等时圈 + 起点 */
    var ly = y + 64;
    TX(c, '等时圈', x + 15, ly + 8, FN(10), SK.ink3);
    var bx = x + 58;
    ISO_LV.forEach(function (lv) {
      c.fillStyle = lv.c; rr(c, bx, ly, 22, 10, 2); c.fill();
      TX(c, lv.l + ' min', bx + 27, ly + 8, FN(9.5), SK.ink2);
      bx += 74;
    });
    c.beginPath(); c.arc(bx + 5, ly + 5, 4.5, 0, Math.PI * 2);
    c.fillStyle = '#1F5FE0'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 1.6; c.stroke();
    TX(c, '小区起点', bx + 14, ly + 8, FN(9.5), SK.ink2);
  }

  /* ---------- 5. 合成整图 ---------- */
  function composeSnapshot(mc, d) {
    var PAD = 26, GAP = 18, HEAD = 96, FOOT = 92, SIDE = 396, LEG = 96;
    var MAP_W = mc.w, MAP_H = mc.h;
    var leftH = MAP_H + 14 + LEG;
    /* 先估算右栏高度（最坏情况） */
    var sideNeed = (d.score != null ? 120 : 0) + (d.kpi.length ? 22 + Math.ceil(d.kpi.length / 2) * 44 + 20 : 0) +
      (d.rows.length ? 42 + d.rows.length * 25 : 0) + 262;
    var rowH = Math.max(leftH, sideNeed);
    var W = PAD + MAP_W + GAP + SIDE + PAD;
    var H = HEAD + rowH + FOOT + PAD;

    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    c.fillStyle = SK.bg; c.fillRect(0, 0, W, H);

    /* 顶部标题 */
    c.fillStyle = SK.blue; rr(c, PAD, 30, 4, 26, 2); c.fill();
    TX(c, '时空把脉 · 15 分钟宜居生活圈体检快照', PAD + 14, 42, FN(19, '700'), SK.ink);
    TX(c, (d.title || '') + (d.sub ? '　|　' + d.sub : ''), PAD + 14, 64, FN(11), SK.ink2);
    TX(c, '底图 © 高德地图 · 坐标系 GCJ-02 · 数据来自本项目空间分析成果', PAD + 14, 82, FN(9.5), SK.ink3);
    if (d.score != null) {
      var pillW = 196, pillH = 54, px = W - PAD - pillW, py = 20;
      c.fillStyle = '#fff'; rr(c, px, py, pillW, pillH, 10); c.fill();
      c.strokeStyle = SK.line; c.lineWidth = 1; c.stroke();
      var col = sColor(d.score);
      c.fillStyle = col; rr(c, px, py, 4, pillH, 2); c.fill();
      var num = (+d.score).toFixed(1);
      c.save(); c.font = FN(28, '700'); var nw2 = c.measureText(num).width; c.restore();
      TX(c, num, px + 16, py + 34, FN(28, '700'), col);
      TX(c, '/100', px + 21 + nw2, py + 34, FN(11), SK.ink3);
      TX(c, (d.grade || '') + (d.rank ? ' · 第 ' + d.rank + ' / 20 位' : ''), px + 16, py + 47, FN(10), SK.ink2);
    }
    c.strokeStyle = '#D8E3F0'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(PAD, HEAD - 4.5); c.lineTo(W - PAD, HEAD - 4.5); c.stroke();

    /* 地图 + 图例 */
    c.drawImage(mc.cv, PAD, HEAD);
    c.strokeStyle = '#D6E1EE'; c.lineWidth = 1; c.strokeRect(PAD + .5, HEAD + .5, MAP_W - 1, MAP_H - 1);
    drawLegend(c, PAD, HEAD + MAP_H + 14, MAP_W, LEG, d);

    /* 右侧分析 */
    drawSide(c, PAD + MAP_W + GAP, HEAD, SIDE, d, rowH);

    /* 底部口径 */
    var fy = HEAD + rowH + 14;
    cardBox(c, PAD, fy, W - PAD * 2, FOOT - 14, 10);
    TX(c, '口径说明', PAD + 15, fy + 22, FN(11, '600'), SK.ink);
    wrapText(c, d.meta || '口径：15 分钟步行等时圈 × 设施点空间叠加。', PAD + 15, fy + 39, W - PAD * 2 - 30, 14, FN(9.5), SK.ink3);
    TX(c, '导出于 ' + new Date().toLocaleString('zh-CN', { hour12: false }) +
      ' · 本图为页面本地合成，未经后端渲染', PAD + 15, fy + FOOT - 26, FN(9), SK.ink3);
    return cv;
  }

  function showSnapshot(url, blob) {
    var name = '体检快照_' + (d_snapName() || '研究区') + '_' + stamp() + '.png';
    var card = document.querySelector('#lpModal .lp-modal-card');
    if (card) card.classList.add('is-wide');
    openModal('体检快照预览',
      '<img class="snap-img" src="' + url + '" alt="体检快照">' +
      '<div class="snap-actions">' +
      '<button class="lp-btn" id="snapClose">关闭</button>' +
      '<button class="lp-btn lp-primary" id="snapDl">下载 PNG</button>' +
      '</div>' +
      '<p class="snap-tip">图中包含：底图与全部矢量图层（设施点位 / 等时圈 / 路网 / 建筑 / 网格热力）、起点与沙盘补建点位、比例尺与指北针、综合得分、关键指标、六小类配置达标率表、六小类相对配置指数雷达、图例与口径说明。以上数值与右侧「总览 / 设施结构」面板完全同源。</p>');
    var dl = document.getElementById('snapDl');
    var cl = document.getElementById('snapClose');
    function close() {
      document.getElementById('lpModal').classList.remove('is-on');
      if (card) card.classList.remove('is-wide');
    }
    if (dl) dl.addEventListener('click', function () { downloadBlob(blob, name); toast('快照已导出 PNG'); });
    if (cl) cl.addEventListener('click', close);
  }
  function d_snapName() {
    if (center && center.name) return center.name;
    if (A && A.centerName) return A.centerName;
    return '';
  }

  function exportImage() {
    if (document.body.classList.contains('is-3d')) { toast('三维视图暂不支持导出，请切回二维'); return; }
    var btn = $('btnExportImg');
    var old = btn.textContent;
    btn.disabled = true; btn.textContent = '正在合成…';
    buildMapCanvas().then(function (mc) {
      var d = snapshotData();
      var cv = composeSnapshot(mc, d);
      var url = null;
      try { url = cv.toDataURL('image/png'); } catch (e) { url = null; }
      return new Promise(function (res) {
        cv.toBlob(function (b) { res({ blob: b, url: url }); }, 'image/png');
      });
    }).then(function (r) {
      btn.disabled = false; btn.textContent = old;
      if (!r.blob || !r.url) { toast('导出失败：底图跨域限制，请改用系统截图'); return; }
      showSnapshot(r.url, r.blob);
    })['catch'](function (e) {
      btn.disabled = false; btn.textContent = old;
      toast(typeof e === 'string' ? e : '导出失败，请重试');
    });
  }

  /* =======================================================
     导出报告（独立 HTML）
     ======================================================= */
  var REP_CSS =
    'body{font-family:system-ui,"Microsoft YaHei",sans-serif;background:#F4F7FB;color:#0D1B2A;margin:0;padding:24px}' +
    '.wrap{max-width:640px;margin:0 auto;background:#fff;border-radius:14px;padding:22px 24px;box-shadow:0 10px 40px rgba(16,42,74,.12)}' +
    'h1{font-size:18px;margin:0 0 6px}.sub{font-size:11.5px;color:#48596D;line-height:1.8;margin:0 0 14px}' +
    '.lp-rep-score{text-align:center;padding:6px 0 10px;border-bottom:1px dashed #E4EBF4}' +
    '.lp-score-num{font-size:38px;font-weight:700;line-height:1.1}.lp-score-num span{font-size:13px;font-weight:500;color:#8595A8}' +
    '.lp-score-cap{font-size:11px;color:#48596D;margin:3px 0 8px}' +
    '.lp-score-bar{height:6px;border-radius:3px;background:#EAF0F7;overflow:hidden}.lp-score-bar i{display:block;height:100%}' +
    '.lp-score-meta{font-size:10px;color:#8595A8;margin-top:7px}' +
    '.lp-kpis{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin:12px 0 4px}' +
    '.lp-kpi-c{background:#F7FAFE;border-radius:8px;padding:8px 4px;text-align:center}' +
    '.lp-kpi-c span{display:block;font-size:9.5px;color:#8595A8;margin-bottom:2px}' +
    '.lp-kpi-c b{font-size:15px}.lp-kpi-c b.bad{color:#E5484D}' +
    '.lp-rep-sect{font-size:11px;color:#48596D;font-weight:600;margin:14px 0 7px;padding-top:9px;border-top:1px dashed #E4EBF4}' +
    '.lp-bar-row{display:flex;align-items:center;gap:6px;margin-bottom:5px}' +
    '.lp-bar-name{width:46px;font-size:10.5px;color:#48596D;text-align:right}' +
    '.lp-bar-track{flex:1;height:10px;background:#EAF0F7;border-radius:3px;overflow:hidden}.lp-bar-track i{display:block;height:100%}' +
    '.lp-bar-val{width:28px;font-size:10.5px;text-align:right;font-weight:600}' +
    '.lp-radar{display:block;margin:0 auto;max-width:100%}' +
    '.lp-tb-head,.lp-tb-row{display:grid;grid-template-columns:64px 48px 48px 1fr 30px;gap:4px;align-items:center}' +
    '.lp-tb-head{font-size:9.5px;color:#8595A8;margin-bottom:4px}.lp-tb-head span:not(:first-child){text-align:center}.lp-tb-head span:last-child{text-align:right}' +
    '.lp-tb-row{margin-bottom:5px;font-size:10.5px}' +
    '.lp-tb-cat{display:flex;align-items:center;gap:5px;color:#48596D}.lp-tb-cat i{width:8px;height:8px;border-radius:2px}' +
    '.lp-tb-row b{font-weight:600;color:#48596D;text-align:center}.lp-tb-row b.bad{color:#E5484D}' +
    '.lp-tb-bar{height:7px;background:#FDECEC;border-radius:3px;overflow:hidden}.lp-tb-bar i{display:block;height:100%;background:#E5484D}' +
    '.lp-tb-row em{font-style:normal;text-align:right;color:#8595A8}' +
    '.lp-rep-foot{font-size:9.5px;color:#8595A8;margin-top:10px;line-height:1.6}' +
    '.tbl{width:100%;border-collapse:collapse;font-size:10.5px;margin:2px 0 8px}' +
    '.tbl th{text-align:left;color:#8595A8;font-weight:600;border-bottom:1px solid #E4EBF4;padding:5px 3px;white-space:nowrap}' +
    '.tbl td{padding:4px 3px;border-bottom:1px solid #F2F6FB;color:#243447}' +
    '.tbl td.n{text-align:right;font-variant-numeric:tabular-nums}' +
    '.tbl tr.hl td{background:#F4F9FF;font-weight:600}' +
    '.bdg{display:inline-block;padding:1px 6px;border-radius:99px;font-size:9.5px;line-height:1.6}' +
    '.bdg.a{background:#E8F5EE;color:#0B7A57}.bdg.b{background:#EAF1FE;color:#1F5FE0}' +
    '.bdg.c{background:#FFF6E5;color:#9A6A00}.bdg.d{background:#FDECEC;color:#B4232A}' +
    '.kv{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:6px 0 8px}' +
    '.kv div{background:#F7FAFE;border-radius:8px;padding:7px 9px;font-size:10.5px;color:#48596D}' +
    '.kv b{display:block;font-size:14px;color:#0D1B2A;margin-top:2px}' +
    /* —— 规划建议模块 —— */
    '.adv-sum{background:#F7FAFE;border-left:2px solid #1F5FE0;border-radius:0 8px 8px 0;padding:8px 10px;font-size:10.5px;color:#243447;line-height:1.75;margin:6px 0 2px}' +
    '.adv-sum b{color:#1F5FE0}' +
    '.adv-h{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:#243447;margin:13px 0 5px}' +
    '.adv-h i{width:3px;height:12px;border-radius:2px;background:#1F5FE0;flex:0 0 auto}' +
    '.adv-h i.rd{background:#E5484D}.adv-h i.gn{background:#0B7A57}.adv-h i.or{background:#E8A33D}' +
    '.adv-h em{font-style:normal;font-weight:500;font-size:9px;color:#8595A8;margin-left:auto;letter-spacing:.2px}' +
    '.adv-li{display:flex;gap:7px;padding:6px 0;border-bottom:1px dashed #F2F6FB}' +
    '.adv-li:last-child{border-bottom:0;padding-bottom:2px}' +
    '.adv-tag{flex:0 0 auto;height:15px;line-height:15px;padding:0 5px;border-radius:4px;font-size:9px;font-weight:600;color:#fff;background:#E5484D;margin-top:1px}' +
    '.adv-tag.p1{background:#E8A33D}.adv-tag.p2{background:#8595A8}' +
    '.adv-tx{flex:1;min-width:0}' +
    '.adv-tx>b{font-size:10.5px;color:#0D1B2A;font-weight:600;display:block;margin-bottom:2px}' +
    '.adv-tx p{margin:0;font-size:9.5px;color:#48596D;line-height:1.7}' +
    '.adv-tx p b{display:inline;font-weight:600;color:#1B2C42}' +
    '.adv-tx p em{font-style:normal;color:#8595A8}' +
    '.adv-tx code{background:#F2F6FB;border-radius:3px;padding:0 3px;font-family:ui-monospace,Consolas,monospace;font-size:9px;color:#1F5FE0}' +
    '.adv-goal{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:7px 0 3px}' +
    '.adv-goal div{background:#F7FAFE;border-radius:8px;padding:7px 9px;font-size:9px;color:#48596D;line-height:1.55}' +
    '.adv-goal b{display:block;font-size:12px;color:#0D1B2A;margin-bottom:1px}' +
    '.adv-goal b i{font-style:normal;font-size:9px;color:#8595A8;font-weight:500}' +
    '.foot{font-size:10px;color:#8595A8;margin-top:16px;line-height:1.7}';

  /* =======================================================
     导出报告（独立 HTML · 全局数据综合）
     数据源：顶部 KPI + 右侧「总览 / 设施结构 / 均等性 / 步行可达 / 短板与规划」
            + 左侧网格体检（仅当已生成，作为附加章节）
     —— 不再要求先点「开始体检」，未选中心也能导出全区报告
     ======================================================= */
  var CLSN = {
    '菜市场与生鲜': '菜市场与生鲜', '医疗健康': '医疗健康', '养老托幼': '养老托幼',
    '生活服务': '生活服务', '购物与便利': '购物与便利', '文体休闲': '文体休闲'
  };

  function repGradeBadge(g) {
    var cl = /优秀/.test(g) ? 'a' : /良好/.test(g) ? 'b' : /中等/.test(g) ? 'c' : 'd';
    return '<span class="bdg ' + cl + '">' + g + '</span>';
  }
  function repNum(v, d) { return (v == null || isNaN(v)) ? '—' : Number(v).toFixed(d == null ? 1 : d); }

  /* =======================================================
     规划建议生成器（报告专用 · 纯规则推导，无估算、无随机）
     可用实测数据：五维 dims / 六小类 counts·bases·rates /
                   路网 walk.rEff·eff·detour / 障碍 obs.total·高·中·低·near /
                   人口 population.groups / 全区 meta.obsByType·detourAvg
     ======================================================= */
  var ADV_DN = { supply: '设施供给', percap: '人均配置', walk: '步行效率', road: '路网顺直', elder: '适老公平' };
  var ADV_MS = { '菜市场与生鲜': 1, '医疗健康': 1, '养老托幼': 1, '文体休闲': 1 };
  var ADV_OT = { '断头路': '断头路', '阻隔障碍': '围合阻隔', '铁路穿越点': '铁路穿越', '待修复缺口': '待修复缺口' };
  var ADV_LV = { '5': '5 分钟', '10': '10 分钟', '15': '15 分钟' };
  var ADV_PRI = { P0: 0, P1: 1, P2: 2 };

  function advH(title, note, cls) {
    return '<div class="adv-h"><i class="' + (cls || '') + '"></i>' + title +
      (note ? '<em>' + note + '</em>' : '') + '</div>';
  }
  function advLi(tag, title, lines) {
    return '<div class="adv-li"><span class="adv-tag' + (tag === 'P1' ? ' p1' : tag === 'P2' ? ' p2' : '') + '">' + tag +
      '</span><div class="adv-tx"><b>' + title + '</b><p>' + lines.join('<br>') + '</p></div></div>';
  }
  function advSum(html) { return '<div class="adv-sum">' + html + '</div>'; }
  function advGoals(arr) {
    return '<div class="adv-goal">' + arr.map(function (x) {
      return '<div><b>' + x.v + '</b>' + x.l + '</div>';
    }).join('') + '</div>';
  }
  function repName(fid) {
    var o = S.origins.filter(function (x) { return String(x.fid) === String(fid); })[0];
    return o ? o.name : ('#' + fid);
  }

  /* ---------- 单点详情报告的规划建议 ---------- */
  function repAdvOne(fm, e, ob) {
    var L = [];
    var dims = fm.dims || {};
    var dk = ['supply', 'percap', 'walk', 'road', 'elder'];
    var srtD = dk.slice().sort(function (a, b) { return (dims[a] || 0) - (dims[b] || 0); });
    var k = S.kpi || {};
    var detAvg = DATA.walk && DATA.walk.meta ? DATA.walk.meta.detourAvg : null;
    var miss = SIX6.map(function (c) {
      var n = fm.counts[c] || 0, base = fm.bases[c] || 0;
      return { c: c, n: n, base: base, gap: Math.max(0, base - n), r: fm.rates[c] || 0, ix: (fm.clsIdx || {})[c] };
    }).filter(function (x) { return x.r < 0.999; }).sort(function (a, b) { return a.r - b.r; });
    var gapSum = miss.reduce(function (a, x) { return a + x.gap; }, 0);
    var zeroCls = miss.filter(function (x) { return x.n === 0; });
    var rateAvg = SIX6.reduce(function (a, c) { return a + (fm.rates[c] || 0); }, 0) / SIX6.length;

    /* 结论 */
    L.push(advSum('诊断结论：本小区综合得分 <b>' + fm.total.toFixed(1) + '</b> 分（' + fm.grade + '，全区第 <b>' +
      fm.rank + '</b> / 20）；五维最弱为 <b>' + ADV_DN[srtD[0]] + '（' + (dims[srtD[0]] || 0).toFixed(0) +
      '）</b>与 <b>' + ADV_DN[srtD[1]] + '（' + (dims[srtD[1]] || 0).toFixed(0) + '）</b>；六小类中 <b>' + miss.length +
      '</b> 类未达中位基准，合计缺口 <b>' + gapSum + '</b> 处' +
      (zeroCls.length ? '，其中 <b>' + zeroCls.map(function (x) { return CLSN[x.c]; }).join('、') + '</b> 整类缺失' : '') +
      '。改造顺序建议"先通后补、民生优先"：路网连通 → 民生四类 → 消费型与品质提升。'));

    /* 一、补通道 */
    L.push(advH('补通道（路网连通 · 先通后补）', 'P0 立即 / P1 中期 / P2 持续', 'rd'));
    if (e) {
      var effs = ['5', '10', '15'].map(function (lv) { return { lv: lv, e: e.eff[lv], r: e.rEff[lv], i: e.ideal[lv] }; });
      var worstLv = effs.slice().sort(function (a, b) { return a.e - b.e; })[0];
      var gap15 = Math.max(0, 1200 - e.rEff['15']);
      var r5p = Math.round(e.eff['5'] * 100), r10p = Math.round(e.eff['10'] * 100), r15p = Math.round(e.eff['15'] * 100);

      var CH = [];
      function ch(tag, title, lines) { CH.push({ t: tag, h: advLi(tag, title, lines) }); }

      if (ob && ob.total) {
        var near = (ob.near || []).slice(0, 3);
        var nearTxt = near.length ? near.map(function (x) {
          return '<code>' + x.id + '</code> ' + ADV_OT[x.type] + '（' + x.sub + '，' + x.d + ' m）';
        }).join('；') : '';
        var sevTxt = '（高 ' + (ob['高'] || 0) + ' / 中 ' + (ob['中'] || 0) + ' / 低 ' + (ob['低'] || 0) + '）';
        ch((ob['高'] || 0) > 0 ? 'P0' : 'P1', '打通圈内近端断头路与未连通缺口',
          ['15 分钟圈内障碍点 <b>' + ob.total + '</b> 处' + sevTxt + '。最近三处：' + (nearTxt || '—') + '。',
            '断头路与 2–5 m 级端点缺口是绕行放大的主因，也是单位成本最低的整治项。',
            '<em>建议：优先处置距圈心 300 m 内的中高等级端点，与"打通小区第二出入口"同步实施。</em>']);
      }
      if (detAvg) {
        var dPct = Math.abs(e.detour - detAvg) / detAvg * 100;
        if (e.detour > detAvg) {
          ch('P0', '围合阻隔专项核查（绕行高于全区均值）',
            ['路网绕行系数 <b>' + e.detour.toFixed(2) + '</b>，高于全区均值 ' + detAvg + '（<b>+' + dPct.toFixed(1) + '%</b>）。',
              '绕行系数偏高通常源于封闭式小区、园区/单位围合、跨铁路或快速路通道不足。',
              '<em>建议：核查出入口数量与朝向，协调开放内部支路穿行或增设人行过街开口。</em>']);
        } else {
          ch('P2', '路网整体顺直，无需大拆大建',
            ['路网绕行系数 <b>' + e.detour.toFixed(2) + '</b>，<b>优于</b>全区均值 ' + detAvg + '（低 ' + dPct.toFixed(1) + '%）。',
              '路网结构不是本小区的主要短板，投资应转向设施补缺与服务提升。',
              '<em>建议：只做接口级微改造（出入口无障碍、路口缘石坡化），不新开道路。</em>']);
        }
      }
      ch(e.eff['15'] < 0.8 ? 'P1' : 'P2', '提升步行空间效率（等效半径缺口 ' + Math.round(gap15) + ' m）',
        ['15 分钟等效半径 <b>' + e.rEff['15'] + ' m</b> / 理想 ' + e.ideal['15'] + ' m，效率 <b>' + r15p + '%</b>。',
          '分级效率：5 分钟 ' + e.rEff['5'] + '/' + e.ideal['5'] + ' m（' + r5p + '%）、10 分钟 ' + e.rEff['10'] + '/' +
          e.ideal['10'] + ' m（' + r10p + '%）、15 分钟 ' + r15p + '% —— <b>' + ADV_LV[worstLv.lv] + '损失最重</b>，' +
          (worstLv.lv === '5' ? '说明小区出入口周边 400 m 内连通性差。' :
            worstLv.lv === '10' ? '说明 400–800 m 中段路网密度不足。' : '说明远端通道稀疏或受干道/铁路切割。'),
          e.eff['15'] < 0.8 ? '<em>建议：在损失最重的一级加密支路、开放园区穿行、补齐人行道断点。</em>'
            : '<em>建议：空间效率已达 80% 以上，维持现状并做好慢行环境品质维护。</em>']);
      CH.sort(function (a, b) { return ADV_PRI[a.t] - ADV_PRI[b.t]; });
      CH.forEach(function (x) { L.push(x.h); });
    }
    if (!L.some(function (x) { return x.indexOf('adv-tag') > 0; })) {
      L.push(advLi('P2', '暂无路网数据缺口', ['本小区暂无路网分析记录，建议补充 OSM 路网后重新评估。']));
    }

    /* 二、补设施 */
    L.push(advH('补设施（民生优先 · 达中位基准）', '基准＝20 小区同口径圈内计数中位数', 'or'));
    if (miss.length) {
      miss.slice(0, 4).forEach(function (x) {
        var isMs = !!ADV_MS[x.c];
        var tag = x.n === 0 ? 'P0' : (isMs && x.gap >= 2) ? 'P1' : (x.gap >= 3 ? 'P1' : 'P2');
        L.push(advLi(tag, (isMs ? '【民生】' : '【消费】') + CLSN[x.c] + '：缺 ' + x.gap + ' 处',
          ['圈内 <b>' + x.n + '</b> 处 / 基准 <b>' + x.base + '</b> 处，达标率 <b>' + Math.round(x.r * 100) +
            '%</b>，相对配置指数 <b>' + (x.ix == null ? '—' : x.ix.toFixed(0)) + '</b>。',
            isMs ? '<em>民生型设施直接决定 15 分钟生活圈成立与否，建议优先补齐；可结合沿街底商、社区综合体或既有公建腾退空间植入。</em>'
              : '<em>消费型设施可由市场自发布点，政府侧以引导为主，不必财政直投。</em>']));
      });
      if (miss.length > 4) {
        L.push(advLi('P2', '其余 ' + (miss.length - 4) + ' 类未达标',
          ['包括 ' + miss.slice(4).map(function (x) { return CLSN[x.c] + '（缺 ' + x.gap + '）'; }).join('、') + '，可按同一逻辑排入后续批次。']));
      }
      var okCls = SIX6.filter(function (c) {
        return !miss.some(function (x) { return x.c === c; });
      }).map(function (c) { return CLSN[c]; });
      if (okCls.length) {
        L.push('<p class="lp-rep-foot">其余 <b>' + okCls.length + '</b> 类（' + okCls.join('、') +
          '）已达或超过中位基准，<b>不再重复布点</b>，改造资源应集中在上表未达类别。</p>');
      }
    } else {
      L.push(advLi('P2', '六小类全部达到中位基准',
        ['圈内各类设施数量均不低于中位基准，<b>不宜重复建设</b>。',
          '<em>建议：转向品质提升 —— 无障碍改造、夜间照明、适老座椅、儿童活动场地、设施导视系统。</em>']));
    }

    /* 三、补服务 */
    L.push(advH('补服务（适老公平与人均配置）', '人口口径＝户数 × 2.47', 'gn'));
    var shr = fm.raw ? fm.raw.shrink : null;
    var shrAvg = (k.shrinkAvg != null) ? Math.abs(k.shrinkAvg) : null;
    var eldTab = (DATA.facStructure && DATA.facStructure.elder) ? DATA.facStructure.elder[String(fm.fid)] : null;
    var eld6 = eldTab ? SIX6.reduce(function (a, c) { return a + (eldTab[c] || 0); }, 0) : null;
    if (shr != null) {
      L.push(advLi(shr > (shrAvg || 0.15) ? 'P0' : 'P1', '适老化改造（双速度缩减 ' + (shr * 100).toFixed(1) + '%）',
        ['标准步速 80 m/min → 适老 60 m/min 后，圈内六小类可达设施由 <b>' + fm.total6 + '</b> 处降至 <b>' +
          (eld6 != null ? eld6 : '—') + '</b> 处，缩减 <b>' + (shr * 100).toFixed(1) + '%</b>' +
          (shrAvg ? '，全区均值 ' + (shrAvg * 100).toFixed(1) + '%（' + (shr > shrAvg ? '差于' : '优于') + '均值）' : '') + '。',
          '<em>建议：单元门口无障碍坡道、主要步行路径每 50 m 设坐凳、补齐照明；社区食堂与代配药提供错峰/上门服务。</em>']));
    }
    var perK = groupPerK(center.fid, state.mode);
    var pcAvg = null;
    if (DATA.population && DATA.population.groups) {
      var sp = 0, sw2 = 0;
      Object.keys(DATA.population.groups).forEach(function (g) {
        var x = DATA.population.groups[g];
        var v = (state.mode === 'elder' ? x.perK_elder : x.perK_std) || 0;
        sp += v * (x.pop || 0); sw2 += (x.pop || 0);
      });
      pcAvg = sw2 ? sp / sw2 : null;
    }
    if (pcAvg != null && perK) {
      L.push(advLi(perK < pcAvg ? 'P1' : 'P2',
        '人均配置 ' + perK.toFixed(1) + ' 处/千人（全区人口加权 ' + pcAvg.toFixed(1) + '）',
        ['本小区所在组团人均 <b>' + perK.toFixed(1) + '</b> 处/千人，' +
          (perK < pcAvg ? '低于' : '高于') + '全区人口加权平均 <b>' + pcAvg.toFixed(1) + '</b>（' +
          (perK >= pcAvg ? '+' : '') + ((perK / pcAvg - 1) * 100).toFixed(1) + '%）。',
          perK < pcAvg
            ? '<em>建议：新增供给优先落民生四类；同时以共享型服务（社区食堂、代配药、托育点）弥补空间不足。</em>'
            : '<em>建议：总量已相对充裕，重点转向服务频次、开放时长与适老品质。</em>']));
    }

    /* 四、目标 */
    L.push(advH('改造目标（建议 3 年，可逐年核对）', '依据本小区实测值设定', 'gn'));
    var ratePct = Math.round(rateAvg * 100);
    var shrGoal = shr != null ? Math.max(10, Math.round(shr * 100) - 5) : null;
    var detGoal = (e && detAvg) ? (e.detour > detAvg ? detAvg : e.detour) : null;
    L.push(advGoals([
      { v: ratePct + '% → ≥' + (ratePct >= 90 ? Math.max(95, ratePct) : 90) + '%', l: '六小类平均达标率' },
      { v: (e ? e.rEff['15'] : '—') + ' → ≥1000 m', l: '15 分钟等效半径' },
      { v: (e ? e.detour.toFixed(2) : '—') + ' → ' + (detGoal != null ? '≤' + detGoal.toFixed(2) : '—'), l: '路网绕行系数' },
      { v: (shr != null ? (shr * 100).toFixed(1) : '—') + '% → ≤' + (shrGoal != null ? shrGoal : '10') + '%', l: '适老双速度缩减' }
    ]));
    return L.join('');
  }

  /* ---------- 全区总体报告的规划建议 ---------- */
  function repAdvAll(ctx) {
    var L = [];
    var tab = ctx.tab, fids = ctx.fids, POPD = ctx.POPD, mkey = ctx.mkey;
    var meta = (DATA.walk && DATA.walk.meta) || {};
    var detAvg = meta.detourAvg;
    var obT = meta.obsByType || {}, obS = meta.obsBySev || {};

    /* 六小类缺口统计 */
    var cs = SIX6.map(function (c) {
      var arr = fids.map(function (f) { return (tab[f] && tab[f][c]) || 0; }).sort(function (a, b) { return a - b; });
      var base = Math.ceil((arr[9] + arr[10]) / 2);
      var reach = arr.filter(function (v) { return v >= base; }).length;
      var gapSum = arr.reduce(function (a, v) { return a + Math.max(0, base - v); }, 0);
      var zero = arr.filter(function (v) { return v === 0; }).length;
      return { c: c, base: base, reach: reach, miss: fids.length - reach, gapSum: gapSum, zero: zero };
    });
    var reachAvg = cs.reduce(function (a, x) { return a + x.reach; }, 0) / (cs.length * fids.length) * 100;

    /* 绕行排序 */
    var dets = fids.map(function (f) {
      var w = (DATA.walk && DATA.walk.walk[mkey]) ? DATA.walk.walk[mkey][String(f)] : null;
      return { fid: f, name: repName(f), detour: w ? w.detour : null, eff15: w ? w.eff['15'] : null, r15: w ? w.rEff['15'] : null };
    }).filter(function (x) { return x.detour != null; });
    var detTop = dets.slice().sort(function (a, b) { return b.detour - a.detour; });
    var effLow = dets.slice().sort(function (a, b) { return a.eff15 - b.eff15; });

    /* 适老公平最弱 */
    var eldW = fids.map(function (f) {
      var s = DATA.score && DATA.score.elder ? DATA.score.elder[String(f)] : null;
      return { fid: f, name: repName(f), v: s && s.dims ? s.dims.elder : null, e: s ? s.total : null };
    }).filter(function (x) { return x.v != null; }).sort(function (a, b) { return a.v - b.v; });

    /* 人均最低组团 */
    var gl = Object.keys(POPD.groups).map(function (g) {
      var x = POPD.groups[g];
      return { g: g, perK: (mkey === 'elder' ? x.perK_elder : x.perK_std) || 0, pop: x.pop || 0, hh: x.hh || 0 };
    }).sort(function (a, b) { return a.perK - b.perK; });
    var popSum = gl.reduce(function (a, x) { return a + x.pop; }, 0);
    var pcW = popSum ? gl.reduce(function (a, x) { return a + x.perK * x.pop; }, 0) / popSum : 0;

    var worstC = cs.slice().sort(function (a, b) { return b.gapSum - a.gapSum; })[0];
    var worstM = cs.slice().sort(function (a, b) { return b.miss - a.miss; })[0];
    var worstMNames = cs.filter(function (x) { return x.miss === worstM.miss; })
      .map(function (x) { return CLSN[x.c]; }).join('、');
    var worstD = detTop[0];

    /* 结论 */
    L.push(advSum('诊断结论：20 个小区六小类平均达基准率 <b>' + reachAvg.toFixed(0) +
      '%</b>，缺口总额最大的是 <b>' + CLSN[worstC.c] + '</b>（合计缺 <b>' + worstC.gapSum + '</b> 处，' +
      worstC.miss + ' 个小区未达基准）；未达基准小区数最多的是 <b>' + worstMNames + '</b>（各 ' + worstM.miss +
      ' 个小区）；路网绕行均值 <b>' + (detAvg || '—') + '</b>，最差为 <b>' + worstD.name + '（' + worstD.detour.toFixed(2) +
      '）</b>；人口加权基尼 <b>' + ctx.gPop.toFixed(4) + '</b> 高于数量基尼 <b>' + ctx.gNum.toFixed(4) +
      '</b>，说明<b>总量差距不大、人均差距大</b>，新增供给应以人均而非总量为配给依据。'));

    /* 一、补通道 */
    L.push(advH('补通道（全区路网连通）', '全区障碍 ' + (meta.obsTotal || 0) + ' 处 · 路网 ' + (meta.roadKm || '—') + ' km', 'rd'));
    var ACH = [];
    function ach(tag, title, lines) { ACH.push({ t: tag, h: advLi(tag, title, lines) }); }
    if (obT['待修复缺口']) {
      var gapLens = [];
      (meta.obsBySub || []).forEach(function (x) {
        var m = /（([\d.]+)m）/.exec(x.sub || '');
        if (m) gapLens.push(parseFloat(m[1]));
      });
      var lenTxt = gapLens.length
        ? '（长度 ' + Math.min.apply(null, gapLens).toFixed(1) + '–' + Math.max.apply(null, gapLens).toFixed(1) + ' m）' : '';
      ach('P0', '补齐端点缺口（' + obT['待修复缺口'] + ' 处）',
        ['全区待修复缺口 <b>' + obT['待修复缺口'] + '</b> 处，均为步行路径端点未连通' + lenTxt + '。',
          '这类缺口治理成本极低、却直接制造"看得到走不到"的伪连通，是性价比最高的整治项。',
          '<em>建议：按"距最近小区出入口排序"逐条销号，力争一年内清零。</em>']);
    }
    if (obT['断头路']) {
      var deadEndTotal = obT['断头路'];
      var obSub = {};
      (meta.obsBySub || []).forEach(function (x) { if (x.type === '断头路') obSub[x.sub] = (obSub[x.sub] || 0) + x.n; });
      var subTxt = ['道路断头/无出口', '非步行道路端点', '封闭园区/单位内部支路', '短支路末端']
        .map(function (s) { return s + ' <b>' + (obSub[s] || 0) + '</b> 处'; }).join('、');
      ach('P1', '断头路分级治理（' + deadEndTotal + ' 处，占障碍 ' + Math.round(deadEndTotal / (meta.obsTotal || 1) * 100) + '%）',
        ['其中' + subTxt + '。',
          '决定性矛盾在封闭园区与单位大院：内部支路不对外开放，迫使居民绕行主干道。',
          '<em>建议：先协调开放 3 处以上大型封闭园区的穿行路径（附门禁与开放时段协议），再处理一般断头路。</em>']);
    }
    if (obT['铁路穿越点']) {
      ach('P2', '铁路穿越与快速路阻隔（' + obT['铁路穿越点'] + ' 处）',
        ['全区铁路穿越点 <b>' + obT['铁路穿越点'] + '</b> 处（多为立交/桥隧，可通行但绕行显著）。',
          '<em>建议：中长期结合轨道站点一体化，增设过街天桥或地道，缩短东西向联系。</em>']);
    }
    if (detTop.length) {
      var t3 = detTop.slice(0, 3).map(function (x) { return x.name + '（' + x.detour.toFixed(2) + '）'; }).join('、');
      ach('P0', '高绕行小区专项立案（Top 3）',
        ['绕行系数最高：<b>' + t3 + '</b>，均高于全区均值 ' + detAvg + '。',
          '等效半径最低：<b>' + effLow.slice(0, 3).map(function (x) {
            return x.name + '（' + x.r15 + ' m / ' + Math.round(x.eff15 * 100) + '%）';
          }).join('、') + '</b>。',
          '<em>建议：逐小区核查出入口数量、朝向与围合方式，先解决"有路不能走"。</em>']);
    }
    ACH.sort(function (a, b) { return ADV_PRI[a.t] - ADV_PRI[b.t]; });
    ACH.forEach(function (x) { L.push(x.h); });

    /* 二、补设施 */
    L.push(advH('补设施（按缺口排序 · 民生优先）', '基准＝20 小区同口径圈内计数中位数', 'or'));
    L.push('<table class="tbl"><thead><tr><th>类别</th><th class="n">基准</th><th class="n">达基准</th><th class="n">未达</th>' +
      '<th class="n">整类缺失</th><th class="n">缺口合计</th><th>优先度</th></tr></thead><tbody>');
    cs.slice().sort(function (a, b) { return b.gapSum - a.gapSum; }).forEach(function (x) {
      var ms = !!ADV_MS[x.c];
      var pr = (ms && x.miss >= 10) ? 'P0' : (ms ? 'P1' : (x.miss >= 10 ? 'P1' : 'P2'));
      L.push('<tr><td>' + CLSN[x.c] + (ms ? ' <span class="bdg a">民生</span>' : '') + '</td><td class="n">' + x.base +
        '</td><td class="n">' + x.reach + ' / ' + fids.length + '</td><td class="n">' + x.miss +
        '</td><td class="n">' + (x.zero || '—') + '</td><td class="n">' + x.gapSum + '</td><td>' +
        '<span class="adv-tag' + (pr === 'P1' ? ' p1' : pr === 'P2' ? ' p2' : '') + '" style="display:inline-block">' + pr + '</span></td></tr>');
    });
    L.push('</tbody></table>');
    L.push('<p class="lp-rep-foot">优先度规则：民生型且未达小区 ≥10 个 → <b>P0</b>；民生型或未达小区 ≥10 个 → <b>P1</b>；其余 → <b>P2</b>。' +
      '「缺口合计」＝所有未达小区距中位基准的差值之和，受该类基数影响（如购物与便利基准 132 处，故缺口数值偏大），' +
      '不能直接与「未达小区数」比较。</p>');
    var msZero = cs.filter(function (x) { return ADV_MS[x.c] && x.zero > 0; });
    var msMiss = cs.filter(function (x) { return ADV_MS[x.c] && x.miss > 0 && x.zero === 0; }).map(function (x) { return CLSN[x.c]; });
    L.push(advLi(msZero.length ? 'P0' : 'P1', '民生四类：整类缺失优先清零',
      ['民生型（菜市场与生鲜 / 医疗健康 / 养老托幼 / 文体休闲）是 15 分钟生活圈成立的底线。',
        msZero.length
          ? '当前存在<b>整类缺失</b>（圈内 0 处）的是：<b>' + msZero.map(function (x) { return CLSN[x.c] + '（' + x.zero + ' 个小区）'; }).join('、') + '</b>。'
          : '当前无整类缺失，但' + (msMiss.length ? ' <b>' + msMiss.join('、') + '</b>' : '部分类别') + ' 仍低于中位基准。',
        '<em>建议：优先在"整类缺失"小区周边 500 m 内植入标准化菜店、社区卫生服务站、托育点或养老驿站；可用既有公建腾退空间，避免新占地。</em>']));
    L.push(advLi('P1', '消费型设施以引导为主',
      ['生活服务与购物便利达基准率相对较高，且高度依赖市场自发供给。',
        '<em>建议：以规划条件引导（底商配比、便民商业设施预留）替代财政直投，重点补"最后一公里"的修配、快递、早餐等业态。</em>']));

    /* 三、补服务 */
    L.push(advH('补服务（人口配给与适老公平）', '人口口径＝户数 × 2.47，按组团计', 'gn'));
    if (gl.length) {
      var g3 = gl.slice(0, 3).map(function (x) {
        return x.g + '（' + x.perK.toFixed(1) + ' 处/千人 · ' + x.pop.toLocaleString() + ' 人）';
      }).join('、');
      var g3h = gl.slice(-2).reverse().map(function (x) { return x.g + '（' + x.perK.toFixed(1) + '）'; }).join('、');
      L.push(advLi('P0', '新增供给按人均落点，优先人口密集的低人均组团',
        ['人均最低三个组团：<b>' + g3 + '</b>；最高为 ' + g3h + '。全区人口加权平均 <b>' + pcW.toFixed(1) + '</b> 处/千人。',
          '人口加权基尼 <b>' + ctx.gPop.toFixed(4) + '</b> > 数量基尼 <b>' + ctx.gNum.toFixed(4) +
          '</b>，说明"数量达标"掩盖了人均欠配 —— 人口越多的组团，人均缺口越被摊薄。',
          '<em>建议：新建/改建项目按"每千人指标"核定配建，而非按小区个数平均分配。</em>']));
    }
    if (eldW.length) {
      var e3 = eldW.slice(0, 3).map(function (x) { return x.name + '（' + x.v.toFixed(0) + '）'; }).join('、');
      L.push(advLi('P1', '适老公平补短板（老年获得率 ' + (ctx.rateOldAll * 100).toFixed(1) + '%）',
        ['老年加权获得率 <b>' + (ctx.rateOldAll * 100).toFixed(1) + '%</b>，青年 <b>' + (ctx.rateYoungAll * 100).toFixed(1) +
          '%</b>，相差 <b>' + (Math.abs(ctx.rateOldAll - ctx.rateYoungAll) * 100).toFixed(1) +
          '</b> 个百分点；适老公平得分最低：<b>' + e3 + '</b>。',
          '<em>建议：对上述小区优先做无障碍坡道、坐凳、照明与过街信号改造；养老托幼设施按"步行 10 分钟可达"复核选址。</em>']));
    }
    L.push(advLi('P1', '错峰共享，提高既有设施利用率',
      ['学校体育场地、单位食堂、社区活动室存在明显的时段闲置。',
        '<em>建议：推行"一址多用"——学校操场夜间与周末开放、社区食堂承接老年助餐、卫生服务站承接慢病随访，' +
        '在不新增用地的前提下提高人均可得性。</em>']));

    /* 四、目标 */
    L.push(advH('监测目标（建议 3 年，逐年核对）', '全部指标可在本平台复核', 'gn'));
    L.push(advGoals([
      { v: reachAvg.toFixed(0) + '% → ≥75%', l: '六小类达基准小区占比' },
      { v: ctx.gPop.toFixed(4) + ' → ≤0.38', l: '人口加权基尼' },
      { v: (obS['高'] || 0) + ' 处 → 0', l: '高等级障碍点' },
      { v: (ctx.rateOldAll * 100).toFixed(1) + '% → ≥' + (ctx.rateYoungAll * 100).toFixed(1) + '%', l: '老年获得率（追平青年）' }
    ]));
    return L.join('');
  }

  function exportReport(scope) {
    scope = scope === 'one' ? 'one' : 'all';
    var isAll = scope === 'all';
    var isElder = state.mode === 'elder', mkey = isElder ? 'elder' : 'std';
    var modeTxt = isElder ? '适老步速 60 m/min' : '标准步速 80 m/min';
    var SCORE = DATA.score || null, POPD = DATA.population || null;
    var tab = DATA.facStructure ? DATA.facStructure[mkey] : null;
    var k = S.kpi || {};
    var now = new Date().toLocaleString('zh-CN', { hour12: false });

    /* ---------- 顶部 KPI 复算（与页面顶部同口径） ---------- */
    var totFac = 0, totOld = 0, totYoung = 0;
    S.origins.forEach(function (o) { totFac += o.fac || 0; totOld += o.scoreOld || 0; totYoung += o.scoreYoung || 0; });
    var rateOldAll = totFac ? totOld / (5 * totFac) : 0;
    var rateYoungAll = totFac ? totYoung / (5 * totFac) : 0;
    var gapPt = (rateOldAll - rateYoungAll) * 100;

    /* ---------- 20 小区排名（五维综合得分） ---------- */
    var ranked = S.origins.map(function (o) {
      var s = SCORE ? SCORE[mkey][String(o.fid)] : null;
      var pd = popD(o.fid);
      return {
        fid: o.fid, name: o.name, group: pd.group || o.group || '', community: o.community || '',
        pop: pd.pop, hh: pd.hh, total: s ? s.total : 0, grade: s ? s.grade : '', rank: s ? s.rank : '',
        perK: groupPerK(o.fid, state.mode)
      };
    }).sort(function (a, b) { return b.total - a.total; });

    /* ---------- 6 组团汇总 ---------- */
    var gAgg = {};
    ranked.forEach(function (r) {
      var g = r.group || '未分组';
      if (!gAgg[g]) gAgg[g] = { g: g, pop: 0, hh: 0, n: 0, sum: 0 };
      gAgg[g].pop += r.pop; gAgg[g].hh += r.hh; gAgg[g].n++; gAgg[g].sum += r.total;
    });
    var gList = Object.keys(gAgg).map(function (g) { return gAgg[g]; })
      .sort(function (a, b) { return (b.sum / b.n) - (a.sum / a.n); });

    /* ---------- 均等性 ---------- */
    var gNum = 0, gPop = 0, pcVals = [], pcWs = [];
    if (tab) gNum = aiGini(Object.keys(tab).map(function (f) { return tab[f].total || 0; }));
    if (POPD) {
      Object.keys(POPD.groups).forEach(function (gk) {
        var gg = POPD.groups[gk];
        pcVals.push((isElder ? gg.perK_elder : gg.perK_std) || 0);
        pcWs.push(gg.pop || 0);
      });
      gPop = aiGiniW(pcVals, pcWs);
    }

    /* ---------- 当前小区（若已选中） ---------- */
    var fm = (center && center.type === 'origin' && APP.facMetrics) ? APP.facMetrics(center.fid, state.mode) : null;
    if (!isAll && !fm) {
      toast('请先在左侧「选择中心点」或地图上选定一个小区，再导出单点报告');
      return;
    }

    /* ---------- 组装 HTML ---------- */
    var H = [];
    var secN = 0, SECN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
    function sec(t) { return '<div class="lp-rep-sect">' + SECN[secN++] + '、' + t + '</div>'; }
    var who = fm ? (fm.origin || {}).name : '研究区';
    var repTitle = isAll ? '呈贡区 15 分钟宜居生活圈 · 全区综合分析报告'
      : who + ' · 15 分钟宜居生活圈单点体检报告';
    var repScope = isAll
      ? '全区态势（顶部指标）、20 小区得分分布（右侧总览）、6 组团汇总与设施结构（右侧设施结构）、' +
      '均等性（右侧均等性）、全区规划建议（右侧短板与规划），并附数据来源与口径。'
      : '小区概况与五维得分（右侧总览）、六小类设施配置（右侧设施结构）、步行可达（右侧步行可达）' +
      (A ? '、网格体检（左侧，附加）' : '') + '、针对性规划建议（右侧短板与规划），并附数据来源与口径。';

    H.push('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<title>' + repTitle + '</title>' +
      '<style>' + REP_CSS + '</style></head><body><div class="wrap">');

    H.push('<h1>' + repTitle + '</h1>');
    H.push('<p class="sub">' +
      (isAll
        ? '研究范围：<b>' + S.meta.city + ' · ' + S.meta.communities + '</b>（20 个居住起点 / 6 个组团）'
        : '研究单元：<b>' + who + '</b>（' + [(fm.origin || {}).community, (fm.origin || {}).group].filter(Boolean).join(' · ') + '）') +
      '<br>人群口径：<b>' + modeTxt + '</b>　·　导出时间：' + now + '<br>' +
      '报告内容：' + repScope + '</p>');

    /* =========================================================
       模块 A：全区总体报告（20 个小区 + 6 个组团）
       ========================================================= */
    if (isAll) {

    /* 一、全区态势 */
    H.push(sec('全区态势（顶部指标面板）'));
    H.push('<div class="kv">' +
      '<div>研究区人口<b>' + (S.meta.popTotal || 0).toLocaleString() + ' 人</b></div>' +
      '<div>总户数<b>' + (S.meta.hhTotal || 0).toLocaleString() + ' 户</b></div>' +
      '<div>每起点 15 分钟计分设施<b>' + Math.round(k.facAvg || 0) + ' 处</b></div>' +
      '<div>老年加权获得率<b>' + (rateOldAll * 100).toFixed(1) + '%</b></div>' +
      '<div>双速度缩减（适老 vs 标准）<b>' + ((k.shrinkAvg || 0) * 100).toFixed(1) + '%</b></div>' +
      '<div>合成口径损失<b>' + ((k.combinedAvg || 0) * 100).toFixed(1) + '%</b></div>' +
      '</div>');
    H.push('<p class="lp-rep-foot">结构失衡指数区间 ' + (k.structMin || 0).toFixed(3) + ' ~ ' + (k.structMax || 0).toFixed(3) +
      '（负值＝老年结构吃亏）；老年人均获得率 ' + (rateOldAll * 100).toFixed(1) + '%，青年 ' + (rateYoungAll * 100).toFixed(1) +
      '%，相差 ' + Math.abs(gapPt).toFixed(1) + ' 个百分点。</p>');

    /* 二、评分分布 */
    H.push(sec('20 小区综合得分分布（右侧总览 · 五维合成）'));
    var allT = ranked.map(function (r) { return r.total; });
    var avgAll = allT.reduce(function (a, b) { return a + b; }, 0) / (allT.length || 1);
    H.push('<p class="lp-rep-foot">平均 <b>' + avgAll.toFixed(1) + '</b> 分，最高 <b>' + Math.max.apply(null, allT).toFixed(1) +
      '</b>，最低 <b>' + Math.min.apply(null, allT).toFixed(1) + '</b>，极差 ' +
      (Math.max.apply(null, allT) - Math.min.apply(null, allT)).toFixed(1) + ' 分。五维＝供给 30 / 人均 20 / 步行 20 / 路网 15 / 适老 15。</p>');
    H.push('<table class="tbl"><thead><tr><th>排名</th><th>小区</th><th>组团</th><th class="n">得分</th><th>等级</th><th class="n">人口</th><th class="n">人均(处/千人)</th></tr></thead><tbody>');
    ranked.forEach(function (r, i) {
      var hl = (fm && String(fm.fid) === String(r.fid)) ? ' class="hl"' : '';
      H.push('<tr' + hl + '><td class="n">' + (i + 1) + '</td><td>' + r.name + '</td><td>' + r.group +
        '</td><td class="n"><b>' + r.total.toFixed(1) + '</b></td><td>' + repGradeBadge(r.grade) +
        '</td><td class="n">' + r.pop.toLocaleString() + '</td><td class="n">' + r.perK.toFixed(1) + '</td></tr>');
    });
    H.push('</tbody></table>');

    /* 三、组团汇总 */
    H.push(sec('6 个组团汇总（右侧设施结构 / 均等性）'));
    H.push('<table class="tbl"><thead><tr><th>组团</th><th class="n">小区数</th><th class="n">户数</th><th class="n">人口</th><th class="n">平均得分</th><th class="n">青年人均</th><th class="n">老年人均</th></tr></thead><tbody>');
    gList.forEach(function (g) {
      var pg = POPD && POPD.groups && POPD.groups[g.g] ? POPD.groups[g.g] : null;
      H.push('<tr><td>' + g.g + '</td><td class="n">' + g.n + '</td><td class="n">' + g.hh.toLocaleString() +
        '</td><td class="n">' + g.pop.toLocaleString() + '</td><td class="n"><b>' + (g.sum / g.n).toFixed(1) +
        '</b></td><td class="n">' + (pg ? pg.perK_std.toFixed(1) : '—') + '</td><td class="n">' +
        (pg ? pg.perK_elder.toFixed(1) : '—') + '</td></tr>');
    });
    H.push('</tbody></table>');

    /* 设施结构（全区口径） */
    if (tab) {
      H.push(sec('设施结构（右侧设施结构 · 全区口径）'));
      var fids2 = Object.keys(tab);
      var metaBy = (DATA.facStructure.meta && DATA.facStructure.meta.byCls) || {};
      H.push('<table class="tbl"><thead><tr><th>类别</th><th class="n">研究区总数</th><th class="n">配置基准</th><th class="n">圈内均值</th><th class="n">达基准小区</th></tr></thead><tbody>');
      SIX6.forEach(function (c) {
        var arr = fids2.map(function (f) { return tab[f][c] || 0; }).sort(function (a, b) { return a - b; });
        var base = Math.ceil((arr[9] + arr[10]) / 2);
        var sum = arr.reduce(function (a, b) { return a + b; }, 0);
        var reach = arr.filter(function (v) { return v >= base; }).length;
        H.push('<tr><td>' + CLSN[c] + '</td><td class="n">' + (metaBy[c] || '—') + '</td><td class="n">' + base +
          '</td><td class="n">' + (sum / (arr.length || 1)).toFixed(0) + '</td><td class="n">' + reach + ' / ' + arr.length + '</td></tr>');
      });
      H.push('</tbody></table>');
      H.push('<p class="lp-rep-foot">配置基准 = 20 个小区同口径圈内计数的中位数；民生型 = 菜市场与生鲜 + 医疗健康 + 养老托幼 + 文体休闲，消费型 = 生活服务 + 购物便利（交通基础设施与其他消费型不计分）。</p>');
    }

    /* 四、均等性 */
    H.push(sec('均等性（右侧均等性）'));
    H.push('<p class="lp-rep-foot">可达设施基尼系数 <b>' + gNum.toFixed(4) + '</b>（20 小区数量口径）；' +
      '人口加权基尼 <b>' + gPop.toFixed(4) + '</b>（6 组团人均口径，权重＝组团人口）。' +
      (gPop > gNum ? '人口加权后差距扩大，说明<b>人口密集组团的人均欠配被数量口径掩盖</b>。' : '人口加权后差距收窄。') +
      '</p>');

    } /* ===== 模块 A 结束 ===== */

    /* =========================================================
       模块 B：单点详情报告（当前定位小区）
       ========================================================= */
    if (!isAll && fm) {
      var o = fm.origin || {};
      var pd = popD(center.fid);
      var e2 = DATA.walk && DATA.walk.walk && DATA.walk.walk[mkey] ? DATA.walk.walk[mkey][String(center.fid)] : null;
      var ob2 = DATA.walk && DATA.walk.obs && DATA.walk.obs[mkey] ? DATA.walk.obs[mkey][String(center.fid)] : null;
      var gPK = groupPerK(center.fid, state.mode);
      var allT2 = ranked.map(function (r) { return r.total; });
      var avgAll2 = allT2.reduce(function (a, b) { return a + b; }, 0) / (allT2.length || 1);

      /* 一、小区概况 */
      H.push(sec('小区概况（右侧总览）'));
      H.push('<div class="kv">' +
        '<div>所属社区 / 组团<b>' + [o.community, o.group].filter(Boolean).join(' · ') + '</b></div>' +
        '<div>户数 / 人口<b>' + pd.hh.toLocaleString() + ' 户 · ' + pd.pop.toLocaleString() + ' 人</b></div>' +
        '<div>综合得分<b>' + fm.total.toFixed(1) + ' 分（' + fm.grade + '）</b></div>' +
        '<div>全区排名<b>第 ' + fm.rank + ' / ' + ranked.length + ' 位</b></div>' +
        '<div>15 分钟圈内计分设施<b>' + fm.total6 + ' 处</b></div>' +
        '<div>组团人均<b>' + gPK.toFixed(1) + ' 处/千人</b></div>' +
        '</div>');
      H.push('<p class="lp-rep-foot">全区 20 小区平均 <b>' + avgAll2.toFixed(1) + '</b> 分，最高 <b>' +
        Math.max.apply(null, allT2).toFixed(1) + '</b>，最低 <b>' + Math.min.apply(null, allT2).toFixed(1) +
        '</b>；本小区较全区平均 ' + (fm.total >= avgAll2 ? '高' : '低') + ' <b>' +
        Math.abs(fm.total - avgAll2).toFixed(1) + '</b> 分。全区每起点 15 分钟圈内计分设施均值 <b>' +
        Math.round(k.facAvg || 0) + '</b> 处，本小区为 ' + (fm.total6 || 0) + ' 处（' +
        (k.facAvg ? Math.round((fm.total6 || 0) / k.facAvg * 100) : '—') + '%）。' +
        (e2 ? '15 分钟等效半径 <b>' + Math.round(e2.eff['15'] * 1200) + ' m</b>（空间效率 ' +
          Math.round(e2.eff['15'] * 100) + '%），路网绕行系数 <b>' + e2.detour.toFixed(2) + '</b>' +
          (DATA.walk.meta ? '（全区均值 ' + DATA.walk.meta.detourAvg + '）' : '') + '。' : '') + '</p>');

      /* 二、五维得分 */
      if (fm.dims) {
        var DN = { supply: '设施供给', percap: '人均配置', walk: '步行效率', road: '路网顺直', elder: '适老公平' };
        var RW = { supply: fm.total6 + ' 处', percap: gPK.toFixed(1) + ' 处/千人',
          walk: (fm.raw ? (fm.raw.eff * 100).toFixed(0) + '%' : '—'),
          road: (fm.raw ? fm.raw.detour.toFixed(2) : '—'),
          elder: (fm.raw ? (fm.raw.shrink * 100).toFixed(1) + '%' : '—') };
        var DK = ['supply', 'percap', 'walk', 'road', 'elder'];
        var srtD = DK.slice().sort(function (a, b) { return fm.dims[b] - fm.dims[a]; });
        H.push(sec('五维得分（右侧总览 · 五维雷达）'));
        H.push('<p class="lp-rep-foot">五维权重＝供给 30% / 人均 20% / 步行效率 20% / 路网顺直 15% / 适老公平 15%；' +
          '各维在同期 20 小区内 min–max 标准化到 0–100 后加权，不做截断。最强项 <b>' + DN[srtD[0]] +
          '</b>（' + fm.dims[srtD[0]].toFixed(0) + '），最弱项 <b>' + DN[srtD[4]] + '</b>（' + fm.dims[srtD[4]].toFixed(0) + '）。</p>');
        H.push('<table class="tbl"><thead><tr><th>维度</th><th class="n">得分</th><th class="n">原始值</th><th class="n">权重</th></tr></thead><tbody>');
        DK.forEach(function (kk, i) {
          H.push('<tr><td>' + DN[kk] + '</td><td class="n"><b>' + fm.dims[kk].toFixed(0) + '</b></td><td class="n">' +
            RW[kk] + '</td><td class="n">' + [30, 20, 20, 15, 15][i] + '%</td></tr>');
        });
        H.push('</tbody></table>');
      }

      /* 三、六小类设施配置 */
      H.push(sec('六小类设施配置（右侧设施结构）'));
      H.push('<table class="tbl"><thead><tr><th>设施类别</th><th class="n">圈内</th><th class="n">基准</th><th class="n">达标率</th><th class="n">相对指数</th></tr></thead><tbody>');
      SIX6.forEach(function (c) {
        var r = fm.rates[c] * 100, ix = (fm.clsIdx && fm.clsIdx[c] != null) ? fm.clsIdx[c] : null;
        H.push('<tr><td>' + CLSN[c] + '</td><td class="n">' + (fm.counts[c] || 0) + '</td><td class="n">' + fm.bases[c] +
          '</td><td class="n">' + r.toFixed(0) + '%</td><td class="n">' + (ix == null ? '—' : ix.toFixed(0)) + '</td></tr>');
      });
      H.push('</tbody></table>');
      H.push('<p class="lp-rep-foot">配置基准 = 20 个小区同口径圈内计数的中位数；相对指数 = 本小区该类计数在 20 小区中的 min–max 标准化值（0–100），反映相对配置水平。</p>');

      /* 四、步行可达 */
      if (e2) {
        H.push(sec('步行可达与障碍（右侧步行可达）'));
        H.push('<p class="lp-rep-foot">15 分钟等效半径 <b>' + Math.round(e2.eff['15'] * 1200) +
          ' m</b>（空间效率 ' + Math.round(e2.eff['15'] * 100) + '%），路网绕行系数 <b>' + e2.detour.toFixed(2) + '</b>' +
          (DATA.walk.meta ? '（全区均值 ' + DATA.walk.meta.detourAvg + '）' : '') +
          (ob2 ? '；圈内障碍点共 <b>' + ob2.total + '</b> 处（高 ' + (ob2['高'] || 0) + ' / 中 ' + (ob2['中'] || 0) +
            ' / 低 ' + (ob2['低'] || 0) + '）' : '') + '。</p>');
      }
    } /* ===== 模块 B 正文结束 ===== */

    /* 网格体检（仅单点报告且已生成） */
    if (!isAll && A) {
      H.push(sec('网格体检（左侧估算口径 · 附加）'));
      H.push('<p class="lp-rep-foot">中心 <b>' + A.centerName + '</b>，步行 ' + A.t + ' 分钟 × ' + A.v + ' m/min，格距 ' + A.cell +
        ' m，' + (A.strategy === 'fine' ? '精细网格' : '分级网格＋IDW') + '，' + (A.net ? '真实路网 Dijkstra' : '距离近似 ×1.35') + '。<br>' +
        '综合覆盖率 <b>' + A.total.toFixed(1) + '%</b>，采样 ' + A.nCells + ' 格，盲区格次 <b>' + A.blindCells + '</b>' +
        (A.pseudoCount ? '，伪覆盖 <b>' + A.pseudoCount + '</b> 处（直线在圈内、沿路网走不到）' : '') + '。</p>');
    }

    /* 规划建议（详细版：结论 + 补通道 / 补设施 / 补服务 / 目标） */
    H.push(sec(isAll ? '规划建议（全区 · 补通道 / 补设施 / 补服务 / 目标）'
      : '规划建议（本小区 · 补通道 / 补设施 / 补服务 / 目标）'));
    if (isAll) {
      H.push(repAdvAll({
        tab: tab, fids: tab ? Object.keys(tab) : [], POPD: POPD, mkey: mkey,
        gNum: gNum, gPop: gPop, rateOldAll: rateOldAll, rateYoungAll: rateYoungAll
      }));
    } else {
      var e3 = DATA.walk && DATA.walk.walk && DATA.walk.walk[mkey] ? DATA.walk.walk[mkey][String(center.fid)] : null;
      var ob3 = DATA.walk && DATA.walk.obs && DATA.walk.obs[mkey] ? DATA.walk.obs[mkey][String(center.fid)] : null;
      H.push(repAdvOne(fm, e3, ob3));
    }

    /* 数据来源与口径 */
    H.push(sec('数据来源与口径（可逐项核对）'));
    H.push('<p class="lp-rep-foot">' +
      '① <b>等时圈</b>：ArcGIS 服务区分析（真实路网，gdb 内 5/10/15 分钟青年/老年双口径），本报告未做任何修改；<br>' +
      '② <b>设施</b>：项目 2251 条 POI，坐标纠偏后与等时圈做点在面内叠加，取 20 个小区中位数作配置基准；<br>' +
      '③ <b>人口</b>：小区户数 × 2.47（呈贡区第七次全国人口普查家庭户均人口），户数取自政府居务公开与项目公开资料；<br>' +
      '④ <b>五维评分</b>：供给 30%（对数标准化）/ 人均 20%（组团人均）/ 步行效率 20%（等效半径÷1200 m）/ 路网顺直 15%（1÷绕行）/ 适老公平 15%（1−|适老缩减|），各维在同期 20 小区内 min–max 标准化后加权，不做截断；<br>' +
      (isAll ? '⑤ <b>均等性</b>：基尼系数按 20 小区数量口径；人口加权基尼按 6 组团人均、以组团人口加权；<br>' : '') +
      '⑥ <b>步行可达</b>：OSM 路网 Dijkstra 分析（等效半径、绕行系数、障碍点，来自 walk.json）；' +
      (A && !isAll ? '<br>⑦ <b>网格体检</b>：路网洪泛 + 绕行 1.35 估算（仅左侧，本报告作为附加章节）。' : '') +
      '</p>');
    H.push('<p class="foot">本报告由「时空把脉」15 分钟宜居生活圈平台基于全局数据自动汇总生成，所有指标均可追溯至上述数据源；规则化建议仅供参考，不替代实地调研。</p>');
    H.push('</div></body></html>');

    downloadBlob(new Blob([H.join('')], { type: 'text/html;charset=utf-8' }),
      (isAll ? '生活圈分析报告_全区20小区_' : '生活圈分析报告_单点_' + who + '_') + stamp() + '.html');
    toast(isAll ? '全区总体报告已导出（20 个小区 / 6 个组团）' : '单点详情报告已导出（' + who + '）');
  }

  /* =======================================================
     规划助手（规则引擎 · 本地生成）
     诊断数据源：顶部 KPI + 右侧「总览 / 设施结构 / 均等性 / 步行可达 / 短板与规划」
                + 左侧「网格体检」（若已生成）
     ======================================================= */
  function aiGini(arr) {
    var v = arr.slice().sort(function (a, b) { return a - b; }), n = v.length, s = 0, cum = 0, i;
    for (i = 0; i < n; i++) { s += v[i]; cum += (i + 1) * v[i]; }
    return s ? (2 * cum) / (n * s) - (n + 1) / n : 0;
  }
  function aiGiniW(vals, ws) {
    var n = vals.length, W = 0, xb = 0, i, j;
    for (i = 0; i < n; i++) { W += ws[i]; xb += ws[i] * vals[i]; }
    if (!W || !xb) return 0;
    xb /= W;
    var num = 0;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) num += ws[i] * ws[j] * Math.abs(vals[i] - vals[j]);
    return num / (2 * W * W * xb);
  }

  function aiAdvice() {
    var L = [];
    function add(t) { L.push('<p>' + t + '</p>'); }
    var SEC = ['一', '二', '三', '四', '五', '六', '七'], secN = 0;
    function h(t) { L.push('<h4>' + SEC[secN++] + '、' + t + '</h4>'); }

    var isElder = state.mode === 'elder';
    var mkey = isElder ? 'elder' : 'std';
    var modeTxt = isElder ? '适老步速 60 m/min' : '标准步速 80 m/min';
    var SCORE = DATA.score || null, POPD = DATA.population || null;
    var tab = DATA.facStructure ? DATA.facStructure[mkey] : null;
    var S6 = ['菜市场与生鲜', '医疗健康', '养老托幼', '生活服务', '购物与便利', '文体休闲'];
    var SH6 = { '菜市场与生鲜': '菜市场', '医疗健康': '医疗', '养老托幼': '养老托幼', '生活服务': '生活服务', '购物与便利': '购物便利', '文体休闲': '文体休闲' };
    var k = S.kpi || {};

    /* ---------- 一、顶部指标：全区态势 ---------- */
    h('全区态势（顶部指标 + 右侧均等性）');
    add('研究区 6 个组团、20 个居住起点，合计 <b>' + (S.meta.popTotal || 0).toLocaleString() + '</b> 人（' +
      (S.meta.hhTotal || 0).toLocaleString() + ' 户）；当前人群口径 <b>' + modeTxt + '</b>。');
    add('每起点 15 分钟圈内平均计分设施 <b>' + Math.round(k.facAvg || 0) + '</b> 处；' +
      '适老相对标准的双速度缩减 <b>' + ((k.shrinkAvg || 0) * 100).toFixed(1) + '%</b>；' +
      '结构失衡指数区间 <b>' + (k.structMin || 0).toFixed(3) + ' ~ ' + (k.structMax || 0).toFixed(3) + '</b>（负值＝老年结构吃亏）；' +
      '合成口径损失 <b>' + ((k.combinedAvg || 0) * 100).toFixed(1) + '%</b>。');

    if (tab && POPD) {
      var fids = Object.keys(tab);
      var gNum = aiGini(fids.map(function (f) { return tab[f].total || 0; }));
      var gk = Object.keys(POPD.groups), pv = [], pw = [];
      gk.forEach(function (kk) {
        var gg = POPD.groups[kk];
        pv.push((isElder ? gg.perK_elder : gg.perK_std) || 0); pw.push(gg.pop || 0);
      });
      var gPop = aiGiniW(pv, pw);
      add('全区可达设施基尼系数 <b>' + gNum.toFixed(4) + '</b>（20 小区数量口径）；' +
        '人口加权基尼 <b>' + gPop.toFixed(4) + '</b>（6 组团人均口径，权重＝组团人口）：' +
        (gPop > gNum
          ? '高于数量口径 → <b>人口密集组团的人均欠配被"数量达标"掩盖</b>，公平性应看人均而非总量。'
          : '低于数量口径 → 按人口加权后差距收窄。'));
      var worstG = gk.slice().sort(function (a, b) { return (POPD.groups[a].perK_std || 0) - (POPD.groups[b].perK_std || 0); });
      add('人均配置最低的组团是 <b>' + worstG[0] + '</b>（' + (POPD.groups[worstG[0]].perK_std || 0).toFixed(1) +
        ' 处/千人），最高是 <b>' + worstG[gk.length - 1] + '</b>（' + (POPD.groups[worstG[gk.length - 1]].perK_std || 0).toFixed(1) + ' 处/千人）。');
    }

    /* ---------- 小区级：右侧面板 + 左侧网格 ---------- */
    var fm = (center && center.type === 'origin' && APP.facMetrics) ? APP.facMetrics(center.fid, state.mode) : null;

    if (fm) {
      var o = fm.origin || {};
      var pd = popD(center.fid);
      h('本小区五维体检（右侧「总览 / 设施结构」）');
      add('<b>' + o.name + '</b>（' + [o.community, o.group].filter(Boolean).join(' · ') + '，' +
        pd.pop.toLocaleString() + ' 人 / ' + pd.hh.toLocaleString() + ' 户）' +
        '综合得分 <b>' + fm.total.toFixed(1) + '</b> / ' + fm.grade + '，在 20 个小区中排 <b>第 ' + fm.rank + '</b> 位；' +
        '所在组团人均 <b>' + groupPerK(center.fid, state.mode).toFixed(1) + '</b> 处/千人。');

      if (fm.dims) {
        var DN = { supply: '设施供给', percap: '人均配置', walk: '步行效率', road: '路网顺直', elder: '适老公平' };
        var dims = ['supply', 'percap', 'walk', 'road', 'elder'].map(function (kk) { return { n: DN[kk], v: fm.dims[kk] }; });
        var srtD = dims.slice().sort(function (a, b) { return b.v - a.v; });
        add('五维得分：' + dims.map(function (d) { return d.n + ' <b>' + d.v.toFixed(0) + '</b>'; }).join(' / ') +
          '；最强项 <b>' + srtD[0].n + '</b>，最弱项 <b>' + srtD[srtD.length - 1].n + '</b>' +
          (srtD[srtD.length - 1].v < 50 ? '（接近全区最低，应作为补点主攻方向）' : '') + '。');
      }

      /* 设施结构 */
      var rows6 = S6.map(function (c) { return { c: c, n: fm.counts[c] || 0, base: fm.bases[c], r: fm.rates[c] }; });
      var weak6 = rows6.filter(function (x) { return x.r < 0.999; }).sort(function (a, b) { return a.r - b.r; });
      var zero6 = rows6.filter(function (x) { return x.n === 0; });
      if (weak6.length) {
        add('六小类未达基准的有 ' + weak6.length + ' 类，最弱为：' +
          weak6.slice(0, 3).map(function (x) {
            return '<b>' + SH6[x.c] + '</b> ' + Math.round(x.r * 100) + '%（圈内 ' + x.n + ' / 基准 ' + x.base + '）';
          }).join('；') + '。');
      } else {
        add('六小类全部达到或超过配置基准（研究中位数），<b>数量层面无短板</b>，重心应转向品质提升与适老服务。');
      }
      if (zero6.length) add('其中 <b>' + zero6.map(function (x) { return SH6[x.c]; }).join('、') + '</b> 圈内为 0，属<b>整类缺失</b>，应优先补建。');
      add('结构比例：民生型 <b>' + fm.livelihood + '</b> 处 / 消费型 <b>' + fm.consume + '</b> 处（六小类合计 ' + fm.total6 +
        ' 处，圈内全部 ' + fm.inclusive + ' 处含交通设施与不计分类）。');

      /* 步行可达 */
      var e = DATA.walk && DATA.walk.walk && DATA.walk.walk[mkey] ? DATA.walk.walk[mkey][String(center.fid)] : null;
      var ob = DATA.walk && DATA.walk.obs && DATA.walk.obs[mkey] ? DATA.walk.obs[mkey][String(center.fid)] : null;
      var detAvg = DATA.walk && DATA.walk.meta ? DATA.walk.meta.detourAvg : null;
      if (e) {
        h('步行可达（右侧「步行可达」）');
        add('15 分钟等效半径 <b>' + Math.round(e.eff['15'] * 1200) + ' m</b>（空间效率 ' + Math.round(e.eff['15'] * 100) + '%），' +
          '路网绕行系数 <b>' + e.detour.toFixed(2) + '</b>' + (detAvg ? '（全区均值 ' + detAvg + '）' : '') + '：' +
          (detAvg && e.detour > detAvg
            ? '高于全区均值，步行路径不顺直 —— <b>补通道应优先于补设施</b>。'
            : '不高于全区均值，路网条件相对较好。'));
        if (ob) {
          add('圈内障碍点 <b>' + ob.total + '</b> 处（高 ' + (ob['高'] || 0) + ' / 中 ' + (ob['中'] || 0) + ' / 低 ' + (ob['低'] || 0) + '）' +
            ((ob['高'] || 0) > 0 ? '，其中高优先级障碍需优先处置。' : '。'));
        }
      }

      /* 左侧网格体检 */
      if (A) {
        h('网格体检（左侧估算口径，右侧无此项）');
        add('采样 <b>' + A.nCells + '</b> 格（格距 ' + A.cell + ' m），综合覆盖率 <b>' + A.total.toFixed(1) + '%</b>，' +
          '盲区格次 <b>' + A.blindCells + '</b>' +
          (A.pseudoCount ? '，识别伪覆盖 <b>' + A.pseudoCount + '</b> 处（直线在圈内、沿路网走不到）' : '') + '。');
        if (A.pseudoList && A.pseudoList.length) {
          add('最近的一处伪覆盖是「' + A.pseudoList[0].name + '」，直线仅 ' + A.pseudoList[0].ds + ' m —— 典型的"看得见、走不到"。');
        }
      }

      /* 规划建议 */
      h('规划建议（对应右侧「短板与规划」三类路径）');
      var advCh = [], advFac = [], advSrv = [];
      if (detAvg && e && e.detour > detAvg) advCh.push('打通断头路、增设过街开口，降低绕行系数（当前 ' + e.detour.toFixed(2) + '）');
      if (ob && (ob['高'] || 0) > 0) advCh.push('处置 ' + ob['高'] + ' 处高优先级障碍点');
      if (e && e.eff['15'] < 0.55) advCh.push('空间效率仅 ' + Math.round(e.eff['15'] * 100) + '%，优先加密支路、开放园区穿行');
      if (zero6.length) {
        advFac.push('补"整类缺失"的 ' + zero6.map(function (x) { return SH6[x.c]; }).join('、'));
      } else if (weak6.length) {
        /* 民生优先：弱项里先挑民生型（菜市场 / 医疗 / 养老托幼 / 文体休闲） */
        var MS = { '菜市场与生鲜': 1, '医疗健康': 1, '养老托幼': 1, '文体休闲': 1 };
        var wkMin = weak6.filter(function (x) { return MS[x.c]; });
        var pickW = (wkMin.length ? wkMin : weak6).slice(0, 2);
        advFac.push('补足 ' + pickW.map(function (x) { return SH6[x.c]; }).join('、') +
          '（未达基准' + (wkMin.length ? '，民生优先' : '') + '）');
      }
      if (fm.livelihood / (fm.total6 || 1) < 0.5) advFac.push('提高民生型占比（当前 ' + Math.round(fm.livelihood / (fm.total6 || 1) * 100) + '%），控制纯消费型业态');
      if (fm.dims && fm.dims.elder < 60) advSrv.push('适老公平得分仅 <b>' + fm.dims.elder.toFixed(0) + '/100</b>，推行适老化改造、错峰开放与上门服务');
      if (fm.dims && fm.dims.percap < 40) advSrv.push('人均配置得分仅 <b>' + fm.dims.percap.toFixed(0) + '/100</b>，新增供给应优先落民生类并服务本组团人口');
      add('<b>补通道</b>：' + (advCh.length ? advCh.join('；') : '暂无明显路网阻隔，可维持现状'));
      add('<b>补设施</b>：' + (advFac.length ? advFac.join('；') : '数量已达标，无需新增，避免重复建设'));
      add('<b>补服务</b>：' + (advSrv.length ? advSrv.join('；') : '可维持现有服务，重点跟踪老年人口变化'));

      /* 全区对照 */
      var rankAll = S.origins.map(function (o2) {
        var s2 = SCORE ? SCORE[mkey][String(o2.fid)] : null;
        return { name: o2.name, total: s2 ? s2.total : 0, grade: s2 ? s2.grade : '', fid: o2.fid };
      }).sort(function (x, y) { return x.total - y.total; });
      add('全区对照（五维综合得分）：垫底 <b>' + rankAll[0].name + '</b>（' + rankAll[0].total.toFixed(1) + ' / ' + rankAll[0].grade + '），' +
        '最优 <b>' + rankAll[rankAll.length - 1].name + '</b>（' + rankAll[rankAll.length - 1].total.toFixed(1) + ' / ' + rankAll[rankAll.length - 1].grade + '）；' +
        '本小区位于第 ' + fm.rank + ' 位，' + (fm.rank <= 7 ? '属供给较好梯队，可作示范样板' :
          fm.rank >= 15 ? '属短板梯队，建议列入优先改造清单' : '属中等水平，可通过补通道/补服务小幅提升') + '。');

    } else if (center && center.type !== 'origin' && A) {
      /* 自定义中心：仅网格口径 */
      h('自定义中心网格体检（左侧估算口径）');
      add('中心「' + A.centerName + '」不在 20 个小区之列，缺少官方等时圈口径，以下结论基于网格估算：' +
        '综合覆盖率 <b>' + A.total.toFixed(1) + '%</b>，采样 ' + A.nCells + ' 格，盲区格次 <b>' + A.blindCells + '</b>' +
        (A.pseudoCount ? '，伪覆盖 ' + A.pseudoCount + ' 处' : '') + '。');
      var ordC = CLS.map(function (c, i) { return { c: c, cv: A.cover[i] * 100 }; }).sort(function (x, y) { return x.cv - y.cv; });
      add('覆盖最弱：<b>' + ordC[0].c.short + '</b> ' + ordC[0].cv.toFixed(0) + '%、<b>' + ordC[1].c.short + '</b> ' +
        ordC[1].cv.toFixed(0) + '%；最强：<b>' + ordC[ordC.length - 1].c.short + '</b> ' + ordC[ordC.length - 1].cv.toFixed(0) + '%。');
      h('规划建议');
      add('<b>补设施</b>：优先在盲区最集中的 <b>' + ordC[0].c.short + '</b>、<b>' + ordC[1].c.short + '</b> 类布点，可参考地图红格定位候选位置。');
      add('<b>补通道</b>：若圈内障碍点较多或绕行系数偏高，先打通步行联系再补设施，避免"建了也走不到"。');
    } else {
      /* 未设定中心：全区诊断 */
      h('全区诊断（未选定中心）');
      var rankAll2 = S.origins.map(function (o2) {
        var s2 = SCORE ? SCORE[mkey][String(o2.fid)] : null;
        return { name: o2.name, total: s2 ? s2.total : 0, grade: s2 ? s2.grade : '' };
      }).sort(function (x, y) { return x.total - y.total; });
      add('当前未选定分析中心。全区 20 个小区中，五维综合得分垫底的是 <b>' + rankAll2[0].name + '</b>（' +
        rankAll2[0].total.toFixed(1) + ' / ' + rankAll2[0].grade + '），最优的是 <b>' +
        rankAll2[rankAll2.length - 1].name + '</b>（' + rankAll2[rankAll2.length - 1].total.toFixed(1) + ' / ' +
        rankAll2[rankAll2.length - 1].grade + '）。');
      if (SCORE) {
        var tots = S.origins.map(function (o2) { return (SCORE[mkey][String(o2.fid)] || {}).total || 0; });
        var avg = tots.reduce(function (a, b) { return a + b; }, 0) / (tots.length || 1);
        add('20 小区平均综合得分 <b>' + avg.toFixed(1) + '</b>，最高 ' + Math.max.apply(null, tots).toFixed(1) +
          '、最低 ' + Math.min.apply(null, tots).toFixed(1) + '，极差 ' + (Math.max.apply(null, tots) - Math.min.apply(null, tots)).toFixed(1) + ' 分。');
      }
      h('规划建议');
      add('优先关注得分靠后的组团（中交锦澜府、惠景园、春都惠景园A区），其共性是<b>15 分钟圈面积小、断头路多</b>，应以<b>补通道</b>为先。');
      add('点击地图上的小区起点或从「选择中心点」下拉选择后，可获得该小区覆盖全部面板的完整体检诊断。');
    }

    /* ---------- 数据来源 ---------- */
    h('诊断数据来源');
    add('① 五维评分：供给 30%（等时圈内六小类数）/ 人均 20%（组团人均）/ 步行效率 20%（等效半径÷1200 m）/' +
      '路网顺直 15%（1÷绕行）/ 适老公平 15%（1−|适老缩减|），各维在同期 20 小区内 min–max 标准化后加权；' +
      '② 等时圈：ArcGIS 服务区分析（真实路网，gdb 5/10/15 分钟青年/老年）；③ 设施：项目 2251 条 POI 纠偏后与等时圈叠加；' +
      '④ 人口：小区户数 × 2.47（呈贡区七普户均），户数取自政府居务公开与项目公开资料；' +
      '⑤ 路网效率/障碍：OSM 路网 Dijkstra 分析；⑥ 网格体检：路网洪泛 + 绕行 1.35 估算（仅左侧，右侧无此项）。' +
      '以上均为实测或公开统计数据，本助手仅做规则化归因与建议，不含随机生成内容。');

    openModal('规划助手', L.join(''));
  }

  /* =======================================================
     演示模式（按综合排名自动巡航）
     ======================================================= */
  function stopDemo(silent) {
    if (!demoTimer) return;
    clearInterval(demoTimer);
    demoTimer = null;
    $('btnDemo').textContent = '演示模式';
    $('btnDemo').classList.remove('is-on');
    if (!silent) toast('演示模式已退出');
  }
  function demoStep() {
    if (demoIdx2 >= demoList.length) demoIdx2 = 0;
    var o = demoList[demoIdx2++];
    shadeSel.value = 'access';
    renderLegend();
    APP.setFocus(o.fid, true);            // observer 同步中心并重跑体检
    if (!gridOn) runCheckup();
    toast('演示 ' + demoIdx2 + '/' + demoList.length + '：' + o.name);
  }
  var demoList = null, demoIdx2 = 0;
  function startDemo() {
    if (document.body.classList.contains('is-3d')) { toast('请先切回二维视图再进入演示'); return; }
    demoList = S.origins.slice().sort(function (x, y) { return x.rank - y.rank; });
    demoIdx2 = 0;
    $('btnDemo').textContent = '退出演示';
    $('btnDemo').classList.add('is-on');
    demoStep();
    demoTimer = setInterval(demoStep, 7000);
  }

  /* =======================================================
     顶栏 / 顶部按钮绑定
     ======================================================= */
  $('btnHistory').addEventListener('click', showHistory);
  $('btnDataInfo').addEventListener('click', function () { openModal('数据说明', DATAINFO_HTML); });
  $('btnExportImg').addEventListener('click', exportImage);

  /* ---- 导出报告：下拉选择两个模块 ---- */
  var repSplit = $('repSplit'), repMenu = $('repMenu'), repTip = $('repTip');
  function repClose() {
    repSplit.classList.remove('is-open');
    $('btnExportRep').setAttribute('aria-expanded', 'false');
  }
  $('btnExportRep').addEventListener('click', function (e) {
    e.stopPropagation();
    var willOpen = !repSplit.classList.contains('is-open');
    if (willOpen) {
      var hasOne = !!(center && center.type === 'origin');
      repMenu.querySelector('[data-scope="one"]').classList.toggle('is-off', !hasOne);
      repTip.textContent = hasOne
        ? '当前定位：' + (center.name || '已选小区')
        : '当前未定位到小区，单点报告需先在左侧选定中心点';
      repSplit.classList.add('is-open');
      $('btnExportRep').setAttribute('aria-expanded', 'true');
    } else { repClose(); }
  });
  Array.prototype.forEach.call(repMenu.querySelectorAll('.rep-mi'), function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (b.classList.contains('is-off')) { toast('请先选定一个小区，再导出单点报告'); return; }
      repClose();
      exportReport(b.getAttribute('data-scope'));
    });
  });
  document.addEventListener('click', function (e) {
    if (!repSplit.contains(e.target)) repClose();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') repClose(); });

  $('btnAI').addEventListener('click', aiAdvice);
  $('btnDemo').addEventListener('click', function () { demoTimer ? stopDemo() : startDemo(); });

  /* =======================================================
     方案沙盘：补建/停用设施 → 公平性前后对比 → 最优补点推荐
     公平性口径：20 个小区在 15 分钟步行、当前人群步速下，
     加权类别覆盖得分（民生类 1.5）——与体检报告得分同构
     ======================================================= */
  var sbClsSel = $('lpSbCls'), sbAddBtn = $('lpSbAdd'), sbOffBtn = $('lpSbOff'),
      sbMoveBtn = $('lpSbMove'), sbFuncBtn = $('lpSbFunc'),
      sbList = $('lpSbList'), sbCompare = $('lpSbCompare'),
      sbOptBtn = $('lpSbOpt'), sbOptList = $('lpSbOptList');
  var sbMode = null;                    // null | 'add' | 'off' | 'move' | 'func'
  var sbMoveSel = null;                 // 调整位置模式：已选中待搬迁的设施
  var sbLayer = L.layerGroup().addTo(map);
  var recLayer = L.layerGroup().addTo(map);
  var sbRecs = [];                      // 推荐补点结果（分类型）
  var lastRecMode = null;               // 当前清单所属视角；切视角后自动重算，避免展示与数据脱节
  var lastBlindCnt = null;              // 最近一次扫描的各类盲区小区数
  var lastOptStat = null;               // 最近一次扫描的过程统计（用于「点位怎么来的」说明）
  var lastAllCands = null;              // 最近一次扫描的全部候选记录（用于逐点对比分析）

  sbClsSel.innerHTML = SB6.map(function (c) {
    var m = clsMeta(c);
    return '<option value="' + c + '">' + m.short + '（' + majorOf(c) + '）</option>';
  }).join('');
  sbClsSel.value = '菜市场与生鲜';

  function clsShort(k) {
    for (var i = 0; i < CLS.length; i++) if (CLS[i].k === k) return CLS[i].short;
    return k;
  }
  /* 与等时圈同口径：15 分钟 = 步速 × 15 的「路网步行距离」，不再二次 ÷ 绕行系数 */
  function fairRnet() { return speed() * 15; }

  function byClsBase() {
    var b = {};
    CLS.forEach(function (c) { b[c.k] = []; });
    facMeta.forEach(function (r) { if (b[r.cls]) b[r.cls].push(r); });
    return b;
  }

  /* 单组洪水 → 20 小区得分 + 基尼 + 垫底 */
  function fairnessStats(rows) {
    var n = rows.length, sum = 0, i, j;
    for (i = 0; i < n; i++) sum += rows[i].score;
    var gnum = 0;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) gnum += Math.abs(rows[i].score - rows[j].score);
    var gini = sum > 0 ? gnum / (2 * n * sum) : 0;
    var sorted = rows.slice().sort(function (a, b) { return a.score - b.score; });
    return { rows: rows, mean: sum / n, gini: gini, min: sorted[0] };
  }
  function originFairness(floodsArr, Rnet) {
    var rows = S.origins.map(function (o) {
      var sp = snapNode(o.lat, o.lon, 300);
      var vals = CLS.map(function (c, ci) {
        if (!sp) return 0;
        return (floodsArr[ci][sp.idx] + sp.d <= Rnet) ? 1 : 0;
      });
      return { fid: o.fid, name: o.name, score: scoreOf(vals) };
    });
    return fairnessStats(rows);
  }
  /* 基线洪泛缓存（不含沙盘改动，按人群步速分档） */
  var fairBaseCache = {};
  function fairBase() {
    if (!ensureNet()) return null;
    var key = String(speed());
    if (!fairBaseCache[key]) fairBaseCache[key] = { Rnet: fairRnet(), floods: floodsFrom(byClsBase(), fairRnet()) };
    return fairBaseCache[key];
  }

  /* —— 沙盘动作 —— */
  function sbSetMode(m) {
    sbMode = m;
    if (m !== 'move') sbMoveSel = null;                 // 切出搬迁模式时清除半选状态
    sbAddBtn.classList.toggle('is-on', m === 'add');
    sbAddBtn.textContent = m === 'add' ? '✕ 取消补建' : '＋补建选点';
    sbOffBtn.classList.toggle('is-on', m === 'off');
    sbOffBtn.textContent = m === 'off' ? '✕ 取消停用模式' : '✕ 停用设施（点图选取，同点再点恢复）';
    sbMoveBtn.classList.toggle('is-on', m === 'move');
    sbMoveBtn.textContent = m === 'move' ? '✕ 取消调整位置' : '⇄ 调整位置';
    sbFuncBtn.classList.toggle('is-on', m === 'func');
    sbFuncBtn.textContent = m === 'func' ? '✕ 取消功能叠加' : '＋ 功能叠加';
    document.querySelector('.map-card').classList.toggle('lp-picking', !!m);
  }
  function sbAddAt(lat, lng, verb, cls) {
    if (!ensureNet()) { toast('路网索引不可用，沙盘需要真实路网口径'); return; }
    cls = cls || sbClsSel.value;
    verb = verb || '补建';
    var rec = {
      lat: lat, lng: lng, name: verb + '·' + clsShort(cls) + '（' + lat.toFixed(4) + ',' + lng.toFixed(4) + '）',
      cls: cls, added: true, net: snapNode(lat, lng, 300) || { idx: -1, d: Infinity }
    };
    SCN.add.push(rec);
    afterScenarioChange('已' + verb + ' ' + clsShort(cls) + '，公平性与体检已重算');
  }
  function sbToggleOff(lat, lng) {
    var mLon = mPerLng(lat), best = null, bd = 300 * 300;
    facMeta.forEach(function (r) {
      if (r.added) return;
      var dy = (r.lat - lat) * M_LAT, dx = (r.lng - lng) * mLon, d2 = dx * dx + dy * dy;
      if (d2 < bd) { bd = d2; best = r; }
    });
    if (!best) { toast('点击处 300 m 内没有设施点'); return; }
    best._off = !best._off;
    if (best._off) SCN.off.push(best);
    else SCN.off = SCN.off.filter(function (x) { return x !== best; });
    afterScenarioChange((best._off ? '已停用 ' : '已恢复 ') + best.name);
  }
  /* 300m 内最近的基线设施（排除已停用/已搬迁/补建点） */
  function nearestFac(lat, lng) {
    var mLon = mPerLng(lat), best = null, bd = 300 * 300;
    facMeta.forEach(function (r) {
      if (r.added || r._off || r._moved) return;
      var dy = (r.lat - lat) * M_LAT, dx = (r.lng - lng) * mLon, d2 = dx * dx + dy * dy;
      if (d2 < bd) { bd = d2; best = r; }
    });
    return best;
  }
  /* —— 调整位置：两步交互——先点设施选中，再点新位置完成搬迁 —— */
  function sbMove(lat, lng) {
    if (!ensureNet()) { toast('路网索引不可用，沙盘需要真实路网口径'); return; }
    if (!sbMoveSel) {
      var f = nearestFac(lat, lng);
      if (!f) { toast('点击处 300 m 内没有设施点'); return; }
      sbMoveSel = f;
      toast('已选中 ' + f.name + '，请再点一处作为新位置');
      return;
    }
    var f = sbMoveSel; sbMoveSel = null;
    SCN.move.push({
      lat: lat, lng: lng, name: f.name + '（调整后）', cls: f.cls, added: true,
      net: snapNode(lat, lng, 300) || { idx: -1, d: Infinity }, _from: f
    });
    f._moved = true;
    afterScenarioChange('已将 ' + f.name + ' 调整到新位置，公平性与体检已重算');
  }
  function sbUndoMove(mv) {
    mv._from._moved = false;
    SCN.move = SCN.move.filter(function (x) { return x !== mv; });
    afterScenarioChange('已撤销调整 ' + mv._from.name);
  }
  /* —— 功能叠加：先在类别下拉选"要新增的功能"，再点设施，该设施同时按新类别计分 —— */
  function sbToggleFunc(lat, lng) {
    if (!ensureNet()) { toast('路网索引不可用，沙盘需要真实路网口径'); return; }
    var cls = sbClsSel.value;
    var f = nearestFac(lat, lng);
    if (!f) { toast('点击处 300 m 内没有设施点'); return; }
    if (f.cls === cls) { toast(f.name + ' 本身已属「' + clsShort(cls) + '」，请先在上方类别下拉换一个要叠加的功能'); return; }
    if (f._extraCls === cls) {
      f._extraCls = null;
      SCN.func = SCN.func.filter(function (x) { return x.rec !== f; });
      afterScenarioChange('已移除 ' + f.name + ' 的「' + clsShort(cls) + '」功能');
    } else {
      SCN.func = SCN.func.filter(function (x) { return x.rec !== f; });   // 换叠加类别
      f._extraCls = cls;
      SCN.func.push({ rec: f, cls: cls });
      afterScenarioChange('已为 ' + f.name + ' 叠加「' + clsShort(cls) + '」功能（一点多能）');
    }
  }
  function sbUndoFunc(fr) {
    fr.rec._extraCls = null;
    SCN.func = SCN.func.filter(function (x) { return x !== fr; });
    afterScenarioChange('已移除 ' + fr.rec.name + ' 的叠加功能');
  }
  function afterScenarioChange(msg) {
    rebuildLive();
    invalidateAnalysis();
    timeProfileCache = null;               // 沙盘改动 → 24h 剖面缓存失效（键只含规模，必须显式清）
    if (gridOn) runCheckup();
    renderSbList(); renderSbCompare(); drawSbMarkers();
    if (typeof renderTimeUI === 'function') renderTimeUI();   // 沙盘改动 → 24h 剖面同步
    toast(msg);      // 保持当前选点模式，便于连续放置；再点按钮退出
  }
  function sbRemoveAdd(rec) {
    SCN.add = SCN.add.filter(function (x) { return x !== rec; });
    afterScenarioChange('已撤销 ' + rec.name);
  }
  function sbRestoreOff(rec) {
    rec._off = false;
    SCN.off = SCN.off.filter(function (x) { return x !== rec; });
    afterScenarioChange('已恢复 ' + rec.name);
  }
  function clearScenario() {
    SCN.off.forEach(function (r) { r._off = false; });
    SCN.move.forEach(function (m) { m._from._moved = false; });
    SCN.func.forEach(function (f) { f.rec._extraCls = null; });
    SCN.add = []; SCN.off = []; SCN.move = []; SCN.func = [];
    sbMoveSel = null;
    recLayer.clearLayers();
    afterScenarioChange('方案已清空，恢复基线');
  }

  /* —— 沙盘渲染 —— */
  function renderSbList() {
    var h = '';
    SCN.add.forEach(function (r, i) {
      h += '<div class="lp-sb-row"><i class="add"></i><span class="n">' + r.name + '</span>' +
        '<button class="lp-mini" data-sb="del" data-i="' + i + '">撤销</button></div>';
    });
    SCN.off.forEach(function (r, i) {
      h += '<div class="lp-sb-row"><i class="off"></i><span class="n">停用 · ' + r.name + '</span>' +
        '<button class="lp-mini" data-sb="res" data-i="' + i + '">恢复</button></div>';
    });
    SCN.move.forEach(function (m, i) {
      h += '<div class="lp-sb-row"><i class="add"></i><span class="n">⇄ 调整 · ' + m.name + '</span>' +
        '<button class="lp-mini" data-sb="unmove" data-i="' + i + '">撤销</button></div>';
    });
    SCN.func.forEach(function (f, i) {
      h += '<div class="lp-sb-row"><i class="add"></i><span class="n">＋叠加 · ' + f.rec.name + ' → ' + clsShort(f.cls) + '</span>' +
        '<button class="lp-mini" data-sb="unfunc" data-i="' + i + '">撤销</button></div>';
    });
    if (SCN.add.length + SCN.off.length + SCN.move.length + SCN.func.length > 1) {
      h += '<button class="lp-btn lp-wide lp-danger" id="lpSbClear" style="margin-top:4px">清空方案，恢复基线</button>';
    }
    sbList.innerHTML = h;
    var clr = sbList.querySelector('#lpSbClear');
    if (clr) clr.addEventListener('click', clearScenario);
  }
  function fmtG(v) { return v.toFixed(3); }
  function renderSbCompare() {
    if (!SCN.add.length && !SCN.off.length && !SCN.move.length && !SCN.func.length) {
      sbCompare.innerHTML = '<div class="lp-sb-empty">补建、停用、调整位置或叠加功能后，这里实时给出<br>20 个小区的公平性前后对比</div>';
      return;
    }
    var base = fairBase();
    if (!base) { sbCompare.innerHTML = '<div class="lp-sb-empty">路网索引不可用，无法计算公平性</div>'; return; }
    var f0 = originFairness(base.floods, base.Rnet);
    var f1 = originFairness(floodsFrom(facByClsLive, base.Rnet), base.Rnet);
    var map0 = {};
    f0.rows.forEach(function (r) { map0[r.fid] = r.score; });
    var imp = 0, worse = 0;
    f1.rows.forEach(function (r) {
      var d = r.score - map0[r.fid];
      if (d > 0.05) imp++; else if (d < -0.05) worse++;
    });
    var dMean = f1.mean - f0.mean, dGini = f1.gini - f0.gini, dMin = f1.min.score - f0.min.score;
    function row(name, before, after, delta, good, unit) {
      var cls = Math.abs(delta) < 0.005 ? '' : (delta > 0 === good ? 'up' : 'down');
      return '<div class="lp-sb-m"><span>' + name + '</span><b>' + before + '<em>→</em>' + after + '</b>' +
        '<i class="' + cls + '">' + (delta > 0 ? '+' : '') + delta + '</i></div>';
    }
    sbCompare.innerHTML =
      '<div class="lp-sb-card">' +
      '<div class="lp-sb-cap">公平性前后对比 <em>15 分钟 · ' + speed() + ' m/min · ' + S.origins.length + ' 小区</em></div>' +
      row('平均得分', f0.mean.toFixed(1), f1.mean.toFixed(1), dMean.toFixed(1), true, '') +
      row('基尼系数', fmtG(f0.gini), fmtG(f1.gini), (dGini >= 0 ? '+' : '') + dGini.toFixed(3), false, '') +
      row('垫底小区', f0.min.score.toFixed(1), f1.min.score.toFixed(1), dMin.toFixed(1), true, '') +
      '<div class="lp-sb-foot">受益小区 <b>' + imp + '</b> 个' + (worse ? ' · 受损 <b>' + worse + '</b> 个' : '') +
      ' · 当前垫底：' + f1.min.name + '</div>' +
      '<div class="lp-sb-hint">平均分涨不等于更公平——看基尼是否下降、垫底小区是否抬升</div>' +
      '</div>';
  }
  function pinIcon(color, cls) {
    return L.divIcon({
      className: '',
      html: '<div class="lp-sb-pin add" style="background:' + color + '">' +
        '<b class="lp-sb-glyph">' + clsShort(cls).replace(/设施$/, '').charAt(0) + '</b></div>',
      iconSize: [18, 18], iconAnchor: [9, 9]
    });
  }
  function addPointPopup(r) {
    var m = clsMeta(r.cls);
    var major = majorOf(r.cls);
    var d = document.createElement('div');
    d.className = 'lp-sb-pop';
    d.innerHTML =
      '<div class="h"><i style="background:' + m.c + '"></i><b>' + m.short + '</b>' +
      '<span class="maj ' + (major === '民生型' ? 'ms' : 'xf') + '">' + major + '</span></div>' +
      '<div class="t">设施类型：' + r.cls + '</div>' +
      '<div class="a">手动补建点位 · 已纳入当前方案<br>' +
      '位置 ' + r.lat.toFixed(4) + ', ' + r.lng.toFixed(4) + '</div>' +
      '<button class="btn" data-act="del">撤销此补建</button>';
    d.querySelector('.btn').addEventListener('click', function () {
      map.closePopup();
      sbRemoveAdd(r);
    });
    return d;
  }
  function drawSbMarkers() {
    sbLayer.clearLayers();
    SCN.add.forEach(function (r) {
      var m = clsMeta(r.cls);
      L.marker([r.lat, r.lng], { icon: pinIcon(m.c, r.cls) })
        .addTo(sbLayer)
        .bindTooltip('＋补建 · ' + clsShort(r.cls) + ' · ' + r.name, { direction: 'top', offset: [0, -6] })
        .bindPopup(addPointPopup(r), { offset: [0, -6], minWidth: 210 });
    });
    SCN.off.forEach(function (r) {
      L.circleMarker([r.lat, r.lng], { radius: 7, color: '#475569', weight: 2.5, fillColor: '#94A3B8', fillOpacity: .95 })
        .addTo(sbLayer).bindTooltip('✕ 已停用 · ' + r.name);
    });
    SCN.move.forEach(function (mv) {
      L.marker([mv.lat, mv.lng], {
        icon: L.divIcon({ className: '', html: '<div class="lp-sb-pin mv"></div>', iconSize: [18, 18], iconAnchor: [9, 9] })
      }).addTo(sbLayer).bindTooltip('⇄ 调整至此 · ' + mv.name);
      L.circleMarker([mv._from.lat, mv._from.lng], { radius: 6, color: '#94A3B8', weight: 2, dashArray: '3 3', fillColor: '#CBD5E1', fillOpacity: .9 })
        .addTo(sbLayer).bindTooltip('原址空置 · ' + mv._from.name);
    });
    SCN.func.forEach(function (f) {
      L.circleMarker([f.rec.lat, f.rec.lng], { className: 'lp-sb-func', radius: 9, color: '#7C5CFA', weight: 2.5, fillColor: '#C4B5FD', fillOpacity: .95 })
        .addTo(sbLayer).bindTooltip('＋功能叠加 · ' + f.rec.name + ' → ' + clsShort(f.cls));
    });
  }

  /* —— 推荐补点：跨类别扫描可行点位，分类型符号化 + 点击弹窗 —— */
  /* ★ v2 重写（2026-10-24）——
     旧版三处致命缺陷，导致惠景园 / 中交·锦澜府这类「低分组团」完全得不到补点建议：
       ① 类别筛选只看「零覆盖盲区」：某类若对某小区还能走到 1 处，就完全不进入扫描。
          惠景园 / 中交 的 18 个类别缺口中，15 个因「够得着 1 处」被漏掉
          （购物便利 2 处 vs 基准 132 处、达标率仅 1.5%，却因可达而被跳过）。
       ② 打分用二值可达（0/1）：补一个点只让某小区得分 +12.5 分（全有或全无），
          与右侧权威评分的「数量达标率」口径断裂 → 排序与评分页对不上。
       ③ 无目标导向：候选点在整个研究区网格盲扫，谁离哪个小区近就跟谁近，
          低分组团（惠景园、中交）没有专属保障，推荐点位经常落在别的组团。

     v2 改为：数量达标率口径 + 目标小区优先 + 位置必须落在目标小区真实可达圈内。
  */

  /* 各小区 × 六小类的设施计数（与右侧评分同源：gdb 真实 15 分钟等时圈 × POI 叠加） */
  var FSTAB = null;
  function fsTabOf(mode) {
    if (!FSTAB) FSTAB = (window.APP_DATA && window.APP_DATA.facStructure) || null;
    if (!FSTAB) return null;
    return FSTAB[mode === 'elder' ? 'elder' : 'std'] || null;
  }
  /* 六小类中位数基准（与 app.js fsBase 同口径） */
  function clsBase(mode) {
    var tab = fsTabOf(mode); if (!tab) return null;
    var out = {};
    SB6.forEach(function (c) {
      var v = Object.keys(tab).map(function (k) { return tab[k][c] || 0; }).sort(function (a, b) { return a - b; });
      out[c] = Math.ceil((v[9] + v[10]) / 2);
    });
    return out;
  }
  /* 小区某类设施计数 */
  function clsCount(fid, cls, mode) {
    var tab = fsTabOf(mode); if (!tab || !tab[fid]) return 0;
    return tab[fid][cls] || 0;
  }
  /* 小区某类达标率（数量口径，与右侧评分一致） */
  function clsRate(fid, cls, mode, base) {
    var b = (base || clsBase(mode))[cls];
    if (!b) return 0;
    return Math.min(1, clsCount(fid, cls, mode) / b);
  }
  /* 六小类权重（民生型 1.5 / 消费型 1.0，与全站评分一致） */
  var CLS_W = { '菜市场与生鲜': 1.5, '医疗健康': 1.5, '养老托幼': 1.5, '文体休闲': 1.5,
                '生活服务': 1, '购物与便利': 1 };

  /* 补点引擎的目标小区集合：
     ① 当前选中的小区（用户正在看的）
     ② 全部硬缺口小区（任一类别数量达标率 < 60%）
     ③ 重点保障组团（低分组团）：惠景园、中交·锦澜府 —— 按组团人口与得分排名自动识别
     目标小区会获得额外的「优先」权重，候选点也必须落在目标小区的真实可达圈内。 */
  function targetOrigins(mode) {
    var base = clsBase(mode);
    if (!base) return S.origins.slice();
    var sc = (window.APP_DATA && window.APP_DATA.score) ? window.APP_DATA.score[mode === 'elder' ? 'elder' : 'std'] : null;
    /* 重点保障：按五维综合得分排名末 4 位，且组团人口 ≥ 3000 人 */
    var grpPop = {};
    S.origins.forEach(function (o) {
      var g = o.group || '';
      if (!grpPop[g]) grpPop[g] = 0;
      grpPop[g] += (POP && POP.origins[String(o.fid)] ? POP.origins[String(o.fid)].pop : 0) || 0;
    });
    var focus = [];
    S.origins.forEach(function (o) {
      var s = sc && sc[String(o.fid)];
      var rank = s ? s.rank : 99;
      var hard = SB6.some(function (c) { return clsRate(o.fid, c, mode, base) < 0.6; });
      var key = (grpPop[o.group || ''] || 0) >= 3000 && rank >= 17;
      if (hard || key || o.fid === state.focus) focus.push(o);
    });
    return focus.length ? focus : S.origins.slice();
  }

  /* ——————————————————————————————————————————————————————————
     可落地性指数 LC（0–100）★ 2026-10-25 重做
     ------------------------------------------------------------
     与「公平性增益」严格分开：
       · 增益（gainSum / servedPop）回答「值不值得在这儿补」
       · 可落地性（LC）回答「补不补得成、建成后活不活得下去」
     旧版「可行性」的四个致命问题（已废弃）：
       ① 基线 42 分凭空给——荒地上什么也没有也至少 42 分；
       ② r.stock 与 r.nearStock 判据完全相同（都是 250 m 内有同类），
          同一件事被加两次分（+20 与 +6）；
       ③ r.onTarget 在候选生成时硬编码为 true（候选位本就只在目标小区
          可达圈内生成，属前置过滤），却仍恒定 +8；
       ④ 受益人口阈值只有 800 人，实测 950 个候选位全部拿满 10 分，
          且「受益人口多」本就不等于「能落地」。
       结果：12 个推荐位的分数堆到 51–100，6 个并列 100，毫无区分度。
     新版六因子全部由实测字段推导，无固定基线、无恒定项：
       ① 用地载体 30　② 设施体量 20　③ 服务半径 18
       ④ 运营支撑 18　⑤ 现状协同 14　⑥ 重复建设扣分 ≤25
     满 100，无保底，低就是低。
     —————————————————————————————————————————————————————————— */

  /* 六小类典型用地体量与审批门槛：
     依据 GB 50180-2018《城市居住区规划设计标准》附录 B（配套设施）、
     《社区卫生服务中心·站建设标准》（建标 163）、《标准化菜市场设置与管理规范》。
     体量越大 → 需独立用地/消防环评、审批层级越高 → 落地越慢。 */
  var LC_BULK = {
    '购物与便利': { v: 20, lv: 'S', t: '小体量·底商可嵌入', s: '50–200 m²' },
    '养老托幼': { v: 19, lv: 'S', t: '小体量·社区用房', s: '200–500 m²' },
    '生活服务': { v: 18, lv: 'M', t: '中体量·沿街底商', s: '80–300 m²' },
    '医疗健康': { v: 15, lv: 'M', t: '中体量·需卫健审批', s: '≥150 m²' },
    '菜市场与生鲜': { v: 10, lv: 'L', t: '大体量·独立占地', s: '1000–2000 m²' },
    '文体休闲': { v: 8, lv: 'L', t: '大体量·独立用地', s: '≥800 m²' }
  };

  function lcLevel(s) {
    return s >= 80 ? { t: '高·可近期实施', c: '#0E9F6E' }
      : s >= 65 ? { t: '中高·协调后可实施', c: '#1F5FE0' }
        : s >= 50 ? { t: '中·条件受限', c: '#D97706' }
          : { t: '偏低·落地难度大', c: '#DC2626' };
  }

  function lcScore(r) {
    var F = [];
    var around = r.around || {}, aTot = 0, aN = 0;
    Object.keys(around).forEach(function (k) { aTot += around[k]; aN++; });
    var sd = r.sameDist;

    /* ① 用地载体（30）——有没有现成的房/地，这是落地第一道关 */
    var A, aw;
    if (sd != null && sd <= 120) { A = 30; aw = '同址/邻址（同类 ' + sd + ' m），可扩容或共址'; }
    else if (sd != null && sd <= 250) { A = 26; aw = '同类 ' + sd + ' m，可依托其载体现状协调'; }
    else if (aTot >= 15) { A = 23; aw = '成熟建成区（300 m 内 ' + aTot + ' 处设施），底商/公建可租可改'; }
    else if (aTot >= 6) { A = 17; aw = '有底商载体（300 m 内 ' + aTot + ' 处设施），需腾退协调'; }
    else if (aTot >= 1) { A = 10; aw = '载体稀少（300 m 内仅 ' + aTot + ' 处设施）'; }
    else { A = 6; aw = '300 m 内无建成载体，需空地新建'; }
    F.push({ k: '用地载体', v: A, m: 30, why: aw });

    /* ② 设施体量（20）——类别决定最小用地与审批门槛 */
    var B = LC_BULK[r.cls] || { v: 14, lv: 'M', t: '中等体量', s: '—' };
    F.push({ k: '设施体量', v: B.v, m: 20, why: B.t + '（' + B.s + '）' });

    /* ③ 服务半径（18）——到最近受益小区的真实路网步行距离，
       分段对齐社区级设施 500–800 m 服务半径的通行做法 */
    var dMin = Infinity;
    (r.reachDetail || []).forEach(function (x) { if (x.dist < dMin) dMin = x.dist; });
    var C, cw;
    if (!isFinite(dMin)) { C = 3; cw = '无受益小区'; }
    else if (dMin <= 250) { C = 18; cw = '最近受益小区步行 ' + Math.round(dMin) + ' m，服务最直接'; }
    else if (dMin <= 400) { C = 16; cw = '最近受益小区步行 ' + Math.round(dMin) + ' m'; }
    else if (dMin <= 600) { C = 12; cw = '最近受益小区步行 ' + Math.round(dMin) + ' m'; }
    else if (dMin <= 800) { C = 8; cw = '最近受益小区步行 ' + Math.round(dMin) + ' m（偏远）'; }
    else { C = 4; cw = '最近受益小区步行 ' + Math.round(dMin) + ' m（接近 15 分钟上限）'; }
    F.push({ k: '服务半径', v: C, m: 18, why: cw });

    /* ④ 运营支撑（18）——等效服务人口：候选位 15 分钟内可达的**全部**小区
       （不只是待补的那 6 个目标小区），按步行距离衰减（1000 m 归零，留 0.3 底）。
       注意：这里衡量的是「客流能不能养活这个设施」，不是「受益人口越多越可行」
       ——后者属于优先级，不是可落地性。 */
    var effPop = r.effPop != null ? r.effPop : 0;
    var D, dw;
    if (effPop >= 5000) { D = 18; dw = '等效服务人口 ' + Math.round(effPop).toLocaleString() + ' 人，客流充足'; }
    else if (effPop >= 3000) { D = 15; dw = '等效服务人口 ' + Math.round(effPop).toLocaleString() + ' 人'; }
    else if (effPop >= 1500) { D = 11; dw = '等效服务人口 ' + Math.round(effPop).toLocaleString() + ' 人，偏少'; }
    else { D = 6; dw = '等效服务人口仅 ' + Math.round(effPop).toLocaleString() + ' 人，运营压力大'; }
    F.push({ k: '运营支撑', v: D, m: 18, why: dw });

    /* ⑤ 现状协同（14）——300 m 内已有设施类别数，决定能否快速形成生活圈节点、共享客流 */
    var E, ew;
    if (aN >= 5) { E = 14; } else if (aN === 4) { E = 11; }
    else if (aN === 3) { E = 8; } else if (aN === 2) { E = 5; } else { E = 2; }
    ew = '周边 300 m 内 ' + aN + ' 类既有设施' + (aN >= 4 ? '，可共享客流' : '，配套薄弱');
    F.push({ k: '现状协同', v: E, m: 14, why: ew });

    /* ⑥ 重复建设（扣分 ≤25）——与既有同类过近，补了也是重复立项 */
    var G = 0, gw;
    if (sd != null && sd <= 120) { G = -25; gw = '距同类仅 ' + sd + ' m，重复建设风险高'; }
    else if (sd != null && sd <= 180) { G = -6; gw = '距同类 ' + sd + ' m，偏近'; }
    else { gw = sd != null ? '距最近同类 ' + sd + ' m，不构成重复' : '周边无同类'; }
    F.push({ k: '重复建设', v: G, m: 0, why: gw });

    var s = 0;
    F.forEach(function (f) { s += f.v; });
    s = Math.max(0, Math.min(100, Math.round(s)));
    /* 建设路径：由载体判据直接给出，避免全站只有「存量改造 / 新建」二分 */
    var path = (sd != null && sd <= 250) ? '依托存量改造'
      : (aTot >= 15 ? '存量底商/公建改造'
        : (aTot >= 6 ? '沿街底商腾退改造' : '空地新建'));
    return {
      score: s, level: lcLevel(s), factors: F, path: path,
      effPop: Math.round(effPop),
      dMin: isFinite(dMin) ? Math.round(dMin) : null,
      aroundN: aN, aroundTot: aTot, bulk: B
    };
  }

  function recPin(r) {
    var m = clsMeta(r.cls);
    return L.divIcon({
      className: '',
      html: '<div class="lp-sb-rec" style="background:' + m.c + '">' +
        '<b>' + clsShort(r.cls).replace(/设施$/, '').charAt(0) + '</b></div>',
      iconSize: [24, 24], iconAnchor: [12, 22]
    });
  }

  function recPopup(r) {
    var m = clsMeta(r.cls);
    var major = majorOf(r.cls);
    var d = document.createElement('div');
    d.className = 'lp-sb-pop';
    /* 可落地性：总分子块 + 六因子逐项明细（每项都给出判据，读者可自行验算） */
    var lc = r.land || { score: 0, level: lcLevel(0), factors: [] };
    var lv = lc.level || lcLevel(lc.score);
    var lcRows = (lc.factors || []).map(function (f) {
      var ratio = f.m > 0 ? f.v / f.m : (f.v < 0 ? 1 : 0);
      var w = Math.max(0, Math.min(100, ratio * 100));
      var col = f.v < 0 ? '#DC2626' : ratio >= 0.75 ? '#0E9F6E' : ratio >= 0.45 ? '#1F5FE0' : '#D97706';
      return '<div class="lc-r"><div class="ln"><span>' + f.k + '</span>' +
        '<i class="bar"><b style="width:' + w.toFixed(0) + '%;background:' + col + '"></b></i>' +
        '<em' + (f.v < 0 ? ' style="color:#DC2626"' : '') + '>' +
        (f.m > 0 ? ((f.v > 0 ? '+' : '') + f.v + '<i>/' + f.m + '</i>') : (f.v === 0 ? '±0' : f.v)) +
        '</em></div>' +
        '<div class="why">' + f.why + '</div></div>';
    }).join('');
    /* 服务对象明细：哪个小区、该类补前补后、达标率 */
    var rows = (r.helpedRows || []).slice(0, 5).map(function (h) {
      var pc = h.gain / (CLS_W[r.cls] || 1) * 100;
      return '<li>' + h.name + '：该类达标率 <b>+' + pc.toFixed(2) + ' 个百分点</b></li>';
    }).join('');
    if ((r.helpedRows || []).length > 5) rows += '<li class="more">…另有 ' + (r.helpedRows.length - 5) + ' 个小区受益</li>';
    d.innerHTML =
      '<div class="h"><i style="background:' + m.c + '"></i><b>' + (r.typeName || m.short) + '</b>' +
      '<span class="maj ' + (major === '民生型' ? 'ms' : 'xf') + '">' + major + '</span></div>' +
      '<div class="t">视角口径：<b>' + (r.mode === 'elder' ? AUG.elder.label : AUG.std.label) +
      '（' + (r.mode === 'elder' ? 60 : 80) + ' m/min）</b>　·　' + (lc.path || '—') + '</div>' +
      '<div class="t">设施类别：' + r.cls +
      (r.nearHelped != null ? '　·　距最近受益小区 <b>' + r.nearHelped + ' m</b>' +
        (r.nearHelped <= AUG.elder.nearMax ? '（≤ ' + AUG.elder.nearMax + ' m 达标）'
          : '（超 ' + AUG.elder.nearMax + ' m，载体豁免）') : '') +
      '</div>' +
      '<div class="lc">' +
      '<div class="lc-hd"><span>可落地性</span>' +
      '<b style="color:' + lv.c + '">' + lc.score + '<em>/100</em></b>' +
      '<i style="color:' + lv.c + ';background:' + lv.c + '1a">' + lv.t + '</i></div>' +
      lcRows +
      '</div>' +
      '<div class="a">' +
      '覆盖增益：<b>' + r.helped + '</b> 个目标小区该类达标率获得提升<br>' +
      '受益人口：<b>' + (r.servedPop || 0).toLocaleString() + '</b> 人' +
      '（<span style="color:var(--ink-4)">优先级口径，不计入可落地性</span>）<br>' +
      (r.worstRank >= 17 ? '可抬升垫底小区（受益目标中综合排名最末 <b>第 ' + r.worstRank + '</b> 位）<br>' : '') +
      ((r.coCls && r.coCls.length) ?
        '同地块共址：<b>' + r.coCls.map(function (c) { return c; }).join('、') +
        '</b>（60m 内），建议合并为<b>一处多点复合设施</b><br>' : '') +
      /* 均等化增益：0/1 可达口径下基尼只有 0 / 0.05 / 0.10… 几个离散值，
         当 20 个小区都已可达时基尼本就是 0，此时补建提升的是「数量」而非「可达性」，如实说明。 */
      (r.giniBase > 0.0005
        ? '该类可达性基尼 <b>' + fmtG(r.giniBase) + ' → ' + fmtG(r.giniAfter) + '</b>（' +
        (r.giniImp > 0.0005 ? '降低 ' + Math.abs(r.giniImp).toFixed(3) : '无变化') + '，20 小区 0/1 口径）<br>'
        : '该类<b>20 个小区均已可达</b>（可达性基尼 0.000），本点位提升的是<b>数量充足度</b>而非可达性<br>') +
      '位置 ' + r.lat.toFixed(4) + ', ' + r.lng.toFixed(4) +
      '</div>' +
      (rows ? '<div class="sv"><b>服务对象与缺口</b><ul>' + rows + '</ul></div>' : '') +
      '<div class="btns"><button class="btn ok" data-act="adopt">✓ 采用此点位</button>' +
      '<button class="btn" data-act="dismiss">忽略</button></div>';
    d.querySelector('[data-act="adopt"]').addEventListener('click', function () {
      map.closePopup();
      sbClsSel.value = r.cls;
      sbAddAt(r.lat, r.lng, r.stock ? '改造' : '补建', r.cls);
      sbRecs = sbRecs.filter(function (x) { return x !== r; });
      drawRecMarkers(); renderRecList();
    });
    d.querySelector('[data-act="dismiss"]').addEventListener('click', function () {
      map.closePopup();
      sbRecs = sbRecs.filter(function (x) { return x !== r; });
      drawRecMarkers(); renderRecList();
    });
    /* 弹窗内可滚动：滚轮只滚内容，不传到底图触发缩放 */
    d.addEventListener('wheel', function (ev) { ev.stopPropagation(); }, { passive: true });
    return d;
  }

  function drawRecMarkers() {
    recLayer.clearLayers();
    if (!sbRecs.length) return;
    sbRecs.forEach(function (r) {
      var m = clsMeta(r.cls);
      L.marker([r.lat, r.lng], { icon: recPin(r) })
        .addTo(recLayer)
        .bindTooltip((r.typeName || clsShort(r.cls)) + ' · ' +
          (r.mode === 'elder' ? '适老' : '标准') + ' · 可落地 ' + r.landScore + '/100 · ' +
          (r.stock ? '存量改造' : '新建'),
          { direction: 'top', offset: [0, -8] })
        .bindPopup(recPopup(r), { offset: [0, -10], className: 'lp-rec-pop' });
    });
  }

  /* 视角横幅：明确「当前是哪套增补设施口径」，并逐类列出两视角要补的业态。
     这是老师检查意见里「两个视角要呈现清晰差异」的落点——
     切换视角后，清单标题、设施类型名称、点位坐标、选址判据都随之改变。 */
  function viewBannerHTML() {
    var P = aug(), O = P.key === 'elder' ? AUG.std : AUG.elder;
    var R = (lastOptStat && lastOptStat.R) ? lastOptStat.R : '—';
    var rows = SB6.map(function (c) {
      return '<div class="vr"><i style="background:' + clsMeta(c).c + '"></i>' +
        '<div class="vc"><b>' + P.types[c] + '</b>' +
        '<em>' + O.label + '：' + O.types[c] + '</em></div></div>';
    }).join('');
    var diff = P.key === 'elder'
      ? '与标准成人视角的差异：<b>不是换算术，而是换方法</b>——先把组团老人按自理 / 半失能 / 高龄分层，'
        + '只补「720 m 内一处都没有」的类型：<b>应配几处就补几处</b>。'
        + '有供给但多数分苑走不到的，判为<b>分布补救</b>，不新增点位；'
        + '点位优先落在<b>既有卫生站、食堂、文化站、菜场、驿站与小区出入口</b>上，补功能不占地。'
      : '与适老视角的差异：不设就近上限、按<b>达标率增益 × 受益人口</b>排序，'
        + '优先补文体活动点、生鲜菜场、便利店等全龄通用配套；适老视角则从老人需求反向闸门，只补真实空白。';
    return '<div class="lp-aug-view ' + P.key + '">' +
      '<div class="h"><b>增补设施清单 · ' + P.label + '</b>' +
      '<span>' + P.speed + ' m/min · 15 分钟步行 ' + R + ' m</span></div>' +
      '<p>' + P.desc + '</p>' +
      '<div class="vt"><div class="vh">本视角拟增补设施类型 <em>灰字为' + O.label + '对应类型</em></div>' +
      rows + '</div>' +
      '<div class="vd">' + diff + '</div>' +
      '<div class="vf">切换顶部「标准成人 / 适老视角」会按另一套口径<b>重新扫描全部点位</b>，' +
      '清单、地图钉与弹窗数值同步更新，不会出现旧视角的点位。</div>' +
      '</div>';
  }

  /* 各类盲区小区数汇总：说明"哪些类别是完全够不着的"——
     注意：推荐补点已改为「数量缺口口径」（低于研究区中位基准即纳入），
     盲区数仅作补充说明——够得着 1 处但严重不足的类别同样需要补点。 */
  function blindSummaryHTML() {
    if (!lastBlindCnt) return '';
    var chips = SB6.map(function (k) {
      var m = clsMeta(k);
      var n = lastBlindCnt[k] || 0;
      return '<span class="' + (n ? 'has' : 'none') + '" title="' + k + '（' + majorOf(k) + '）">' +
        '<i style="background:' + m.c + '"></i>' + m.short + '（' + majorOf(k) + '） <b>' + n + '</b></span>';
    }).join('');
    var blindCls = SB6.filter(function (k) { return (lastBlindCnt[k] || 0) > 0; })
      .map(function (k) { return clsShort(k); }).join('、');
    return '<div class="lp-sb-blind">' +
      '<div class="t">六小类 15 分钟<b>完全盲区</b>小区数 <em>（0 = 该类全部小区都够得着，但可能仍严重不足）</em></div>' +
      '<div class="chips">' + chips + '</div>' +
      (blindCls ? '<div class="n">完全盲区类别：' + blindCls + '</div>' : '') +
      '<div class="n">推荐口径为<b>数量达标率</b>：只要某小区该类设施数低于研究区中位基准即纳入候选，'
      + '因此<b>够得着但远远不够</b>的类别同样会被推荐补点。</div>' +
      '</div>';
  }

  /* ————————————————————————————————————————————————
     逐点位分析：紧凑指标式，一行一个「指标 — 数值」。
     每个点位显示自己的数据，不使用解释性长句。
     ———————————————————————————————————————————————— */
  function recReasonHTML(r, rankInfo) {
    var cls = r.cls, short = clsShort(cls), major = majorOf(cls);
    var rows = [];

    /* ① 覆盖 —— 到各目标小区的真实路网步行距离 */
    var rd = (r.reachDetail || []).slice().sort(function (a, b) { return a.dist - b.dist; });
    if (rd.length) {
      var sp = state.mode === 'elder' ? 60 : 80;
      rows.push(['覆盖', rd.map(function (x) {
        var mins = x.dist / sp;
        return x.name + ' <b>' + x.dist + 'm</b>(' + (mins < 1 ? '&lt;1' : Math.round(mins)) + '分)';
      }).join('、'), 'good']);
    }

    /* ② 周边 —— 300m 内既有设施构成 + 最近同类 */
    var around = r.around || {};
    var aKeys = Object.keys(around).sort(function (a, b) { return around[b] - around[a]; });
    var aTxt = aKeys.slice(0, 3).map(function (k) { return clsShort(k) + around[k]; }).join('·');
    var near = (r.sameDist !== null && r.sameDist <= 250) ?
      '最近同类 <b>' + r.sameDist + 'm</b>' + (r.dupRisk ? '(过近)' : '') : '无同类';
    if (aTxt) rows.push(['周边', aTxt + '｜' + near, r.dupRisk ? 'bad' : '']);
    else rows.push(['周边', '空白区·' + near, 'warn']);

    /* ③ 缺口 —— 补位后各目标小区该类达标率变化 */
    var gap = r.gapNow || {};
    var gKeys = Object.keys(gap);
    if (gKeys.length) {
      var gTxt = gKeys.slice(0, 3).map(function (k) {
        var g = gap[k];
        return g.name + ' <b>' + g.n + '/' + g.base + '</b>→' + (g.after * 100).toFixed(0) + '%';
      }).join('、');
      rows.push(['达标', gTxt, 'bad']);    }

    /* ③-b 载体依据：这个点落在什么现成房子上 —— 成熟社区唯一现实的增补方式 */
    rows.push(['载体', r.onCarrier
      ? '<b>' + r.carrier.name + '</b>（' + (tierOf(r) === 'A' ? 'A 本职' : 'B 改造') + ' · ' +
        r.carrier.kind + '）｜' +
        (r.carrier.nearDist === 0 ? '<b>本小区内</b>'
          : '距' + r.carrier.nearOrigin + ' <b>' + r.carrier.nearDist + ' m</b>') +
        '｜' + (r.carrier.why || '')
      : '周边无现成用房，点位为路网可达位 —— 需现场定址，核查产权、用地性质与消防', r.onCarrier ? 'good' : 'warn']);

    /* ③-c 视角口径：该点位属于哪套增补设施清单、是否满足适老就近判据 */
    var RP = AUG[r.mode] || aug();
    rows.push(['视角', RP.label + '｜拟建 <b>' + (r.typeName || clsShort(cls)) + '</b>' +
      (r.nearHelped != null
        ? (r.nearHelped <= RP.nearMax
            ? '｜就近 <b>' + r.nearHelped + ' m</b> ≤ ' + RP.nearMax + ' m，达标'
            : '｜就近 <b>' + r.nearHelped + ' m</b>，超 ' + RP.nearMax + ' m 上限｜载体豁免，需接驳')
        : '｜不设就近上限'), 'good']);

    /* ④ 对比 —— 优于同类次优点位的量化差 */
    if (rankInfo && rankInfo.alts && rankInfo.alts.length) {
      var alts = rankInfo.alts.slice().sort(function (a, b) {
        return (b.gainSum - a.gainSum) || ((b.servedPop || 0) - (a.servedPop || 0)) ||
          (b.landScore - a.landScore) || ((b.minGain || 0) - (a.minGain || 0));
      });
      var alt = alts[0];
      if (alt && alt.lat === r.lat && alt.lng === r.lng) alt = alts[1];
      if (alt) {
        var diffs = [];
        var dg = (r.gainSum - alt.gainSum) / (CLS_W[r.cls] || 1) * 100;
        if (dg > 0.005) diffs.push('增益<b>+' + dg.toFixed(1) + 'pp</b>');
        if (r.helped > alt.helped) diffs.push('多覆盖' + (r.helped - alt.helped) + '区');
        if (r.servedPop > alt.servedPop) diffs.push('受益<b>+' + Math.round(r.servedPop - alt.servedPop) + '人</b>');
        if (r.landScore > alt.landScore) diffs.push('可落地<b>+' + (r.landScore - alt.landScore) + '分</b>');
        rows.push(['对比', diffs.length ? diffs.join('·') : '综合排序居首', 'good']);
      }
    }

    /* ⑤ 落地 —— 可落地性得分 + 最制约的那一项（只在计分项里找瓶颈） */
    var lc = r.land;
    if (lc) {
      var candF = lc.factors.filter(function (f) { return f.m > 0 || f.v < 0; });
      var worstF = candF.slice().sort(function (a, b) {
        return (a.m ? a.v / a.m : -1) - (b.m ? b.v / b.m : -1);
      })[0];
      rows.push(['落地', '<b>' + lc.score + '/100</b> ' + lc.level.t +
        (worstF && (worstF.m ? worstF.v / worstF.m : -1) < 0.62 ? '｜瓶颈：' + worstF.k : ''),
      lc.score >= 65 ? 'good' : 'bad']);
      rows.push(['路径', (lc.path || '—') + (major === '民生型' ? '·民生优先' : ''), lc.path === '依托存量改造' ? 'good' : '']);
    }

    return '<div class="lp-sb-why">' +
      '<div class="t">' + short + '·本点位依据<em>展开 ▾</em></div>' +
      '<div class="bd">' +
      rows.map(function (o) {
        return '<div class="w ' + (o[2] || '') + '"><i class="g">' + o[0] + '</i>' +
          '<span class="x">' + o[1] + '</span></div>';
      }).join('') +
      '</div></div>';
  }

  function optMethodHTML() {
    var st = lastOptStat;
    var R = st ? st.R : 1200;
    var stepTxt = st ? ('本次：目标 <b>' + st.targets + '</b> 个小区 × <b>' + st.needCls +
      '</b> 个短缺类别 = <b>' + st.needPairs + '</b> 组缺口 → 撒点 <b>' + st.cands +
      '</b> 个候选位 → 通过可达校验 <b>' + st.passed + '</b> 个 → 入选 <b>' + st.recs +
      '</b> 处（覆盖 <b>' + (st.clsCovered || 0) + '</b> 类）') : '';
    return '<div class="lp-sb-how fold">' +
      '<div class="t" data-fold="1">推荐点位是怎么分析出来的<em>六步推演 · 非人工指定 ▾</em></div>' +
      '<div class="bd">' +
      '<ol class="st">' +
      '<li><b>算缺口</b>：以每个小区「六小类设施数 ÷ 研究区中位基准」得<b>数量达标率</b>，'
      + '达标率不足 100% 即列为待补类别。<span class="k">对比的是全区中位水平，不是拍脑袋定的标准</span></li>' +
      '<li><b>定目标</b>：待补对象 = 当前查看的小区 + 全部硬缺口小区 + '
      + '重点攻坚低分组团（综合排名末 4 位且服务人口 ≥ 3000 人），合并成一份清单。'
      + '<span class="k">惠景园、中交·锦澜府组团由此获得专属保障</span></li>' +
      '<li><b>撒候选</b>：直接取各目标小区 <b>15 分钟路网可达的全部节点</b>，再按 130 m 抽稀，'
      + '点位天然落在可通行的路上，不会出现「圈里有、路上没有」的空位。</li>' +
      '<li><b>验可达</b>：按 <b>' + R + 'm</b>（步速 × 15 分钟的路网步行距离，与等时圈同口径）实算最短步行时间，'
      + '<b>走不到任何目标小区的候选位直接剔除</b>，杜绝「补了也服务不到人」的点位。</li>' +
      '<li><b>排优先级</b>：按「能提升几个目标小区的达标率 × 受益人口」排序——这一步衡量的是'
      + '<b>值不值得补</b>；最终按<b>每类保底 1 处 + 每类最多 3 处 + 每个目标小区至少 1 处覆盖 + 攻坚组团必有专属位</b>四重保障出清单——'
      + '最后一条是为「孤立小区」加的：密集片区的点位能同时服务三四苑，纯按增益排序会把名额吃满，'
      + '让缺口最深但孤悬一角的小区一个点位都拿不到。</li>' +
      '<li><b>评可落地性</b>：另一套独立口径，衡量<b>补不补得成</b>——用地载体 30 + 设施体量 20 + '
      + '服务半径 18 + 运营支撑 18 + 现状协同 14 − 重复建设扣分 ≤25，<b>满分 100、无保底分</b>。'
      + '两项分开看：高增益 + 低可落地的点位，应列入中长期而非近期。</li>' +
      '</ol>' +
      (stepTxt ? '<div class="r"><b>本轮扫描实况</b><br>' + stepTxt + '</div>' : '') +
      (function () {
        var P = aug();
        var gate = state.mode === 'elder' && !!DEM;
        return '<div class="r"><b>当前视角口径：' + P.label + '</b><br>' +
          (gate
            ? '需求闸门：只补各组团「720 m 适老圈内一处都没有」的类型，<b>应配几处就补几处</b>' +
              '（720 m = 老人 15 分钟等时圈的面积等效半径，由 60 m/min 步速经真实路网算得，非硬设阈值）；'
              + '有供给但多数分苑走不到的，判为<b>分布补救</b>、不新增点位。<br>'
              + '本轮覆盖 <b>' + (lastOptStat ? lastOptStat.targets : '—') + ' 个重点保障小区</b>'
              + '（当前小区 + 任一类达标率 &lt;60% + 综合排名末 4 位且组团人口 ≥3000 人）合并成本份清单，'
              + '所以其中部分点位不是为当前小区补的——'
              + '每张卡片的「→ 受益小区」写明它是为谁补；上方诊断面板第③步则只判当前小区。<br>'
              + '候选位：先取自<b>真实载体</b>——社区卫生中心/站、文化馆、图书馆、食堂、养老中心、菜场、驿站、'
              + '公园广场、诊所、小区宅间绿地，卡片上按可信程度标 <b>A 本职</b>（这栋楼本来就干这个）'
              + '或 <b>B 改造</b>（加挂牌子 / 加装器材即可）；'
              + '载体覆盖不到时，改用<b>路网可达位</b>（卡片标「选址待定」），并注明需现场定址、核查产权与消防。<br>'
              + '若某类点位全部超出 450 m 就近上限（= 5 分钟 300 m 与 10 分钟 600 m 两个适老等时圈的中点，'
              + '老人步行约 7.5 分钟），说明<b>这些小区里没有能承载这一类的存量用房</b>——'
              + '这类缺口的正解是先争取小区架空层、物业用房或社区公建配套，'
              + '远距离载体只能作过渡（配接驳 / 送餐）。<br>'
            : '') +
          '步速 ' + P.speed + ' m/min，候选位须落在 15 分钟步行 ' + R + ' m 的真实路网圈内；' +
          (P.nearMax ? '并须距至少一个受益小区 <b>≤ ' + P.nearMax + ' m</b>（适老就近判据：取 5 分钟 300 m 与 10 分钟 600 m 两个适老等时圈的中点，即老人步行约 7.5 分钟）；' : '不设就近上限；') +
          '类别优先级：' + (P.key === 'elder'
            ? '医疗 / 养老助餐 2.2 &gt; 生鲜 1.7 &gt; 生活服务 1.4 &gt; 文体 1.1 &gt; 购物 1.0'
            : '沿用民生型 1.5 / 消费型 1.0') +
          (gate
            ? '；每类处数由需求缺口决定，最多 ' + P.maxPerCls + ' 处'
            : '；每类保底 ' + P.minPerCls + ' 处、最多 ' + P.maxPerCls + ' 处') +
          (P.minSep ? '，点位彼此间距 ≥ ' + P.minSep + ' m' : '') + '。</div>';
      })() +
      '<div class="tip">列表<b>按公平性增益排序</b>（受益小区数 × 人口）；<b>可落地性另列</b>——它不参与排序，'
      + '而是回答「这个点位能不能近期落地」，≥80 可近期实施、65–79 需协调、&lt;50 落地难度大。'
      + '每个点位下方均有该点位专属分析（选址理由、周边现状、补什么、为何选它、可落地性与瓶颈项）；'
      + '可落地性是对六项实测因子的量化近似，不替代产权核查与项目审批，'
      + '<b>点击「采用」即可加入左侧沙盘做前后对比</b>。</div>' +
      '</div></div>';
  }

  function renderRecList() {
    var head = viewBannerHTML() + blindSummaryHTML() + optMethodHTML();
    /* 视角已切换、自动重算尚未完成的极短窗口内，绝不展示旧视角的点位 */
    var stale = sbRecs.some(function (r) { return r.mode && r.mode !== state.mode; });
    if (stale) {
      sbOptList.innerHTML = viewBannerHTML() +
        '<div class="lp-sb-empty">正在按「' + aug().label + '」重新扫描增补设施点位…</div>';
      return;
    }
    if (!sbRecs.length) { sbOptList.innerHTML = head || ''; return; }
    /* 为每个点位找出「同类候选中的真正次优」用于对比分析。
       对比池取全部候选（lastAllCands），而非仅入选点位——
       否则同类只入选 1 处时就没有参照物了。 */
    var altMap = {};
    sbRecs.forEach(function (r) {
      var pool = (lastAllCands || sbRecs).filter(function (o) {
        return o.cls === r.cls && !(o.lat === r.lat && o.lng === r.lng);
      });
      altMap[r._uid] = { alts: pool };
    });
    sbOptList.innerHTML = head + sbRecs.map(function (r, i) {
      var m = clsMeta(r.cls);
      var lv = (r.land && r.land.level) || lcLevel(r.landScore || 0);
      var isNew = !r.land || r.land.path === '空地新建';
      var tg = (r.targetNames || []).slice(0, 2).join('、') + ((r.targetNames || []).length > 2 ? ' 等' : '');
      return '<div class="lp-sb-opt haswhy" data-i="' + i + '">' +
        '<i style="background:' + m.c + '">' + clsShort(r.cls).replace(/设施$/, '').charAt(0) + '</i>' +
        /* 标题只留类名。原来还拼了经纬度「24.8776, 102.8127」，
           落在真实载体上的点位，位置已经由「载体」那行的名字说清了，
           再堆一串坐标只是噪音；只有网格兜底位没有名字，才需要坐标定位。 */
        '<div class="m"><b>' + (r.typeName || m.short) +
        (r.onCarrier ? '' : ' · ' + r.lat.toFixed(4) + ', ' + r.lng.toFixed(4)) + '</b>' +
        '<small><em class="lp-rec-lc" style="color:' + lv.c + ';background:' + lv.c + '18">可落地 ' + r.landScore + '</em>' +
        '<em style="font-style:normal;color:var(--ink-3);margin-left:3px">' + (isNew ? '新建' : '存量改造') + '</em>' +
        '<em style="font-style:normal;color:' + lv.c + ';margin-left:3px;font-size:9px">' + lv.t.split('·')[0] + '</em></small>' +
        '<small class="tg" title="' + (r.targetNames || []).join('、') + '">→ ' + (tg || '—') +
        (r.servedPop ? ' · 受益 ' + (r.servedPop || 0).toLocaleString() + ' 人' : '') + '</small>' +
        /* 补点依据：需求 → 载体 → 落位 三段式（2026-11-22 重做）
           原来三行长句挤在卡片里，252 px 下数字被拆到行首、读不成句；
           现在每段一行、数值用胶囊固定不换行，三段各答一个问题：
           为谁补（多少人、应配几处、实有几处）/ 补在什么房子上 / 离人有多远。 */
        '<div class="lp-evi">' +
        (r.dem ? '<div class="e rq"><i>需求</i><span>' +
          '<b class="gn" title="' + (r.dem.group || '') + '">' + (r.dem.group || '') + '</b>' +
          '<span class="nw"><b class="k">' + r.dem.need + '</b>老人</span>' +
          '<span class="nw">应配 <b class="k">' + r.dem.should + '</b></span>' +
          '<span class="nw"><span class="sc" title="720 m 为适老 15 分钟等时圈的面积等效半径：' +
          '60 m/min × 15 min = 900 m 理论直线，经真实路网迂回后 20 个起点中位 720 m（区间 291–787 m）">' +
          '720 m</span>内 <b class="k' + (r.dem.n15 ? '' : ' z') + '">' + r.dem.n15 + '</b></span>' +
          '<em>缺口：' + (r.dem.items || []).join('、').replace(/\s*\/\s*/g, '/') + '</em>' +
          (function () {
            if (!r.dem.items || r.dem.items.length < 2) return '';
            var fn = [];
            (r.dem.codes || []).forEach(function (c, k) {
              if (r.fitCodes && r.fitCodes.indexOf(c) >= 0) {
                fn.push((r.dem.items[k] || '').replace(/\s*\/\s*/g, '/'));
              }
            });
            /* 一类缺口里常含两项（如「健身 + 文化」），一个载体补不了两项，
               必须标出本点位只管哪一项，否则读者会以为放一处绿地就都解决了。
               单独成行：挤在「缺口：…」后面在 252 px 栏宽里会断成「本点 / 位补」。 */
            return fn.length && fn.length < r.dem.items.length
              ? '<span class="pk">▸ 本点位补 <b class="fit">' + fn.join('、') + '</b></span>' : '';
          })() + '</span></div>' : '') +
        '<div class="e ' + (r.onCarrier ? 'cv2' : 'pg') + '"><i>载体</i><span>' +
          (r.onCarrier
            ? '<b class="tt ' + (tierOf(r) === 'A' ? 'a' : 'b') + '">' +
              (tierOf(r) === 'A' ? 'A 本职' : 'B 改造') + '</b>' +
              '<b>' + r.carrier.name + '</b><em title="' + r.carrier.kind + '｜' +
              (r.carrier.nearDist === 0 ? '本小区内' : '距' + r.carrier.nearOrigin + ' ' + r.carrier.nearDist + ' m') +
              '｜' + (r.carrier.why || '') + '">' +
              r.carrier.kind + '｜' +
              (r.carrier.nearDist === 0 ? '本小区内' : '距' + r.carrier.nearOrigin + ' ' + r.carrier.nearDist + ' m') +
              '｜' + (r.carrier.why || '') + '</em>'
            : '<b class="tt g">无载体</b><b class="k z">选址待定</b>　目标小区 15 分钟可达路网位' +
              '<em>周边无现成用房，需现场定址并核查产权与消防</em>') +
        '</span></div>' +
        (r.nearHelped != null ? '<div class="e lo"><i>落位</i><span>' +
          '距最近小区 <b class="k ' + (r.nearHelped <= aug().nearMax ? 'ok' : 'z') + '">' +
          r.nearHelped + ' m</b>' +
          (r.nearHelped <= aug().nearMax
            ? '　≤ ' + aug().nearMax + ' m 上限'
            : '　超 ' + aug().nearMax + ' m 上限<em>载体为现成用房，宜配接驳车 / 送餐</em>') +
          '</span></div>' : '') +
        '</div>' +
        ((r.coCls && r.coCls.length) ?
          '<small class="co">ⓘ 与「' + r.coCls.map(function (c) { return clsMeta(c).short; }).join('、') +
          '」同地块（60m 内），宜合并为<b>一处多点复合设施</b>，避免重复立项</small>' : '') +
        '<div class="why" data-why="' + i + '">' + recReasonHTML(r, altMap[r._uid]) + '</div>' +
        '</div>' +
        '<button class="lp-mini" data-sb="adopt">采用</button></div>';    }).join('');
    Array.prototype.forEach.call(sbOptList.querySelectorAll('.lp-sb-opt'), function (el) {
      var i = +el.dataset.i;
      /* 折叠交互：方法论说明 / 逐点分析 */
      var foldT = sbOptList.querySelector('.lp-sb-how .t[data-fold]');
      if (foldT) {
        foldT.addEventListener('click', function () {
          var box = foldT.parentNode;
          box.classList.toggle('open');
          foldT.querySelector('em').textContent =
            box.classList.contains('open') ? '五步推演 · 非人工指定 ▴' : '五步推演 · 非人工指定 ▾';
        });
      }
      var whyBox = el.querySelector('.why > .lp-sb-why');
      if (whyBox) {
        var wHead = whyBox.querySelector('.t');
        wHead.addEventListener('click', function () {
          var open = whyBox.classList.toggle('open');
          wHead.querySelector('em').textContent = open ? '收起 ▴' : '展开分析 ▾';
        });
      }
      el.querySelector('[data-sb="adopt"]').addEventListener('click', function () {
        var r = sbRecs[i];
        sbClsSel.value = r.cls;
        sbAddAt(r.lat, r.lng, r.stock ? '改造' : '补建', r.cls);
        sbRecs.splice(i, 1);
        drawRecMarkers(); renderRecList();
      });
      el.addEventListener('click', function (ev) {
        if (ev.target.closest('button')) return;
        map.flyTo([sbRecs[i].lat, sbRecs[i].lng], Math.max(map.getZoom(), 15.5), { duration: .7 });
      });
    });
  }

  function runOpt() {
    if (!ensureNet()) { toast('需要真实路网口径'); return; }
    var mode = state.mode === 'elder' ? 'elder' : 'std';
    var P = AUG[mode];
    lastRecMode = mode;
    var base = fairBase();
    var R = base.Rnet;   /* 15 分钟路网步行距离（= 步速×15，与等时圈同口径）；均等化增益按类别 0/1 口径真实重算 */
    if (window.__SB_DEBUG) { window.__R = R; window.__SPEED = speed(); window.__DETOUR = DETOUR; }
    var cntBase = clsBase(mode);
    if (!cntBase) { toast('缺少设施结构表，无法按数量口径评估'); return; }

    /* —— 目标小区集合（低分组团优先） —— */
    var targets = targetOrigins(mode);
    var tgtFids = {}; targets.forEach(function (o) { tgtFids[o.fid] = 1; });

    /* —— 需要补的「类别 × 目标小区」对 ——
       标准视角：数量口径——该类低于研究区中位基准即纳入候选；
       适老视角：需求口径——先看这个组团的老人是否真的缺这一类，
                 只补「720 m 适老圈内一处都没有」的类型；有供给但走不到的，
                 判为「分布补救」，不新增点位（见需求诊断面板）。
       需求数据缺失时自动退回数量口径，不会出现空清单。 */
    var needPairs = [], capOf = {}, gateOn = false, pairSeen = {};
    targets.forEach(function (o) {
      var G = demGate(o.fid, mode);        // null = 不启用；[] = 本组团六类都够，无缺口
      var allow = null;
      if (G) {
        gateOn = true;
        allow = {};
        G.forEach(function (g) {
          allow[g.cls] = g;
          capOf[g.cls] = Math.max(capOf[g.cls] || 0, g.cap);   // 该类最多补几处
        });
      }
      SB6.forEach(function (c) {
        if (allow && !allow[c]) return;    // 需求不成立 → 不补，这是反向分析的核心闸门
        /* 一个组团有 7 个分苑时，同一个缺口类别会被命中 7 次：
           只保留一条（fid 记第一个命中的分苑），否则「应配」会按分苑数重复计数。
           标准视角是分苑级数量口径，各分苑数量本就不同，不去重。 */
        var pk = allow ? ((o.group || o.fid) + '|' + c) : null;
        if (pk) { if (pairSeen[pk]) return; pairSeen[pk] = 1; }
        var n = clsCount(o.fid, c, mode), b = cntBase[c] || 0;
        if (!b) return;
        var rate = Math.min(1, n / b);
        if (rate < 1 || (allow && allow[c])) {
          needPairs.push({ fid: o.fid, name: o.name, cls: c, n: n, base: b,
            rate: rate, gap: b - n, dem: allow ? allow[c] : null });
        }
      });
    });
    /* 按「缺口绝对量 × 民生权重」排序，民生优先 */
    needPairs.sort(function (a, b) {
      return (b.gap * (CLS_W[b.cls] || 1)) - (a.gap * (CLS_W[a.cls] || 1));
    });
    var needCls = {}; needPairs.forEach(function (p) { needCls[p.cls] = 1; });
    /* 需求判 gap 的「小区 × 类别」索引：数量已达标但一处都不在 720m 内的，同样算空白 */
    var demGap = {};
    needPairs.forEach(function (p) { if (p.dem) demGap[p.fid + '|' + p.cls] = p.dem; });
    if (!needPairs.length) {
      toast(gateOn ? '按需求口径，目标组团没有「一处都没有」的类型，无需新建点位'
                   : '目标小区六小类均已达到研究区中位基准，无需补点');
      return;
    }

    /* 盲区统计仍保留（用于说明「完全够不着」的类别） */
    var blindCnt = {};
    SB6.forEach(function (k) {
      var ci = -1;
      for (var i = 0; i < CLS.length; i++) if (CLS[i].k === k) ci = i;
      var baseDist = base.floods[ci];
      blindCnt[k] = S.origins.filter(function (o) {
        var sp = snapNode(o.lat, o.lon, 300);
        return sp ? (baseDist[sp.idx] + sp.d > R) : true;
      }).length;
    });
    lastBlindCnt = blindCnt;
    /* 记录过程统计，供「推荐点位怎么分析来的」说明模块动态展示 */
    lastOptStat = {
      targets: targets.length,
      targetNames: targets.map(function (o) { return o.name; }),
      needPairs: needPairs.length,
      needCls: Object.keys(needCls).length,
      cands: 0, passed: 0, recs: 0,
      R: Math.round(R),
      nodeSep: 130,          /* 候选位：路网可达节点按 130 m 抽稀 */
      mode: mode, nearMax: P.nearMax, minPerCls: P.minPerCls
    };

    toast(gateOn ? '正在按需求缺口扫描补点位置…（优先真实载体）'
                 : '正在按数量缺口扫描补点位置…（目标 ' + targets.length + ' 个小区）');
    setTimeout(function () {
      /* —— 候选位生成：真实载体优先，网格兜底 ——
         ① 载体：社区用房、卫生站、食堂、文化站、菜场、驿站、小区出入口。
            这些点位现实中存在（有门牌、有产权主体），补的是「功能」不是「占地」，
            这正是成熟社区唯一现实的增补方式。
         ② 网格：仅当载体覆盖不到时兜底，结果里标注「需产权核查」。
         位置可信度要求：无论哪种，点位都必须落在目标小区的真实 15 分钟路网可达范围内。 */
      var cands = [], seen = {};
      /* 载体与视角无关：同一个小区、同一批既有房子，标准视角与适老视角都在。
         旧代码把这一段限定在 gateOn（适老）里，导致标准视角下 11 个点位全是网格兜底。 */
      if (DEM) {
        (DEM.carriers || []).concat(DEM.gates || []).forEach(function (cv) {
          if (!cv.cls || !cv.cls.length) return;
          var sp = snapNode(cv.lat, cv.lng, 220);
          if (!sp) return;
          /* ★ 载体之间不做节点去重（2026-11-22 修）：
             原来用 seen[sp.idx] 去重，导致「锦澜府诊所」与隔壁「青少年宫」吸附到同一路口时，
             诊所被当成重复点直接丢掉 —— 但它们是两栋不同的房子，只是共用路口。
             结果是明明 167 m 有诊所，医疗类却只能推网格点。
             正确做法：载体全部保留（各自用**自身坐标**显示），只把该节点标记为已占，
             让后面的网格点不再在同一路口重复撒。 */
          seen[sp.idx] = 1;
          cands.push({ lat: cv.lat, lng: cv.lng, idx: sp.idx,
            off: 0, carrier: cv });
        });
      }
      var nCarrier = cands.length;
      /* —— 候选位：直接从「目标小区 15 分钟路网可达节点」里取 ——
         旧做法是以小区为中心按 250 m 几何网格撒点再吸附到路网。
         实测滇池明珠 900 m 内有 209 个可达路网节点，但 250 m 格点只命中 6 个
         （格点间距远大于节点间距），结果 4 类缺口只补得出 2 类，
         菜场明明判「需补点」，清单里却给不出位置。
         改为沿路网扩散取节点：天然保证「走得到」，密度不再受网格疏密限制。 */
      targets.forEach(function (o) {
        var sp0 = snapNode(o.lat, o.lon, 300);
        if (!sp0) return;
        /* dijkstra 靠 dist 的初值判松弛：必须预填 Infinity，
           否则 Float64Array 默认 0，任何扩展都判为「更远」而全部丢弃。 */
        var dd0 = new Float64Array(NET.n).fill(Infinity);
        dijkstra([{ idx: sp0.idx, d: sp0.d }], R, dd0);
        var nodes = [];
        for (var ni = 0; ni < NET.n; ni++) {
          if (dd0[ni] <= R && !seen[ni]) nodes.push(ni);
        }
        /* 按路网距离由近到远，并按 130 m 抽稀：
           路网节点间距常只有 20–50 m，不抽稀会让同一个路口占满整份推荐名额。 */
        nodes.sort(function (a, b) { return dd0[a] - dd0[b]; });
        var kept = [];
        for (var qi = 0; qi < nodes.length && kept.length < 90; qi++) {
          var ii = nodes[qi], la2 = NET.nlat[ii], ln2 = NET.nlng[ii], ok2 = true;
          for (var kj = 0; kj < kept.length; kj++) {
            var jj = kept[kj];
            var dy2 = (la2 - NET.nlat[jj]) * M_LAT;
            var dx2 = (ln2 - NET.nlng[jj]) * mPerLng(la2);
            if (dx2 * dx2 + dy2 * dy2 < 130 * 130) { ok2 = false; break; }
          }
          if (!ok2) continue;
          kept.push(ii);
        }
        kept.forEach(function (ii) {
          seen[ii] = 1;
          cands.push({ lat: NET.nlat[ii], lng: NET.nlng[ii], idx: ii, off: 0 });
        });
      });
      if (!cands.length) { toast('目标小区周边未找到可接入路网的候选位'); return; }
      lastOptStat.cands = cands.length;

      /* 目标小区在其 15 分钟内的可达判定（用于「位置是否真的服务得到」） */
      var tgtSnap = targets.map(function (o) { return { o: o, sp: snapNode(o.lat, o.lon, 300) }; });

      /* —— 20 个小区锚点缓存 + 基线二值可达表（用于真实重算均等化增益）——
         旧版用 giniProxy/100000 这种凑系数「算」基尼改善，属编造；
         这里改为按 20 个小区逐个判断「补 1 处后该类是否从够不着变为够得着」，
         再对 0/1 序列算真实基尼，口径与 fairnessStats 一致。 */
      var oSnap = {};
      S.origins.forEach(function (o) { oSnap[o.fid] = snapNode(o.lat, o.lon, 300); });
      var ciOf = {};
      CLS.forEach(function (c, i) { ciOf[c.k] = i; });
      var baseVals = {};
      S.origins.forEach(function (o) {
        var sp = oSnap[o.fid];
        baseVals[o.fid] = CLS.map(function (c, ci) {
          return sp ? ((base.floods[ci][sp.idx] + sp.d <= R) ? 1 : 0) : 0;
        });
      });
      /* 某类别在 20 小区上的可达性基尼（0/1 口径，0=全区都够得着，越接近 1 越不均） */
      function clsGini01(ci, reachSet) {
        var vals = S.origins.map(function (o) {
          return (baseVals[o.fid][ci] || reachSet[o.fid]) ? 1 : 0;
        });
        var n = vals.length, sum = 0, i, j, g = 0;
        for (i = 0; i < n; i++) sum += vals[i];
        if (sum <= 0) return 0;
        for (i = 0; i < n; i++) for (j = 0; j < n; j++) g += Math.abs(vals[i] - vals[j]);
        return g / (2 * n * sum);
      }
      var clsGiniBase = {};
      CLS.forEach(function (c, ci) { clsGiniBase[c.k] = clsGini01(ci, {}); });

      /* —— 逐候选位评估 —— */
      var all = [];
      var d2 = new Float64Array(NET.n);
      /* 各小区各类的「当前数量」与「补 1 后的达标率」 */
      var rateGain = {};   /* fid|cls → 补 1 处后达标率的提升量 */
      needPairs.forEach(function (p) {
        var b = cntBase[p.cls] || 0; if (!b) return;
        var before = Math.min(1, p.n / b);
        var after = Math.min(1, (p.n + 1) / b);
        rateGain[p.fid + '|' + p.cls] = (after - before) * (CLS_W[p.cls] || 1);
      });

      /* passed 记「通过可达校验的候选位数」，不是「候选×类别」的对数：
         一个候选常能补好几类，按记录数统计会得出「138 个候选 → 248 个通过」。 */
      var passCand = 0;
      cands.forEach(function (cd) {
        var hitAny = false;
        d2.fill(Infinity);
        dijkstra([{ idx: cd.idx, d: 0 }], R, d2);
        /* 该候选位能服务到哪些目标小区（真实路网 15 分钟内），并记录实际步行距离 */
        var reachTgt = [], reachDetail = [];
        tgtSnap.forEach(function (t) {
          if (!t.sp) return;
          var dd = d2[t.sp.idx] + t.sp.d;
          if (dd <= R) {
            reachTgt.push(t.o);
            reachDetail.push({ o: t.o, dist: dd });   /* 真实路网步行距离（米） */
          }
        });
        if (!reachTgt.length) return;      /* 服务不到任何目标小区 → 位置不可信，丢弃 */

        /* 20 小区中，该候选位在 R 内可达的全部小区（用于真实重算均等化增益） */
        var reachSetAll = {}, effPop = 0;
        S.origins.forEach(function (o) {
          var sp = oSnap[o.fid];
          if (!sp) return;
          var dd = d2[sp.idx] + sp.d;
          if (dd <= R) {
            reachSetAll[o.fid] = 1;
            /* 等效服务人口：按步行距离衰减，1000 m 归零，留 0.3 底 */
            effPop += popD(o.fid).pop * Math.max(0.3, 1 - dd / 1000);
          }
        });

        /* —— 点位周边现状（300m 内的既有设施构成）——
           用于「这个点位具体为什么合适」：周边缺什么、已有什么 */
        var around = {};
        for (var ai = 0; ai < facMeta.length; ai++) {
          var af = facMeta[ai];
          if (af.added || af._off) continue;
          var adx = (af.lng - cd.lng) * mPerLng(cd.lat), ady = (af.lat - cd.lat) * M_LAT;
          var ad2 = adx * adx + ady * ady;
          if (ad2 > 300 * 300) continue;
          around[af.cls] = (around[af.cls] || 0) + 1;
        }

        Object.keys(needCls).forEach(function (cls) {
          /* 载体只能补齐它能承载的类别：卫生站不补菜场，驿站不补日间照料。 */
          if (cd.carrier && cd.carrier.cls && cd.carrier.cls.indexOf(cls) < 0) return;
          /* 能力还要精确到设施类型：六小类里「养老托幼」同时含食堂与日间照料，
             出入口、驿站能设助餐取送点，但没有独立用房做日照；
             菜场能设生鲜驿站，但不宜挂文化站。
             判据：载体 codes 必须与该类下所有 target 的缺口类型有交集。 */
          var fitCodes = null;   /* 本点位实际补齐的那几项（一个小区可能同时缺健身和文化，载体只补得起健身） */
          if (cd.carrier && cd.carrier.codes && cd.carrier.codes.length) {
            var needCodes = [];
            reachTgt.forEach(function (o) {
              var dm0 = demGap[o.fid + '|' + cls];
              (dm0 && dm0.codes ? dm0.codes : []).forEach(function (cc) {
                if (needCodes.indexOf(cc) < 0) needCodes.push(cc);
              });
            });
            if (needCodes.length) {
              var fit = needCodes.some(function (cc) { return cd.carrier.codes.indexOf(cc) >= 0; });
              if (!fit) return;
              fitCodes = needCodes.filter(function (cc) { return cd.carrier.codes.indexOf(cc) >= 0; });
            }
          }
          /* 该候选点补此类别时，哪些目标小区能因此受益。
             两类受益：① 数量达标率能提升；② 需求诊断判为「一处都没有」（gap）。
             后者即使数量已达标也要算——因为「有 20 处但都在 15 分钟外」同样是空白。 */
          var helpedRows = [], servedPop = 0, gainSum = 0;
          reachTgt.forEach(function (o) {
            var g = rateGain[o.fid + '|' + cls];
            var dem = demGap[o.fid + '|' + cls];
            if ((!g || g <= 0) && !dem) return;
            helpedRows.push({ fid: o.fid, name: o.name, gain: g || 0, dem: dem || null });
            servedPop += popD(o.fid).pop;
            gainSum += (g || 0);
          });
          if (!helpedRows.length) return;

          /* 适老视角专属选址约束：必须「就近」——
             只保留到至少一个受益小区真实步行 ≤ nearMax 的点位。
             但真实载体豁免：在现成房子上加功能，即使远一点，也比在空地上新建更现实；
             这类点位在卡片上照实显示距离，由读者判断是否需要接驳。
             标准成人视角 nearMax=0，完全不启用此过滤。 */
          var nearHelped = null;
          if (P.nearMax) {
            var nh = Infinity;
            helpedRows.forEach(function (h) {
              for (var ri = 0; ri < reachDetail.length; ri++) {
                if (reachDetail[ri].o.fid === h.fid && reachDetail[ri].dist < nh) nh = reachDetail[ri].dist;
              }
            });
            if (nh > P.nearMax && !cd.carrier) return;
            nearHelped = Math.round(nh);
          }

          /* 存量评估：距该类既有设施 250m 内 → 可依托存量改造
             <120m 视为「与既有同类过近」——重复建设风险，应降权而非加分，
             故与「存量改造」互斥，避免同一候选被同时加分又扣分。 */
          var stockFacs = facMeta.filter(function (r) { return r.cls === cls && !r.added && !r._off; });
          var nd2 = Infinity, nearestSame = null;
          for (var si = 0; si < stockFacs.length; si++) {
            var sf = stockFacs[si];
            var ddx = (sf.lng - cd.lng) * mPerLng(cd.lat), ddy = (sf.lat - cd.lat) * M_LAT;
            var dd = ddx * ddx + ddy * ddy;
            if (dd < nd2) { nd2 = dd; nearestSame = sf; }
          }
          var dupRisk = nd2 <= 120 * 120;                          /* 过近 → 重复建设风险 */
          var stock = !dupRisk && nd2 <= 250 * 250;                /* 120~250m 有同类 → 依托存量改造 */
          var sameDist = isFinite(nd2) ? Math.round(Math.sqrt(nd2)) : null;

          /* 垫底小区抬升：受益目标中「综合排名最靠后」的小区（rank 越大越差） */
          var scTab = (window.APP_DATA && window.APP_DATA.score) ?
            window.APP_DATA.score[mode === 'elder' ? 'elder' : 'std'] : null;
          var worstRank = 0;
          helpedRows.forEach(function (h) {
            var rk = scTab && scTab[String(h.fid)] ? scTab[String(h.fid)].rank : 0;
            if (rk > worstRank) worstRank = rk;
          });
          var minGain = Infinity;
          helpedRows.forEach(function (h) { if (h.gain < minGain) minGain = h.gain; });
          if (!isFinite(minGain)) minGain = 0;

          /* 均等化增益（真实口径）：该类在 20 小区上的可达性基尼，
             补 1 处后「原本够不着、现在够得着」的小区由 0 变 1，重算基尼。
             不再使用凑系数的 giniProxy（旧版 gini − pop×gain/100000 属编造）。 */
          var ci = ciOf[cls] != null ? ciOf[cls] : 0;
          var gBase = clsGiniBase[cls] || 0;
          var gAfter = clsGini01(ci, reachSetAll);
          var gImp = gBase - gAfter;

          /* —— 逐点分析素材：各目标小区该类的「现有 / 基准 / 达标率 / 排名」 —— */
          var gapNow = {}, scoreRank = {};
          helpedRows.forEach(function (h) {
            var b = cntBase[cls] || 0;
            var n0 = clsCount(h.fid, cls, mode);
            gapNow[h.fid] = {
              name: h.name, n: n0, base: b,
              rate: b ? Math.min(1, n0 / b) : 0,
              after: b ? Math.min(1, (n0 + 1) / b) : 0
            };
            var rk = scTab && scTab[String(h.fid)] ? scTab[String(h.fid)].rank : null;
            scoreRank[h.fid] = rk;
          });

          var rec = {
            cls: cls, mode: mode, typeName: P.types[cls] || cls,
            lat: cd.lat, lng: cd.lng,
            nearHelped: nearHelped,
            stock: stock, dupRisk: dupRisk,
            worstRank: worstRank,
            giniBase: gBase, giniAfter: gAfter, giniImp: gImp,
            minGain: minGain, helped: helpedRows.length, servedPop: servedPop,
            helpedRows: helpedRows, gainSum: gainSum,
            targetNames: helpedRows.map(function (h) { return h.name; }),
            /* —— 点位级上下文（供「逐点具体分析」使用）—— */
            around: around,                       /* 周边 300m 内各类既有设施数 */
            reachDetail: reachDetail.map(function (x) {  /* 到各目标小区的真实步行距离 */
              return { fid: x.o.fid, name: x.o.name, group: x.o.group || '', dist: Math.round(x.dist) };
            }),
            sameDist: sameDist,                  /* 最近同类既有设施距离（米） */
            nearestSameName: nearestSame ? nearestSame.name : '',
            effPop: Math.round(effPop),          /* 15 分钟内全部可达小区的等效服务人口 */
            gapNow: gapNow,                      /* 各目标小区该类「现有 / 基准 / 达标率」 */
            scoreRank: scoreRank,                /* 各目标小区综合排名 */
            carrier: cd.carrier || null,         /* 真实载体（卫生站/食堂/驿站/出入口），空=网格兜底 */
            onCarrier: !!cd.carrier,
            fitCodes: fitCodes,                  /* 本点位实际补齐的缺口子项（用于卡片上「本点位补 X」） */
            dem: (function () {                  /* 需求依据：受益小区里判 gap 的那一条 */
              for (var i = 0; i < helpedRows.length; i++) if (helpedRows[i].dem) return helpedRows[i].dem;
              return null;
            })()
          };
          /* 可落地性指数（六因子明细一并挂上，弹窗逐项展示、可核） */
          rec.land = lcScore(rec);
          rec.landScore = rec.land.score;
          /* 视角优先级：仅用于排序，gainSum 保持原口径（达标率增益 × 民生权重），
             因此弹窗里的「百分点」「受益人口」等数值不会因视角权重而失真。 */
          rec.rankScore = gainSum * (P.rankW ? (P.rankW[cls] || 1) : 1);
          rec._uid = all.length;      /* 唯一 id：用于去重（对象本身不能作 map 键） */
          all.push(rec); hitAny = true;
        });
        if (hitAny) passCand++;
      });
      lastOptStat.passed = passCand;
      lastAllCands = all; if (window.__SB_DEBUG) window.__ALL = all;

      /* —— 选取：四重保障 ——
         ① 每类最多 3 处（避免同类扎堆）
         ② 每个硬缺口类别至少 1 处（保证「购物与便利」这类达标率基数大、
            单点增量小的类别不被排序挤掉——惠景园购物便利缺 130 处，是最大短板）
         ③ 每个目标小区至少 1 处覆盖（避免名额全被「一点通吃多苑」的密集片区吃满，
            孤立但缺口最深的滇池明珠拿到 0 个点位）
         ④ 惠景园 / 中交 等重点攻坚组团必须有专属推荐位 */
      var per = {}, pick = [], perTgt = {}, picked = {};
      function dRec(a, b) {
        var dy = (a.lat - b.lat) * 110540;
        var dx = (a.lng - b.lng) * mPerLng(a.lat);
        return Math.sqrt(dx * dx + dy * dy);
      }
      function pushPick(r, force) {
        var uid = r._uid;
        if (uid !== undefined && picked[uid]) return false;
        /* 适老视角：所有推荐点（不限同类）彼此至少间隔 minSep。
           否则会出现「菜市场 / 医疗 / 养老 / 文体四类全挤在同一个路网节点」，
           类别补齐了但位置仍然没区分开；标准视角 minSep=0 不启用。 */
        if (P.minSep && pick.some(function (o) {
          return dRec(o, r) < P.minSep;
        })) return false;
        if (uid !== undefined) picked[uid] = 1;
        var key = r.targetNames.slice().sort().join('/');
        if (!force && perTgt[key] && perTgt[key] >= 2) return false;   /* 同一受益小区组合最多 2 处 */
        perTgt[key] = (perTgt[key] || 0) + 1;
        if (force) r._must = true;                       /* 保底项：不被 slice 裁掉 */
        pick.push(r); return true;
      }
      /* 主排序：视角优先级 → 达标率增益 → 受益人口 → 可落地性。
         std 的 rankScore 恒等于 gainSum，排序结果与修改前完全一致。 */
      all.sort(function (a, b) {
        return (b.rankScore - a.rankScore) || (b.gainSum - a.gainSum) ||
          ((b.servedPop || 0) - (a.servedPop || 0)) ||
          (b.landScore - a.landScore) || (b.minGain - a.minGain);
      });
      /* —— 四重保障 ——
         ① 类别保底（先做）：每个「存在缺口」的类别先保底 minPerCls 处。
            购物与便利 / 生活服务 / 养老托幼 的基准值大（132/81/10），
            单点达标率增量仅 0.7%~10%，纯收益排序必然被小基准类别挤掉，
            但它们恰是惠景园 / 中交·锦澜府 的最大短板，必须保底入选。
            适老视角 minPerCls=2：每类至少给出 2 个真实位置，
            避免「清单上有这个类别、地图上却只有一个点」的缺位问题。
         ② 每类最多 maxPerCls 处（避免同类扎堆）
         ②-b 每个目标小区至少 1 处覆盖（避免名额全被密集片区吃满，孤立小区 0 点位）
         ③ 惠景园 / 中交 等重点攻坚组团必须有专属推荐位 */
      Object.keys(needCls).forEach(function (cls) {
        var clsCands = all.filter(function (r) { return r.cls === cls; });
        if (!clsCands.length) return;
        /* 该类别内，优先选「对缺口最大小区增益最高」的候选 */
        var worst = needPairs.filter(function (p) { return p.cls === cls; })
          .sort(function (a, b) { return (b.gap * (CLS_W[b.cls] || 1)) - (a.gap * (CLS_W[a.cls] || 1)); })[0];
        function gaOf(r) {
          var g = 0;
          if (worst) r.helpedRows.forEach(function (h) { if (h.fid === worst.fid) g = h.gain; });
          return g;
        }
        clsCands.sort(function (a, b) {
          return ((b.onCarrier ? 1 : 0) - (a.onCarrier ? 1 : 0)) ||
            (gaOf(b) - gaOf(a)) || (b.rankScore - a.rankScore) ||
            ((b.servedPop || 0) - (a.servedPop || 0)) || (b.landScore - a.landScore);
        });
        if (pushPick(clsCands[0], true)) per[cls] = 1;
      });
      /* ①-c 按需求缺口补足处数：需求诊断里有几个「720 m 内一处都没有」的子类，
             就补几处。第壹城助餐与日间照料同时为 0 → 2 处；惠兰园只有日间照料为 0 → 1 处。
             这是「应配 — 实有 = 补几处」的直接落地，不再一律每类 2 处。 */
      Object.keys(needCls).forEach(function (cls) {
        var cap = capOf[cls] || 0;
        if (!cap) return;
        for (var q = 0; q < 4 && (per[cls] || 0) < cap; q++) {
          var pool = all.filter(function (r) { return r.cls === cls && !picked[r._uid]; });
          if (!pool.length) break;
          pool.sort(function (a, b) {
            return ((b.onCarrier ? 1 : 0) - (a.onCarrier ? 1 : 0)) ||
              (b.rankScore - a.rankScore) || ((b.servedPop || 0) - (a.servedPop || 0)) ||
              (b.landScore - a.landScore);
          });
          var okOne = false;
          for (var w = 0; w < pool.length && !okOne; w++) {
            if (pushPick(pool[w], true)) { per[cls] = (per[cls] || 0) + 1; okOne = true; }
          }
          if (!okOne) break;
        }
      });
      /* ①-b 适老视角专属：把每一类补到 minPerCls 处。
         第二处起优先挑「能服务到尚未被任何推荐点覆盖的目标小区」的候选，
         这样六类 × 2 处能同时做到「类别补齐」和「位置铺开」。 */
      if (P.minPerCls > 1) {
        var coveredTgt = {};
        pick.forEach(function (r) {
          (r.targetNames || []).forEach(function (n) { coveredTgt[n] = 1; });
        });
        Object.keys(needCls).forEach(function (cls) {
          if ((per[cls] || 0) >= P.minPerCls) return;
          var pool = all.filter(function (r) { return r.cls === cls && !picked[r._uid]; });
          pool.sort(function (a, b) {
            var na = (a.targetNames || []).filter(function (n) { return !coveredTgt[n]; }).length;
            var nb = (b.targetNames || []).filter(function (n) { return !coveredTgt[n]; }).length;
            return (nb - na) || (b.rankScore - a.rankScore) ||
              ((b.servedPop || 0) - (a.servedPop || 0)) || (b.landScore - a.landScore);
          });
          for (var q = 0; q < pool.length && (per[cls] || 0) < P.minPerCls; q++) {
            if (!pushPick(pool[q], true)) continue;
            per[cls] = (per[cls] || 0) + 1;
            (pool[q].targetNames || []).forEach(function (n) { coveredTgt[n] = 1; });
          }
        });
      }
      /* ② 每类最多 maxPerCls 处：按收益补足其余名额。
            适老视角不执行这一步——需求口径下只补「一处都没有」的类型，
            多补一处就是重复建设；只有标准视角（全龄通用配套）才按收益补足。 */
      if (!gateOn) {
        all.forEach(function (r) {
          if ((per[r.cls] || 0) >= P.maxPerCls) return;
          if (pushPick(r)) per[r.cls] = (per[r.cls] || 0) + 1;
        });
      }
      /* ②-b 覆盖保障：每个目标小区至少要有 1 个推荐点服务到它。
            为什么必须单列：排序依据是「达标率增益 × 受益人口」，一个点位覆盖的小区越多、
            人口越大，得分越高。惠景园 / 春都惠景园A区 / 锦澜府 / 桂花苑 四苑同处约 800 m 内，
            任一候选都能「一点通吃」4 个小区、13206 人（rankScore≈1.0）；滇池明珠孤立在南侧，
            一个点位只服务自己 3438 人，最好的候选 rankScore 仅 0.25，在 867 条候选里排第 146。
            名额封顶 + 每类最多 3 处时它一条都进不去 —— 结果是「六个组团只覆盖两个」，
            一个六类达标率 17%–38% 的小区拿到 0 个点位，公平性上讲不通。
            做法：补齐「当前一个点位都没覆盖到」的目标小区，各取它的最优候选（载体优先、
            再按增益），补偿项强制入选（_must），保证不被名额上限裁掉。 */
      if (!gateOn) {
        /* 「是否已覆盖」必须按**最终会上榜的那几条**判，不能按 pick 判：
           pick 里还有大量排序靠后、最终会被名额砍掉的候选，
           按它判会得出「滇池明珠已经有人覆盖」的错觉（实际一条都没上榜）。 */
        function topListNow() {
          var m = pick.filter(function (r) { return r._must; }).sort(cmpGain);
          var q = pick.filter(function (r) { return !r._must; }).sort(cmpGain);
          return m.concat(q).slice(0, P.maxTotal);
        }
        targets.forEach(function (o) {
          var cov = {};
          topListNow().forEach(function (r) {
            (r.targetNames || []).forEach(function (n) { cov[n] = 1; });
          });
          if (cov[o.name]) return;
          var pool = all.filter(function (r) {
            return !picked[r._uid] && (r.targetNames || []).indexOf(o.name) >= 0;
          });
          if (!pool.length) return;
          /* 补偿点优先「离这个小区最近的真实载体」：
             若只按增益排，会挑到别的小区宅间绿地（它同时服务两苑、增益更高），
             结果图上这个点落在隔壁小区，读者又要问「为什么补到别处」。
             排序：有载体 → 到本小区最近 → 增益。 */
          function distTo(r) {
            var dm = Infinity;
            (r.reachDetail || []).forEach(function (x) {
              if (x.name === o.name && x.dist < dm) dm = x.dist;
            });
            return dm;
          }
          pool.sort(function (a, b) {
            return ((b.onCarrier ? 1 : 0) - (a.onCarrier ? 1 : 0)) ||
              (distTo(a) - distTo(b)) ||
              (b.rankScore - a.rankScore) || (b.landScore - a.landScore);
          });
          for (var i2 = 0; i2 < pool.length; i2++) {
            var rr = pool[i2];
            if ((per[rr.cls] || 0) >= P.maxPerCls + 1) continue;   /* 该类已扎堆，换一类再试 */
            if (!pushPick(rr, true)) continue;
            per[rr.cls] = (per[rr.cls] || 0) + 1;
            break;
          }
        });
      }
      /* ③ 重点攻坚组团保障：惠景园 / 中交·锦澜府 组团必须各有专属推荐位 */
      var KEY_GROUPS = ['惠景园', '中交'];
      KEY_GROUPS.forEach(function (g) {
        var has = pick.some(function (r) {
          return r.targetNames.some(function (n) { return n.indexOf(g) >= 0; });
        });
        if (has) return;
        var cand = all.find(function (r) {
          return r.targetNames.some(function (n) { return n.indexOf(g) >= 0; });
        });
        if (cand) { per[cand.cls] = (per[cand.cls] || 0) + 1; pushPick(cand, true); }
      });
      /* 最终选取：保底项（类别配额 + 攻坚组团保障）优先入选，
         其余名额按收益排序补足 —— 保证「购物与便利 / 生活服务 / 养老托幼」
         这类单点增量小但缺口大的类别不会因排序劣势被裁掉 */
      var must = pick.filter(function (r) { return r._must; });
      var rest = pick.filter(function (r) { return !r._must; });
      function cmpGain(a, b) {
        return ((b.onCarrier ? 1 : 0) - (a.onCarrier ? 1 : 0)) ||
          (b.rankScore - a.rankScore) || (b.gainSum - a.gainSum) ||
          ((b.servedPop || 0) - (a.servedPop || 0)) || (b.landScore - a.landScore);
      }
      must.sort(cmpGain); rest.sort(cmpGain);
      /* 共址提示（不合并条目，避免丢失类别覆盖）：
         不同类别落在同一地块（60m 内）在现实中应理解为「一处多点复合设施」，
         例如菜市场 + 社区食堂 + 托育共址。此处标注共址关系，
         让读者知道这些是同一个地块上的功能叠加，而非重复立项。 */
      function dMeters(a, b) {
        var dy = (a.lat - b.lat) * 111000;
        var dx = (a.lng - b.lng) * 111000 * Math.cos(a.lat * Math.PI / 180);
        return Math.sqrt(dx * dx + dy * dy);
      }
      var ordered = must.concat(rest);
      ordered.forEach(function (r) { r.coCls = []; });
      ordered.forEach(function (r) {
        ordered.forEach(function (o) {
          if (o === r || o.cls === r.cls) return;
          if (dMeters(o, r) <= 60 && r.coCls.indexOf(o.cls) < 0) r.coCls.push(o.cls);
        });
      });
      sbRecs = ordered.slice(0, P.maxTotal);
      /* 调试出口：页面里先置 window.__SB_DEBUG = 1，即可在控制台/自动化脚本里
         取到本轮全部候选（含六因子明细）用于核数；不置则完全不挂载，无副作用。 */
      if (window.__SB_DEBUG) window.__SB_DEBUG = { all: all, recs: sbRecs, stat: lastOptStat };
      lastOptStat.recs = sbRecs.length;
      lastOptStat.clsCovered = Object.keys(per).length;
      drawRecMarkers(); renderRecList();
      if (!sbRecs.length) {
        sbOptList.innerHTML = '<div class="lp-sb-empty">扫描 ' + cands.length + ' 个候选位，未找到能有效提升目标小区达标率的位置，可减小网格重试</div>';
      }
      var blindCls = CLS.filter(function (c) { return (lastBlindCnt[c.k] || 0) > 0; }).length;
      toast('扫描完成：' + cands.length + ' 候选 → 推荐 ' + sbRecs.length + ' 处（覆盖 ' +
        Object.keys(per).length + ' 个短缺类别，' + blindCls + ' 类存在完全盲区）');
    }, 30);
  }

  sbAddBtn.addEventListener('click', function () { sbSetMode(sbMode === 'add' ? null : 'add'); });
  sbOffBtn.addEventListener('click', function () { sbSetMode(sbMode === 'off' ? null : 'off'); });
  sbMoveBtn.addEventListener('click', function () { sbSetMode(sbMode === 'move' ? null : 'move'); });
  sbFuncBtn.addEventListener('click', function () { sbSetMode(sbMode === 'func' ? null : 'func'); });
  sbOptBtn.addEventListener('click', runOpt);
  sbList.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-sb]');
    if (!b) return;
    if (b.dataset.sb === 'del') sbRemoveAdd(SCN.add[+b.dataset.i]);
    else if (b.dataset.sb === 'res') sbRestoreOff(SCN.off[+b.dataset.i]);
    else if (b.dataset.sb === 'unmove') sbUndoMove(SCN.move[+b.dataset.i]);
    else if (b.dataset.sb === 'unfunc') sbUndoFunc(SCN.func[+b.dataset.i]);
  });
  $('lpSbDoc').addEventListener('click', function () { openModal('方案沙盘 · 使用说明', SB_DOC_HTML); });

  /* =======================================================
     分时可达：营业时段 × 15 分钟可达 ——「同一个 15 分钟，不同的钟点」
     ---------------------------------------------------------
     口径：
       · 空间口径不变：当前人群步速 × 15 分钟真实路网（与体检/公平性同源）；
       · 时间口径：营业时间来自高德 POI（_build/fetch_hours.py → data/hours.json），
         缺失/未匹配按「常规营业」计、不参与时段衰减，覆盖率如实显示；
       · 24h 柱状图 = 基线 + 沙盘补建/停用/调整（功能叠加「一点多能」不重复计数）；
       · 拖动时间轴 → 全站可达口径即时切换（facByClsLive 过滤，
         体检报告 / 网格 / 公平性联动重算），等时圈几何不变（空间没变，变的是设施集合）。
     ======================================================= */
  var timeRange = $('lpTimeR'), timeVal = $('lpTimeVal'),
      timeBody = $('lpTimeBody'), timeNote = $('lpTimeNote'),
      timePlayBtn = $('lpTimePlay'), timeOffBtn = $('lpTimeOff');
  var timePlayTimer = null;
  var timeProfileCache = null;
  /* 时段型缺口的处方文案（对应赛题「设施增补 / 布局优化 / 功能升级」三动作里的功能升级） */
  var GAP_SUGG = {
    '菜市场与生鲜': '建议错时经营（社区生鲜驿站延至 20:00 / 周末夜市摊位）',
    '医疗健康': '建议药店延时营业或社区卫生站增设夜间窗口',
    '养老托幼': '建议社区食堂开设晚市 / 老年助餐配送',
    '生活服务': '建议便民服务点错时开放（维修/理发预约晚间时段）',
    '购物与便利': '建议便利店延时经营（24h 试点）',
    '文体休闲': '建议文体场地延长开放时段（灯光场地 / 夜间健身点）'
  };

  function fmtHour(h) { return (h < 10 ? '0' : '') + h + ':00'; }

  /* 24h 剖面：以当前中心点做一次单源 Dijkstra（限长 = 步速×15），
     每小时计数 = 可达设施中此刻仍营业的个数。缓存键含中心/步速/沙盘规模。 */
  function timeProfile() {
    if (!center || !ensureNet()) return null;
    var R = speed() * 15;
    var sc = snapNode(center.lat, center.lng, 300);
    if (!sc) return null;
    var key = center.name + '|' + R + '|' + SCN.add.length + '_' + SCN.off.length + '_' + SCN.move.length;
    if (timeProfileCache && timeProfileCache.key === key) return timeProfileCache;
    var dist = new Float64Array(NET.n).fill(Infinity);
    dijkstra([{ idx: sc.idx, d: sc.d }], R, dist);
    var arr = [];
    function push(r) {
      if (!r || r._off || r._moved || SB6.indexOf(r.cls) < 0) return;
      if (!r.net || r.net.idx < 0) return;
      var m = dist[r.net.idx] + r.net.d;
      if (m <= R) arr.push(r);
    }
    facMeta.forEach(push);                       // 基线（含停用/搬迁排除）
    SCN.add.forEach(push);                       // 沙盘补建
    SCN.move.forEach(push);                      // 沙盘调整（原址已被基线排除）
    var counts = [], clsCounts = {};
    SB6.forEach(function (k) { clsCounts[k] = []; });
    for (var h = 0; h < 24; h++) {
      var c = 0;
      SB6.forEach(function (k) { clsCounts[k][h] = 0; });
      arr.forEach(function (r) {
        if (openAt(r, h)) { c++; clsCounts[r.cls][h]++; }
      });
      counts.push(c);
    }
    timeProfileCache = { key: key, counts: counts, clsCounts: clsCounts, n: arr.length };
    return timeProfileCache;
  }

  function renderTimeUI() {
    if (!timeBody) return;
    if (!HOURS || !HOURS.items) {
      timeBody.innerHTML = '<div class="lp-rep-empty">尚未导入营业时间数据<br>' +
        '运行 <b>_build/fetch_hours.py</b>（填高德 Key）<br>' +
        '再重跑 <b>build_bundle.py</b> 即可激活本模块</div>';
      timeNote.textContent = '';
      return;
    }
    var cov = HOURS.meta ? HOURS.meta.cov : null;
    var covTxt = cov != null ? ' · 时间覆盖率 ' + cov + '%' : '';
    if (!TIME.on) {
      timeBody.innerHTML = '<div class="lp-rep-empty">当前为<b>全天口径</b>（不按时段过滤）<br>' +
        '拖动时间轴或点「播放一天」<br>看「此刻」仍可达的设施数</div>';
      timeNote.textContent = '营业时间来自高德 POI' + covTxt + ' · 缺失按常规营业计';
      return;
    }
    var P = timeProfile();
    if (!P) { timeBody.innerHTML = '<div class="lp-rep-empty">请先在上方设定中心点</div>'; return; }
    var cur = P.counts[TIME.h];
    var peak = Math.max.apply(null, P.counts), trough = Math.min.apply(null, P.counts);
    var peakH = P.counts.indexOf(peak), troughH = P.counts.indexOf(trough);
    var drop = peak > 0 ? Math.round((1 - cur / peak) * 100) : 0;
    var h = '<div class="lp-time-chips">' +
      '<span>此刻可达 <b>' + cur + '</b> 处</span>' +
      '<span>峰值 ' + fmtHour(peakH) + ' <b>' + peak + '</b></span>' +
      '<span>谷值 ' + fmtHour(troughH) + ' <b>' + trough + '</b></span>' +
      '<span class="warn">较峰值 <b>-' + drop + '%</b></span></div>';
    var mx = Math.max(peak, 1);
    h += '<div class="lp-time-bars">';
    for (var i = 0; i < 24; i++) {
      var pct = Math.max(Math.round(P.counts[i] / mx * 100), 2);
      h += '<i class="lp-tb' + (i === TIME.h ? ' is-on' : '') +
        '" style="height:' + pct + '%" title="' + fmtHour(i) + ' 可达 ' + P.counts[i] + ' 处"></i>';
    }
    h += '</div><div class="lp-time-axis"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>';
    /* 时段缺口诊断：总量型（全时段都缺）→ 补设施；时段型（峰值够、此刻塌）→ 功能升级 */
    var gaps = [];
    SB6.forEach(function (k) {
      var arr = P.clsCounts[k], mx6 = Math.max.apply(null, arr), cur6 = arr[TIME.h];
      if (mx6 === 0) { gaps.push({ k: k, type: 'zero', v: 0, cur: 0, sev: 3 }); return; }
      if (mx6 >= 2 && cur6 < mx6 * 0.6) {
        gaps.push({ k: k, type: 'time', v: mx6, cur: cur6, sev: (mx6 - cur6) / mx6 });
      }
    });
    gaps.sort(function (a, b) { return (b.type === 'zero') - (a.type === 'zero') || b.sev - a.sev; });
    if (gaps.length) {
      h += '<div class="lp-gap-title">时段缺口诊断 · 处方分型</div>';
      gaps.slice(0, 3).forEach(function (g) {
        h += '<div class="lp-gap-row' + (g.type === 'zero' ? ' zero' : '') + '"><b>' + clsShort(g.k) + '</b>';
        if (g.type === 'zero') {
          h += '<span>全时段无可达 → <em>总量型缺口</em>：走「方案沙盘 · 推荐补点」<u>补设施</u></span>';
        } else {
          h += '<span>峰值 ' + g.v + ' → 此刻 ' + g.cur + ' → <em>时段型缺口</em>：<u>功能升级</u>·' +
            (GAP_SUGG[g.k] || '建议相关设施延时/错时营业') + '</span>';
        }
        h += '</div>';
      });
    } else {
      h += '<div class="lp-gap-title">此刻无显著时段型缺口（各计分类峰值保留 ≥60%）</div>';
    }
    timeBody.innerHTML = h;
    timeNote.textContent = '空间：' + speed() + ' m/min × 15 min 路网（与体检同源）· 营业时间：高德 POI' +
      covTxt + ' · 缺失按常规营业计 · 柱状图不含功能叠加的重复计数';
  }

  function stopTimePlay() {
    if (timePlayTimer) { clearInterval(timePlayTimer); timePlayTimer = null; }
    timePlayBtn.textContent = '▶ 播放一天';
    timePlayBtn.classList.remove('is-on');
  }
  timePlayBtn.addEventListener('click', function () {
    if (timePlayTimer) { stopTimePlay(); return; }
    if (!HOURS || !HOURS.items) { toast('请先导入营业时间数据（fetch_hours.py）'); return; }
    TIME.on = true;
    var h = 0;
    var step = function () {
      TIME.h = h;
      timeRange.value = h;
      timeVal.textContent = fmtHour(h);
      timeRange.classList.add('is-on'); timeOffBtn.classList.remove('is-on');
      rebuildLive(); invalidateAnalysis(); renderTimeUI();
      h += 1;
      if (h > 23) { stopTimePlay(); if (gridOn) runCheckup(); toast('全天播放完毕：谷值 ' + Math.min.apply(null, timeProfile().counts) + ' 处'); return; }
    };
    timePlayBtn.textContent = '⏸ 暂停';
    timePlayBtn.classList.add('is-on');
    step();
    timePlayTimer = setInterval(step, 500);
  });
  timeRange.addEventListener('input', function () {
    if (!HOURS || !HOURS.items) { timeRange.value = 12; toast('请先导入营业时间数据（fetch_hours.py）'); return; }
    stopTimePlay();
    TIME.on = true; TIME.h = +timeRange.value;
    timeVal.textContent = fmtHour(TIME.h);
    timeRange.classList.add('is-on'); timeOffBtn.classList.remove('is-on');
    rebuildLive(); invalidateAnalysis(); renderTimeUI();   // 拖动中只做轻量更新
  });
  timeRange.addEventListener('change', function () {
    if (gridOn) runCheckup();                              // 松手才做重算（网格/体检报告）
    var P = timeProfile();
    if (P) toast(fmtHour(TIME.h) + ' 口径：此刻可达 ' + P.counts[TIME.h] + ' 处（全天峰值 ' +
      Math.max.apply(null, P.counts) + ' 处）');
  });
  timeOffBtn.addEventListener('click', function () {
    stopTimePlay();
    TIME.on = false;
    timeOffBtn.classList.add('is-on');
    timeRange.classList.remove('is-on');
    rebuildLive(); invalidateAnalysis();
    if (gridOn) runCheckup();
    renderTimeUI();
    toast('已恢复全天口径（不按时段过滤）');
  });

  /* =======================================================
     启动
     ======================================================= */
  renderLegend();
  (function init() {
    /* 聚焦卡片已移除：初始聚焦直接从 app 的 state 取 */
    var fid = window.__APP__ && window.__APP__.state ? window.__APP__.state.focus : null;
    var o = fid && S.origins.filter(function (x) { return x.fid === fid; })[0];
    if (o) {
      center = { type: 'origin', fid: o.fid, name: o.name, lat: o.lat, lng: o.lon };
      sampleSel.value = String(o.fid);
      setPin(o.lat, o.lon, o.name + '（示例点）');
      updateCenterInfo();
      redrawRange();
    }
    renderDemand();          // 需求诊断首屏
    renderTimeUI();          // 分时模块首屏（未导入数据时显示引导）
  })();
})();

# -*- coding: utf-8 -*-
"""分级可达（5 / 10 / 15 分钟）：每类设施在三个时间层级上的「累计可达处数」。

为什么需要这个脚本
- 现有 fac_structure.json 只有 15 分钟一个口径，全站的分级信息（5/10 分钟圈）
  只喂给了图例，没有进入任何指标。
- 导则本身是分级配置：5 分钟（家门口便民）—10 分钟（社区级）—15 分钟（街道级）。
  要看「哪一级掉队」，必须把同一类设施在三个层级上的累计可达量摆在一起。

口径（关键）
1) gdb 导出的 iso_std3 / iso_elder3 是**环带**（0-5 / 5-10 / 10-15），不是实心盘。
   因此「L 分钟内可达」必须累加：cum(5)=band5，cum(10)=band5+band10，
   cum(15)=band5+band10+band15。
2) 为避免环带共边导致同一设施被两个环带各计一次，这里采用
   **由近及远归属**：一个点落到哪个环带就只归属该层级，然后向上累加。
   这样 cum(15) 与 fac_structure.json（iso_*15 整体面）天然同源，可交叉校验。
3) 坐标：等时圈数值是 GCJ-02，设施点是 WGS84，先 wgs2gcj 再判点（与 fac_structure.py 一致）。
4) 基准：沿用 fsBase 的同一规则——20 个起点该类计数的中位数向上取整，
   但按层级各算一套（med5 / med10 / med15），只用于「全区中位」参照。

输出 data/tier.json，由 build_bundle.py 打包进 bundle.js。
"""
import json, math, os, statistics
from shapely.geometry import shape, Point

D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')

SMALL6 = ('菜市场与生鲜', '医疗健康', '养老托幼', '生活服务', '购物与便利', '文体休闲')

# 导则三级配置的对应关系（用户口径 2026-11-20）
TIER_OF = {
    '5':  ('菜市场与生鲜', '购物与便利'),     # 家门口 · 便民
    '10': ('医疗健康', '养老托幼'),           # 社区级
    '15': ('文体休闲', '生活服务'),           # 街道级
}
TIER_META = {
    '5':  {'name': '5 分钟', 'label': '家门口', 'desc': '便民型：买菜、日常购物'},
    '10': {'name': '10 分钟', 'label': '社区级', 'desc': '照护型：看病、养老托育'},
    '15': {'name': '15 分钟', 'label': '街道级', 'desc': '提升型：文体活动、生活服务'},
}
LEVELS = ('5', '10', '15')


def wgs2gcj(lat, lng):
    PI = math.pi; A = 6378245.0; EE = 0.00669342162296594323
    def tLat(x, y):
        r = -100.0 + 2.0*x + 3.0*y + 0.2*y*y + 0.1*x*y + 0.2*math.sqrt(abs(x))
        r += (20.0*math.sin(6.0*x*PI) + 20.0*math.sin(2.0*x*PI)) * 2.0/3.0
        r += (20.0*math.sin(y*PI) + 40.0*math.sin(y/3.0*PI)) * 2.0/3.0
        r += (160.0*math.sin(y/12.0*PI) + 320*math.sin(y*PI/30.0)) * 2.0/3.0
        return r
    def tLng(x, y):
        r = 300.0 + x + 2.0*y + 0.1*x*x + 0.1*x*y + 0.1*math.sqrt(abs(x))
        r += (20.0*math.sin(6.0*x*PI) + 20.0*math.sin(2.0*x*PI)) * 2.0/3.0
        r += (20.0*math.sin(x*PI) + 40.0*math.sin(x/3.0*PI)) * 2.0/3.0
        r += (150.0*math.sin(x/12.0*PI) + 300.0*math.sin(x/30.0*PI)) * 2.0/3.0
        return r
    dLat = tLat(lng-105.0, lat-35.0); dLng = tLng(lng-105.0, lat-35.0)
    rad = lat/180.0*PI; m = 1 - EE*math.sin(rad)**2; sm = math.sqrt(m)
    dLat = (dLat*180.0)/((A*(1-EE))/(m*sm)*PI)
    dLng = (dLng*180.0)/(A/sm*math.cos(rad)*PI)
    return lat + dLat, lng + dLng


def load(p):
    with open(os.path.join(D, p), encoding='utf-8') as f:
        return json.load(f)


fac = load('facilities.geojson')
pts = []
for f in fac['features']:
    lng, lat = f['geometry']['coordinates']
    g = wgs2gcj(lat, lng)
    cls = f['properties']['cls']
    if cls in SMALL6:
        pts.append((cls, Point(g[1], g[0])))
print('六小类设施点', len(pts), '/ 全部', len(fac['features']))


def bands_of(iso):
    """{fid: {'5': [geom...], '10': [...], '15': [...]}}"""
    out = {}
    for f in iso['features']:
        fid = str(f['properties']['fid'])
        lvl = str(f['properties']['lvl'])
        out.setdefault(fid, {}).setdefault(lvl, []).append(shape(f['geometry']))
    return out


def tier_counts(byfid):
    """每个 fid：先由近及远归属层级，再向上累加成 cum5/cum10/cum15。"""
    res = {}
    for fid, lv in byfid.items():
        # 就近归属：该层级的所有环带面
        own = {c: {'5': 0, '10': 0, '15': 0} for c in SMALL6}
        for cls, p in pts:
            for lvl in LEVELS:
                gs = lv.get(lvl) or []
                if any(g.contains(p) or g.touches(p) for g in gs):
                    own[cls][lvl] += 1
                    break                      # 只归属最近的一个层级
        cum = {}
        for i, lvl in enumerate(LEVELS):
            acc = {c: 0 for c in SMALL6}
            for c in SMALL6:
                acc[c] = sum(own[c][L] for L in LEVELS[:i+1])
            cum[lvl] = acc
        res[fid] = cum
    return res


def base_ceil(vals):
    """与前端 fsBase 完全一致的规则：中位数向上取整（偶数个取中间两数均值）。"""
    v = sorted(vals)
    n = len(v)
    return int(math.ceil((v[n//2 - 1] + v[n//2]) / 2 if n % 2 == 0 else v[n//2]))


out = {
    'meta': {
        'levels': list(LEVELS),
        'tierOf': TIER_OF,
        'tierMeta': TIER_META,
        'small6': list(SMALL6),
        'source': '天枢杯.gdb · Isochrone_Std3 / Elder3（0-5 / 5-10 / 10-15 环带，按最近层级归属后累加）',
        'note': 'cum5/cum10/cum15 = 该层级及更近层级内的累计可达处数；基准 = 20 个起点中位数向上取整',
    }
}

# 交叉校验：三级累计的 15 分钟值应与 fac_structure.json（iso_*15 整体面）一致
fs_chk = load('fac_structure.json')

for mode, src in (('std', 'iso_std3.geojson'), ('elder', 'iso_elder3.geojson')):
    cum = tier_counts(bands_of(load(src)))
    out[mode] = cum

    diff, worst = 0, None
    for fid in cum:
        for c in SMALL6:
            a = cum[fid]['15'][c]
            b = (fs_chk[mode].get(fid) or {}).get(c, 0)
            if abs(a - b) > diff:
                diff, worst = abs(a - b), (fid, c, a, b)
    print(mode, '起点', len(cum), '| 与 fac_structure 15min 的最大差异', diff, worst or '')

# 全区中位（分层级、分类别），仅作参照
med = {}
for mode in ('std', 'elder'):
    med[mode] = {}
    for lvl in LEVELS:
        med[mode][lvl] = {c: base_ceil([out[mode][f][lvl][c] for f in out[mode]])
                          for c in SMALL6}
    med[mode]['15_ref'] = {c: statistics.median([out[mode][f]['15'][c] for f in out[mode]])
                           for c in SMALL6}
out['meta']['median'] = med

# 全区层级总量（同一设施在 20 个圈内重复计入，仅用于"层级间衰减"描述）
agg = {}
for mode in ('std', 'elder'):
    agg[mode] = {lvl: sum(sum(out[mode][f][lvl].values()) for f in out[mode]) for lvl in LEVELS}
out['meta']['aggregate'] = agg

with open(os.path.join(D, 'tier.json'), 'w', encoding='utf-8') as fo:
    json.dump(out, fo, ensure_ascii=False, separators=(',', ':'))

print('tier.json %.1f KB' % (os.path.getsize(os.path.join(D, 'tier.json')) / 1024))
print('示例 fid101 std cum5 ', out['std']['101']['5'])
print('示例 fid101 std cum10', out['std']['101']['10'])
print('示例 fid101 std cum15', out['std']['101']['15'])
print('全区层级总量 std', agg['std'], 'elder', agg['elder'])

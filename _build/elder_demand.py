# -*- coding: utf-8 -*-
"""
适老需求测算（反向分析：从老人真实需求出发）

与既有「增补设施」模块的区别：
  旧口径 = 设施清单 → 找缺口 → 按类别每类补 ≥2 处（正向、按设施）
  新口径 = 老人是谁 → 要什么 → 应配多少 → 现状能不能走到 → 缺口 → 在真实载体上补点（反向、按人）

关键口径与来源：
  · 老人规模：呈贡区七普 60+ 8.27%、65+ 5.79%（2020，649501 人）
              按户数×2.47 的住房承载人口分摊到小区/组团，属【估算】。
  · 年龄结构：全国七普 60+ 中 60-69 / 70-79 / 80+ = 55.8% / 30.6% / 13.6%，
              用于能力分层，属【推算】。
  · 应配量：GB50180-2018 五分钟生活圈 = 步行 300 m、居住人口 5000~12000 人、1 套配套设施
              （表 C.0.2：社区服务站、社区食堂、文化活动站、室外综合健身场地含老年户外场地、
                社区卫生服务站、小超市、老年人日间照料中心/托老所）。
              故"应配"按组团人口折算生活圈套数，1 套配 1 处。
  · 可达性：iso_elder3（0-5/5-10/10-15 环带，60 m/min → 5 min ≈ 300 m 等效）、
            iso_elder15（720 m 等效）。设施点先 wgs2gcj 再落圈（与前端一致）。
"""
import json, io, os, math
from shapely.geometry import shape, Point
from shapely.ops import unary_union

D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')
OUT = os.path.join('D:/天枢杯', '分析_适老需求')
A, EE = 6378245.0, 0.00669342162296594323


def wgs2gcj(lat, lng):
    PI = math.pi

    def tLat(x, y):
        r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
        r += (20.0 * math.sin(6.0 * x * PI) + 20.0 * math.sin(2.0 * x * PI)) * 2.0 / 3.0
        r += (20.0 * math.sin(y * PI) + 40.0 * math.sin(y / 3.0 * PI)) * 2.0 / 3.0
        r += (160.0 * math.sin(y / 12.0 * PI) + 320 * math.sin(y * PI / 30.0)) * 2.0 / 3.0
        return r

    def tLng(x, y):
        r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
        r += (20.0 * math.sin(6.0 * x * PI) + 20.0 * math.sin(2.0 * x * PI)) * 2.0 / 3.0
        r += (20.0 * math.sin(x * PI) + 40.0 * math.sin(x / 3.0 * PI)) * 2.0 / 3.0
        r += (150.0 * math.sin(x / 12.0 * PI) + 300.0 * math.sin(x * PI / 30.0)) * 2.0 / 3.0
        return r

    dLat, dLng = tLat(lng - 105.0, lat - 35.0), tLng(lng - 105.0, lat - 35.0)
    rad = lat / 180.0 * PI
    m = 1 - EE * math.sin(rad) ** 2
    sm = math.sqrt(m)
    dLat = (dLat * 180.0) / ((A * (1 - EE)) / (m * sm) * PI)
    dLng = (dLng * 180.0) / (A / sm * math.cos(rad) * PI)
    return lat + dLat, lng + dLng


pop = json.load(io.open(os.path.join(D, 'population.json'), encoding='utf-8'))
s = json.load(io.open(os.path.join(D, 'summary.json'), encoding='utf-8'))
fac = json.load(io.open(os.path.join(D, 'facilities.geojson'), encoding='utf-8'))['features']

# ---------- 适老设施类型（按 KW 细分，而不是按 6 大类） ----------
# 为什么要细分：医疗健康 253 处里药店 113、诊所 100，老人慢病管理/输液用不上，
# 直接计入会把适老医疗供给高估 3 倍多。
TYPE = [
    ('菜市场',   '菜场 / 生鲜',        ['菜市场', '农贸市场', '生鲜超市'],           '每日买菜，自走 300 m 内'),
    ('小超市',   '小超市 / 便利店',    ['便利店', '超市'],                          '日常采买，自走 300 m 内'),
    # 注意：数据里"社区卫生服务站"被统一打成 KW=社区卫生服务中心（已核实彩云、春融两处），
    # 因此基层医疗点必须合并统计，不能按 KW 字面拆"站/中心"。
    ('基层医疗', '基层医疗点（中心/站）', ['社区卫生服务中心', '社区卫生服务站'],     '取药、测压、慢病随访、输液'),
    ('医院',     '医院',               ['医院'],                                   '急诊、专科，不作 300 m 达标项'),
    ('助餐',     '社区食堂 / 助餐点',  ['幸福食堂'],                               '中午一顿热饭'),
    ('日照',     '日间照料 / 托老所',  ['日间照料', '托老所'],                      '白天照护，GB50180 五分钟级必配'),
    ('文化',     '文化活动站',         ['文化活动中心', '图书馆', '青少年活动中心'],  '棋牌、书画、阅览'),
    ('健身',     '室外健身 / 老年活动场地', ['广场', '公园', '小游园', '篮球场', '足球场'], '广场舞、散步、晒太阳'),
]
# 药店单列：只算"购药便利"，不计入医疗达标
GNC = ['药店', '诊所']

GKEYS = list(pop['groups'].keys())


def norm(g):
    g = (g or '').replace('组团', '').replace('片区', '')
    if g.startswith('七彩云南'):
        return '七彩云南第壹城'
    for k in GKEYS:
        if k.startswith(g) or g.startswith(k):
            return k
    return g


fid2group = {str(o['fid']): norm(o['group']) for o in s['origins']}
group_fids = {}
for fid, g in fid2group.items():
    group_fids.setdefault(g, []).append(fid)

pts = []
for f in fac:
    lng, lat = f['geometry']['coordinates']
    glat, glng = wgs2gcj(lat, lng)
    pr = f['properties']
    pts.append((pr.get('KW', ''), pr.get('Cat', ''), pr.get('Name', ''), glng, glat))

def match(kw, kws):
    return kw in kws

# ---------- 15 分钟（720 m 等效）去重供给 ----------
iso15 = json.load(io.open(os.path.join(D, 'iso_elder15.geojson'), encoding='utf-8'))
u15 = {}
for f in iso15['features']:
    g = fid2group.get(str(f['properties']['fid']))
    if g:
        u15.setdefault(g, []).append(shape(f['geometry']))
for g in u15:
    u15[g] = unary_union(u15[g])

# ---------- 300 m（5 分钟）逐起点覆盖 + 最近可达层级 ----------
iso3 = json.load(io.open(os.path.join(D, 'iso_elder3.geojson'), encoding='utf-8'))
bands = {'5': {}, '10': {}, '15': {}}
for f in iso3['features']:
    lv = str(f['properties'].get('lvl'))
    if lv in bands:
        bands[lv][str(f['properties']['fid'])] = shape(f['geometry'])

rows = []
for g in GKEYS:
    gp = pop['groups'][g]
    u = u15.get(g)
    rec = {'group': g, 'pop': gp['pop'], 'hh': gp['hh'], 'n_origin': len(group_fids.get(g, [])), 'types': {}}
    for code, label, kws, why in TYPE:
        n15 = 0
        if u is not None:
            for kw, cat, nm, lng, lat in pts:
                if match(kw, kws) and (u.contains(Point(lng, lat)) or u.touches(Point(lng, lat))):
                    n15 += 1
        cov = 0
        near = {'5': 0, '10': 0, '15': 0, '无': 0}
        for fid in group_fids.get(g, []):
            got = '无'
            for lv in ('5', '10', '15'):
                poly = bands[lv].get(fid)
                if poly is None:
                    continue
                hit = False
                for kw, cat, nm, lng, lat in pts:
                    if match(kw, kws) and (poly.contains(Point(lng, lat)) or poly.touches(Point(lng, lat))):
                        hit = True
                        break
                if hit:
                    got = lv
                    break
            near[got] += 1
            if got == '5':
                cov += 1
        rec['types'][code] = {'n15': n15, 'cov5': cov, 'near': near}
    # 药店/诊所（不计入医疗达标，仅作购药便利参考）
    gnc = 0
    if u is not None:
        for kw, cat, nm, lng, lat in pts:
            if kw in GNC and (u.contains(Point(lng, lat)) or u.touches(Point(lng, lat))):
                gnc += 1
    rec['pharmacy'] = gnc
    rows.append(rec)

# ---------- 应配：GB50180 五分钟生活圈 ----------
for r in rows:
    p = r['pop']
    # 5000~12000 人 / 个五分钟生活圈；不足 5000 的与相邻共享 1 个，超过 12000 的需 2 个
    if p >= 12000:
        r['circles'] = int(round(p / 12000.0)) or 1
    else:
        r['circles'] = 1
    r['req'] = r['circles']  # 每个生活圈各 1 处

# ---------- 老人规模（估算） ----------
R60, R65, R80 = 0.0827, 0.0579, 0.0827 * 0.136
for r in rows:
    r['e60'] = int(round(r['pop'] * R60))
    r['e65'] = int(round(r['pop'] * R65))
    r['e80'] = int(round(r['pop'] * R80))
    r['self'] = int(round(r['e60'] * 0.558))   # 60-69 自理
    r['semi'] = int(round(r['e60'] * 0.306))   # 70-79 半失能
    r['frail'] = r['e60'] - r['self'] - r['semi']  # 80+ 高龄失能

# ---------- 判定 ----------
def judge(n15, cov5, req, norigin):
    if n15 == 0:
        return '缺'
    if n15 < req:
        return '不足'
    if norigin and cov5 / float(norigin) < 0.6:
        return '有但够不着'
    return '满足'

for r in rows:
    for code, label, kws, why in TYPE:
        t = r['types'][code]
        # 医院属 15 分钟级应急资源，不作 300 m 达标项，也不按生活圈套数判缺失
        t['judge'] = '参考' if code == '医院' else judge(t['n15'], t['cov5'], r['req'], r['n_origin'])

os.makedirs(OUT, exist_ok=True)
json.dump({'rows': rows, 'type': [{'code': c, 'label': l, 'why': w} for c, l, k, w in TYPE]},
          io.open(os.path.join(OUT, 'elder_demand.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

# ---------- 控制台汇总 ----------
print('%-10s %6s %6s %6s %6s %6s' % ('组团', '人口', '60+', '自理', '半失能', '高龄'))
for r in rows:
    print('%-10s %6d %6d %6d %6d %6d' % (r['group'], r['pop'], r['e60'], r['self'], r['semi'], r['frail']))
print()
hdr = '%-10s' % '组团' + ''.join('%-14s' % l for _, l, k, w in TYPE)
print(hdr)
for r in rows:
    line = '%-10s' % r['group']
    for code, l, k, w in TYPE:
        t = r['types'][code]
        line += '%-14s' % ('%d/%d %s' % (t['n15'], r['req'], t['judge']))
    print(line)
print('\n药店+诊所（不计入医疗达标）:', [(r['group'], r['pharmacy']) for r in rows])

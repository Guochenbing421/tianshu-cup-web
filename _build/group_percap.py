# -*- coding: utf-8 -*-
"""
为 population.json 补充【组团级人均配置】。

为什么不用"单个起点"算人均：
  惠兰园 8 个起点、惠景园 2 个起点、第壹城 7 个起点，都是同一小区的分苑/分区，
  生活圈高度重叠。若把组团人口按起点均分，再各自除以自己的圈内设施数，
  会把同一批共享设施重复计入（惠兰园某苑人均可达 350 处/千人，明显失真）。
  正确口径：以【组团】为单元，取该组团全部起点 15 分钟圈的并集，
  统计并集内的"去重"六小类设施数，再除以组团人口。
"""
import json, io, os, math
from shapely.geometry import shape, Point
from shapely.ops import unary_union

D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')
SIX6 = ('菜市场与生鲜', '医疗健康', '养老托幼', '生活服务', '购物与便利', '文体休闲')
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

# 起点 → 组团（归一到 population.groups 的 6 个键）
GKEYS = list(pop['groups'].keys())


def norm(g):
    g = (g or '').replace('组团', '').replace('片区', '')
    if g.startswith('七彩云南'):
        return '七彩云南第壹城'
    for k in GKEYS:
        if k.startswith(g) or g.startswith(k):
            return k
    return g


fid2group = {}
for o in s['origins']:
    fid2group[str(o['fid'])] = norm(o['group'])

# 预先把设施点转到 GCJ-02
pts = []
for f in fac:
    lng, lat = f['geometry']['coordinates']
    glat, glng = wgs2gcj(lat, lng)
    pts.append((f['properties']['cls'], glng, glat))

for mode, fn in (('std', 'iso_std15'), ('elder', 'iso_elder15')):
    iso = json.load(io.open(os.path.join(D, fn + '.geojson'), encoding='utf-8'))
    bygroup = {}
    for f in iso['features']:
        g = fid2group.get(str(f['properties']['fid']))
        if g:
            bygroup.setdefault(g, []).append(shape(f['geometry']))
    for g, geoms in bygroup.items():
        u = unary_union(geoms)
        cnt = {}
        for cls, lng, lat in pts:
            if cls in SIX6 and (u.contains(Point(lng, lat)) or u.touches(Point(lng, lat))):
                cnt[cls] = cnt.get(cls, 0) + 1
        six = sum(cnt.values())
        p = pop['groups'][g]['pop']
        pop['groups'][g]['six6_' + mode] = six
        pop['groups'][g]['perK_' + mode] = round(six / p * 1000, 1) if p else 0
        # 分类别去重计数（供"六小类供需匹配"使用，键名与前端 FS6 一致）
        pop['groups'][g]['cls_' + mode] = dict((k, cnt.get(k, 0)) for k in SIX6)
        print('%-8s %-5s 去重六小类 %4d 处 / %6d 人 = %5.1f 处/千人  %s' %
              (g, mode, six, p, pop['groups'][g]['perK_' + mode],
               ' '.join('%s%d' % (k[:2], cnt.get(k, 0)) for k in SIX6)))

pop['meta']['perKMethod'] = ('组团人均 = 该组团全部起点 15 分钟圈并集内的去重六小类设施数 ÷ 组团人口 × 1000；'
                            '避免分苑生活圈重叠导致的重复计数')
io.open(os.path.join(D, 'population.json'), 'w', encoding='utf-8').write(
    json.dumps(pop, ensure_ascii=False, indent=1))
print('\n已写回 data/population.json')

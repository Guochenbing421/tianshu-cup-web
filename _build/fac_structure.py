# -*- coding: utf-8 -*-
"""设施结构空间分析：对每个小区的 15 分钟步行等时圈，统计圈内设施分类计数。

口径说明
- 等时圈 iso_std15 / iso_elder15 的坐标数值是 GCJ-02（高德起点当经纬度投影生成）；
  设施点是 WGS84。必须先把设施点 wgs2gcj 纠偏成 GCJ-02，再做点在面内判断，
  否则圈内计数会整体偏移约 368 m。
- 民生型 = 菜市场与生鲜 + 医疗健康 + 养老托幼 + 生活服务 + 交通基础设施（基础保障 + 出行支撑）
- 消费型 = 购物与便利 + 文体休闲 + 消费型（商业消费）
- 6 个展示小类 = 菜市场与生鲜 / 医疗健康 / 养老托幼 / 生活服务 / 购物与便利 / 文体休闲

输出 data/fac_structure.json，由 build_bundle.py 打进 bundle.js。
"""
import json, math, os
from shapely.geometry import shape, Point

# 以脚本自身位置定位 data/，避免拷贝目录后写去别处
D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')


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
    return json.load(open(os.path.join(D, p), encoding='utf-8'))


fac = load('facilities.geojson')
pts = []
for f in fac['features']:
    lng, lat = f['geometry']['coordinates']
    g = wgs2gcj(lat, lng)
    pts.append((f['properties']['cls'], Point(g[1], g[0])))

# 两大类仅对六小类归类（用户口径 2026-10-22）：
#   民生型 = 菜市场与生鲜 + 医疗健康 + 养老托幼 + 文体休闲
#   消费型 = 生活服务 + 购物便利
# 交通基础设施（公交站等，不计分）与"其他消费型设施"（购物中心、正餐等）
# 不纳入两大类统计。
LIVELIHOOD = ('菜市场与生鲜', '医疗健康', '养老托幼', '文体休闲')
CONSUME = ('生活服务', '购物与便利')
SMALL6 = ('菜市场与生鲜', '医疗健康', '养老托幼', '生活服务', '购物与便利', '文体休闲')

out = {'meta': {
    'total': len(pts),
    'byCls': {}, 'livelihood': 0, 'consume': 0,
    'livelihoodCls': list(LIVELIHOOD), 'consumeCls': list(CONSUME), 'small6': list(SMALL6)
}}
tot = {}
for cls, p in pts:
    tot[cls] = tot.get(cls, 0) + 1
out['meta']['byCls'] = tot
out['meta']['livelihood'] = sum(tot.get(c, 0) for c in LIVELIHOOD)
out['meta']['consume'] = sum(tot.get(c, 0) for c in CONSUME)

# 各起点 15 分钟圈（std / elder 两套口径）
for mode, fname in (('std', 'iso_std15.geojson'), ('elder', 'iso_elder15.geojson')):
    iso = load(fname)
    byfid = {}
    for f in iso['features']:
        byfid.setdefault(str(f['properties']['fid']), []).append(shape(f['geometry']))
    res = {}
    for fid, geoms in byfid.items():
        # 六小类一律显式写 0，避免「某类计数为 0」时字段缺失，
        # 使 std / elder 两套表结构完全一致（前端不再依赖 || 0 兜底）。
        cnt = {c: 0 for c in SMALL6}
        for cls, p in pts:
            if any(g.contains(p) or g.touches(p) for g in geoms):
                cnt[cls] = cnt.get(cls, 0) + 1
        cnt['livelihood'] = sum(cnt.get(c, 0) for c in LIVELIHOOD)
        cnt['consume'] = sum(cnt.get(c, 0) for c in CONSUME)
        cnt['total'] = sum(cnt.get(c, 0) for c in tot)
        res[fid] = cnt
    out[mode] = res
    print(mode, '起点数', len(res), '| 示例 fid101:', res.get('101'))

with open(os.path.join(D, 'fac_structure.json'), 'w', encoding='utf-8') as fo:
    json.dump(out, fo, ensure_ascii=False, separators=(',', ':'))
print('fac_structure.json %.1f KB' % (os.path.getsize(os.path.join(D, 'fac_structure.json')) / 1024))

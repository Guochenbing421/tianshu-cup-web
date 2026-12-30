# -*- coding: utf-8 -*-
"""建筑面后处理：修属性编码 + 预先算好三维用的高度与类型。

为什么单独一个脚本：
    原始 `建筑面图层.shp` 的 name 字段是 GBK，经 shapefile → GeoJSON 后
    变成了 UTF-8 字节被按 latin-1 读出来的乱码（'ä¸å½©...'）。
    同时三维白模需要 height / kind 两个字段，放在这里算好，
    前端 map3d.js 就不必每次启动再遍历一遍几何。

产出：data/buildings.geojson（原地覆盖）
字段：building / name / h（真实高度 m）/ kind（tower | compound）
"""
import json, io, math, os

D = r'D:/天枢杯/vibe-coding/data'
P = os.path.join(D, 'buildings.geojson')

# 各类建筑的默认层高与层数（OSM 无 height 标签时的估计值）
H_BASE = {
    'apartments': 33, 'residential': 27, 'house': 8, 'detached': 9,
    'dormitory': 30, 'commercial': 20, 'retail': 11, 'mall': 24,
    'office': 42, 'school': 14, 'university': 17, 'hospital': 30,
    'transportation': 11, 'roof': 3.5, 'yes': 24, 'garage': 3.5,
    'industrial': 11, 'construction': 18
}
# 小区/街区级大轮廓：只做低矮基座，拔高会盖住影像
H_COMPOUND = 9
H_MALL = 24


def fix(s):
    """UTF-8 文本被按 latin-1 读出来的乱码，还原回去"""
    if not isinstance(s, str):
        return s
    try:
        return s.encode('latin-1').decode('utf-8')
    except Exception:
        return s


def span_m(ring):
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return max((max(xs) - min(xs)) * 101000, (max(ys) - min(ys)) * 111000)


def outer_ring(geom):
    if geom['type'] == 'Polygon':
        return geom['coordinates'][0]
    return geom['coordinates'][0][0]


def num(v):
    try:
        return float(str(v).replace('m', '').strip())
    except Exception:
        return None


MALL_WORDS = ('广场', '购物', '中心', '商场', '商城', '万达', '吾悦', '商业')

d = json.load(io.open(P, encoding='utf-8'))
stat = {'tower': 0, 'compound': 0, 'height_tag': 0}

for f in d['features']:
    pr = f['properties']
    pr['name'] = fix(pr.get('name'))
    span = span_m(outer_ring(f['geometry']))

    h = num(pr.get('height'))
    if h is not None:
        stat['height_tag'] += 1

    if span > 150:
        # 小区/商业综合体一级的轮廓
        nm = pr.get('name') or ''
        pr['kind'] = 'compound'
        pr['h'] = H_MALL if any(w in nm for w in MALL_WORDS) else H_COMPOUND
        stat['compound'] += 1
    else:
        pr['kind'] = 'tower'
        if h is None:
            base = H_BASE.get((pr.get('building') or '').lower(), 30)
            # 稳定扰动：0.8 ~ 1.2，避免整片一模一样。
            # 用坐标本身做种子（不能用 hash()，那是随机化的，重跑结果会变）
            c = outer_ring(f['geometry'])[0]
            seed = int(round((c[0] - 102.8) * 1e5)) * 7919 + int(round((c[1] - 24.87) * 1e5))
            k = 0.8 + (abs(seed) % 41) / 100.0
            h = base * k
        pr['h'] = round(max(4, min(h, 160)))
        stat['tower'] += 1

    pr.pop('height', None)

with io.open(P, 'w', encoding='utf-8') as fo:
    json.dump(d, fo, ensure_ascii=False, separators=(',', ':'))

print('buildings.geojson 更新完成：', stat)
print('文件 %.2f MB' % (os.path.getsize(P) / 1024 / 1024))

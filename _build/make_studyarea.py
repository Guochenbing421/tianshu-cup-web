# -*- coding: utf-8 -*-
"""生成研究区范围面（网页用）。

口径：研究区 = 20 个居住出入口 15 分钟步行可达范围的并集，
      再做 buffer(+150m)/buffer(-150m) 闭运算，去掉断头路造成的毛刺。
说明：这不是行政边界，是"居民实际走得到的范围"，正好对应 15 分钟生活圈主题。

输出：
  data/studyarea.geojson        合并后的单一研究区面
  data/studyarea_split.geojson  按最近出入口切分到两个社区（可选图层）
"""
import json, io, os
import geopandas as gpd
from shapely.geometry import Point, mapping, MultiPolygon
from shapely.ops import unary_union

BASE = r'D:/天枢杯/vibe-coding/data'
DEG = 111.32 * 96.4          # 该纬度下 1 平方度 ≈ 多少 km²（经度收缩后近似）
SMOOTH = 0.0015              # 约 150 m

iso = gpd.read_file(os.path.join(BASE, 'iso_std15.geojson'))
S = json.load(io.open(os.path.join(BASE, 'summary.json'), encoding='utf-8'))
pts = {int(o['fid']): Point(o['lon'], o['lat']) for o in S['origins']}
com = {int(o['fid']): o['community'] for o in S['origins']}

env = unary_union(list(iso.geometry))
env = max(env.geoms, key=lambda g: g.area) if env.geom_type == 'MultiPolygon' else env
print('原始包络 %.2f km2' % (env.area * DEG))

smooth = env.buffer(SMOOTH).buffer(-SMOOTH)
smooth = max(smooth.geoms, key=lambda g: g.area) if smooth.geom_type == 'MultiPolygon' else smooth
smooth = smooth.simplify(0.00004, preserve_topology=True)
print('光滑化 %.2f km2  顶点 %d' % (smooth.area * DEG, len(smooth.exterior.coords)))


def dump(geom, name, props):
    gj = mapping(geom)
    if gj['type'] == 'Polygon':
        gj['coordinates'] = [[[round(x, 6), round(y, 6)] for x, y in ring] for ring in gj['coordinates']]
    with io.open(os.path.join(BASE, name), 'w', encoding='utf-8') as f:
        json.dump({'type': 'FeatureCollection',
                   'features': [{'type': 'Feature', 'properties': props, 'geometry': gj}]},
                  f, ensure_ascii=False)
    print('  ->', name, '%.0f KB' % (os.path.getsize(os.path.join(BASE, name)) / 1024))


dump(smooth, 'studyarea.geojson',
     {'name': '研究区范围', 'km2': round(smooth.area * DEG, 2),
      'method': '20 个小区出入口 15 分钟可达范围并集，150m 闭运算平滑'})

# ---- 可选：按最近出入口切分到社区 ----
from shapely.geometry import Polygon


def halfplane(pi, pj, L=0.3):
    dx, dy = pj.x - pi.x, pj.y - pi.y
    n = (dx * dx + dy * dy) ** .5
    ux, uy = dx / n, dy / n
    px, py = -uy, ux
    mx, my = (pi.x + pj.x) / 2.0, (pi.y + pj.y) / 2.0
    return Polygon([(mx + px * L, my + py * L), (mx - px * L, my - py * L),
                    (mx - px * L - ux * L, my - py * L - uy * L),
                    (mx + px * L - ux * L, my + py * L - uy * L)])


assign = {}
for fi in pts:
    cell = smooth
    for fj in pts:
        if fj == fi:
            continue
        cell = cell.intersection(halfplane(pts[fi], pts[fj]))
        if cell.is_empty:
            break
    if not cell.is_empty:
        assign[fi] = cell

feats = []
for name, key in (('彩云社区', '彩云'), ('春融社区', '春融')):
    g = unary_union([assign[f] for f in assign if key in com[f]])
    g = g.simplify(0.00004, preserve_topology=True)
    gj = mapping(g)
    gj['coordinates'] = [[[round(x, 6), round(y, 6)] for x, y in ring] for ring in gj['coordinates']] \
        if gj['type'] == 'Polygon' else \
        [[[[round(x, 6), round(y, 6)] for x, y in ring] for ring in poly] for poly in gj['coordinates']]
    feats.append({'type': 'Feature',
                  'properties': {'name': name, 'km2': round(g.area * DEG, 2)},
                  'geometry': gj})
    print('  %s %.2f km2' % (name, g.area * DEG))

with io.open(os.path.join(BASE, 'studyarea_split.geojson'), 'w', encoding='utf-8') as f:
    json.dump({'type': 'FeatureCollection', 'features': feats}, f, ensure_ascii=False)
print('  -> studyarea_split.geojson')
print('OK')

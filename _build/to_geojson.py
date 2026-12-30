# -*- coding: utf-8 -*-
"""把分析成果转成网页可直接用的 GeoJSON（WGS84 / EPSG:4326）。
等时圈来自 arcpy 导出的原始投影坐标；其余直接读 shp。"""
import os
import json
import geopandas as gpd
import pandas as pd
from shapely.geometry import shape, mapping
from shapely.ops import transform as shp_transform
from pyproj import Transformer, CRS

OUT = r'D:/天枢杯/vibe-coding/data'
os.makedirs(OUT, exist_ok=True)
RAW = r'D:/_wb_tmp/webexport/iso.json'
# 本项目所有投影数据的真实定义：CGCS2000 3 度带 zone 34 / 中央经线 102°E
# 注意：部分 .prj 尾部带了错误的 AUTHORITY（如 Facilities.prj 写成 EPSG:4528=zone 40），
# 必须按 proj4 显式指定，否则 GDAL 会信错误代码，坐标会变成 inf。
PROJ = CRS.from_proj4('+proj=tmerc +lat_0=0 +lon_0=102 +k=1 +x_0=500000 +y_0=0 '
                      '+ellps=GRS80 +units=m +no_defs')
TR = Transformer.from_crs(PROJ, 4326, always_xy=True)


def to_wgs(gdf):
    """统一纠正 CRS：投影坐标按 PROJ 处理，经纬度按 4326 处理。"""
    if gdf.crs is None:
        # 用坐标量级判断是经纬度还是米
        x0 = gdf.geometry.iloc[0].bounds[0]
        base = CRS.from_epsg(4326) if abs(x0) <= 180 else PROJ
        gdf = gdf.set_crs(base, allow_override=True)
    if gdf.crs.is_geographic:
        return gdf.set_crs(4326, allow_override=True)
    return gdf.set_crs(PROJ, allow_override=True).to_crs(4326)


def fix_cn(s):
    if not isinstance(s, str):
        return s
    try:
        return s.encode('latin-1').decode('gbk')
    except Exception:
        return s


def round_coords(obj, nd=6):
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(obj[0], nd), round(obj[1], nd)]
        return [round_coords(o, nd) for o in obj]
    return obj


def dump(fc, name):
    p = os.path.join(OUT, name)
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(fc, f, ensure_ascii=False, separators=(',', ':'))
    print('%-24s %5d features  %7.1f KB' % (name, len(fc['features']), os.path.getsize(p) / 1024))


def gdf_to_fc(gdf, keep=None, simplify=None, nd=6):
    gdf = gdf[gdf.geometry.notna()].copy()
    if simplify:
        gdf['geometry'] = gdf.geometry.simplify(simplify, preserve_topology=True)
    gdf = gdf[~gdf.geometry.is_empty]
    feats = []
    for _, r in gdf.iterrows():
        props = {}
        cols = keep if keep else [c for c in gdf.columns if c != 'geometry']
        for k in cols:
            if k not in gdf.columns:
                continue
            v = r[k]
            if isinstance(v, float):
                props[k] = None if pd.isna(v) else round(v, 4)
            elif v is pd.NaT or v is None:
                props[k] = None
            else:
                props[k] = fix_cn(v) if isinstance(v, str) else v
        feats.append({'type': 'Feature', 'properties': props,
                      'geometry': {'type': r.geometry.geom_type,
                                   'coordinates': round_coords(mapping(r.geometry)['coordinates'], nd)}})
    return {'type': 'FeatureCollection', 'features': feats}


raw = json.load(open(RAW, encoding='utf-8'))


def _signed_area(ring):
    s = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        s += x1 * y2 - x2 * y1
    return s / 2.0


def build_geom(rings):
    """ArcGIS 的服务区常由多块面 + 内部空洞组成。
    判定规则：外环顺时针（有向面积为负），内环逆时针（为正）。
    全部塞进一个 Polygon 会让后几个外环被当成洞，渲染成细长条。"""
    from shapely.geometry import Polygon, MultiPolygon, Point
    outers, holes = [], []
    for r in rings:
        if len(r) < 4:
            continue
        closed = list(r)
        if closed[0] != closed[-1]:
            closed.append(closed[0])
        p = Polygon(closed)
        if not p.is_valid:
            p = p.buffer(0)
        if p.is_empty:
            continue
        if p.geom_type == 'MultiPolygon':
            # buffer(0) 偶尔会把自交环拆成多块，取最大的一块
            p = max(p.geoms, key=lambda g: g.area)
        (outers if _signed_area(closed) < 0 else holes).append(p)
    if not outers:
        return None
    result = []
    for o in outers:
        hs = []
        for h in holes:
            if o.contains(h.representative_point()):
                hs.append(list(h.exterior.coords))
        result.append(Polygon(list(o.exterior.coords), hs))
    return result[0] if len(result) == 1 else MultiPolygon(result)


def iso_fc(items, with_lvl=True, nd=6):
    """ArcGIS 导出的多环服务区是“环带”（0-5、5-10、10-15），不是实心盘。
    这里按起点累加合并，得到 5/10/15 分钟的实心嵌套面——
    否则 15 分钟面中间有洞，叠图时会看成一条环带。"""
    byfid = {}
    for it in items:
        g = build_geom([[(x, y) for x, y in ring] for ring in it['rings']])
        if g is None:
            continue
        byfid.setdefault(it['fid'], []).append((int(it['to']), g))

    feats = []
    for fid, lst in byfid.items():
        lst.sort(key=lambda t: t[0])
        acc = None
        for lvl, g in lst:
            acc = g if acc is None else acc.union(g)
            geom = shp_transform(TR.transform, acc)
            gj = mapping(geom)
            gj['coordinates'] = round_coords(gj['coordinates'], nd)
            feats.append({'type': 'Feature',
                          'properties': {'fid': fid, 'lvl': lvl},
                          'geometry': gj})
    feats.sort(key=lambda f: (f['properties']['fid'], f['properties']['lvl']))
    return {'type': 'FeatureCollection', 'features': feats}


for k in ['std3', 'elder3']:
    dump(iso_fc(raw[k], True), 'iso_%s.geojson' % k)
for k in ['std15', 'elder15']:
    dump(iso_fc(raw[k], False), 'iso_%s.geojson' % k)

# 起点
feats = []
for it in raw['origins']:
    feats.append({'type': 'Feature',
                  'properties': {'community': fix_cn(it['community']), 'name': fix_cn(it['name']),
                                 'addr': fix_cn(it['addr'])},
                  'geometry': {'type': 'Point',
                               'coordinates': [round(it['lon'], 6), round(it['lat'], 6)]}})
dump({'type': 'FeatureCollection', 'features': feats}, 'origins.geojson')

# 路网
r = to_wgs(gpd.read_file(r'D:/天枢杯/数据/最终路网数据/road_reault.shp'))
r['highway'] = r['highway'].map(fix_cn)
r['name'] = r['name'].map(fix_cn)
dump(gdf_to_fc(r, keep=['highway', 'name', 'lanes'], simplify=0.000012), 'roads.geojson')

# 设施点
f = to_wgs(gpd.read_file(r'D:/天枢杯/数据/设施点位/Facilities.shp'))
for c in ['Name', 'Cat', 'Sub', 'KW']:
    f[c] = f[c].map(fix_cn)

# 与第12步完全一致的分类口径
WENYU = (u'公园', u'小游园', u'广场', u'文化活动中心', u'图书馆', u'篮球场', u'足球场')
TRAFFIC = (u'公交站', u'地铁站', u'停车场', u'充电桩')
SHOP_CONSUME = (u'购物中心', u'餐厅')


def to_class(cat, kw):
    if cat == u'菜市场与生鲜零售':
        return u'菜市场与生鲜'
    if cat == u'医疗与健康':
        return u'医疗健康'
    if cat in (u'养老与助餐', u'教育与托育'):
        return u'养老托幼'
    if cat == u'生活服务':
        return u'生活服务'
    if cat == u'商业零售与餐饮':
        return u'消费型' if kw in SHOP_CONSUME else u'购物与便利'
    if cat == u'其他消费型设施':
        return u'消费型'
    if cat == u'交通与公共空间':
        if kw == u'公共厕所' or kw in (u'快递驿站', u'菜鸟驿站'):
            return u'生活服务'
        if kw == u'便利店':
            return u'购物与便利'
        if kw == u'生鲜超市':
            return u'菜市场与生鲜'
        if kw in WENYU:
            return u'文体休闲'
        if kw in TRAFFIC:
            return u'交通基础设施'
        return u'未归类'
    return u'未归类'


f['cls'] = [to_class(c, k) for c, k in zip(f['Cat'], f['KW'])]
print(f['cls'].value_counts().to_string())
dump(gdf_to_fc(f, keep=['Name', 'Cat', 'Sub', 'KW', 'cls']), 'facilities.geojson')

# 小区范围面
a = to_wgs(gpd.read_file(r'D:/天枢杯/空间分析/小区出入口/02_矢量成果/小区范围面.shp'))
dump(gdf_to_fc(a, keep=['NAME', 'COMMUNITY', 'AREA_HA'], simplify=0.000006), 'areas.geojson')

# 建筑面
try:
    b = to_wgs(gpd.read_file(r'D:/天枢杯/数据/建筑面图层.shp'))
    dump(gdf_to_fc(b, keep=['building', 'name'], simplify=0.000006), 'buildings.geojson')
except Exception as e:
    print('buildings skip:', e)

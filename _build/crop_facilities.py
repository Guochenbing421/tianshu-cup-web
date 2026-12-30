# -*- coding: utf-8 -*-
"""
按「20 个小区步行 N 分钟可达范围」裁剪设施点，只保留分析用得上的点。

边界口径（与前端 locate.js 一致）：
- N = 15：直接取 gdb 真实等时圈【青年 15 + 老年 15】的几何并集（精确，无外推）；
- N < 15：由 5/10/15 分钟等时圈按方位角插值得到（此处用各起点 15 分钟圈最大半径 × N/15
  生成近似圆，再取 20 个起点并集，足够用于裁剪）。
坐标口径：设施点原始为 WGS84，等时圈为 GCJ-02 → 必须先 wgs2gcj 再判点在面内。
分类口径：与 _build/to_geojson.py 的 to_class 完全一致。

用法：
  python _build/crop_facilities.py all   # 全量导出，不做任何空间裁剪（当前口径）
  python _build/crop_facilities.py 15    # 按 15 分钟可达范围裁剪（旧口径）
  python _build/crop_facilities.py       # 默认 all
"""
import json, io, math, os, sys
from osgeo import ogr, osr
from shapely.geometry import shape, Point
from shapely.ops import unary_union

D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')
SHP = r'D:/天枢杯/数据/设施点位/Facilities.shp'
ARG = (sys.argv[1] if len(sys.argv) > 1 else 'all').lower()
KEEP_ALL = (ARG == 'all')
MINUTES = 0 if KEEP_ALL else int(ARG)

A, EE = 6378245.0, 0.00669342162296594323


def wgs2gcj(lat, lng):
    """与 fac_structure.py / to_geojson.py 完全一致的纠偏"""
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


WENYU = ('公园', '小游园', '广场', '文化活动中心', '图书馆', '篮球场', '足球场')
TRAFFIC = ('公交站', '地铁站', '停车场', '充电桩')
SHOP_CONSUME = ('购物中心', '餐厅')


def to_class(cat, kw):
    if cat == '菜市场与生鲜零售': return '菜市场与生鲜'
    if cat == '医疗与健康': return '医疗健康'
    if cat in ('养老与助餐', '教育与托育'): return '养老托幼'
    if cat == '生活服务': return '生活服务'
    if cat == '商业零售与餐饮': return '消费型' if kw in SHOP_CONSUME else '购物与便利'
    if cat == '其他消费型设施': return '消费型'
    if cat == '交通与公共空间':
        if kw == '公共厕所' or kw in ('快递驿站', '菜鸟驿站'): return '生活服务'
        if kw == '便利店': return '购物与便利'
        if kw == '生鲜超市': return '菜市场与生鲜'
        if kw in WENYU: return '文体休闲'
        if kw in TRAFFIC: return '交通基础设施'
        return '未归类'
    return '未归类'


def load(name):
    return json.load(io.open(os.path.join(D, name), encoding='utf-8'))


# ---------- 构造可达边界（GCJ-02） ----------
boundary = None
if KEEP_ALL:
    print('边界：不裁剪（保留全部设施点）')
elif MINUTES >= 15:
    geoms = []
    for fn in ('iso_std15', 'iso_elder15'):
        for f in load(fn + '.geojson')['features']:
            geoms.append(shape(f['geometry']))
    boundary = unary_union(geoms)
    print('边界：15 分钟真实等时圈并集（青年+老年）')
else:
    M_LAT = 110574.0
    s = load('summary.json')
    iso = load('iso_std15.geojson')
    circles = []
    for o in s['origins']:
        feats = [f for f in iso['features'] if f['properties']['fid'] == o['fid']]
        if not feats:
            continue
        g = shape(feats[0]['geometry'])
        clat, clng = o['lat'], o['lon']
        mLon = 111320.0 * math.cos(math.radians(clat))
        rmax = 0.0
        rings = [g.exterior.coords] if g.geom_type == 'Polygon' else [p.exterior.coords for p in g.geoms]
        for ring in rings:
            for p in ring:
                rmax = max(rmax, math.hypot((p[0] - clng) * mLon, (p[1] - clat) * M_LAT))
        r = rmax * MINUTES / 15.0
        circles.append(Point(clng, clat).buffer(r / 111320.0 * math.cos(math.radians(clat)), resolution=64))
    boundary = unary_union(circles)
    print('边界：%d 分钟外推圆并集（20 起点）' % MINUTES)
if boundary is not None:
    print('边界面积 %.2f km²' % (boundary.area * 111320 * 110574 / 1e6))

# ---------- 读设施点并裁剪 ----------
ogr.UseExceptions()
ds = ogr.Open(SHP)
lyr = ds.GetLayer(0)
tgt = osr.SpatialReference(); tgt.ImportFromEPSG(4326)
tgt.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
ct = osr.CoordinateTransformation(lyr.GetSpatialRef(), tgt)

keep, total = [], 0
for f in lyr:
    total += 1
    g = f.GetGeometryRef().Clone()
    g.Transform(ct)
    lng, lat = g.GetX(), g.GetY()
    glat, glng = wgs2gcj(lat, lng)
    if boundary is not None and not boundary.contains(Point(glng, glat)):
        continue
    cat = f.GetField('Cat') or ''
    kw = f.GetField('KW') or ''
    keep.append({'type': 'Feature',
                 'geometry': {'type': 'Point', 'coordinates': [round(lng, 6), round(lat, 6)]},
                 'properties': {'Name': f.GetField('Name') or '', 'Cat': cat,
                                'Sub': f.GetField('Sub') or '', 'KW': kw,
                                'cls': to_class(cat, kw)}})
ds = None

print('原始 %d → 保留 %d（删除 %d）' % (total, len(keep), total - len(keep)))
import collections
print('分布:', dict(collections.Counter(f['properties']['cls'] for f in keep)))

io.open(os.path.join(D, 'facilities.geojson'), 'w', encoding='utf-8').write(
    json.dumps({'type': 'FeatureCollection', 'features': keep}, ensure_ascii=False))
print('已写出 data/facilities.geojson')

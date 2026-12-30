# -*- coding: utf-8 -*-
"""
用真实矢量化的组团边界（D:/天枢杯/数据/组团面图层/组团边界.shp，CGCS2000 3度带 34带）
替换网页的 data/areas.geojson（当前为 5 个手工组团面）。

输出：WGS84 GeoJSON，属性 NAME / COMMUNITY / AREA_HA / MEMBERS，
     与 app.js 的 gj('areas')（wgs2gcj）口径一致。
校验：① 与旧 areas.geojson 同名组团质心距离；② 20 个小区起点（GCJ→WGS84）
     与最近组团面的归属关系。
"""
import json, io, math, sys
from osgeo import ogr, osr

ogr.UseExceptions()
SHP = r'D:/天枢杯/数据/组团面图层/组团边界.shp'
OUT = r'D:/天枢杯/vb/5/vibe-coding/data/areas.geojson'
SUMMARY = r'D:/天枢杯/vb/5/vibe-coding/data/summary.json'
OLD = r'D:/天枢杯/vb/5/vibe-coding/data/areas_old_5groups.geojson'

# 社区归属（用户明确：中交·锦澜府属春融社区；其余与 summary.json 口径一致）
COMMUNITY = {
    '七彩云南第壹城': '彩云社区', '实力心城': '彩云社区', '滇池明珠广场': '彩云社区',
    '中交锦澜府': '春融社区', '惠兰园': '春融社区', '惠景园': '春融社区',
}

# ---------- GCJ02 <-> WGS84 ----------
A = 6378245.0
EE = 0.00669342162296594326

def _t(x, y):
    dlat = -100.0 + 2.0*x + 3.0*y + 0.2*y*y + 0.1*x*y + 0.2*math.sqrt(abs(x))
    dlat += (20.0*math.sin(6.0*x*math.pi) + 20.0*math.sin(2.0*x*math.pi)) * 2.0/3.0
    dlat += (20.0*math.sin(y*math.pi) + 40.0*math.sin(y/3.0*math.pi)) * 2.0/3.0
    dlat += (160.0*math.sin(y/12.0*math.pi) + 320*math.sin(y*math.pi/30.0)) * 2.0/3.0
    dlon = 300.0 + x + 2.0*y + 0.1*x*x + 0.1*x*y + 0.1*math.sqrt(abs(x))
    dlon += (20.0*math.sin(6.0*x*math.pi) + 20.0*math.sin(2.0*x*math.pi)) * 2.0/3.0
    dlon += (20.0*math.sin(x*math.pi) + 40.0*math.sin(x/3.0*math.pi)) * 2.0/3.0
    dlon += (150.0*math.sin(x/12.0*math.pi) + 300.0*math.sin(x/30.0*math.pi)) * 2.0/3.0
    return dlat, dlon

def wgs2gcj(lng, lat):
    dlat, dlon = _t(lng - 105.0, lat - 35.0)
    radlat = lat/180.0*math.pi
    magic = math.sin(radlat); magic = 1 - EE*magic*magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat*180.0)/((A*(1-EE))/(magic*sqrtmagic)*math.pi)
    dlon = (dlon*180.0)/(A/sqrtmagic*math.cos(radlat)*math.pi)
    return lng + dlon, lat + dlat

def gcj2wgs(lng, lat):
    glng, glat = wgs2gcj(lng, lat)
    return lng*2 - glng, lat*2 - glat

# ---------- 读取 shp 并转换 ----------
ds = ogr.Open(SHP)
lyr = ds.GetLayer(0)
src = lyr.GetSpatialRef()
tgt = osr.SpatialReference(); tgt.ImportFromEPSG(4326); tgt.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
ct = osr.CoordinateTransformation(src, tgt)

feats = []
info = []
for f in lyr:
    g = f.GetGeometryRef().Clone()
    g.Transform(ct)
    name_full = f.GetField('组团名称')
    name = name_full[:-2] if name_full.endswith('组团') else name_full
    members = f.GetField('所含小区') or name
    ha = g.GetArea() / 1e4

    gjg = json.loads(g.ExportToJson())
    gjg.pop('crs', None)  # 已是 WGS84（g 已投影转换）
    geom = {'type': gjg['type'], 'coordinates': gjg['coordinates']}
    feats.append({'type': 'Feature',
                  'properties': {'NAME': name, 'COMMUNITY': COMMUNITY.get(name, ''),
                                 'AREA_HA': round(ha, 2), 'MEMBERS': members},
                  'geometry': geom})
    c = g.Centroid()
    info.append((name, c.GetX(), c.GetY(), ha))
ds = None

gj_out = {'type': 'FeatureCollection', 'features': feats}
io.open(OUT, 'w', encoding='utf-8').write(json.dumps(gj_out, ensure_ascii=False))
print('写出', OUT, len(feats), '个组团面')

# ---------- 校验 1：与旧边界质心距离 ----------
try:
    old = json.load(io.open(OLD, encoding='utf-8'))
    def poly_centroid(geom):
        cs = geom['coordinates']
        ring = cs[0] if geom['type'] == 'Polygon' else cs[0][0]
        xs = [p[0] for p in ring]; ys = [p[1] for p in ring]
        return sum(xs)/len(xs), sum(ys)/len(ys)
    oldc = {f['properties']['NAME']: poly_centroid(f['geometry']) for f in old['features']}
    for name, x, y, ha in info:
        for on, (ox, oy) in oldc.items():
            if on in name or name in on or on.replace('片区','') in name:
                d = math.hypot((x-ox)*101000*math.cos(math.radians(24.88)), (y-oy)*110574)
                print('校验1 %s ↔ 旧[%s] 质心距离 %.0f m' % (name, on, d))
                break
        else:
            print('校验1 %s：旧数据中无对应（新增组团）' % name)
except FileNotFoundError:
    print('（无旧文件备份，跳过校验1）')

# ---------- 校验 2：20 起点(GCJ→WGS84) 点面包含归属 ----------
from shapely.geometry import Point, shape
s = json.load(io.open(SUMMARY, encoding='utf-8'))
polys = []
for f in feats:
    g2 = shape(f['geometry']); g2 = g2 if g2.geom_type != 'MultiPolygon' else g2.geoms[0]
    polys.append((f['properties']['NAME'], g2))
for o in s['origins']:
    wlng, wlat = gcj2wgs(o['lon'], o['lat'])
    inside = [nm for nm, pg in polys if pg.contains(Point(wlng, wlat))]
    hit = inside[0] if inside else None
    exp = o['group'].replace('组团', '').replace('片区', '')
    tag = 'OK' if hit and (hit in exp or exp in hit) else ('NEW' if not hit else 'DIFF')
    print('校验2 fid%d %-14s 原[%s/%s] 落入[%s] %s' % (o['fid'], o['name'], o['community'], o['group'], hit or '(无)', tag))

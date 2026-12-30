# -*- coding: utf-8 -*-
"""直接调用数据库中已建好的三级等时圈图层 -> 网页 data/*.geojson

数据源（用户指定的权威库）：
    D:\\天枢杯\\矢量面新数据库\\天枢杯.gdb\\天枢杯.gdb
        Isochrone_Std3   青年 三级（FromBreak-ToBreak = 0-5 / 5-10 / 10-15，20 起点 × 3 = 60 面）
        Isochrone_Elder3 老年 三级（同上）
        Isochrone_Std15  青年 0-15 整体面（20）
        Isochrone_Elder15 老年 0-15 整体面（20）

要点：
1) gdb 里的三级等时圈是**环带**（band），不是累加实心盘。这里原样导出，
   不再做 union 累加——累加是以前为了画"实心盘"自己算的，现已废弃。
2) 坐标按 CGCS2000 3 度带、中央经线 102°E、假东 500000 投影反算到经纬度。
   .prj 里的 AUTHORITY 不可信（有的写成 EPSG:4528 = zone 40），必须显式指定 proj4。
3) 输出坐标值即高德底图所用的 GCJ-02 数值体系（起点经纬度来自高德，
   被当作经纬度投影生成等时圈），前端直接取用，不能再纠偏。
"""
import json
import os

import geopandas as gpd
from pyproj import CRS

GDB = r'D:\天枢杯\矢量面新数据库\天枢杯.gdb\天枢杯.gdb'
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')

# 本项目所有投影数据的真实定义
PROJ = CRS.from_proj4('+proj=tmerc +lat_0=0 +lon_0=102 +k=1 +x_0=500000 +y_0=0 '
                      '+ellps=GRS80 +units=m +no_defs')


def round_coords(o, nd=6):
    if isinstance(o, (list, tuple)):
        if o and isinstance(o[0], (int, float)):
            return [round(o[0], nd), round(o[1], nd)]
        return [round_coords(x, nd) for x in o]
    return o


def to_fc(gdf, props_fn):
    gdf = gdf[gdf.geometry.notna()].copy()
    feats = []
    for _, r in gdf.iterrows():
        gj = json.loads(gpd.GeoSeries([r.geometry]).to_json())['features'][0]['geometry']
        feats.append({
            'type': 'Feature',
            'properties': props_fn(r),
            'geometry': {'type': gj['type'], 'coordinates': round_coords(gj['coordinates'])}
            if gj['type'] == 'Polygon' else
            {'type': 'MultiPolygon', 'coordinates': round_coords(gj['coordinates'])}
        })
    return {'type': 'FeatureCollection', 'features': feats}


def load(name):
    g = gpd.read_file(GDB, layer=name)
    return g.set_crs(PROJ, allow_override=True).to_crs(4326)


def dump(fc, name):
    p = os.path.join(OUT, name)
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(fc, f, ensure_ascii=False, separators=(',', ':'))
    print('%-22s %3d features  %8.1f KB' % (name, len(fc['features']), os.path.getsize(p) / 1024))


# ---------- 三级等时圈（环带，原样导出） ----------
for src, dst in (('Isochrone_Std3', 'iso_std3.geojson'),
                 ('Isochrone_Elder3', 'iso_elder3.geojson')):
    g = load(src)
    # 先按等级排序，保证 5 / 10 / 15 顺序稳定
    g = g.sort_values(['FacilityID', 'ToBreak'])
    fc = to_fc(g, lambda r: {
        'fid': int(r['FacilityID']),
        'lvl': int(r['ToBreak']),
        'from': int(r['FromBreak']),
        'to': int(r['ToBreak']),
        'name': str(r['Name']) if r['Name'] else ''
    })
    dump(fc, dst)

# ---------- 15 分钟整体面（全部圈层开关用） ----------
for src, dst in (('Isochrone_Std15', 'iso_std15.geojson'),
                 ('Isochrone_Elder15', 'iso_elder15.geojson')):
    g = load(src)
    g = g.sort_values(['FacilityID'])
    fc = to_fc(g, lambda r: {
        'fid': int(r['FacilityID']),
        'lvl': int(r['ToBreak']),
        'name': str(r['Name']) if r['Name'] else ''
    })
    dump(fc, dst)

print('来源：', GDB)

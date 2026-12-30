# -*- coding: utf-8 -*-
"""将惠景园、中交·锦澜府的数字楼栋足迹写入 buildings.geojson，并重新打包 bundle.js。

坐标约定（关键，不可改）
--------------------
* summary.json 里 origins 的 lon/lat 是 GCJ-02（高德爬取）。
* buildings.geojson 现有要素为真实 WGS84，前端 map3d.js 统一 wgs2gcj 后叠加高德底图。
* 所以：米偏移 -> GCJ-02 经纬度 -> gcj2wgs -> 写入（前端 wgs2gcj 后精确落回原位）。

幂等：重跑会先清掉 src='reconstructed' 的旧要素。
"""
import io, json, math, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from export_footprints import rect_ring, gcj2wgs  # 复用坐标转换

DATA = r'E:/天枢杯/vibe-coding/data'
MPP_LAT = 110574.0
MPP_LON_PER_DEG = 101000.0

# ---- 惠景园：19 栋，长条板楼（橙棕坡屋顶），长轴约 -30°，6 层左右 ----
HJY = [
    (-7, 77.5, -30), (-55.5, 60, -26), (-125, 34, -38), (-195, 10, -30),
    (-108, -26.5, -22), (-14.5, -23, -22), (-167, -50, -22), (-76, -97, -22),
    (223.5, 49, -38), (169, 8, -26), (207.5, -64.5, -26), (95.5, -59, -22),
    (-131, -129.5, -38), (2, -168, -22),
    (167, -109, -34), (70.5, -123, -26), (25, -156, -22), (115, -154, -38),
]
HJY = dict(name='惠景园', fid=117, seeds=HJY, L=52.0, W=14.0, deg=-30.0, h=20)

# ---- 中交·锦澜府：21 栋，高层板楼（灰白平顶），长轴约 -6° ----
JLF = [
    (53, 146, -4), (7, 103, -6), (114, 96, -2), (-92, 92, -6), (-50, 82, -8),
    (36, 57, -4), (-100, 43, -6), (-57, 28, -4), (117, 36, -2),
    (-142, -14, -6), (-85, -14, -4), (7, -28, -6), (107, -28, -2),
    (-142, -57, -8), (-21, -64, -4), (57, -64, -6),
    (-192, -78, -6), (-92, -100, -4), (7, -107, -6), (100, -100, -2),
    (-78, -135, -6), (50, -149, -4),
]
JLF = dict(name='中交·锦澜府', fid=110, seeds=JLF, L=62.0, W=15.0, deg=-6.0, h=45)


def features_for(spec, origin):
    out = []
    for i, seed in enumerate(spec['seeds'], 1):
        cx, cy = seed[0], seed[1]
        deg = seed[2] if len(seed) > 2 else spec['deg']
        ring = rect_ring(origin['lat'], origin['lon'], cx, cy, spec['L'], spec['W'], deg)
        wring = []
        for lon, lat in ring:
            wlat, wlon = gcj2wgs(lat, lon)
            wring.append([round(wlon, 8), round(wlat, 8)])
        out.append({
            'type': 'Feature',
            'properties': {
                'building': 'apartments',
                'name': '%s%d栋' % (spec['name'], i),
                'kind': 'tower',
                'h': spec['h'],
                'src': 'reconstructed',
            },
            'geometry': {'type': 'Polygon', 'coordinates': [wring]},
        })
    return out


def main():
    bpath = os.path.join(DATA, 'buildings.geojson')
    b = json.load(io.open(bpath, encoding='utf-8'))
    before = len(b['features'])
    b['features'] = [f for f in b['features']
                     if (f.get('properties') or {}).get('src') != 'reconstructed']

    s = json.load(io.open(os.path.join(DATA, 'summary.json'), encoding='utf-8'))
    org = {o['fid']: o for o in s['origins']}

    added = []
    for spec in (HJY, JLF):
        fs = features_for(spec, org[spec['fid']])
        added += fs
        print('%s: %d 栋' % (spec['name'], len(fs)))
    b['features'] += added
    json.dump(b, io.open(bpath, 'w', encoding='utf-8'),
              ensure_ascii=False, separators=(',', ':'))
    print('buildings.geojson: %d -> %d 个要素' % (before, len(b['features'])))

    # 重新打包 bundle.js
    LAYERS = ['iso_std3', 'iso_elder3', 'iso_std15', 'iso_elder15',
              'origins', 'roads', 'facilities', 'areas', 'buildings', 'studyarea']
    out = {'summary': s, 'layers': {}}
    for name in LAYERS:
        out['layers'][name] = json.load(io.open(os.path.join(DATA, name + '.geojson'), encoding='utf-8'))
    js = 'window.APP_DATA=' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';'
    p = os.path.join(DATA, 'bundle.js')
    io.open(p, 'w', encoding='utf-8').write(js)
    print('bundle.js %.2f MB' % (os.path.getsize(p) / 1024 / 1024))


if __name__ == '__main__':
    main()

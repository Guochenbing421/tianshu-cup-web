# -*- coding: utf-8 -*-
"""把人工数字化的楼栋足迹导出为 GeoJSON，追加进 data/buildings.geojson。

坐标系约定（务必保持）
--------------------
* summary.json 里 origins 的 lon/lat 是 **GCJ-02**（高德爬取）。
* buildings.geojson 现有要素是 **真实 WGS84**，前端 map3d.js/app.js 会统一走
  wgs2gcj 纠偏后叠加到高德底图上。

因此这里必须把「相对起点的米偏移」先换算成 GCJ-02 经纬度，
再用 gcj2wgs 反解成 WGS84 写入，前端 wgs2gcj 后才会精确落回原处。
"""
import io, json, math, os

DATA = r'E:/天枢杯/vibe-coding/data'
MPP_LAT = 110574.0          # 该纬度 1° 纬度 ≈ m
MPP_LON_PER_DEG = 101000.0  # 该纬度 1° 经度 ≈ m

PI = math.pi
A = 6378245.0
EE = 0.00669342162296594323


def _tlat(x, y):
    r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += (20 * math.sin(6 * x * PI) + 20 * math.sin(2 * x * PI)) * 2 / 3
    r += (20 * math.sin(y * PI) + 40 * math.sin(y / 3 * PI)) * 2 / 3
    r += (160 * math.sin(y / 12 * PI) + 320 * math.sin(y * PI / 30)) * 2 / 3
    return r


def _tlng(x, y):
    r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += (20 * math.sin(6 * x * PI) + 20 * math.sin(2 * x * PI)) * 2 / 3
    r += (20 * math.sin(x * PI) + 40 * math.sin(x / 3 * PI)) * 2 / 3
    r += (150 * math.sin(x / 12 * PI) + 300 * math.sin(x / 30 * PI)) * 2 / 3
    return r


def wgs2gcj(lat, lng):
    dlat = _tlat(lng - 105.0, lat - 35.0)
    dlng = _tlng(lng - 105.0, lat - 35.0)
    rad = lat / 180.0 * PI
    magic = 1 - EE * math.sin(rad) ** 2
    sq = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((A * (1 - EE)) / (magic * sq) * PI)
    dlng = (dlng * 180.0) / (A / sq * math.cos(rad) * PI)
    return lat + dlat, lng + dlng


def gcj2wgs(lat, lng, iters=40):
    """迭代反解，误差 < 1e-10 度"""
    wlat, wlng = lat, lng
    for _ in range(iters):
        glat, glng = wgs2gcj(wlat, wlng)
        dlat = glat - lat
        dlng = glng - lng
        wlat -= dlat
        wlng -= dlng
        if abs(dlat) < 1e-11 and abs(dlng) < 1e-11:
            break
    return wlat, wlng


def meter_to_gcj(center_lat, center_lon, mx, my):
    """以小区起点（GCJ-02）为原点，东 mx / 北 my 米 -> GCJ-02 经纬度"""
    lat = center_lat + my / MPP_LAT
    lon = center_lon + mx / MPP_LON_PER_DEG
    return lat, lon


def rect_ring(center_lat, center_lon, cx, cy, L, W, deg):
    """旋转矩形 -> GCJ-02 闭合环"""
    th = math.radians(deg)
    ux, uy = math.cos(th), math.sin(th)
    vx, vy = -uy, ux
    ring = []
    for s1, s2 in ((1, 1), (-1, 1), (-1, -1), (1, -1), (1, 1)):
        mx = cx + s1 * L / 2 * ux + s2 * W / 2 * vx
        my = cy + s1 * L / 2 * uy + s2 * W / 2 * vy
        lat, lon = meter_to_gcj(center_lat, center_lon, mx, my)
        ring.append([round(lon, 7), round(lat, 7)])
    return ring


def build_features(origin, seeds, L, W, degs, h, label):
    """origin: summary.json 里的 {'lon','lat'}（GCJ-02）"""
    feats = []
    for i, (cx, cy) in enumerate(seeds):
        d = degs[i] if isinstance(degs, (list, tuple)) else degs
        ring = rect_ring(origin['lat'], origin['lon'], cx, cy, L, W, d)
        # GCJ -> WGS84（写入基准）
        wring = []
        for lon, lat in ring:
            wlat, wlon = gcj2wgs(lat, lon)
            wring.append([round(wlon, 8), round(wlat, 8)])
        feats.append({
            'type': 'Feature',
            'properties': {
                'building': 'apartments',
                'name': '%s%d栋' % (label, i + 1),
                'kind': 'tower',
                'h': h,
                'src': 'reconstructed',
            },
            'geometry': {'type': 'Polygon', 'coordinates': [wring]},
        })
    return feats


if __name__ == '__main__':
    from footprints import HJY, HJY_L, HJY_W, HJY_D
    S = json.load(io.open(os.path.join(DATA, 'summary.json'), encoding='utf-8'))
    org = {o['fid']: o for o in S['origins']}

    new = []
    new += build_features(org[117], HJY, HJY_L, HJY_W, HJY_D, 20, '惠景园')
    print('惠景园 %d 栋' % len(HJY))
    json.dump(new, io.open(r'D:/_wb_tmp/hjy_feats.json', 'w'), ensure_ascii=False)
    print('已写出 D:/_wb_tmp/hjy_feats.json（尚未并入 buildings.geojson）')

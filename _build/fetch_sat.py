# -*- coding: utf-8 -*-
"""下载高德卫星瓦片并拼接成小区级高清影像（GCJ-02 / Web Mercator）。

输出到 D:/_wb_tmp/sat/（纯英文路径），含：
  {name}.png        干净拼接图
  {name}_grid.png   叠加 50m 网格与比例尺标记的版本
  {name}.json       视窗的地理参考信息（左上角 GCJ-02 经纬度、m/px）
"""
import io, json, math, os, time
import requests
from PIL import Image, ImageDraw

OUT = r'D:/_wb_tmp/sat'
os.makedirs(OUT, exist_ok=True)
Z = 18
N = 2 ** Z
SUB = ['1', '2', '3', '4']

# 目标小区（GCJ-02，来自 summary.json origins，已是高德坐标）
TARGETS = {
    'huijingyuan': (102.812743, 24.877629),   # 惠景园
    'jinlanfu':    (102.809452, 24.879939),   # 中交·锦澜府
}
HALF_M = 400.0  # 视窗半边长（米）


def lonlat_to_px(lon, lat, z=Z):
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n * 256.0
    sin = math.sin(math.radians(lat))
    y = (0.5 - math.log((1 + sin) / (1 - sin)) / (4 * math.pi)) * n * 256.0
    return x, y


def px_to_lonlat(px, py, z=Z):
    n = 2 ** z
    lon = px / (n * 256.0) * 360.0 - 180.0
    ynorm = py / (n * 256.0)
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * ynorm))))
    return lon, lat


def fetch(x, y, z):
    for sub in SUB:
        url = 'https://webst0%s.is.autonavi.com/appmaptile?style=6&x=%d&y=%d&z=%d' % (sub, x, y, z)
        try:
            r = requests.get(url, timeout=20, headers={'User-Agent': 'Mozilla/5.0'})
            if r.status_code == 200 and len(r.content) > 1000:
                return Image.open(io.BytesIO(r.content)).convert('RGB')
        except Exception:
            pass
        time.sleep(0.15)
    return None


for name, (lon, lat) in TARGETS.items():
    cx, cy = lonlat_to_px(lon, lat)
    mpp = 156543.03392 * math.cos(math.radians(lat)) / (2 ** Z)  # m per pixel
    half_px = HALF_M / mpp
    left, top = cx - half_px, cy - half_px
    right, bottom = cx + half_px, cy + half_px
    tx0, ty0 = int(left // 256), int(top // 256)
    tx1, ty1 = int(right // 256), int(bottom // 256)
    W = (tx1 - tx0 + 1) * 256
    H = (ty1 - ty0 + 1) * 256
    canvas = Image.new('RGB', (W, H), (20, 20, 20))
    ok = fail = 0
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            im = fetch(tx, ty, Z)
            if im is None:
                fail += 1
                continue
            canvas.paste(im, ((tx - tx0) * 256, (ty - ty0) * 256))
            ok += 1
    # 裁到视窗
    off_x = left - tx0 * 256
    off_y = top - ty0 * 256
    crop = canvas.crop((int(off_x), int(off_y), int(off_x + 2 * half_px), int(off_y + 2 * half_px)))
    crop.save(os.path.join(OUT, name + '.png'))

    # 网格版：每 50m 一条
    g = crop.copy()
    d = ImageDraw.Draw(g)
    step = 50.0 / mpp
    n = int(2 * half_px // step)
    for i in range(n + 1):
        p = i * step
        c = (255, 60, 60) if i % 2 == 0 else (255, 200, 80)
        d.line([(p, 0), (p, g.height)], fill=c, width=1)
        d.line([(0, p), (g.width, p)], fill=c, width=1)
    d.ellipse([half_px - 4, half_px - 4, half_px + 4, half_px + 4], outline=(0, 255, 255), width=2)
    g.save(os.path.join(OUT, name + '_grid.png'))

    meta = {
        'name': name, 'center_gcj': [lon, lat], 'zoom': Z,
        'mpp': mpp, 'half_m': HALF_M,
        'top_left_gcj': list(px_to_lonlat(left, top)),
        'px_per_deg_lon': (2 ** Z) * 256.0 / 360.0,
    }
    json.dump(meta, io.open(os.path.join(OUT, name + '.json'), 'w'), ensure_ascii=False, indent=1)
    print('%s: %dx%d tile ok=%d fail=%d mpp=%.4f' % (name, crop.width, crop.height, ok, fail, mpp))

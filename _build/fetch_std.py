# -*- coding: utf-8 -*-
"""下载高德标准底图（矢量栅格），用于建筑轮廓提取：建筑为浅灰色块，边界干净。"""
import io, json, math, os, time
import requests
from PIL import Image

OUT = r'D:/_wb_tmp/sat'
Z = 18
SUB = ['1', '2', '3', '4']
TARGETS = {
    'huijingyuan': (102.812743, 24.877629),
    'jinlanfu':    (102.809452, 24.879939),
}
HALF_M = 400.0


def lonlat_to_px(lon, lat, z=Z):
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n * 256.0
    sin = math.sin(math.radians(lat))
    y = (0.5 - math.log((1 + sin) / (1 - sin)) / (4 * math.pi)) * n * 256.0
    return x, y


def fetch(x, y, z, style):
    for sub in SUB:
        url = 'https://webrd0%s.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=%d&x=%d&y=%d&z=%d' % (sub, style, x, y, z)
        try:
            r = requests.get(url, timeout=20, headers={'User-Agent': 'Mozilla/5.0'})
            if r.status_code == 200 and len(r.content) > 500:
                return Image.open(io.BytesIO(r.content)).convert('RGB')
        except Exception:
            pass
        time.sleep(0.15)
    return None


for name, (lon, lat) in TARGETS.items():
    cx, cy = lonlat_to_px(lon, lat)
    mpp = 156543.03392 * math.cos(math.radians(lat)) / (2 ** Z)
    half_px = HALF_M / mpp
    left, top = cx - half_px, cy - half_px
    tx0, ty0 = int(left // 256), int(top // 256)
    tx1, ty1 = int((left + 2 * half_px) // 256), int((top + 2 * half_px) // 256)
    W, H = (tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256
    canvas = Image.new('RGB', (W, H), (240, 240, 240))
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            im = fetch(tx, ty, Z, 8)
            if im is not None:
                canvas.paste(im, ((tx - tx0) * 256, (ty - ty0) * 256))
    crop = canvas.crop((int(left - tx0 * 256), int(top - ty0 * 256),
                        int(left - tx0 * 256 + 2 * half_px), int(top - ty0 * 256 + 2 * half_px)))
    crop.save(os.path.join(OUT, name + '_std.png'))
    print(name, crop.size, 'mpp=%.4f' % mpp)

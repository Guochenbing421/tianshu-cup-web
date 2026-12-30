# -*- coding: utf-8 -*-
"""锦澜府楼栋：规则网格骨架（行列与影像一致）+ 局部对比度吸附 + 相对阈值筛选。

锦澜府为行列式高层住宅，楼栋长轴接近东西向（约 -6°），
网格参数由卫星影像读出：行距约 50m、列距约 58m。
"""
import json, math, os
import cv2
import numpy as np

OUT = r'D:/_wb_tmp/sat'
MPP = 0.5418
N = 2 ** 18

L, W, DEG = 38.0, 13.0, -6.0
# 网格骨架（相对起点，东/北 米）
MX0, MX1, DX = -192, 168, 58.0
MY0, MY1, DY = 182, -168, 50.0
RANGE = (-215, 190, -190, 200)   # 允许的楼群范围


def center_px(name):
    md = json.load(open(os.path.join(OUT, name + '.json')))
    lon, lat = md['center_gcj']
    tl = md['top_left_gcj']
    def f(lo, la):
        x = (lo + 180.0) / 360.0 * N * 256.0
        s = math.sin(math.radians(la))
        y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * N * 256.0
        return x, y
    ax, ay = f(lon, lat)
    bx, by = f(tl[0], tl[1])
    return ax - bx, ay - by


class Field:
    def __init__(self, name, roi=230):
        img = cv2.imread(os.path.join(OUT, name + '.png'))
        self.cx, self.cy = center_px(name)
        self.r = int(roi / MPP)
        self.x0 = int(self.cx - self.r)
        self.y0 = int(self.cy - self.r)
        self.patch = img[self.y0:self.y0 + 2 * self.r, self.x0:self.x0 + 2 * self.r]
        lab = cv2.cvtColor(self.patch, cv2.COLOR_BGR2LAB)
        Lc = lab[:, :, 0].astype(np.float32)
        ac = lab[:, :, 1].astype(np.float32)
        resp = np.clip((Lc - 118.0) / 55.0, 0, 1.6) * np.clip((5.0 - np.abs(ac - 128.0)) / 5.0, 0, 1.2)
        resp[Lc < 110] = 0
        resp[ac < 124] *= 0.15
        self.resp = resp

    def _m(self, mx, my, k):
        px = self.r + mx / MPP
        py = self.r - my / MPP
        box = cv2.boxPoints(((px, py), (L / MPP * k, W / MPP * k), -DEG))
        m = np.zeros(self.resp.shape, np.uint8)
        cv2.fillPoly(m, [box.astype(np.int32)], 255)
        return m > 0

    def contrast(self, mx, my):
        inn = self.resp[self._m(mx, my, 0.85)]
        outm = self._m(mx, my, 2.2) & ~self._m(mx, my, 1.05)
        out = self.resp[outm]
        if inn.size < 40 or out.size < 40:
            return -1e9
        mi, mo = float(inn.mean()), float(out.mean())
        return mi - mo + 0.2 * mi

    def snap(self, mx, my, rad=14.0):
        best = (self.contrast(mx, my), mx, my)
        for ddx in np.arange(-rad, rad + 1e-6, 2.0):
            for ddy in np.arange(-rad, rad + 1e-6, 2.0):
                nx, ny = mx + ddx, my + ddy
                if not (RANGE[0] <= nx <= RANGE[1] and RANGE[2] <= ny <= RANGE[3]):
                    continue
                c = self.contrast(nx, ny)
                if c > best[0]:
                    best = (c, nx, ny)
        return best


def main():
    f = Field('jinlanfu')
    cand = []
    my = MY0
    while my >= MY1 - 1e-6:
        mx = MX0
        while mx <= MX1 + 1e-6:
            c, sx, sy = f.snap(mx, my)
            cand.append((c, sx, sy))
            mx += DX
        my -= DY
    cand.sort(key=lambda t: -t[0])
    scores = [c[0] for c in cand]
    thr = 0.45   # 绝对阈值（经分布观察，0.45 以上为真实屋顶响应）
    keep = []
    for c, mx, my in cand:
        if c < thr or c < 0.25:
            continue
        if any(math.hypot(mx - k[1], my - k[2]) < 26 for k in keep):
            continue
        keep.append((c, mx, my))
    keep.sort(key=lambda t: (-t[2], t[1]))
    print('网格 %d 个 -> 保留 %d 栋 (阈值 %.2f)' % (len(cand), len(keep), thr))

    items = []
    vis = f.patch.copy()
    lab = cv2.cvtColor(vis, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.6, tileGridSize=(8, 8)).apply(l)
    vis = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
    for i, (c, mx, my) in enumerate(keep, 1):
        items.append(dict(id=i, cx=round(mx, 1), cy=round(my, 1), L=L, W=W, deg=DEG, score=round(c, 3)))
        px = f.r + mx / MPP
        py = f.r - my / MPP
        box = cv2.boxPoints(((px, py), (L / MPP, W / MPP), -DEG))
        cv2.polylines(vis, [box.astype(np.int32)], True, (0, 255, 255), 2)
        cv2.putText(vis, str(i), (int(px) - 7, int(py) + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(vis, str(i), (int(px) - 7, int(py) + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 255, 255), 1, cv2.LINE_AA)
        print('  #%2d (%7.1f,%7.1f) c=%.3f' % (i, mx, my, c))
    vis = cv2.resize(vis, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_LANCZOS4)
    cv2.imwrite(os.path.join(OUT, 'jinlanfu_v3.png'), vis)
    json.dump(items, open(os.path.join(OUT, 'jinlanfu_v3.json'), 'w'), indent=1)
    print('saved jinlanfu_v3.png')


if __name__ == '__main__':
    main()

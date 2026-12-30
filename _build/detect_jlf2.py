# -*- coding: utf-8 -*-
"""锦澜府楼栋定位 v2：响应图卷积 + NMS + 框内外对比度精修 + 范围约束。

楼栋为灰白平顶高层，长轴接近东西向（略偏），长约 36–42m、宽约 12–14m。
"""
import json, math, os
import cv2
import numpy as np

OUT = r'D:/_wb_tmp/sat'
MPP = 0.5418
N = 2 ** 18

# 小区楼群范围（相对起点，东/北 米）——限制在此矩形内取楼
BOX = (-225, 190, -190, 205)   # mx_min, mx_max, my_min, my_max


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


def rot_kernel(Lm, Wm, deg, shrink=0.88):
    lp, wp = Lm / MPP * shrink, Wm / MPP * shrink
    size = int(max(lp, wp)) + 3
    if size % 2 == 0:
        size += 1
    k = np.zeros((size, size), np.float32)
    box = cv2.boxPoints(((size / 2 - 0.5, size / 2 - 0.5), (lp, wp), deg))
    cv2.fillPoly(k, [box.astype(np.int32)], 1.0)
    return k / k.sum()


class Field:
    def __init__(self, name, roi):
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

    def mask(self, mx, my, Lm, Wm, deg, k=1.0):
        px = self.r + mx / MPP
        py = self.r - my / MPP
        box = cv2.boxPoints(((px, py), (Lm / MPP * k, Wm / MPP * k), -deg))
        m = np.zeros(self.resp.shape, np.uint8)
        cv2.fillPoly(m, [box.astype(np.int32)], 255)
        return m > 0

    def contrast(self, mx, my, Lm, Wm, deg):
        inn = self.resp[self.mask(mx, my, Lm, Wm, deg, 0.85)]
        out = self.resp[self.mask(mx, my, Lm, Wm, deg, 2.1) & ~self.mask(mx, my, Lm, Wm, deg, 1.05)]
        if inn.size < 40 or out.size < 40:
            return -1e9
        mi, mo = float(inn.mean()), float(out.mean())
        return mi - mo + 0.25 * mi


def main():
    name = 'jinlanfu'
    L, W = 38.0, 13.0
    degs = [-18, -12, -6, 0, 6]
    f = Field(name, 215)

    best = np.full(f.resp.shape, -1e9, np.float32)
    bestdeg = np.zeros(f.resp.shape, np.float32)
    for d in degs:
        s = cv2.filter2D(f.resp, -1, rot_kernel(L, W, -d))
        m = s > best
        best[m] = s[m]
        bestdeg[m] = d

    # 范围约束
    mxs = (np.arange(f.resp.shape[1]) - f.r) * MPP
    mys = -((np.arange(f.resp.shape[0]) - f.r) * MPP)
    valid = np.zeros(f.resp.shape, bool)
    xi = (mxs >= BOX[0]) & (mxs <= BOX[1])
    yi = (mys >= BOX[2]) & (mys <= BOX[3])
    valid[np.ix_(yi, xi)] = True
    best[~valid] = -1e9

    work = best.copy()
    peaks = []
    md = int(24 / MPP)
    for _ in range(120):
        idx = int(np.argmax(work))
        py, px = divmod(idx, work.shape[1])
        v = float(work[py, px])
        if v < 0.42:
            break
        peaks.append((px, py, v, float(bestdeg[py, px])))
        work[max(0, py - md):py + md, max(0, px - md):px + md] = -1e9

    # 对比度精修 + 二次筛选
    res = []
    for px, py, v, d in peaks:
        mx, my = (px - f.r) * MPP, -(py - f.r) * MPP
        bb = (f.contrast(mx, my, L, W, d), mx, my, d)
        for ddx in np.arange(-8, 8.01, 2.0):
            for ddy in np.arange(-8, 8.01, 2.0):
                c = f.contrast(mx + ddx, my + ddy, L, W, d)
                if c > bb[0]:
                    bb = (c, mx + ddx, my + ddy, d)
        for dl, dw, dd in ((4, 1.5, 0), (-4, -1.5, 0), (0, 0, 6), (0, 0, -6), (0, 2.5, 0)):
            c = f.contrast(bb[1], bb[2], L + dl, W + dw, d + dd)
            if c > bb[0]:
                bb = (c, bb[1], bb[2], d + dd)
        res.append(bb)

    res.sort(key=lambda t: -t[0])
    # 按分数截断 + 空间去重
    keep = []
    for c, mx, my, d in res:
        if c < 0.30:
            continue
        if any(math.hypot(mx - k[1], my - k[2]) < 24 for k in keep):
            continue
        keep.append((c, mx, my, d))

    keep.sort(key=lambda t: (-t[2], t[1]))
    print('保留 %d 栋' % len(keep))
    items = []
    vis = f.patch.copy()
    lab = cv2.cvtColor(vis, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.6, tileGridSize=(8, 8)).apply(l)
    vis = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
    for i, (c, mx, my, d) in enumerate(keep, 1):
        items.append(dict(id=i, cx=round(mx, 1), cy=round(my, 1), deg=round(d, 1), score=round(c, 3)))
        px = f.r + mx / MPP
        py = f.r - my / MPP
        box = cv2.boxPoints(((px, py), (L / MPP, W / MPP), -d))
        cv2.polylines(vis, [box.astype(np.int32)], True, (0, 255, 255), 2)
        cv2.putText(vis, str(i), (int(px) - 7, int(py) + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(vis, str(i), (int(px) - 7, int(py) + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 255, 255), 1, cv2.LINE_AA)
        print('  #%2d (%7.1f,%7.1f) deg=%5.1f c=%.3f' % (i, mx, my, d, c))
    vis = cv2.resize(vis, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_LANCZOS4)
    cv2.imwrite(os.path.join(OUT, 'jinlanfu_v2.png'), vis)
    json.dump(items, open(os.path.join(OUT, 'jinlanfu_v2.json'), 'w'), indent=1)
    print('saved jinlanfu_v2.png')


if __name__ == '__main__':
    main()

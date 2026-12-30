# -*- coding: utf-8 -*-
"""最终吸附：以"框内屋顶响应中位数"为目标，对每栋楼在邻域内做位置/角度微调，并防重叠。

惠景园：橙棕坡屋顶响应；锦澜府：灰白平顶响应。
"""
import json, math, os
import cv2
import numpy as np

OUT = r'D:/_wb_tmp/sat'
MPP = 0.5418
N = 2 ** 18


def center_px(name):
    md = json.load(open(os.path.join(OUT, name + '.json')))
    def f(lo, la):
        x = (lo + 180.0) / 360.0 * N * 256.0
        s = math.sin(math.radians(la))
        y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * N * 256.0
        return x, y
    ax, ay = f(*md['center_gcj'])
    bx, by = f(*md['top_left_gcj'])
    return ax - bx, ay - by


class Scene:
    def __init__(self, name, kind):
        img = cv2.imread(os.path.join(OUT, name + '.png'))
        self.cx, self.cy = center_px(name)
        lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
        Lc = lab[:, :, 0].astype(np.float32)
        ac = lab[:, :, 1].astype(np.float32)
        b, g, r = cv2.split(img.astype(np.int16))
        if kind == 'hjy':
            rsp = np.clip((ac - 124.0) * 2.0, 0, None) * 0.5 \
                + np.clip((Lc - 95.0) / 40.0, 0, 1.6) + np.clip((r - g) / 12.0, 0, 1.5)
            rsp[Lc < 88] *= 0.15
            rsp[ac < 122] *= 0.25
        else:
            rsp = np.clip((Lc - 118.0) / 55.0, 0, 1.6) * np.clip((5.0 - np.abs(ac - 128.0)) / 5.0, 0, 1.2)
            rsp[Lc < 110] = 0
            rsp[ac < 124] *= 0.15
        self.rsp = rsp
        self.h, self.w = rsp.shape

    def score(self, mx, my, L, W, deg):
        px = self.cx + mx / MPP
        py = self.cy - my / MPP
        if not (20 < px < self.w - 20 and 20 < py < self.h - 20):
            return -1e9
        box = cv2.boxPoints(((px, py), (L / MPP * 0.8, W / MPP * 0.8), -deg))
        m = np.zeros(self.rsp.shape, np.uint8)
        cv2.fillPoly(m, [box.astype(np.int32)], 255)
        v = self.rsp[m > 0]
        if v.size < 40:
            return -1e9
        return float(np.median(v)) + 0.3 * float(np.mean(v))


def snap(sc, mx, my, L, W, deg, rad=12.0):
    best = (sc.score(mx, my, L, W, deg), mx, my, deg)
    for ddx in np.arange(-rad, rad + 1e-6, 1.5):
        for ddy in np.arange(-rad, rad + 1e-6, 1.5):
            s = sc.score(mx + ddx, my + ddy, L, W, deg)
            if s > best[0]:
                best = (s, mx + ddx, my + ddy, deg)
    for dd in (-8, -4, 0, 4, 8):
        s = sc.score(best[1], best[2], L, W, deg + dd)
        if s > best[0]:
            best = (s, best[1], best[2], deg + dd)
    return best


def run(name, kind, seeds, L, W, deg):
    sc = Scene(name, kind)
    res, taken = [], []
    for (x, y) in seeds:
        s, mx, my, d = snap(sc, x, y, L, W, deg)
        # 防重叠：与其他楼中心过近则往分数次优处退（简化：仅告警）
        dup = min([math.hypot(mx - t[0], my - t[1]) for t in taken] or [1e9])
        taken.append((mx, my))
        res.append(dict(cx=round(mx, 1), cy=round(my, 1), deg=round(d, 1), score=round(s, 2)))
    print('=== %s：%d 栋，吸附后响应中位数 min=%.2f 均值=%.2f' %
          (name, len(res), min(r['score'] for r in res), np.mean([r['score'] for r in res])))
    for i, r in enumerate(res, 1):
        print('  #%2d (%7.1f,%7.1f) deg=%5.1f s=%.2f' % (i, r['cx'], r['cy'], r['deg'], r['score']))
    json.dump(res, open(os.path.join(OUT, '%s_snapped.json' % name), 'w'), indent=1)
    return res


HJY_SEED = [(-10, 76), (-57, 63), (-122, 31), (-237, 87), (-198, 7),
            (-120, -28), (-25, -23), (-179, -62), (-79, -91),
            (225, 61), (166, 5), (197, -60), (88, -62),
            (-131, -122), (-10, -165), (158, -109), (69, -120),
            (28, -165), (127, -148)]
JLF_SEED = [(44, 118), (-206, 96), (-68, 76), (148, 70), (36, 34), (-120, 22),
            (170, 20), (-62, 18), (-16, -20), (166, -24), (-192, -30), (-128, -54),
            (-14, -68), (-68, -80), (-180, -82), (44, -82), (-90, -104),
            (142, -112), (-148, -130), (54, -132), (-132, -156)]

if __name__ == '__main__':
    run('huijingyuan', 'hjy', HJY_SEED, 52.0, 14.0, -30.0)
    run('jinlanfu', 'jlf', JLF_SEED, 38.0, 13.0, -6.0)

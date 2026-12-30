# -*- coding: utf-8 -*-
"""楼栋矩形精调：在初版位置附近搜索，使框内"橙棕度"(R-G) 最大化。

楼栋参数：cx, cy（东/北，米）、L（长轴米）、W（短轴米）、deg（长轴方位角，自正东逆时针）
"""
import json, math, os
import cv2
import numpy as np

OUT = r'D:/_wb_tmp/sat'
N = 2 ** 18
MPP = 0.5418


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


class Scene:
    def __init__(self, name, roi=280):
        img = cv2.imread(os.path.join(OUT, name + '.png'))
        self.cx, self.cy = center_px(name)
        self.r = int(roi / MPP)
        x0, y0 = int(self.cx - self.r), int(self.cy - self.r)
        self.sub = img[y0:y0 + 2 * self.r, x0:x0 + 2 * self.r].astype(np.int16)
        b, g, rr = cv2.split(self.sub)
        self.rg = (rr - g).astype(np.float32)   # 橙棕度
        lab = cv2.cvtColor(img[y0:y0 + 2 * self.r, x0:x0 + 2 * self.r], cv2.COLOR_BGR2LAB)
        self.L = lab[:, :, 0].astype(np.float32)
        self.name = name

    def to_px(self, mx, my):
        return self.r + mx / MPP, self.r - my / MPP

    def score(self, cx, cy, Lm, Wm, deg):
        px, py = self.to_px(cx, cy)
        long_px, short_px = Lm / MPP, Wm / MPP
        th = -math.radians(deg)  # 图像 y 向下
        rect = ((px, py), (long_px, short_px), math.degrees(th))
        box = cv2.boxPoints(rect)
        mask = np.zeros(self.rg.shape, np.uint8)
        cv2.fillPoly(mask, [box.astype(np.int32)], 255)
        # 内缩一圈，避开框外的阴影/绿化
        box2 = cv2.boxPoints(((px, py), (long_px * 0.8, short_px * 0.7), math.degrees(th)))
        m2 = np.zeros(self.rg.shape, np.uint8)
        cv2.fillPoly(m2, [box2.astype(np.int32)], 255)
        idx = m2 > 0
        if idx.sum() < 50:
            return -1e9
        return float(self.rg[idx].mean() + 0.08 * self.L[idx].mean())

    def refine(self, cx, cy, Lm, Wm, deg, rad=18.0, step=2.0):
        best = (-1e9, cx, cy, Lm, Wm, deg)
        for ddx in np.arange(-rad, rad + 1e-6, step):
            for ddy in np.arange(-rad, rad + 1e-6, step):
                s = self.score(cx + ddx, cy + ddy, Lm, Wm, deg)
                if s > best[0]:
                    best = (s, cx + ddx, cy + ddy, Lm, Wm, deg)
        # 再细搜尺寸与角度
        _, bcx, bcy, bL, bW, bdeg = best
        for dL in (-8, -4, 0, 4, 8):
            for dW in (-3, -1.5, 0, 1.5, 3):
                for dd in (-8, -4, 0, 4, 8):
                    s = self.score(bcx, bcy, bL + dL, bW + dW, bdeg + dd)
                    if s > best[0]:
                        best = (s, bcx, bcy, bL + dL, bW + dW, bdeg + dd)
        return best


def rect_pts(cx, cy, L, W, deg):
    th = math.radians(deg)
    ux, uy = math.cos(th), math.sin(th)
    vx, vy = -uy, ux
    return [(cx + s1 * L / 2 * ux + s2 * W / 2 * vx, cy + s1 * L / 2 * uy + s2 * W / 2 * vy)
            for s1, s2 in ((1, 1), (-1, 1), (-1, -1), (1, -1))]


def run(name, seeds, L0, W0, D0, tag):
    sc = Scene(name)
    out = []
    for i, (x, y) in enumerate(seeds):
        s, cx, cy, Lm, Wm, deg = sc.refine(x, y, L0, W0, D0)
        out.append(dict(id=i + 1, cx=round(cx, 1), cy=round(cy, 1),
                        L=round(Lm, 1), W=round(Wm, 1), deg=round(deg, 1), score=round(s, 2)))
        print('  #%d seed(%6.1f,%6.1f) -> (%6.1f,%6.1f) L=%4.1f W=%4.1f deg=%5.1f score=%.1f'
              % (i + 1, x, y, cx, cy, Lm, Wm, deg, s))
    json.dump(out, open(os.path.join(OUT, '%s_refined.json' % name), 'w'), indent=1)
    # 叠图
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    r = sc.r
    sub = img[int(sc.cy - r):int(sc.cy + r), int(sc.cx - r):int(sc.cx + r)].copy()
    lab = cv2.cvtColor(sub, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.6, tileGridSize=(8, 8)).apply(l)
    sub = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
    for it in out:
        pts = rect_pts(it['cx'], it['cy'], it['L'], it['W'], it['deg'])
        pxy = np.array([[int(sc.to_px(mx, my)[0]), int(sc.to_px(mx, my)[1])] for mx, my in pts], np.int32)
        cv2.polylines(sub, [pxy], True, (0, 255, 255), 2)
        c = pxy.mean(axis=0).astype(int)
        cv2.putText(sub, str(it['id']), (c[0] - 6, c[1] + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(sub, str(it['id']), (c[0] - 6, c[1] + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 255, 255), 1, cv2.LINE_AA)
    sub = cv2.resize(sub, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_LANCZOS4)
    cv2.imwrite(os.path.join(OUT, '%s_%s.png' % (name, tag)), sub)
    print('%s: %d 栋 -> %s_%s.png' % (name, len(out), name, tag))


HJY_SEED = [
    (-32, 2), (-132, 7.5), (-68.5, 41.5), (-22, 63),
    (150, 16), (186, 27),
    (-227, -33), (-138, -25), (-110, -44), (-144, -53),
    (102, -63), (206, -66), (156, -111), (66, -120),
    (102, -129), (30, -156), (138, -149),
]

if __name__ == '__main__':
    print('惠景园精调：')
    run('huijingyuan', HJY_SEED, 50, 13.5, -30, 'fit')

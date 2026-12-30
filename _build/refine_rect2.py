# -*- coding: utf-8 -*-
"""楼栋矩形精调 v2：用 LAB 的 a 通道（橙棕 vs 绿）+ L 亮度做"屋顶响应"，
在初版位置附近联合优化 位置/长/宽/角，并加入互斥约束防止多框聚到同一栋楼。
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
    def __init__(self, name, roi=290):
        self.name = name
        img = cv2.imread(os.path.join(OUT, name + '.png'))
        self.cx, self.cy = center_px(name)
        self.r = int(roi / MPP)
        x0, y0 = int(self.cx - self.r), int(self.cy - self.r)
        patch = img[y0:y0 + 2 * self.r, x0:x0 + 2 * self.r]
        self.patch = patch
        lab = cv2.cvtColor(patch, cv2.COLOR_BGR2LAB)
        b, g, rr = cv2.split(patch.astype(np.int16))
        L = lab[:, :, 0].astype(np.float32)
        a = lab[:, :, 1].astype(np.float32)
        rgm = (rr - g).astype(np.float32)
        # 屋顶响应：橙棕(a 高) + 够亮(排除阴影) + R>G
        self.resp = np.clip((a - 124.0) * 2.0, 0, None) * 0.5 \
                  + np.clip((L - 95.0) / 40.0, 0, 1.6) \
                  + np.clip(rgm / 12.0, 0, 1.5)
        self.resp[(L < 88)] *= 0.15          # 阴影压掉
        self.resp[(a < 122)] *= 0.25         # 绿化压掉
        self.resp = self.resp.astype(np.float32)

    def to_px(self, mx, my):
        return self.r + mx / MPP, self.r - my / MPP

    def _mask(self, cx, cy, Lm, Wm, deg, shrink=1.0):
        px, py = self.to_px(cx, cy)
        rect = ((px, py), (Lm / MPP * shrink, Wm / MPP * shrink), deg)
        box = cv2.boxPoints(rect)
        m = np.zeros(self.resp.shape, np.uint8)
        cv2.fillPoly(m, [box.astype(np.int32)], 255)
        return m > 0

    def score(self, cx, cy, Lm, Wm, deg):
        idx = self._mask(cx, cy, Lm, Wm, deg, 0.82)
        if idx.sum() < 60:
            return -1e9
        v = self.resp[idx]
        # 用中位数（对框内少量阴影不敏感）
        return float(np.median(v)) * 1.0 + float(np.mean(v)) * 0.5


def refine(sc, cx, cy, L, W, deg, taken, rad=16.0):
    best = (-1e9, cx, cy, L, W, deg)
    for ddx in np.arange(-rad, rad + 1e-6, 2.0):
        for ddy in np.arange(-rad, rad + 1e-6, 2.0):
            s = sc.score(cx + ddx, cy + ddy, L, W, deg)
            if s > best[0]:
                best = (s, cx + ddx, cy + ddy, L, W, deg)
    _, bcx, bcy, bL, bW, bdeg = best
    # 尺寸+角度精搜
    for dL in (-6, -3, 0, 3, 6, 9):
        for dW in (-2.5, 0, 2.5, 4.5):
            for dd in (-10, -6, -3, 0, 3, 6, 10):
                s = sc.score(bcx, bcy, bL + dL, bW + dW, bdeg + dd)
                if s > best[0]:
                    best = (s, bcx, bcy, bL + dL, bW + dW, bdeg + dd)
    # 互斥：太靠近已确定的楼则降权（不移动，仅标记）
    s, bcx, bcy, bL, bW, bdeg = best
    for (tx, ty) in taken:
        if math.hypot(bcx - tx, bcy - ty) < 25:
            s -= 100
            break
    return s, bcx, bcy, bL, bW, bdeg


def rect_pts(cx, cy, L, W, deg):
    th = math.radians(deg)
    ux, uy = math.cos(th), math.sin(th)
    vx, vy = -uy, ux
    return [(cx + s1 * L / 2 * ux + s2 * W / 2 * vx, cy + s1 * L / 2 * uy + s2 * W / 2 * vy)
            for s1, s2 in ((1, 1), (-1, 1), (-1, -1), (1, -1))]


def run(name, seeds, L0, W0, D0, tag):
    sc = Scene(name)
    out, taken = [], []
    for i, (x, y) in enumerate(seeds):
        s, cx, cy, L, W, deg = refine(sc, x, y, L0, W0, D0, taken)
        taken.append((cx, cy))
        out.append(dict(id=i + 1, cx=round(cx, 1), cy=round(cy, 1),
                        L=round(L, 1), W=round(W, 1), deg=round(deg, 1), score=round(s, 1)))
        flag = '  <-- 近似重复' if s < -50 else ''
        print('  #%2d (%6.1f,%6.1f) L=%4.1f W=%4.1f deg=%5.1f s=%.1f%s'
              % (i + 1, cx, cy, L, W, deg, s, flag))
    json.dump(out, open(os.path.join(OUT, '%s_refined.json' % name), 'w'), indent=1)

    sub = sc.patch.copy()
    lab = cv2.cvtColor(sub, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.6, tileGridSize=(8, 8)).apply(l)
    sub = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
    for it in out:
        pts = rect_pts(it['cx'], it['cy'], it['L'], it['W'], it['deg'])
        pxy = np.array([[int(sc.to_px(mx, my)[0]), int(sc.to_px(mx, my)[1])] for mx, my in pts], np.int32)
        col = (0, 255, 255) if it['score'] > -50 else (0, 0, 255)
        cv2.polylines(sub, [pxy], True, col, 2)
        c = pxy.mean(axis=0).astype(int)
        cv2.putText(sub, str(it['id']), (c[0] - 6, c[1] + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(sub, str(it['id']), (c[0] - 6, c[1] + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, col, 1, cv2.LINE_AA)
    sub = cv2.resize(sub, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_LANCZOS4)
    cv2.imwrite(os.path.join(OUT, '%s_%s.png' % (name, tag)), sub)
    print('%s: %d -> %s_%s.png' % (name, len(out), name, tag))


HJY_SEED = [
    (-32, 2), (-132, 7.5), (-68.5, 41.5), (-22, 63),
    (150, 16), (186, 27),
    (-227, -33), (-138, -25), (-110, -44), (-144, -53),
    (102, -63), (206, -66), (156, -111), (66, -120),
    (102, -129), (30, -156), (138, -149),
]

if __name__ == '__main__':
    print('惠景园精调 v2：')
    run('huijingyuan', HJY_SEED, 50, 13.5, -30, 'fit2')

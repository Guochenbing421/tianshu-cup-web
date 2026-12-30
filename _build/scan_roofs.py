# -*- coding: utf-8 -*-
"""全自动楼栋定位：旋转矩形核卷积"屋顶响应图" -> 跨角度取最大 -> NMS 提取峰值。

不依赖任何人工初始读数。输出楼栋列表 + 标注图。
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


def rot_kernel(Lm, Wm, deg, shrink=0.8):
    lp, wp = Lm / MPP * shrink, Wm / MPP * shrink
    size = int(max(lp, wp)) + 3
    if size % 2 == 0:
        size += 1
    k = np.zeros((size, size), np.float32)
    box = cv2.boxPoints(((size / 2 - 0.5, size / 2 - 0.5), (lp, wp), deg))
    cv2.fillPoly(k, [box.astype(np.int32)], 1.0)
    s = k.sum()
    return k / s if s > 0 else k


def scan(name, L, W, degs, roi=300):
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    cx, cy = center_px(name)
    r = int(roi / MPP)
    x0, y0 = int(cx - r), int(cy - r)
    patch = img[y0:y0 + 2 * r, x0:x0 + 2 * r]
    lab = cv2.cvtColor(patch, cv2.COLOR_BGR2LAB)
    b, g, rr = cv2.split(patch.astype(np.int16))
    Lc = lab[:, :, 0].astype(np.float32)
    a = lab[:, :, 1].astype(np.float32)
    rgm = (rr - g).astype(np.float32)
    resp = np.clip((a - 124.0) * 2.0, 0, None) * 0.8 \
         + np.clip((Lc - 95.0) / 40.0, 0, 1.6) \
         + np.clip(rgm / 12.0, 0, 1.5)
    resp[Lc < 88] *= 0.12
    resp[a < 122] *= 0.25
    resp = resp.astype(np.float32)

    best = np.full(resp.shape, -1e9, np.float32)
    bestdeg = np.zeros(resp.shape, np.float32)
    for deg in degs:
        k = rot_kernel(L, W, -deg)   # 图像坐标系 y 向下
        s = cv2.filter2D(resp, -1, k)
        upd = s > best
        best[upd] = s[upd]
        bestdeg[upd] = deg
    return patch, best, bestdeg, r, (x0, y0), (cx, cy)


def nms(score, min_dist_px, thr):
    h, w = score.shape
    s = score.copy()
    peaks = []
    while True:
        idx = int(np.argmax(s))
        if s.flat[idx] < thr:
            break
        py, px = divmod(idx, w)
        peaks.append((px, py, float(s[py, px])))
        cv2.circle(s, (px, py), int(min_dist_px), -1e9, -1)
    return peaks


def main():
    cfg = {
        'huijingyuan': dict(L=50, W=13, degs=[-42, -37, -32, -27, -22], thr=1.30, min_d=34),
    }
    for name, c in cfg.items():
        patch, best, bestdeg, r, off, ctr = scan(name, c['L'], c['W'], c['degs'])
        peaks = nms(best, c['min_d'] / MPP, c['thr'])
        print('%s: %d 个峰值' % (name, len(peaks)))
        vis = patch.copy()
        lab = cv2.cvtColor(vis, cv2.COLOR_BGR2LAB)
        l, aa, bb = cv2.split(lab)
        l = cv2.createCLAHE(clipLimit=2.6, tileGridSize=(8, 8)).apply(l)
        vis = cv2.cvtColor(cv2.merge([l, aa, bb]), cv2.COLOR_LAB2BGR)
        items = []
        for i, (px, py, sc) in enumerate(sorted(peaks, key=lambda t: (-t[1], t[0]))):
            deg = float(bestdeg[py, px])
            mx = (px - r) * MPP
            my = -(py - r) * MPP
            items.append(dict(id=i + 1, cx=round(mx, 1), cy=round(my, 1),
                              L=c['L'], W=c['W'], deg=round(deg, 1), score=round(sc, 2)))
            box = cv2.boxPoints(((px, py), (c['L'] / MPP, c['W'] / MPP), deg))
            cv2.polylines(vis, [box.astype(np.int32)], True, (0, 255, 255), 2)
            cv2.putText(vis, str(i + 1), (px - 7, py + 5), cv2.FONT_HERSHEY_SIMPLEX,
                        0.5, (0, 0, 0), 3, cv2.LINE_AA)
            cv2.putText(vis, str(i + 1), (px - 7, py + 5), cv2.FONT_HERSHEY_SIMPLEX,
                        0.5, (0, 255, 255), 1, cv2.LINE_AA)
        json.dump(items, open(os.path.join(OUT, '%s_scan.json' % name), 'w'), indent=1)
        out = cv2.resize(vis, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_LANCZOS4)
        cv2.imwrite(os.path.join(OUT, '%s_scan.png' % name), out)
        for it in items:
            print('  #%2d (%7.1f,%7.1f) deg=%5.1f s=%.2f' % (it['id'], it['cx'], it['cy'], it['deg'], it['score']))


if __name__ == '__main__':
    main()

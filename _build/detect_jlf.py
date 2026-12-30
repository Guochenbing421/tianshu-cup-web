# -*- coding: utf-8 -*-
"""锦澜府楼栋自动定位：灰白屋顶响应 + 旋转矩形卷积 + NMS + 空间规则筛选。

输出：候选列表（相对小区起点的米坐标）、标注图、以及空间分布统计。
"""
import json, math, os
import cv2
import numpy as np

OUT = r'D:/_wb_tmp/sat'
MPP = 0.5418
N = 2 ** 18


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


def rot_kernel(Lm, Wm, deg, shrink=0.85):
    lp, wp = Lm / MPP * shrink, Wm / MPP * shrink
    size = int(max(lp, wp)) + 3
    if size % 2 == 0:
        size += 1
    k = np.zeros((size, size), np.float32)
    box = cv2.boxPoints(((size / 2 - 0.5, size / 2 - 0.5), (lp, wp), deg))
    cv2.fillPoly(k, [box.astype(np.int32)], 1.0)
    return k / k.sum()


def main():
    name = 'jinlanfu'
    roi = 210
    L, W = 38.0, 13.0
    degs = [-20, -14, -8, -2, 4]
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    cx, cy = center_px(name)
    r = int(roi / MPP)
    x0, y0 = int(cx - r), int(cy - r)
    patch = img[y0:y0 + 2 * r, x0:x0 + 2 * r]
    lab = cv2.cvtColor(patch, cv2.COLOR_BGR2LAB)
    Lc = lab[:, :, 0].astype(np.float32)
    ac = lab[:, :, 1].astype(np.float32)
    bc = lab[:, :, 2].astype(np.float32)
    # 灰白屋顶：亮 + 中性灰
    resp = np.clip((Lc - 118.0) / 55.0, 0, 1.6) * np.clip((5.0 - np.abs(ac - 128.0)) / 5.0, 0, 1.2)
    resp[(Lc < 110)] = 0
    resp[ac < 124] *= 0.15

    best = np.full(resp.shape, -1e9, np.float32)
    bestdeg = np.zeros(resp.shape, np.float32)
    for d in degs:
        s = cv2.filter2D(resp, -1, rot_kernel(L, W, -d))
        m = s > best
        best[m] = s[m]
        bestdeg[m] = d

    # NMS：矩形邻域置零（不用 cv2.circle 以免破坏数组）
    work = best.copy()
    peaks = []
    md = int(26 / MPP)
    for _ in range(80):
        idx = int(np.argmax(work))
        py, px = divmod(idx, work.shape[1])
        v = float(work[py, px])
        if v < 0.55:
            break
        peaks.append((px, py, v, float(bestdeg[py, px])))
        work[max(0, py - md):py + md, max(0, px - md):px + md] = -1e9

    items = []
    for px, py, v, d in peaks:
        mx = (px - r) * MPP
        my = -(py - r) * MPP
        items.append(dict(cx=round(mx, 1), cy=round(my, 1), deg=d, score=round(v, 3)))
    items.sort(key=lambda t: (-t['cy'], t['cx']))

    print('候选 %d 个（阈值 0.55）' % len(items))
    print('分数分布：', [round(t['score'], 2) for t in items])
    for i, t in enumerate(items, 1):
        print('  #%2d (%7.1f,%7.1f) deg=%5.1f s=%.3f' % (i, t['cx'], t['cy'], t['deg'], t['score']))

    # 标注图
    vis = patch.copy()
    lab2 = cv2.cvtColor(vis, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab2)
    l = cv2.createCLAHE(clipLimit=2.6, tileGridSize=(8, 8)).apply(l)
    vis = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
    for i, t in enumerate(items, 1):
        px = r + t['cx'] / MPP
        py = r - t['cy'] / MPP
        box = cv2.boxPoints(((px, py), (L / MPP, W / MPP), -t['deg']))
        cv2.polylines(vis, [box.astype(np.int32)], True, (0, 255, 255), 2)
        cv2.putText(vis, str(i), (int(px) - 7, int(py) + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(vis, str(i), (int(px) - 7, int(py) + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 255, 255), 1, cv2.LINE_AA)
    vis = cv2.resize(vis, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_LANCZOS4)
    cv2.imwrite(os.path.join(OUT, 'jinlanfu_det.png'), vis)
    json.dump(items, open(os.path.join(OUT, 'jinlanfu_det.json'), 'w'), indent=1)
    print('saved jinlanfu_det.png / .json')


if __name__ == '__main__':
    main()

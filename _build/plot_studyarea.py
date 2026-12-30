# -*- coding: utf-8 -*-
"""用纯 matplotlib 画研究区边界方案对比（避开 gis 环境的绘图崩溃）"""
import json, io, os
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Patch
from matplotlib.collections import LineCollection

plt.rcParams['font.sans-serif'] = ['Microsoft YaHei']
plt.rcParams['axes.unicode_minus'] = False

SAD = r'D:/_wb_tmp/studyarea'
BASE = r'D:/天枢杯/vibe-coding/data'


def load(p):
    return json.load(io.open(p, encoding='utf-8'))


def rings_of(gj):
    out = []
    for f in gj['features']:
        g = f['geometry']
        if g['type'] == 'Polygon':
            out.append([np.array(r) for r in g['coordinates']])
        else:
            for poly in g['coordinates']:
                out.append([np.array(r) for r in poly])
    return out


def all_rings(nested):
    """把多边形（可能带洞）拆成外环列表"""
    return [r[0] for r in nested]


env = all_rings(rings_of(load(os.path.join(SAD, 'env_all.geojson'))))
smooth = all_rings(rings_of(load(os.path.join(SAD, 'env_smooth.geojson'))))
cy = all_rings(rings_of(load(os.path.join(SAD, 'com_cy.geojson'))))
cr = all_rings(rings_of(load(os.path.join(SAD, 'com_cr.geojson'))))

roads_gj = load(os.path.join(BASE, 'roads.geojson'))
segs = []
for f in roads_gj['features']:
    g = f['geometry']
    if g['type'] == 'LineString':
        segs.append(np.array(g['coordinates']))
    elif g['type'] == 'MultiLineString':
        for l in g['coordinates']:
            segs.append(np.array(l))

S = load(os.path.join(BASE, 'summary.json'))
pts = [(o['lon'], o['lat'], o['fid']) for o in S['origins']]

xs = np.concatenate([r[:, 0] for r in env]); ys = np.concatenate([r[:, 1] for r in env])
x0, x1 = xs.min() - .006, xs.max() + .006
y0, y1 = ys.min() - .004, ys.max() + .004

fig, axes = plt.subplots(1, 3, figsize=(16.6, 6.4), dpi=150)
for ax, mode in zip(axes, ('A', 'C', 'B')):
    ax.add_collection(LineCollection(segs, colors='#DCE3EC', linewidths=.5, zorder=1))
    if mode == 'A':
        for r in env:
            ax.fill(r[:, 0], r[:, 1], color='#3B82F6', alpha=.16, zorder=2)
            ax.plot(r[:, 0], r[:, 1], color='#1F5FE0', lw=2.0, zorder=3)
        ax.set_title(u'方案 A  单一研究区包络  ·  6.1 km²', fontsize=11.5, pad=9)
    elif mode == 'C':
        for r in smooth:
            ax.fill(r[:, 0], r[:, 1], color='#3B82F6', alpha=.16, zorder=2)
            ax.plot(r[:, 0], r[:, 1], color='#1F5FE0', lw=2.0, zorder=3)
        ax.set_title(u'方案 C  光滑化包络  ·  6.2 km²', fontsize=11.5, pad=9)
    else:
        for r in cy:
            ax.fill(r[:, 0], r[:, 1], color='#3B82F6', alpha=.22, zorder=2)
            ax.plot(r[:, 0], r[:, 1], color='#1F5FE0', lw=1.8, zorder=3)
        for r in cr:
            ax.fill(r[:, 0], r[:, 1], color='#F59E0B', alpha=.24, zorder=2)
            ax.plot(r[:, 0], r[:, 1], color='#B45309', lw=1.8, zorder=3)
        ax.set_title(u'方案 B  按最近起点切分  ·  彩云 3.4 + 春融 2.7 km²', fontsize=11.5, pad=9)
    ax.scatter([p[0] for p in pts], [p[1] for p in pts], s=24, c='#DC2626',
               edgecolor='white', linewidth=.7, zorder=5)
    ax.set_xlim(x0, x1); ax.set_ylim(y0, y1)
    ax.set_aspect(1 / np.cos(np.radians(24.88)))
    ax.set_xticks([]); ax.set_yticks([])
    for s in ax.spines.values():
        s.set_color('#E5EAF1')

axes[0].legend(handles=[Patch(facecolor='#3B82F6', alpha=.35, label=u'研究区范围'),
                        plt.Line2D([0], [0], marker='o', color='none', markerfacecolor='#DC2626',
                                   markeredgecolor='white', markersize=6, label=u'小区出入口')],
               loc='lower left', fontsize=8.5, frameon=False)
axes[2].legend(handles=[Patch(facecolor='#3B82F6', alpha=.4, label=u'彩云社区'),
                        Patch(facecolor='#F59E0B', alpha=.45, label=u'春融社区')],
               loc='lower left', fontsize=8.5, frameon=False)
fig.tight_layout()
out = os.path.join(SAD, 'compare.png')
fig.savefig(out, facecolor='white', bbox_inches='tight')
print('saved', out)

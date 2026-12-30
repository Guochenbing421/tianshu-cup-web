# -*- coding: utf-8 -*-
"""把 data/*.geojson 与 summary.json 打包成 bundle.js（file:// 直接双击也能跑）。"""
import json, os

# 以脚本自身位置定位 data/，避免拷贝目录后仍打包到别处
D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')
LAYERS = ['iso_std3', 'iso_elder3', 'iso_std15', 'iso_elder15',
          'origins', 'roads', 'facilities', 'areas', 'buildings',
          'studyarea']

out = {'summary': json.load(open(os.path.join(D, 'summary.json'), encoding='utf-8')), 'layers': {}}
for name in LAYERS:
    p = os.path.join(D, name + '.geojson')
    with open(p, encoding='utf-8') as f:
        out['layers'][name] = json.load(f)

# 设施结构分析（各起点 15 分钟圈分类计数，_build/fac_structure.py 生成）
out['facStructure'] = json.load(open(os.path.join(D, 'fac_structure.json'), encoding='utf-8'))

# 步行可达分析（路网绕行 / 阻抗曲线 / 障碍点，_build/walk_analysis.py 生成）
out['walk'] = json.load(open(os.path.join(D, 'walk.json'), encoding='utf-8'))

# 分级可达（5/10/15 分钟累计分类计数，_build/tier_access.py 生成）
out['tier'] = json.load(open(os.path.join(D, 'tier.json'), encoding='utf-8'))

# 人口底表（小区/组团户数与人口，_build/build_population.py 生成）
out['population'] = json.load(open(os.path.join(D, 'population.json'), encoding='utf-8'))

# 五维合成评分（_build/build_score.py 生成，前后端共用同一份，避免各算一套）
out['score'] = json.load(open(os.path.join(D, 'score.json'), encoding='utf-8'))

# 适老需求侧（人口分层 / 八类需求 / 缺口判定 / 真实载体，_build/demand_json.py 生成）
out['demand'] = json.load(open(os.path.join(D, 'demand.json'), encoding='utf-8'))

# 营业时间（_build/fetch_hours.py 生成；文件不存在时前端按「未导入」降级显示）
_hp = os.path.join(D, 'hours.json')
if os.path.exists(_hp):
    out['hours'] = json.load(open(_hp, encoding='utf-8'))

js = 'window.APP_DATA=' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';'
p = os.path.join(D, 'bundle.js')
# 新写入的 bundle 常被 Defender/索引服务瞬时持有 → 先删再写，失败重试
for attempt in range(6):
    try:
        if os.path.exists(p):
            os.remove(p)
        with open(p, 'w', encoding='utf-8') as f:
            f.write(js)
        break
    except (PermissionError, OSError) as e:
        if attempt == 5:
            raise
        import time; time.sleep(0.8)
print('bundle.js %.1f MB' % (os.path.getsize(p) / 1024 / 1024))

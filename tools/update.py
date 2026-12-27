"""更新角色資料與立繪。

用法（在專案資料夾）：
    python tools/update.py            抓新角色、補缺圖、重建 js/data.js
    python tools/update.py --force    連既有圖片也重新壓縮

新角色會先套用預設構圖並列在輸出最後；請打開 tools/preview.html 檢查，
再到 tools/focus.json 微調後重跑一次。
focus.json 每筆為 [臉x, 臉y, 身體左, 身體上, 身體右, 身體下]，單位是 2048x1024 原圖的像素。
"""
import os, sys
from pathlib import Path

# conda 的 Python 沒有 activate 時，SSL 與 Pillow 會找不到 DLL；必須在載入它們之前補上
_dll = Path(sys.prefix) / 'Library' / 'bin'
if _dll.is_dir():
    os.environ['PATH'] = f'{_dll}{os.pathsep}{os.environ["PATH"]}'
import argparse, base64, io, json, tempfile, urllib.request  # noqa: E402
from concurrent.futures import ThreadPoolExecutor  # noqa: E402
from datetime import datetime, timezone  # noqa: E402
from PIL import Image  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
FOCUS = ROOT / 'tools' / 'focus.json'
API = 'https://gi.yatta.moe/api/v2/cht/avatar'
ART = ['https://gi.yatta.moe/assets/UI/', 'https://enka.network/ui/']
DEFAULT_FOCUS = [1024, 280, 740, 120, 1310, 960]

SKIP = {'10000117', '10000118'}  # 千星奇域「奇偶」
ELEMENT = {'Fire': '火', 'Water': '水', 'Wind': '風', 'Electric': '雷', 'Grass': '草', 'Ice': '冰', 'Rock': '岩'}
WEAPON = {'WEAPON_SWORD_ONE_HAND': '單手劍', 'WEAPON_CLAYMORE': '雙手劍', 'WEAPON_POLE': '長柄武器',
          'WEAPON_CATALYST': '法器', 'WEAPON_BOW': '弓'}
BODY = {'LOLI': ('蘿莉', '女'), 'GIRL': ('少女', '女'), 'LADY': ('成女', '女'), 'BOY': ('少年', '男'), 'MALE': ('成男', '男')}
REGION = {'MONDSTADT': '蒙德', 'LIYUE': '璃月', 'INAZUMA': '稻妻', 'SUMERU': '須彌', 'FONTAINE': '楓丹', 'NATLAN': '納塔',
          'NODKRAI': '挪德卡萊', 'NODKRAI_ZIBAI': '璃月', 'SNEZHNAYA': '至冬', 'SNEZHNAYA_STAR': '至冬', 'FATUI': '至冬',
          'RANGER': '其他', 'OMNI_SCOURGE': '其他', 'HVISION': '其他', 'MAINACTOR': '其他'}
# 各大版本的第一天。資料源的日期會早一兩天，因此往前留餘裕；出 8.0 時在這裡加一行
MAJOR = [('7.x', '2026-08-08'), ('6.x', '2025-09-06'), ('5.x', '2024-08-24'), ('4.x', '2023-08-12'),
         ('3.x', '2022-08-21'), ('2.x', '2021-07-18'), ('1.x', '2020-01-01')]
ATTRS = [('element', '元素', ['火', '水', '風', '雷', '草', '冰', '岩', '多元素']),
         ('weapon', '武器', ['單手劍', '雙手劍', '長柄武器', '法器', '弓']),
         ('rarity', '星級', ['五星', '四星']),
         ('body', '體型', ['蘿莉', '少女', '成女', '少年', '成男']),
         ('gender', '性別', ['女', '男']),
         ('region', '地區', ['蒙德', '璃月', '稻妻', '須彌', '楓丹', '納塔', '挪德卡萊', '至冬', '其他']),
         ('version', '版本', [m[0] for m in reversed(MAJOR)])]


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    return urllib.request.urlopen(req, timeout=40).read()


def need(table, code, what, name, fallback=None):
    if code in table:
        return table[code]
    if fallback is None:
        sys.exit(f'{name} 的{what}代碼 {code} 沒有對照，請在 tools/update.py 補上')
    print(f'注意：{name} 的{what}代碼 {code} 沒有對照，暫歸「{fallback if isinstance(fallback, str) else fallback[0]}」')
    return fallback


def load_characters():
    raw = json.loads(get(API))['data']['items']
    out = []
    for cid, c in raw.items():
        if '-' in cid or cid in SKIP or not c.get('release'):
            continue
        day = datetime.fromtimestamp(c['release'], timezone.utc).strftime('%Y-%m-%d')
        body, gender = need(BODY, c['bodyType'], '體型', c['name'])
        out.append((day, int(cid), {
            'id': cid, 'key': c['icon'].replace('UI_AvatarIcon_', ''), 'name': c['name'],
            'element': need(ELEMENT, c['element'], '元素', c['name']), 'weapon': need(WEAPON, c['weaponType'], '武器', c['name']),
            'rarity': '五星' if c['rank'] >= 5 else '四星', 'body': body, 'gender': gender,
            'region': need(REGION, c['region'], '地區', c['name'], '其他'),
            'version': next(v for v, d in MAJOR if day >= d)}))
    out.sort(key=lambda t: t[:2])
    twins = [('10000007', 'PlayerGirl', '熒', '少女', '女'), ('10000005', 'PlayerBoy', '空', '少年', '男')]
    return [{'id': i, 'key': k, 'name': n, 'element': '多元素', 'weapon': '單手劍', 'rarity': '五星', 'body': b, 'gender': g,
             'region': '其他', 'version': '1.x'} for i, k, n, b, g in twins] + [t[2] for t in out]


def fetch_art(key, cache):
    own = ROOT / 'tools/art' / f'{key}.webp'   # 有自備立繪就優先用（例如沒戴面具的瓦雷莎）
    if own.exists():
        return own
    f = cache / f'{key}.png'
    if not f.exists():
        err = None
        for base in ART:
            try:
                data = get(f'{base}UI_Gacha_AvatarImg_{key}.png')
                Image.open(io.BytesIO(data)).verify()
                f.write_bytes(data)
                break
            except Exception as e:  # 換下一個來源
                err = e
        else:
            raise RuntimeError(f'{key} 立繪下載失敗：{err}')
    return f


def make_images(c, focus, cache, force):
    key = c['key']
    full, bust = ROOT / 'assets/full' / f'{key}.webp', ROOT / 'assets/bust' / f'{key}.webp'
    with Image.open(fetch_art(key, cache)) as im:
        im = im.convert('RGBA')
        if im.size != (2048, 1024):
            raise RuntimeError(f'{key} 立繪尺寸是 {im.size}，預期 2048x1024')
        if force or not full.exists():
            im.save(full, quality=80, method=5)
        fx, fy = focus[key][:2]
        y = min(max(0, round(fy - 540 * .36)), 1024 - 540)
        b = im.crop((fx - 180, y, fx + 180, y + 540))
        b.save(bust, quality=86, method=5)
        buf = io.BytesIO()
        b.resize((200, 300), Image.LANCZOS).save(buf, 'WEBP', quality=74, method=5)
    return key, 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--cache', type=Path, default=Path(tempfile.gettempdir()) / 'genshin-tierlist-art')
    a = ap.parse_args()
    for d in (a.cache, ROOT / 'assets/full', ROOT / 'assets/bust', ROOT / 'js'):
        d.mkdir(parents=True, exist_ok=True)

    chars = load_characters()
    focus = json.loads(FOCUS.read_text(encoding='utf8'))
    new = [c for c in chars if c['key'] not in focus]
    for c in new:
        focus[c['key']] = DEFAULT_FOCUS
    if new:
        FOCUS.write_text('{\n' + ',\n'.join(f'"{k}":{json.dumps(v, separators=(",", ":"))}' for k, v in sorted(focus.items())) + '\n}\n', encoding='utf8')

    with ThreadPoolExecutor(6) as ex:
        inline = dict(ex.map(lambda c: make_images(c, focus, a.cache, a.force), chars))

    data = {'updated': datetime.now().strftime('%Y-%m-%d'),
            'attrs': [{'key': k, 'label': l, 'values': v} for k, l, v in ATTRS],
            'items': [{**c, 'box': focus[c['key']][2:]} for c in chars]}
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    rows = ',\n'.join(dump(i) for i in data.pop('items'))
    head = dump(data)[:-1]
    (ROOT / 'js/data.js').write_text(f'/* 由 tools/update.py 產生，請勿手改 */\nwindow.DATA={head},"items":[\n{rows}\n]}};\n', encoding='utf8')
    (ROOT / 'js/bust-inline.js').write_text(f'/* 由 tools/update.py 產生；只有雙擊開啟（file://）匯出分享圖時才載入 */\nwindow.BUST_INLINE={dump(inline)};\n', encoding='utf8')

    size = lambda p: sum(f.stat().st_size for f in (ROOT / p).glob('*.webp')) / 2**20
    print(f'完成：{len(chars)} 位角色，全身 {size("assets/full"):.1f} MB，半身 {size("assets/bust"):.1f} MB')
    if new:
        print('新角色（請檢查構圖）：' + '、'.join(f'{c["name"]}（{c["key"]}）' for c in new))


if __name__ == '__main__':
    main()

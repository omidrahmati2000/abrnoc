#!/usr/bin/env python3
"""Finds freely licensed food photos on Wikimedia Commons for the demo seed.
  search <outdir>             -> candidates.json + 480px thumbnails (top results per dish) for human review
  build <outdir> KEY=Title..  -> downloads the chosen files, crops to 4:3, saves JPEG into seed-assets, writes seed-assets/CREDITS.md
Only CC0 / public domain / CC BY / CC BY-SA files are accepted (no NC/ND). Needs network; runs once, results are committed."""
import json, os, re, sys, urllib.parse, urllib.request, io
from PIL import Image
API = 'https://commons.wikimedia.org/w/api.php'
UA = {'User-Agent': 'demo-seed-asset-fetcher/1.0 (offline curation script)'}
ASSETS = os.path.join(os.path.dirname(__file__), '..', 'apps', 'api', 'src', 'cli', 'seed-assets')
QUERIES = {
  'shirazi': 'Shirazi salad', 'mast': 'Mast-o-khiar', 'kashk': 'Kashk e bademjan', 'mirza': 'Mirza ghasemi', 'soup': 'barley soup',
  'koobideh': 'Koobideh kabab rice', 'joojeh': 'Joojeh kabab', 'zereshk': 'Zereshk polo', 'ghormeh': 'Ghormeh sabzi', 'gheymeh': 'incategory:"Gheimeh"',
  'tahchin': 'Tahchin', 'burger': 'cheeseburger', 'tea': 'incategory:"Black tea"', 'espresso': 'espresso cup', 'latte': 'caffe latte', 'cappuccino': 'cappuccino cup',
  'herbal': 'incategory:"Herbal tea"', 'doogh': 'Doogh drink', 'soda': 'cola glass ice', 'lemonade': 'incategory:"Lemonade"', 'water': 'mineral water glass',
  'cake': 'chocolate cake slice', 'icecream': 'incategory:"Ice cream scoops"', 'firni': 'Phirni', 'tiramisu': 'tiramisu',
}
OK = re.compile(r'^(CC0|Public domain|PD|CC BY(-SA)? [0-9.]+)', re.I)
def get(url, tries=5):
    import time
    for i in range(tries):
        try: return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read()
        except Exception:
            if i == tries - 1: raise
            time.sleep(3 * (i + 1))
def api(**p): return json.loads(get(API + '?' + urllib.parse.urlencode({'format': 'json', **p})))
def meta(m, k): return re.sub('<[^>]+>', '', (m.get(k) or {}).get('value', '')).strip()
def search(out):
    os.makedirs(out, exist_ok=True); res = {}
    only = os.environ.get('KEYS', '').split(',') if os.environ.get('KEYS') else None
    for key, q in QUERIES.items():
        if only and key not in only: continue
        if os.path.exists(os.path.join(out, key + '.json')):
            res[key] = json.load(open(os.path.join(out, key + '.json'))); continue
        r = api(action='query', generator='search', gsrsearch=q + ' filetype:bitmap', gsrnamespace=6, gsrlimit=25, prop='imageinfo', iiprop='url|size|mime|extmetadata', iiurlwidth=480)
        cands = []
        for p in sorted(r.get('query', {}).get('pages', {}).values(), key=lambda x: x.get('index', 99)):
            ii = (p.get('imageinfo') or [{}])[0]; m = ii.get('extmetadata', {})
            lic = meta(m, 'LicenseShortName')
            if ii.get('mime') != 'image/jpeg' or ii.get('width', 0) < 1000 or ii.get('height', 0) < 700 or not OK.match(lic): continue
            if ii['width'] / ii['height'] < 1.0: continue
            cands.append({'title': p['title'], 'license': lic, 'artist': meta(m, 'Artist'), 'page': ii.get('descriptionurl'), 'w': ii['width'], 'h': ii['height'], 'thumb': ii.get('thumburl')})
        res[key] = cands[:5]
        for i, c in enumerate(res[key]):
            open(os.path.join(out, f'{key}-{i}.jpg'), 'wb').write(get(c['thumb']))
        json.dump(res[key], open(os.path.join(out, key + '.json'), 'w'), ensure_ascii=False)
        print(key, len(res[key]))
    json.dump(res, open(os.path.join(out, 'candidates.json'), 'w'), ensure_ascii=False, indent=1)
def build(out, picks):
    cands = json.load(open(os.path.join(out, 'candidates.json'))); credits = []
    for pick in picks:
        key, idx = pick.split('='); c = cands[key][int(idx)]
        r = api(action='query', titles=c['title'], prop='imageinfo', iiprop='url', iiurlwidth=1280)
        url = list(r['query']['pages'].values())[0]['imageinfo'][0]['thumburl']
        im = Image.open(io.BytesIO(get(url))).convert('RGB'); w, h = im.size; tw = min(w, int(h * 4 / 3)); th = int(tw * 3 / 4)
        x0, y0 = (w - tw) // 2, (h - th) // 2; im = im.crop((x0, y0, x0 + tw, y0 + th)).resize((960, 720), Image.LANCZOS)
        im.save(os.path.join(ASSETS, key + '.jpg'), 'JPEG', quality=82, optimize=True, progressive=True)
        credits.append(f"| {key}.jpg | {c['title']} | {c['artist'] or 'unknown'} | {c['license']} | {c['page']} |")
        print('built', key)
    open(os.path.join(ASSETS, 'CREDITS.md'), 'w').write('# Demo photo credits\n\nPhotos from Wikimedia Commons (cropped to 4:3, resized to 960x720). Licenses require attribution as listed.\n\n| File | Original | Author | License | Source |\n|---|---|---|---|---|\n' + '\n'.join(credits) + '\n')
if __name__ == '__main__':
    (search if sys.argv[1] == 'search' else lambda o: build(o, sys.argv[3:]))(sys.argv[2])

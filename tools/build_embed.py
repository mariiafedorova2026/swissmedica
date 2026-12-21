import re,json,sys
SRC='/home/claude/swissmedica/'
B='https://cdn.jsdelivr.net/gh/mariiafedorova2026/swissmedica@main/'
s=open(SRC+'index.html').read()
NAMES=r'(logo\.png|calendar\.png|folder\.png|doctor\.png|plan\.png|drfetyukhina\.jpg|dr\d\.jpg|reel\d+\.jpg|ig/[\w-]+\.jpg)'
def fix(t):
    t=re.sub(r'(?<=["\'(`])'+NAMES, lambda m:B+m.group(1), t)
    t=t.replace('src="g${i+1}.jpg"','src="'+B+'g${i+1}.jpg"')
    return t
css=''.join(re.findall(r'<style[^>]*>(.*?)</style>',s,re.S))
body=s[s.index('<body>')+6:s.rindex('</body>')]
js=re.search(r'<script>(.*?)</script>',body,re.S).group(1)
html=re.sub(r'<style[^>]*>.*?</style>','',body,flags=re.S)
html=re.sub(r'<script[^>]*>.*?</script>','',html,flags=re.S).strip()
css,html,js=fix(css),fix(html),fix(js)
assert 'g${i+1}' in js and B+'g${i+1}' in js
data=fix(open(SRC+'data.js').read())
emb=f"""/* Swiss Medica quiz landing — embed for Tilda. Built from index.html; edit index.html and rebuild. */
(function(){{
var B={json.dumps(B)};
if(window.__smq)return;window.__smq=1;
var h=document.head;
var f=document.createElement('link');f.rel='stylesheet';f.href='https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap';h.appendChild(f);
var st=document.createElement('style');st.textContent={json.dumps(css)};h.appendChild(st);
var root=document.getElementById('sm-app')||(function(){{var d=document.createElement('div');d.id='sm-app';document.body.appendChild(d);return d}})();
root.innerHTML={json.dumps(html)};
var d=document.createElement('script');d.src=B+'data.cdn.js?t='+(window.__smv||'');
d.onload=function(){{var m=document.createElement('script');m.text={json.dumps('(function(){'+chr(10)+js+chr(10)+'})();')};document.body.appendChild(m);}};
document.body.appendChild(d);
}})();
"""
open(SRC+'app.js','w').write(emb)
# embed.js is a tiny loader: browsers keep it for days, so it only fetches app.js with a 10-minute cache-buster
open(SRC+'embed.js','w').write('''/* Swiss Medica quiz landing loader. The landing itself is app.js. */
(function(){if(window.__smq)return;var v=Math.floor(Date.now()/600000);window.__smv=v;
var s=document.createElement('script');s.src='https://cdn.jsdelivr.net/gh/mariiafedorova2026/swissmedica@main/app.js?t='+v;
(document.head||document.documentElement).appendChild(s);})();
''')
open(SRC+'data.cdn.js','w').write(data)
# test page using the embed exactly as Tilda will
open(SRC+'tilda-test.html','w').write('<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tilda embed test</title></head><body><div id="sm-app"></div><script src="embed.js"></script></body></html>')
print(len(emb), len(data), html.count(B), js.count(B))

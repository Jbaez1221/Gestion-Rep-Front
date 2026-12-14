"""Lector mínimo de xlsx con stdlib: imprime cada hoja y sus filas (uso: python3 -I leer_xlsx.py archivo.xlsx [filas])."""
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}


def col(ref):
    n = 0
    for ch in re.match(r'[A-Z]+', ref).group():
        n = n * 26 + ord(ch) - 64
    return n - 1


def leer(path):
    z = zipfile.ZipFile(path)
    ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS):
            ss.append(''.join(t.text or '' for t in si.iter('{%s}t' % NS['m'])))
    wb = ET.fromstring(z.read('xl/workbook.xml'))
    rels = ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
    rmap = {r.get('Id'): r.get('Target') for r in rels}
    out = {}
    for s in wb.find('m:sheets', NS):
        t = rmap[s.get('{%s}id' % NS['r'])].lstrip('/')
        t = t if t.startswith('xl/') else 'xl/' + t
        filas = []
        for row in ET.fromstring(z.read(t)).iter('{%s}row' % NS['m']):
            f = {}
            for c in row.findall('m:c', NS):
                v = c.find('m:v', NS)
                tp = c.get('t')
                if tp == 's' and v is not None:
                    val = ss[int(v.text)]
                elif tp == 'inlineStr':
                    val = ''.join(x.text or '' for x in c.iter('{%s}t' % NS['m']))
                else:
                    val = v.text if v is not None else None
                f[col(c.get('r'))] = val
            if f:
                filas.append([f.get(i) for i in range(max(f) + 1)])
        out[s.get('name')] = filas
    return out


if __name__ == '__main__':
    lim = int(sys.argv[2]) if len(sys.argv) > 2 else 50
    for h, fs in leer(sys.argv[1]).items():
        print('==', h, len(fs), 'filas')
        for f in fs[:lim]:
            print(f)

"""Llena la hoja 1 (Socios) de la plantilla descargada del sistema con filas dadas (JSON), sin librerías.

Uso: python3 -I xlsx_socios.py plantilla.xlsx salida.xlsx '[["RUC","20...","NOMBRE",...], ...]'
"""
import json
import sys
import zipfile
from xml.sax.saxutils import escape


def col(i):
    s = ''
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def main(plantilla, salida, filas):
    zin = zipfile.ZipFile(plantilla)
    hoja = zin.read('xl/worksheets/sheet1.xml').decode()
    xml_filas = []
    for n, fila in enumerate(filas, start=2):
        celdas = ''.join(
            f'<c r="{col(i)}{n}" t="inlineStr"><is><t>{escape(str(v))}</t></is></c>'
            for i, v in enumerate(fila) if v is not None and v != '')
        xml_filas.append(f'<row r="{n}">{celdas}</row>')
    hoja = hoja.replace('</row></sheetData>', '</row>' + ''.join(xml_filas) + '</sheetData>', 1)
    with zipfile.ZipFile(salida, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            datos = hoja.encode() if item.filename == 'xl/worksheets/sheet1.xml' else zin.read(item.filename)
            zout.writestr(item, datos)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]))

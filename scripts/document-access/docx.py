"""Fixed DOCX parser/editor. No extraction, macros, external fetching or arbitrary code."""
import sys,json,zipfile,io,base64,hashlib,posixpath,re,lxml.etree as E
W='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
M='http://schemas.openxmlformats.org/officeDocument/2006/math'
R='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
A='http://schemas.openxmlformats.org/drawingml/2006/main'
ns={'w':W,'m':M,'r':R,'a':A}
def local(n): return n.tag.split('}')[-1]
def text(n):
    out=[]
    for e in n.iter():
        if e.tag in ('{'+W+'}t','{'+M+'}t'): out.append(e.text or '')
        elif e.tag=='{'+W+'}tab': out.append('\t')
        elif e.tag=='{'+W+'}br': out.append('\n')
    return ''.join(out)
def main(q):
    data=base64.b64decode(q['data'],validate=True)
    if len(data)>32*1024*1024: raise ValueError('FILE_TOO_LARGE')
    z=zipfile.ZipFile(io.BytesIO(data)); infos=z.infolist()
    if len(infos)>2000 or sum(i.file_size for i in infos)>64*1024*1024: raise ValueError('DOCX_EXPANSION_LIMIT')
    if len(set(i.filename.casefold() for i in infos))!=len(infos): raise ValueError('DUPLICATE_ZIP_ENTRY')
    for i in infos:
        if i.filename.startswith('/') or ':' in i.filename or '..' in i.filename.split('/') or '\\' in i.filename: raise ValueError('UNSAFE_ZIP_PATH')
    def xml(name):
        b=z.read(name)
        if b'<!DOCTYPE' in b.upper() or b'<!ENTITY' in b.upper(): raise ValueError('UNSAFE_XML')
        root=E.fromstring(b, parser=E.XMLParser(resolve_entities=False, no_network=True, load_dtd=False))
        info=root.getroottree().docinfo
        if info.doctype or info.internalDTD is not None or info.externalDTD is not None or info.system_url or info.public_id: raise ValueError('UNSAFE_XML')
        return root
    if any('vbaproject' in i.filename.lower() or i.filename.lower().startswith(('word/embeddings/','word/activex/')) or i.filename.lower().endswith(('.html','.htm','.mht','.mhtml','.svg')) for i in infos): raise ValueError('ACTIVE_OR_EMBEDDED_OBJECT')
    # Never render a document that may load external content.
    for i in infos:
        if i.filename.lower().endswith('.rels'):
            if any(e.get('TargetMode')=='External' for e in xml(i.filename)): raise ValueError('EXTERNAL_RELATIONSHIP')
    for part in infos:
        if part.filename.lower().startswith('word/') and part.filename.lower().endswith('.xml'):
            scan=xml(part.filename)
            if scan.find('.//w:instrText',ns) is not None or scan.find('.//w:fldSimple',ns) is not None or scan.find('.//w:altChunk',ns) is not None: raise ValueError('DOCUMENT_FIELDS_UNSUPPORTED')
    root=xml('word/document.xml')
    if root.find('.//w:instrText',ns) is not None or root.find('.//w:fldSimple',ns) is not None: raise ValueError('DOCUMENT_FIELDS_UNSUPPORTED')
    paragraphs=list(root.iter('{'+W+'}p'))
    if q.get('edits'):
        seen=set()
        for edit in q['edits']:
            if not isinstance(edit.get('id'),str) or not re.fullmatch(r'p:(0|[1-9][0-9]*)',edit['id']): raise ValueError('INVALID_PARAGRAPH')
            if len(edit['id'])>2+len(str(len(paragraphs))): raise ValueError('INVALID_PARAGRAPH')
            ix=int(edit['id'][2:])
            if edit['id']!='p:'+str(ix) or ix in seen or ix<0 or ix>=len(paragraphs): raise ValueError('INVALID_PARAGRAPH')
            seen.add(ix); p=paragraphs[ix]
            if text(p)!=edit['expected_text']: raise ValueError('ANCHOR_MISMATCH')
            allowed={'p','pPr','r','rPr','t','b','i','color','sz','szCs','rFonts','lang','spacing','jc','pStyle','rStyle','keepNext','keepLines','tabs','tab','ind','numPr','ilvl','numId','outlineLvl','shd','bCs','iCs','u','vertAlign','contextualSpacing'}
            if any(not isinstance(e.tag,str) or not e.tag.startswith('{'+W+'}') or local(e) not in allowed for e in p.iter()): raise ValueError('COMPLEX_PARAGRAPH_EDIT_DENIED')
            if any(c in text(p) or c in edit['new_text'] for c in ('\t','\r','\n')) or p.find('.//w:r/w:tab',ns) is not None: raise ValueError('COMPLEX_PARAGRAPH_EDIT_DENIED')
            if any(e.tag not in ('{'+W+'}pPr','{'+W+'}r') for e in p) or any(e.tag not in ('{'+W+'}rPr','{'+W+'}t') for run in p.findall('w:r',ns) for e in run): raise ValueError('COMPLEX_PARAGRAPH_EDIT_DENIED')
            runs=list(p.findall('w:r',ns))
            styles=[E.tostring(r.find('w:rPr',ns)) if r.find('w:rPr',ns) is not None else b'' for r in runs]
            if len(set(styles))>1: raise ValueError('MIXED_FORMATTING_EDIT_DENIED')
            for r in runs: p.remove(r)
            r=E.SubElement(p,'{'+W+'}r')
            if runs and runs[0].find('w:rPr',ns) is not None: r.append(runs[0].find('w:rPr',ns))
            t=E.SubElement(r,'{'+W+'}t');t.set('{http://www.w3.org/XML/1998/namespace}space','preserve');t.text=edit['new_text']
        output=io.BytesIO()
        with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED) as dest:
            for i in infos: dest.writestr(i,E.tostring(root,encoding='utf-8',xml_declaration=True) if i.filename=='word/document.xml' else z.read(i.filename))
        return {'data':base64.b64encode(output.getvalue()).decode()}
    rels={e.get('Id'):e.get('Target') for e in xml('word/_rels/document.xml.rels')} if 'word/_rels/document.xml.rels' in z.namelist() else {}
    media=[]
    for name in z.namelist():
        if name.startswith('word/media/'):
            b=z.read(name); media.append({'id':name,'sizeBytes':len(b),'sha256':hashlib.sha256(b).hexdigest(),'data':base64.b64encode(b).decode()})
    indices={id(p):'p:'+str(i) for i,p in enumerate(paragraphs)}
    def paragraph(p):
        formulas=[{'xml':E.tostring(e,encoding='unicode'),'tokens':text(e),'visualRequired':True} for e in p.findall('.//m:oMath',ns)]
        images=[]
        for e in p.findall('.//a:blip',ns):
            target=rels.get(e.get('{'+R+'}embed'),'')
            images.append(posixpath.normpath(posixpath.join('word',target)))
        return {'id':indices[id(p)],'text':text(p),'formulas':formulas,'images':images}
    body=root.find('w:body',ns);blocks=[]
    for e in body:
        if local(e)=='p': blocks.append({'type':'paragraph',**paragraph(e)})
        elif local(e)=='tbl':
            rows=[]
            for row in e.findall('w:tr',ns):
                rows.append([{'paragraphs':[paragraph(p) for p in cell.findall('.//w:p',ns)],'properties':E.tostring(cell.find('w:tcPr',ns),encoding='unicode') if cell.find('w:tcPr',ns) is not None else ''} for cell in row.findall('w:tc',ns)])
            blocks.append({'type':'table','rows':rows})
    extras=[i.filename for i in infos if i.filename.startswith(('word/header','word/footer','word/footnotes','word/endnotes','word/comments')) and i.filename.endswith('.xml')]
    warnings=['Math tokens are not a faithful formula conversion; inspect rendered pages.'] if root.find('.//m:oMath',ns) is not None else []
    unsupported=[local(e) for e in body if local(e) not in ('p','tbl','sectPr')]
    if unsupported: warnings.append('Body structures require page inspection: '+', '.join(unsupported))
    if root.find('.//w:del',ns) is not None or root.find('.//w:ins',ns) is not None: warnings.append('Tracked changes present; text extraction is not a revision review. Inspect pages and original revision data locally.')
    if root.find('.//w:pict',ns) is not None: warnings.append('Legacy drawing anchors present; inspect rendered pages and media list.')
    if extras: warnings.append('Additional document parts: '+', '.join(extras)+'; inspect rendered pages; comments are not rendered.')
    return {'blocks':blocks,'media':media,'warnings':warnings}
try:
    print(json.dumps(main(json.load(sys.stdin)),ensure_ascii=True))
except Exception as e:
    print(type(e).__name__+': '+str(e),file=sys.stderr);sys.exit(1)

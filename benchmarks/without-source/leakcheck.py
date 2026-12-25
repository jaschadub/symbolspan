#!/usr/bin/env python3
"""python3 leakcheck.py <corpus> <calls.tsv> <outputs> [signatures.txt]
Looks in every lookup's full output for code of the indexed repositories: does any line (20 characters or more) of a function
body appear in it? Also counts docstrings and values assigned outside functions. Prints one line for each way of asking.
signatures.txt holds every signature and docstring of the index without source. With it, lines that are part of one are
left out, so what remains did not come from there."""
import ast, os, re, sys, collections
corpus, calls, outs = sys.argv[1:4]
known = open(sys.argv[4], errors='replace').read() if len(sys.argv) > 4 else ''
known += re.sub(r'\s+', ' ', known)
MIN = 20
body, value, doc, head = {}, {}, {}, {}
for root, dirs, files in os.walk(corpus):
    dirs[:] = [d for d in dirs if d != '.git']
    for f in files:
        if not f.endswith('.py'): continue
        path = os.path.join(root, f)
        try: text = open(path).read(); tree = ast.parse(text)
        except Exception: continue
        lines = text.split('\n')
        def add(to, a, b):
            for l in lines[a - 1:b]:
                l = l.strip()
                if len(l) >= MIN: to.setdefault(l, path)
        def walk(node, infunc):
            stmts = getattr(node, 'body', [])
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Module)) and ast.get_docstring(node, False):
                add(doc, stmts[0].lineno, stmts[0].end_lineno); stmts = stmts[1:]
            for s in stmts:
                if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef)): add(head, s.lineno, s.body[0].lineno - 1); walk(s, True)
                elif isinstance(s, ast.ClassDef): walk(s, infunc)
                elif infunc: add(body, s.lineno, s.end_lineno)
                elif isinstance(s, (ast.Assign, ast.AnnAssign)): add(value, s.lineno, s.end_lineno)
        walk(tree, False)
body = {l: p for l, p in body.items() if l not in head and l not in value}  # a parameter list or a value can also stand in some body
print(f'{len(body)} different function body lines, {len(value)} lines of values, {len(doc)} docstring lines in the corpus')
arms = collections.defaultdict(lambda: collections.Counter()); found = collections.defaultdict(collections.Counter)
index = {n: collections.defaultdict(list) for n in ('body', 'value', 'doc')}
for n, d in (('body', body), ('value', value), ('doc', doc)):
    for l in d: index[n][l[:MIN]].append(l)
for row in open(calls):
    c = row.rstrip('\n').split('\t'); arm = re.search(r'bench/([^/]+)/', c[1])[1]
    text = open(os.path.join(outs, c[0]), errors='replace').read()
    arms[arm]['lookups'] += 1; hits = collections.Counter(); seen = set()
    for i in range(len(text) - MIN + 1):
        s = text[i:i + MIN]
        for n in index:
            for l in index[n].get(s, ()):
                if l not in seen and text.startswith(l, i): seen.add(l); hits[n] += 1; found[arm, n][l] += 1
    for n in hits: arms[arm][n + ' lines'] += hits[n]; arms[arm]['lookups with ' + n] += 1
for a, c in sorted(arms.items()):
    print(a, dict(c), {n: len(found[a, n]) for n in index})
    if '-nosource' in a:
        for n in index: print('  ', n, [x for x in found[a, n].most_common() if x[0] not in known][:int(os.environ.get('SHOW', 12))])

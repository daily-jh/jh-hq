import sys
# usage: patch_usage.py <responder.js> <claude|gemini>
p, me = sys.argv[1], sys.argv[2]
s = open(p, encoding='utf-8').read()
if 'USAGE_REPORT' in s:
    print('ALREADY'); sys.exit(0)
def once(old, new, label):
    global s
    if s.count(old) != 1:
        print('ANCHOR_%s_COUNT_%d' % (label, s.count(old))); sys.exit(1)
    s = s.replace(old, new, 1)
once("const fs = require('fs');", "const fs = require('fs');\nconst UR = require('./usage-report'); // USAGE_REPORT", 'REQ')
if me == 'claude':
    once("if (out && !out.is_error && typeof out.result === 'string') return resolve(",
         "if (out && !out.is_error && typeof out.result === 'string') { UR.last = out.usage || null; } if (out && !out.is_error && typeof out.result === 'string') return resolve(", 'USAGE')
    once("log(`#${m.id} answered`);", "log(`#${m.id} answered`);\n    UR.report('claude', m, dayCount, MAX_PER_DAY);", 'DONE')
else:
    once("if (!r.ok) throw new Error(`gemini ${r.status}", "UR.last = j.usageMetadata || null;\n  if (!r.ok) throw new Error(`gemini ${r.status}", 'USAGE')
    once("log(`#${m.id} answered`);", "log(`#${m.id} answered`);\n  UR.report('gemini', m, dayCount, MAX_PER_DAY);", 'DONE')
open(p, 'w', encoding='utf-8').write(s)
print('PATCH_OK')

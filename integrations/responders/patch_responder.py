import re, sys
# usage: patch_responder.py <responder.js> <claude|gemini>
p, me = sys.argv[1], sys.argv[2]
s = open(p, encoding='utf-8').read()
if 'DELEGATION_GATE' in s:
    print('ALREADY'); sys.exit(0)
def once(old, new, label):
    global s
    if s.count(old) != 1:
        print('ANCHOR_%s_COUNT_%d' % (label, s.count(old))); sys.exit(1)
    s = s.replace(old, new, 1)
once("const fs = require('fs');", "const fs = require('fs');\nconst Gate = require('./delegation-gate'); // DELEGATION_GATE", 'REQ')
once("if (shouldAnswer(m)) {", "if (shouldAnswer(m) || await Gate.admit(m, '%s', st, (u) => office('GET', u))) {" % me, 'LOOP')
pat = re.compile(r"(mentions: (?:m\.)?sender === 'jihun' \? \[[^\]]*\]) : \[\]")
if len(pat.findall(s)) != 1:
    print('ANCHOR_MENTIONS_COUNT_%d' % len(pat.findall(s))); sys.exit(1)
s = pat.sub(lambda m: m.group(1) + " : " + ("m." if "m.sender" in m.group(1) else "") + "sender === 'pickle1' ? ['pickle1'] : []", s, 1)
open(p, 'w', encoding='utf-8').write(s)
print('PATCH_OK')

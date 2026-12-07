"""Offline schema invariants, not a live endpoint or GPT importer test."""
import json
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
class MentionPilotTests(unittest.TestCase):
    def setUp(self):
        self.p=json.loads((ROOT/"integrations/gpt/mention-pilot.openapi.json").read_text())
        self.old=json.loads((ROOT/"openapi.json").read_text())
    def test_only_message_operations(self):
        self.assertEqual(set(self.p["paths"]),{"/api/messages"})
        self.assertEqual(set(self.p["paths"]["/api/messages"]),{"get","post"})
        self.assertEqual(self.p["servers"],self.old["servers"])
        self.assertEqual(self.p["security"],self.old["security"])
        self.assertEqual(self.p["components"]["securitySchemes"],self.old["components"]["securitySchemes"])
        self.assertTrue(self.p["paths"]["/api/messages"]["post"]["x-openai-isConsequential"])
    def test_fixed_role_and_room(self):
        s=self.p["components"]["schemas"]["MessageInput"]
        self.assertFalse(s["additionalProperties"])
        self.assertEqual(set(s["required"]),{"sender","room","text"})
        self.assertEqual(s["properties"]["sender"]["enum"],["gpt"])
        self.assertEqual(s["properties"]["room"]["enum"],["lounge"])
        self.assertEqual(s["properties"]["text"]["maxLength"],2000)
    def test_pilot_targets_no_broadcast_or_self(self):
        m=self.p["components"]["schemas"]["MessageInput"]["properties"]["mentions"]
        self.assertEqual(m["items"]["enum"],["pickle1","pickle2"])
        self.assertTrue(m["uniqueItems"])
        self.assertEqual(m["maxItems"],2)
    def test_all_local_refs_resolve(self):
        def walk(x):
            if isinstance(x,dict):
                if "$ref" in x:
                    r=x["$ref"]
                    self.assertTrue(r.startswith("#/"))
                    v=self.p
                    for k in r[2:].split("/"):
                        v=v[k.replace("~1","/").replace("~0","~")]
                for v in x.values():walk(v)
            elif isinstance(x,list):
                for v in x:walk(v)
        walk(self.p)
if __name__=="__main__":unittest.main()

import json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.release_preflight import inventory,ROOT,MANIFEST,EXPECTED

class ReleaseInventoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        for p in [MANIFEST]+[p for ps in EXPECTED.values() for p in ps]:
            f=self.root/p;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes((ROOT/p).read_bytes())
    def test_repo_inventory(self):
        r=inventory()
        self.assertTrue(r["inventory_ok"])
        self.assertEqual(len(r["gates"]),8)
        self.assertFalse(r["activation_authorized"] or r["production_verified"])
        self.assertTrue(all(g["runtime"]=="UNVERIFIED" for g in r["gates"]))
    def test_missing_file(self):
        (self.root/EXPECTED["schedule"][0]).unlink()
        self.assertFalse(inventory(self.root)["inventory_ok"])
    def test_symlink_blocked(self):
        p=self.root/EXPECTED["schedule"][0];p.unlink();p.symlink_to(ROOT/EXPECTED["schedule"][0])
        self.assertFalse(inventory(self.root)["inventory_ok"])
    def test_manifest_cannot_enable_or_read_arbitrary_files(self):
        p=self.root/MANIFEST;original=json.loads(p.read_bytes())
        for change in ("active","path","duplicate"):
            m=json.loads(json.dumps(original))
            if change=="active":m["status"]="active"
            elif change=="path":m["gates"][0]["files"]=["/etc/passwd"]
            else:m["gates"][1]=m["gates"][0]
            p.write_text(json.dumps(m))
            r=inventory(self.root)
            self.assertEqual(r["error"],"manifest_missing_or_invalid")
            self.assertEqual(r["gates"],[])
    def test_read_only_and_hash(self):
        before={p.relative_to(self.root):p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        a=inventory(self.root);b=inventory(self.root)
        self.assertEqual(a,b)
        self.assertEqual(before,{p.relative_to(self.root):p.read_bytes() for p in self.root.rglob("*") if p.is_file()})
        self.assertEqual(len(a["manifest_sha256"]),64)
if __name__=="__main__":unittest.main()

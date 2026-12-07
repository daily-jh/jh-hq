import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"server"))
from v3.notebook_preview import PUBLIC_SOURCES
from v3.notebook_reconcile import reconcile
NB="notebooks/test"
URL=PUBLIC_SOURCES[0][1]
def source(i="s1",state="ACTIVE",url=URL):
    return {"name":NB+"/sources/"+i,"state":state,"originalUrl":url}
def page(rows,request="",next_token=""):
    return {"requested_token":request,"response":{"sources":rows,"nextPageToken":next_token}}
class ReconcileTests(unittest.TestCase):
    def run_scan(self,pages):
        return reconcile(NB,pages,destination_verified=True)
    def test_states(self):
        for remote,state in (("ACTIVE","active"),("PROCESSING","processing"),("FAILED","failed"),("UNKNOWN","state_unknown")):
            r=self.run_scan([page([source(state=remote)])])
            self.assertEqual(r["candidates"][0]["state"],state)
            self.assertEqual(r["candidates"][1]["state"],"not_observed")
            self.assertFalse(r["write_allowed"] or r["retry_allowed"] or r["execution_allowed"])
    def test_duplicates_across_pages(self):
        r=self.run_scan([page([source()],next_token="p2"),page([source("s2")],request="p2")])
        self.assertEqual(r["candidates"][0]["state"],"duplicate_review")
        self.assertEqual(r["candidates"][0]["matches"],2)
        self.assertNotIn(NB,str(r))
    def test_incomplete(self):
        r=self.run_scan([page([source()],next_token="p2")])
        self.assertEqual(r["state"],"incomplete_scan")
        self.assertEqual(r["candidates"][0]["state"],"partial_match_review")
        self.assertEqual(r["candidates"][1]["state"],"incomplete_scan")
    def test_cross_notebook_duplicate_and_page_mismatch(self):
        for pages in ([page([dict(source(),name="notebooks/other/sources/x")])],
                      [page([source(),source()])],
                      [page([],next_token="p2"),page([],request="wrong")],
                      [page([],next_token="p2"),page([],request="p2",next_token="p2")]):
            with self.assertRaises(ValueError):self.run_scan(pages)
    def test_unknown_and_private_urls_not_returned(self):
        r=self.run_scan([page([source(url="https://example.invalid/private")])])
        self.assertEqual(r["candidates"][0]["state"],"not_observed")
        self.assertNotIn("example.invalid",str(r))
    def test_destination_required(self):
        with self.assertRaises(PermissionError):reconcile(NB,[page([])])
if __name__=="__main__":unittest.main()
